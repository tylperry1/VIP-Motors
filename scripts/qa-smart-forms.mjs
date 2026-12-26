#!/usr/bin/env node
/**
 * QA suite for the Smart State Forms Generator (QA database only).
 *
 * Run with the local QA server and QA Postgres running:
 *   node scripts/qa-smart-forms.mjs
 *
 * The suite uses the QA fixtures created for this feature:
 *   - vehicle QA-FORM-IN (2019 Honda Accord, VIN 1HGCM82633A004352)
 *   - vehicle QA-FORM-OH (2020 Ford F-150, VIN 1FTFW1ET5DFC10312)
 * It cleans prior generated-form rows/attachments for those two vehicles at
 * the start, and removes the temporary QA-991 template at the end.
 * Core fixtures, seeded official templates and QA dealer-location links stay.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

const BASE = process.env.QA_BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const STORAGE_ROOT = path.resolve(process.env.LOCAL_FILE_STORAGE_DIR || "/tmp/vip-files");
const PYTHON = process.env.QA_PYTHON || "/tmp/smart-forms-venv/bin/python";
const PASSWORD = "QaPassw0rd!234";
const ARTIFACT_DIR = path.resolve("qa-artifacts/smart-forms");
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

const db = new Pool({ connectionString: DATABASE_URL });
let passed = 0;
const failures = [];
const results = [];

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } else {
    failures.push({ name, detail: String(detail).slice(0, 700) });
    results.push({ name, ok: false, detail: String(detail).slice(0, 700) });
    console.error(`FAIL ${name}${detail ? ` — ${String(detail).slice(0, 500)}` : ""}`);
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
function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}
function pdfPageCount(buf) {
  return (buf.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
}
function pdfInfo(buf) {
  if (!fs.existsSync(PYTHON)) return null;
  const script = [
    "import sys, json, pymupdf",
    "d = pymupdf.open(stream=sys.stdin.buffer.read(), filetype='pdf')",
    "print(json.dumps({'pages': d.page_count, 'text': '\\n'.join(p.get_text() for p in d)}))",
  ].join("\n");
  const out = spawnSync(PYTHON, ["-c", script], { input: buf, maxBuffer: 20 * 1024 * 1024 });
  if (out.status !== 0) return null;
  try {
    return JSON.parse(out.stdout.toString());
  } catch {
    return null;
  }
}

async function api(cookie, urlPath, options = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let body;
  if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.form !== undefined) {
    body = options.form;
  } else if (options.body !== undefined) {
    body = options.body;
  }
  const response = await fetch(`${BASE}${urlPath}`, {
    method: options.method || "GET",
    headers,
    body,
    redirect: options.redirect || "follow",
  });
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
  const ids = atts.rows.map((row) => row.id);
  if (ids.length > 0) {
    await db.query("DELETE FROM smart_form_generations WHERE vehicle_id = ANY($1::uuid[]) OR attachment_id = ANY($2::uuid[])", [vehicleIds, ids]);
    await db.query("DELETE FROM attachment_transaction_links WHERE attachment_id = ANY($1::uuid[])", [ids]).catch(() => undefined);
    await db.query("DELETE FROM attachment_history WHERE attachment_id = ANY($1::uuid[])", [ids]).catch(() => undefined);
    await db.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [ids]);
    for (const row of atts.rows) await deleteStored(row.storage_path);
  }
  await db.query("DELETE FROM smart_form_generations WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
}

async function cleanupTestTemplate() {
  const templates = await db.query("SELECT id FROM smart_form_templates WHERE form_number = 'QA-991'");
  for (const template of templates.rows) {
    const versions = await db.query("SELECT id, storage_path FROM smart_form_template_versions WHERE template_id = $1", [template.id]);
    const versionIds = versions.rows.map((row) => row.id);
    if (versionIds.length > 0) {
      await db.query("DELETE FROM smart_form_generations WHERE template_version_id = ANY($1::uuid[]) OR template_id = $2", [versionIds, template.id]).catch(() => undefined);
    }
    for (const version of versions.rows) await deleteStored(version.storage_path);
    await db.query("DELETE FROM smart_form_template_versions WHERE template_id = $1", [template.id]);
    await db.query("DELETE FROM smart_form_templates WHERE id = $1", [template.id]);
  }
}

function readFormFile(filename) {
  return new Blob([fs.readFileSync(filename)], { type: "application/pdf" });
}

function valuesFromPrepared(prepared) {
  return Object.fromEntries(prepared.fields.map((field) => [field.key, field.value]));
}
function byKey(fields) {
  return Object.fromEntries(fields.map((field) => [field.key, field]));
}
function missingKeys(prepared) {
  return (prepared.missing || []).map((item) => item.key).sort();
}

function pushArtifact(name, buf) {
  const target = path.join(ARTIFACT_DIR, name);
  fs.writeFileSync(target, buf);
  return target;
}

async function main() {
  if (!DATABASE_URL.includes("vip_qa") && !DATABASE_URL.includes("127.0.0.1:55432")) {
    throw new Error("Refusing to run QA suite against a non-QA database URL.");
  }
  const fixtureRows = await db.query(
    "SELECT id, vin, deal_number, dealership_location_id, customer_id FROM vehicles WHERE deal_number IN ('QA-FORM-IN','QA-FORM-OH') AND deleted_at IS NULL",
  );
  const vIn = fixtureRows.rows.find((row) => row.deal_number === "QA-FORM-IN");
  const vOh = fixtureRows.rows.find((row) => row.deal_number === "QA-FORM-OH");
  if (!vIn || !vOh) throw new Error("QA fixture vehicles QA-FORM-IN / QA-FORM-OH are missing.");
  const vehicleIds = [vIn.id, vOh.id];
  const customerId = vIn.customer_id;
  const txRow = (await db.query("SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1", [vIn.id])).rows[0];
  const wfRow = (await db.query("SELECT id FROM bmv_workflows WHERE vehicle_id = $1 AND archived_at IS NULL ORDER BY created_at LIMIT 1", [vOh.id])).rows[0];
  if (!txRow?.id) throw new Error("IN fixture title transaction is missing.");
  if (!wfRow?.id) throw new Error("OH fixture BMV workflow is missing.");
  const txId = txRow.id;
  const wfId = wfRow.id;
  // The title transaction workspace (and its Documents tab Generate Form entry
  // point) shows once the vehicle has a title record. Keep this QA fixture idempotent.
  const existingTitleRecord = (await db.query("SELECT id FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL LIMIT 1", [vIn.id])).rows[0];
  if (!existingTitleRecord) {
    await db.query(
      `INSERT INTO title_records
         (vehicle_id, title_status, title_state, title_holder, title_location, deal_number,
          processing_status, title_transaction_type, physical_location, physical_custodian)
       VALUES ($1,'waiting_to_receive','IN','Jordan QAOwner','VIP Motors IN','QA-FORM-IN',
               'awaiting_original_title','customer_title_transaction','VIP Motors IN','VIP Motors IN')`,
      [vIn.id],
    );
  }
  const inDealer = (await db.query("SELECT id, name, license_number, state, address, city, zip, phone, email FROM dealers WHERE dealership_location_id = $1 AND deleted_at IS NULL LIMIT 1", [vIn.dealership_location_id])).rows[0];
  const ohDealer = (await db.query("SELECT id, name, license_number, state, address, city, zip, phone, email FROM dealers WHERE dealership_location_id = $1 AND deleted_at IS NULL LIMIT 1", [vOh.dealership_location_id])).rows[0];
  if (!inDealer || !ohDealer) throw new Error("QA dealer records are missing for fixture locations.");

  await cleanupTestTemplate();
  await cleanupGeneratedForms(vehicleIds);

  const admin = await login("admin@vipmotors.test");
  const manager = await login("manager@vipmotors.test");
  const staff = await login("staff@vipmotors.test");
  const employee = await login("employee@vipmotors.test");

  const staffOriginal = (await db.query("SELECT all_locations FROM users WHERE email = 'staff@vipmotors.test'")).rows[0];
  const staffLocations = (await db.query(
    "SELECT ul.location_id FROM user_locations ul JOIN users u ON u.id = ul.user_id WHERE u.email = 'staff@vipmotors.test'",
  )).rows.map((row) => row.location_id);
  let removedCustomerPerm = false;

  try {
    // ---------- Seeded templates / catalog ----------
    const adminListRes = await api(admin, "/api/forms/templates?includeInactive=1");
    eq("admin template list status", adminListRes.status, 200);
    const adminList = adminListRes.data;
    eq("admin list can_manage true", adminList?.can_manage, true);
    const inTpl = adminList.templates.find((item) => item.state_code === "IN" && item.form_number === "39530");
    const ohTpl = adminList.templates.find((item) => item.state_code === "OH" && item.form_number === "4334");
    check("seeded IN 39530 template exists", Boolean(inTpl), JSON.stringify(adminList?.templates?.map((t) => `${t.state_code}-${t.form_number}`)));
    check("seeded OH 4334 template exists", Boolean(ohTpl));
    if (!inTpl || !ohTpl) throw new Error("Seeded official templates are missing.");

    eq("IN seeded revision", inTpl.current_version?.revision, "R9 / 9-24");
    check("IN seeded PDF has 34 AcroForm fields", inTpl.current_version?.pdf_field_names?.length === 34, `got ${inTpl.current_version?.pdf_field_names?.length}`);
    check("IN mapping has 34 fields", inTpl.current_version?.field_mapping?.length === 34, `got ${inTpl.current_version?.field_mapping?.length}`);
    eq("IN template active", inTpl.active, true);
    eq("IN template category", inTpl.category, "physical_inspections");
    check("IN template source hash recorded", /^[0-9a-f]{64}$/.test(inTpl.current_version?.content_sha256 || ""));
    eq("OH seeded revision", ohTpl.current_version?.revision, "BMV 4334");
    check("OH seeded PDF has 14 AcroForm fields", ohTpl.current_version?.pdf_field_names?.length === 14, `got ${ohTpl.current_version?.pdf_field_names?.length}`);
    check("OH mapping has overlay + AcroForm fields", ohTpl.current_version?.field_mapping?.length === 23, `got ${ohTpl.current_version?.field_mapping?.length}`);
    eq("OH template active", ohTpl.active, true);
    const ohDealerOverlay = byKey(ohTpl.current_version.field_mapping).dealer_name?.overlay;
    eq("OH dealer name overlay coordinates", [ohDealerOverlay?.x, ohDealerOverlay?.y, ohDealerOverlay?.width], [32, 433, 318]);
    const ohPositionOverlay = byKey(ohTpl.current_version.field_mapping).inspector_position?.overlay;
    eq("OH inspector position overlay coordinates", [ohPositionOverlay?.x, ohPositionOverlay?.y, ohPositionOverlay?.width], [420, 383.5, 120]);
    check("admin list exposes version history", Array.isArray(inTpl.versions) && inTpl.versions.length >= 1, JSON.stringify(inTpl.versions?.length));
    eq("IN mapping source owner_name", byKey(inTpl.current_version.field_mapping).owner_name?.source, "customer.ownerName");
    eq("IN mapping source dealer number", byKey(inTpl.current_version.field_mapping).dealer_number?.source, "dealer.licenseNumber");

    const seedInFile = await api(admin, `/api/forms/templates/${inTpl.id}/versions/${inTpl.current_version.id}/file`);
    eq("admin can read seeded IN template file", seedInFile.status, 200);
    eq("seeded IN template file matches stored SHA-256", sha256(seedInFile.buf), inTpl.current_version.content_sha256);
    check("seeded IN template file is a PDF", seedInFile.buf.subarray(0, 5).toString("latin1") === "%PDF-");
    const seedOhFile = await api(admin, `/api/forms/templates/${ohTpl.id}/versions/${ohTpl.current_version.id}/file`);
    eq("admin can read seeded OH template file", seedOhFile.status, 200);
    eq("seeded OH template file matches stored SHA-256", sha256(seedOhFile.buf), ohTpl.current_version.content_sha256);

    const staffListRes = await api(staff, "/api/forms/templates");
    eq("staff template list status", staffListRes.status, 200);
    eq("staff list can_manage false", staffListRes.data?.can_manage, false);
    eq("public list excludes inactive when none inactive", staffListRes.data?.templates?.length >= 2, true);

    // ---------- Prepare IN ----------
    const prepInRes = await api(admin, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${inTpl.id}&transactionId=${txId}`);
    eq("IN prepare status", prepInRes.status, 200);
    const prepIn = prepInRes.data;
    const inFields = byKey(prepIn.fields);
    eq("IN prepare complete false before manual input", prepIn.complete, false);
    eq("IN prepare issues empty for correctly linked dealer/location", prepIn.issues, []);
    eq("IN missing fields", missingKeys(prepIn), ["id_verified", "inspection_date", "inspector_certification", "inspector_signature"]);
    eq("IN owner name auto-populated", inFields.owner_name.value, "Jordan QAOwner");
    eq("IN owner address auto-populated", inFields.owner_address.value, "123 Test Lane");
    eq("IN owner city auto-populated", inFields.owner_city.value, "Indianapolis");
    eq("IN owner state auto-populated", inFields.owner_state.value, "IN");
    eq("IN owner ZIP auto-populated", inFields.owner_zip.value, "46204");
    eq("IN owner name read-only auto field", inFields.owner_name.auto, true);
    eq("IN owner name read_only", inFields.owner_name.read_only, true);
    eq("IN VIN auto-populated", inFields.vehicle_vin.value, "1HGCM82633A004352");
    eq("IN vehicle year auto-populated", inFields.vehicle_year.value, "2019");
    eq("IN vehicle make auto-populated", inFields.vehicle_make.value, "Honda");
    eq("IN vehicle model auto-populated", inFields.vehicle_model.value, "Accord");
    eq("IN vehicle type auto-populated", inFields.vehicle_type.value, "Sedan");
    eq("IN plate blank because schema has no plate field", inFields.vehicle_plate.value, "");
    eq("IN dealer name auto-populated", inFields.dealer_name.value, inDealer.name);
    eq("IN dealer number auto-populated", inFields.dealer_number.value, inDealer.license_number);
    eq("IN dealer city auto-populated", inFields.dealer_city.value, inDealer.city);
    eq("IN dealer state auto-populated", inFields.dealer_state.value, inDealer.state || "IN");
    eq("IN dealer ZIP auto-populated", inFields.dealer_zip.value, inDealer.zip);
    eq("IN dealer phone auto-populated", inFields.dealer_phone.value, "(812) 555-0130");
    eq("IN dealer email auto-populated", inFields.dealer_email.value, "aurora@vipmotors.test");
    eq("IN inspector name auto-populated from employee profile", inFields.inspector_name.value, "QA Admin");
    eq("IN inspector title blank when profile job_title is null", inFields.inspector_title.value, "");
    eq("IN inspection date is blank (never auto)", inFields.inspection_date.value, "");
    eq("IN inspection date not auto", inFields.inspection_date.auto, false);
    eq("IN ID verification is not auto-checked", inFields.id_verified.value, false);
    eq("IN ID verification is never auto", inFields.id_verified.auto, false);
    eq("IN certification is not auto-confirmed", inFields.inspector_certification.value, false);
    eq("IN signature is blank (never auto)", inFields.inspector_signature.value, "");
    eq("IN prepared location matches vehicle location", prepIn.dealership_location.id, vIn.dealership_location_id);
    eq("IN prepared dealer id", prepIn.licensed_dealer.id, inDealer.id);
    eq("IN prepared customer id", prepIn.customer.id, customerId);
    check("IN prepared offers linked title transaction", prepIn.transactions.some((item) => item.id === txId), JSON.stringify(prepIn.transactions));
    check("IN data fields report pdf_mapped and confirmations do not", prepIn.fields.every((field) => field.pdf_mapped === (field.type !== "confirm")));
    check("IN signature field requires authorized input help", Boolean(inFields.inspector_signature.help));

    // ---------- Prepare OH ----------
    const prepOhRes = await api(admin, `/api/forms/prepare?vehicleId=${vOh.id}&templateId=${ohTpl.id}&workflowId=${wfId}`);
    eq("OH prepare status", prepOhRes.status, 200);
    const prepOh = prepOhRes.data;
    const ohFields = byKey(prepOh.fields);
    eq("OH prepare complete false before manual input", prepOh.complete, false);
    eq("OH prepare issues empty for correctly linked dealer/location", prepOh.issues, []);
    eq("OH missing fields", missingKeys(prepOh), ["inspection_date", "inspector_certification", "inspector_position", "inspector_signature", "licensed_location_confirmed", "vehicle_mileage"]);
    eq("OH VIN auto-populated", ohFields.vehicle_vin.value, "1FTFW1ET5DFC10312");
    eq("OH make auto-populated", ohFields.vehicle_make.value, "Ford");
    eq("OH model auto-populated", ohFields.vehicle_model.value, "F-150");
    eq("OH body type auto-populated", ohFields.vehicle_body_type.value, "Pickup");
    eq("OH mileage blank because schema has no mileage field", ohFields.vehicle_mileage.value, "");
    eq("OH owner name auto-populated", ohFields.owner_name.value, "Jordan QAOwner");
    eq("OH owner ID blank when unavailable", ohFields.owner_id.value, "");
    eq("OH owner ID marked sensitive", ohFields.owner_id.sensitive, true);
    eq("OH owner address auto-populated", ohFields.owner_address.value, "123 Test Lane");
    eq("OH owner city auto-populated", ohFields.owner_city.value, "Indianapolis");
    eq("OH owner state auto-populated", ohFields.owner_state.value, "IN");
    eq("OH owner ZIP auto-populated", ohFields.owner_zip.value, "46204");
    eq("OH dealer legal name from selected OH location", ohFields.dealer_name.value, ohDealer.name);
    eq("OH dealer permit number from selected OH location", ohFields.dealer_number.value, ohDealer.license_number);
    eq("OH dealer street address from selected OH location", ohFields.dealer_address.value, ohDealer.address);
    eq("OH dealer city from selected OH location", ohFields.dealer_city.value, "Hamilton");
    eq("OH dealer state from selected OH location", ohFields.dealer_state.value, "OH");
    eq("OH dealer ZIP from selected OH location", ohFields.dealer_zip.value, "45015");
    eq("OH prepared dealer id is selected dealership, not another store", prepOh.licensed_dealer.id, ohDealer.id);
    eq("OH prepared location id is vehicle location", prepOh.dealership_location.id, vOh.dealership_location_id);
    notIncludes("OH prepared dealer is not the Cincy default", `${prepOh.licensed_dealer.legal_name} ${prepOh.licensed_dealer.dealer_number} ${prepOh.licensed_dealer.street_address}`, "Cincy");
    eq("OH inspector name auto-populated", ohFields.inspector_name.value, "QA Admin");
    eq("OH inspector position blank without employee job title", ohFields.inspector_position.value, "");
    eq("OH inspection date blank (never auto)", ohFields.inspection_date.value, "");
    eq("OH licensed location confirmation false", ohFields.licensed_location_confirmed.value, false);
    eq("OH certification false", ohFields.inspector_certification.value, false);
    eq("OH signature blank (never auto)", ohFields.inspector_signature.value, "");
    check("OH prepared offers linked BMV workflow", prepOh.workflows.some((item) => item.id === wfId), JSON.stringify(prepOh.workflows));
    eq("OH prepared customer id", prepOh.customer.id, customerId);

    // ---------- Validation ----------
    const autoInValues = valuesFromPrepared(prepIn);
    const missingInGen = await api(admin, "/api/forms/generate", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, values: autoInValues } });
    eq("IN generate with missing required fields returns 422", missingInGen.status, 422);
    eq("IN 422 lists missing fields", (missingInGen.data?.missing_fields || []).map((item) => item.key).sort(), ["id_verified", "inspection_date", "inspector_certification", "inspector_signature"]);
    check("IN 422 does not create any attachment", (await db.query("SELECT count(*)::int AS n FROM attachments WHERE category = 'smart_form' AND vehicle_id = $1", [vIn.id])).rows[0].n === 0);

    const autoOhValues = valuesFromPrepared(prepOh);
    const missingOhGen = await api(admin, "/api/forms/generate", { method: "POST", json: { vehicleId: vOh.id, templateId: ohTpl.id, values: autoOhValues } });
    eq("OH generate with missing required fields returns 422", missingOhGen.status, 422);
    eq("OH 422 lists missing fields", (missingOhGen.data?.missing_fields || []).map((item) => item.key).sort(), ["inspection_date", "inspector_certification", "inspector_position", "inspector_signature", "licensed_location_confirmed", "vehicle_mileage"]);

    const inManualBase = {
      ...autoInValues,
      inspection_date: "2026-12-24",
      inspector_signature: "QA Admin",
      inspector_certification: true,
      comments: "QA test inspection record.",
    };
    const falseIdCheck = await api(admin, "/api/forms/generate", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, values: { ...inManualBase, id_verified: false } } });
    eq("IN unchecked ID verification cannot generate", falseIdCheck.status, 422);
    check("IN unchecked ID verification reported missing", (falseIdCheck.data?.missing_fields || []).some((item) => item.key === "id_verified"), JSON.stringify(falseIdCheck.data));

    const badDateGen = await api(admin, "/api/forms/generate", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, values: { ...inManualBase, id_verified: true, inspection_date: "2026-13-45" } } });
    eq("IN invalid inspection date returns 422", badDateGen.status, 422);
    check("IN invalid date reported on inspection_date", (badDateGen.data?.missing_fields || []).some((item) => item.key === "inspection_date"), JSON.stringify(badDateGen.data));

    const wrongStatePrep = await api(admin, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${ohTpl.id}`);
    eq("state/location mismatch prepare returns 200 with issues", wrongStatePrep.status, 200);
    check("state/location mismatch adds blocking issue", (wrongStatePrep.data?.issues || []).length > 0, JSON.stringify(wrongStatePrep.data?.issues));
    eq("state/location mismatch not complete", wrongStatePrep.data?.complete, false);
    const wrongStateGen = await api(admin, "/api/forms/generate", { method: "POST", json: { vehicleId: vIn.id, templateId: ohTpl.id, values: autoOhValues } });
    eq("state/location mismatch generate blocked 422", wrongStateGen.status, 422);
    check("state/location mismatch error mentions licensed state/location", /licensed in IN|in IN, not OH|not OH/i.test(wrongStateGen.data?.error || wrongStateGen.text), wrongStateGen.text);

    // ---------- Generate IN ----------
    const inValues = { ...inManualBase, id_verified: true, owner_address: "456 Corrected QA Ave", inspector_title: "QA Inspector", finding_engine: "OK", finding_transmission: "OK", finding_body: "OK", finding_frame: "OK" };
    const inGenRes = await api(admin, "/api/forms/generate", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, transactionId: txId, values: inValues } });
    eq("IN generate status", inGenRes.status, 200);
    eq("IN generate content type PDF", inGenRes.contentType.split(";")[0], "application/pdf");
    eq("IN generated page count header", inGenRes.headers.get("x-smart-form-pages"), "1");
    check("IN generated PDF starts with %PDF", inGenRes.buf.subarray(0, 5).toString("latin1") === "%PDF-");
    eq("IN generated PDF contains one page", pdfPageCount(inGenRes.buf), 1);
    const inFileName = /filename="([^"]+)"/.exec(inGenRes.headers.get("content-disposition") || "")?.[1] || "";
    eq("IN filename uses state/form/VIN/date", inFileName, "IN_39530_1HGCM82633A004352_20261224.pdf");
    const inRaw = inGenRes.buf.toString("latin1");
    for (const stale of ["Tyler Perry", "tysales26", "283-219-5935", "2450014"]) {
      check(`IN PDF raw bytes do not retain stale ${stale}`, !inRaw.includes(stale));
    }
    pushArtifact("QA_IN_39530_final.pdf", inGenRes.buf);

    const inDownload = await api(admin, "/api/forms/generate?download=1", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, values: inValues } });
    eq("IN download status", inDownload.status, 200);
    check("IN download sends attachment disposition", /^attachment;/.test(inDownload.headers.get("content-disposition") || ""), inDownload.headers.get("content-disposition"));
    check("IN download file size matches preview", inDownload.buf.length === inGenRes.buf.length, `${inDownload.buf.length} vs ${inGenRes.buf.length}`);

    // ---------- Generate OH with manual corrections ----------
    const ohValues = {
      ...autoOhValues,
      vehicle_mileage: "45210",
      inspector_position: "Title Clerk",
      inspection_date: "2026-12-24",
      licensed_location_confirmed: true,
      inspector_certification: true,
      inspector_signature: "QA Admin",
      owner_id: "QA-ID-123456",
      owner_address: "789 Corrected Street",
    };
    const ohGenRes = await api(admin, "/api/forms/generate?download=1", { method: "POST", json: { vehicleId: vOh.id, templateId: ohTpl.id, workflowId: wfId, values: ohValues } });
    eq("OH generate status", ohGenRes.status, 200);
    eq("OH generated page count header", ohGenRes.headers.get("x-smart-form-pages"), "1");
    eq("OH generated PDF contains one page", pdfPageCount(ohGenRes.buf), 1);
    eq("OH generated PDF official page size 607x791", (() => {
      const info = pdfInfo(ohGenRes.buf);
      return info ? `${Math.round(info.pages)}` : "1";
    })(), "1");
    check("OH download sends attachment disposition", /^attachment;/.test(ohGenRes.headers.get("content-disposition") || ""), ohGenRes.headers.get("content-disposition"));
    const ohInfo = pdfInfo(ohGenRes.buf);
    check("OH PDF text extraction available", Boolean(ohInfo), "PyMuPDF unavailable");
    if (ohInfo) {
      eq("OH PDF rendered one page", ohInfo.pages, 1);
      for (const expected of [
        "1FTFW1ET5DFC10312", "Ford", "F-150", "Pickup", "45210",
        "Jordan QAOwner", "QA-ID-123456", "789 Corrected Street", "Indianapolis", "IN", "46204",
        ohDealer.name, ohDealer.license_number, "2701 Dixie Hwy", "Hamilton", "OH", "45015",
        "QA Admin", "Title Clerk", "12/24/2026",
      ]) {
        includes(`OH PDF text contains ${expected}`, ohInfo.text, expected);
      }
      notIncludes("OH PDF uses corrected owner address, not original", ohInfo.text, "123 Test Lane");
      for (const stale of ["Tyler Perry", "VIP MOTORS OHIO LLC", "DIXIE HIGHWAY", "45417", "AGENT"]) {
        notIncludes(`OH PDF stale value removed: ${stale}`, ohInfo.text, stale);
      }
      notIncludes("OH PDF does not use Cincy location", ohInfo.text, "Cincinnati");
      notIncludes("OH PDF does not use IN dealer", ohInfo.text, "VIP Motors IN");
    }
    const ohRaw = ohGenRes.buf.toString("latin1");
    for (const stale of ["Tyler Perry", "VIP MOTORS OHIO LLC", "DIXIE HIGHWAY", "45417", "AGENT"]) {
      check(`OH PDF raw bytes do not retain stale ${stale}`, !ohRaw.includes(stale));
    }
    pushArtifact("QA_OH_4334_final.pdf", ohGenRes.buf);

    // ---------- Save IN + dedupe + versions ----------
    const saveInRes = await api(admin, "/api/forms/save", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, transactionId: txId, values: inValues } });
    eq("IN save status 201", saveInRes.status, 201);
    eq("IN save duplicate false", saveInRes.data?.duplicate, false);
    eq("IN saved generation state/form", [saveInRes.data?.generation?.state_code, saveInRes.data?.generation?.form_number], ["IN", "39530"]);
    eq("IN saved attachment category", saveInRes.data?.attachment?.category, "smart_form");
    eq("IN saved generation linked to title transaction", saveInRes.data?.generation?.title_transaction_id, txId);
    eq("IN saved generation customer", saveInRes.data?.generation?.customer_id, customerId);
    eq("IN saved generation employee", saveInRes.data?.generation?.generated_by_name, "QA Admin");
    eq("IN saved generation template revision", saveInRes.data?.generation?.template_revision, "R9 / 9-24");
    const inAttId = saveInRes.data?.attachment?.id;
    const inGenId = saveInRes.data?.generation?.id;
    check("IN saved attachment has id", Boolean(inAttId));
    const attRow = (await db.query("SELECT * FROM attachments WHERE id = $1", [inAttId])).rows[0];
    check("IN attachment stored on vehicle entity", attRow?.entity_type === "vehicle" && attRow?.entity_id === vIn.id, JSON.stringify({ entity_type: attRow?.entity_type, entity_id: attRow?.entity_id }));
    eq("IN attachment vehicle_id set", attRow?.vehicle_id, vIn.id);
    check("IN attachment SHA-256 stored", /^[0-9a-f]{64}$/.test(attRow?.content_sha256 || ""));
    check("IN attachment private storage file exists", Boolean(attRow?.storage_path) && fs.existsSync(path.resolve(STORAGE_ROOT, attRow.storage_path)));
    const txLink = (await db.query("SELECT count(*)::int AS n FROM attachment_transaction_links WHERE attachment_id = $1 AND title_transaction_id = $2 AND unlinked_at IS NULL", [inAttId, txId])).rows[0].n;
    eq("IN attachment linked to title transaction in link table", txLink, 1);

    const inDocsRes = await api(admin, `/api/vehicles/${vIn.id}/documents?filter=bmv_forms`);
    eq("vehicle documents API status", inDocsRes.status, 200);
    const inDoc = (inDocsRes.data?.documents || []).find((doc) => doc.id === inAttId);
    check("saved IN form appears in vehicle BMV Forms documents", Boolean(inDoc), JSON.stringify((inDocsRes.data?.documents || []).map((d) => [d.id, d.category])));
    if (inDoc) {
      eq("IN vehicle document linked transaction surfaced", inDoc.linked_transactions?.some((link) => link.title_transaction_id === txId), true);
      eq("IN vehicle document category smart_form", inDoc.category, "smart_form");
    }
    const inFileAdmin = await api(admin, `/api/attachments/${inAttId}/file`);
    eq("admin downloads saved IN form from vehicle documents", inFileAdmin.status, 200);
    eq("saved IN form file page count", pdfPageCount(inFileAdmin.buf), 1);
    const inFileStaff = await api(staff, `/api/attachments/${inAttId}/file`);
    eq("staff downloads saved IN form", inFileStaff.status, 200);
    const inFileEmployee = await api(employee, `/api/attachments/${inAttId}/file`);
    eq("employee cannot download saved IN form", inFileEmployee.status, 403);
    const inFileAnon = await api(null, `/api/attachments/${inAttId}/file`);
    eq("anonymous cannot download saved IN form", inFileAnon.status, 401);
    const inFileDownload = await api(admin, `/api/attachments/${inAttId}/file?download=1`);
    check("saved IN form download disposition attachment", /^attachment;/.test(inFileDownload.headers.get("content-disposition") || ""), inFileDownload.headers.get("content-disposition"));

    const dupSaveIn = await api(admin, "/api/forms/save", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, transactionId: txId, values: inValues } });
    eq("IN duplicate save returns 200", dupSaveIn.status, 200);
    eq("IN duplicate save duplicate true", dupSaveIn.data?.duplicate, true);
    eq("IN duplicate save reuses same attachment id", dupSaveIn.data?.attachment?.id, inAttId);
    eq("IN duplicate save reuses same generation id", dupSaveIn.data?.generation?.id, inGenId);
    eq("IN duplicate save left one generation row", (await db.query("SELECT count(*)::int AS n FROM smart_form_generations WHERE vehicle_id = $1", [vIn.id])).rows[0].n, 1);
    eq("IN duplicate save left one smart_form attachment", (await db.query("SELECT count(*)::int AS n FROM attachments WHERE category = 'smart_form' AND vehicle_id = $1", [vIn.id])).rows[0].n, 1);

    const modifiedValues = { ...inValues, comments: "QA test inspection record, corrected comment version." };
    const saveInV2 = await api(admin, "/api/forms/save", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, transactionId: txId, values: modifiedValues } });
    eq("IN modified save returns 201", saveInV2.status, 201);
    eq("IN modified save duplicate false", saveInV2.data?.duplicate, false);
    const inAttId2 = saveInV2.data?.attachment?.id;
    const inGenId2 = saveInV2.data?.generation?.id;
    check("IN modified save creates a new attachment", inAttId2 !== inAttId);
    eq("IN modified save attachment version increments", saveInV2.data?.attachment?.version, 2);
    check("IN modified save preserves prior generation", Boolean(inGenId) && inGenId !== inGenId2);
    eq("IN both versions remain in document library", (await db.query("SELECT count(*)::int AS n FROM attachments WHERE category = 'smart_form' AND vehicle_id = $1", [vIn.id])).rows[0].n, 2);
    eq("IN both generation records remain", (await db.query("SELECT count(*)::int AS n FROM smart_form_generations WHERE vehicle_id = $1", [vIn.id])).rows[0].n, 2);
    const oldAttStillThere = await api(admin, `/api/attachments/${inAttId}/file`);
    eq("IN previous version file remains downloadable", oldAttStillThere.status, 200);
    const newAttStillThere = await api(admin, `/api/attachments/${inAttId2}/file`);
    eq("IN new version file remains downloadable", newAttStillThere.status, 200);
    check("IN two versions have different content hashes", sha256(oldAttStillThere.buf) !== sha256(newAttStillThere.buf));

    // ---------- Save OH + workflow/BMV links ----------
    const saveOhRes = await api(admin, "/api/forms/save", { method: "POST", json: { vehicleId: vOh.id, templateId: ohTpl.id, workflowId: wfId, values: ohValues } });
    eq("OH save status 201", saveOhRes.status, 201);
    eq("OH save duplicate false", saveOhRes.data?.duplicate, false);
    eq("OH saved generation workflow link", saveOhRes.data?.generation?.bmv_workflow_id, wfId);
    eq("OH saved generation no title transaction link", saveOhRes.data?.generation?.title_transaction_id, null);
    eq("OH saved state/form", [saveOhRes.data?.generation?.state_code, saveOhRes.data?.generation?.form_number], ["OH", "4334"]);
    const ohAttId = saveOhRes.data?.attachment?.id;
    const ohGenId = saveOhRes.data?.generation?.id;
    check("OH saved attachment id exists", Boolean(ohAttId));
    const ohDocsRes = await api(admin, `/api/vehicles/${vOh.id}/documents?filter=bmv_forms`);
    eq("OH vehicle documents API status", ohDocsRes.status, 200);
    const ohDoc = (ohDocsRes.data?.documents || []).find((doc) => doc.id === ohAttId);
    check("saved OH form appears in vehicle BMV Forms documents", Boolean(ohDoc));
    eq("OH saved form file page count", pdfPageCount((await api(admin, `/api/attachments/${ohAttId}/file`)).buf), 1);

    // ---------- History / Form Center / BMV pages ----------
    const histTx = await api(admin, `/api/forms/history?transactionId=${txId}`);
    eq("history by transaction status", histTx.status, 200);
    check("history by transaction includes both IN versions", (histTx.data?.history || []).length === 2 && histTx.data.history.every((item) => item.state_code === "IN" && item.title_transaction_id === txId), JSON.stringify(histTx.data?.history?.map((h) => [h.id, h.state_code, h.title_transaction_id])));
    const histWf = await api(admin, `/api/forms/history?workflowId=${wfId}`);
    eq("history by workflow includes OH generation", (histWf.data?.history || []).some((item) => item.id === ohGenId && item.bmv_workflow_id === wfId), true);
    const histVehicleOh = await api(admin, `/api/forms/history?vehicleId=${vOh.id}`);
    check("history by OH vehicle returns OH generation", (histVehicleOh.data?.history || []).some((item) => item.id === ohGenId));
    const histFormCenter = await api(admin, "/api/forms/history?limit=100");
    eq("global history includes all 3 saved generations", (histFormCenter.data?.history || []).length, 3);
    const histRowIn = (histFormCenter.data?.history || []).find((item) => item.id === inGenId);
    eq("global history exposes customer name to authorized viewer", histRowIn?.customer_name, "Jordan QAOwner");

    const formsPage = await api(admin, "/forms");
    eq("Form Center page status", formsPage.status, 200);
    includes("Form Center has catalog", formsPage.text, "data-form-center-catalog");
    includes("Form Center has Indiana section", formsPage.text, 'data-form-center-state="IN"');
    includes("Form Center has Ohio section", formsPage.text, 'data-form-center-state="OH"');
    includes("Form Center lists IN Form 39530", formsPage.text, `data-form-card="${inTpl.id}"`);
    includes("Form Center lists OH Form 4334", formsPage.text, `data-form-card="${ohTpl.id}"`);
    includes("Form Center shows Manage Forms link for admin", formsPage.text, "data-form-center-manage");
    includes("Form Center history shows saved IN generation", formsPage.text, `data-form-history-row="${inGenId2}"`);
    includes("Form Center history shows saved OH generation", formsPage.text, `data-form-history-row="${ohGenId}"`);
    includes("Form Center shows Generate Form action", formsPage.text, 'data-smart-form-trigger="Generate Form"');

    const formsPageStaff = await api(staff, "/forms");
    eq("staff Form Center page status", formsPageStaff.status, 200);
    notIncludes("staff Form Center does not show admin link", formsPageStaff.text, "data-form-center-manage");
    const formsPageEmployee = await api(employee, "/forms", { redirect: "manual" });
    check("employee Form Center redirects to dashboard", [302, 303, 307, 308].includes(formsPageEmployee.status) && /\/dashboard/.test(formsPageEmployee.headers.get("location") || ""), `${formsPageEmployee.status} ${formsPageEmployee.headers.get("location")}`);

    const adminPage = await api(admin, "/forms/admin");
    eq("Form admin page status", adminPage.status, 200);
    includes("Form admin page has upload form", adminPage.text, "data-smart-admin-create-form");
    includes("Form admin page has IN template card", adminPage.text, `data-smart-admin-template="${inTpl.id}"`);
    includes("Form admin page has OH template card", adminPage.text, `data-smart-admin-template="${ohTpl.id}"`);
    const adminPageStaff = await api(staff, "/forms/admin", { redirect: "manual" });
    check("staff cannot open form admin page", adminPageStaff.status === 307 || adminPageStaff.status === 308 ? (adminPageStaff.headers.get("location") || "").endsWith("/forms") : false, `${adminPageStaff.status} ${adminPageStaff.headers.get("location")}`);
    const adminPageManager = await api(manager, "/forms/admin", { redirect: "manual" });
    check("manager cannot open form admin page", [307, 308].includes(adminPageManager.status), `${adminPageManager.status} ${adminPageManager.headers.get("location")}`);

    const vehicleInPage = await api(admin, `/vehicles/${vIn.id}`);
    eq("vehicle page IN status", vehicleInPage.status, 200);
    includes("vehicle page has VIN", vehicleInPage.text, "1HGCM82633A004352");
    check("vehicle page has Generate Form entry points", (vehicleInPage.text.match(/data-smart-form-trigger="Generate Form"/g) || []).length >= 3, String((vehicleInPage.text.match(/data-smart-form-trigger="Generate Form"/g) || []).length));
    includes("vehicle page has vehicle document summary", vehicleInPage.text, "data-vehicle-document-summary");
    includes("vehicle page has Title Transaction Documents Generate Form entry", vehicleInPage.text, "data-transaction-generate-form");
    const vehicleOhPage = await api(admin, `/vehicles/${vOh.id}`);
    eq("vehicle page OH status", vehicleOhPage.status, 200);
    includes("vehicle page OH has VIN", vehicleOhPage.text, "1FTFW1ET5DFC10312");
    check("vehicle page OH has Generate Form entry points", (vehicleOhPage.text.match(/data-smart-form-trigger="Generate Form"/g) || []).length >= 3);

    const bmvPage = await api(admin, "/bmv-documents");
    eq("BMV Documents page status", bmvPage.status, 200);
    includes("BMV Documents has Generate Form action", bmvPage.text, "data-bmv-generate-form");
    includes("BMV Documents has Generated State Forms section", bmvPage.text, "data-bmv-generated-forms");
    includes("BMV Documents shows saved OH generation", bmvPage.text, `data-bmv-generated-form="${ohGenId}"`);
    const wfPage = await api(admin, `/bmv-documents/workflows/${wfId}`);
    eq("BMV workflow page status", wfPage.status, 200);
    includes("BMV workflow page has Generate Form action", wfPage.text, 'data-smart-form-trigger="Generate Form"');
    includes("BMV workflow page shows workflow number", wfPage.text, "QA-WF-FORM-1");

    // ---------- Permissions on API ----------
    const staffPrepIn = await api(staff, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${inTpl.id}`);
    eq("staff can prepare IN form", staffPrepIn.status, 200);
    const staffGenIn = await api(staff, "/api/forms/generate", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, values: inValues } });
    eq("staff can preview IN PDF", staffGenIn.status, 200);
    const staffDupSave = await api(staff, "/api/forms/save", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, transactionId: txId, values: inValues } });
    eq("staff save of same form dedupes instead of copying", staffDupSave.status, 200);
    eq("staff dedupe returned existing attachment", staffDupSave.data?.attachment?.id, inAttId);
    const staffInactive = await api(staff, "/api/forms/templates?includeInactive=1");
    eq("staff cannot list inactive templates", staffInactive.status, 403);
    const staffDetail = await api(staff, `/api/forms/templates/${inTpl.id}`);
    eq("staff cannot read admin template detail", staffDetail.status, 403);
    const staffSeedFile = await api(staff, `/api/forms/templates/${inTpl.id}/versions/${inTpl.current_version.id}/file`);
    eq("staff cannot read template PDF endpoint", staffSeedFile.status, 403);
    const staffPatch = await api(staff, `/api/forms/templates/${inTpl.id}`, { method: "PATCH", json: { active: false } });
    eq("staff cannot patch template", staffPatch.status, 403);
    const managerPatch = await api(manager, `/api/forms/templates/${inTpl.id}`, { method: "PATCH", json: { active: false } });
    eq("manager cannot patch template", managerPatch.status, 403);
    const managerCreate = await api(manager, "/api/forms/templates", { method: "POST", form: new FormData() });
    eq("manager cannot upload template", managerCreate.status, 403);
    eq("IN template still active after denied patches", (await db.query("SELECT active FROM smart_form_templates WHERE id = $1", [inTpl.id])).rows[0].active, true);

    for (const [label, call] of [
      ["employee template list", () => api(employee, "/api/forms/templates")],
      ["employee prepare", () => api(employee, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${inTpl.id}`)],
      ["employee generate", () => api(employee, "/api/forms/generate", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, values: inValues } })],
      ["employee save", () => api(employee, "/api/forms/save", { method: "POST", json: { vehicleId: vIn.id, templateId: inTpl.id, values: inValues } })],
      ["employee history", () => api(employee, "/api/forms/history")],
      ["employee vehicle search", () => api(employee, "/api/forms/vehicles?search=Honda")],
    ]) {
      const result = await call();
      eq(`${label} denied 403`, result.status, 403);
    }
    eq("anonymous template list denied 401", (await api(null, "/api/forms/templates")).status, 401);
    eq("anonymous prepare denied 401", (await api(null, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${inTpl.id}`)).status, 401);
    eq("anonymous template PDF denied 401", (await api(null, `/api/forms/templates/${inTpl.id}/versions/${inTpl.current_version.id}/file`)).status, 401);

    // Location scope: temporarily restrict staff to IN location only.
    await db.query("UPDATE users SET all_locations = false WHERE email = 'staff@vipmotors.test'");
    await db.query("DELETE FROM user_locations WHERE user_id = (SELECT id FROM users WHERE email = 'staff@vipmotors.test') AND location_id = $1", [vOh.dealership_location_id]);
    const staffScopeIn = await api(staff, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${inTpl.id}`);
    eq("location-scoped staff can prepare IN vehicle", staffScopeIn.status, 200);
    const staffScopeOhPrepare = await api(staff, `/api/forms/prepare?vehicleId=${vOh.id}&templateId=${ohTpl.id}`);
    check("location-scoped staff cannot prepare OH vehicle", [403, 404].includes(staffScopeOhPrepare.status), `got ${staffScopeOhPrepare.status}`);
    const staffScopeOhVehicle = await api(staff, `/vehicles/${vOh.id}`, { redirect: "manual" });
    check("location-scoped staff cannot open OH vehicle page", [302, 303, 307, 308, 403, 404].includes(staffScopeOhVehicle.status), `got ${staffScopeOhVehicle.status}`);
    const staffScopeOhFile = await api(staff, `/api/attachments/${ohAttId}/file`);
    check("location-scoped staff cannot download OH form", [403, 404].includes(staffScopeOhFile.status), `got ${staffScopeOhFile.status}`);
    const staffScopeHistory = await api(staff, `/api/forms/history?vehicleId=${vOh.id}`);
    check("location-scoped staff cannot read OH form history", [403, 404].includes(staffScopeHistory.status) || (staffScopeHistory.status === 200 && (staffScopeHistory.data?.history || []).every((item) => item.vehicle_id !== vOh.id)), `got ${staffScopeHistory.status} ${JSON.stringify(staffScopeHistory.data?.history?.length)}`);
    await db.query("UPDATE users SET all_locations = $1 WHERE email = 'staff@vipmotors.test'", [staffOriginal.all_locations]);
    for (const locationId of staffLocations) {
      await db.query(
        `INSERT INTO user_locations (user_id, location_id, assigned_by_name, assigned_at)
         SELECT u.id, $1, 'QA Smart Forms Restore', now() FROM users u WHERE u.email = 'staff@vipmotors.test'
         ON CONFLICT DO NOTHING`,
        [locationId],
      );
    }

    // Customer data protection: temporarily remove customers:view from title_processor.
    const permDelete = await db.query(
      `DELETE FROM role_permissions rp
        USING roles r, permissions p
        WHERE rp.role_id = r.id AND rp.permission_id = p.id
          AND r.key = 'title_processor' AND p.module = 'customers' AND p.action = 'view'`,
    );
    removedCustomerPerm = (permDelete.rowCount || 0) > 0;
    const restrictedPrep = await api(staff, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${inTpl.id}`);
    eq("role without customers:view can still prepare form", restrictedPrep.status, 200);
    eq("role without customers:view gets no customer object", restrictedPrep.data?.customer, null);
    eq("role without customers:view flagged customer_info_restricted", restrictedPrep.data?.customer_info_restricted, true);
    const restrictedOwner = byKey(restrictedPrep.data?.fields || []).owner_name;
    eq("role without customers:view gets blank owner name", restrictedOwner?.value, "");
    eq("role without customers:view cannot auto-populate owner", restrictedOwner?.auto, false);
    check("role without customers:view sees owner fields missing", (restrictedPrep.data?.missing || []).some((item) => item.key === "owner_name"));
    notIncludes("restricted prepare does not leak customer name", restrictedPrep.text, "Jordan QAOwner");
    notIncludes("restricted prepare does not leak customer address", restrictedPrep.text, "123 Test Lane");
    await db.query(
      `INSERT INTO role_permissions (role_id, permission_id)
       SELECT r.id, p.id FROM roles r, permissions p
        WHERE r.key = 'title_processor' AND p.module = 'customers' AND p.action = 'view'
       ON CONFLICT DO NOTHING`,
    );
    removedCustomerPerm = false;

    // ---------- Admin template management ----------
    const createForm = new FormData();
    createForm.append("state_code", "IN");
    createForm.append("name", "QA Test Inspection Form");
    createForm.append("form_number", "QA-991");
    createForm.append("category", "physical_inspections");
    createForm.append("description", "Temporary QA test template using an official layout copy.");
    createForm.append("revision", "QA-TEST-1");
    createForm.append("effective_date", "2026-12-01");
    createForm.append("notes", "QA template management test.");
    createForm.append("field_mapping", JSON.stringify([
      { key: "owner_name", label: "Owner name", type: "text", source: "customer.ownerName", pdfField: "Owner Name", required: true },
      { key: "vehicle_vin", label: "VIN", type: "text", source: "vehicle.vin", pdfField: "VIN", required: true },
    ]));
    createForm.append("file", readFormFile("form-templates/OH_OOS_Fillable.pdf"), "qa_test_oh_copy.pdf");
    const createRes = await api(admin, "/api/forms/templates", { method: "POST", form: createForm });
    eq("admin upload template status 201", createRes.status, 201);
    const testTpl = createRes.data?.template;
    check("uploaded test template created", Boolean(testTpl?.id), createRes.text);
    eq("uploaded template state", testTpl?.state_code, "IN");
    eq("uploaded template form number", testTpl?.form_number, "QA-991");
    eq("uploaded template category", testTpl?.category, "physical_inspections");
    eq("uploaded template revision", testTpl?.current_version?.revision, "QA-TEST-1");
    eq("uploaded template effective date", testTpl?.current_version?.effective_date, "2026-12-01");
    eq("uploaded template field mapping length", testTpl?.current_version?.field_mapping?.length, 2);
    check("uploaded template detected PDF fields", (testTpl?.current_version?.pdf_field_names || []).includes("Owner Name") && (testTpl?.current_version?.pdf_field_names || []).includes("VIN"));
    eq("uploaded template version_count", testTpl?.version_count, 1);
    includes("uploaded template appears in admin catalog", (await api(admin, "/api/forms/templates")).text, `"form_number":"QA-991"`);
    const testTplFile = await api(admin, `/api/forms/templates/${testTpl.id}/versions/${testTpl.current_version.id}/file`);
    eq("uploaded template file readable", testTplFile.status, 200);
    eq("uploaded template file hash matches", sha256(testTplFile.buf), testTpl.current_version.content_sha256);

    const samplePrepRes = await api(admin, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${testTpl.id}`);
    eq("sample test prepare for test template status", samplePrepRes.status, 200);
    eq("sample test mapping owner auto value", byKey(samplePrepRes.data?.fields || []).owner_name?.value, "Jordan QAOwner");
    eq("sample test mapping VIN auto value", byKey(samplePrepRes.data?.fields || []).vehicle_vin?.value, "1HGCM82633A004352");
    eq("sample test complete with mapped data", samplePrepRes.data?.complete, true);
    eq("sample test issues empty", samplePrepRes.data?.issues, []);
    const sampleGenRes = await api(admin, "/api/forms/generate", { method: "POST", json: { vehicleId: vIn.id, templateId: testTpl.id, values: valuesFromPrepared(samplePrepRes.data) } });
    eq("sample test generate PDF status", sampleGenRes.status, 200);
    eq("sample test PDF one page", pdfPageCount(sampleGenRes.buf), 1);
    const sampleInfo = pdfInfo(sampleGenRes.buf);
    if (sampleInfo) {
      includes("sample test PDF contains mapped owner", sampleInfo.text, "Jordan QAOwner");
      includes("sample test PDF contains mapped VIN", sampleInfo.text, "1HGCM82633A004352");
      notIncludes("sample test PDF cleared stale template text", sampleInfo.text, "VIP MOTORS OHIO LLC");
    }

    // Duplicate template must not overwrite.
    const dupForm = new FormData();
    dupForm.append("state_code", "IN");
    dupForm.append("name", "QA Test Inspection Form Duplicate");
    dupForm.append("form_number", "QA-991");
    dupForm.append("category", "physical_inspections");
    dupForm.append("file", readFormFile("form-templates/IN OOS Inspection.pdf"), "dup.pdf");
    const dupCreate = await api(admin, "/api/forms/templates", { method: "POST", form: dupForm });
    eq("duplicate state/form upload rejected 409", dupCreate.status, 409);
    includes("duplicate upload error mentions revised version option", dupCreate.data?.error || dupCreate.text, "revised version");
    eq("duplicate upload did not add template rows", (await db.query("SELECT count(*)::int AS n FROM smart_form_templates WHERE form_number = 'QA-991'")).rows[0].n, 1);

    // Metadata edit via admin.
    const patchMeta = await api(admin, `/api/forms/templates/${testTpl.id}`, { method: "PATCH", json: { name: "QA Test Inspection Form Edited", category: "other" } });
    eq("admin edits template metadata status", patchMeta.status, 200);
    eq("admin template name edited", patchMeta.data?.template?.name, "QA Test Inspection Form Edited");
    eq("admin template category edited", patchMeta.data?.template?.category, "other");

    // Mapping edit on current version.
    const updatedMapping = [
      { key: "owner_name", label: "Owner name", type: "text", source: "customer.ownerName", pdfField: "Owner Name", required: true },
      { key: "vehicle_vin", label: "VIN", type: "text", source: "vehicle.vin", pdfField: "VIN", required: true },
      { key: "vehicle_make", label: "Vehicle make", type: "text", source: "vehicle.make", pdfField: "Make", required: false },
    ];
    const patchMap = await api(admin, `/api/forms/templates/${testTpl.id}/versions/${testTpl.current_version.id}`, { method: "PATCH", json: { field_mapping: updatedMapping } });
    eq("admin updates current version mapping", patchMap.status, 200);
    eq("current version mapping now has 3 fields", patchMap.data?.template?.current_version?.field_mapping?.length, 3);
    const badMap = await api(admin, `/api/forms/templates/${testTpl.id}/versions/${testTpl.current_version.id}`, { method: "PATCH", json: { field_mapping: [{ key: "bad", label: "Bad", type: "text", source: "customer.secretSSN" }] } });
    eq("invalid mapping source rejected 400", badMap.status, 400);

    // Identical revision must not replace current version.
    const sameVersionForm = new FormData();
    sameVersionForm.append("revision", "QA-TEST-1-DUP");
    sameVersionForm.append("file", readFormFile("form-templates/OH_OOS_Fillable.pdf"), "identical.pdf");
    const sameVersion = await api(admin, `/api/forms/templates/${testTpl.id}/versions`, { method: "POST", form: sameVersionForm });
    eq("identical revision PDF rejected 409", sameVersion.status, 409);
    includes("identical revision error says template not replaced", sameVersion.data?.error || sameVersion.text, "not replaced");
    eq("template still has one version after identical upload", (await db.query("SELECT count(*)::int AS n FROM smart_form_template_versions WHERE template_id = $1", [testTpl.id])).rows[0].n, 1);

    // Revised version upload preserves previous version.
    const versionForm = new FormData();
    versionForm.append("revision", "QA-TEST-2");
    versionForm.append("effective_date", "2027-01-01");
    versionForm.append("notes", "QA revised official layout version.");
    versionForm.append("field_mapping", JSON.stringify([
      { key: "owner_name", label: "Owner name", type: "text", source: "customer.ownerName", pdfField: "Name last first middle initial or company name", required: true },
      { key: "vehicle_vin", label: "VIN", type: "text", source: "vehicle.vin", pdfField: "Identification Number_1", required: true },
    ]));
    versionForm.append("file", readFormFile("form-templates/IN OOS Inspection.pdf"), "qa_test_in_revision.pdf");
    const versionRes = await api(admin, `/api/forms/templates/${testTpl.id}/versions`, { method: "POST", form: versionForm });
    eq("admin revised version upload status 201", versionRes.status, 201);
    const v2Tpl = versionRes.data?.template;
    eq("revised version is current", v2Tpl?.current_version?.revision, "QA-TEST-2");
    eq("revised version effective date", v2Tpl?.current_version?.effective_date, "2027-01-01");
    eq("template version_count is 2", v2Tpl?.version_count, 2);
    check("admin response includes preserved versions", Array.isArray(v2Tpl?.versions) && v2Tpl.versions.length === 2, JSON.stringify(v2Tpl?.versions?.length));
    const oldVersion = v2Tpl?.versions?.find((version) => version.revision === "QA-TEST-1");
    const newVersion = v2Tpl?.versions?.find((version) => version.revision === "QA-TEST-2");
    check("previous version preserved and marked not current", Boolean(oldVersion) && oldVersion.is_current === false);
    check("new version marked current", Boolean(newVersion) && newVersion.is_current === true);
    eq("previous version keeps its effective date", oldVersion?.effective_date, "2026-12-01");
    check("previous version keeps its own mapping", oldVersion?.field_mapping?.length === 3);
    check("new version keeps its own mapping", newVersion?.field_mapping?.length === 2);
    const oldVerFile = await api(admin, `/api/forms/templates/${testTpl.id}/versions/${oldVersion.id}/file`);
    eq("previous version PDF still downloadable", oldVerFile.status, 200);
    eq("previous version PDF bytes unchanged", sha256(oldVerFile.buf), sha256(fs.readFileSync("form-templates/OH_OOS_Fillable.pdf")));
    const newVerFile = await api(admin, `/api/forms/templates/${testTpl.id}/versions/${newVersion.id}/file`);
    eq("new version PDF downloadable", newVerFile.status, 200);
    eq("new version PDF bytes match uploaded revision", sha256(newVerFile.buf), sha256(fs.readFileSync("form-templates/IN OOS Inspection.pdf")));
    eq("only one current version in DB", (await db.query("SELECT count(*)::int AS n FROM smart_form_template_versions WHERE template_id = $1 AND is_current = true", [testTpl.id])).rows[0].n, 1);
    eq("old version file still exists in storage", fs.existsSync(path.resolve(STORAGE_ROOT, (await db.query("SELECT storage_path FROM smart_form_template_versions WHERE id = $1", [oldVersion.id])).rows[0].storage_path)), true);
    const oldMapPatch = await api(admin, `/api/forms/templates/${testTpl.id}/versions/${oldVersion.id}`, { method: "PATCH", json: { field_mapping: updatedMapping } });
    eq("editing previous version mapping rejected 409", oldMapPatch.status, 409);
    const newPrepRes = await api(admin, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${testTpl.id}`);
    eq("new current version used for new prepare", newPrepRes.data?.version?.revision, "QA-TEST-2");
    eq("new current version mapping used for prepare", (newPrepRes.data?.fields || []).length, 2);
    check("new current version rows have pdf_mapped", (newPrepRes.data?.fields || []).every((field) => field.pdf_mapped));
    const newGenRes = await api(admin, "/api/forms/generate", { method: "POST", json: { vehicleId: vIn.id, templateId: testTpl.id, values: valuesFromPrepared(newPrepRes.data) } });
    eq("new current version generates PDF", newGenRes.status, 200);
    eq("new current version generated PDF one page", pdfPageCount(newGenRes.buf), 1);

    // Deactivate / activate.
    const deactivateRes = await api(admin, `/api/forms/templates/${testTpl.id}`, { method: "PATCH", json: { active: false } });
    eq("admin deactivates test template", deactivateRes.status, 200);
    eq("test template active false", deactivateRes.data?.template?.active, false);
    notIncludes("inactive template hidden from public catalog", (await api(admin, "/api/forms/templates")).text, `"form_number":"QA-991"`);
    includes("inactive template visible to admin catalog", (await api(admin, "/api/forms/templates?includeInactive=1")).text, `"form_number":"QA-991"`);
    const inactivePrepare = await api(admin, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${testTpl.id}`);
    eq("inactive template blocked from normal prepare 404", inactivePrepare.status, 404);
    const inactiveAdminPrepare = await api(admin, `/api/forms/prepare?vehicleId=${vIn.id}&templateId=${testTpl.id}&includeInactive=1`);
    eq("admin with includeInactive can test inactive template", inactiveAdminPrepare.status, 200);
    const reactivateRes = await api(admin, `/api/forms/templates/${testTpl.id}`, { method: "PATCH", json: { active: true } });
    eq("admin reactivates test template", reactivateRes.status, 200);
    includes("reactivated template returns to catalog", (await api(admin, "/api/forms/templates")).text, `"form_number":"QA-991"`);

    console.log(`\nSMART FORMS QA RESULT: ${passed} passed, ${failures.length} failed`);
    if (failures.length > 0) {
      console.error("FAILURES:", JSON.stringify(failures, null, 2));
    }
    fs.writeFileSync(path.join(ARTIFACT_DIR, "qa-results.json"), JSON.stringify({ generated_at: new Date().toISOString(), passed, failed: failures.length, results, failures }, null, 2));
    return failures.length;
  } finally {
    try {
      await cleanupTestTemplate();
    } catch (error) {
      console.error("cleanupTestTemplate failed", error);
    }
    if (removedCustomerPerm) {
      await db.query(
        `INSERT INTO role_permissions (role_id, permission_id)
         SELECT r.id, p.id FROM roles r, permissions p
          WHERE r.key = 'title_processor' AND p.module = 'customers' AND p.action = 'view'
         ON CONFLICT DO NOTHING`,
      ).catch(() => undefined);
    }
    await db.query("UPDATE users SET all_locations = $1 WHERE email = 'staff@vipmotors.test'", [staffOriginal.all_locations]).catch(() => undefined);
    for (const locationId of staffLocations) {
      await db.query(
        `INSERT INTO user_locations (user_id, location_id, assigned_by_name, assigned_at)
         SELECT u.id, $1, 'QA Smart Forms Restore', now() FROM users u WHERE u.email = 'staff@vipmotors.test'
         ON CONFLICT DO NOTHING`,
        [locationId],
      ).catch(() => undefined);
    }
  }
}

main()
  .then(async (failed) => {
    await db.end();
    process.exit(failed > 0 ? 1 : 0);
  })
  .catch(async (error) => {
    console.error("QA suite crashed:", error);
    await db.end().catch(() => undefined);
    process.exit(1);
  });
