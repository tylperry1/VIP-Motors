#!/usr/bin/env node
/**
 * QA-only Smart State Forms checks against a local QA copy of the exported
 * production vehicle (VIN 3LN6L5E90HR660519, 2017 Lincoln MKZ, Ohio).
 * Never connects to production. Uses the local QA Postgres database only.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

const BASE = process.env.QA_BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const PYTHON = process.env.QA_PYTHON || "python3";
const PASSWORD = "QaPassw0rd!234";
const ARTIFACT_DIR = path.resolve("qa-artifacts/smart-forms");
const EXPORT_PATH = path.resolve(ARTIFACT_DIR, "production/production-vehicle-export.json");
fs.mkdirSync(path.join(ARTIFACT_DIR, "production"), { recursive: true });

if (!DATABASE_URL.includes("vip_qa") && !DATABASE_URL.includes("127.0.0.1:55432")) {
  throw new Error("Refusing to run production-snapshot QA against a non-QA database URL.");
}
const exported = JSON.parse(fs.readFileSync(EXPORT_PATH, "utf8"));
const db = new Pool({ connectionString: DATABASE_URL });
let passed = 0;
const failures = [];

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failures.push({ name, detail: String(detail).slice(0, 800) });
    console.error(`FAIL ${name}${detail ? ` — ${String(detail).slice(0, 600)}` : ""}`);
  }
}
function eq(name, actual, expected) {
  check(name, Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function includes(name, text, needle) {
  check(name, String(text).includes(needle), `missing ${JSON.stringify(needle)}`);
}
function notIncludes(name, text, needle) {
  check(name, !String(text).includes(needle), `unexpected ${JSON.stringify(needle)}`);
}
function pdfText(buf) {
  const script = [
    "import sys, json, pymupdf",
    "d = pymupdf.open(stream=sys.stdin.buffer.read(), filetype='pdf')",
    "print(json.dumps({'pages': d.page_count, 'text': '\\\\n'.join(p.get_text() for p in d)}))",
  ].join("\n");
  const out = spawnSync(PYTHON, ["-c", script], { input: buf, maxBuffer: 20 * 1024 * 1024 });
  if (out.status !== 0) return null;
  try { return JSON.parse(out.stdout.toString()); } catch { return null; }
}
async function api(cookie, urlPath, options = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let body;
  if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  }
  const response = await fetch(`${BASE}${urlPath}`, { method: options.method || "GET", headers, body });
  const buf = Buffer.from(await response.arrayBuffer());
  const contentType = response.headers.get("content-type") || "";
  let data = null;
  if (contentType.includes("application/json")) {
    try { data = JSON.parse(buf.toString("utf8")); } catch { data = null; }
  }
  return { status: response.status, headers: response.headers, buf, text: buf.toString("utf8"), data, contentType };
}
async function login(email) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!response.ok) throw new Error(`Login failed for ${email}: ${response.status}`);
  const raw = response.headers.getSetCookie().find((value) => value.startsWith("vip_session="));
  if (!raw) throw new Error(`No session cookie for ${email}`);
  return raw.split(";")[0];
}
function valuesFromPrepared(prepared) {
  return Object.fromEntries(prepared.fields.map((field) => [field.key, field.value]));
}
function byKey(fields) {
  return Object.fromEntries(fields.map((field) => [field.key, field]));
}

async function seedSnapshot() {
  const v = exported.vehicle;
  const loc = exported.location;
  const dealer = exported.dealer_matches[0];
  const customer = exported.customer;
  const dealerContact = exported.dealer_contact;

  // Contact for the dealer (production dealer.contact_id).
  if (dealerContact) {
    await db.query(
      `INSERT INTO contacts (id, contact_number, business_name, first_name, last_name, phone, email,
                             address_line1, city, state, zip, mailing_address_line1, mailing_city,
                             mailing_state, mailing_zip, dealership_location_id, dealership_location,
                             job_title, preferred_contact_method, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,true)
       ON CONFLICT (id) DO UPDATE SET
         business_name=EXCLUDED.business_name, phone=EXCLUDED.phone, email=EXCLUDED.email,
         address_line1=EXCLUDED.address_line1, city=EXCLUDED.city, state=EXCLUDED.state, zip=EXCLUDED.zip,
         mailing_address_line1=EXCLUDED.mailing_address_line1, mailing_city=EXCLUDED.mailing_city,
         mailing_state=EXCLUDED.mailing_state, mailing_zip=EXCLUDED.mailing_zip,
         dealership_location_id=EXCLUDED.dealership_location_id, dealership_location=EXCLUDED.dealership_location,
         updated_at=now()`,
      [
        dealerContact.id, dealerContact.contact_number, dealerContact.business_name,
        dealerContact.first_name ?? "", dealerContact.last_name ?? "", dealerContact.phone, dealerContact.email,
        dealerContact.address_line1, dealerContact.city, dealerContact.state, dealerContact.zip,
        dealerContact.mailing_address_line1, dealerContact.mailing_city, dealerContact.mailing_state,
        dealerContact.mailing_zip, dealerContact.dealership_location_id, dealerContact.dealership_location,
        dealerContact.job_title, dealerContact.preferred_contact_method,
      ],
    );
  }
  if (customer?.contact_id) {
    await db.query(
      `INSERT INTO contacts (id, business_name, is_active)
       VALUES ($1, $2, true)
       ON CONFLICT (id) DO NOTHING`,
      [customer.contact_id, customer.business_name],
    );
  }
  await db.query(
    `INSERT INTO locations (id, name, active, is_dealership, location_type, organization_type,
                            organization_id, organization_name, street_address, city, state, zip, phone, email)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (id) DO UPDATE SET
       name=EXCLUDED.name, active=EXCLUDED.active, is_dealership=EXCLUDED.is_dealership,
       location_type=EXCLUDED.location_type, organization_type=EXCLUDED.organization_type,
       organization_id=EXCLUDED.organization_id, organization_name=EXCLUDED.organization_name,
       street_address=EXCLUDED.street_address, city=EXCLUDED.city, state=EXCLUDED.state,
       zip=EXCLUDED.zip, phone=EXCLUDED.phone, email=EXCLUDED.email, updated_at=now()`,
    [loc.id, loc.name, loc.active, loc.is_dealership, loc.location_type, loc.organization_type,
     loc.organization_id, loc.organization_name, loc.street_address, loc.city, loc.state, loc.zip, loc.phone, loc.email],
  );
  await db.query(
    `INSERT INTO dealers (id, name, contact_id, license_number, phone, email, address, city, state, zip,
                          dealership_location_id, dealership_location, deleted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NULL)
     ON CONFLICT (id) DO UPDATE SET
       name=EXCLUDED.name, contact_id=EXCLUDED.contact_id, license_number=EXCLUDED.license_number,
       phone=EXCLUDED.phone, email=EXCLUDED.email, address=EXCLUDED.address, city=EXCLUDED.city,
       state=EXCLUDED.state, zip=EXCLUDED.zip, dealership_location_id=EXCLUDED.dealership_location_id,
       dealership_location=EXCLUDED.dealership_location, deleted_at=NULL, updated_at=now()`,
    [dealer.id, dealer.name, dealer.contact_id, dealer.license_number, dealer.phone, dealer.email,
     dealer.address, dealer.city, dealer.state, dealer.zip, dealer.dealership_location_id, dealer.dealership_location],
  );
  await db.query(
    `INSERT INTO customers (id, customer_number, first_name, last_name, phone, email, address_line1,
                            city, state, zip, contact_id, dealership_location_id, dealership_location)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (id) DO UPDATE SET
       first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name, phone=EXCLUDED.phone,
       email=EXCLUDED.email, address_line1=EXCLUDED.address_line1, city=EXCLUDED.city,
       state=EXCLUDED.state, zip=EXCLUDED.zip, contact_id=EXCLUDED.contact_id,
       dealership_location_id=EXCLUDED.dealership_location_id, dealership_location=EXCLUDED.dealership_location,
       updated_at=now()`,
    [customer.id, customer.customer_number, customer.first_name, customer.last_name, customer.phone,
     customer.email, customer.address_line1, customer.city, customer.state, customer.zip,
     customer.contact_id, customer.dealership_location_id, customer.dealership_location],
  );
  await db.query(
    `INSERT INTO vehicles (id, vin, year, make, model, trim, body_style, exterior_color, deal_number,
                           customer_id, deal_id, status, dealership_location, dealership_location_id,
                           vehicle_location, vehicle_location_id, created_at, updated_at, deleted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NULL)
     ON CONFLICT (id) DO UPDATE SET
       vin=EXCLUDED.vin, year=EXCLUDED.year, make=EXCLUDED.make, model=EXCLUDED.model,
       trim=EXCLUDED.trim, body_style=EXCLUDED.body_style, exterior_color=EXCLUDED.exterior_color,
       customer_id=EXCLUDED.customer_id, deal_id=EXCLUDED.deal_id, status=EXCLUDED.status,
       dealership_location=EXCLUDED.dealership_location, dealership_location_id=EXCLUDED.dealership_location_id,
       vehicle_location=EXCLUDED.vehicle_location, vehicle_location_id=EXCLUDED.vehicle_location_id,
       deleted_at=NULL, updated_at=now()`,
    [v.id, v.vin, v.year, v.make, v.model, v.trim, v.body_style, v.exterior_color, v.deal_number,
     v.customer_id, v.deal_id, v.status, v.dealership_location, v.dealership_location_id,
     v.vehicle_location, v.vehicle_location_id, v.created_at, v.updated_at],
  );
}

async function seedLegacyFixture() {
  const ids = {
    location: "11111111-1111-4111-8111-111111111111",
    dealer: "11111111-1111-4111-8111-111111111112",
    contact: "11111111-1111-4111-8111-111111111113",
    vehicle: "11111111-1111-4111-8111-111111111114",
  };
  await db.query(
    `INSERT INTO contacts (id, contact_number, business_name, first_name, last_name, phone, email,
                           address_line1, city, state, zip, is_active)
     VALUES ($1,'CNT-QA-LEGACY','QA Legacy Motors, LLC','','','(513) 555-0001','legacy@qatest.invalid',
             '1 Legacy Way','Hamilton','OH','45011',true)
     ON CONFLICT (id) DO UPDATE SET business_name=EXCLUDED.business_name, phone=EXCLUDED.phone,
       email=EXCLUDED.email, address_line1=EXCLUDED.address_line1, city=EXCLUDED.city,
       state=EXCLUDED.state, zip=EXCLUDED.zip, updated_at=now()`,
    [ids.contact],
  );
  await db.query(
    `INSERT INTO locations (id, name, active, is_dealership, location_type)
     VALUES ($1,'QA Legacy Motors',true,true,'dealership')
     ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, active=true, is_dealership=true,
       location_type='dealership', organization_type=NULL, organization_id=NULL, organization_name=NULL,
       street_address=NULL, city=NULL, state=NULL, zip=NULL, phone=NULL, email=NULL, updated_at=now()`,
    [ids.location],
  );
  await db.query(
    `INSERT INTO dealers (id, name, contact_id, license_number, deleted_at)
     VALUES ($1,'QA Legacy Motors, LLC',$2,'QA-LEG-1',NULL)
     ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, contact_id=EXCLUDED.contact_id,
       license_number=EXCLUDED.license_number, phone=NULL, email=NULL, address=NULL, city=NULL,
       state=NULL, zip=NULL, dealership_location_id=NULL, dealership_location=NULL,
       deleted_at=NULL, updated_at=now()`,
    [ids.dealer, ids.contact],
  );
  await db.query(
    `INSERT INTO vehicles (id, vin, year, make, model, body_style, dealership_location,
                           dealership_location_id, status, deleted_at)
     VALUES ($1,'QALEGACY000000001',2018,'FORD','Focus',NULL,'QA Legacy Motors',$2,'in_inventory',NULL)
     ON CONFLICT (id) DO UPDATE SET vin=EXCLUDED.vin, year=EXCLUDED.year, make=EXCLUDED.make,
       model=EXCLUDED.model, body_style=NULL, dealership_location=EXCLUDED.dealership_location,
       dealership_location_id=EXCLUDED.dealership_location_id, customer_id=NULL, deal_id=NULL,
       deleted_at=NULL, updated_at=now()`,
    [ids.vehicle, ids.location],
  );
  return ids;
}

async function main() {
  await seedSnapshot();
  const legacyIds = await seedLegacyFixture();
  const seeded = (await db.query("SELECT * FROM vehicles WHERE id = $1", [exported.vehicle.id])).rows[0];
  eq("snapshot vehicle VIN matches production export", seeded.vin, "3LN6L5E90HR660519");
  eq("snapshot vehicle body type is empty as in production", seeded.body_style, null);
  eq("snapshot vehicle dealer location matches production", seeded.dealership_location, "VIP Motors OH, LLC");

  const admin = await login("admin@vipmotors.test");
  const templatesRes = await api(admin, "/api/forms/templates");
  eq("template list status", templatesRes.status, 200);
  const templates = templatesRes.data.templates;
  const ohTpl = templates.find((item) => item.state_code === "OH" && item.form_number === "4334");
  const inTpl = templates.find((item) => item.state_code === "IN" && item.form_number === "39530");
  check("OH 4334 template available", Boolean(ohTpl));
  if (!ohTpl) throw new Error("OH 4334 template missing.");

  // Compare production template mapping snapshot with local seeded template.
  const prodTemplates = exported.schema_evidence.templates;
  for (const tpl of templates) {
    const prod = prodTemplates.find((item) => item.state_code === tpl.state_code && item.form_number === tpl.form_number);
    check(`production template ${tpl.state_code} ${tpl.form_number} exists`, Boolean(prod));
    if (prod) {
      eq(`production template ${tpl.state_code} ${tpl.form_number} mapping field count matches QA seed`, tpl.current_version?.field_mapping?.length, prod.mapping_field_count);
      eq(`production template ${tpl.state_code} ${tpl.form_number} mapping matches QA seed`, tpl.current_version?.field_mapping, prod.field_mapping);
    }
  }

  const prepRes = await api(admin, `/api/forms/prepare?vehicleId=${exported.vehicle.id}&templateId=${ohTpl.id}`);
  eq("production snapshot prepare status", prepRes.status, 200);
  const prep = prepRes.data;
  fs.writeFileSync(path.join(ARTIFACT_DIR, "production/production-snapshot-prepare.json"), JSON.stringify(prep, null, 2));
  const fields = byKey(prep.fields);

  // Vehicle mappings from the real production record.
  eq("prod VIN AUTO from vehicle record", [fields.vehicle_vin.value, fields.vehicle_vin.status], ["3LN6L5E90HR660519", "auto"]);
  eq("prod make AUTO from vehicle record", [fields.vehicle_make.value, fields.vehicle_make.status], ["LINCOLN", "auto"]);
  eq("prod model AUTO from vehicle record", [fields.vehicle_model.value, fields.vehicle_model.status], ["MKZ", "auto"]);
  eq("prod body type MISSING because production body_style is null", [fields.vehicle_body_type.value, fields.vehicle_body_type.source_value, fields.vehicle_body_type.status], ["", null, "missing"]);
  eq("prod mileage MISSING because vehicles has no mileage column", [fields.vehicle_mileage.value, fields.vehicle_mileage.source_value, fields.vehicle_mileage.status], ["", null, "missing"]);

  // The real production gap: the only dealer link is dealers.name = locations.name.
  eq("prod dealer resolved by matching saved dealer name to dealership location name", prep.licensed_dealer?.id, "c984c4d7-34ba-4127-a7ab-9419bd55407e");
  eq("prod dealer legal name AUTO from saved dealer profile", [fields.dealer_name.value, fields.dealer_name.status], ["VIP Motors OH, LLC", "auto"]);
  check("prod dealer match reason reports saved dealer-name match", String(prep.licensed_dealer?.match_reason ?? "").toLowerCase().includes("name"), prep.licensed_dealer?.match_reason);
  eq("prod dealer permit number AUTO from saved dealer profile", [prep.licensed_dealer?.dealer_number, fields.dealer_number.value, fields.dealer_number.status], ["UD025747", "UD025747", "auto"]);
  eq("prod dealer street address AUTO from saved dealer profile", [prep.licensed_dealer?.street_address, fields.dealer_address.value, fields.dealer_address.status], ["2701 Dixie Hwy", "2701 Dixie Hwy", "auto"]);
  eq("prod dealer city AUTO from saved dealer profile", [prep.licensed_dealer?.city, fields.dealer_city.value, fields.dealer_city.status], ["Hamilton", "Hamilton", "auto"]);
  eq("prod dealer state AUTO from saved dealer profile", [prep.licensed_dealer?.state, fields.dealer_state.value, fields.dealer_state.status], ["OH", "OH", "auto"]);
  eq("prod dealer ZIP AUTO from saved dealer profile", [prep.licensed_dealer?.zip, fields.dealer_zip.value, fields.dealer_zip.status], ["45015", "45015", "auto"]);
  eq("prod dealer phone retrieved from saved dealer profile", prep.licensed_dealer?.phone, "(513) 999-5551");
  eq("prod dealer email retrieved from saved dealer profile", prep.licensed_dealer?.email, "info@vipmotorsusa.com");
  for (const [key, expected] of Object.entries({
    dealer_name: "VIP Motors OH, LLC",
    dealer_number: "UD025747",
    dealer_address: "2701 Dixie Hwy",
    dealer_city: "Hamilton",
    dealer_state: "OH",
    dealer_zip: "45015",
  })) {
    eq(`prod ${key} carries saved source value`, [fields[key].value, fields[key].source_value, fields[key].has_source_value], [expected, expected, true]);
  }
  eq("prod selected location profile still has no address fallback values", [prep.dealership_location.street_address, prep.dealership_location.city, prep.dealership_location.state, prep.dealership_location.zip], [null, null, null, null]);

  // Customer and employee mappings from production records.
  eq("prod owner name AUTO from customer record", [fields.owner_name.value, fields.owner_name.status], ["Legacy Auto Motor, LLC", "auto"]);
  eq("prod owner address MISSING because production customer address is null", [fields.owner_address.value, fields.owner_address.source_value, fields.owner_address.status], ["", null, "missing"]);
  eq("prod owner city MISSING because production customer city is null", [fields.owner_city.value, fields.owner_city.status], ["", "missing"]);
  eq("prod owner state MISSING because production customer state is null", [fields.owner_state.value, fields.owner_state.status], ["", "missing"]);
  eq("prod owner ZIP MISSING because production customer ZIP is null", [fields.owner_zip.value, fields.owner_zip.status], ["", "missing"]);
  eq("prod employee name AUTO from signed-in QA employee", [fields.inspector_name.value, fields.inspector_name.status], ["QA Admin", "auto"]);
  eq("prod employee title MISSING because production users job_title is null", [fields.inspector_position.value, fields.inspector_position.status], ["", "missing"]);
  eq("prod prepare has no blocking issues", prep.issues, []);

  // The form state for the screenshot scenario: user enters mileage 123 manually
  // while body type and the production-null dealer fields remain empty.
  const baseValues = {
    ...valuesFromPrepared(prep),
    vehicle_mileage: "123",
    owner_address: "QA Manual Owner Address",
    owner_city: "QA Manual Owner City",
    owner_state: "OH",
    owner_zip: "45015",
    inspection_date: "2026-12-26",
    licensed_location_confirmed: true,
    inspector_certification: true,
    inspector_signature: "QA Admin",
  };
  eq("manual mileage 123 replaces empty source value in submitted form values", baseValues.vehicle_mileage, "123");
  const blocked = await api(admin, "/api/forms/generate?download=1", {
    method: "POST",
    json: { vehicleId: exported.vehicle.id, templateId: ohTpl.id, values: baseValues },
  });
  eq("production snapshot generate blocks when empty body type and inspector title stay missing", blocked.status, 422);
  const blockedKeys = (blocked.data?.missing_fields ?? []).map((item) => item.key);
  check("missing body type reported as required", blockedKeys.includes("vehicle_body_type"), JSON.stringify(blockedKeys));
  check("missing inspector position reported as required", blockedKeys.includes("inspector_position"), JSON.stringify(blockedKeys));
  check("dealer fields are no longer reported missing after saved-name dealer resolution", !blockedKeys.includes("dealer_name"), JSON.stringify(blockedKeys));
  const ohValues = {
    ...baseValues,
    vehicle_body_type: "Sedan",
    inspector_position: "Title Clerk",
  };
  const gen = await api(admin, "/api/forms/generate?download=1", {
    method: "POST",
    json: { vehicleId: exported.vehicle.id, templateId: ohTpl.id, values: ohValues },
  });
  eq("production snapshot OH generate status", gen.status, 200);
  if (gen.status === 200) {
    fs.writeFileSync(path.join(ARTIFACT_DIR, "production/QA_PROD_OH_4334_snapshot.pdf"), gen.buf);
    const info = pdfText(gen.buf);
    check("production snapshot OH PDF text extraction available", Boolean(info), "PyMuPDF unavailable");
    if (info) {
      for (const expected of [
        "3LN6L5E90HR660519", "LINCOLN", "MKZ", "Sedan", "Legacy Auto Motor, LLC", "VIP Motors OH, LLC",
        "UD025747", "2701 Dixie Hwy", "Hamilton", "OH", "45015",
        "123", "QA Manual Owner Address", "QA Manual Owner City",
      ]) {
        includes(`production snapshot PDF contains ${expected}`, info.text, expected);
      }
      notIncludes("production snapshot PDF does not contain old manual dealer permit", info.text, "QA-MANUAL-PERMIT");
      notIncludes("production snapshot PDF does not contain old manual dealer address", info.text, "QA Manual Dealer Address");
      notIncludes("production snapshot PDF does not contain another dealer", info.text, "VIP Motors IN");
      notIncludes("production snapshot PDF does not contain another VIN", info.text, "1GCVKREC3HZ144494");
    }
  } else {
    fs.writeFileSync(path.join(ARTIFACT_DIR, "production/production-snapshot-generate-error.json"), JSON.stringify(gen.data ?? gen.text, null, 2));
    check("production snapshot OH generate error detail available", false, JSON.stringify(gen.data ?? gen.text).slice(0, 800));
  }

  // Switching to the other production OH/IN dealer-link locations must refresh.
  const prepAgain = await api(admin, `/api/forms/prepare?vehicleId=${exported.vehicle.id}&templateId=${ohTpl.id}`);
  eq("production snapshot repeat prepare uses same dealer", byKey(prepAgain.data.fields).dealer_name.value, "VIP Motors OH, LLC");

  // Legacy saved-name link (no legal suffix on the location) and linked dealer
  // contact profile fallback. This covers the production "VIP Motors IN" pattern.
  const legacyRes = await api(admin, `/api/forms/prepare?vehicleId=${legacyIds.vehicle}&templateId=${ohTpl.id}`);
  eq("legacy saved-name fixture prepare status", legacyRes.status, 200);
  const legacy = legacyRes.data;
  const legacyFields = byKey(legacy.fields);
  eq("legacy location resolves dealer by normalized saved name", legacy.licensed_dealer?.id, legacyIds.dealer);
  check("legacy match reason reports normalized dealer name", String(legacy.licensed_dealer?.match_reason ?? "").includes("legal name"), legacy.licensed_dealer?.match_reason);
  eq("legacy dealer legal name AUTO", [legacyFields.dealer_name.value, legacyFields.dealer_name.status], ["QA Legacy Motors, LLC", "auto"]);
  eq("legacy dealer permit AUTO", [legacyFields.dealer_number.value, legacyFields.dealer_number.status], ["QA-LEG-1", "auto"]);
  eq("legacy dealer address falls back to linked saved contact profile", [legacyFields.dealer_address.value, legacyFields.dealer_address.status], ["1 Legacy Way", "auto"]);
  eq("legacy dealer city falls back to linked saved contact profile", [legacyFields.dealer_city.value, legacyFields.dealer_city.status], ["Hamilton", "auto"]);
  eq("legacy dealer state falls back to linked saved contact profile", [legacyFields.dealer_state.value, legacyFields.dealer_state.status], ["OH", "auto"]);
  eq("legacy dealer ZIP falls back to linked saved contact profile", [legacyFields.dealer_zip.value, legacyFields.dealer_zip.status], ["45011", "auto"]);
  eq("legacy dealer phone from linked saved contact profile", legacy.licensed_dealer?.phone, "(513) 555-0001");
  eq("legacy dealer email from linked saved contact profile", legacy.licensed_dealer?.email, "legacy@qatest.invalid");
  eq("legacy fixture has no blocking issues", legacy.issues, []);

  fs.writeFileSync(path.join(ARTIFACT_DIR, "production/production-snapshot-results.json"), JSON.stringify({ passed, failures }, null, 2));
  console.log(`\nSUMMARY passed=${passed} failed=${failures.length}`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  await db.end();
});
