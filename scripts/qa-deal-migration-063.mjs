#!/usr/bin/env node
/**
 * Migration QA for 063_unify_deal_records.sql on a fresh disposable database.
 * Verifies safe legacy import, conflict preservation, and idempotent re-run.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Pool } from "pg";

const baseUrl = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const maintenanceUrl = baseUrl.replace(/\/[^/]+$/, "/postgres");
const dbName = `vip_mig_qa_${Date.now()}`;
const testUrl = baseUrl.replace(/\/[^/]+$/, `/${dbName}`);
let passed = 0;
const failures = [];

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main() {
  const adminPool = new Pool({ connectionString: maintenanceUrl });
  await adminPool.query(`CREATE DATABASE "${dbName}"`);
  await adminPool.end();
  let pool;
  try {
    execFileSync(process.execPath, ["scripts/migrate.mjs"], {
      env: { ...process.env, DATABASE_URL: testUrl },
      stdio: "pipe",
    });
    pool = new Pool({ connectionString: testUrl });
    const one = async (sql, params = []) => (await pool.query(sql, params)).rows[0];
    const loc = await one("SELECT id, name FROM locations ORDER BY name LIMIT 1");
    const customerA = await one(
      "INSERT INTO customers (first_name, last_name) VALUES ('MigQA','A') RETURNING id",
    );
    const customerB = await one(
      "INSERT INTO customers (first_name, last_name) VALUES ('MigQA','B') RETURNING id",
    );
    const vehicle = await one(
      `INSERT INTO vehicles (vin, year, make, model, status, customer_id,
                             dealership_location, vehicle_location, dealership_location_id, vehicle_location_id)
       VALUES ('1MIGRATIONQA00001', 2020, 'QA', 'Migration', 'in_inventory', $1, $2, $2, $3, $3)
       RETURNING id`,
      [customerA.id, loc.name, loc.id],
    );
    const dealMatch = await one(
      `INSERT INTO deals (deal_number, customer_id, vehicle_id, location_id, dealership_location, deal_date)
       VALUES ('MATCH-1', $1, $2, $3, $4, '2026-01-01') RETURNING id`,
      [customerA.id, vehicle.id, loc.id, loc.name],
    );
    await pool.query(
      `INSERT INTO deals (deal_number, customer_id, location_id, dealership_location, deal_date)
       VALUES ('CONFLICT-1', $1, $2, $3, '2026-02-02')`,
      [customerA.id, loc.id, loc.name],
    );
    const legacy = await pool.query(
      `INSERT INTO customer_deal_numbers
         (customer_id, deal_number, dealership_location_id, dealership_location, deal_date, vehicle_id, notes)
       VALUES
         ($1, 'MATCH-1', $3, $4, '2026-01-01', $5, 'legacy note'),
         ($2, 'CONFLICT-1', $3, $4, '2026-02-02', NULL, NULL),
         ($2, 'NEW-1', $3, $4, '2026-03-03', $5, NULL)
       RETURNING id, deal_number`,
      [customerA.id, customerB.id, loc.id, loc.name, vehicle.id],
    );
    const ids = Object.fromEntries(legacy.rows.map((r) => [r.deal_number, r.id]));
    const sql = readFileSync("db/migrations/063_unify_deal_records.sql", "utf8");
    await pool.query(sql);
    await pool.query(sql); // idempotent re-run

    const imported = await one(
      "SELECT id, deal_number, customer_id, vehicle_id, deal_date::text, notes, legacy_customer_deal_number_id FROM deals WHERE lower(btrim(deal_number)) = 'match-1'",
    );
    check("Fresh database migrates all migrations and imports compatible legacy deal with new profile fields",
      imported?.id === dealMatch.id && imported?.notes === "legacy note" && imported?.legacy_customer_deal_number_id === ids["MATCH-1"] && imported?.deal_date === "2026-01-01");

    const conflicts = await pool.query("SELECT * FROM deal_migration_conflicts ORDER BY deal_number");
    const conflictByNumber = Object.fromEntries(conflicts.rows.map((r) => [r.deal_number, r]));
    check("Conflicting deal with another customer is not auto-merged and is recorded for review",
      conflictByNumber["CONFLICT-1"]?.reason.includes("different_customer") &&
      (await one("SELECT customer_id FROM deals WHERE deal_number = 'CONFLICT-1'"))?.customer_id === customerA.id);
    check("Legacy deal for a vehicle belonging to another customer is not imported and is recorded for review",
      conflictByNumber["NEW-1"]?.reason.includes("vehicle_belongs_to_other_customer") &&
      !(await one("SELECT id FROM deals WHERE deal_number = 'NEW-1'")));
    check("Legacy rows remain preserved, no duplicate deals created, and conflict records are not duplicated on re-run",
      (await one("SELECT COUNT(*)::int AS n FROM customer_deal_numbers")).n === 3 &&
      (await one("SELECT COUNT(*)::int AS n FROM deals")).n === 2 &&
      (await one("SELECT COUNT(*)::int AS n FROM deal_migration_conflicts")).n === 2);
  } finally {
    if (pool) await pool.end();
    const cleanupPool = new Pool({ connectionString: maintenanceUrl });
    await cleanupPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await cleanupPool.query(`DROP DATABASE IF EXISTS "${dbName}"`).catch(() => {});
    });
    await cleanupPool.end();
  }
}

try {
  await main();
} catch (error) {
  console.error("FATAL", error);
  failures.push(`Fatal: ${error.message}`);
}
console.log(`\n${passed}/${passed + failures.length} deal migration checks passed`);
if (failures.length) {
  console.log("FAILED:");
  for (const failure of failures) console.log(` - ${failure}`);
  process.exitCode = 1;
}
