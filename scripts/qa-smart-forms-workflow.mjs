#!/usr/bin/env node
/**
 * QA-only end-to-end checks for the Smart State Forms workflow.
 * Uses only the local QA PostgreSQL database, local storage and local server.
 *
 * Covers:
 *   A. Vehicle with customer and dealer
 *   B. Vehicle without customer, and customer linked through a title transaction
 *   C. Vehicle with a different dealership
 *   D. Vehicle with incomplete body type, mileage and owner address
 *   E. Manual owner overrides (record is not changed)
 *   F. Switching between vehicles
 *   G. Indiana Form 39530
 *   H. Ohio Form 4334
 *   Plus missing dealer profile fields, saved-form refresh and field status rules.
 */
import { spawnSync } from "node:child_process";
import bcrypt from "bcryptjs";
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

const BASE = process.env.QA_BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const STORAGE_ROOT = path.resolve(process.env.LOCAL_FILE_STORAGE_DIR || "/tmp/vip-files-qa");
const PYTHON = process.env.QA_PYTHON || "python3";
const PASSWORD = "QaPassw0rd!234";
const ARTIFACT_DIR = path.resolve(process.env.QA_ARTIFACT_DIR || "artifacts/smart-forms-qa");
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

if (!DATABASE_URL.includes("vip_qa") && !DATABASE_URL.includes("127.0.0.1:55432")) {
  throw new Error("Refusing to run QA workflow against a non-QA database URL.");
}
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(BASE)) {
  throw new Error("Refusing to run QA workflow against a non-local server.");
}

const db = new Pool({ connectionString: DATABASE_URL });
let passed = 0;
const failures = [];

const ids = {
  admin: "a0000000-0000-4000-8000-000000000001",
  locIn: "a0000000-0000-4000-8000-000000001001",
  locOh: "a0000000-0000-4000-8000-000000001002",
  locCincy: "a0000000-0000-4000-8000-000000001003",
  locMissing: "a0000000-0000-4000-8000-000000001004",
  dealerIn: "a0000000-0000-4000-8000-000000002001",
  dealerOh: "a0000000-0000-4000-8000-000000002002",
  dealerCincy: "a0000000-0000-4000-8000-000000002003",
  dealerMissing: "a0000000-0000-4000-8000-000000002004",
  dealerUnrelated: "a0000000-0000-4000-8000-000000002005",
  contactB: "a0000000-0000-4000-8000-000000003001",
  ownerA: "a0000000-0000-4000-8000-000000004001",
  ownerB: "a0000000-0000-4000-8000-000000004002",
  ownerC: "a0000000-0000-4000-8000-000000004003",
  ownerD: "a0000000-0000-4000-8000-000000004004",
  vA: "a0000000-0000-4000-8000-000000005001",
  vB: "a0000000-0000-4000-8000-000000005002",
  vC: "a0000000-0000-4000-8000-000000005003",
  vD: "a0000000-0000-4000-8000-000000005004",
  vG: "a0000000-0000-4000-8000-000000005005",
  vM: "a0000000-0000-4000-8000-000000005006",
  txB: "a0000000-0000-4000-8000-000000006001",
};
const fixtureVehicleIds = [ids.vA, ids.vB, ids.vC, ids.vD, ids.vG, ids.vM];

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failures.push({ name, detail: String(detail).slice(0, 1000) });
    console.error(`FAIL ${name}${detail ? ` — ${String(detail).slice(0, 700)}` : ""}`);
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
  // MuPDF can print repair warnings before the JSON result.
  const line = out.stdout.toString().split("\n").reverse().find((item) => item.trim().startsWith("{"));
  if (!line) return null;
  try { return JSON.parse(line); } catch { return null; }
}
function byKey(fields) {
  return Object.fromEntries(fields.map((field) => [field.key, field]));
}
function valuesFromPrepared(prepared) {
  return Object.fromEntries(prepared.fields.map((field) => [field.key, field.value]));
}
function missingKeys(prepared) {
  return (prepared.missing || []).map((item) => item.key).sort();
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
function savePdf(name, buf) {
  fs.writeFileSync(path.join(ARTIFACT_DIR, name), buf);
}
async function deleteStored(pathname) {
  if (!pathname) return;
  const resolved = path.resolve(STORAGE_ROOT, pathname.replace(/^\/+/, ""));
  if (!resolved.startsWith(`${STORAGE_ROOT}${path.sep}`)) return;
  await fs.promises.unlink(resolved).catch(() => undefined);
}
async function cleanupGeneratedForms(vehicleIds) {
  const atts = await db.query(
    `SELECT id, storage_path FROM attachments
      WHERE category = 'smart_form'
        AND (vehicle_id = ANY($1::uuid[]) OR (entity_type = 'vehicle' AND entity_id = ANY($1::uuid[])))`,
    [vehicleIds],
  );
  const attachmentIds = atts.rows.map((row) => row.id);
  if (attachmentIds.length > 0) {
    await db.query("DELETE FROM smart_form_generations WHERE vehicle_id = ANY($1::uuid[]) OR attachment_id = ANY($2::uuid[])", [vehicleIds, attachmentIds]);
    await db.query("DELETE FROM attachment_transaction_links WHERE attachment_id = ANY($1::uuid[])", [attachmentIds]).catch(() => undefined);
    await db.query("DELETE FROM attachment_history WHERE attachment_id = ANY($1::uuid[])", [attachmentIds]).catch(() => undefined);
    await db.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [attachmentIds]);
    for (const row of atts.rows) await deleteStored(row.storage_path);
  }
  await db.query("DELETE FROM smart_form_generations WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
}

async function seed() {
  const admin = await db.query("SELECT id FROM users WHERE lower(email) = lower($1)", ["admin@vipmotors.test"]);
  if (!admin.rows[0]) {
    const hash = await bcrypt.hash(PASSWORD, 12);
    await db.query(
      `INSERT INTO users (id, name, email, password_hash, role, role_key, is_active, all_locations, first_name, last_name, phone, job_title)
       VALUES ($1,'QA Admin','admin@vipmotors.test',$2,'master_admin','master_admin',true,true,'QA','Admin','(317) 555-0100',NULL)
       ON CONFLICT (id) DO NOTHING`,
      [ids.admin, hash],
    );
  }
  const locations = [
    [ids.locIn, "QA Indiana Motors", "dealer", ids.dealerIn, "QA Indiana Motors, LLC", "999 QA Location Only St", "Indianapolis", "IN", "46204", "(317) 555-9999", "location-in@example.test"],
    [ids.locOh, "QA Ohio Motors", "dealer", ids.dealerOh, "QA Ohio Motors, LLC", "999 QA Location Only St", "Hamilton", "OH", "45015", "(513) 555-9999", "location-oh@example.test"],
    [ids.locCincy, "QA Cincy Motors", "dealer", ids.dealerCincy, "QA Cincy Motors, LLC", "999 QA Location Only St", "Cincinnati", "OH", "45202", "(513) 555-9998", "location-cincy@example.test"],
    [ids.locMissing, "QA Missing Dealer Info", "dealer", ids.dealerMissing, "QA Missing Dealer Info, LLC", "999 Location Fallback St", "Hamilton", "OH", "45015", "(513) 555-9997", "location-missing@example.test"],
  ];
  for (const l of locations) {
    await db.query(
      `INSERT INTO locations (id, name, active, is_dealership, location_type, organization_type, organization_id, organization_name, street_address, city, state, zip, phone, email)
       VALUES ($1,$2,true,true,'dealership',$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, active=true, is_dealership=true, location_type='dealership', organization_type=EXCLUDED.organization_type, organization_id=EXCLUDED.organization_id, organization_name=EXCLUDED.organization_name, street_address=EXCLUDED.street_address, city=EXCLUDED.city, state=EXCLUDED.state, zip=EXCLUDED.zip, phone=EXCLUDED.phone, email=EXCLUDED.email, updated_at=now()`,
      l,
    );
  }
  const dealers = [
    [ids.dealerIn, "QA Indiana Motors, LLC", "QA-IN-2450014", "QA-IN-FI-01", "QA-IN-VENDOR-01", "2450 QA Permit Way", "Indianapolis", "IN", "46204", "(317) 555-0101", "qa-indiana@example.test", ids.locIn, "QA Indiana Motors"],
    [ids.dealerOh, "QA Ohio Motors, LLC", "UD-QA-4334", "QA-OH-FI-4334", "QA-OH-VENDOR-4334", "2701 QA Dixie Hwy", "Hamilton", "OH", "45015", "(513) 555-0101", "qa-oh@example.test", ids.locOh, "QA Ohio Motors"],
    [ids.dealerCincy, "QA Cincy Motors, LLC", "UD-QA-CINCY", "QA-CINCY-FI", "QA-CINCY-VENDOR", "2350 QA Reading Rd", "Cincinnati", "OH", "45202", "(513) 555-0102", "qa-cincy@example.test", ids.locCincy, "QA Cincy Motors"],
    [ids.dealerMissing, "QA Missing Dealer Info, LLC", "UD-QA-MISSING", null, null, null, null, null, null, null, null, ids.locMissing, "QA Missing Dealer Info"],
    [ids.dealerUnrelated, "QA Unrelated Motors, LLC", "UD-QA-UNRELATED", null, null, "900 Unrelated Rd", "Columbus", "OH", "43215", "(614) 555-0199", "unrelated@example.test", null, null],
  ];
  for (const d of dealers) {
    await db.query(
      `INSERT INTO dealers (id, name, license_number, fi_number, vendor_number, address, city, state, zip, phone, email, dealership_location_id, dealership_location, deleted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NULL)
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, license_number=EXCLUDED.license_number, fi_number=EXCLUDED.fi_number, vendor_number=EXCLUDED.vendor_number, address=EXCLUDED.address, city=EXCLUDED.city, state=EXCLUDED.state, zip=EXCLUDED.zip, phone=EXCLUDED.phone, email=EXCLUDED.email, dealership_location_id=EXCLUDED.dealership_location_id, dealership_location=EXCLUDED.dealership_location, deleted_at=NULL, updated_at=now()`,
      d,
    );
  }
  await db.query(
    `INSERT INTO contacts (id, contact_number, business_name, first_name, last_name, phone, email, address_line1, city, state, zip, is_active)
     VALUES ($1,'QA-CONTACT-B','QA Fleet Holdings, LLC','','','(317) 555-0122','fleet@example.test','789 Fleet Blvd','Indianapolis','IN','46204',true)
     ON CONFLICT (id) DO UPDATE SET business_name=EXCLUDED.business_name, phone=EXCLUDED.phone, email=EXCLUDED.email, address_line1=EXCLUDED.address_line1, city=EXCLUDED.city, state=EXCLUDED.state, zip=EXCLUDED.zip, updated_at=now()`,
    [ids.contactB],
  );
  const customers = [
    [ids.ownerA, "Jordan", "QAOwner", "(317) 555-0111", "owner-a@example.test", "123 Owner Way", "Indianapolis", "IN", "46204", null],
    [ids.ownerB, "", "", "(317) 555-0122", "fleet@example.test", null, null, null, null, ids.contactB],
    [ids.ownerC, "Casey", "QAIncomplete", null, null, null, null, null, null, null],
    [ids.ownerD, "Taylor", "QATxnOwner", "(614) 555-0133", "owner-d@example.test", "456 Transaction Trail", "Columbus", "OH", "43215", null],
  ];
  for (const c of customers) {
    await db.query(
      `INSERT INTO customers (id, first_name, last_name, phone, email, address_line1, city, state, zip, contact_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name, phone=EXCLUDED.phone, email=EXCLUDED.email, address_line1=EXCLUDED.address_line1, city=EXCLUDED.city, state=EXCLUDED.state, zip=EXCLUDED.zip, contact_id=EXCLUDED.contact_id, updated_at=now()`,
      c,
    );
  }
  const vehicles = [
    [ids.vA, "QAAFC000000000001", 2021, "Ford", "F-150", "Pickup", "Blue", ids.ownerA, ids.locOh, "QA Ohio Motors"],
    [ids.vB, "QA000000000000002", 2019, "Honda", "Civic", "Sedan", "Silver", null, ids.locOh, "QA Ohio Motors"],
    [ids.vC, "QA000000000000003", 2020, "Toyota", "Camry", "Sedan", "White", ids.ownerA, ids.locCincy, "QA Cincy Motors"],
    [ids.vD, "QA000000000000004", 2018, "Chevrolet", "Malibu", null, null, ids.ownerC, ids.locOh, "QA Ohio Motors"],
    [ids.vG, "QA000000000000005", 2022, "Subaru", "Outback", "SUV", "Green", ids.ownerA, ids.locIn, "QA Indiana Motors"],
    [ids.vM, "QA000000000000006", 2017, "Mazda", "CX-5", "SUV", "Red", ids.ownerD, ids.locMissing, "QA Missing Dealer Info"],
  ];
  for (const v of vehicles) {
    await db.query(
      `INSERT INTO vehicles (id, vin, year, make, model, body_style, exterior_color, customer_id, dealership_location_id, dealership_location, status, deleted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'in_inventory',NULL)
       ON CONFLICT (id) DO UPDATE SET vin=EXCLUDED.vin, year=EXCLUDED.year, make=EXCLUDED.make, model=EXCLUDED.model, body_style=EXCLUDED.body_style, exterior_color=EXCLUDED.exterior_color, customer_id=EXCLUDED.customer_id, dealership_location_id=EXCLUDED.dealership_location_id, dealership_location=EXCLUDED.dealership_location, status='in_inventory', deleted_at=NULL, updated_at=now()`,
      v,
    );
  }
  await db.query("UPDATE vehicles SET deal_id=NULL, deal_number=NULL WHERE id = ANY($1::uuid[])", [fixtureVehicleIds]);
  await db.query("DELETE FROM customer_vehicles WHERE vehicle_id = ANY($1::uuid[])", [fixtureVehicleIds]);
  await db.query("DELETE FROM deals WHERE vehicle_id = ANY($1::uuid[])", [fixtureVehicleIds]);
  await db.query("DELETE FROM title_transactions WHERE vehicle_id = $1", [ids.vB]);
  await db.query(
    `INSERT INTO title_transactions (id, vehicle_id, transaction_type, transaction_date, customer_id, party_type, party_name, notes)
     VALUES ($1,$2,'customer_title_transfer','2026-12-20',$3,'customer','Taylor QATxnOwner','QA transaction owner association')`,
    [ids.txB, ids.vB, ids.ownerD],
  );
}

const OH_AUTO_KEYS = [
  "vehicle_vin", "vehicle_make", "vehicle_model", "vehicle_body_type",
  "owner_name", "owner_address", "owner_city", "owner_state", "owner_zip",
  "dealer_name", "dealer_number", "dealer_address", "dealer_city", "dealer_state", "dealer_zip",
  "inspector_name",
];

async function main() {
  await seed();
  await cleanupGeneratedForms(fixtureVehicleIds);

  // Field status rules are shared with the browser UI.
  try {
    const shared = await import("../lib/smart-forms-shared.ts");
    eq("status: saved source with empty current value is OVERRIDE, not MISSING", shared.smartFormFieldStatus("123 Owner Way", ""), "override");
    eq("status: saved source with same current value is AUTO", shared.smartFormFieldStatus("123 Owner Way", "123 Owner Way"), "auto");
    eq("status: no saved source with typed value is MANUAL", shared.smartFormFieldStatus(null, "Typed"), "manual");
    eq("status: no saved source with empty value is MISSING", shared.smartFormFieldStatus(null, ""), "missing");
  } catch (error) {
    check("shared field status helper import", false, error?.message || String(error));
  }

  const admin = await login("admin@vipmotors.test");
  const templatesRes = await api(admin, "/api/forms/templates");
  eq("template list status", templatesRes.status, 200);
  const templates = templatesRes.data?.templates ?? [];
  const ohTpl = templates.find((item) => item.state_code === "OH" && item.form_number === "4334");
  const inTpl = templates.find((item) => item.state_code === "IN" && item.form_number === "39530");
  check("OH 4334 template available", Boolean(ohTpl));
  check("IN 39530 template available", Boolean(inTpl));
  if (!ohTpl || !inTpl) throw new Error("Seeded templates are missing.");

  const ohMapping = byKey(ohTpl.current_version.field_mapping);
  const inMapping = byKey(inTpl.current_version.field_mapping);
  for (const [key, source] of Object.entries({
    vehicle_vin: "vehicle.vin", vehicle_make: "vehicle.make", vehicle_model: "vehicle.model",
    vehicle_body_type: "vehicle.bodyType", vehicle_mileage: "vehicle.mileage",
    owner_name: "customer.ownerName", owner_id: "customer.idNumber", owner_address: "customer.address",
    owner_city: "customer.city", owner_state: "customer.state", owner_zip: "customer.zip",
    dealer_name: "dealer.legalName", dealer_number: "dealer.licenseNumber", dealer_address: "dealer.address",
    dealer_city: "dealer.city", dealer_state: "dealer.state", dealer_zip: "dealer.zip",
    inspector_name: "employee.name", inspector_position: "employee.title",
  })) {
    eq(`OH mapping source ${key}`, ohMapping[key]?.source, source);
  }
  for (const [key, source] of Object.entries({
    owner_name: "customer.ownerName", owner_address: "customer.address", owner_city: "customer.city",
    owner_state: "customer.state", owner_zip: "customer.zip", vehicle_vin: "vehicle.vin",
    vehicle_year: "vehicle.year", vehicle_make: "vehicle.make", vehicle_model: "vehicle.model",
    vehicle_type: "vehicle.bodyType", vehicle_plate: "vehicle.licensePlate",
    inspector_name: "employee.name", inspector_title: "employee.title",
    dealer_name: "dealer.legalName", dealer_number: "dealer.licenseNumber",
    dealer_city: "dealer.city", dealer_state: "dealer.state", dealer_zip: "dealer.zip",
    dealer_phone: "dealer.phone", dealer_email: "dealer.email",
  })) {
    eq(`IN mapping source ${key}`, inMapping[key]?.source, source);
  }

  // ---------- A. Vehicle with customer and dealer ----------
  const prepARes = await api(admin, `/api/forms/prepare?vehicleId=${ids.vA}&templateId=${ohTpl.id}`);
  eq("A prepare status", prepARes.status, 200);
  const prepA = prepARes.data;
  fs.writeFileSync(path.join(ARTIFACT_DIR, "prepare-oh-A.json"), JSON.stringify(prepA, null, 2));
  const a = byKey(prepA.fields);
  eq("A issues empty", prepA.issues, []);
  eq("A customer loaded", [prepA.customer?.name, prepA.customer?.phone, prepA.customer?.address, prepA.customer?.city, prepA.customer?.state, prepA.customer?.zip], ["Jordan QAOwner", "(317) 555-0111", "123 Owner Way", "Indianapolis", "IN", "46204"]);
  eq("A dealer loaded from saved dealer profile", [prepA.licensed_dealer?.legal_name, prepA.licensed_dealer?.dealer_number, prepA.licensed_dealer?.fi_number, prepA.licensed_dealer?.vendor_number, prepA.licensed_dealer?.street_address, prepA.licensed_dealer?.city, prepA.licensed_dealer?.state, prepA.licensed_dealer?.zip, prepA.licensed_dealer?.phone, prepA.licensed_dealer?.email], ["QA Ohio Motors, LLC", "UD-QA-4334", "QA-OH-FI-4334", "QA-OH-VENDOR-4334", "2701 QA Dixie Hwy", "Hamilton", "OH", "45015", "(513) 555-0101", "qa-oh@example.test"]);
  eq("A selected location still has its own directory data", [prepA.dealership_location?.name, prepA.dealership_location?.street_address, prepA.dealership_location?.city], ["QA Ohio Motors", "999 QA Location Only St", "Hamilton"]);
  eq("A vehicle color and body style available in vehicle context", [prepA.vehicle?.body_style, prepA.vehicle?.exterior_color], ["Pickup", "Blue"]);
  for (const key of OH_AUTO_KEYS) {
    eq(`A ${key} is AUTO with matching saved source value`, [a[key]?.status, a[key]?.value, a[key]?.source_value, a[key]?.has_source_value, a[key]?.auto], ["auto", a[key]?.source_value, a[key]?.source_value, true, true]);
  }
  for (const [key, expected] of Object.entries({
    vehicle_vin: "QAAFC000000000001", vehicle_make: "Ford", vehicle_model: "F-150", vehicle_body_type: "Pickup",
    owner_name: "Jordan QAOwner", owner_address: "123 Owner Way", owner_city: "Indianapolis", owner_state: "IN", owner_zip: "46204",
    dealer_name: "QA Ohio Motors, LLC", dealer_number: "UD-QA-4334", dealer_address: "2701 QA Dixie Hwy",
    dealer_city: "Hamilton", dealer_state: "OH", dealer_zip: "45015", inspector_name: "QA Admin",
  })) {
    eq(`A ${key} value`, a[key]?.value, expected);
  }
  eq("A missing fields before manual input", missingKeys(prepA), ["inspection_date", "inspector_certification", "inspector_position", "inspector_signature", "licensed_location_confirmed", "vehicle_mileage"]);
  eq("A mileage is blank MISSING, not AUTO", [a.vehicle_mileage.value, a.vehicle_mileage.source_value, a.vehicle_mileage.status, a.vehicle_mileage.auto, a.vehicle_mileage.has_source_value], ["", null, "missing", false, false]);
  eq("A inspector position is blank MISSING when profile has no title", [a.inspector_position.value, a.inspector_position.status], ["", "missing"]);
  eq("A no inspection date or signature is filled automatically", [a.inspection_date.value, a.inspector_signature.value], ["", ""]);
  eq("A no confirmation is checked automatically", [a.licensed_location_confirmed.value, a.inspector_certification.value], [false, false]);

  // ---------- B. Vehicle without customer / customer through title transaction ----------
  const prepBRes = await api(admin, `/api/forms/prepare?vehicleId=${ids.vB}&templateId=${ohTpl.id}`);
  eq("B prepare status", prepBRes.status, 200);
  const prepB = prepBRes.data;
  fs.writeFileSync(path.join(ARTIFACT_DIR, "prepare-oh-B-no-customer.json"), JSON.stringify(prepB, null, 2));
  const b = byKey(prepB.fields);
  eq("B has no customer object", prepB.customer, null);
  for (const key of ["owner_name", "owner_address", "owner_city", "owner_state", "owner_zip"]) {
    eq(`B ${key} is blank MISSING`, [b[key]?.value, b[key]?.source_value, b[key]?.status, b[key]?.has_source_value, b[key]?.auto], ["", null, "missing", false, false]);
  }
  check("B owner fields do not use dealer data", !["QA Ohio Motors, LLC", "2701 QA Dixie Hwy", "Hamilton"].includes(b.owner_name.value) && b.owner_address.value === "", JSON.stringify({ owner_name: b.owner_name.value, owner_address: b.owner_address.value }));
  check("B missing list includes required owner fields", ["owner_name", "owner_address", "owner_city", "owner_state", "owner_zip"].every((key) => missingKeys(prepB).includes(key)), JSON.stringify(missingKeys(prepB)));
  eq("B dealer still loaded from vehicle location", [b.dealer_name.value, b.dealer_number.value, b.dealer_address.value, b.dealer_city.value], ["QA Ohio Motors, LLC", "UD-QA-4334", "2701 QA Dixie Hwy", "Hamilton"]);
  const prepBTxRes = await api(admin, `/api/forms/prepare?vehicleId=${ids.vB}&templateId=${ohTpl.id}&transactionId=${ids.txB}`);
  eq("B with transaction prepare status", prepBTxRes.status, 200);
  const prepBTx = prepBTxRes.data;
  fs.writeFileSync(path.join(ARTIFACT_DIR, "prepare-oh-B-transaction-owner.json"), JSON.stringify(prepBTx, null, 2));
  const btx = byKey(prepBTx.fields);
  eq("B with transaction uses transaction customer", [prepBTx.customer?.id, prepBTx.customer?.name, prepBTx.vehicle?.customer_id], [ids.ownerD, "Taylor QATxnOwner", ids.ownerD]);
  for (const key of ["owner_name", "owner_address", "owner_city", "owner_state", "owner_zip"]) {
    eq(`B with transaction ${key} is AUTO from transaction customer`, [btx[key]?.status, btx[key]?.value, btx[key]?.source_value, btx[key]?.has_source_value], ["auto", btx[key]?.source_value, btx[key]?.source_value, true]);
  }
  eq("B with transaction owner values", [btx.owner_name.value, btx.owner_address.value, btx.owner_city.value, btx.owner_state.value, btx.owner_zip.value], ["Taylor QATxnOwner", "456 Transaction Trail", "Columbus", "OH", "43215"]);
  notIncludes("B with transaction does not use Jordan or Casey", JSON.stringify(prepBTx.fields.filter((field) => field.key.startsWith("owner_"))), "Jordan");
  notIncludes("B with transaction does not use incomplete owner", JSON.stringify(prepBTx.fields.filter((field) => field.key.startsWith("owner_"))), "Casey");

  // ---------- C. Vehicle with a different dealership ----------
  const prepCRes = await api(admin, `/api/forms/prepare?vehicleId=${ids.vC}&templateId=${ohTpl.id}`);
  eq("C prepare status", prepCRes.status, 200);
  const prepC = prepCRes.data;
  const c = byKey(prepC.fields);
  eq("C uses the Cincy dealership record", [prepC.licensed_dealer?.legal_name, prepC.licensed_dealer?.dealer_number, prepC.licensed_dealer?.street_address, prepC.licensed_dealer?.city, prepC.licensed_dealer?.state, prepC.licensed_dealer?.zip, prepC.licensed_dealer?.phone, prepC.licensed_dealer?.email], ["QA Cincy Motors, LLC", "UD-QA-CINCY", "2350 QA Reading Rd", "Cincinnati", "OH", "45202", "(513) 555-0102", "qa-cincy@example.test"]);
  eq("C dealer fields are AUTO", ["dealer_name", "dealer_number", "dealer_address", "dealer_city", "dealer_state", "dealer_zip"].map((key) => c[key].status), ["auto", "auto", "auto", "auto", "auto", "auto"]);
  notIncludes("C does not use Hamilton dealer", JSON.stringify(prepC), "2701 QA Dixie Hwy");
  notIncludes("C does not use Indiana dealer", JSON.stringify(prepC), "QA Indiana Motors");
  eq("C owner is still the vehicle owner", [c.owner_name.value, c.owner_address.value], ["Jordan QAOwner", "123 Owner Way"]);

  // ---------- D. Incomplete vehicle and owner data ----------
  const prepDRes = await api(admin, `/api/forms/prepare?vehicleId=${ids.vD}&templateId=${ohTpl.id}`);
  eq("D prepare status", prepDRes.status, 200);
  const prepD = prepDRes.data;
  fs.writeFileSync(path.join(ARTIFACT_DIR, "prepare-oh-D-incomplete.json"), JSON.stringify(prepD, null, 2));
  const d = byKey(prepD.fields);
  eq("D missing vehicle body type is MISSING", [d.vehicle_body_type.value, d.vehicle_body_type.source_value, d.vehicle_body_type.status, d.vehicle_body_type.has_source_value], ["", null, "missing", false]);
  eq("D missing mileage is MISSING", [d.vehicle_mileage.value, d.vehicle_mileage.source_value, d.vehicle_mileage.status, d.vehicle_mileage.has_source_value], ["", null, "missing", false]);
  eq("D owner name still AUTO from customer", [d.owner_name.value, d.owner_name.status], ["Casey QAIncomplete", "auto"]);
  for (const key of ["owner_address", "owner_city", "owner_state", "owner_zip"]) {
    eq(`D incomplete ${key} is MISSING`, [d[key].value, d[key].source_value, d[key].status, d[key].has_source_value], ["", null, "missing", false]);
  }
  eq("D vehicle color is missing in context but not invented", prepD.vehicle?.exterior_color, null);
  for (const key of ["vehicle_body_type", "vehicle_mileage", "owner_address", "owner_city", "owner_state", "owner_zip"]) {
    check(`D missing list includes ${key}`, missingKeys(prepD).includes(key), JSON.stringify(missingKeys(prepD)));
  }
  const dBlocked = await api(admin, "/api/forms/generate", { method: "POST", json: { vehicleId: ids.vD, templateId: ohTpl.id, values: valuesFromPrepared(prepD) } });
  eq("D generation blocked 422 while fields are missing", dBlocked.status, 422);
  for (const key of ["vehicle_body_type", "vehicle_mileage", "owner_address", "owner_city", "owner_state", "owner_zip", "inspector_position", "inspection_date"]) {
    check(`D 422 reports missing ${key}`, (dBlocked.data?.missing_fields ?? []).some((item) => item.key === key), JSON.stringify(dBlocked.data?.missing_fields));
  }
  eq("D blocked generation creates no smart-form attachment", (await db.query("SELECT count(*)::int AS n FROM attachments WHERE category = 'smart_form' AND vehicle_id = $1", [ids.vD])).rows[0].n, 0);
  const dValues = {
    ...valuesFromPrepared(prepD),
    owner_address: "77 Manual Owner St",
    owner_city: "Lebanon",
    owner_state: "OH",
    owner_zip: "45036",
    vehicle_body_type: "Sedan",
    vehicle_mileage: "98765",
    inspector_position: "QA Inspector",
    inspection_date: "2026-12-27",
    licensed_location_confirmed: true,
    inspector_certification: true,
    inspector_signature: "QA Admin",
  };
  const dGen = await api(admin, "/api/forms/generate?download=1", { method: "POST", json: { vehicleId: ids.vD, templateId: ohTpl.id, values: dValues } });
  eq("D OH generate with manually completed missing fields status", dGen.status, 200);
  savePdf("QA_WORKFLOW_OH_D_incomplete_completed.pdf", dGen.buf);
  const dInfo = pdfText(dGen.buf);
  check("D PDF text extraction available", Boolean(dInfo), "PyMuPDF unavailable");
  if (dInfo) {
    eq("D PDF has one page", dInfo.pages, 1);
    for (const expected of ["QA000000000000004", "Chevrolet", "Malibu", "Sedan", "98765", "Casey QAIncomplete", "77 Manual Owner St", "Lebanon", "OH", "45036", "QA Ohio Motors, LLC", "UD-QA-4334", "2701 QA Dixie Hwy", "Hamilton", "45015", "QA Admin", "QA Inspector", "12/27/2026"]) {
      includes(`D PDF contains ${expected}`, dInfo.text, expected);
    }
    notIncludes("D PDF does not use another owner", dInfo.text, "Jordan QAOwner");
    notIncludes("D PDF does not use location fallback dealer address", dInfo.text, "999 QA Location Only St");
    notIncludes("D PDF does not use another dealer", dInfo.text, "QA Cincy Motors");
  }

  // ---------- E. Manual owner overrides are used in the PDF, not saved to the record ----------
  const ownerAProvider = await db.query("SELECT first_name, last_name, address_line1, city, state, zip, phone, email FROM customers WHERE id = $1", [ids.ownerA]);
  const ownerABefore = ownerAProvider.rows[0];
  const eValues = {
    ...valuesFromPrepared(prepA),
    owner_name: "Jordan QAOverride",
    owner_address: "999 Override Ave",
    owner_city: "Override City",
    owner_state: "OH",
    owner_zip: "45015",
    vehicle_mileage: "45678",
    inspector_position: "Title Clerk",
    inspection_date: "2026-12-27",
    licensed_location_confirmed: true,
    inspector_certification: true,
    inspector_signature: "QA Admin",
  };
  const eGen = await api(admin, "/api/forms/generate?download=1", { method: "POST", json: { vehicleId: ids.vA, templateId: ohTpl.id, values: eValues } });
  eq("E override OH generate status", eGen.status, 200);
  savePdf("QA_WORKFLOW_OH_E_owner_override.pdf", eGen.buf);
  const eInfo = pdfText(eGen.buf);
  check("E PDF text extraction available", Boolean(eInfo), "PyMuPDF unavailable");
  if (eInfo) {
    for (const expected of ["Jordan QAOverride", "999 Override Ave", "Override City", "OH", "45015", "45678", "QA Ohio Motors, LLC", "UD-QA-4334"]) {
      includes(`E override PDF contains ${expected}`, eInfo.text, expected);
    }
    notIncludes("E override PDF does not contain original owner name", eInfo.text, "Jordan QAOwner");
    notIncludes("E override PDF does not contain original owner street", eInfo.text, "123 Owner Way");
  }
  const ownerAAfter = (await db.query("SELECT first_name, last_name, address_line1, city, state, zip, phone, email FROM customers WHERE id = $1", [ids.ownerA])).rows[0];
  eq("E owner record is unchanged after override generation", ownerAAfter, ownerABefore);
  const prepEAgain = await api(admin, `/api/forms/prepare?vehicleId=${ids.vA}&templateId=${ohTpl.id}`);
  const eAgain = byKey(prepEAgain.data.fields);
  eq("E fresh prepare restores saved owner source values", [eAgain.owner_name.value, eAgain.owner_address.value, eAgain.owner_name.status], ["Jordan QAOwner", "123 Owner Way", "auto"]);
  eq("E override field status helper marks cleared saved value as OVERRIDE", (await import("../lib/smart-forms-shared.ts")).smartFormFieldStatus(eAgain.owner_name.source_value, ""), "override");

  // ---------- F. Switching vehicles refreshes all source data ----------
  const fC = await api(admin, `/api/forms/prepare?vehicleId=${ids.vC}&templateId=${ohTpl.id}`);
  const fB = await api(admin, `/api/forms/prepare?vehicleId=${ids.vB}&templateId=${ohTpl.id}&transactionId=${ids.txB}`);
  const fA = await api(admin, `/api/forms/prepare?vehicleId=${ids.vA}&templateId=${ohTpl.id}`);
  const fCFields = byKey(fC.data.fields);
  const fBFields = byKey(fB.data.fields);
  const fAFields = byKey(fA.data.fields);
  eq("F switching to C uses C dealer", [fCFields.dealer_name.value, fCFields.dealer_number.value, fCFields.vehicle_vin.value], ["QA Cincy Motors, LLC", "UD-QA-CINCY", "QA000000000000003"]);
  eq("F switching to B+transaction uses B vehicle and transaction owner", [fBFields.dealer_name.value, fBFields.vehicle_vin.value, fBFields.owner_name.value], ["QA Ohio Motors, LLC", "QA000000000000002", "Taylor QATxnOwner"]);
  eq("F switching back to A restores A vehicle, owner and dealer", [fAFields.dealer_name.value, fAFields.dealer_number.value, fAFields.vehicle_vin.value, fAFields.owner_name.value], ["QA Ohio Motors, LLC", "UD-QA-4334", "QAAFC000000000001", "Jordan QAOwner"]);
  notIncludes("F switching back to A does not leave C dealer data", JSON.stringify(fA.data), "QA Cincy Motors");
  notIncludes("F switching back to A does not leave B transaction owner", JSON.stringify(fA.data), "Taylor QATxnOwner");

  // ---------- G. Indiana Form 39530 ----------
  const prepGRes = await api(admin, `/api/forms/prepare?vehicleId=${ids.vG}&templateId=${inTpl.id}`);
  eq("G prepare status", prepGRes.status, 200);
  const prepG = prepGRes.data;
  fs.writeFileSync(path.join(ARTIFACT_DIR, "prepare-in-G.json"), JSON.stringify(prepG, null, 2));
  const g = byKey(prepG.fields);
  eq("G IN dealer values from saved dealer profile", [g.dealer_name.value, g.dealer_number.value, g.dealer_city.value, g.dealer_state.value, g.dealer_zip.value, g.dealer_phone.value, g.dealer_email.value], ["QA Indiana Motors, LLC", "QA-IN-2450014", "Indianapolis", "IN", "46204", "(317) 555-0101", "qa-indiana@example.test"]);
  eq("G IN dealer street address, FI and vendor numbers are resolved in dealer context", [prepG.licensed_dealer?.street_address, prepG.licensed_dealer?.fi_number, prepG.licensed_dealer?.vendor_number], ["2450 QA Permit Way", "QA-IN-FI-01", "QA-IN-VENDOR-01"]);
  eq("G IN owner values from customer record", [g.owner_name.value, g.owner_address.value, g.owner_city.value, g.owner_state.value, g.owner_zip.value], ["Jordan QAOwner", "123 Owner Way", "Indianapolis", "IN", "46204"]);
  eq("G IN vehicle values from vehicle record", [g.vehicle_vin.value, g.vehicle_year.value, g.vehicle_make.value, g.vehicle_model.value, g.vehicle_type.value], ["QA000000000000005", "2022", "Subaru", "Outback", "SUV"]);
  eq("G IN vehicle color is available in vehicle context", prepG.vehicle?.exterior_color, "Green");
  eq("G IN plate is missing because schema has no plate column", [g.vehicle_plate.value, g.vehicle_plate.source_value, g.vehicle_plate.status], ["", null, "missing"]);
  eq("G IN inspector name is AUTO from employee profile", [g.inspector_name.value, g.inspector_name.status], ["QA Admin", "auto"]);
  eq("G IN missing required fields before manual input", missingKeys(prepG), ["id_verified", "inspection_date", "inspector_certification", "inspector_signature"]);
  eq("G IN form never auto-checks verification or signs", [g.id_verified.value, g.inspector_signature.value, g.inspection_date.value, g.inspector_certification.value], [false, "", "", false]);
  const gBlocked = await api(admin, "/api/forms/generate", { method: "POST", json: { vehicleId: ids.vG, templateId: inTpl.id, values: valuesFromPrepared(prepG) } });
  eq("G IN generation blocked 422 before inspection details", gBlocked.status, 422);
  eq("G IN 422 lists inspection-only missing fields", (gBlocked.data?.missing_fields ?? []).map((item) => item.key).sort(), ["id_verified", "inspection_date", "inspector_certification", "inspector_signature"]);
  const gValues = {
    ...valuesFromPrepared(prepG),
    vehicle_plate: "QA-Plate-77",
    inspection_date: "2026-12-27",
    id_verified: true,
    inspector_signature: "QA Admin",
    inspector_certification: true,
    inspector_title: "QA Inspector",
    finding_engine: "QA Engine OK",
    comments: "QA workflow inspection.",
  };
  const gGen = await api(admin, "/api/forms/generate?download=1", { method: "POST", json: { vehicleId: ids.vG, templateId: inTpl.id, values: gValues } });
  eq("G IN generate status", gGen.status, 200);
  eq("G IN generated content type PDF", gGen.contentType.split(";")[0], "application/pdf");
  eq("G IN generated page count header", gGen.headers.get("x-smart-form-pages"), "1");
  savePdf("QA_WORKFLOW_IN_G.pdf", gGen.buf);
  const gInfo = pdfText(gGen.buf);
  check("G IN PDF text extraction available", Boolean(gInfo), "PyMuPDF unavailable");
  if (gInfo) {
    eq("G IN PDF has one page", gInfo.pages, 1);
    // The Indiana VIN field is a comb field, so its characters extract separately.
    includes("G IN PDF contains the VIN characters in order", gInfo.text.replace(/\s+/g, ""), "QA000000000000005");
    // The official Indiana form has no dealer street address line.
    for (const expected of ["2022", "Subaru", "Outback", "SUV", "QA-Plate-77", "Jordan QAOwner", "123 Owner Way", "Indianapolis", "IN", "46204", "QA Indiana Motors, LLC", "QA-IN-2450014", "(317) 555-0101", "qa-indiana@example.test", "QA Admin", "QA Inspector", "QA Engine OK", "QA workflow inspection."]) {
      includes(`G IN PDF contains ${expected}`, gInfo.text, expected);
    }
    notIncludes("G IN PDF does not print an unsupported dealer street address line", gInfo.text, "2450 QA Permit Way");
    notIncludes("G IN PDF does not use Hamilton OH dealer", gInfo.text, "QA Ohio Motors");
    notIncludes("G IN PDF does not use Cincy dealer", gInfo.text, "QA Cincy Motors");
    notIncludes("G IN PDF does not use unrelated dealer", gInfo.text, "QA Unrelated Motors");
    notIncludes("G IN PDF does not use location-only dealer fallback", gInfo.text, "999 QA Location Only St");
    notIncludes("G IN PDF does not contain another VIN", gInfo.text, "QAAFC000000000001");
  }
  const gRaw = gGen.buf.toString("latin1");
  for (const stale of ["Tyler Perry", "tysales26", "283-219-5935"]) {
    notIncludes(`G IN PDF raw bytes do not retain stale ${stale}`, gRaw, stale);
  }

  // ---------- H. Ohio Form 4334 ----------
  const hValues = {
    ...valuesFromPrepared(prepA),
    vehicle_mileage: "45678",
    inspector_position: "Title Clerk",
    inspection_date: "2026-12-27",
    licensed_location_confirmed: true,
    inspector_certification: true,
    inspector_signature: "QA Admin",
  };
  const hGen = await api(admin, "/api/forms/generate?download=1", { method: "POST", json: { vehicleId: ids.vA, templateId: ohTpl.id, values: hValues } });
  eq("H OH generate status", hGen.status, 200);
  eq("H OH generated page count header", hGen.headers.get("x-smart-form-pages"), "1");
  savePdf("QA_WORKFLOW_OH_H.pdf", hGen.buf);
  const hInfo = pdfText(hGen.buf);
  check("H OH PDF text extraction available", Boolean(hInfo), "PyMuPDF unavailable");
  if (hInfo) {
    eq("H OH PDF has one page", hInfo.pages, 1);
    // The official Ohio form preprints the dealer state (OH), so it is not drawn as text.
    for (const expected of ["QAAFC000000000001", "Ford", "F-150", "Pickup", "45678", "Jordan QAOwner", "123 Owner Way", "Indianapolis", "IN", "46204", "QA Ohio Motors, LLC", "UD-QA-4334", "2701 QA Dixie Hwy", "Hamilton", "45015", "QA Admin", "Title Clerk", "12/27/2026"]) {
      includes(`H OH PDF contains ${expected}`, hInfo.text, expected);
    }
    eq("H OH dealer state is saved as OH in the mapped field", a.dealer_state.value, "OH");
    notIncludes("H OH PDF does not use location directory fallback", hInfo.text, "999 QA Location Only St");
    notIncludes("H OH PDF does not use Cincy dealer", hInfo.text, "QA Cincy Motors");
    notIncludes("H OH PDF does not use Indiana dealer", hInfo.text, "QA Indiana Motors");
    notIncludes("H OH PDF does not use unrelated dealer", hInfo.text, "QA Unrelated Motors");
    notIncludes("H OH PDF does not use another owner", hInfo.text, "Taylor QATxnOwner");
    notIncludes("H OH PDF does not use another vehicle", hInfo.text, "QA000000000000002");
  }
  const hRaw = hGen.buf.toString("latin1");
  for (const stale of ["Tyler Perry", "VIP MOTORS OHIO LLC", "DIXIE HIGHWAY", "45417", "AGENT"]) {
    notIncludes(`H OH PDF raw bytes do not retain stale ${stale}`, hRaw, stale);
  }

  // ---------- Missing dealer profile fields are not filled from the location directory ----------
  const prepMRes = await api(admin, `/api/forms/prepare?vehicleId=${ids.vM}&templateId=${ohTpl.id}`);
  eq("missing-dealer prepare status", prepMRes.status, 200);
  const prepM = prepMRes.data;
  fs.writeFileSync(path.join(ARTIFACT_DIR, "prepare-oh-missing-dealer.json"), JSON.stringify(prepM, null, 2));
  const m = byKey(prepM.fields);
  eq("missing-dealer still resolves saved dealer name and permit", [m.dealer_name.value, m.dealer_number.value, m.dealer_name.status], ["QA Missing Dealer Info, LLC", "UD-QA-MISSING", "auto"]);
  for (const key of ["dealer_address", "dealer_city", "dealer_state", "dealer_zip"]) {
    eq(`missing-dealer ${key} is MISSING, not filled from location`, [m[key].value, m[key].source_value, m[key].status, m[key].has_source_value], ["", null, "missing", false]);
  }
  eq("missing-dealer licensed_dealer address fields stay null", [prepM.licensed_dealer?.street_address, prepM.licensed_dealer?.city, prepM.licensed_dealer?.state, prepM.licensed_dealer?.zip, prepM.licensed_dealer?.phone, prepM.licensed_dealer?.email], [null, null, null, null, null, null]);
  eq("missing-dealer selected location still has directory values", [prepM.dealership_location?.street_address, prepM.dealership_location?.street_address === "999 Location Fallback St"], ["999 Location Fallback St", true]);
  for (const key of ["dealer_address", "dealer_city", "dealer_state", "dealer_zip"]) {
    check(`missing-dealer missing list includes ${key}`, missingKeys(prepM).includes(key), JSON.stringify(missingKeys(prepM)));
  }

  // ---------- Saved form PDF and reopening form ----------
  const saveH = await api(admin, "/api/forms/save", { method: "POST", json: { vehicleId: ids.vA, templateId: ohTpl.id, values: hValues } });
  eq("saved OH form status 201", saveH.status, 201);
  const attachmentId = saveH.data?.attachment?.id;
  check("saved OH form has attachment id", Boolean(attachmentId));
  if (attachmentId) {
    const savedFile = await api(admin, `/api/attachments/${attachmentId}/file`);
    eq("saved OH form can be downloaded", savedFile.status, 200);
    const savedInfo = pdfText(savedFile.buf);
    check("saved OH PDF text extraction available", Boolean(savedInfo));
    if (savedInfo) {
      for (const expected of ["QAAFC000000000001", "Jordan QAOwner", "QA Ohio Motors, LLC", "UD-QA-4334", "45678", "Title Clerk"]) {
        includes(`saved OH PDF contains ${expected}`, savedInfo.text, expected);
      }
    }
  }
  const reopened = await api(admin, `/api/forms/prepare?vehicleId=${ids.vA}&templateId=${ohTpl.id}`);
  const reopenedFields = byKey(reopened.data.fields);
  eq("reopening form loads saved source information, not stale overrides", [reopenedFields.owner_name.value, reopenedFields.owner_address.value, reopenedFields.owner_name.status, reopenedFields.vehicle_mileage.value, reopenedFields.vehicle_mileage.status], ["Jordan QAOwner", "123 Owner Way", "auto", "", "missing"]);

  // Price / record refresh used by the Use record value action.
  await db.query("UPDATE dealers SET address = $2, phone = $3 WHERE id = $1", [ids.dealerOh, "2701 QA Updated Hwy", "(513) 555-0177"]);
  const refreshed = await api(admin, `/api/forms/prepare?vehicleId=${ids.vA}&templateId=${ohTpl.id}`);
  const refreshedFields = byKey(refreshed.data.fields);
  eq("Use record value source refresh returns updated dealer address and phone", [refreshedFields.dealer_address.value, refreshedFields.dealer_address.source_value, refreshed.data.licensed_dealer?.phone], ["2701 QA Updated Hwy", "2701 QA Updated Hwy", "(513) 555-0177"]);
  await db.query("UPDATE dealers SET address = $2, phone = $3 WHERE id = $1", [ids.dealerOh, "2701 QA Dixie Hwy", "(513) 555-0101"]);

  fs.writeFileSync(path.join(ARTIFACT_DIR, "workflow-results.json"), JSON.stringify({ passed, failures }, null, 2));
  console.log(`\nSUMMARY passed=${passed} failed=${failures.length}`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  await cleanupGeneratedForms(fixtureVehicleIds).catch(() => undefined);
  await db.end();
});
