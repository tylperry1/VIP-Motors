/**
 * VIP Motors — Title Scan PDF support QA (isolated local QA only).
 *
 * Tests actual PDF uploads through /api/title-scan/ocr:
 *   digital text PDF, scanned PDF, multi-page scanned PDF (continuation, blank,
 *   duplicate), multi-page selectable text PDF, multiple titles in one PDF,
 *   rotated scanned page, low-quality scan, password-protected PDF, corrupted
 *   PDF, fake PDF, unsupported file, HEIC rejection, large page count, oversized
 *   file, existing image upload regression, matching, confirmation gate, saving
 *   the original PDF to the vehicle document library, metadata separation,
 *   transaction association, duplicate-prevention and unchanged vehicle/title
 *   records.
 *
 * Requires the built app on QA_BASE_URL and the migrated local QA DATABASE_URL.
 * All fixtures are synthetic. Run with --keep to leave seed records for browser
 * checks, then --cleanup-only to remove them.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import pg from "pg";

const BASE = process.env.QA_BASE_URL || process.env.BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres@127.0.0.1:55432/vip_qa";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const STORAGE_DIR = process.env.LOCAL_FILE_STORAGE_DIR || "/tmp/vip-files-qa";
const FIXTURE_DIR = path.resolve("artifacts/title-scan-qa/fixtures");
const RESULTS_PATH = path.resolve("artifacts/title-scan-qa/results.json");
const KEEP = process.argv.includes("--keep");
const CLEANUP_ONLY = process.argv.includes("--cleanup-only");

if (!DATABASE_URL.includes("vip_qa") && !DATABASE_URL.includes("127.0.0.1:55432")) {
  console.error("Refusing to run: DATABASE_URL must be the isolated local QA database (vip_qa).");
  process.exit(1);
}

const ID = {
  vehicleA: "b1000000-0000-4000-8000-000000000001",
  vehicleB: "b1000000-0000-4000-8000-000000000002",
  vehicleC: "b1000000-0000-4000-8000-000000000003",
  titleA: "b1000000-0000-4000-8000-000000000101",
  titleB: "b1000000-0000-4000-8000-000000000102",
  titleC: "b1000000-0000-4000-8000-000000000103",
  txA: "b1000000-0000-4000-8000-000000000201",
  txB: "b1000000-0000-4000-8000-000000000202",
};
const VIN = {
  A: "1HGCM82633A004352",
  B: "1FTFW1ET5DFC10312",
  C: "2HGFG3B54CH000001",
};

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const results = [];
const seededStoragePaths = new Set();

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

async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}
async function many(sql, params = []) {
  return (await pool.query(sql, params)).rows;
}
async function del(sql, params = []) {
  return pool.query(sql, params);
}

function fixture(name) {
  return fs.readFileSync(path.join(FIXTURE_DIR, name));
}
function fixtureFile(name, mimeType = "application/pdf", field = "files") {
  return { field, name, mimeType, buffer: fixture(name), noBuffer: true };
}
function fixtureEntry(name, mimeType = "application/pdf", field = "files") {
  return { field, name, mimeType, buffer: fs.readFileSync(path.join(FIXTURE_DIR, name)) };
}

async function login(email) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  return { status: response.status, cookie: cookies.map((cookie) => cookie.split(";")[0]).filter(Boolean).join("; ") };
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

async function form(cookie, urlPath, fields, files) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields ?? {})) body.append(key, value);
  for (const file of files ?? []) {
    body.append(file.field || "file", new Blob([file.buffer], { type: file.mimeType }), file.name);
  }
  const response = await fetch(`${BASE}${urlPath}`, {
    method: "POST",
    headers: cookie ? { Cookie: cookie } : {},
    body,
    cache: "no-store",
  });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, text, data };
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function ensureFixtures() {
  const required = ["digital_one_page_title.pdf", "scanned_one_page_title.pdf", "image_title.png"];
  if (required.every((name) => fs.existsSync(path.join(FIXTURE_DIR, name)))) return;
  const generated = spawnSync("python3", ["artifacts/title-scan-qa/generate-fixtures.py"], { stdio: "inherit" });
  if (generated.status !== 0) throw new Error("Could not generate title scan fixtures.");
}

async function cleanup() {
  const vehicleIds = [ID.vehicleA, ID.vehicleB, ID.vehicleC];
  const titleIds = [ID.titleA, ID.titleB, ID.titleC];
  const txIds = [ID.txA, ID.txB];
  const attachmentRows = await many(
    `SELECT id, storage_path FROM attachments
      WHERE vehicle_id = ANY($1::uuid[])
         OR (entity_type = 'vehicle' AND entity_id = ANY($1::uuid[]))
         OR (entity_type = 'title_record' AND entity_id = ANY($2::uuid[]))
         OR (entity_type = 'title_transaction' AND entity_id = ANY($3::uuid[]))`,
    [vehicleIds, titleIds, txIds],
  );
  const attachmentIds = attachmentRows.map((row) => row.id);
  for (const row of attachmentRows) if (row.storage_path) seededStoragePaths.add(row.storage_path);
  if (attachmentIds.length > 0) {
    await del("DELETE FROM title_scan_documents WHERE attachment_id = ANY($1::uuid[]) OR vehicle_id = ANY($2::uuid[])", [attachmentIds, vehicleIds]);
    await del("DELETE FROM attachment_transaction_links WHERE attachment_id = ANY($1::uuid[]) OR title_transaction_id = ANY($2::uuid[])", [attachmentIds, txIds]);
    await del("DELETE FROM attachment_history WHERE attachment_id = ANY($1::uuid[])", [attachmentIds]);
    await del("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [attachmentIds]);
  } else {
    await del("DELETE FROM title_scan_documents WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
    await del("DELETE FROM attachment_transaction_links WHERE title_transaction_id = ANY($1::uuid[])", [txIds]);
  }
  // Remove any stray attachment rows created during this QA for these test vehicles.
  await del("DELETE FROM attachment_history WHERE attachment_id IN (SELECT id FROM attachments WHERE vehicle_id = ANY($1::uuid[]) OR entity_id = ANY($1::uuid[]))", [vehicleIds]);
  await del("DELETE FROM attachments WHERE vehicle_id = ANY($1::uuid[]) OR entity_id = ANY($1::uuid[])", [vehicleIds]);
  await del("DELETE FROM title_transactions WHERE id = ANY($1::uuid[]) OR vehicle_id = ANY($2::uuid[])", [txIds, vehicleIds]);
  await del("DELETE FROM title_records WHERE id = ANY($1::uuid[]) OR vehicle_id = ANY($2::uuid[])", [titleIds, vehicleIds]);
  await del("DELETE FROM vehicles WHERE id = ANY($1::uuid[]) OR vin = ANY($2::text[])", [vehicleIds, Object.values(VIN)]);
  await del("DELETE FROM audit_logs WHERE details::text LIKE '%title_scan%' AND (details::text LIKE '%b1000000-%')").catch(() => undefined);
  for (const rel of seededStoragePaths) {
    try { fs.rmSync(path.join(STORAGE_DIR, rel), { force: true }); } catch { /* ignore */ }
  }
}

async function seed() {
  await cleanup();
  await one(
    `INSERT INTO vehicles (id, vin, year, make, model, body_style, exterior_color, status, dealership_location, vehicle_location)
     VALUES ($1, $2, 2022, 'SUBARU', 'OUTBACK', 'SUV', 'BLUE', 'in_inventory', 'QA Scan Motors', 'QA Scan Motors') RETURNING id`,
    [ID.vehicleA, VIN.A],
  );
  await one(
    `INSERT INTO title_records (id, vehicle_id, title_status, title_state, title_number, title_holder, title_location, processing_status, physical_location, physical_location_verified)
     VALUES ($1, $2, 'in_house', 'OH', 'OH-2024-123456', 'JORDAN QAOWNER', 'QA Scan Motors', 'ready_for_bmv', 'QA Scan Motors', false) RETURNING id`,
    [ID.titleA, ID.vehicleA],
  );
  await one(
    `INSERT INTO title_transactions (id, vehicle_id, transaction_type, transaction_date, notes)
     VALUES ($1, $2, 'title_received', '2024-04-16', 'QA title scan PDF transaction link test') RETURNING id`,
    [ID.txA, ID.vehicleA],
  );
  await one(
    `INSERT INTO vehicles (id, vin, year, make, model, body_style, exterior_color, status, dealership_location, vehicle_location)
     VALUES ($1, $2, 2021, 'FORD', 'F-150', 'PICKUP', 'RED', 'in_inventory', 'QA Scan Motors', 'QA Scan Motors') RETURNING id`,
    [ID.vehicleB, VIN.B],
  );
  await one(
    `INSERT INTO title_records (id, vehicle_id, title_status, title_state, title_number, title_holder, title_location, processing_status, physical_location, physical_location_verified)
     VALUES ($1, $2, 'in_house', 'OH', 'OH-2024-654321', 'MORGAN QASECOND', 'QA Scan Motors', 'ready_for_bmv', 'QA Scan Motors', false) RETURNING id`,
    [ID.titleB, ID.vehicleB],
  );
  await one(
    `INSERT INTO title_transactions (id, vehicle_id, transaction_type, transaction_date, notes)
     VALUES ($1, $2, 'title_sent', '2023-06-01', 'QA title scan second transaction') RETURNING id`,
    [ID.txB, ID.vehicleB],
  );
  await one(
    `INSERT INTO vehicles (id, vin, year, make, model, body_style, exterior_color, status, dealership_location, vehicle_location)
     VALUES ($1, $2, 2020, 'HONDA', 'CIVIC', 'SEDAN', 'SILVER', 'in_inventory', 'QA Scan Motors', 'QA Scan Motors') RETURNING id`,
    [ID.vehicleC, VIN.C],
  );
  await one(
    `INSERT INTO title_records (id, vehicle_id, title_status, title_state, title_number, title_holder, title_location, processing_status, physical_location, physical_location_verified)
     VALUES ($1, $2, 'in_house', 'IN', 'IN-2024-000111', 'AVERY QAIMAGE', 'QA Scan Motors', 'ready_for_bmv', 'QA Scan Motors', false) RETURNING id`,
    [ID.titleC, ID.vehicleC],
  );
  check("Synthetic QA vehicles, title records and title transactions seeded", true);
}

function fieldsFromOcr(data) {
  return data?.fields ?? {};
}
function titleSummary(label, result) {
  return `${label}: status=${result.status} body=${result.text.slice(0, 180)}`;
}

async function run() {
  ensureFixtures();
  fs.mkdirSync(path.dirname(RESULTS_PATH), { recursive: true });
  await seed();

  const admin = await login(ADMIN_EMAIL);
  must("QA admin login works", admin.status === 200 && admin.cookie.length > 0, `${admin.status}`);
  const unauthenticated = await form("", "/api/title-scan/ocr", {}, [fixtureEntry("digital_one_page_title.pdf")]);
  check("Title scan OCR requires authentication", unauthenticated.status === 401, `${unauthenticated.status}`);
  const unauthenticatedSave = await form("", "/api/title-scan/save", { confirmed: "true" }, [fixtureEntry("digital_one_page_title.pdf")]);
  check("Title scan save requires authentication", unauthenticatedSave.status === 401, `${unauthenticatedSave.status}`);

  // ------------------------------------------------------------ 1. one-page digital title PDF
  const digital = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("digital_one_page_title.pdf")]);
  check("Digital one-page PDF upload succeeds", digital.status === 200 && digital.data.ok === true, titleSummary("digital", digital));
  check(
    "Digital PDF uses selectable text without OCR and returns page preview",
    digital.data.page_count === 1 && digital.data.pdf_count === 1 && digital.data.pages?.length === 1 &&
      digital.data.pages[0].source === "text" && digital.data.pages[0].confidence === 100 &&
      typeof digital.data.pages[0].preview === "string" && digital.data.pages[0].preview.startsWith("data:image/jpeg;base64,"),
    JSON.stringify({ page_count: digital.data.page_count, pdf_count: digital.data.pdf_count, page: { ...digital.data.pages?.[0], preview: digital.data.pages?.[0]?.preview?.slice(0, 30) } }),
  );
  const dFields = fieldsFromOcr(digital.data);
  check(
    "Digital PDF extracts VIN, title number, state, year, make, model, body, color, plate, owner, previous owner, dealer, lienholder, assignment, odometer and issue date",
    dFields.vin === VIN.A && dFields.title_number === "OH-2024-123456" && dFields.issuing_state === "OH" && dFields.year === 2022 &&
      dFields.make === "SUBARU" && dFields.model === "OUTBACK" && dFields.body_type === "SUV" && dFields.color === "BLUE" &&
      dFields.plate === "QAT1234" && dFields.owner_name === "JORDAN QAOWNER" && dFields.previous_owner === "CASEY QAPREVIOUS" &&
      dFields.dealer_name === "QA TEST MOTORS" && dFields.lienholder === "FIFTH THIRD BANK" &&
      /ASSIGNED TO QA TEST MOTORS/i.test(dFields.assignment_info ?? "") && dFields.odometer === "45,123" && dFields.issue_date === "2024-04-15",
    JSON.stringify(dFields),
  );
  check(
    "Digital PDF fields record selectable-text confidence and method, and one title",
    dFields.field_confidence?.vin === 100 && dFields.field_method?.vin === "text" && digital.data.titles?.length === 1,
    JSON.stringify({ conf: dFields.field_confidence, method: dFields.field_method, titles: digital.data.titles?.length }),
  );
  const matchDigital = await req(admin.cookie, "POST", "/api/title-scan/match", { fields: dFields });
  check(
    "Digital PDF fields match the seeded title record and vehicle",
    matchDigital.status === 200 && matchDigital.data.has_exact === true &&
      matchDigital.data.exact.some((match) => match.kind === "title_record" && match.id === ID.titleA && match.vehicle_id === ID.vehicleA) &&
      matchDigital.data.exact.some((match) => match.kind === "vehicle" && match.id === ID.vehicleA),
    matchDigital.text.slice(0, 300),
  );

  // ------------------------------------------------------------ 2. one-page scanned title PDF
  const scanned = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("scanned_one_page_title.pdf")]);
  check("Scanned one-page PDF upload succeeds", scanned.status === 200 && scanned.data.ok === true, titleSummary("scanned", scanned));
  const sPage = scanned.data.pages?.[0];
  check(
    "Scanned PDF page has no selectable text, is rendered and read with OCR, and has a preview",
    scanned.data.page_count === 1 && sPage?.source === "ocr" && sPage?.confidence > 0 && typeof sPage?.preview === "string" && sPage.preview.startsWith("data:image/jpeg;base64,"),
    JSON.stringify({ page_count: scanned.data.page_count, source: sPage?.source, confidence: sPage?.confidence, preview: sPage?.preview?.slice(0, 30) }),
  );
  const sFields = fieldsFromOcr(scanned.data);
  check(
    "OCR on scanned PDF extracts the main title fields",
    sFields.vin === VIN.A && sFields.title_number === "OH-2024-123456" && sFields.issuing_state === "OH" && sFields.year === 2022 &&
      sFields.make?.toUpperCase() === "SUBARU" && sFields.model?.toUpperCase() === "OUTBACK" && sFields.owner_name?.toUpperCase() === "JORDAN QAOWNER" &&
      sFields.dealer_name?.toUpperCase() === "QA TEST MOTORS" && sFields.body_type?.toUpperCase() === "SUV" && sFields.issue_date === "2024-04-15",
    JSON.stringify(sFields),
  );
  check("OCR-scanned fields record OCR method and confidence", sFields.field_method?.vin === "ocr" && typeof sFields.field_confidence?.vin === "number", JSON.stringify({ method: sFields.field_method, conf: sFields.field_confidence }));

  // ------------------------------------------------------------ 3. multi-page scanned PDF
  const multiScan = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("multipage_scanned_title.pdf")]);
  check("Multi-page scanned PDF upload succeeds", multiScan.status === 200 && multiScan.data.ok === true, titleSummary("multiScan", multiScan));
  const msPages = multiScan.data.pages ?? [];
  check(
    "Multi-page scanned PDF processes each page independently: OCR pages, blank page and duplicate page",
    multiScan.data.page_count === 4 && msPages.length === 4 &&
      msPages[0].source === "ocr" && msPages[1].source === "ocr" &&
      msPages[2].blank === true && msPages[2].source === "blank" &&
      msPages[3].duplicate_of === 2 &&
      msPages.every((page) => typeof page.preview === "string" && page.preview.startsWith("data:image/jpeg;base64,")),
    JSON.stringify(msPages.map((page) => ({ index: page.index, source: page.source, blank: page.blank, duplicate_of: page.duplicate_of, conf: page.confidence }))),
  );
  const msFields = fieldsFromOcr(multiScan.data);
  check(
    "Multi-page scanned PDF merges continuation page into one title and extracts data across pages",
    multiScan.data.titles?.length === 1 && multiScan.data.titles[0].page_numbers.join(",") === "1,2" &&
      msFields.vin === VIN.A && msFields.title_number === "OH-2024-123456" &&
      msFields.previous_owner?.toUpperCase() === "CASEY QAPREVIOUS" &&
      msFields.lienholder?.toUpperCase() === "FIFTH THIRD BANK" &&
      /ASSIGNED TO QA TEST MOTORS/i.test(msFields.assignment_info ?? "") &&
      msFields.odometer === "45,123",
    JSON.stringify({ titles: multiScan.data.titles?.map((t) => ({ pages: t.page_numbers, fields: t.fields })), fields: msFields }),
  );
  check(
    "Multi-page scanned PDF reports blank and duplicate page warnings",
    (multiScan.data.warnings ?? []).some((warning) => /blank/i.test(warning)) &&
      (multiScan.data.warnings ?? []).some((warning) => /duplicate/i.test(warning)) &&
      (multiScan.data.titles?.[0]?.warnings ?? []).length >= 0 &&
      multiScan.data.titles?.[0]?.page_numbers?.length === 2,
    JSON.stringify(multiScan.data.warnings),
  );

  // ------------------------------------------------------------ 4. multi-page selectable text PDF
  const multiText = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("multipage_text_title.pdf")]);
  check("Multi-page selectable text PDF upload succeeds", multiText.status === 200 && multiText.data.ok === true, titleSummary("multiText", multiText));
  const mtPages = multiText.data.pages ?? [];
  const mtFields = fieldsFromOcr(multiText.data);
  check(
    "Multi-page selectable PDF extracts text per page, skips blank page and merges continuation",
    multiText.data.page_count === 3 && mtPages[0]?.source === "text" && mtPages[1]?.source === "text" && mtPages[2]?.blank === true &&
      multiText.data.titles?.length === 1 && multiText.data.titles[0].page_numbers.join(",") === "1,2" &&
      mtFields.vin === VIN.A && mtFields.lienholder === "FIFTH THIRD BANK" && mtFields.previous_owner === "CASEY QAPREVIOUS" &&
      mtFields.assignment_info?.toUpperCase().includes("ASSIGNED TO QA TEST MOTORS") && mtFields.odometer === "45,123",
    JSON.stringify({ pages: mtPages.map((p) => ({ index: p.index, source: p.source, blank: p.blank })), titles: multiText.data.titles?.map((t) => t.page_numbers), fields: mtFields }),
  );
  check(
    "Multi-page selectable PDF pages carry preview images",
    mtPages.every((page) => typeof page.preview === "string" && page.preview.startsWith("data:image/jpeg;base64,")),
    JSON.stringify(mtPages.map((p) => p.preview?.slice(0, 24))),
  );

  // ------------------------------------------------------------ 5. PDF containing multiple titles
  const multiTitles = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("multiple_titles.pdf")]);
  check("Multiple-title PDF upload succeeds", multiTitles.status === 200 && multiTitles.data.ok === true, titleSummary("multiTitles", multiTitles));
  const titleList = multiTitles.data.titles ?? [];
  check(
    "Multiple-title PDF returns separate title candidates with their own pages",
    titleList.length === 2 &&
      titleList[0].fields.vin === VIN.A && titleList[0].fields.title_number === "OH-2024-123456" && titleList[0].page_numbers.join(",") === "1,2" &&
      titleList[1].fields.vin === VIN.B && titleList[1].fields.title_number === "OH-2024-654321" && titleList[1].page_numbers.join(",") === "3,4" &&
      titleList[1].fields.owner_name === "MORGAN QASECOND" && titleList[1].fields.dealer_name === "QA SECOND MOTORS",
    JSON.stringify(titleList.map((t) => ({ pages: t.page_numbers, vin: t.fields.vin, title: t.fields.title_number, owner: t.fields.owner_name }))),
  );
  check(
    "Multiple-title PDF warns that the document contains multiple titles",
    (multiTitles.data.warnings ?? []).some((warning) => /2 different vehicle titles/i.test(warning)),
    JSON.stringify(multiTitles.data.warnings),
  );

  // ------------------------------------------------------------ 6. rotated scanned page
  const rotated = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("rotated_scanned_title.pdf")]);
  check("Rotated scanned PDF upload succeeds", rotated.status === 200 && rotated.data.ok === true, titleSummary("rotated", rotated));
  const rFields = fieldsFromOcr(rotated.data);
  check(
    "Rotated scanned page is rendered upright and OCR extracts the correct title",
    rotated.data.pages?.[0]?.source === "ocr" && rotated.data.page_count === 1 &&
      rFields.vin === VIN.B && rFields.title_number === "OH-2024-654321" && rFields.year === 2021 &&
      rFields.make?.toUpperCase() === "FORD" && rFields.model?.toUpperCase() === "F-150" &&
      rFields.owner_name?.toUpperCase() === "MORGAN QASECOND",
    JSON.stringify({ page: rotated.data.pages?.[0]?.source, conf: rotated.data.pages?.[0]?.confidence, fields: rFields }),
  );

  // ------------------------------------------------------------ 7. low-quality scanned PDF
  const lowQuality = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("low_quality_scanned_title.pdf")]);
  check("Low-quality scanned PDF is handled without a silent failure", lowQuality.status === 200 && lowQuality.data.ok === true, titleSummary("lowQuality", lowQuality));
  const lqPages = lowQuality.data.pages ?? [];
  const lqPage = lqPages[1];
  const lqFields = fieldsFromOcr(lowQuality.data);
  const lqWarnings = [...(lowQuality.data.warnings ?? []), ...(lowQuality.data.titles?.[0]?.warnings ?? [])];
  check(
    "Low-quality scan page is processed with low OCR confidence, a clear warning and a preview",
    lqPages.length === 2 && lqPages[0]?.confidence >= 70 && lqPage?.source === "ocr" && Number(lqPage?.confidence) > 0 && Number(lqPage?.confidence) < 70 &&
      lqWarnings.some((warning) => /low OCR confidence|low confidence/i.test(warning)) &&
      typeof lqPage?.preview === "string" && lqPage.preview.startsWith("data:image/jpeg;base64,"),
    JSON.stringify({ confidences: lqPages.map((page) => page.confidence), warnings: lqWarnings, fields: lqFields }),
  );
  const lowFields = Object.entries(lqFields.field_confidence ?? {}).filter(([, value]) => Number(value) < 70);
  check(
    "Low-quality scan keeps field-level low confidence for fields read from the poor-quality page",
    lowFields.length > 0 &&
      lowFields.every(([key]) => !["vin", "title_number", "owner_name", "make", "model"].includes(key)) &&
      Number(lqFields.field_confidence?.vin) >= 70 &&
      lowFields.every(([, value]) => Number(value) < 70),
    JSON.stringify({ fieldConfidence: lqFields.field_confidence, fields: { odometer: lqFields.odometer, lienholder: lqFields.lienholder, previous_owner: lqFields.previous_owner } }),
  );

  // ------------------------------------------------------------ 8. error handling
  const password = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("password_protected.pdf")]);
  check("Password-protected PDF returns a clear error", password.status === 422 && /password/i.test(String(password.data?.error ?? "")), `${password.status} ${password.text.slice(0, 200)}`);

  const corrupted = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("corrupted.pdf")]);
  check("Corrupted PDF returns a clear error", corrupted.status === 422 && /could not be read|corrupt|unsupported/i.test(String(corrupted.data?.error ?? "")), `${corrupted.status} ${corrupted.text.slice(0, 200)}`);

  const fakePdf = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("fake.pdf")]);
  check("File with .pdf extension but wrong content is rejected clearly", fakePdf.status === 400 && /not a valid PDF/i.test(String(fakePdf.data?.error ?? "")), `${fakePdf.status} ${fakePdf.text.slice(0, 200)}`);

  const unsupported = await form(admin.cookie, "/api/title-scan/ocr", {}, [{ field: "files", name: "unsupported.txt", mimeType: "text/plain", buffer: fixture("unsupported.txt") }]);
  check("Unsupported file type is rejected clearly", unsupported.status === 400 && /supported file type/i.test(String(unsupported.data?.error ?? "")), `${unsupported.status} ${unsupported.text.slice(0, 200)}`);

  const heic = await form(admin.cookie, "/api/title-scan/ocr", {}, [{ field: "files", name: "phone-title.heic", mimeType: "image/heic", buffer: Buffer.from("fake-heic-bytes") }]);
  check("HEIC upload explains that the OCR pipeline does not support HEIC", heic.status === 400 && /HEIC/i.test(String(heic.data?.error ?? "")) && /does not read HEIC/i.test(String(heic.data?.error ?? "")), `${heic.status} ${heic.text.slice(0, 220)}`);

  const largePages = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("large_31_pages.pdf")]);
  check("Large PDF page count is rejected with a useful limit message", largePages.status === 413 && /31 pages/i.test(String(largePages.data?.error ?? "")) && /limit is 30 pages/i.test(String(largePages.data?.error ?? "")), `${largePages.status} ${largePages.text.slice(0, 220)}`);

  const oversizedBuffer = Buffer.concat([fixture("digital_one_page_title.pdf"), Buffer.alloc(26 * 1024 * 1024)]);
  const oversized = await form(admin.cookie, "/api/title-scan/ocr", {}, [{ field: "files", name: "oversized_title.pdf", mimeType: "application/pdf", buffer: oversizedBuffer }]);
  check("Oversized PDF file is rejected with a size message", oversized.status === 413 && /too large/i.test(String(oversized.data?.error ?? "")) && /25 MB/i.test(String(oversized.data?.error ?? "")), `${oversized.status} ${oversized.text.slice(0, 220)}`);

  // ------------------------------------------------------------ 9. existing image title scan regression
  const imageScan = await form(admin.cookie, "/api/title-scan/ocr", {}, [fixtureEntry("image_title.png", "image/png")]);
  check("Existing image title upload still works", imageScan.status === 200 && imageScan.data.ok === true && imageScan.data.images?.length === 1, titleSummary("image", imageScan));
  const iFields = fieldsFromOcr(imageScan.data);
  check(
    "Existing image OCR still extracts title fields and returns image metadata",
    iFields.vin === VIN.C && iFields.title_number === "IN-2024-000111" && iFields.issuing_state === "IN" &&
      iFields.year === 2020 && iFields.make?.toUpperCase() === "HONDA" && iFields.model?.toUpperCase() === "CIVIC" &&
      iFields.owner_name?.toUpperCase() === "AVERY QAIMAGE" && imageScan.data.images[0].name === "image_title.png" &&
      typeof imageScan.data.images[0].confidence === "number" && imageScan.data.pages?.[0]?.source === "image",
    JSON.stringify({ fields: iFields, image: imageScan.data.images?.[0] }),
  );
  const multiImage = await form(admin.cookie, "/api/title-scan/ocr", {}, [
    { field: "files", name: "title-front.png", mimeType: "image/png", buffer: fixture("image_title.png") },
    { field: "files", name: "title-back.png", mimeType: "image/png", buffer: fixture("image_title.png") },
  ]);
  check(
    "Existing multi-image upload (front/back) still returns both image metadata entries and one title",
    multiImage.status === 200 && multiImage.data.images?.length === 2 && multiImage.data.fields?.vin === VIN.C && multiImage.data.titles?.length === 1,
    titleSummary("multiImage", multiImage),
  );
  const matchImage = await req(admin.cookie, "POST", "/api/title-scan/match", { fields: iFields });
  check(
    "Image scan still matches existing title record and vehicle",
    matchImage.status === 200 && matchImage.data.has_exact === true && matchImage.data.exact.some((match) => match.kind === "title_record" && match.id === ID.titleC),
    matchImage.text.slice(0, 240),
  );
  const oldAttach = await form(admin.cookie, "/api/attachments", {
    entityType: "title_record",
    entityId: ID.titleC,
    category: "supporting_document",
    documentType: "title_scan",
  }, [{ field: "file", name: "legacy-image-scan.png", mimeType: "image/png", buffer: fixture("image_title.png") }]);
  check(
    "Existing image attachment flow through /api/attachments still works",
    oldAttach.status === 201 && oldAttach.data.attachment?.original_filename === "legacy-image-scan.png" &&
      oldAttach.data.attachment?.mime_type === "image/png",
    `${oldAttach.status} ${oldAttach.text.slice(0, 220)}`,
  );

  // ------------------------------------------------------------ 10. save PDF: confirmation gate, metadata, dedupe, transaction link
  const beforeVehicleA = await one("SELECT vin, year, make, model, body_style, exterior_color, status FROM vehicles WHERE id = $1", [ID.vehicleA]);
  const beforeTitleA = await one("SELECT title_status, title_state, title_number, title_holder, processing_status, physical_location FROM title_records WHERE id = $1", [ID.titleA]);
  const beforeCounts = await one(
    "SELECT (SELECT COUNT(*)::int FROM attachments WHERE vehicle_id = $1) AS attachments, (SELECT COUNT(*)::int FROM title_scan_documents WHERE vehicle_id = $1) AS metadata",
    [ID.vehicleA],
  );

  const pdfBuffer = fixture("digital_one_page_title.pdf");
  const pagesForSave = (digital.data.pages ?? []).map((page) => ({ ...page, preview: null }));
  const confirmedFields = {
    ...dFields,
    dealer_name: "QA TEST MOTORS (CONFIRMED)",
    field_confidence: { ...(dFields.field_confidence ?? {}), dealer_name: 100 },
    field_method: { ...(dFields.field_method ?? {}), dealer_name: "manual" },
  };
  const fieldStatus = {
    vin: "Confirmed",
    title_number: "Confirmed",
    issuing_state: "Confirmed",
    owner_name: "Confirmed",
    dealer_name: "Confirmed",
    lienholder: "Confirmed",
  };
  const saveFields = {
    entityType: "title_record",
    entityId: ID.titleA,
    vehicleId: ID.vehicleA,
    transactionId: ID.txA,
    confirmed: "true",
    fields: JSON.stringify(confirmedFields),
    original_fields: JSON.stringify(dFields),
    field_status: JSON.stringify(fieldStatus),
    pages: JSON.stringify(pagesForSave),
    page_count: "1",
    title_count: "1",
    selected_title_index: "1",
    source_kind: "pdf",
  };

  const unconfirmedSave = await form(admin.cookie, "/api/title-scan/save", {
    ...saveFields,
    confirmed: "false",
  }, [{ field: "files", name: "digital_one_page_title.pdf", mimeType: "application/pdf", buffer: pdfBuffer }]);
  const afterRejectCounts = await one(
    "SELECT (SELECT COUNT(*)::int FROM attachments WHERE vehicle_id = $1) AS attachments, (SELECT COUNT(*)::int FROM title_scan_documents WHERE vehicle_id = $1) AS metadata",
    [ID.vehicleA],
  );
  check(
    "Saving a scan without confirmation is rejected and creates no document or metadata",
    unconfirmedSave.status === 400 && /confirm/i.test(String(unconfirmedSave.data?.error ?? "")) &&
      afterRejectCounts.attachments === beforeCounts.attachments && afterRejectCounts.metadata === beforeCounts.metadata,
    `${unconfirmedSave.status} ${unconfirmedSave.text.slice(0, 220)} ${JSON.stringify(afterRejectCounts)}`,
  );

  const saved = await form(admin.cookie, "/api/title-scan/save", saveFields, [{ field: "files", name: "digital_one_page_title.pdf", mimeType: "application/pdf", buffer: pdfBuffer }]);
  check("Confirmed digital PDF saves successfully", saved.status === 201 && saved.data.ok === true && saved.data.attachments?.length === 1, titleSummary("saved", saved));
  const savedAtt = saved.data.attachments?.[0];
  const attRow = savedAtt ? await one("SELECT * FROM attachments WHERE id = $1", [savedAtt.attachment_id]) : null;
  const metaRow = saved.data.metadata_id ? await one("SELECT * FROM title_scan_documents WHERE id = $1", [saved.data.metadata_id]) : null;
  check(
    "Original PDF is saved in the vehicle document library with original filename and private vehicle prefix",
    attRow?.entity_type === "vehicle" && attRow?.entity_id === ID.vehicleA && attRow?.vehicle_id === ID.vehicleA &&
      attRow?.category === "supporting_document" && attRow?.document_type === "title_scan" && attRow?.mime_type === "application/pdf" &&
      attRow?.original_filename === "digital_one_page_title.pdf" &&
      attRow?.storage_path?.startsWith(`vip-motors/attachments/vehicle/${ID.vehicleA}/`) &&
      attRow?.content_sha256 === sha256(pdfBuffer),
    JSON.stringify(attRow),
  );
  const storedPath = attRow?.storage_path ? path.join(STORAGE_DIR, attRow.storage_path) : "";
  const storedBytes = storedPath && fs.existsSync(storedPath) ? fs.readFileSync(storedPath) : null;
  check(
    "Stored PDF bytes are identical to the uploaded original (original preserved)",
    Boolean(storedBytes) && storedBytes.equals(pdfBuffer),
    storedPath ? `${storedPath} exists=${fs.existsSync(storedPath)}` : "no path",
  );
  check(
    "Extracted metadata is stored separately from the original document",
    Boolean(metaRow) && metaRow.attachment_id === attRow.id && metaRow.vehicle_id === ID.vehicleA &&
      metaRow.original_filename === "digital_one_page_title.pdf" && metaRow.page_count === 1 && metaRow.title_count === 1 &&
      metaRow.source_kind === "pdf" && metaRow.confirmed_fields?.dealer_name === "QA TEST MOTORS (CONFIRMED)" &&
      metaRow.extracted_fields?.dealer_name === "QA TEST MOTORS" &&
      Array.isArray(metaRow.pages) && metaRow.pages[0]?.source === "text" &&
      !JSON.stringify(metaRow.pages).includes("data:image") && metaRow.field_status?.vin === "Confirmed" &&
      Boolean(metaRow.confirmed_by) && Boolean(metaRow.confirmed_at),
    JSON.stringify(metaRow),
  );
  check(
    "Saved PDF is associated with the title transaction without creating a second document",
    metaRow?.title_transaction_id === ID.txA &&
      (await one("SELECT id FROM attachment_transaction_links WHERE attachment_id = $1 AND title_transaction_id = $2 AND unlinked_at IS NULL", [attRow.id, ID.txA]))?.id !== undefined,
    JSON.stringify({ metaTx: metaRow?.title_transaction_id }),
  );
  const afterVehicleA = await one("SELECT vin, year, make, model, body_style, exterior_color, status FROM vehicles WHERE id = $1", [ID.vehicleA]);
  const afterTitleA = await one("SELECT title_status, title_state, title_number, title_holder, processing_status, physical_location FROM title_records WHERE id = $1", [ID.titleA]);
  check(
    "Confirming and saving a PDF never overwrites verified vehicle or title record fields",
    JSON.stringify(beforeVehicleA) === JSON.stringify(afterVehicleA) && JSON.stringify(beforeTitleA) === JSON.stringify(afterTitleA),
    JSON.stringify({ beforeVehicleA, afterVehicleA, beforeTitleA, afterTitleA }),
  );

  const library = await req(admin.cookie, "GET", `/api/vehicles/${ID.vehicleA}/documents`);
  const vehicleLibraryHas = Array.isArray(library.data?.documents) && library.data.documents.some((doc) => doc.id === attRow.id && doc.original_filename === "digital_one_page_title.pdf");
  check("Saved PDF appears in the vehicle document library API", library.status === 200 && vehicleLibraryHas, `${library.status} ${library.text.slice(0, 240)}`);
  const libraryDoc = Array.isArray(library.data?.documents) ? library.data.documents.find((doc) => doc.id === attRow.id) : null;
  const attachmentDetails = await req(admin.cookie, "GET", `/api/attachments/${attRow.id}`);
  const detailsLinked = attachmentDetails.data?.linked_transactions ?? [];
  check(
    "Saved PDF is linked to the title transaction in the document library and attachment details",
    library.status === 200 &&
      (libraryDoc?.linked_transactions ?? []).some((link) => link.title_transaction_id === ID.txA) &&
      attachmentDetails.status === 200 && detailsLinked.some((link) => link.title_transaction_id === ID.txA),
    `${library.status}/${attachmentDetails.status} ${JSON.stringify({ libraryLinks: libraryDoc?.linked_transactions, detailLinks: detailsLinked }).slice(0, 300)}`,
  );
  const fileResponse = await fetch(`${BASE}/api/attachments/${attRow.id}/file`, { headers: { Cookie: admin.cookie } });
  const fileBytes = Buffer.from(await fileResponse.arrayBuffer());
  check(
    "Saved PDF downloads through the existing permission-checked attachment file endpoint",
    fileResponse.status === 200 && fileBytes.equals(pdfBuffer) &&
      String(fileResponse.headers.get("content-type") ?? "").toLowerCase().includes("application/pdf"),
    `${fileResponse.status} ${fileResponse.headers.get("content-type")} bytes=${fileBytes.length}`,
  );
  const unauthFile = await fetch(`${BASE}/api/attachments/${attRow.id}/file`);
  check("Attachment file access still requires authentication", unauthFile.status === 401 || unauthFile.status === 403, `${unauthFile.status}`);

  const savedAgain = await form(admin.cookie, "/api/title-scan/save", saveFields, [{ field: "files", name: "digital_one_page_title.pdf", mimeType: "application/pdf", buffer: pdfBuffer }]);
  const afterAgain = await one(
    "SELECT (SELECT COUNT(*)::int FROM attachments WHERE vehicle_id = $1) AS attachments, (SELECT COUNT(*)::int FROM title_scan_documents WHERE vehicle_id = $1) AS metadata",
    [ID.vehicleA],
  );
  check(
    "Saving the same PDF again reuses the document record and does not create duplicates",
    savedAgain.status === 200 && savedAgain.data.reused === true &&
      savedAgain.data.attachments?.[0]?.attachment_id === attRow.id &&
      afterAgain.attachments === beforeCounts.attachments + 1 && afterAgain.metadata === beforeCounts.metadata + 1,
    `${savedAgain.status} ${savedAgain.text.slice(0, 260)} counts=${JSON.stringify(afterAgain)}`,
  );

  // Save selected title B from the multiple-title PDF to vehicle B with no transaction link.
  const titleB = titleList[1];
  const confirmB = await form(admin.cookie, "/api/title-scan/save", {
    entityType: "vehicle",
    entityId: ID.vehicleB,
    vehicleId: ID.vehicleB,
    confirmed: "true",
    fields: JSON.stringify({ ...titleB.fields, owner_name: "MORGAN QASECOND" }),
    original_fields: JSON.stringify(titleB.fields),
    field_status: JSON.stringify({ vin: "Confirmed", owner_name: "Confirmed", title_number: "Confirmed" }),
    pages: JSON.stringify((multiTitles.data.pages ?? []).map((page) => ({ ...page, preview: null }))),
    page_count: "4",
    title_count: "2",
    selected_title_index: "2",
    source_kind: "pdf",
  }, [{ field: "files", name: "multiple_titles.pdf", mimeType: "application/pdf", buffer: fixture("multiple_titles.pdf") }]);
  const savedB = confirmB.data.attachments?.[0];
  const metaB = confirmB.data.metadata_id ? await one("SELECT * FROM title_scan_documents WHERE id = $1", [confirmB.data.metadata_id]) : null;
  check(
    "Saving the selected title from a multiple-title PDF stores the chosen title metadata and original filename",
    confirmB.status === 201 && savedB?.original_filename === "multiple_titles.pdf" &&
      metaB?.vehicle_id === ID.vehicleB && metaB?.title_count === 2 && metaB?.selected_title_index === 2 &&
      metaB?.confirmed_fields?.vin === VIN.B && metaB?.title_transaction_id === null &&
      metaB?.source_kind === "pdf" && Array.isArray(metaB?.pages) && metaB.pages.length === 4,
    `${confirmB.status} ${JSON.stringify({ savedB, meta: metaB && { title_count: metaB.title_count, selected: metaB.selected_title_index, vin: metaB.confirmed_fields?.vin } })}`,
  );
  const txLinksB = savedB ? await one("SELECT COUNT(*)::int AS count FROM attachment_transaction_links WHERE attachment_id = $1", [savedB.attachment_id]) : { count: -1 };
  check("Unlinked save does not create a title transaction link", txLinksB.count === 0, JSON.stringify(txLinksB));

  // Save scanned multi-page PDF to vehicle B via vehicle entity; verify second PDF document separate.
  const scannedSave = await form(admin.cookie, "/api/title-scan/save", {
    entityType: "vehicle",
    entityId: ID.vehicleB,
    vehicleId: ID.vehicleB,
    transactionId: ID.txB,
    confirmed: "true",
    fields: JSON.stringify(msFields),
    original_fields: JSON.stringify(msFields),
    field_status: JSON.stringify({ vin: "Confirmed" }),
    pages: JSON.stringify((multiScan.data.pages ?? []).map((page) => ({ ...page, preview: null }))),
    page_count: "4",
    title_count: "1",
    selected_title_index: "1",
    source_kind: "pdf",
  }, [{ field: "files", name: "multipage_scanned_title.pdf", mimeType: "application/pdf", buffer: fixture("multipage_scanned_title.pdf") }]);
  check(
    "Multi-page scanned original PDF saves with all page metadata and transaction link",
    scannedSave.status === 201 && scannedSave.data.attachments?.[0]?.original_filename === "multipage_scanned_title.pdf" &&
      scannedSave.data.linked_transaction_id === ID.txB,
    `${scannedSave.status} ${scannedSave.text.slice(0, 260)}`,
  );
  const metaScanned = scannedSave.data.metadata_id ? await one("SELECT * FROM title_scan_documents WHERE id = $1", [scannedSave.data.metadata_id]) : null;
  check(
    "Multi-page scanned metadata stores four page records including blank and duplicate page flags",
    Array.isArray(metaScanned?.pages) && metaScanned.pages.length === 4 &&
      metaScanned.pages[2]?.blank === true && metaScanned.pages[3]?.duplicate_of === 2 &&
      metaScanned.title_transaction_id === ID.txB && metaScanned.page_count === 4 &&
      !JSON.stringify(metaScanned.pages).includes("data:image"),
    JSON.stringify(metaScanned?.pages?.map((page) => ({ index: page.index, source: page.source, blank: page.blank, duplicate_of: page.duplicate_of }))),
  );

  // Confirm validation on match endpoint still works for saved image fields.
  const confirmDiff = await req(admin.cookie, "POST", "/api/title-scan/match", { fields: { ...dFields, title_number: "OH-DIFFERENT-9999" } });
  const diffMatch = confirmDiff.data.exact?.find((match) => match.kind === "title_record" && match.id === ID.titleA);
  check(
    "Scan matching still shows differences and never changes stored title data",
    confirmDiff.status === 200 && diffMatch?.differences?.some((difference) => difference.field === "title_number" && difference.differs) &&
      (await one("SELECT title_number FROM title_records WHERE id = $1", [ID.titleA])).title_number === "OH-2024-123456",
    confirmDiff.text.slice(0, 240),
  );
}

try {
  if (CLEANUP_ONLY) {
    await cleanup();
    console.log("QA cleanup complete.");
  } else {
    await run();
  }
} catch (error) {
  console.error("QA run error:", error instanceof Error ? error.stack || error.message : error);
  results.push({ name: "QA run completed without unexpected error", pass: false, detail: String(error) });
} finally {
  try {
    if (!CLEANUP_ONLY && !KEEP) await cleanup();
    else if (!CLEANUP_ONLY && KEEP) console.log("Fixtures kept for browser QA.");
  } catch (error) {
    console.error("Cleanup failed:", error);
  }
  await pool.end();
}

if (!CLEANUP_ONLY) {
  const failed = results.filter((result) => !result.pass);
  const summary = { total: results.length, passed: results.length - failed.length, failed: failed.length, base: BASE, results };
  fs.writeFileSync(RESULTS_PATH, JSON.stringify(summary, null, 2));
  console.log(`\n${summary.passed} passed, ${summary.failed} failed`);
  if (failed.length > 0) {
    for (const item of failed) console.log(`FAILED: ${item.name} — ${item.detail}`);
    process.exitCode = 1;
  }
}
