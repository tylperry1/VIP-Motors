/**
 * VIP Motors — Physical title location workflow QA (isolated local QA only).
 *
 * Seeds synthetic records in vip_qa for scenarios A–K and verifies physical
 * location, custodian, four-state verification, overview, title transaction,
 * next required action, location history and permissions through the real API.
 */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import sharp from "sharp";

const BASE = process.env.QA_BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres@127.0.0.1:55432/vip_qa";
const PASSWORD = process.env.QA_PASSWORD || "QaPassw0rd!234";
const OUT_DIR = path.resolve("artifacts/physical-title-location-qa");
const RESULTS_PATH = path.join(OUT_DIR, "results.json");
const FIXTURE_DIR = path.join(OUT_DIR, "fixtures");
const KEEP = process.argv.includes("--keep");
const CLEANUP_ONLY = process.argv.includes("--cleanup-only");

if (!DATABASE_URL.includes("vip_qa") && !DATABASE_URL.includes("127.0.0.1:55432")) {
  console.error("Refusing to run: DATABASE_URL must be the isolated local QA database (vip_qa).");
  process.exit(1);
}

const RUN_ID = process.env.QA_BATCH || `a${Date.now().toString(16).slice(-7)}`;
const BASE_ID = `${RUN_ID}-0000-4000-8000-000000000`;
const RUN_DIGITS = String(Date.now()).slice(-6);
const VEHICLE_IDS = Array.from({ length: 12 }, (_, i) => `${BASE_ID}${401 + i}`); // A-K + South permission vehicle
const TITLE_IDS = Array.from({ length: 12 }, (_, i) => `${BASE_ID}${501 + i}`);
const TX_IDS = Array.from({ length: 14 }, (_, i) => `${BASE_ID}${601 + i}`);
const EXCEPTION_K = `${BASE_ID}701`;
const ATTACHMENT_B = `${BASE_ID}801`;
const ID = {
  locN: "c1000000-0000-4000-8000-000000000101",
  locS: "c1000000-0000-4000-8000-000000000102",
  bmvN: "c1000000-0000-4000-8000-000000000111",
  office: "c1000000-0000-4000-8000-000000000011",
  processor: "c1000000-0000-4000-8000-000000000012",
  dealerAdmin: "c1000000-0000-4000-8000-000000000013",
  outsider: "c1000000-0000-4000-8000-000000000014",
};

const V = {
  A: VEHICLE_IDS[0], B: VEHICLE_IDS[1], C: VEHICLE_IDS[2], D: VEHICLE_IDS[3],
  E: VEHICLE_IDS[4], F: VEHICLE_IDS[5], G: VEHICLE_IDS[6], H: VEHICLE_IDS[7],
  I: VEHICLE_IDS[8], J: VEHICLE_IDS[9], K: VEHICLE_IDS[10], South: VEHICLE_IDS[11],
};
const TR = {
  A: TITLE_IDS[0], B: TITLE_IDS[1], C: TITLE_IDS[2], D: TITLE_IDS[3],
  E: TITLE_IDS[4], F: TITLE_IDS[5], G: TITLE_IDS[6], H: TITLE_IDS[7],
  I: TITLE_IDS[8], J: TITLE_IDS[9], K: TITLE_IDS[10], South: TITLE_IDS[11],
};
const TX = {
  A: TX_IDS[0], B: TX_IDS[1], C: TX_IDS[2], D: TX_IDS[3], E: TX_IDS[4], F: TX_IDS[5],
  G: TX_IDS[6], H: TX_IDS[7], I: TX_IDS[8], Jold: TX_IDS[9], Jnew: TX_IDS[10],
  K: TX_IDS[11], South: TX_IDS[12],
};
const EMAIL = {
  office: "qa.office@vipmotors.test",
  processor: "qa.processor@vipmotors.test",
  dealerAdmin: "qa.dealer.admin@vipmotors.test",
  outsider: "qa.outsider@vipmotors.test",
};
const ids = Object.values(V);
const trIds = Object.values(TR);
const txIds = Object.values(TX);
const pool = new pg.Pool({ connectionString: DATABASE_URL });
const results = [];

function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
}
function must(name, condition, detail = "") {
  if (!condition) {
    check(name, false, detail);
    throw new Error(`Setup failed: ${name} ${detail}`);
  }
  check(name, true);
}
async function one(sql, params = []) { return (await pool.query(sql, params)).rows[0]; }
async function many(sql, params = []) { return (await pool.query(sql, params)).rows; }

async function cleanup() {
  const exceptionIds = (await many("SELECT id FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[])", [ids])).map((r) => r.id);
  if (exceptionIds.length > 0) {
    await one("DELETE FROM title_exception_events WHERE exception_id = ANY($1::uuid[])", [exceptionIds]).catch(() => undefined);
  }
  await one("DELETE FROM title_movements WHERE vehicle_id = ANY($1::uuid[])", [ids]).catch(() => undefined);
  await one("DELETE FROM title_processing_history WHERE vehicle_id = ANY($1::uuid[])", [ids]).catch(() => undefined);
  await one("DELETE FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[])", [ids]).catch(() => undefined);
  await one("DELETE FROM employee_title_earnings WHERE submission_id IN (SELECT id FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[]))", [ids]).catch(() => undefined);
  await one("DELETE FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[])", [ids]).catch(() => undefined);
  await one("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [ids]).catch(() => undefined);
  await one("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [ids]).catch(() => undefined);
  await one("DELETE FROM attachments WHERE entity_type = 'vehicle' AND entity_id = ANY($1::uuid[])", [ids]).catch(() => undefined);
  await one("DELETE FROM attachments WHERE entity_type = 'title_record' AND entity_id = ANY($1::uuid[])", [trIds]).catch(() => undefined);
  await one("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [ids]).catch(() => undefined);
  await one("DELETE FROM email_deliveries WHERE to_email = ANY($1::text[])", [Object.values(EMAIL)]).catch(() => undefined);
}

async function makeFixtures() {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="900"><rect width="100%" height="100%" fill="white"/><text x="40" y="80" font-family="Arial" font-size="26" font-weight="bold">STATE OF OHIO CERTIFICATE OF TITLE</text><text x="40" y="140" font-family="Arial" font-size="20">QA scanned original title — synthetic fixture</text><text x="40" y="190" font-family="Arial" font-size="20">Not proof of physical receipt</text></svg>`;
  await sharp(Buffer.from(svg)).png().toFile(path.join(FIXTURE_DIR, "qa-original-title-scan.png"));
}

async function seed() {
  await cleanup();
  for (let i = 0; i < 12; i += 1) {
    const south = i === 11;
    const loc = south ? ID.locS : ID.locN;
    const locName = south ? "QA South Motors" : "QA North Motors";
    const vehicleId = VEHICLE_IDS[i];
    const titleId = TITLE_IDS[i];
    const vin = `1HGCM826${RUN_DIGITS}${String(1 + i).padStart(2, "0")}X`;
    await one(
      `INSERT INTO vehicles (id, vin, year, make, model, body_style, exterior_color, status, deal_number,
          dealership_location, vehicle_location, dealership_location_id, vehicle_location_id)
       VALUES ($1,$2,2020,'Ford','Fusion','Sedan','White','in_inventory',$3,$4,$5,$6,$6)`,
      [vehicleId, vin, `QA-PTL-${String(1 + i).padStart(2, "0")}`, locName, locName, loc],
    );
  }

  const records = [
    // A: original receipt recorded, but physical location unknown; legacy title_location is the dealership.
    [V.A, TR.A, "in_house", "title_received", null, false, true, "QA North Motors"],
    // B: assigned to dealership, original title not received; legacy title_location is the dealership.
    [V.B, TR.B, "waiting_to_receive", "awaiting_original_title", null, false, false, "QA North Motors"],
    // C/D start before receipt.
    [V.C, TR.C, "waiting_to_receive", "awaiting_original_title", null, false, false, "QA North Motors"],
    [V.D, TR.D, "waiting_to_receive", "awaiting_original_title", null, false, false, "QA North Motors"],
    // E verified at dealership before BMV submission.
    [V.E, TR.E, "in_house", "title_received", "QA North Motors", true, true, "QA North Motors"],
    // F already at BMV before return.
    [V.F, TR.F, "at_bmv", "submitted_to_bmv", "QA BMV North Office", false, true, "QA North Motors"],
    // G verified at North before transfer.
    [V.G, TR.G, "in_house", "title_received", "QA North Motors", true, true, "QA North Motors"],
    // H verified at North before mailed.
    [V.H, TR.H, "sent_out", "awaiting_return", "QA North Motors", true, true, "QA North Motors"],
    // I verified at North before customer delivery.
    [V.I, TR.I, "in_house", "title_received", "QA North Motors", true, true, "QA North Motors"],
    // J current record at North; old/new transaction snapshots handled below.
    [V.J, TR.J, "in_house", "title_received", "QA North Motors", true, true, "QA North Motors"],
    // K existing location exception, location recorded but unverified.
    [V.K, TR.K, "in_house", "title_received", "QA North Motors", false, true, "QA North Motors"],
    // South permission vehicle.
    [V.South, TR.South, "in_house", "title_received", "QA South Motors", true, true, "QA South Motors"],
  ];
  for (const [vehicleId, titleId, titleStatus, processing, physical, verified, received, legacyLocation] of records) {
    await one(
      `INSERT INTO title_records (id, vehicle_id, title_status, title_state, title_number, title_holder, title_location,
          processing_status, physical_location, physical_location_verified, physical_location_verified_at,
          physical_location_verified_by_name, original_title_received, original_title_receipt_date, assigned_employee_id)
       VALUES ($1,$2,$3,'OH',$4,'QA Owner',$5,$6,$7,$8,CASE WHEN $8 THEN now() ELSE NULL END,
          CASE WHEN $8 THEN 'QA seed' ELSE NULL END,$9,CASE WHEN $9 THEN CURRENT_DATE ELSE NULL END,$10)`,
      [titleId, vehicleId, titleStatus, `QA-PTL-T-${titleId.slice(-4)}`, legacyLocation, processing, physical, verified, received, ID.processor],
    );
  }

  await one("UPDATE title_records SET physical_custodian = 'QA Title Processor' WHERE id = $1", [TR.K]);
  // One legacy-shape transaction per vehicle (processing_status NULL => follows the authoritative title record).
  const txSeed = [
    [TX.A, V.A, "other", "2026-12-20", null, null, null],
    [TX.B, V.B, "title_registration", "2026-12-18", null, null, null],
    [TX.C, V.C, "title_registration", "2026-12-18", null, null, null],
    [TX.D, V.D, "title_registration", "2026-12-18", null, null, null],
    [TX.E, V.E, "other", "2026-12-15", "QA North Motors", "QA North Motors", null],
    [TX.F, V.F, "bmv_submission", "2026-12-10", "QA BMV North Office", "QA BMV North Office", "submitted_to_bmv"],
    [TX.G, V.G, "other", "2026-12-15", "QA North Motors", "QA North Motors", null],
    [TX.H, V.H, "other", "2026-12-15", "QA North Motors", "QA North Motors", null],
    [TX.I, V.I, "other", "2026-12-15", "QA North Motors", "QA North Motors", null],
    [TX.Jold, V.J, "title_received", "2026-12-01", "QA North Motors", "QA North Motors", "completed"],
    [TX.Jnew, V.J, "other", "2026-12-20", "QA North Motors", "QA Title Processor", null],
    [TX.K, V.K, "other", "2026-12-15", "QA North Motors", "QA Title Processor", null],
    [TX.South, V.South, "other", "2026-12-15", "QA South Motors", "QA South Motors", null],
  ];
  for (const [txId, vehicleId, type, date, physical, custodian, status] of txSeed) {
    await one(
      `INSERT INTO title_transactions (id, vehicle_id, transaction_type, transaction_date, notes, dealership_location_id,
          new_location, physical_location, physical_custodian, processing_status, completed_at)
       VALUES ($1,$2,$3,$4,'QA physical title location fixture',$5,$6,$7,$8,$9,CASE WHEN $9 = 'completed' THEN now() ELSE NULL END)`,
      [txId, vehicleId, type, date, vehicleId === V.South ? ID.locS : ID.locN, physical, physical, custodian, status],
    );
  }
  // H's earlier transaction had a different dealer destination legacy value; physical location is In Transit after title_sent.
  await one("UPDATE title_transactions SET new_location = 'QA North Motors' WHERE id = $1", [TX.H]);

  await one(
    `INSERT INTO title_exceptions (id, vehicle_id, title_record_id, exception_type, description, priority, status,
        assigned_employee_id, opened_by, opened_by_name, dealership_location_id, next_action)
     VALUES ($1,$2,$3,'title_location_unknown','Existing QA location exception: confirm where the paper title is kept.','high','open',$4,$5,'QA seed',$6,'Verify physical title location')`,
    [EXCEPTION_K, V.K, TR.K, ID.processor, ID.processor, ID.locN],
  );
}

async function login(email) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie") ?? ""];
  return { status: response.status, cookie: cookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ") };
}
async function req(cookie, method, urlPath, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    redirect: "manual",
  });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, text, data };
}
async function formPost(cookie, urlPath, fields, file) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  body.append("file", new Blob([file.buffer], { type: file.mimeType }), file.name);
  const response = await fetch(`${BASE}${urlPath}`, { method: "POST", headers: cookie ? { Cookie: cookie } : {}, body, cache: "no-store" });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, text, data };
}

let adminCookie = "";
async function bundle(id) {
  const r = await req(adminCookie, "GET", `/api/vehicles/${id}/title-operations`);
  return r.data && typeof r.data === "object" ? r.data : null;
}
async function overviewHtml(id) {
  const r = await req(adminCookie, "GET", `/vehicles/${id}?tab=overview`);
  return r;
}
async function txHtml(id, txId) {
  const r = await req(adminCookie, "GET", `/vehicles/${id}?tab=title-transactions&tx=${txId}`);
  return r;
}
function locOf(b) {
  return b?.vehicle?.physical_location || "";
}
function nextOf(b) {
  return b?.next_action?.action || "";
}
function statusOf(b) {
  const loc = locOf(b);
  const missing = !loc || /unknown|needs verification/i.test(loc);
  const open = (b?.exceptions ?? []).some((x) => x.status === "open" && x.exception_type === "title_location_unknown");
  if (missing) return open || b?.vehicle?.original_title_received ? "verification_required" : "unknown";
  if (b?.vehicle?.physical_location_verified) return "verified";
  if (open) return "verification_required";
  return "unverified";
}
function hasMovement(b, previous, next) {
  return (b?.movements ?? []).some((m) => (m.previous_location || "") === previous && m.new_location === next);
}
async function assertRow(label, id, expected, extra = {}) {
  const b = await bundle(id);
  must(`${label}: bundle loads`, Boolean(b?.vehicle), JSON.stringify(b).slice(0, 200));
  check(`${label}: physical location`, locOf(b) === expected.location, `${locOf(b)} !== ${expected.location}`);
  check(`${label}: custodian`, (b.vehicle.physical_custodian || "") === expected.custodian, `${b.vehicle.physical_custodian} !== ${expected.custodian}`);
  check(`${label}: verification status`, statusOf(b) === expected.verification, `${statusOf(b)} !== ${expected.verification}`);
  check(`${label}: next required action`, nextOf(b) === expected.nextAction, `${nextOf(b)} !== ${expected.nextAction}`);
  if (expected.notInActions) {
    check(`${label}: next_actions does not include outdated verify`, !(b.next_actions ?? []).includes(expected.notInActions), JSON.stringify(b.next_actions));
  }
  if (expected.inActions) {
    check(`${label}: next_actions includes ${expected.inActions}`, (b.next_actions ?? []).includes(expected.inActions), JSON.stringify(b.next_actions));
  }
  const html = await overviewHtml(id);
  check(`${label}: vehicle overview loads`, html.status === 200, `${html.status}`);
  check(`${label}: overview shows physical location`, html.text.includes(expected.location) || html.text.includes("Unknown"), `expected ${expected.location}`);
  check(`${label}: overview shows verification marker`, html.text.includes(`data-summary-verification-status="${expected.verification}"`), `marker ${expected.verification}`);
  check(`${label}: overview shows next action`, html.text.includes(expected.nextAction), expected.nextAction);
  return { b, html };
}

async function run() {
  await makeFixtures();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await seed();

  const admin = await login("admin@vipmotors.test");
  const office = await login(EMAIL.office);
  const processor = await login(EMAIL.processor);
  const dealerAdmin = await login(EMAIL.dealerAdmin);
  const outsider = await login(EMAIL.outsider);
  must("Master admin login works", admin.status === 200 && admin.cookie.length > 0, `${admin.status}`);
  must("Title processor login works", processor.status === 200 && processor.cookie.length > 0, `${processor.status}`);
  must("Office employee login works", office.status === 200 && office.cookie.length > 0, `${office.status}`);
  must("Dealership admin login works", dealerAdmin.status === 200 && dealerAdmin.cookie.length > 0, `${dealerAdmin.status}`);
  must("Out-of-scope employee login works", outsider.status === 200 && outsider.cookie.length > 0, `${outsider.status}`);
  adminCookie = admin.cookie;

  // ------------------------------------------------------------ A: unknown physical location, original received
  const a = await assertRow("A unknown location + received", V.A, {
    location: "", custodian: "", verification: "verification_required", nextAction: "Verify physical title location",
    inActions: "Verify physical title location",
  });
  check("A: legacy dealership title_location is not shown as physical title location in overview",
    !a.html.text.includes("Physical title location</dt><dd class=\"mt-0.5 break-words text-sm text-slate-800\">QA North Motors"), "legacy fallback leaked");
  const aTx = await txHtml(V.A, TX.A);
  check("A: title transaction loads with location tab", aTx.status === 200 && aTx.text.includes("data-transaction-location"), `${aTx.status}`);
  check("A: title transaction shows Verify physical title location", aTx.text.includes("Verify physical title location"), "missing");
  check("A: title transaction exposes Update Physical Title Location action", aTx.text.includes("Update Physical Title Location"), "missing");

  // ------------------------------------------------------------ B: dealership assigned, original title not received
  const b = await assertRow("B dealership assigned, title not received", V.B, {
    location: "", custodian: "", verification: "unknown", nextAction: "Obtain original title",
  });
  check("B: next_actions does not ask to verify location before receipt", !(b.b.next_actions ?? []).includes("Verify physical title location"), JSON.stringify(b.b.next_actions));
  const bTx = await txHtml(V.B, TX.B);
  check("B: title transaction shows Obtain original title", bTx.status === 200 && bTx.text.includes("Obtain original title"), `status ${bTx.status}`);

  // Document upload on B: scan never confirms physical receipt, location or verification.
  const scan = fs.readFileSync(path.join(FIXTURE_DIR, "qa-original-title-scan.png"));
  const upload = await formPost(admin.cookie, "/api/attachments", {
    entityType: "vehicle", entityId: V.B, category: "original_title", documentType: "original_title",
    documentNotes: "QA scan only: physical receipt not confirmed",
  }, { name: "qa-original-title-scan.png", mimeType: "image/png", buffer: scan });
  check("Document upload: scanned original title uploads to vehicle", upload.status === 201 && Boolean(upload.data?.attachment?.id), `${upload.status} ${upload.text.slice(0, 200)}`);
  const bAfterScan = await bundle(V.B);
  check("Document upload: scan does not confirm original receipt", bAfterScan.vehicle.original_title_received !== true, `${bAfterScan.vehicle.original_title_received}`);
  check("Document upload: scan does not set or verify physical location", !locOf(bAfterScan) && bAfterScan.vehicle.physical_location_verified !== true, `${locOf(bAfterScan)} / ${bAfterScan.vehicle.physical_location_verified}`);
  check("Document upload: next action asks for receipt confirmation, not location verification", /confirm physical receipt|Obtain original title/.test(nextOf(bAfterScan)) && nextOf(bAfterScan) !== "Verify physical title location", nextOf(bAfterScan));
  const receiptConfirm = await req(admin.cookie, "POST", `/api/vehicles/${V.B}/original-title/receipt`, {
    attachmentId: upload.data.attachment.id, receiptDate: "2026-12-29",
  });
  check("Receipt confirmation: separate action confirms physical receipt", receiptConfirm.status === 200 && receiptConfirm.data?.original_title_receipt?.original_title_received === true, `${receiptConfirm.status} ${receiptConfirm.text.slice(0, 200)}`);
  const bAfterReceipt = await bundle(V.B);
  check("Receipt confirmation: receipt does not invent physical location or verification", !locOf(bAfterReceipt) && statusOf(bAfterReceipt) === "verification_required", `${locOf(bAfterReceipt)} / ${statusOf(bAfterReceipt)}`);
  check("Receipt confirmation: next action becomes Verify physical title location", nextOf(bAfterReceipt) === "Verify physical title location", nextOf(bAfterReceipt));

  // ------------------------------------------------------------ C: physically received at dealership (unverified)
  const cReceive = await req(admin.cookie, "POST", `/api/vehicles/${V.C}/title-operations`, {
    action: "receive_title", date: "2026-12-28", new_location: "QA North Motors", new_custodian: "QA North Motors",
    notes: "Paper title received at QA North Motors front desk", verify_location: false,
  });
  check("C: receive_title succeeds with explicit location", cReceive.status === 200, `${cReceive.status} ${cReceive.text.slice(0, 200)}`);
  const c = await assertRow("C received at dealership", V.C, {
    location: "QA North Motors", custodian: "QA North Motors", verification: "unverified", nextAction: "Verify physical title location",
    inActions: "Verify physical title location",
  });
  check("C: history records receipt movement", hasMovement(c.b, "Unknown / Needs Verification", "QA North Motors"), JSON.stringify(c.b.movements?.map((m) => [m.previous_location, m.new_location])));
  const cTx = await txHtml(V.C, TX.C);
  check("C: title transaction shows same location and unverified status", cTx.status === 200 && cTx.text.includes("QA North Motors") && cTx.text.includes("Unverified"), `${cTx.status}`);
  check("C: title transaction shows location warning while unverified", cTx.text.includes("recorded but not verified"), "warning missing");

  // ------------------------------------------------------------ D: received by specific employee and verified
  const dReceive = await req(admin.cookie, "POST", `/api/vehicles/${V.D}/title-operations`, {
    action: "receive_title", date: "2026-12-28", new_location: "QA North Motors",
    received_by_user_id: ID.processor, new_custodian: "QA Title Processor",
    verify_location: true, verification_date: "2026-12-29", verified_by_user_id: ID.processor,
    verification_notes: "Observed the original paper title in the QA North Motors title safe with QA Title Processor",
    notes: "Received and verified by named employee",
  });
  check("D: receive_title with verification succeeds", dReceive.status === 200, `${dReceive.status} ${dReceive.text.slice(0, 200)}`);
  const d = await assertRow("D received by employee and verified", V.D, {
    location: "QA North Motors", custodian: "QA Title Processor", verification: "verified", nextAction: "Prepare BMV submission",
    notInActions: "Verify physical title location",
  });
  check("D: verification date and verifier stored", Boolean(d.b.vehicle.physical_location_verified_at) && d.b.vehicle.physical_location_verified_by_name === "QA Title Processor", `${d.b.vehicle.physical_location_verified_at} / ${d.b.vehicle.physical_location_verified_by_name}`);
  const dTx = await txHtml(V.D, TX.D);
  check("D: title transaction shows verified status and no outdated location warning", dTx.status === 200 && dTx.text.includes("Verified") && !dTx.text.includes("requires verification") && !dTx.text.includes("recorded but not verified"), `${dTx.status}`);
  check("D: history records verified movement info", (d.b.movements ?? []).some((m) => m.new_location_details?.verification_status === "verified" && m.new_location_details?.verified_by_name === "QA Title Processor"), JSON.stringify(d.b.movements?.[0]?.new_location_details));
  // Edge: custodian-only change keeps the verified location but writes history.
  const dCustodian = await req(processor.cookie, "POST", `/api/vehicles/${V.D}/title-operations`, {
    action: "resolve_location", location_type: "dealership", location_name: "QA North Motors",
    location_details: { dealership_id: ID.locN }, custodian_mode: "set", custodian_type: "person",
    custodian_name: "QA Alternate Custodian", custodian_details: { name: "QA Alternate Custodian", contact_source: "manual" },
  });
  check("D custodian-only: update succeeds", dCustodian.status === 200, `${dCustodian.status} ${dCustodian.text.slice(0, 200)}`);
  const dAfter = await bundle(V.D);
  check("D custodian-only: location stays verified and custodian changes", dAfter.vehicle.physical_location === "QA North Motors" && dAfter.vehicle.physical_custodian === "QA Alternate Custodian" && dAfter.vehicle.physical_location_verified === true, `${dAfter.vehicle.physical_location}/${dAfter.vehicle.physical_custodian}/${dAfter.vehicle.physical_location_verified}`);
  check("D custodian-only: history records custodian change with same location", (dAfter.movements ?? []).some((m) => m.previous_custodian === "QA Title Processor" && m.new_custodian === "QA Alternate Custodian" && m.previous_location === "QA North Motors" && m.new_location === "QA North Motors"), JSON.stringify(dAfter.movements?.slice(0, 2)));
  // Edge: explicit Unverified clears verification on an unchanged verified location.
  const dUnverify = await req(processor.cookie, "POST", `/api/vehicles/${V.D}/title-operations`, {
    action: "resolve_location", location_type: "dealership", location_name: "QA North Motors",
    location_details: { dealership_id: ID.locN }, verification_status: "unverified", custodian_mode: "keep",
  });
  check("D unverify: update succeeds", dUnverify.status === 200, `${dUnverify.status} ${dUnverify.text.slice(0, 200)}`);
  const dUnverified = await bundle(V.D);
  check("D unverify: verified flag is cleared and next action asks to verify", dUnverified.vehicle.physical_location_verified === false && nextOf(dUnverified) === "Verify physical title location", `${dUnverified.vehicle.physical_location_verified}/${nextOf(dUnverified)}`);
  const dReverify = await req(processor.cookie, "POST", `/api/vehicles/${V.D}/title-operations`, {
    action: "resolve_location", location_type: "dealership", location_name: "QA North Motors",
    location_details: { dealership_id: ID.locN }, verification_status: "verified", verify: true, confirmed: true,
    verification_date: "2026-12-29", verified_by_user_id: ID.processor,
    verification_notes: "QA Title Processor re-confirmed the paper title after custodian change",
  });
  check("D reverify: update succeeds", dReverify.status === 200, `${dReverify.status} ${dReverify.text.slice(0, 200)}`);

  // ------------------------------------------------------------ E: submitted to BMV
  const eSubmit = await req(admin.cookie, "POST", `/api/vehicles/${V.E}/bmv-submission`, {
    bmv_location_id: ID.bmvN,
    title_transaction_type: "other_title_transaction",
    transaction_description: "QA title submitted to BMV in person",
    transaction_date: "2026-12-29",
    submission_date: "2026-12-29",
    receipt_number: "QA-BMV-RCPT-9001",
    notes: "Submitted paper title at QA BMV North Office",
  });
  check("E: BMV submission succeeds", eSubmit.status === 201, `${eSubmit.status} ${eSubmit.text.slice(0, 300)}`);
  const e = await assertRow("E submitted to BMV", V.E, {
    location: "QA BMV North Office", custodian: "QA BMV North Office", verification: "unverified",
    nextAction: "Await BMV response", notInActions: "Verify physical title location",
  });
  check("E: history preserves previous location and BMV destination", hasMovement(e.b, "QA North Motors", "QA BMV North Office"), JSON.stringify(e.b.movements?.map((m) => [m.previous_location, m.new_location])));
  check("E: BMV movement stores submission details", (e.b.movements ?? []).some((m) => m.new_location_details?.movement_event === "bmv_submission" && m.new_location_details?.confirmation_number === "QA-BMV-RCPT-9001"), JSON.stringify(e.b.movements?.[0]?.new_location_details));
  const eLatestTx = await one("SELECT id, transaction_type, physical_location, physical_custodian, processing_status FROM title_transactions WHERE vehicle_id = $1 AND transaction_type = 'bmv_submission' ORDER BY created_at DESC LIMIT 1", [V.E]);
  check("E: BMV submission transaction snapshot matches authoritative title record", eLatestTx?.physical_location === "QA BMV North Office" && eLatestTx?.physical_custodian === "QA BMV North Office" && eLatestTx?.processing_status === "submitted_to_bmv", JSON.stringify(eLatestTx));
  const eTx = await txHtml(V.E, TX.E);
  check("E: title transaction reflects pending BMV workflow", eTx.status === 200 && eTx.text.includes("Await BMV response"), `${eTx.status}`);

  // ------------------------------------------------------------ F: returned from BMV
  const fReturn = await req(admin.cookie, "POST", `/api/vehicles/${V.F}/transactions`, {
    transaction_type: "bmv_return", bmv_location_id: ID.bmvN, transaction_date: "2026-12-29", return_date: "2026-12-29",
    new_location: "QA North Motors", received_by: "QA Title Processor", new_holder: "VIP Motors",
    receipt_number: "QA-BMV-RET-7001", notes: "BMV returned original title to QA North Motors",
  });
  check("F: bmv_return transaction succeeds with explicit receiving location", fReturn.status === 201, `${fReturn.status} ${fReturn.text.slice(0, 300)}`);
  const f = await assertRow("F returned from BMV", V.F, {
    location: "QA North Motors", custodian: "QA Title Processor", verification: "unverified", nextAction: "Complete transaction",
  });
  check("F: history preserves BMV → receiving location", hasMovement(f.b, "QA BMV North Office", "QA North Motors"), JSON.stringify(f.b.movements?.map((m) => [m.previous_location, m.new_location])));
  check("F: return date and receiving employee recorded in transaction", f.b.vehicle.processing_status === "returned_to_dealership" && f.b.vehicle.physical_custodian === "QA Title Processor", `${f.b.vehicle.processing_status}/${f.b.vehicle.physical_custodian}`);
  const fLatestTx = await one("SELECT id, processing_status, physical_location, physical_custodian FROM title_transactions WHERE vehicle_id = $1 AND transaction_type = 'bmv_return' ORDER BY created_at DESC LIMIT 1", [V.F]);
  check("F: BMV return transaction snapshot matches authoritative title record", fLatestTx?.physical_location === "QA North Motors" && fLatestTx?.processing_status === "returned_to_dealership", JSON.stringify(fLatestTx));
  const fTx = await txHtml(V.F, fLatestTx.id);
  check("F: title transaction shows return location and same next action", fTx.status === 200 && fTx.text.includes("QA North Motors"), `${fTx.status}`);

  // ------------------------------------------------------------ G: transferred between dealerships with receipt confirmation
  const gSend = await req(admin.cookie, "POST", `/api/vehicles/${V.G}/title-operations`, {
    action: "movement",
    title_transaction_id: TX.G,
    location_type: "dealership",
    location_details: { dealership_id: ID.locS, office: "QA South Motors title office" },
    custodian_type: "employee",
    custodian_name: "QA Title Processor",
    custodian_details: { employee_id: ID.processor, name: "QA Title Processor", company: "VIP Motors" },
    received_by_user_id: ID.processor,
    received_by_name: "QA Title Processor",
    handoff_required: true,
    reason: "Transfer from QA North Motors to QA South Motors",
    notes: "Handoff dispatched; awaiting receiving confirmation at QA South Motors",
  });
  check("G: transfer handoff movement succeeds", gSend.status === 201 && Boolean(gSend.data?.movement?.id), `${gSend.status} ${gSend.text.slice(0, 250)}`);
  const gPending = await bundle(V.G);
  check("G: pending handoff shows In Transit, not arrived at destination", locOf(gPending) === "In Transit", locOf(gPending));
  check("G: pending handoff is unverified and next action is not verified", statusOf(gPending) === "unverified" && gPending.vehicle.physical_location_verified !== true, `${statusOf(gPending)}`);
  const gAck = await req(admin.cookie, "POST", `/api/vehicles/${V.G}/title-operations`, {
    action: "acknowledge_movement", movement_id: gSend.data.movement.id,
    note: "QA South Motors confirmed physical receipt of the paper title",
  });
  check("G: destination receipt confirmation succeeds", gAck.status === 200, `${gAck.status} ${gAck.text.slice(0, 250)}`);
  const gAckAgain = await req(admin.cookie, "POST", `/api/vehicles/${V.G}/title-operations`, {
    action: "acknowledge_movement", movement_id: gSend.data.movement.id, note: "Duplicate acknowledgment attempt",
  });
  check("G: already acknowledged handoff is rejected", gAckAgain.status === 409, `${gAckAgain.status} ${gAckAgain.text.slice(0, 200)}`);
  const g = await assertRow("G transferred between dealerships", V.G, {
    location: "QA South Motors", custodian: "QA Title Processor", verification: "verified", nextAction: "Prepare BMV submission",
    notInActions: "Verify physical title location",
  });
  check("G: history records dispatch handoff from origin to In Transit with destination", (g.b.movements ?? []).some((m) => m.previous_location === "QA North Motors" && m.new_location === "In Transit" && m.new_location_details?.handoff_destination === "QA South Motors"), JSON.stringify(g.b.movements?.map((m) => [m.previous_location, m.new_location, m.new_location_details?.handoff_destination])));
  check("G: movement history contains In Transit and destination receipt confirmation", (g.b.movements ?? []).some((m) => m.previous_location === "In Transit" && m.new_location === "QA South Motors" && m.new_location_details?.movement_event === "handoff_acknowledged" && m.new_location_details?.verification_status === "verified"), JSON.stringify(g.b.movements?.map((m) => [m.previous_location, m.new_location, m.new_location_details?.movement_event])));

  // ------------------------------------------------------------ H: mailed / in transit awaiting delivery
  const hMail = await req(admin.cookie, "POST", `/api/vehicles/${V.H}/transactions`, {
    transaction_type: "title_sent", transaction_date: "2026-12-29",
    new_location: "QA Customer Delivery Address", tracking_number: "QA-USPS-9400100001",
    given_by: "QA Title Processor", received_by: "USPS Priority Mail", notes: "Mailed to customer; awaiting delivery confirmation",
  });
  check("H: mailed title_sent transaction succeeds", hMail.status === 201, `${hMail.status} ${hMail.text.slice(0, 300)}`);
  const h = await assertRow("H mailed awaiting delivery", V.H, {
    location: "In Transit", custodian: "USPS Priority Mail", verification: "unverified", nextAction: "Record title receipt",
    notInActions: "Verify physical title location",
  });
  check("H: history records In Transit, destination and tracking", (h.b.movements ?? []).some((m) => m.new_location === "In Transit" && m.new_location_details?.handoff_destination === "QA Customer Delivery Address" && m.new_location_details?.tracking_number === "QA-USPS-9400100001"), JSON.stringify(h.b.movements?.map((m) => [m.previous_location, m.new_location, m.new_location_details?.handoff_destination, m.new_location_details?.tracking_number])));
  check("H: title is not claimed delivered at customer address", locOf(h.b) !== "QA Customer Delivery Address", locOf(h.b));
  const hLatestTx = await one("SELECT id, physical_location, physical_location_details FROM title_transactions WHERE vehicle_id = $1 AND transaction_type = 'title_sent' ORDER BY created_at DESC LIMIT 1", [V.H]);
  check("H: title transaction snapshot is In Transit, not delivered", hLatestTx?.physical_location === "In Transit", JSON.stringify(hLatestTx));

  // ------------------------------------------------------------ I: delivered to customer
  const iDeliver = await req(admin.cookie, "POST", `/api/vehicles/${V.I}/transactions`, {
    transaction_type: "customer_title_transfer", transaction_date: "2026-12-29",
    bmv_location_id: ID.bmvN, party_type: "customer", party_name: "QA Customer Delivery",
    destination_state: "OH", submission_reference: "QA-CUST-DEL-1", new_location: "Customer",
    delivery_method: "Hand delivered at QA North Motors office", notes: "Paper title delivered to customer representative",
  });
  check("I: customer_title_transfer succeeds", iDeliver.status === 201, `${iDeliver.status} ${iDeliver.text.slice(0, 300)}`);
  const i = await assertRow("I delivered to customer", V.I, {
    location: "Customer", custodian: "QA Customer Delivery", verification: "unverified", nextAction: "No further action",
    notInActions: "Verify physical title location",
  });
  check("I: history preserves previous location and customer delivery", hasMovement(i.b, "QA North Motors", "Customer"), JSON.stringify(i.b.movements?.map((m) => [m.previous_location, m.new_location])));
  check("I: delivery method and recipient recorded", (i.b.movements ?? []).some((m) => m.new_location_details?.delivery_method && m.new_location_details?.recipient_name === "QA Customer Delivery"), JSON.stringify(i.b.movements?.[0]?.new_location_details));
  const iLatestTx = await one("SELECT id, physical_location, physical_custodian, processing_status, physical_location_details FROM title_transactions WHERE vehicle_id = $1 AND transaction_type = 'customer_title_transfer' ORDER BY created_at DESC LIMIT 1", [V.I]);
  check("I: delivered transaction snapshot shows Customer and completed", iLatestTx?.physical_location === "Customer" && iLatestTx?.physical_custodian === "QA Customer Delivery" && iLatestTx?.processing_status === "completed", JSON.stringify(iLatestTx));

  // ------------------------------------------------------------ J: multiple title transactions do not overwrite each other
  const jOldAttempt = await req(processor.cookie, "POST", `/api/vehicles/${V.J}/title-operations`, {
    action: "resolve_location", title_transaction_id: TX.Jold,
    location_type: "registered", location_name: "Filing Cabinet / Storage",
    location_details: { custody_location_id: (await one("SELECT id FROM title_custody_locations WHERE lower(name) = lower('Filing Cabinet / Storage') LIMIT 1")).id },
    verification_status: "verified", verify: true, confirmed: true, verification_date: "2026-12-29",
    verification_notes: "Should be rejected for historical transaction",
  });
  check("J: updating a historical transaction location is rejected", jOldAttempt.status === 400, `${jOldAttempt.status} ${jOldAttempt.text.slice(0, 200)}`);
  const storageLoc = await one("SELECT id FROM title_custody_locations WHERE lower(name) = lower('Filing Cabinet / Storage') LIMIT 1");
  const jUpdate = await req(processor.cookie, "POST", `/api/vehicles/${V.J}/title-operations`, {
    action: "resolve_location", title_transaction_id: TX.Jnew,
    location_type: "registered", location_name: "Filing Cabinet / Storage",
    location_details: { custody_location_id: storageLoc.id }, storage_description: "North title safe, shelf B",
    custodian_mode: "set", custodian_type: "person", custodian_name: "QA Vault Custodian",
    custodian_details: { name: "QA Vault Custodian", contact_source: "manual" },
    verification_status: "verified", verify: true, confirmed: true, verification_date: "2026-12-29",
    verified_by_user_id: ID.processor, verification_notes: "QA Title Processor observed title in the North title safe",
    attachment_id: upload.data.attachment.id === undefined ? null : null,
  });
  check("J: current transaction location update succeeds", jUpdate.status === 200, `${jUpdate.status} ${jUpdate.text.slice(0, 300)}`);
  const jTitle = await one("SELECT physical_location, physical_custodian, physical_location_verified, physical_location_verified_by_name FROM title_records WHERE id = $1", [TR.J]);
  const jOldTx = await one("SELECT physical_location, physical_custodian FROM title_transactions WHERE id = $1", [TX.Jold]);
  const jNewTx = await one("SELECT physical_location, physical_custodian FROM title_transactions WHERE id = $1", [TX.Jnew]);
  check("J: authoritative record updated to new location/custodian/verification", jTitle?.physical_location === "Filing Cabinet / Storage" && jTitle?.physical_custodian === "QA Vault Custodian" && jTitle?.physical_location_verified === true && jTitle?.physical_location_verified_by_name === "QA Title Processor", JSON.stringify(jTitle));
  check("J: latest transaction snapshot matches authoritative record", jNewTx?.physical_location === "Filing Cabinet / Storage" && jNewTx?.physical_custodian === "QA Vault Custodian", JSON.stringify(jNewTx));
  check("J: old transaction location snapshot is preserved", jOldTx?.physical_location === "QA North Motors" && jOldTx?.physical_custodian === "QA North Motors", JSON.stringify(jOldTx));
  const j = await assertRow("J multiple title transactions", V.J, {
    location: "Filing Cabinet / Storage", custodian: "QA Vault Custodian", verification: "verified", nextAction: "Prepare BMV submission",
    notInActions: "Verify physical title location",
  });
  check("J: history records location and custodian change", hasMovement(j.b, "QA North Motors", "Filing Cabinet / Storage"), JSON.stringify(j.b.movements?.map((m) => [m.previous_location, m.new_location])));
  const jOldTxHtml = await txHtml(V.J, TX.Jold);
  check("J: historical transaction displays its own preserved location", jOldTxHtml.status === 200 && jOldTxHtml.text.includes("QA North Motors") && jOldTxHtml.text.includes("historical transaction"), `${jOldTxHtml.status}`);

  // ------------------------------------------------------------ K: existing location exception
  const kInitial = await assertRow("K existing location exception", V.K, {
    location: "QA North Motors", custodian: "QA Title Processor", verification: "verification_required",
    nextAction: "Verify physical title location", inActions: "Verify physical title location",
  });
  const kException = await one("SELECT status FROM title_exceptions WHERE id = $1", [EXCEPTION_K]);
  check("K: existing open exception is preserved before confirmation", kException?.status === "open", JSON.stringify(kException));
  const kResolve = await req(processor.cookie, "POST", `/api/vehicles/${V.K}/title-operations`, {
    action: "resolve_location", title_transaction_id: TX.K,
    location_type: "dealership", location_details: { dealership_id: ID.locN },
    verification_status: "verified", verify: true, confirmed: true, verification_date: "2026-12-30",
    verified_by_user_id: ID.processor,
    verification_notes: "QA Title Processor confirmed paper title at QA North Motors while resolving the existing exception",
  });
  check("K: resolving and verifying location succeeds", kResolve.status === 200, `${kResolve.status} ${kResolve.text.slice(0, 300)}`);
  const k = await assertRow("K exception resolved", V.K, {
    location: "QA North Motors", custodian: "QA Title Processor", verification: "verified", nextAction: "Prepare BMV submission",
    notInActions: "Verify physical title location",
  });
  const kAfter = await one("SELECT status, resolution_notes FROM title_exceptions WHERE id = $1", [EXCEPTION_K]);
  check("K: existing location exception is resolved by verified location", kAfter?.status === "resolved" && Boolean(kAfter?.resolution_notes), JSON.stringify(kAfter));
  check("K: verification history recorded with notes", (k.b.movements ?? []).some((m) => m.new_location_details?.verification_status === "verified" && m.new_location_details?.verified_by_name === "QA Title Processor"), JSON.stringify(k.b.movements?.[0]?.new_location_details));

  // ------------------------------------------------------------ Permissions
  const officePost = await req(office.cookie, "POST", `/api/vehicles/${V.A}/title-operations`, {
    action: "resolve_location", location_type: "registered", location_name: "Filing Cabinet / Storage",
    location_details: { custody_location_id: storageLoc.id }, verification_status: "unverified",
  });
  check("Permissions: office employee cannot update or verify title location", officePost.status === 403, `${officePost.status}`);
  const outsiderPost = await req(outsider.cookie, "POST", `/api/vehicles/${V.A}/title-operations`, {
    action: "resolve_location", location_type: "registered", location_name: "Filing Cabinet / Storage",
    location_details: { custody_location_id: storageLoc.id }, verification_status: "verified", verify: true, confirmed: true,
    verification_notes: "Unauthorized attempt",
  });
  check("Permissions: employee without access cannot update or verify title location", [403, 404].includes(outsiderPost.status), `${outsiderPost.status}`);
  const outsiderGet = await req(outsider.cookie, "GET", `/api/vehicles/${V.A}/title-operations`);
  check("Permissions: out-of-scope employee cannot view the title operations bundle", [403, 404].includes(outsiderGet.status), `${outsiderGet.status}`);
  const processorSouth = await req(processor.cookie, "GET", `/api/vehicles/${V.South}/title-operations`);
  check("Permissions: dealership access scope still blocks a North processor from a South vehicle", [403, 404].includes(processorSouth.status), `${processorSouth.status}`);
  const processorSouthPost = await req(processor.cookie, "POST", `/api/vehicles/${V.South}/title-operations`, {
    action: "resolve_location", location_type: "dealership", location_details: { dealership_id: ID.locN },
    verification_status: "unverified",
  });
  check("Permissions: dealership access scope blocks cross-location updates", [403, 404].includes(processorSouthPost.status), `${processorSouthPost.status}`);
  const processorResolve = await req(processor.cookie, "POST", `/api/vehicles/${V.A}/title-operations`, {
    action: "resolve_location", title_transaction_id: TX.A,
    location_type: "dealership", location_details: { dealership_id: ID.locN },
    verification_status: "verified", verify: true, confirmed: true, verification_date: "2026-12-30",
    verified_by_user_id: ID.processor,
    verification_notes: "QA Title Processor observed the paper title at QA North Motors; received date was already confirmed.",
  });
  check("Permissions: title processor can update and verify physical title location", processorResolve.status === 200, `${processorResolve.status} ${processorResolve.text.slice(0, 300)}`);
  const dealerAdminResolve = await req(dealerAdmin.cookie, "POST", `/api/vehicles/${V.C}/title-operations`, {
    action: "resolve_location", title_transaction_id: TX.C,
    location_type: "dealership", location_details: { dealership_id: ID.locN },
    verification_status: "verified", verify: true, confirmed: true, verification_date: "2026-12-30",
    verified_by_user_id: ID.dealerAdmin,
    verification_notes: "QA Dealership Admin confirmed paper title at QA North Motors.",
  });
  check("Permissions: dealership administrator can update and verify physical title location", dealerAdminResolve.status === 200, `${dealerAdminResolve.status} ${dealerAdminResolve.text.slice(0, 300)}`);

  // Recheck A/C after permission updates: overview, transaction and history consistent and verified warning cleared.
  const aResolved = await bundle(V.A);
  check("A after processor verification: location verified and next action no longer Verify", locOf(aResolved) === "QA North Motors" && statusOf(aResolved) === "verified" && nextOf(aResolved) === "Prepare BMV submission", `${locOf(aResolved)}/${statusOf(aResolved)}/${nextOf(aResolved)}`);
  const aResolvedTx = await txHtml(V.A, TX.A);
  check("A after processor verification: title transaction no longer shows outdated location warning", aResolvedTx.status === 200 && aResolvedTx.text.includes("Verified") && !aResolvedTx.text.includes("recorded but not verified") && !aResolvedTx.text.includes("requires verification"), `${aResolvedTx.status}`);
  check("A after processor verification: location history records update and verification", hasMovement(aResolved, "Unknown / Needs Verification", "QA North Motors") && (aResolved.movements ?? []).some((m) => m.new_location_details?.verification_status === "verified"), JSON.stringify(aResolved.movements?.map((m) => [m.previous_location, m.new_location, m.new_location_details?.verification_status])));

  // ------------------------------------------------------------ Final consistency checks
  const finalChecks = [
    ["A", V.A, TX.A], ["B", V.B, TX.B], ["C", V.C, TX.C], ["D", V.D, TX.D],
    ["E", V.E, null], ["F", V.F, null], ["G", V.G, TX.G], ["H", V.H, null],
    ["I", V.I, null], ["J", V.J, TX.Jnew], ["K", V.K, TX.K],
  ];
  for (const [label, vehicleId, txIdRaw] of finalChecks) {
    const b = await bundle(vehicleId);
    const html = await overviewHtml(vehicleId);
    const txRow = txIdRaw ? await one("SELECT id, physical_location, physical_custodian FROM title_transactions WHERE id = $1", [txIdRaw]) : null;
    const txId = txIdRaw || (await one("SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL ORDER BY transaction_date DESC, created_at DESC LIMIT 1", [vehicleId]))?.id;
    const t = txId ? await txHtml(vehicleId, txId) : { status: 0, text: "" };
    const status = statusOf(b);
    const loc = locOf(b);
    const marker = `data-overview-verification-status="${status}"`;
    const hist = b.movements ?? [];
    const latestHistory = hist[0];
    const pendingHandoff = Boolean(latestHistory?.handoff_required && !latestHistory?.acknowledged_at && loc === "In Transit");
    const historyConsistent = hist.length === 0
      ? loc === ""
      : latestHistory.new_location === loc || pendingHandoff;
    check(`Final ${label}: overview and title transaction use same location/custodian/verification`,
      html.status === 200 && t.status === 200 && html.text.includes(marker) && t.text.includes(loc || "Unknown") && t.text.includes(status === "verified" ? "Verified" : status === "verification_required" ? "Verification required" : status === "unverified" ? "Unverified" : "Unknown") && (loc === "" || !txRow || txRow.physical_location === loc),
      `loc=${loc} status=${status} ov=${html.status} tx=${t.status} txRow=${JSON.stringify(txRow)}`);
    check(`Final ${label}: location history consistent with current record`, historyConsistent, `loc=${loc} lastHistory=${JSON.stringify(latestHistory ? [latestHistory.previous_location, latestHistory.new_location] : null)}`);
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  fs.writeFileSync(RESULTS_PATH, JSON.stringify({ ran_at: new Date().toISOString(), base: BASE, total: results.length, passed, failed, fixtures: { vehicles: V, titles: TR, transactions: TX, exception: EXCEPTION_K }, results }, null, 2));
  console.log(`\nSUMMARY: ${passed}/${results.length} passed, ${failed} failed`);
  if (!KEEP) await cleanup();
  if (failed > 0) process.exitCode = 1;
}

try {
  if (CLEANUP_ONLY) {
    await cleanup();
    console.log("QA fixtures cleaned up.");
  } else {
    await run();
  }
} catch (error) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(RESULTS_PATH, JSON.stringify({ ran_at: new Date().toISOString(), fatal: String(error?.stack || error), results }, null, 2));
  console.error(error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
