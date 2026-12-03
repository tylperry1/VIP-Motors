import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { Client } = require("pg");

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadSyncDealForVehicle() {
  const source = readFileSync(path.join(projectRoot, "lib/deals.ts"), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
    fileName: "deals.ts",
  }).outputText;

  // The sync function under test only uses its PoolClient. Load the transpiled
  // module from a temporary directory with a stub for its module-level query
  // helper, so this test never needs a connection pool.
  const dir = mkdtempSync(path.join(tmpdir(), "vip-deal-cleanup-"));
  try {
    writeFileSync(path.join(dir, "db.js"), "exports.query = async () => [];\n");
    // This test covers row cleanup, not locking; the transaction already holds
    // its own client. Keep the lock helper a no-op instead of loading a pool.
    writeFileSync(path.join(dir, "deal-locks.js"), "exports.lockDealGraph = async () => {};\n");
    writeFileSync(path.join(dir, "deals.js"), compiled);
    return createRequire(path.join(dir, "load.cjs"))("./deals.js").syncDealForVehicle;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function localConnectionString() {
  const value = process.env.DATABASE_URL;
  if (!value) {
    throw new Error("DATABASE_URL is required and must point to a local development database.");
  }
  const host = new URL(value).hostname;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) {
    throw new Error(`Refusing to run this integration test against non-local host ${host}.`);
  }
  return value;
}

async function memberships(client, vehicleId) {
  const result = await client.query(
    "SELECT deal_id FROM deal_vehicles WHERE vehicle_id = $1 ORDER BY deal_id",
    [vehicleId],
  );
  return result.rows.map((row) => row.deal_id);
}

async function main() {
  const syncDealForVehicle = loadSyncDealForVehicle();
  const client = new Client({ connectionString: localConnectionString() });
  await client.connect();
  const suffix = crypto.randomUUID();
  let transactionOpen = false;

  try {
    await client.query("BEGIN");
    transactionOpen = true;

    const location = await client.query(
      "INSERT INTO locations (location_name) VALUES ($1) RETURNING id",
      [`Deal cleanup test ${suffix}`],
    );
    const locationId = location.rows[0].id;
    const customer = await client.query(
      "INSERT INTO customers (first_name, last_name) VALUES ('Deal', 'Cleanup Test') RETURNING id",
    );
    const customerId = customer.rows[0].id;
    const vehicle = await client.query(
      `INSERT INTO vehicles (vin, year, make, model, state, location_id, customer_id, sale_status)
       VALUES ($1, 2020, 'Test', 'Vehicle', 'IN', $2, $3, 'sold') RETURNING id`,
      [`CLEANUP${suffix.replaceAll("-", "").slice(0, 10).toUpperCase()}`, locationId, customerId],
    );
    const vehicleId = vehicle.rows[0].id;

    const dealIds = {};
    for (const name of ["A", "B", "C"]) {
      const deal = await client.query(
        `INSERT INTO deals (deal_number, customer_id, location_id, vehicle_id)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [`CLEANUP-${name}-${suffix}`, customerId, locationId, name === "A" ? vehicleId : null],
      );
      dealIds[name] = deal.rows[0].id;
    }

    await client.query("UPDATE vehicles SET deal_id = $1, deal_number = $2 WHERE id = $3", [
      dealIds.A,
      `CLEANUP-A-${suffix}`,
      vehicleId,
    ]);
    await client.query(
      "INSERT INTO deal_vehicles (deal_id, vehicle_id) VALUES ($1, $2), ($3, $2)",
      [dealIds.A, vehicleId, dealIds.B],
    );

    await client.query("UPDATE vehicles SET deal_number = $1 WHERE id = $2", [
      `CLEANUP-C-${suffix}`,
      vehicleId,
    ]);
    await syncDealForVehicle(client, vehicleId, null);
    assert.deepEqual(
      await memberships(client, vehicleId),
      [dealIds.B, dealIds.C].sort(),
      "changing the primary deal must keep unrelated memberships",
    );
    const afterChange = await client.query(
      "SELECT id, vehicle_id FROM deals WHERE id = ANY($1::uuid[])",
      [[dealIds.A, dealIds.C]],
    );
    const byId = Object.fromEntries(afterChange.rows.map((row) => [row.id, row]));
    assert.equal(byId[dealIds.A].vehicle_id, null, "the previous primary deal must release the vehicle");
    assert.equal(byId[dealIds.C].vehicle_id, vehicleId, "the new primary deal must point at the vehicle");

    await client.query("UPDATE vehicles SET deal_number = NULL WHERE id = $1", [vehicleId]);
    await syncDealForVehicle(client, vehicleId, null);
    assert.deepEqual(
      await memberships(client, vehicleId),
      [dealIds.B],
      "clearing the primary deal must keep unrelated memberships",
    );
    const cleared = await client.query("SELECT deal_id FROM vehicles WHERE id = $1", [vehicleId]);
    assert.equal(cleared.rows[0].deal_id, null, "clearing the deal number must clear vehicles.deal_id");
    const clearedPrimary = await client.query("SELECT vehicle_id FROM deals WHERE id = $1", [dealIds.C]);
    assert.equal(clearedPrimary.rows[0].vehicle_id, null, "the cleared primary deal must release the vehicle");

    // Re-link A, then clear it. This covers the clear path when the previous
    // primary deal is not the deal most recently created by the test.
    await client.query("UPDATE vehicles SET deal_number = $1 WHERE id = $2", [
      `CLEANUP-A-${suffix}`,
      vehicleId,
    ]);
    await syncDealForVehicle(client, vehicleId, null);
    assert.deepEqual(
      await memberships(client, vehicleId),
      [dealIds.A, dealIds.B].sort(),
      "re-linking a primary deal must preserve the existing unrelated membership",
    );
    await client.query("UPDATE vehicles SET deal_number = NULL WHERE id = $1", [vehicleId]);
    await syncDealForVehicle(client, vehicleId, null);
    assert.deepEqual(
      await memberships(client, vehicleId),
      [dealIds.B],
      "clearing a re-linked primary deal must keep unrelated memberships",
    );
    const reCleared = await client.query("SELECT vehicle_id FROM deals WHERE id = $1", [dealIds.A]);
    assert.equal(reCleared.rows[0].vehicle_id, null, "the re-linked primary deal must release the vehicle");

    console.log("PASS primary-deal change keeps unrelated memberships");
    console.log("PASS primary-deal clear keeps unrelated memberships");
    console.log("PASS clearing a re-linked primary deal keeps unrelated memberships");
  } finally {
    if (transactionOpen) await client.query("ROLLBACK").catch(() => undefined);
    await client.end();
  }
}

main().catch((error) => {
  console.error("FAIL:", error.message);
  process.exit(1);
});
