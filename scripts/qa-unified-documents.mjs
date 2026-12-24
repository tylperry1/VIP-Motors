/**
 * VIP Motors — Unified Document Management QA.
 * Requires the app on BASE_URL and the migrated QA PostgreSQL DATABASE_URL.
 * All records created by this suite are removed at the end.
 */
import pg from "pg";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const EMPLOYEE_EMAIL = process.env.QA_EMPLOYEE_EMAIL || "employee@vipmotors.test";
const EMPLOYEE_PASSWORD = process.env.QA_EMPLOYEE_PASSWORD || "QaPassw0rd!234";
const STORAGE_DIR = process.env.LOCAL_FILE_STORAGE_DIR || "/tmp/vip-files";
const suffix = Date.now().toString(36);
const results = [];
const cleanup = { vehicleId: null, titleRecordId: null, transactionIds: [], attachmentIds: [], storagePaths: [] };

function check(name, pass, detail = "") {
  results.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${name}${pass ? "" : ` — ${detail}`}`);
}
async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}
async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`Login failed for ${email} (${response.status})`);
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  return cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
}
async function req(cookie, pathname, method = "GET", body, isForm = false) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    if (isForm) payload = body;
    else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const response = await fetch(`${BASE_URL}${pathname}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const type = response.headers.get("content-type") ?? "";
  const data = type.includes("application/json") ? await response.json().catch(() => null) : await response.text();
  return { status: response.status, ok: response.ok, data, headers: response.headers };
}
async function upload(cookie, fields, filename, mime = "application/pdf", buffer = null) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  const bytes = buffer ?? Buffer.from(`%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n${filename}\n`);
  form.set("file", new Blob([bytes], { type: mime }), filename);
  return req(cookie, "/api/attachments", "POST", form, true);
}
function activeAttachmentCountForVehicle(vehicleId) {
  return one("SELECT COUNT(*)::int AS n FROM attachments WHERE deleted_at IS NULL AND vehicle_id = $1", [vehicleId]).then((row) => row.n);
}
function between(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker);
  if (start < 0) return "";
  const end = text.indexOf(endMarker, start + startMarker.length);
  return text.slice(start, end < 0 ? undefined : end);
}

async function cleanupFixtures() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const attachmentIds = cleanup.attachmentIds.filter(Boolean);
    if (attachmentIds.length) {
      await client.query("DELETE FROM attachment_history WHERE attachment_id = ANY($1::uuid[])", [attachmentIds]);
      await client.query("DELETE FROM attachment_transaction_links WHERE attachment_id = ANY($1::uuid[])", [attachmentIds]);
      await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [attachmentIds]);
    }
    if (cleanup.transactionIds.length) {
      await client.query("DELETE FROM title_transaction_events WHERE vehicle_id = $1", [cleanup.vehicleId]);
      await client.query("DELETE FROM title_transactions WHERE id = ANY($1::uuid[])", [cleanup.transactionIds]);
    }
    if (cleanup.titleRecordId) await client.query("DELETE FROM title_records WHERE id = $1", [cleanup.titleRecordId]);
    if (cleanup.vehicleId) await client.query("DELETE FROM vehicles WHERE id = $1", [cleanup.vehicleId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup failed:", error.message);
  } finally {
    client.release();
  }
  for (const storagePath of cleanup.storagePaths) {
    await fs.unlink(path.join(STORAGE_DIR, storagePath)).catch(() => undefined);
  }
}

async function main() {
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const employee = await login(EMPLOYEE_EMAIL, EMPLOYEE_PASSWORD);
  const adminRow = await one("SELECT id, name FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const locationRow = await one("SELECT id, name FROM locations WHERE lower(name) = 'vip motors in' AND is_dealership = true LIMIT 1");
  if (!adminRow?.id || !locationRow?.id) throw new Error("QA admin or dealership location is missing.");

  const vin = `DOCQA${suffix}`.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, "0").padEnd(17, "0").slice(0, 17);
  const vehicle = await one(
    `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, vehicle_location)
     VALUES ($1, 2024, 'DocQA', $2, 'in_inventory', 'VIP Motors IN', $3, 'VIP Motors IN') RETURNING id, vin`,
    [vin, `Vehicle ${suffix}`, locationRow.id],
  );
  cleanup.vehicleId = vehicle.id;
  const titleRecord = await one(
    `INSERT INTO title_records (vehicle_id, title_status, title_state, title_holder, title_location, processing_status,
       physical_location, physical_location_type, physical_location_details, physical_custodian, physical_location_verified)
     VALUES ($1, 'in_house', 'OH', 'VIP Motors', 'VIP Motors IN', 'ready_for_bmv', 'VIP Motors IN', 'dealership', '{}'::jsonb, 'QA Custodian', false)
     RETURNING id`,
    [vehicle.id],
  );
  cleanup.titleRecordId = titleRecord.id;
  const tx1 = await one(
    `INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, previous_location, new_location, previous_holder, new_holder, received_by)
     VALUES ($1, 'title_received', CURRENT_DATE, 'Unknown', 'VIP Motors IN', 'Customer', 'VIP Motors', 'QA') RETURNING id`,
    [vehicle.id],
  );
  const tx2 = await one(
    `INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, previous_location, new_location, previous_holder, new_holder, received_by)
     VALUES ($1, 'title_reassignment', CURRENT_DATE, 'VIP Motors IN', 'QA Dealer', 'VIP Motors', 'Dealer', 'QA') RETURNING id`,
    [vehicle.id],
  );
  cleanup.transactionIds = [tx1.id, tx2.id];

  // Existing legacy document fixture: entity_type vehicle, no vehicle_id column value.
  const pdf = Buffer.from(`%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n${suffix}\n`);
  const legacyId = randomUUID();
  const legacyPath = `vip-motors/attachments/vehicle/${vehicle.id}/legacy-${suffix}.pdf`;
  const legacyDiskPath = path.join(STORAGE_DIR, legacyPath);
  await fs.mkdir(path.dirname(legacyDiskPath), { recursive: true });
  await fs.writeFile(legacyDiskPath, pdf);
  cleanup.attachmentIds.push(legacyId);
  cleanup.storagePaths.push(legacyPath);
  await pool.query(
    `INSERT INTO attachments (id, entity_type, entity_id, original_filename, storage_path, category, mime_type, file_size, uploaded_by, document_notes)
     VALUES ($1, 'vehicle', $2, $3, $4, 'supporting_document', 'application/pdf', $5, $6, 'Pre-existing legacy QA document')`,
    [legacyId, vehicle.id, `Legacy Existing Doc ${suffix}.pdf`, legacyPath, pdf.length, adminRow.id],
  );
  await pool.query(
    `INSERT INTO attachment_history (attachment_id, action, actor_id, actor_name, details)
     VALUES ($1, 'uploaded', $2, $3, '{"legacy":true}'::jsonb)`,
    [legacyId, adminRow.id, adminRow.name],
  );

  // 1-2. Upload from vehicle and confirm library display.
  const vehicleUpload = await upload(admin, { entityType: "vehicle", entityId: vehicle.id, category: "supporting_document", documentType: "supporting_document" }, `Vehicle Supporting ${suffix}.pdf`, "application/pdf", pdf);
  const vehicleDoc = vehicleUpload.data?.attachment;
  if (vehicleDoc?.id) cleanup.attachmentIds.push(vehicleDoc.id);
  check("1. Upload a document from a vehicle", vehicleUpload.status === 201 && Boolean(vehicleDoc?.id) && vehicleDoc.vehicle_id === vehicle.id, `${vehicleUpload.status} ${JSON.stringify(vehicleUpload.data).slice(0, 300)}`);
  const library1 = await req(admin, `/api/vehicles/${vehicle.id}/documents`);
  const vehicleTab1 = await req(admin, `/vehicles/${vehicle.id}?tab=documents`);
  check(
    "2. Uploaded vehicle document appears in the central vehicle library",
    library1.status === 200 &&
      (library1.data?.documents ?? []).some((doc) => doc.id === vehicleDoc.id && doc.original_filename === `Vehicle Supporting ${suffix}.pdf`) &&
      String(vehicleTab1.data).includes("data-vehicle-document-library") &&
      String(vehicleTab1.data).includes(`Vehicle Supporting ${suffix}.pdf`),
    `${library1.status}/${vehicleTab1.status}`,
  );

  // 3-5. Upload from title transaction; confirm both places.
  const txUpload = await upload(admin, { entityType: "title_transaction", entityId: tx1.id, category: "bmv_application", documentType: "bmv_application" }, `BMV Application ${suffix}.pdf`, "application/pdf", pdf);
  const txDoc = txUpload.data?.attachment;
  if (txDoc?.id) cleanup.attachmentIds.push(txDoc.id);
  const libraryAfterTx = await req(admin, `/api/vehicles/${vehicle.id}/documents`);
  const txPage1 = await req(admin, `/vehicles/${vehicle.id}?tab=title-transactions&tx=${tx1.id}`);
  check(
    "3. Upload a document from a title transaction",
    txUpload.status === 201 && Boolean(txDoc?.id) && txDoc.entity_type === "title_transaction" && txDoc.entity_id === tx1.id && txDoc.vehicle_id === vehicle.id,
    `${txUpload.status} ${JSON.stringify(txUpload.data).slice(0, 300)}`,
  );
  check(
    "4. Transaction upload automatically appears in the vehicle document library",
    (libraryAfterTx.data?.documents ?? []).some((doc) => doc.id === txDoc.id),
    JSON.stringify((libraryAfterTx.data?.documents ?? []).map((doc) => doc.original_filename)),
  );
  check(
    "5. Transaction upload appears in its transaction Documents tab",
    txPage1.status === 200 &&
      between(String(txPage1.data), 'data-transaction-documents="1"', 'data-shared-vehicle-documents="1"').includes(`BMV Application ${suffix}.pdf`) &&
      String(txPage1.data).includes('data-shared-vehicle-documents="1"'),
    `${txPage1.status}`,
  );

  // 6-7. Link existing vehicle document to transaction without another physical file.
  const countBeforeLink = await activeAttachmentCountForVehicle(vehicle.id);
  const link = await req(admin, `/api/attachments/${vehicleDoc.id}/links`, "POST", { titleTransactionId: tx1.id });
  const countAfterLink = await activeAttachmentCountForVehicle(vehicle.id);
  const libraryAfterLink = await req(admin, `/api/vehicles/${vehicle.id}/documents`);
  const linkedDoc = (libraryAfterLink.data?.documents ?? []).find((doc) => doc.id === vehicleDoc.id);
  const txPageLinked = await req(admin, `/vehicles/${vehicle.id}?tab=title-transactions&tx=${tx1.id}`);
  check(
    "6. Link an existing vehicle document to a title transaction",
    link.status === 200 && link.data?.linked === true && linkedDoc?.linked_transactions?.some((entry) => entry.title_transaction_id === tx1.id),
    `${link.status} ${JSON.stringify(link.data)}`,
  );
  check(
    "7. Linking creates no duplicate attachment or physical file",
    countBeforeLink === countAfterLink &&
      (libraryAfterLink.data?.documents ?? []).filter((doc) => doc.original_filename === `Vehicle Supporting ${suffix}.pdf`).length === 1 &&
      between(String(txPageLinked.data), 'data-transaction-documents="1"', 'data-shared-vehicle-documents="1"').includes(`Vehicle Supporting ${suffix}.pdf`),
    `${countBeforeLink}/${countAfterLink}`,
  );

  // 8-10. Original Title upload and prominence.
  const originalUpload = await upload(admin, { entityType: "vehicle", entityId: vehicle.id, category: "original_title", documentType: "original_title" }, `Original Title ${suffix}.pdf`, "application/pdf", pdf);
  const original1 = originalUpload.data?.attachment;
  if (original1?.id) cleanup.attachmentIds.push(original1.id);
  const libraryOriginal = await req(admin, `/api/vehicles/${vehicle.id}/documents`);
  const overviewPage = await req(admin, `/vehicles/${vehicle.id}`);
  const txPageOriginal = await req(admin, `/vehicles/${vehicle.id}?tab=title-transactions&tx=${tx1.id}`);
  check(
    "8. Upload an Original Title",
    originalUpload.status === 201 && Boolean(original1?.id) && original1.category === "original_title" && original1.document_type === "original_title" && Number(original1.version) === 1,
    `${originalUpload.status} ${JSON.stringify(originalUpload.data).slice(0, 300)}`,
  );
  check(
    "9. Original Title is categorized immediately and is the current original title in the library",
    libraryOriginal.data?.current_original_title?.id === original1.id &&
      String(vehicleTab1.data).includes('data-upload-category') &&
      String(vehicleTab1.data).includes("Original Title"),
    JSON.stringify(libraryOriginal.data?.current_original_title),
  );
  check(
    "10. Original Title appears prominently on the vehicle overview and as a related shared vehicle document",
    overviewPage.status === 200 &&
      String(overviewPage.data).includes('data-original-title-section="1"') &&
      String(overviewPage.data).includes(`Original Title ${suffix}.pdf`) &&
      String(overviewPage.data).includes("Scan uploaded — physical receipt pending") &&
      String(overviewPage.data).includes("Physical receipt date") &&
      between(String(txPageOriginal.data), 'data-shared-vehicle-documents="1"', "</section>").includes(`Original Title ${suffix}.pdf`),
    `${overviewPage.status}/${txPageOriginal.status}`,
  );

  // 11-12. Replace original title; previous version remains accessible.
  // Use dedicated replace endpoint against the current original title.
  const replaceForm = new FormData();
  replaceForm.set("category", "original_title");
  replaceForm.set("file", new Blob([Buffer.concat([pdf, Buffer.from("% replacement\n")])], { type: "application/pdf" }), `Original Title v2 ${suffix}.pdf`);
  const replace = await req(admin, `/api/attachments/${original1.id}/replace`, "POST", replaceForm, true);
  const original2 = replace.data?.attachment;
  if (original2?.id) cleanup.attachmentIds.push(original2.id);
  const oldDetails = await req(admin, `/api/attachments/${original1.id}`);
  const newDetails = await req(admin, `/api/attachments/${original2?.id}`);
  const oldFile = await req(admin, `/api/attachments/${original1.id}/file`);
  const libraryAfterReplace = await req(admin, `/api/vehicles/${vehicle.id}/documents`);
  check(
    "11. Replace an Original Title creates a new current version",
    replace.status === 201 && Boolean(original2?.id) && original2.id !== original1.id && original2.category === "original_title" && Number(original2.version) === 2 && libraryAfterReplace.data?.current_original_title?.id === original2.id,
    `${replace.status} ${JSON.stringify(replace.data).slice(0, 300)}`,
  );
  check(
    "12. Previous original title version remains accessible and is marked replaced",
    oldDetails.status === 200 &&
      Boolean(oldDetails.data?.attachment?.superseded_at) &&
      oldDetails.data?.has_replacement_versions === true &&
      newDetails.data?.is_current_original_title === true &&
      newDetails.data?.has_previous_versions === true &&
      oldFile.status === 200 &&
      (libraryAfterReplace.data?.original_title_history ?? []).some((doc) => doc.id === original1.id && doc.status === "replaced"),
    `${oldDetails.status}/${oldFile.status}/${(libraryAfterReplace.data?.original_title_history ?? []).length}`,
  );

  // 13. Change category and confirm history.
  const patchForm = new FormData();
  patchForm.set("category", "vin_inspection");
  patchForm.set("document_notes", "Renamed to inspection category by QA");
  const categoryChange = await req(admin, `/api/attachments/${vehicleDoc.id}`, "PATCH", patchForm, true);
  const categoryHistory = await req(admin, `/api/attachments/${vehicleDoc.id}`);
  check(
    "13. Change a document category and record the change in history",
    categoryChange.status === 200 &&
      categoryChange.data?.attachment?.category === "vin_inspection" &&
      (categoryHistory.data?.history ?? []).some((entry) => entry.action === "updated" && entry.details?.category?.from === "supporting_document" && entry.details?.category?.to === "vin_inspection"),
    `${categoryChange.status} ${JSON.stringify(categoryHistory.data?.history ?? []).slice(0, 300)}`,
  );

  // 14-15. Search and category filter.
  const nameSearch = await req(admin, `/api/search?q=${encodeURIComponent(`Vehicle Supporting ${suffix}`)}`);
  const docGroup = (nameSearch.data?.groups ?? []).find((group) => group.key === "documents");
  check(
    "14. Global search finds a document by name and opens the vehicle library without a private file URL",
    nameSearch.status === 200 &&
      (docGroup?.results ?? []).some((row) => row.id === vehicleDoc.id && row.href === `/vehicles/${vehicle.id}?tab=documents#document-${vehicleDoc.id}`) &&
      !JSON.stringify(nameSearch.data).includes("vip-motors/attachments") &&
      !JSON.stringify(nameSearch.data).includes("/api/attachments"),
    JSON.stringify(docGroup?.results ?? []).slice(0, 300),
  );
  const filterOriginal = await req(admin, `/api/vehicles/${vehicle.id}/documents?filter=original_title`);
  const filterSupporting = await req(admin, `/api/vehicles/${vehicle.id}/documents?filter=supporting_documents`);
  const filterSearch = await req(admin, `/api/vehicles/${vehicle.id}/documents?search=${encodeURIComponent(`Original Title v2 ${suffix}`)}`);
  check(
    "15. Document library filters by category and searches by name",
    filterOriginal.status === 200 &&
      (filterOriginal.data?.documents ?? []).length >= 2 &&
      (filterOriginal.data?.documents ?? []).every((doc) => doc.category === "original_title" || doc.document_type === "original_title") &&
      (filterSupporting.data?.documents ?? []).some((doc) => doc.id === vehicleDoc.id) &&
      (filterSupporting.data?.documents ?? []).every((doc) => !(doc.category === "original_title" || doc.document_type === "original_title")) &&
      (filterSearch.data?.documents ?? []).length === 1 &&
      filterSearch.data.documents[0].id === original2.id &&
      String(vehicleTab1.data).includes(`data-document-filter="original_title"`),
    `${filterOriginal.data?.documents?.length}/${filterSupporting.data?.documents?.length}/${filterSearch.data?.documents?.length}`,
  );

  // 16-17. Unlink shared document from transaction; vehicle library keeps it.
  const unlink = await req(admin, `/api/attachments/${vehicleDoc.id}?transactionId=${tx1.id}`, "DELETE");
  const afterUnlinkDetails = await req(admin, `/api/attachments/${vehicleDoc.id}`);
  const libraryAfterUnlink = await req(admin, `/api/vehicles/${vehicle.id}/documents`);
  const txPageUnlinked = await req(admin, `/vehicles/${vehicle.id}?tab=title-transactions&tx=${tx1.id}`);
  check(
    "16. Unlink a shared document from a title transaction",
    unlink.status === 200 && unlink.data?.unlinked === true && afterUnlinkDetails.status === 200 &&
      (afterUnlinkDetails.data?.linked_transactions ?? []).length === 0 &&
      (afterUnlinkDetails.data?.history ?? []).some((entry) => entry.action === "transaction_unlinked"),
    `${unlink.status} ${JSON.stringify(unlink.data)}`,
  );
  check(
    "17. Unlinked document remains in the vehicle library and no longer appears in transaction documents",
    (libraryAfterUnlink.data?.documents ?? []).some((doc) => doc.id === vehicleDoc.id) &&
      !between(String(txPageUnlinked.data), 'data-transaction-documents="1"', 'data-shared-vehicle-documents="1"').includes(`Vehicle Supporting ${suffix}.pdf`),
    JSON.stringify((libraryAfterUnlink.data?.documents ?? []).map((doc) => doc.id)),
  );

  // 18. Deletion safeguards and archive history.
  const preview = await req(admin, `/api/attachments/${original2.id}`);
  const employeeDelete = await req(employee, `/api/attachments/${original2.id}`, "DELETE");
  const deleteOriginal = await req(admin, `/api/attachments/${original2.id}`, "DELETE");
  const archivedRow = await one("SELECT deleted_at FROM attachments WHERE id = $1", [original2.id]);
  const archivedHistory = await one("SELECT COUNT(*)::int AS n FROM attachment_history WHERE attachment_id = $1 AND action = 'archived'", [original2.id]);
  const previousStillThere = await req(admin, `/api/attachments/${original1.id}/file`);
  check(
    "18. Deletion safeguards expose associations and replacement history, block unauthorized delete, and archive with history",
    preview.status === 200 &&
      preview.data?.is_current_original_title === true &&
      preview.data?.has_previous_versions === true &&
      preview.data?.has_replacement_versions === false &&
      employeeDelete.status === 403 &&
      deleteOriginal.status === 200 &&
      Boolean(archivedRow?.deleted_at) &&
      archivedHistory.n === 1 &&
      previousStillThere.status === 200,
    `${preview.status}/${employeeDelete.status}/${deleteOriginal.status} ${JSON.stringify(archivedRow)}`,
  );

  // 19. Permissions.
  const unauthLibrary = await req(null, `/api/vehicles/${vehicle.id}/documents`);
  const employeeLibrary = await req(employee, `/api/vehicles/${vehicle.id}/documents`);
  const employeeUpload = await upload(employee, { entityType: "vehicle", entityId: vehicle.id, category: "supporting_document" }, `Forbidden ${suffix}.pdf`);
  const employeeFile = await req(employee, `/api/attachments/${txDoc.id}/file`);
  const employeeDetails = await req(employee, `/api/attachments/${txDoc.id}`);
  check(
    "19. Document permissions enforce sign-in, documents permission and location/file access",
    unauthLibrary.status === 401 &&
      employeeLibrary.status === 403 &&
      employeeUpload.status === 403 &&
      employeeFile.status === 403 &&
      employeeDetails.status === 403,
    `${unauthLibrary.status}/${employeeLibrary.status}/${employeeUpload.status}/${employeeFile.status}/${employeeDetails.status}`,
  );

  // 20. PDF preview and download headers.
  const previewPdf = await req(admin, `/api/attachments/${txDoc.id}/file`);
  const downloadPdf = await req(admin, `/api/attachments/${txDoc.id}/file?download=1`);
  check(
    "20. PDF preview is inline and PDF download is an attachment with private cache headers",
    previewPdf.status === 200 &&
      String(previewPdf.headers.get("content-type")).includes("application/pdf") &&
      String(previewPdf.headers.get("content-disposition")).startsWith("inline") &&
      downloadPdf.status === 200 &&
      String(downloadPdf.headers.get("content-disposition")).startsWith("attachment") &&
      String(previewPdf.headers.get("cache-control")).includes("private"),
    `${previewPdf.status}/${downloadPdf.status} ${previewPdf.headers.get("content-disposition")}`,
  );

  // 21. Mobile upload and camera markup plus image upload support.
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
  const imageUpload = await upload(admin, { entityType: "vehicle", entityId: vehicle.id, category: "supporting_document", documentType: "supporting_document" }, `Mobile Photo ${suffix}.png`, "image/png", png);
  if (imageUpload.data?.attachment?.id) cleanup.attachmentIds.push(imageUpload.data.attachment.id);
  const vehicleDocsPage = await req(admin, `/vehicles/${vehicle.id}?tab=documents`);
  const txDocsPage = await req(admin, `/vehicles/${vehicle.id}?tab=title-transactions&tx=${tx1.id}`);
  check(
    "21. Mobile camera capture, file upload and image upload are supported",
    imageUpload.status === 201 &&
      String(vehicleDocsPage.data).includes('capture="environment"') &&
      String(vehicleDocsPage.data).includes('accept="image/*"') &&
      String(vehicleDocsPage.data).includes("sm:grid-cols") &&
      String(txDocsPage.data).includes('capture="environment"') &&
      String(txDocsPage.data).includes("data-transaction-doc-upload"),
    `${imageUpload.status}`,
  );

  // 22. Existing legacy document and previous original title remain accessible.
  const legacyFile = await req(admin, `/api/attachments/${legacyId}/file`);
  const libraryLegacy = await req(admin, `/api/vehicles/${vehicle.id}/documents`);
  check(
    "22. Existing legacy documents and history remain accessible after the new library is used",
    legacyFile.status === 200 &&
      (libraryLegacy.data?.documents ?? []).some((doc) => doc.id === legacyId) &&
      (libraryLegacy.data?.documents ?? []).some((doc) => doc.id === original1.id && doc.status === "replaced") &&
      oldFile.status === 200,
    `${legacyFile.status}`,
  );

  // 23. Existing title-processing workspace and transaction APIs still render.
  const txWorkspacePage = await req(admin, `/vehicles/${vehicle.id}?tab=title-transactions&tx=${tx1.id}`);
  const txWorkspaceApi = await req(admin, `/api/vehicles/${vehicle.id}/title-operations`);
  check(
    "23. Title transaction workspace and title-operations API remain functional",
    txWorkspacePage.status === 200 &&
      String(txWorkspacePage.data).includes("data-transaction-workspace") &&
      String(txWorkspacePage.data).includes("A. Transaction Documents") &&
      String(txWorkspacePage.data).includes("B. Shared Vehicle Documents") &&
      txWorkspaceApi.status === 200,
    `${txWorkspacePage.status}/${txWorkspaceApi.status}`,
  );

  console.log(`\n${results.filter((result) => result.pass).length}/${results.length} document checks passed.`);
  if (results.some((result) => !result.pass)) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error("QA error:", error);
  process.exitCode = 1;
} finally {
  await cleanupFixtures();
  await pool.end();
}
