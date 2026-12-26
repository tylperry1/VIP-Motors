#!/usr/bin/env node
/**
 * Read-only export of the production Smart State Forms vehicle and its related
 * customer, deal, location, dealer, and schema relationship evidence.
 *
 * Safety: connects to PROD_URL, opens a READ ONLY transaction, runs SELECT
 * queries only, and rolls back. It never writes to production.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(new URL("../package.json", import.meta.url));
const { Client } = require("pg");

const PROD_URL = process.env.PROD_URL;
if (!PROD_URL) {
  console.error("PROD_URL is required.");
  process.exit(1);
}

// Vehicle shown in the Smart State Forms screenshot: Ohio BMV 4334 with empty
// body type and empty dealer fields. VIN 3LN6L5E90HR660519 (2017 Lincoln MKZ).
const VEHICLE_ID = process.env.PROD_VEHICLE_ID || "6099c4eb-0143-499f-98c9-6cce3ce76deb";
const ARTIFACT_DIR = path.resolve("qa-artifacts/smart-forms/production");
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

const client = new Client({ connectionString: PROD_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
await client.query("BEGIN TRANSACTION READ ONLY");
await client.query("SET LOCAL statement_timeout = '20s'");

const one = async (sql, params = []) => (await client.query(sql, params)).rows[0] ?? null;
const all = async (sql, params = []) => (await client.query(sql, params)).rows;

const out = { exported_at: new Date().toISOString(), vehicle_id: VEHICLE_ID, read_only: true };

out.vehicle = await one(
  `SELECT id, vin, year, make, model, trim, body_style, exterior_color, deal_number,
          customer_id, deal_id, status, dealership_location, dealership_location_id,
          vehicle_location, vehicle_location_id, created_at, updated_at, deleted_at
     FROM vehicles WHERE id = $1`,
  [VEHICLE_ID],
);
if (!out.vehicle) throw new Error(`Production vehicle ${VEHICLE_ID} was not found.`);

if (out.vehicle.customer_id) {
  out.customer = await one(
    `SELECT c.id, c.customer_number, c.first_name, c.last_name, c.phone, c.email,
            c.address_line1, c.city, c.state, c.zip, c.mailing_address_line1,
            c.mailing_city, c.mailing_state, c.mailing_zip, c.contact_id,
            c.dealership_location_id, c.dealership_location,
            ct.business_name, ct.phone AS contact_phone, ct.email AS contact_email,
            ct.address_line1 AS contact_address, ct.city AS contact_city,
            ct.state AS contact_state, ct.zip AS contact_zip,
            ct.mailing_address_line1 AS contact_mailing_address,
            ct.mailing_city AS contact_mailing_city, ct.mailing_state AS contact_mailing_state,
            ct.mailing_zip AS contact_mailing_zip
       FROM customers c
       LEFT JOIN contacts ct ON ct.id = c.contact_id
      WHERE c.id = $1`,
    [out.vehicle.customer_id],
  );
}

out.deals = await all(
  `SELECT id, deal_number, customer_id, vehicle_id, location_id, dealership_location,
          deal_date, created_at, updated_at
     FROM deals WHERE vehicle_id = $1 OR ($2::uuid IS NOT NULL AND id = $2::uuid)`,
  [VEHICLE_ID, out.vehicle.deal_id],
);

const locationId = out.vehicle.dealership_location_id
  ?? (await one(
    `SELECT id FROM locations WHERE lower(name) = lower(btrim(COALESCE($1, ''))) LIMIT 1`,
    [out.vehicle.dealership_location],
  ))?.id
  ?? null;

out.location = locationId
  ? await one(
      `SELECT id, name, active, is_dealership, location_type, organization_type,
              organization_id, organization_name, street_address, city, state, zip,
              phone, email, updated_at
         FROM locations WHERE id = $1`,
      [locationId],
    )
  : null;

// Every dealer relationship path that could link the selected location.
out.dealer_matches = locationId
  ? await all(
      `SELECT d.id, d.name, d.license_number, d.phone, d.email, d.address, d.city,
              d.state, d.zip, d.contact_id,
              d.dealership_location_id, d.dealership_location,
              CASE
                WHEN d.dealership_location_id = $1 THEN 'dealership_location_id'
                WHEN l.organization_type = 'dealer' AND l.organization_id = d.id THEN 'location_organization'
                WHEN dl.dealer_id IS NOT NULL AND COALESCE(dl.is_primary, false) THEN 'dealer_locations_primary'
                WHEN dl.dealer_id IS NOT NULL THEN 'dealer_locations'
                WHEN lower(btrim(COALESCE(d.dealership_location, ''))) = lower(btrim(l.name)) THEN 'dealer_location_name'
                WHEN lower(btrim(d.name)) = lower(btrim(l.name)) THEN 'dealer_name_exact'
                WHEN regexp_replace(lower(btrim(d.name)), '[,.]+', '', 'g') = regexp_replace(lower(btrim(l.name)), '[,.]+', '', 'g') THEN 'dealer_name_punctuation'
                ELSE 'none'
              END AS match_reason,
              dl.is_primary, dl.label
         FROM dealers d
         CROSS JOIN locations l
         LEFT JOIN dealer_locations dl ON dl.dealer_id = d.id AND dl.location_id = l.id
        WHERE l.id = $1 AND d.deleted_at IS NULL
          AND (
            d.dealership_location_id = $1
            OR dl.dealer_id IS NOT NULL
            OR (l.organization_type = 'dealer' AND l.organization_id = d.id)
            OR lower(btrim(COALESCE(d.dealership_location, ''))) = lower(btrim(l.name))
            OR lower(btrim(d.name)) = lower(btrim(l.name))
            OR regexp_replace(lower(btrim(d.name)), '[,.]+', '', 'g') = regexp_replace(lower(btrim(l.name)), '[,.]+', '', 'g')
          )
        ORDER BY d.created_at ASC`,
      [locationId],
    )
  : [];

out.dealer_contact = out.dealer_matches?.[0]?.contact_id
  ? await one(
      `SELECT id, contact_number, business_name, first_name, last_name, phone, email,
              address_line1, city, state, zip, mailing_address_line1, mailing_city,
              mailing_state, mailing_zip, dealership_location_id, dealership_location,
              job_title, preferred_contact_method
         FROM contacts WHERE id = $1`,
      [out.dealer_matches[0].contact_id],
    )
  : null;

out.employee_profile_fields = await all(
  `SELECT id, name, email, job_title, phone FROM users WHERE is_active = true ORDER BY name`,
);

// Read-only schema and relationship evidence across the production database.
out.schema_evidence = {
  dealer_columns: (await all(
    `SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema='public' AND table_name='dealers' ORDER BY ordinal_position`,
  )).map((r) => `${r.column_name}:${r.data_type}`),
  vehicle_columns: (await all(
    `SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema='public' AND table_name='vehicles' ORDER BY ordinal_position`,
  )).map((r) => `${r.column_name}:${r.data_type}`),
  has_mileage_or_plate_column: (await one(
    `SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema='public' AND table_name='vehicles'
        AND (column_name ILIKE '%mile%' OR column_name ILIKE '%odometer%' OR column_name ILIKE '%plate%')`,
  )).n > 0,
  dealers_total: (await one("SELECT count(*)::int AS n FROM dealers WHERE deleted_at IS NULL")).n,
  dealers_with_explicit_location_link: (await one(
    "SELECT count(*)::int AS n FROM dealers WHERE deleted_at IS NULL AND dealership_location_id IS NOT NULL",
  )).n,
  dealers_with_legacy_location_name: (await one(
    "SELECT count(*)::int AS n FROM dealers WHERE deleted_at IS NULL AND NULLIF(btrim(COALESCE(dealership_location, '')), '') IS NOT NULL",
  )).n,
  dealers_with_license_number: (await one(
    "SELECT count(*)::int AS n FROM dealers WHERE deleted_at IS NULL AND NULLIF(btrim(COALESCE(license_number, '')), '') IS NOT NULL",
  )).n,
  dealers_with_address_fields: (await one(
    `SELECT count(*)::int AS n FROM dealers WHERE deleted_at IS NULL AND (
       NULLIF(btrim(COALESCE(address, '')), '') IS NOT NULL
       OR NULLIF(btrim(COALESCE(city, '')), '') IS NOT NULL
       OR NULLIF(btrim(COALESCE(state, '')), '') IS NOT NULL
       OR NULLIF(btrim(COALESCE(zip, '')), '') IS NOT NULL
       OR NULLIF(btrim(COALESCE(phone, '')), '') IS NOT NULL
       OR NULLIF(btrim(COALESCE(email, '')), '') IS NOT NULL
     )`,
  )).n,
  dealer_locations_rows: (await one("SELECT count(*)::int AS n FROM dealer_locations")).n,
  locations_total: (await one("SELECT count(*)::int AS n FROM locations")).n,
  locations_with_organization_link: (await one(
    "SELECT count(*)::int AS n FROM locations WHERE organization_type IS NOT NULL OR organization_id IS NOT NULL",
  )).n,
  locations_with_address_fields: (await one(
    `SELECT count(*)::int AS n FROM locations WHERE
       NULLIF(btrim(COALESCE(street_address, '')), '') IS NOT NULL
       OR NULLIF(btrim(COALESCE(city, '')), '') IS NOT NULL
       OR NULLIF(btrim(COALESCE(state, '')), '') IS NOT NULL
       OR NULLIF(btrim(COALESCE(zip, '')), '') IS NOT NULL
       OR NULLIF(btrim(COALESCE(phone, '')), '') IS NOT NULL
       OR NULLIF(btrim(COALESCE(email, '')), '') IS NOT NULL`,
  )).n,
  dealership_locations_matching_dealer_name_exact: await all(
    `SELECT l.id AS location_id, l.name AS location_name, l.active AS location_active,
            d.id AS dealer_id, d.name AS dealer_name
       FROM locations l
       JOIN dealers d ON d.deleted_at IS NULL AND lower(btrim(d.name)) = lower(btrim(l.name))
      ORDER BY l.name`,
  ),
  dealership_locations_matching_dealer_contact_business_name: await all(
    `SELECT l.id AS location_id, l.name AS location_name,
            d.id AS dealer_id, d.name AS dealer_name, ct.business_name
       FROM locations l
       JOIN dealers d ON d.deleted_at IS NULL
       JOIN contacts ct ON ct.id = d.contact_id
      WHERE lower(btrim(ct.business_name)) = lower(btrim(l.name))
      ORDER BY l.name`,
  ),
  dealer_contact_fields: await all(
    `SELECT d.name AS dealer_name, d.contact_id,
            ct.business_name, ct.phone, ct.email, ct.address_line1, ct.city, ct.state, ct.zip
       FROM dealers d
       LEFT JOIN contacts ct ON ct.id = d.contact_id
      WHERE d.deleted_at IS NULL
      ORDER BY d.name`,
  ),
  templates: await all(
    `SELECT t.id, t.state_code, t.form_number, t.name, t.active,
            v.id AS version_id, v.revision, v.is_current,
            jsonb_array_length(COALESCE(v.field_mapping, '[]'::jsonb)) AS mapping_field_count,
            v.field_mapping
       FROM smart_form_templates t
       LEFT JOIN smart_form_template_versions v ON v.template_id = t.id AND v.is_current = true
      ORDER BY t.state_code, t.form_number`,
  ),
  smart_form_generations_count: (await one("SELECT count(*)::int AS n FROM smart_form_generations")).n,
};

await client.query("ROLLBACK");
await client.end();

const target = path.join(ARTIFACT_DIR, "production-vehicle-export.json");
fs.writeFileSync(target, JSON.stringify(out, null, 2));
console.log(`Exported read-only production vehicle ${out.vehicle.vin} to ${target}`);
console.log(`Dealer matches for location ${out.location?.name}: ${out.dealer_matches.map((d) => `${d.name} (${d.match_reason})`).join(", ") || "none"}`);
