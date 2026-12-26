/**
 * VIP Motors — Original Title Receipt Status Sync QA.
 *
 * Reproduces: Documents Needed vehicle + completed Other (non-BMV) transaction
 * + Original Title PDF uploaded through transaction documents. Verifies scan vs
 * physical receipt, status/next-action sync, vehicle overview, duplicates,
 * location independence, completed transaction preservation and other entry points.
 *
 * Requires the built app on BASE_URL and the migrated QA DATABASE_URL.
 * All fixtures are synthetic and cleaned up at the end.
 */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const STORAGE_DIR = process.env.LOCAL_FILE_STORAGE_DIR || "/tmp/vip-files";

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const results = [];
const seeded = {
  vehicleIds: [],
  titleRecordIds: [],
  transactionIds: [],
  requirementIds: [],
  workflowIds: [],
  attachmentIds: [],
  attachmentPaths: [],
};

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

async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}
async function many(sql, params = []) {
  return (await pool.query(sql, params)).rows;
}

function dateOnly(value) {
  if (!value) return "";
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function pdf(name, label) {
  return {
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from(`%PDF-1.4\n% VIP QA ${label}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`),
  };
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");

    const vehicleIds = seeded.vehicleIds;
    const attachmentRows = await client.query(
      `SELECT id, storage_path FROM attachments
        WHERE vehicle_id = ANY($1::uuid[])
           OR (entity_type = 'vehicle' AND entity_id = ANY($1::uuid[]))
           OR (entity_type = 'title_record' AND entity_id = ANY($2::uuid[]))
           OR (entity_type = 'title_transaction' AND entity_id = ANY($3::uuid[]))`,
      [vehicleIds, seeded.titleRecordIds, seeded.transactionIds],
    );
    const allPaths = new Set(seeded.attachmentPaths);
    for (const row of attachmentRows.rows) {
      if (row.storage_path) allPaths.add(row.storage_path);
    }
    if (attachmentRows.rows.length) {
      await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [attachmentRows.rows.map((row) => row.id)]);
    }
    if (seeded.workflowIds.length) {
      const reqs = await client.query("SELECT id FROM bmv_workflow_requirements WHERE workflow_id = ANY($1::uuid[])", [seeded.workflowIds]);
      const reqIds = reqs.rows.map((row) => row.id);
      if (reqIds.length) {
        const wfAtt = await client.query("SELECT id, storage_path FROM attachments WHERE entity_type = 'bmv_requirement' AND entity_id = ANY($1::uuid[])", [reqIds]);
        for (const row of wfAtt.rows) {
          if (row.storage_path) allPaths.add(row.storage_path);
          await client.query("DELETE FROM attachments WHERE id = $1", [row.id]);
        }
      }
      await client.query("DELETE FROM bmv_workflows WHERE id = ANY($1::uuid[])", [seeded.workflowIds]);
    }
    if (vehicleIds.length) {
      await client.query("DELETE FROM title_exception_events WHERE exception_id IN (SELECT id FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[]))", [vehicleIds]);
      await client.query("DELETE FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_document_overrides WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_movements WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_processing_history WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vehicleIds]);
    }
    if (seeded.requirementIds.length) {
      await client.query("DELETE FROM title_document_requirements WHERE id = ANY($1::uuid[])", [seeded.requirementIds]);
    }
    await client.query("COMMIT");
    for (const storagePath of allPaths) {
      try { fs.rmSync(path.join(STORAGE_DIR, storagePath), { force: true }); } catch { /* ignore */ }
    }
    console.log("Cleanup complete.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup warning:", error.message);
  } finally {
    client.release();
  }
}

let exitCode = 0;

try {
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  const adminLogin = await login(ADMIN_EMAIL);
  must("QA admin login works", adminLogin.status === 200 && Boolean(adminLogin.cookie), `${adminLogin.status}`);
  const cookie = adminLogin.cookie;
  const admin = await one("SELECT id, name FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const location = await one("SELECT id, name FROM locations WHERE is_dealership = true AND active = true ORDER BY name LIMIT 1");
  must("Dealership location available", Boolean(location?.id));

  const suffix = Date.now().toString(36).toUpperCase();
  const receiptDate = "2026-12-24";

  const requirement = await one(
    `INSERT INTO title_document_requirements (state_code, transaction_type, name, description, required, active, display_order)
     VALUES ('ALL', NULL, 'Original Title', 'Original paper title', true, true, 10)
     RETURNING id`,
  );
  seeded.requirementIds.push(requirement.id);

  async function seedVehicle(label, processingStatus = "awaiting_original_title") {
    const vin = `QAOT${label}${suffix}`.replace(/[IOQ]/g, "0").slice(0, 17).padEnd(17, "0");
    const vehicle = await one(
      `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, vehicle_location, dealership_location_id, vehicle_location_id)
       VALUES ($1, 2021, 'QA', $2, 'in_inventory', $3, $3, $4, $4) RETURNING id, vin`,
      [vin, `ORIGINTITLE ${label}`, location.name, location.id],
    );
    seeded.vehicleIds.push(vehicle.id);
    const title = await one(
      `INSERT INTO title_records
         (vehicle_id, title_status, title_state, title_holder, title_location, title_location_id, deal_number, processing_status,
          assigned_employee_id, title_transaction_type, physical_location, physical_location_verified)
       VALUES ($1, 'waiting_to_receive', 'IN', 'QA HOLDER', $2, $3, $4, $5, $6, NULL, NULL, false)
       RETURNING id`,
      [vehicle.id, location.name, location.id, `QA-OT-${label}-${suffix}`, processingStatus, admin.id],
    );
    seeded.titleRecordIds.push(title.id);
    return { vehicle, title };
  }

  // ------------------------------------------------------------ scenario A: exact reported bug
  const scenario = await seedVehicle("TX");
  const transaction = await one(
    `INSERT INTO title_transactions
       (vehicle_id, transaction_type, transaction_date, notes, created_by, title_transaction_type, processing_status,
        completed_at, completed_by, dealership_location_id)
     VALUES ($1, 'other', CURRENT_DATE, 'QA completed Other (non-BMV) transaction', $2, 'other_title_transaction', 'completed', now(), $2, $3)
     RETURNING id, processing_status, completed_at, title_transaction_type`,
    [scenario.vehicle.id, admin.id, location.id],
  );
  seeded.transactionIds.push(transaction.id);
  const completedAtBefore = transaction.completed_at;

  let bundle = (await req(cookie, "GET", `/api/vehicles/${scenario.vehicle.id}/title-operations`)).data;
  check("Before upload: vehicle title status is Documents Needed (awaiting_original_title)", bundle.vehicle.processing_status === "awaiting_original_title", bundle.vehicle.processing_status);
  check("Before upload: next action is Obtain original title", bundle.next_action?.action === "Obtain original title", JSON.stringify(bundle.next_action));
  check("Before upload: completed Other transaction exists and is completed", transaction.title_transaction_type === "other_title_transaction" && transaction.processing_status === "completed" && Boolean(completedAtBefore));

  // Upload Original Title PDF through the transaction Documents tab endpoint (scan only).
  const upload = await form(cookie, "/api/attachments", {
    entityType: "title_transaction",
    entityId: transaction.id,
    category: "original_title",
    documentType: "original_title",
  }, [{ field: "file", ...pdf("A015878 Title.pdf", "scenario-a") }]);
  must("Upload Original Title PDF through transaction documents succeeds", upload.status === 201 && Boolean(upload.data.attachment?.id), `${upload.status} ${upload.text.slice(0, 300)}`);
  const attachmentId = upload.data.attachment.id;
  seeded.attachmentIds.push(attachmentId);
  const attachmentRow = await one("SELECT * FROM attachments WHERE id = $1", [attachmentId]);
  seeded.attachmentPaths.push(attachmentRow.storage_path);

  check("1. Document is visible in the transaction", (await req(cookie, "GET", `/api/vehicles/${scenario.vehicle.id}/transactions`)).data.transactions?.some((tx) => tx.id === transaction.id && (tx.attachments ?? []).some((file) => file.id === attachmentId)));
  check("2. Document is associated with the vehicle", attachmentRow.vehicle_id === scenario.vehicle.id, `vehicle_id=${attachmentRow.vehicle_id}`);
  check("3. Document is recognized as Original Title", attachmentRow.category === "original_title" && attachmentRow.document_type === "original_title", `${attachmentRow.category}/${attachmentRow.document_type}`);

  const libraryAfterScan = (await req(cookie, "GET", `/api/vehicles/${scenario.vehicle.id}/documents`)).data;
  check("3b. Vehicle document library current original title is the uploaded document", libraryAfterScan.current_original_title?.id === attachmentId, JSON.stringify(libraryAfterScan.current_original_title?.id));
  let titleRow = await one("SELECT * FROM title_records WHERE id = $1", [scenario.title.id]);
  check("Upload of scan does not auto-confirm physical receipt", titleRow.original_title_received === false && titleRow.original_title_receipt_date === null && titleRow.original_title_received_by === null, JSON.stringify({ received: titleRow.original_title_received, date: titleRow.original_title_receipt_date }));

  bundle = (await req(cookie, "GET", `/api/vehicles/${scenario.vehicle.id}/title-operations`)).data;
  check("4a. Scan exists: next action asks to confirm physical receipt", bundle.next_action?.action === "Original title scan uploaded — confirm physical receipt", JSON.stringify(bundle.next_action));
  check("4b. Scan exists: original title requirement is satisfied by document category", bundle.checklist?.items?.find((item) => item.name === "Original Title")?.satisfied === true, JSON.stringify(bundle.checklist?.items));
  check("4c. Scan exists: processing status stays pending (not falsely received)", bundle.vehicle.processing_status === "awaiting_original_title" && !bundle.vehicle.original_title_received);

  const pageScan = await req(cookie, "GET", `/vehicles/${scenario.vehicle.id}?tab=overview`);
  check("4d. Vehicle overview shows scan uploaded / physical receipt pending prompt", pageScan.status === 200 && pageScan.text.includes('data-original-title-confirm-prompt="1"') && pageScan.text.includes("Scan uploaded — physical receipt pending"));

  // Explicit physical receipt confirmation for the already uploaded scan.
  const confirm = await req(cookie, "POST", `/api/vehicles/${scenario.vehicle.id}/original-title/receipt`, {
    attachmentId,
    receiptDate,
  });
  must("4e. Physical receipt can be explicitly confirmed", confirm.status === 200 && confirm.data.original_title_receipt?.original_title_received === true, `${confirm.status} ${confirm.text.slice(0, 300)}`);
  const receipt = confirm.data.original_title_receipt;
  check("Physical receipt records date and confirming user", receipt.original_title_receipt_date === receiptDate && receipt.original_title_received_by === admin.id && receipt.original_title_received_by_name === admin.name, JSON.stringify(receipt));

  titleRow = await one("SELECT * FROM title_records WHERE id = $1", [scenario.title.id]);
  check("Receipt fields persisted on title record", titleRow.original_title_received === true && dateOnly(titleRow.original_title_receipt_date) === receiptDate, JSON.stringify({ received: titleRow.original_title_received, date: titleRow.original_title_receipt_date }));
  check("Receipt links title record to original title attachment", titleRow.original_title_attachment_id === attachmentId);
  check("Processing status advances to title_received and legacy status to in_house", titleRow.processing_status === "title_received" && titleRow.title_status === "in_house", `${titleRow.processing_status}/${titleRow.title_status}`);
  const history = await many("SELECT * FROM title_processing_history WHERE vehicle_id = $1 AND to_status = 'title_received' ORDER BY changed_at DESC", [scenario.vehicle.id]);
  check("Processing history records receipt confirmation", history.some((row) => row.from_status === "awaiting_original_title" && String(row.note ?? "").includes("Original title physical receipt confirmed")), JSON.stringify(history));

  bundle = (await req(cookie, "GET", `/api/vehicles/${scenario.vehicle.id}/title-operations`)).data;
  check("5. Vehicle overview data updates: receipt confirmed and status Title Received", bundle.vehicle.original_title_received === true && bundle.vehicle.processing_status === "title_received", JSON.stringify({ received: bundle.vehicle.original_title_received, status: bundle.vehicle.processing_status }));
  check("6. Next required action recalculates and removes Obtain original title", bundle.next_action?.action === "Verify physical title location" && !bundle.next_actions.includes("Obtain original title") && !JSON.stringify(bundle.next_action).includes("Obtain original title"), JSON.stringify(bundle.next_action));

  const pageAfter = await req(cookie, "GET", `/vehicles/${scenario.vehicle.id}?tab=overview`);
  const summaryStart = pageAfter.text.indexOf('data-title-summary="1"');
  const activeTxStart = summaryStart >= 0 ? pageAfter.text.indexOf('data-active-transactions', summaryStart) : -1;
  const summaryHtml = summaryStart >= 0 ? pageAfter.text.slice(summaryStart, activeTxStart > summaryStart ? activeTxStart : summaryStart + 14000) : "";
  const docsNeededIndex = summaryHtml.indexOf("Documents Needed");
  check("5b. Vehicle page Current Title Summary shows Ready for BMV (title_received), not Documents Needed", pageAfter.status === 200 && summaryHtml.includes("Ready for BMV") && docsNeededIndex === -1 && !pageAfter.text.includes('data-original-title-confirm-prompt="1"'), `readyForBmv=${summaryHtml.includes("Ready for BMV")} docsNeededIndex=${docsNeededIndex} confirmPrompt=${pageAfter.text.includes('data-original-title-confirm-prompt="1"')}`);
  check("4f. Vehicle page Current Title Summary shows receipt date, recorded by, location, custodian and verification separately", summaryHtml.includes("12/24/2026") && summaryHtml.includes(admin.name) && summaryHtml.includes("Original Title") && summaryHtml.includes("Verification state") && summaryHtml.includes('data-original-title-location-warning="1"'), `summary fields missing preview=${summaryHtml.slice(0, 900).replace(/\s+/g, " ")}`);
  check("7. Document remains visible in both vehicle library and transaction", libraryAfterScanCurrent((await req(cookie, "GET", `/api/vehicles/${scenario.vehicle.id}/documents`)).data, attachmentId) && (await req(cookie, "GET", `/api/vehicles/${scenario.vehicle.id}/transactions`)).data.transactions?.some((tx) => tx.id === transaction.id && (tx.attachments ?? []).some((file) => file.id === attachmentId)));

  // Duplicate prevention: upload the same file to the same transaction again.
  const dup = await form(cookie, "/api/attachments", {
    entityType: "title_transaction",
    entityId: transaction.id,
    category: "original_title",
    documentType: "original_title",
  }, [{ field: "file", ...pdf("A015878 Title.pdf", "scenario-a") }]);
  check("8a. Identical original title upload reuses existing document (no duplicate)", dup.status === 201 && dup.data.attachment?.id === attachmentId, `${dup.status} ${JSON.stringify(dup.data.attachment?.id)} vs ${attachmentId}`);
  const originalCount = await one(
    "SELECT count(*)::int AS count FROM attachments WHERE vehicle_id = $1 AND deleted_at IS NULL AND (category = 'original_title' OR document_type = 'original_title')",
    [scenario.vehicle.id],
  );
  const titleCount = await one("SELECT count(*)::int AS count FROM title_records WHERE vehicle_id = $1", [scenario.vehicle.id]);
  check("8b. No duplicate original title row or title record created", originalCount.count === 1 && titleCount.count === 1, JSON.stringify({ originalCount, titleCount }));

  check("9. Physical location verification remains independent (still unverified, no location set)", titleRow.physical_location_verified === false && titleRow.physical_location === null && titleRow.physical_location_verified_at === null, JSON.stringify({ location: titleRow.physical_location, verified: titleRow.physical_location_verified }));

  const txAfter = await one("SELECT processing_status, completed_at, completed_by, title_transaction_type FROM title_transactions WHERE id = $1", [transaction.id]);
  check("10. Completed Other transaction status and completion data are preserved", txAfter.processing_status === "completed" && String(txAfter.completed_at) === String(completedAtBefore) && txAfter.completed_by === admin.id && txAfter.title_transaction_type === "other_title_transaction", JSON.stringify(txAfter));
  const vehicleRow = await one("SELECT status, deleted_at FROM vehicles WHERE id = $1", [scenario.vehicle.id]);
  check("10b. Receiving the title does not change vehicle ownership/status", vehicleRow.status === "in_inventory" && vehicleRow.deleted_at === null, JSON.stringify(vehicleRow));

  // Remaining requirements recalculate after receipt confirmation.
  const poaRequirement = await one(
    `INSERT INTO title_document_requirements (state_code, transaction_type, name, description, required, active, display_order)
     VALUES ('ALL', NULL, 'Power of Attorney', 'Signed POA', true, true, 20)
     RETURNING id`,
  );
  seeded.requirementIds.push(poaRequirement.id);
  bundle = (await req(cookie, "GET", `/api/vehicles/${scenario.vehicle.id}/title-operations`)).data;
  check("6b. Other required documents remain and recalculate next action", bundle.next_action?.action === "Obtain POA" && !bundle.next_action.action.includes("original title") && bundle.outstanding_required_documents.includes("Power of Attorney") && !bundle.outstanding_required_documents.includes("Original Title"), JSON.stringify({ action: bundle.next_action?.action, missing: bundle.outstanding_required_documents }));
  check("6c. Unknown physical location warning remains separate after receipt confirmation", bundle.next_actions.includes("Verify physical title location") && bundle.vehicle.physical_location_verified === false, JSON.stringify({ nextActions: bundle.next_actions, blocker: bundle.next_action?.blocker }));
  await pool.query("DELETE FROM title_document_requirements WHERE id = $1", [poaRequirement.id]);
  seeded.requirementIds = seeded.requirementIds.filter((id) => id !== poaRequirement.id);

  // ------------------------------------------------------------ scenario B: vehicle Documents tab upload with receipt confirmed
  const vehicleDocScenario = await seedVehicle("VD");
  const vehicleDocUpload = await form(cookie, "/api/attachments", {
    entityType: "vehicle",
    entityId: vehicleDocScenario.vehicle.id,
    category: "original_title",
    documentType: "original_title",
    physicalReceiptConfirmed: "1",
    physicalReceiptDate: receiptDate,
  }, [{ field: "file", ...pdf("A015879 Vehicle Title.pdf", "scenario-b") }]);
  must("Vehicle Documents tab original title upload succeeds", vehicleDocUpload.status === 201 && Boolean(vehicleDocUpload.data.attachment?.id), `${vehicleDocUpload.status} ${vehicleDocUpload.text.slice(0, 300)}`);
  const vehicleDocAttachmentId = vehicleDocUpload.data.attachment.id;
  seeded.attachmentIds.push(vehicleDocAttachmentId);
  const vehicleDocAttRow = await one("SELECT * FROM attachments WHERE id = $1", [vehicleDocAttachmentId]);
  seeded.attachmentPaths.push(vehicleDocAttRow.storage_path);

  const vehicleDocTitle = await one("SELECT * FROM title_records WHERE id = $1", [vehicleDocScenario.title.id]);
  const vehicleDocBundle = (await req(cookie, "GET", `/api/vehicles/${vehicleDocScenario.vehicle.id}/title-operations`)).data;
  check("Vehicle Documents tab: upload is associated with vehicle and recognized as Original Title", vehicleDocAttRow.vehicle_id === vehicleDocScenario.vehicle.id && vehicleDocAttRow.category === "original_title");
  check("Vehicle Documents tab: explicit receipt confirmation updates title record without a second upload", vehicleDocTitle.original_title_received === true && dateOnly(vehicleDocTitle.original_title_receipt_date) === receiptDate && vehicleDocTitle.original_title_attachment_id === vehicleDocAttachmentId, JSON.stringify({ received: vehicleDocTitle.original_title_received, date: vehicleDocTitle.original_title_receipt_date, attachment: vehicleDocTitle.original_title_attachment_id }));
  check("Vehicle Documents tab: status and next action update consistently", vehicleDocBundle.vehicle.processing_status === "title_received" && vehicleDocBundle.next_action?.action === "Verify physical title location" && !vehicleDocBundle.next_actions.includes("Obtain original title"), JSON.stringify({ status: vehicleDocBundle.vehicle.processing_status, next: vehicleDocBundle.next_action }));
  const vehicleDocLibrary = (await req(cookie, "GET", `/api/vehicles/${vehicleDocScenario.vehicle.id}/documents`)).data;
  check("Vehicle Documents tab: document appears in vehicle library as current original title", vehicleDocLibrary.current_original_title?.id === vehicleDocAttachmentId && libraryAfterScanCurrent(vehicleDocLibrary, vehicleDocAttachmentId));

  // ------------------------------------------------------------ scenario C: BMV workflow original title requirement
  const bmvScenario = await seedVehicle("BMV");
  const workflow = await one(
    `INSERT INTO bmv_workflows
       (workflow_number, state_code, transaction_type, template_name, vehicle_id, vin, start_date, status, created_by)
     VALUES ($1, 'IN', 'other_title_transaction', 'QA Original Title Workflow', $2, $3, CURRENT_DATE, 'in_progress', $4)
     RETURNING id`,
    [`QA-OT-WF-${suffix}`, bmvScenario.vehicle.id, bmvScenario.vehicle.vin, admin.id],
  );
  seeded.workflowIds.push(workflow.id);
  const workflowRequirement = await one(
    `INSERT INTO bmv_workflow_requirements (workflow_id, name, description, required, display_order)
     VALUES ($1, 'Original Title', 'Original title for BMV workflow', true, 1) RETURNING id`,
    [workflow.id],
  );
  const bmvUpload = await form(cookie, `/api/bmv/workflows/${workflow.id}/requirements/${workflowRequirement.id}/documents`, {
    physicalReceiptConfirmed: "1",
    physicalReceiptDate: receiptDate,
  }, [{ field: "file", ...pdf("A015880 BMV Title.pdf", "scenario-c") }]);
  must("BMV workflow Original Title upload succeeds", bmvUpload.status === 201 && Boolean(bmvUpload.data.attachment?.id), `${bmvUpload.status} ${bmvUpload.text.slice(0, 300)}`);
  const bmvAttachmentId = bmvUpload.data.attachment.id;
  seeded.attachmentIds.push(bmvAttachmentId);
  const bmvAttRow = await one("SELECT * FROM attachments WHERE id = $1", [bmvAttachmentId]);
  seeded.attachmentPaths.push(bmvAttRow.storage_path);
  const bmvTitle = await one("SELECT * FROM title_records WHERE id = $1", [bmvScenario.title.id]);
  const bmvLibrary = (await req(cookie, "GET", `/api/vehicles/${bmvScenario.vehicle.id}/documents`)).data;
  const bmvBundle = (await req(cookie, "GET", `/api/vehicles/${bmvScenario.vehicle.id}/title-operations`)).data;
  check("BMV workflow: Original Title upload uses same vehicle document and receipt source of truth", bmvAttRow.vehicle_id === bmvScenario.vehicle.id && bmvAttRow.category === "original_title" && bmvLibrary.current_original_title?.id === bmvAttachmentId && bmvTitle.original_title_received === true && bmvTitle.original_title_attachment_id === bmvAttachmentId, JSON.stringify({ att: { vehicle: bmvAttRow.vehicle_id, cat: bmvAttRow.category }, title: { received: bmvTitle.original_title_received, att: bmvTitle.original_title_attachment_id }, lib: bmvLibrary.current_original_title?.id }));
  check("BMV workflow: receipt confirmation updates vehicle status and next action consistently", bmvTitle.processing_status === "title_received" && bmvBundle.next_action?.action === "Verify physical title location" && !bmvBundle.next_actions.includes("Obtain original title"), JSON.stringify({ status: bmvTitle.processing_status, next: bmvBundle.next_action }));

  await cleanup();
  const failed = results.filter((result) => !result.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length) {
    console.log("Failed checks:");
    for (const result of failed) console.log(`- ${result.name}: ${result.detail}`);
    exitCode = 1;
  }
} catch (error) {
  console.error("QA run error:", error);
  await cleanup();
  exitCode = 1;
} finally {
  await pool.end();
}
process.exit(exitCode);

function libraryAfterScanCurrent(library, attachmentId) {
  return (library.documents ?? []).some((doc) => doc.id === attachmentId && !doc.superseded_at && doc.entity_type && doc.entity_type === doc.entity_type);
}
