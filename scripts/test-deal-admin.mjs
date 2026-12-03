import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { Client, types } = require("pg");

// Match lib/db.ts so DATE columns are plain YYYY-MM-DD values.
types.setTypeParser(1082, (value) => value);

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const libRoot = path.join(projectRoot, "lib");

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

function loadAdminModules() {
  const dir = mkdtempSync(path.join(tmpdir(), "vip-deal-admin-"));
  for (const entry of readdirSync(libRoot, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
    const full = path.join(entry.parentPath ?? entry.path, entry.name);
    const relative = path.relative(libRoot, full);
    const target = path.join(dir, relative.replace(/\.ts$/, ".js"));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(
      target,
      ts.transpileModule(readFileSync(full, "utf8"), {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          esModuleInterop: true,
        },
        fileName: relative,
      }).outputText,
    );
  }

  // The test owns one client and transaction. The stub makes the compiled lib
  // use that client without opening a nested pool connection.
  writeFileSync(
    path.join(dir, "db.js"),
    [
      "exports.query = (text, params) => global.__dealAdminClient.query(text, params).then((r) => r.rows);",
      "exports.withTransaction = (fn) => fn(global.__dealAdminClient);",
      "",
    ].join("\n"),
  );

  const load = createRequire(path.join(dir, "load.cjs"));
  return {
    dir,
    deals: load("./deals.js"),
    admin: load("./deal-admin.js"),
    customers: load("./customers.js"),
  };
}

async function dealLocation(client, dealId) {
  const result = await client.query("SELECT location_id FROM deals WHERE id = $1", [dealId]);
  return result.rows[0]?.location_id ?? null;
}

async function dealCount(client, dealNumber, customerId) {
  const result = await client.query(
    "SELECT COUNT(*)::int AS total FROM deals WHERE lower(deal_number) = lower($1) AND customer_id = $2",
    [dealNumber, customerId],
  );
  return result.rows[0].total;
}

async function main() {
  const modules = loadAdminModules();
  let client = null;
  let transactionOpen = false;

  try {
    client = new Client({ connectionString: localConnectionString() });
    await client.connect();
    global.__dealAdminClient = client;
    await client.query("BEGIN");
    transactionOpen = true;

    const suffix = crypto.randomUUID();
    const vin = (prefix) => `${prefix}${suffix.replaceAll("-", "").slice(0, 10).toUpperCase()}`;

    const locations = await client.query(
      "INSERT INTO locations (location_name) VALUES ($1), ($2) RETURNING id",
      [`Deal admin test A ${suffix}`, `Deal admin test B ${suffix}`],
    );
    const [locationA, locationB] = locations.rows;
    const customerA = await client.query(
      "INSERT INTO customers (first_name, last_name) VALUES ('Deal', 'Edit Test') RETURNING id",
    );
    const customerB = await client.query(
      "INSERT INTO customers (first_name, last_name) VALUES ('Keep', 'Other') RETURNING id",
    );
    const customerAId = customerA.rows[0].id;
    const customerBId = customerB.rows[0].id;

    const vehicles = await client.query(
      `INSERT INTO vehicles
         (vin, year, make, model, state, location_id, customer_id, sale_status,
          customer_name, customer_phone, customer_email, purchase_date, sale_date)
       VALUES
         ($1, 2020, 'Test', 'One', 'IN', $4, $5, 'sold', 'Deal Edit Test', '3175550001', 'deal@example.test', '2024-01-01', '2024-01-02'),
         ($2, 2021, 'Test', 'Two', 'IN', $4, $5, 'sold', 'Deal Edit Test', '3175550001', 'deal@example.test', NULL, NULL),
         ($3, 2022, 'Test', 'Three', 'IN', $4, $6, 'sold', 'Keep Other', '3175550002', 'keep@example.test', NULL, NULL)
       RETURNING id`,
      [vin("EDIT1"), vin("EDIT2"), vin("EDIT3"), locationA.id, customerAId, customerBId],
    );
    const [vehicleOne, vehicleTwo, vehicleThree] = vehicles.rows.map((row) => row.id);
    await client.query(
      "INSERT INTO customer_vehicles (customer_id, vehicle_id) VALUES ($1, $2), ($1, $3)",
      [customerAId, vehicleOne, vehicleTwo],
    );

    const expenses = await client.query(
      `INSERT INTO expenses
         (expense_date, description, category, amount, customer_id, customer_name)
       VALUES
         (CURRENT_DATE, 'Direct expense', 'title_fees', 10, $1, 'Deal Edit Test'),
         (CURRENT_DATE, 'Vehicle expense', 'title_fees', 20, NULL, 'Deal Edit Test'),
         (CURRENT_DATE, 'Other customer expense', 'title_fees', 30, $2, 'Keep Other')
       RETURNING id`,
      [customerAId, customerBId],
    );
    const [directExpense, vehicleExpense, otherCustomerExpense] = expenses.rows.map(
      (row) => row.id,
    );
    await client.query(
      "INSERT INTO expense_vehicles (expense_id, vehicle_id) VALUES ($1, $2), ($3, $2)",
      [vehicleExpense, vehicleOne, otherCustomerExpense],
    );
    const note = await client.query(
      "INSERT INTO customer_notes (customer_id, body) VALUES ($1, 'note') RETURNING id",
      [customerAId],
    );

    const dealNumber = `ADMIN-${suffix}`;
    const created = await modules.admin.createCustomerDeal(
      customerAId,
      {
        deal_number: dealNumber,
        location_id: locationA.id,
        purchase_date: null,
        sale_date: null,
        vehicle_id: vehicleOne,
      },
      null,
    );
    assert.equal(created?.existing, false, "the first save creates the deal");
    const dealId = created.deal.id;

    const moved = await modules.admin.updateCustomerDeal(dealId, {
      deal_number: dealNumber,
      location_id: locationB.id,
      purchase_date: "2025-01-10",
      sale_date: "2025-02-10",
      vehicle_id: vehicleOne,
    });
    assert.ok(moved && "deal" in moved, "editing the deal location succeeds");
    assert.equal(moved.deal.location_id, locationB.id);
    assert.equal(moved.deal.purchase_date, "2025-01-10");
    assert.equal(moved.deal.sale_date, "2025-02-10");

    await modules.deals.syncDealForVehicle(client, vehicleOne, null);
    assert.equal(
      await dealLocation(client, dealId),
      locationB.id,
      "saving the vehicle keeps the edited deal location",
    );
    assert.equal(
      await dealCount(client, dealNumber, customerAId),
      1,
      "saving the vehicle does not split the deal",
    );
    const datesAfterSave = await client.query(
      "SELECT purchase_date, sale_date FROM deals WHERE id = $1",
      [dealId],
    );
    assert.equal(datesAfterSave.rows[0].purchase_date, "2025-01-10");
    assert.equal(datesAfterSave.rows[0].sale_date, "2025-02-10");
    let vehicleRow = await client.query(
      "SELECT deal_id, deal_number, location_id FROM vehicles WHERE id = $1",
      [vehicleOne],
    );
    assert.equal(vehicleRow.rows[0].deal_id, dealId, "the vehicle stays on the edited deal");
    assert.equal(vehicleRow.rows[0].deal_number, dealNumber);
    assert.equal(vehicleRow.rows[0].location_id, locationA.id, "the vehicle lot is not moved");

    const reassigned = await modules.admin.updateCustomerDeal(dealId, {
      deal_number: `${dealNumber}-B`,
      location_id: locationB.id,
      purchase_date: "2025-03-01",
      sale_date: "2025-03-02",
      vehicle_id: vehicleTwo,
    });
    assert.ok(reassigned && "deal" in reassigned, "editing the deal vehicle succeeds");
    assert.equal(reassigned.deal.vehicle_id, vehicleTwo);
    assert.equal(reassigned.deal.deal_number, `${dealNumber}-B`);

    const oldVehicle = await client.query(
      "SELECT deal_id, deal_number FROM vehicles WHERE id = $1",
      [vehicleOne],
    );
    assert.equal(oldVehicle.rows[0].deal_id, null, "the old primary vehicle is detached");
    assert.equal(oldVehicle.rows[0].deal_number, null, "the old primary loses the deal number");
    const oldMembership = await client.query(
      "SELECT 1 FROM deal_vehicles WHERE deal_id = $1 AND vehicle_id = $2",
      [dealId, vehicleOne],
    );
    assert.equal(oldMembership.rowCount, 0, "the old primary membership is removed");

    vehicleRow = await client.query(
      "SELECT deal_id, deal_number FROM vehicles WHERE id = $1",
      [vehicleTwo],
    );
    assert.equal(vehicleRow.rows[0].deal_id, dealId, "the new vehicle becomes primary");
    assert.equal(vehicleRow.rows[0].deal_number, `${dealNumber}-B`);

    await modules.deals.syncDealForVehicle(client, vehicleTwo, null);
    assert.equal(
      await dealLocation(client, dealId),
      locationB.id,
      "the reassigned deal keeps its edited location",
    );
    assert.equal(
      await dealCount(client, `${dealNumber}-B`, customerAId),
      1,
      "the reassigned deal is not split",
    );

    const renamedNumber = `${dealNumber}-C`;
    const renamed = await modules.admin.updateCustomerDeal(dealId, {
      deal_number: renamedNumber,
      location_id: locationB.id,
      purchase_date: null,
      sale_date: null,
      vehicle_id: vehicleTwo,
    });
    assert.ok(renamed && "deal" in renamed, "renaming the deal succeeds");
    await modules.deals.syncDealForVehicle(client, vehicleTwo, null);
    assert.equal(
      await dealCount(client, renamedNumber, customerAId),
      1,
      "a renamed deal is not split by a vehicle save",
    );
    vehicleRow = await client.query("SELECT deal_number FROM vehicles WHERE id = $1", [vehicleTwo]);
    assert.equal(vehicleRow.rows[0].deal_number, renamedNumber);

    const otherNumber = `${dealNumber}-OTHER`;
    const other = await modules.admin.createCustomerDeal(
      customerAId,
      {
        deal_number: otherNumber,
        location_id: locationB.id,
        purchase_date: null,
        sale_date: null,
        vehicle_id: vehicleTwo,
      },
      null,
    );
    const conflict = await modules.admin.updateCustomerDeal(dealId, {
      deal_number: otherNumber,
      location_id: locationB.id,
      purchase_date: null,
      sale_date: null,
      vehicle_id: vehicleTwo,
    });
    assert.ok(conflict && "conflict" in conflict, "a duplicate number is rejected");
    assert.equal(conflict.conflict, other.deal.id);

    assert.equal(await modules.customers.deleteCustomer(customerAId), true);

    const legacy = await client.query(
      `SELECT id, customer_id, customer_name, customer_phone, customer_email
         FROM vehicles WHERE id = ANY($1::uuid[]) ORDER BY year`,
      [[vehicleOne, vehicleTwo, vehicleThree]],
    );
    for (const vehicle of legacy.rows.slice(0, 2)) {
      assert.equal(vehicle.customer_id, null);
      assert.equal(vehicle.customer_name, null, "vehicle display name is cleared");
      assert.equal(vehicle.customer_phone, null, "vehicle display phone is cleared");
      assert.equal(vehicle.customer_email, null, "vehicle display email is cleared");
    }
    assert.equal(legacy.rows[2].customer_name, "Keep Other", "other customers are untouched");

    for (const [label, expenseId] of [
      ["direct", directExpense],
      ["vehicle-linked", vehicleExpense],
    ]) {
      const expense = await client.query("SELECT customer_name FROM expenses WHERE id = $1", [
        expenseId,
      ]);
      assert.equal(expense.rows[0].customer_name, null, `${label} expense name is cleared`);
    }
    const otherCustomerExpenseAfter = await client.query(
      "SELECT customer_id, customer_name FROM expenses WHERE id = $1",
      [otherCustomerExpense],
    );
    assert.equal(
      otherCustomerExpenseAfter.rows[0].customer_id,
      customerBId,
      "another customer's expense stays linked to that customer",
    );
    assert.equal(
      otherCustomerExpenseAfter.rows[0].customer_name,
      "Keep Other",
      "another customer's expense name is not cleared",
    );

    const noteAfter = await client.query("SELECT 1 FROM customer_notes WHERE id = $1", [
      note.rows[0].id,
    ]);
    assert.equal(noteAfter.rowCount, 0, "customer notes are deleted");
    const ownershipAfter = await client.query(
      "SELECT 1 FROM customer_vehicles WHERE customer_id = $1",
      [customerAId],
    );
    assert.equal(ownershipAfter.rowCount, 0, "ownership history is deleted");

    const dealAfter = await client.query(
      "SELECT customer_id FROM deals WHERE id = ANY($1::uuid[])",
      [[dealId, other.deal.id]],
    );
    for (const deal of dealAfter.rows) {
      assert.equal(deal.customer_id, null, "deals are kept but unlinked");
    }

    const afterDelete = await client.query(
      "SELECT customer_name, customer_phone, customer_email, state FROM vehicles WHERE id = $1",
      [vehicleTwo],
    );
    await modules.customers.ensureCustomerForVehicle(
      client,
      {
        id: vehicleTwo,
        customer_name: afterDelete.rows[0].customer_name,
        customer_phone: afterDelete.rows[0].customer_phone,
        customer_email: afterDelete.rows[0].customer_email,
        state: afterDelete.rows[0].state,
      },
      null,
    );
    const recreated = await client.query(
      "SELECT 1 FROM customers WHERE lower(first_name || ' ' || last_name) = 'deal edit test'",
    );
    assert.equal(recreated.rowCount, 0, "the next vehicle save does not recreate the customer");

    console.log("PASS deal location edit survives the next vehicle save");
    console.log("PASS deal number, dates and vehicle edits persist");
    console.log("PASS duplicate deal numbers are rejected on edit");
    console.log("PASS customer deletion clears legacy vehicle and expense fields");
    console.log("PASS the deleted customer is not recreated on the next vehicle save");
  } finally {
    if (client && transactionOpen) await client.query("ROLLBACK").catch(() => undefined);
    if (client) await client.end().catch(() => undefined);
    rmSync(modules.dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error("FAIL:", error.message);
  process.exit(1);
});
