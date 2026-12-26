#!/usr/bin/env node
/**
 * QA-only checks for Smart State Forms source resolution and field status.
 * Uses the local QA Postgres database and QA server only.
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
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

if (!DATABASE_URL.includes("vip_qa") && !DATABASE_URL.includes("127.0.0.1:55432")) {
  throw new Error("Refusing to run QA suite against a non-QA database URL.");
}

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
    "print(json.dumps({'pages': d.page_count, 'text': '\\n'.join(p.get_text() for p in d)}))",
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

async function upsertLocation({ name, organization_type, organization_id, organization_name, street_address, city, state, zip, phone, email }) {
  const existing = await db.query("SELECT id FROM locations WHERE lower(name) = lower($1)", [name]);
  if (existing.rows[0]) {
    const updated = await db.query(
      `UPDATE locations
          SET active = true, is_dealership = true, location_type = 'dealership',
              organization_type = $2, organization_id = $3, organization_name = $4,
              street_address = $5, city = $6, state = $7, zip = $8, phone = $9, email = $10,
              updated_at = now()
        WHERE id = $1 RETURNING *`,
      [existing.rows[0].id, organization_type ?? null, organization_id ?? null, organization_name ?? null, street_address ?? null, city ?? null, state ?? null, zip ?? null, phone ?? null, email ?? null],
    );
    return updated.rows[0];
  }
  const inserted = await db.query(
    `INSERT INTO locations
       (name, active, is_dealership, location_type, organization_type, organization_id, organization_name,
        street_address, city, state, zip, phone, email)
     VALUES ($1,true,true,'dealership',$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [name, organization_type ?? null, organization_id ?? null, organization_name ?? null, street_address ?? null, city ?? null, state ?? null, zip ?? null, phone ?? null, email ?? null],
  );
  return inserted.rows[0];
}

async function upsertDealer(data) {
  const existing = await db.query("SELECT id FROM dealers WHERE lower(name) = lower($1) AND deleted_at IS NULL", [data.name]);
  if (existing.rows[0]) {
    const updated = await db.query(
      `UPDATE dealers
          SET license_number = $2, address = $3, city = $4, state = $5, zip = $6,
              phone = $7, email = $8, dealership_location_id = $9, dealership_location = $10,
              fi_number = $11, vendor_number = $12, deleted_at = NULL, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [existing.rows[0].id, data.license_number, data.address, data.city, data.state, data.zip, data.phone, data.email, data.dealership_location_id ?? null, data.dealership_location ?? null, data.fi_number ?? null, data.vendor_number ?? null],
    );
    return updated.rows[0];
  }
  const inserted = await db.query(
    `INSERT INTO dealers
       (name, license_number, address, city, state, zip, phone, email, dealership_location_id, dealership_location, fi_number, vendor_number)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [data.name, data.license_number, data.address, data.city, data.state, data.zip, data.phone, data.email, data.dealership_location_id ?? null, data.dealership_location ?? null, data.fi_number ?? null, data.vendor_number ?? null],
  );
  return inserted.rows[0];
}

async function upsertCustomer(data) {
  const existing = await db.query("SELECT id FROM customers WHERE first_name = $1 AND last_name = $2 AND archived_at IS NULL", [data.first_name, data.last_name]);
  if (existing.rows[0]) {
    const updated = await db.query(
      `UPDATE customers
          SET phone = $2, email = $3, address_line1 = $4, city = $5, state = $6, zip = $7,
              dealership_location_id = $8, dealership_location = $9, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [existing.rows[0].id, data.phone, data.email, data.address_line1, data.city, data.state, data.zip, data.dealership_location_id, data.dealership_location],
    );
    return updated.rows[0];
  }
  const inserted = await db.query(
    `INSERT INTO customers (first_name, last_name, phone, email, address_line1, city, state, zip, dealership_location_id, dealership_location)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [data.first_name, data.last_name, data.phone, data.email, data.address_line1, data.city, data.state, data.zip, data.dealership_location_id, data.dealership_location],
  );
  return inserted.rows[0];
}

async function upsertVehicle(data) {
  const existing = await db.query("SELECT id FROM vehicles WHERE upper(vin) = upper($1) AND deleted_at IS NULL", [data.vin]);
  if (existing.rows[0]) {
    const updated = await db.query(
      `UPDATE vehicles
          SET year = $2, make = $3, model = $4, body_style = $5, exterior_color = $6,
              customer_id = $7, dealership_location_id = $8, dealership_location = $9,
              deal_number = $10, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [existing.rows[0].id, data.year, data.make, data.model, data.body_style, data.exterior_color, data.customer_id, data.dealership_location_id, data.dealership_location, data.deal_number],
    );
    return updated.rows[0];
  }
  const inserted = await db.query(
    `INSERT INTO vehicles
       (vin, year, make, model, body_style, exterior_color, customer_id, dealership_location_id, dealership_location, deal_number)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [data.vin, data.year, data.make, data.model, data.body_style, data.exterior_color, data.customer_id, data.dealership_location_id, data.dealership_location, data.deal_number],
  );
  return inserted.rows[0];
}

async function upsertDeal(data) {
  const existing = await db.query("SELECT id FROM deals WHERE lower(deal_number) = lower($1)", [data.deal_number]);
  if (existing.rows[0]) {
    const updated = await db.query(
      "UPDATE deals SET customer_id = $2, vehicle_id = $3, location_id = $4, dealership_location = $5, updated_at = now() WHERE id = $1 RETURNING *",
      [existing.rows[0].id, data.customer_id, data.vehicle_id, data.location_id, data.dealership_location],
    );
    return updated.rows[0];
  }
  const inserted = await db.query(
    "INSERT INTO deals (deal_number, customer_id, vehicle_id, location_id, dealership_location) VALUES ($1,$2,$3,$4,$5) RETURNING *",
    [data.deal_number, data.customer_id, data.vehicle_id, data.location_id, data.dealership_location],
  );
  return inserted.rows[0];
}

function byKey(fields) {
  return Object.fromEntries(fields.map((field) => [field.key, field]));
}
function valuesFromPrepared(prepared) {
  return Object.fromEntries(prepared.fields.map((field) => [field.key, field.value]));
}

async function main() {
  // ---------- Fixtures ----------
  const dealerOh = await upsertDealer({
    name: "QA Source Motors Ohio LLC",
    license_number: "QA-DLR-4334",
    address: "2701 QA Dixie Hwy",
    city: "Hamilton",
    state: "OH",
    zip: "45015",
    phone: "(513) 555-0199",
    email: "dealer-oh@qasource.test",
    fi_number: "QA-FI-4334",
    vendor_number: "QA-VENDOR-4334",
    dealership_location_id: null,
    dealership_location: null,
  });
  const locationOh = await upsertLocation({
    name: "QA Source Motors OH",
    organization_type: "dealer",
    organization_id: dealerOh.id,
    organization_name: dealerOh.name,
    street_address: "999 Location Fallback St",
    city: "Hamilton",
    state: "OH",
    zip: "45015",
    phone: "(513) 555-0100",
    email: "location-oh@qasource.test",
  });
  const dealerIn = await upsertDealer({
    name: "QA Source Motors Indiana LLC",
    license_number: "QA-DLR-39530",
    address: "812 QA Test Ave",
    city: "Indianapolis",
    state: "IN",
    zip: "46204",
    phone: "(317) 555-0142",
    email: "dealer-in@qasource.test",
    dealership_location_id: null,
    dealership_location: "QA Source Motors IN",
  });
  const locationIn = await upsertLocation({
    name: "QA Source Motors IN",
    organization_type: null,
    organization_id: null,
    organization_name: null,
    street_address: null,
    city: null,
    state: null,
    zip: null,
    phone: null,
    email: null,
  });
  const customer = await upsertCustomer({
    first_name: "QA",
    last_name: "SourceOwner",
    phone: "(317) 555-0111",
    email: "owner@qasource.test",
    address_line1: "123 Owner Way",
    city: "Indianapolis",
    state: "IN",
    zip: "46204",
    dealership_location_id: locationIn.id,
    dealership_location: locationIn.name,
  });
  const vehicleOh = await upsertVehicle({
    vin: "QAOHVIN0000000001",
    year: 2021,
    make: "Ford",
    model: "F-150",
    body_style: null,
    exterior_color: "Blue",
    customer_id: customer.id,
    dealership_location_id: locationOh.id,
    dealership_location: locationOh.name,
    deal_number: "QA-SRC-OH",
  });
  const dealOh = await upsertDeal({
    deal_number: "QA-SRC-OH",
    customer_id: customer.id,
    vehicle_id: vehicleOh.id,
    location_id: locationOh.id,
    dealership_location: locationOh.name,
  });
  await db.query("UPDATE vehicles SET deal_id = $2 WHERE id = $1", [vehicleOh.id, dealOh.id]);
  const vehicleIn = await upsertVehicle({
    vin: "QAINVIN0000000001",
    year: 2019,
    make: "Honda",
    model: "Accord",
    body_style: "Sedan",
    exterior_color: "Silver",
    customer_id: customer.id,
    dealership_location_id: locationIn.id,
    dealership_location: locationIn.name,
    deal_number: "QA-SRC-IN",
  });
  const dealIn = await upsertDeal({
    deal_number: "QA-SRC-IN",
    customer_id: customer.id,
    vehicle_id: vehicleIn.id,
    location_id: locationIn.id,
    dealership_location: locationIn.name,
  });
  await db.query("UPDATE vehicles SET deal_id = $2 WHERE id = $1", [vehicleIn.id, dealIn.id]);

  const inspect = {
    vehicleOh: (await db.query("SELECT * FROM vehicles WHERE id = $1", [vehicleOh.id])).rows[0],
    vehicleIn: (await db.query("SELECT * FROM vehicles WHERE id = $1", [vehicleIn.id])).rows[0],
    customer: (await db.query("SELECT * FROM customers WHERE id = $1", [customer.id])).rows[0],
    dealOh: (await db.query("SELECT * FROM deals WHERE id = $1", [dealOh.id])).rows[0],
    dealIn: (await db.query("SELECT * FROM deals WHERE id = $1", [dealIn.id])).rows[0],
    locationOh: (await db.query("SELECT * FROM locations WHERE id = $1", [locationOh.id])).rows[0],
    locationIn: (await db.query("SELECT * FROM locations WHERE id = $1", [locationIn.id])).rows[0],
    dealerOh: (await db.query("SELECT * FROM dealers WHERE id = $1", [dealerOh.id])).rows[0],
    dealerIn: (await db.query("SELECT * FROM dealers WHERE id = $1", [dealerIn.id])).rows[0],
    dealerLocations: (await db.query("SELECT * FROM dealer_locations WHERE location_id = ANY($1::uuid[])", [[locationOh.id, locationIn.id]])).rows,
    employee: (await db.query("SELECT id, name, email, phone, job_title FROM users WHERE email = 'admin@vipmotors.test'")).rows[0],
    vehicleColumns: (await db.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'vehicles' ORDER BY ordinal_position",
    )).rows.map((row) => row.column_name),
    dealerColumns: (await db.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'dealers' ORDER BY ordinal_position",
    )).rows.map((row) => row.column_name),
  };
  fs.writeFileSync(path.join(ARTIFACT_DIR, "source-records-inspected.json"), JSON.stringify(inspect, null, 2));
  check("vehicle schema has no mileage/odometer column", !inspect.vehicleColumns.some((name) => /mile|odometer/i.test(name)), JSON.stringify(inspect.vehicleColumns));
  check("vehicle schema has no license plate column", !inspect.vehicleColumns.some((name) => /plate/i.test(name)), JSON.stringify(inspect.vehicleColumns));

  const admin = await login("admin@vipmotors.test");
  const templatesRes = await api(admin, "/api/forms/templates");
  eq("template list status", templatesRes.status, 200);
  const templates = templatesRes.data.templates;
  const ohTpl = templates.find((item) => item.state_code === "OH" && item.form_number === "4334");
  const inTpl = templates.find((item) => item.state_code === "IN" && item.form_number === "39530");
  check("OH 4334 template available", Boolean(ohTpl));
  check("IN 39530 template available", Boolean(inTpl));
  if (!ohTpl || !inTpl) throw new Error("Seeded templates are missing.");

  // ---------- OH: dealer linked through location organization link ----------
  const prepOhRes = await api(admin, `/api/forms/prepare?vehicleId=${vehicleOh.id}&templateId=${ohTpl.id}`);
  eq("OH prepare status", prepOhRes.status, 200);
  const prepOh = prepOhRes.data;
  fs.writeFileSync(path.join(ARTIFACT_DIR, "prepare-oh-source.json"), JSON.stringify(prepOh, null, 2));
  const oh = byKey(prepOh.fields);
  eq("OH prepare issues empty", prepOh.issues, []);
  eq("OH dealer resolved through location organization link", prepOh.licensed_dealer?.id, dealerOh.id);
  eq("OH dealer legal name from saved dealer profile", oh.dealer_name.value, "QA Source Motors Ohio LLC");
  eq("OH dealer permit number from saved dealer profile", oh.dealer_number.value, "QA-DLR-4334");
  eq("OH dealer street address from saved dealer profile (not location fallback)", oh.dealer_address.value, "2701 QA Dixie Hwy");
  eq("OH dealer city from saved dealer profile", oh.dealer_city.value, "Hamilton");
  eq("OH dealer state from saved dealer profile", oh.dealer_state.value, "OH");
  eq("OH dealer ZIP from saved dealer profile", oh.dealer_zip.value, "45015");
  eq("OH dealer phone from saved dealer profile", prepOh.licensed_dealer?.phone, "(513) 555-0199");
  eq("OH dealer email from saved dealer profile", prepOh.licensed_dealer?.email, "dealer-oh@qasource.test");
  for (const key of ["dealer_name", "dealer_number", "dealer_address", "dealer_city", "dealer_state", "dealer_zip"]) {
    eq(`OH ${key} status AUTO`, oh[key].status, "auto");
    check(`OH ${key} carries saved source value`, Boolean(oh[key].source_value) && oh[key].has_source_value === true, JSON.stringify(oh[key]));
  }
  eq("OH VIN populated AUTO", [oh.vehicle_vin.value, oh.vehicle_vin.status], ["QAOHVIN0000000001", "auto"]);
  eq("OH vehicle context year", prepOh.vehicle.year, 2021);
  eq("OH make populated AUTO", [oh.vehicle_make.value, oh.vehicle_make.status], ["Ford", "auto"]);
  eq("OH model populated AUTO", [oh.vehicle_model.value, oh.vehicle_model.status], ["F-150", "auto"]);
  eq("OH empty body type is MISSING with no source value", [oh.vehicle_body_type.value, oh.vehicle_body_type.source_value, oh.vehicle_body_type.status], ["", null, "missing"]);
  eq("OH mileage is MISSING with no source value", [oh.vehicle_mileage.value, oh.vehicle_mileage.source_value, oh.vehicle_mileage.status], ["", null, "missing"]);
  eq("OH mileage is not AUTO", oh.vehicle_mileage.auto, false);
  eq("OH employee name from employee profile", [oh.inspector_name.value, oh.inspector_name.status], ["QA Admin", "auto"]);
  eq("OH owner name from customer record", [oh.owner_name.value, oh.owner_name.status], ["QA SourceOwner", "auto"]);

  // ---------- IN: dealer linked by saved dealer location name ----------
  const prepInRes = await api(admin, `/api/forms/prepare?vehicleId=${vehicleIn.id}&templateId=${inTpl.id}`);
  eq("IN prepare status", prepInRes.status, 200);
  const prepIn = prepInRes.data;
  fs.writeFileSync(path.join(ARTIFACT_DIR, "prepare-in-source.json"), JSON.stringify(prepIn, null, 2));
  const inp = byKey(prepIn.fields);
  eq("IN prepare issues empty", prepIn.issues, []);
  eq("IN dealer resolved by saved location name link", prepIn.licensed_dealer?.id, dealerIn.id);
  eq("IN dealer legal name from saved dealer profile", inp.dealer_name.value, "QA Source Motors Indiana LLC");
  eq("IN dealer permit number", inp.dealer_number.value, "QA-DLR-39530");
  eq("IN dealer city", inp.dealer_city.value, "Indianapolis");
  eq("IN dealer state", inp.dealer_state.value, "IN");
  eq("IN dealer ZIP", inp.dealer_zip.value, "46204");
  eq("IN year populated AUTO", [inp.vehicle_year.value, inp.vehicle_year.status], ["2019", "auto"]);
  eq("IN body type populated AUTO", [inp.vehicle_type.value, inp.vehicle_type.status], ["Sedan", "auto"]);
  eq("IN plate MISSING with no source value", [inp.vehicle_plate.value, inp.vehicle_plate.source_value, inp.vehicle_plate.status], ["", null, "missing"]);

  // ---------- Switching vehicles refreshes source data ----------
  const prepOhAgain = await api(admin, `/api/forms/prepare?vehicleId=${vehicleOh.id}&templateId=${ohTpl.id}`);
  const ohAgain = byKey(prepOhAgain.data.fields);
  eq("Switching back to OH uses OH dealer and vehicle", [ohAgain.dealer_name.value, ohAgain.vehicle_vin.value], ["QA Source Motors Ohio LLC", "QAOHVIN0000000001"]);
  eq("Switching back to OH does not carry IN dealer", ohAgain.dealer_number.value, "QA-DLR-4334");
  notIncludes("OH source response does not contain IN dealer", JSON.stringify(prepOhAgain.data), "QA Source Motors Indiana LLC");

  // ---------- Latest saved record value refresh (Use Record Value source) ----------
  await db.query("UPDATE dealers SET address = $2, phone = $3 WHERE id = $1", [dealerOh.id, "2701 QA Updated Hwy", "(513) 555-0177"]);
  const refreshed = await api(admin, `/api/forms/prepare?vehicleId=${vehicleOh.id}&templateId=${ohTpl.id}`);
  eq("Refreshing source returns latest saved dealer phone", refreshed.data.licensed_dealer?.phone, "(513) 555-0177");
  eq("Refreshing source updates dealer address field value", byKey(refreshed.data.fields).dealer_address?.value, "2701 QA Updated Hwy");
  eq("Refreshing source updates dealer address source value", byKey(refreshed.data.fields).dealer_address?.source_value, "2701 QA Updated Hwy");
  await db.query("UPDATE dealers SET address = $2, phone = $3 WHERE id = $1", [dealerOh.id, "2701 QA Dixie Hwy", "(513) 555-0199"]);

  // ---------- Employee profile title mapping ----------
  await db.query("UPDATE users SET job_title = 'QA Inspector' WHERE email = 'admin@vipmotors.test'");
  const prepEmployee = await api(admin, `/api/forms/prepare?vehicleId=${vehicleOh.id}&templateId=${ohTpl.id}`);
  eq("Employee job title maps to inspector position AUTO", [byKey(prepEmployee.data.fields).inspector_position.value, byKey(prepEmployee.data.fields).inspector_position.status], ["QA Inspector", "auto"]);
  await db.query("UPDATE users SET job_title = NULL WHERE email = 'admin@vipmotors.test'");

  // ---------- Generated PDF uses current confirmed values ----------
  const ohValues = {
    ...valuesFromPrepared(prepOh),
    vehicle_mileage: "123",
    vehicle_body_type: "Pickup",
    inspector_position: "Title Clerk",
    inspection_date: "2026-12-26",
    licensed_location_confirmed: true,
    inspector_certification: true,
    inspector_signature: "QA Admin",
  };
  const gen = await api(admin, "/api/forms/generate?download=1", {
    method: "POST",
    json: { vehicleId: vehicleOh.id, templateId: ohTpl.id, values: ohValues },
  });
  eq("OH generate status with manual mileage 123", gen.status, 200);
  fs.writeFileSync(path.join(ARTIFACT_DIR, "QA_OH_4334_source_status.pdf"), gen.buf);
  const info = pdfText(gen.buf);
  check("OH PDF text extraction available", Boolean(info), "PyMuPDF unavailable");
  if (info) {
    for (const expected of [
      "QA Source Motors Ohio LLC", "QA-DLR-4334", "2701 QA Dixie Hwy", "Hamilton", "OH", "45015",
      "123", "QA SourceOwner", "123 Owner Way", "QAOHVIN0000000001", "Ford", "F-150", "Pickup",
    ]) {
      includes(`OH PDF contains current form value ${expected}`, info.text, expected);
    }
    notIncludes("OH PDF does not use location fallback address", info.text, "999 Location Fallback St");
    notIncludes("OH PDF does not use IN dealer", info.text, "QA Source Motors Indiana LLC");
  }

  // ---------- Final cleanup of generated QA files/rows for fixtures ----------
  const atts = await db.query(
    "SELECT id, storage_path FROM attachments WHERE category = 'smart_form' AND vehicle_id = ANY($1::uuid[])",
    [[vehicleOh.id, vehicleIn.id]],
  );
  if (atts.rows.length > 0) {
    const ids = atts.rows.map((row) => row.id);
    await db.query("DELETE FROM smart_form_generations WHERE vehicle_id = ANY($1::uuid[]) OR attachment_id = ANY($2::uuid[])", [[vehicleOh.id, vehicleIn.id], ids]);
    await db.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [ids]);
  }

  fs.writeFileSync(path.join(ARTIFACT_DIR, "source-status-results.json"), JSON.stringify({ passed, failures }, null, 2));
  console.log(`\nSUMMARY passed=${passed} failed=${failures.length}`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  await db.end();
});
