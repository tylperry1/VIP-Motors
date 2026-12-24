#!/usr/bin/env node
/**
 * Read-only database integrity audit for VIP Motors.
 * Run with DATABASE_URL pointing at the database to inspect:
 *   node scripts/audit-database-integrity.mjs            (summary)
 *   node scripts/audit-database-integrity.mjs --json     (machine-readable evidence)
 *   node scripts/audit-database-integrity.mjs --details  (include affected rows)
 *
 * The script only runs SELECT queries. It never changes data.
 */
import pg from "pg";

const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}
const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
const client = new pg.Client({ connectionString, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
const asJson = process.argv.includes("--json");
const withDetails = process.argv.includes("--details") || asJson;
await client.connect();

const CHECKS = [
  {
    key: "duplicate_vin_active",
    severity: "CRITICAL",
    title: "Duplicate active VINs",
    sql: `SELECT upper(vin) AS vin, COUNT(*)::int AS count, string_agg(id::text, ',') AS ids
            FROM vehicles WHERE deleted_at IS NULL
           GROUP BY 1 HAVING COUNT(*) > 1`,
  },
  {
    key: "sold_without_deal",
    severity: "HIGH",
    title: "Sold vehicles without a linked deal",
    sql: `SELECT id, vin, year, make, model, status, deal_number, customer_id
            FROM vehicles
           WHERE deleted_at IS NULL AND status = 'sold' AND deal_id IS NULL`,
  },
  {
    key: "sold_without_deal_number",
    severity: "HIGH",
    title: "Sold vehicles without a deal number",
    sql: `SELECT id, vin, year, make, model, status, deal_id
            FROM vehicles
           WHERE deleted_at IS NULL AND status = 'sold'
             AND NULLIF(btrim(COALESCE(deal_number, '')), '') IS NULL`,
  },
  {
    key: "wholesale_retail_deal",
    severity: "MEDIUM",
    title: "Wholesale vehicles linked to a retail deal row",
    sql: `SELECT v.id, v.vin, v.year, v.make, v.model, v.deal_id, d.deal_number
            FROM vehicles v JOIN deals d ON d.id = v.deal_id
           WHERE v.deleted_at IS NULL AND v.status = 'wholesale'`,
  },
  {
    key: "deal_vehicle_mismatch",
    severity: "HIGH",
    title: "Vehicle.deal_id and deals.vehicle_id disagree",
    sql: `SELECT v.id AS vehicle_id, v.vin, v.deal_id, d.vehicle_id AS deal_points_to
            FROM vehicles v JOIN deals d ON d.id = v.deal_id
           WHERE v.deleted_at IS NULL AND d.vehicle_id IS DISTINCT FROM v.id`,
  },
  {
    key: "duplicate_deal_numbers",
    severity: "HIGH",
    title: "Duplicate normalized deal numbers",
    sql: `SELECT lower(btrim(deal_number)) AS normalized, COUNT(*)::int AS count, string_agg(id::text, ',') AS ids
            FROM deals WHERE NULLIF(btrim(deal_number), '') IS NOT NULL
           GROUP BY 1 HAVING COUNT(*) > 1`,
  },
  {
    key: "multiple_deals_per_vehicle",
    severity: "MEDIUM",
    title: "More than one deal row linked to one vehicle",
    sql: `SELECT vehicle_id, COUNT(*)::int AS count, string_agg(deal_number, ', ') AS deal_numbers
            FROM deals WHERE vehicle_id IS NOT NULL
           GROUP BY 1 HAVING COUNT(*) > 1`,
  },
  {
    key: "deal_number_missing_on_vehicle",
    severity: "MEDIUM",
    title: "Vehicle has a deal_id but its deal row has no matching deal number",
    sql: `SELECT v.id, v.vin, v.deal_number AS vehicle_deal_number, d.deal_number AS deal_row_number
            FROM vehicles v JOIN deals d ON d.id = v.deal_id
           WHERE v.deleted_at IS NULL
             AND lower(btrim(COALESCE(v.deal_number, ''))) <> lower(btrim(COALESCE(d.deal_number, '')))`,
  },
  {
    key: "verified_missing_location",
    severity: "HIGH",
    title: "Physical location marked verified without a real location",
    sql: `SELECT id, vehicle_id, physical_location, physical_location_verified_at
            FROM title_records
           WHERE deleted_at IS NULL AND physical_location_verified = true
             AND (NULLIF(btrim(COALESCE(physical_location, '')), '') IS NULL
                  OR physical_location ~* '(unknown|needs verification)')`,
  },
  {
    key: "verified_without_timestamp",
    severity: "HIGH",
    title: "Physical location marked verified without verification time (needs migration 062)",
    sql: `SELECT id, vehicle_id, physical_location, physical_location_verified
            FROM title_records
           WHERE deleted_at IS NULL AND physical_location_verified = true
             AND physical_location_verified_at IS NULL`,
  },
  {
    key: "unverified_locations",
    severity: "INFO",
    title: "Title records with unverified or missing physical location",
    sql: `SELECT id, vehicle_id, title_status, physical_location, physical_location_verified
            FROM title_records
           WHERE deleted_at IS NULL
             AND (physical_location_verified = false
                  OR NULLIF(btrim(COALESCE(physical_location, '')), '') IS NULL
                  OR physical_location ~* '(unknown|needs verification)')`,
  },
  {
    key: "title_without_transaction",
    severity: "MEDIUM",
    title: "Title records with no title transaction",
    sql: `SELECT tr.id, tr.vehicle_id, tr.title_status
            FROM title_records tr
           WHERE tr.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM title_transactions t
                              WHERE t.vehicle_id = tr.vehicle_id AND t.deleted_at IS NULL)`,
  },
  {
    key: "title_orphan_transactions",
    severity: "CRITICAL",
    title: "Title transactions for missing vehicles (archived vehicle history is preserved)",
    sql: `SELECT t.id, t.vehicle_id, t.transaction_type
            FROM title_transactions t
            LEFT JOIN vehicles v ON v.id = t.vehicle_id
           WHERE t.deleted_at IS NULL AND v.id IS NULL`,
  },
  {
    key: "title_orphan_movements",
    severity: "HIGH",
    title: "Title movements for missing vehicles (archived vehicle history is preserved)",
    sql: `SELECT m.id, m.vehicle_id, m.title_record_id, m.new_location
            FROM title_movements m
            LEFT JOIN vehicles v ON v.id = m.vehicle_id
           WHERE v.id IS NULL`,
  },
  {
    key: "custody_mismatch",
    severity: "HIGH",
    title: "Current title record physical location differs from latest recorded movement",
    sql: `WITH latest AS (
            SELECT DISTINCT ON (vehicle_id) vehicle_id, new_location, moved_at
              FROM title_movements ORDER BY vehicle_id, moved_at DESC, created_at DESC
          )
          SELECT tr.id, tr.vehicle_id, tr.physical_location, l.new_location AS latest_movement_location, l.moved_at
            FROM title_records tr JOIN latest l ON l.vehicle_id = tr.vehicle_id
           WHERE tr.deleted_at IS NULL AND tr.physical_location IS DISTINCT FROM l.new_location`,
  },
  {
    key: "movement_custodian_mismatch",
    severity: "LOW",
    title: "Current custodian differs from latest movement custodian",
    sql: `WITH latest AS (
            SELECT DISTINCT ON (vehicle_id) vehicle_id, new_custodian, moved_at
              FROM title_movements ORDER BY vehicle_id, moved_at DESC, created_at DESC
          )
          SELECT tr.id, tr.vehicle_id, tr.physical_custodian, l.new_custodian AS latest_movement_custodian, l.moved_at
            FROM title_records tr JOIN latest l ON l.vehicle_id = tr.vehicle_id
           WHERE tr.deleted_at IS NULL AND l.new_custodian IS NOT NULL
             AND tr.physical_custodian IS DISTINCT FROM l.new_custodian`,
  },
  {
    key: "physical_location_missing",
    severity: "HIGH",
    title: "Title records with no physical title location",
    sql: `SELECT tr.id, tr.vehicle_id, v.vin, v.year, v.make, v.model, tr.title_status, tr.processing_status
            FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id
           WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL
             AND NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NULL`,
  },
  {
    key: "customer_vehicle_conflict",
    severity: "MEDIUM",
    title: "Vehicle customer differs from its current customer_vehicles link",
    sql: `SELECT v.id AS vehicle_id, v.vin, v.customer_id AS vehicle_customer_id, cv.customer_id AS link_customer_id
            FROM vehicles v JOIN customer_vehicles cv ON cv.vehicle_id = v.id AND cv.is_current = true
           WHERE v.deleted_at IS NULL AND v.customer_id IS DISTINCT FROM cv.customer_id`,
  },
  {
    key: "deal_customer_mismatch",
    severity: "MEDIUM",
    title: "Deal customer differs from the linked vehicle customer",
    sql: `SELECT d.id AS deal_id, d.deal_number, d.customer_id AS deal_customer_id, v.customer_id AS vehicle_customer_id, v.vin
            FROM deals d JOIN vehicles v ON v.id = d.vehicle_id
           WHERE v.deleted_at IS NULL AND d.customer_id IS NOT NULL AND v.customer_id IS NOT NULL
             AND d.customer_id <> v.customer_id`,
  },
  {
    key: "customer_vehicles_multiple_current",
    severity: "MEDIUM",
    title: "Multiple current customer links pointing at the same vehicle",
    sql: `SELECT vehicle_id, COUNT(*)::int AS current_links
            FROM customer_vehicles WHERE is_current = true
           GROUP BY 1 HAVING COUNT(*) > 1`,
  },
  {
    key: "orphan_attachments",
    severity: "HIGH",
    title: "Attachments whose parent record does not exist",
    sql: `SELECT a.id, a.entity_type, a.entity_id, a.original_filename
            FROM attachments a
           WHERE a.deleted_at IS NULL
             AND NOT (a.entity_type = 'vehicle' AND EXISTS (SELECT 1 FROM vehicles v WHERE v.id = a.entity_id))
             AND NOT (a.entity_type = 'title_record' AND EXISTS (SELECT 1 FROM title_records t WHERE t.id = a.entity_id))
             AND NOT (a.entity_type = 'title_transaction' AND EXISTS (SELECT 1 FROM title_transactions t WHERE t.id = a.entity_id))
             AND NOT (a.entity_type = 'customer' AND EXISTS (SELECT 1 FROM customers c WHERE c.id = a.entity_id))
             AND NOT (a.entity_type = 'customer_transfer' AND EXISTS (SELECT 1 FROM customer_transfers ct WHERE ct.id = a.entity_id))
             AND NOT (a.entity_type = 'expense' AND EXISTS (SELECT 1 FROM expenses e WHERE e.id = a.entity_id))
             AND NOT (a.entity_type = 'dealer' AND EXISTS (SELECT 1 FROM dealers d WHERE d.id = a.entity_id))
             AND NOT (a.entity_type = 'title_submission_batch' AND EXISTS (SELECT 1 FROM title_submission_batches b WHERE b.id = a.entity_id))
             AND NOT (a.entity_type = 'deal' AND EXISTS (SELECT 1 FROM deals d WHERE d.id = a.entity_id))
             AND NOT (a.entity_type = 'payment' AND EXISTS (SELECT 1 FROM employee_payments p WHERE p.id = a.entity_id))
             AND a.entity_type NOT IN ('bmv_requirement', 'bmv_library_form')`,
  },
  {
    key: "bmv_submission_without_transaction",
    severity: "HIGH",
    title: "Qualifying BMV submissions without their title transaction",
    sql: `SELECT s.id, s.vehicle_id, s.title_transaction_id, s.submission_date
            FROM title_bmv_submissions s
            LEFT JOIN title_transactions t ON t.id = s.title_transaction_id AND t.deleted_at IS NULL
           WHERE s.status = 'qualifying' AND t.id IS NULL`,
  },
  {
    key: "title_level_claim_conflict",
    severity: "LOW",
    title: "Vehicle marked wholesale while title still marked sold-related status",
    sql: `SELECT v.id, v.vin, v.status, tr.title_status
            FROM vehicles v JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
           WHERE v.deleted_at IS NULL AND v.status = 'wholesale' AND tr.title_status = 'with_customer'`,
  },
  {
    key: "state_rules_present",
    severity: "INFO",
    title: "Active states with no configured document requirements (review only)",
    sql: `SELECT s.code, s.name
            FROM bmv_states s
           WHERE s.active = true
             AND NOT EXISTS (
               SELECT 1 FROM title_document_requirements r
                WHERE r.active = true
                  AND (r.state_code = s.code OR r.state_code IN ('ALL', '*'))
             )
           ORDER BY s.code`,
  },
];

const results = [];
for (const check of CHECKS) {
  try {
    const rows = (await client.query(check.sql)).rows;
    results.push({
      ...check,
      status: rows.length === 0 ? "PASS" : "FINDING",
      count: rows.length,
      rows: withDetails ? rows : [],
    });
  } catch (error) {
    const code = error?.code;
    const missingSchema = code === "42P01" || code === "42703";
    results.push({
      ...check,
      status: missingSchema ? "SKIP" : "ERROR",
      count: null,
      message: missingSchema ? `Schema not present: ${error.message}` : String(error.message),
      rows: [],
    });
  }
}
await client.end();

if (asJson) {
  console.log(JSON.stringify({ generated_at: new Date().toISOString(), results }, null, 2));
} else {
  console.log(`VIP Motors database integrity audit`);
  console.log(`Checked: ${results.length}  PASS: ${results.filter((r) => r.status === "PASS").length}  FINDING: ${results.filter((r) => r.status === "FINDING").length}  ERROR/SKIP: ${results.filter((r) => r.status === "ERROR" || r.status === "SKIP").length}`);
  for (const result of results) {
    const marker = result.status === "PASS" ? "PASS" : result.status === "FINDING" ? "FIND" : result.status;
    console.log(`[${marker}] (${result.severity}) ${result.title}: ${result.count ?? result.message ?? ""}`);
    if (withDetails) {
      for (const row of result.rows.slice(0, 25)) console.log(`        ${JSON.stringify(row)}`);
      if (result.rows.length > 25) console.log(`        ... and ${result.rows.length - 25} more`);
    }
  }
}
const errors = results.filter((r) => r.status === "ERROR");
if (errors.length > 0 && !asJson) process.exitCode = 1;
