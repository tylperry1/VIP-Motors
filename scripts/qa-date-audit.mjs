/**
 * Acceptance QA for the platform-wide date and timestamp audit.
 * Requires the app on BASE_URL and the migrated QA PostgreSQL DATABASE_URL.
 * All QA records are removed at the end (or in finally on failure).
 */
import pg from "pg";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "qa@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const STAFF_EMAIL = process.env.QA_STAFF_EMAIL || "staff@vipmotors.test";
const STAFF_PASSWORD = process.env.QA_STAFF_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const suffix = Date.now().toString(36);
const results = [];
const cleanup = {
  vehicleIds: [],
  titleRecordIds: [],
  transferIds: [],
  workflowId: null,
  templateId: null,
};

function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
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
  if (!response.ok) throw new Error(`Login failed for ${email}`);
  const cookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  return cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
}

async function request(cookie, method, path, body) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE_URL}${path}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const type = response.headers.get("content-type") ?? "";
  const data = type.includes("application/json") ? await response.json().catch(() => null) : await response.text();
  return { status: response.status, ok: response.ok, data };
}

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function addDays(dateIso, days) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function cleanupAll() {
  for (const id of cleanup.workflowId ? [cleanup.workflowId] : []) {
    await pool.query("DELETE FROM bmv_workflow_activities WHERE workflow_id = $1", [id]);
    await pool.query("DELETE FROM bmv_workflow_notes WHERE workflow_id = $1", [id]);
    await pool.query("DELETE FROM bmv_workflow_requirements WHERE workflow_id = $1", [id]);
    await pool.query("DELETE FROM bmv_workflows WHERE id = $1", [id]);
  }
  if (cleanup.templateId) {
    await pool.query("DELETE FROM bmv_template_requirements WHERE template_id = $1", [cleanup.templateId]);
    await pool.query("DELETE FROM bmv_workflow_templates WHERE id = $1", [cleanup.templateId]);
  }
  for (const id of cleanup.transferIds) {
    await pool.query("DELETE FROM title_completion_records WHERE transfer_id = $1", [id]);
    await pool.query("DELETE FROM title_deadline_activity_history WHERE transfer_id = $1", [id]);
    await pool.query("DELETE FROM title_deadline_payment_records WHERE transfer_id = $1", [id]);
    await pool.query("DELETE FROM title_deadline_calculations WHERE transfer_id = $1", [id]);
    await pool.query("DELETE FROM title_deadline_overrides WHERE transfer_id = $1", [id]);
    await pool.query("DELETE FROM temporary_tag_records WHERE transfer_id = $1", [id]);
    await pool.query("DELETE FROM title_transactions WHERE customer_transfer_id = $1", [id]);
    await pool.query("DELETE FROM customer_transfers WHERE id = $1", [id]);
  }
  for (const id of cleanup.vehicleIds) {
    await pool.query("DELETE FROM title_transactions WHERE vehicle_id = $1", [id]);
    await pool.query("DELETE FROM title_records WHERE vehicle_id = $1", [id]);
    await pool.query("DELETE FROM vehicles WHERE id = $1", [id]);
  }
}

async function main() {
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const adminUser = await one("SELECT id FROM users WHERE email = $1", [ADMIN_EMAIL]);
  const staff = await login(STAFF_EMAIL, STAFF_PASSWORD);
  const staffUser = await one("SELECT id FROM users WHERE email = $1", [STAFF_EMAIL]);
  const loc = await one("SELECT id, name FROM locations WHERE lower(name) = 'vip motors in' AND is_dealership = true");

  /* ------------------------------------------------ automatic creation and update timestamps */
  const contactRes = await request(admin, "POST", "/api/customers", {
    first_name: "QADate",
    last_name: `Cust${suffix}`,
    phone: `515-555-${String(Date.now()).slice(-4)}`,
    email: `qa-date-${suffix}@example.test`,
    dealership_location: loc?.name,
  });
  const createdCustomer = contactRes.data?.customer;
  check(
    "1. Creating a record captures created_at and updated_at automatically",
    contactRes.status === 201 &&
      Boolean(createdCustomer?.created_at) &&
      Boolean(createdCustomer?.updated_at) &&
      createdCustomer.created_at === createdCustomer.updated_at,
    `${contactRes.status} ${JSON.stringify(contactRes.data).slice(0, 200)}`,
  );
  await sleep(1100);
  const patchCustomer = await request(admin, "PATCH", `/api/customers/${createdCustomer?.id}`, {
    first_name: "QADate",
    last_name: `Cust${suffix}`,
    phone: `515-555-${String(Date.now()).slice(-4)}`,
    email: `qa-date-${suffix}@example.test`,
    dealership_location: loc?.name,
    notes: "QA date audit update",
  });
  const updatedCustomerRow = await one("SELECT created_at, updated_at FROM customers WHERE id = $1", [createdCustomer?.id]);
  check(
    "2. Updating a record sets updated_at later than created_at",
    patchCustomer.ok && new Date(updatedCustomerRow.updated_at) > new Date(updatedCustomerRow.created_at),
    `${patchCustomer.status} ${JSON.stringify(patchCustomer.data).slice(0, 200)}`,
  );
  await pool.query("DELETE FROM customer_activities WHERE customer_id = $1", [createdCustomer?.id]);
  await pool.query("DELETE FROM customers WHERE id = $1", [createdCustomer?.id]);
  if (createdCustomer?.contact_id) {
    await pool.query("DELETE FROM contact_roles WHERE contact_id = $1", [createdCustomer.contact_id]);
    await pool.query("DELETE FROM contact_activities WHERE contact_id = $1", [createdCustomer.contact_id]);
    await pool.query("DELETE FROM contacts WHERE id = $1", [createdCustomer.contact_id]);
  }

  /* ------------------------------------------------ shared fixture vehicle */
  const vin = `QAD${suffix.toUpperCase()}`.slice(0, 17).padEnd(17, "0");
  const vehicle = await one(
    `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, created_by)
     VALUES ($1, 2021, 'QA', $2, 'in_inventory', $3, $4, $5) RETURNING id, created_at, updated_at`,
    [vin, `Date${suffix}`, loc.name, loc.id, staffUser.id],
  );
  cleanup.vehicleIds.push(vehicle.id);
  const titleRecord = await one(
    "INSERT INTO title_records (vehicle_id, title_status, title_location, title_location_id) VALUES ($1, 'in_house', $2, $3) RETURNING id",
    [vehicle.id, loc.name, loc.id],
  );
  cleanup.titleRecordIds.push(titleRecord.id);
  const tagRule = await one(
    "SELECT id, tag_type FROM temp_tag_rules WHERE state_code = 'IN' AND active = true ORDER BY is_default DESC LIMIT 1",
  );

  /* ------------------------------------------------ transfer status milestones */
  const transferPayload = {
    vehicle_id: vehicle.id,
    customer_name: "QA Date Customer",
    customer_phone: "513-555-0100",
    current_title_state: "OH",
    destination_title_state: "OH",
    status: "needs_transfer",
    dealership_location_id: loc.id,
    assigned_employee_id: staffUser.id,
    purchase_state: "IN",
    purchase_date: todayIso(),
  };
  if (tagRule) {
    transferPayload.tag_rule_id = tagRule.id;
    transferPayload.tag_type = tagRule.tag_type;
  }
  const createTransfer = await request(admin, "POST", "/api/transfers", transferPayload);
  const t1id = createTransfer.data?.transfer?.id;
  if (t1id) cleanup.transferIds.push(t1id);
  let t1 = (await one("SELECT * FROM customer_transfers WHERE id = $1", [t1id])) ?? {};
  check(
    "3a. Creating a transfer records the requested date automatically",
    createTransfer.status === 201 && dateOnly(t1.date_requested) === todayIso() && Boolean(t1.created_at),
    `${createTransfer.status} ${JSON.stringify(createTransfer.data)} date_requested=${t1.date_requested}`,
  );
  check(
    "Historical transfer record has no invented submitted or completed date",
    t1.date_submitted === null && t1.date_completed === null,
    JSON.stringify({ submitted: t1.date_submitted, completed: t1.date_completed }),
  );

  // Calculated deadline updates when the underlying expiration input changes.
  const beforeDetail = await request(admin, "GET", `/api/transfers/${t1id}`);
  const beforeDeadline = beforeDetail.data?.transfer?.deadline ?? null;
  const newExpiration = addDays(todayIso(), 9);
  const recalc = await request(admin, "PATCH", `/api/transfers/${t1id}`, {
    ...transferPayload,
    current_title_state: t1.current_title_state,
    destination_title_state: t1.destination_title_state,
    actual_expiration_date: newExpiration,
    tag_confirmed: true,
  });
  const recalcRecord = recalc.data?.record ?? recalc.data?.deadline?.record ?? recalc.data?.deadline ?? null;
  const afterDetail = await request(admin, "GET", `/api/transfers/${t1id}`);
  const afterDeadline = afterDetail.data?.transfer?.deadline ?? null;
  check(
    "6. Calculated dates update when underlying inputs change",
    recalc.ok &&
      Boolean(afterDeadline) &&
      afterDeadline.tag_expiration_date === newExpiration &&
      (afterDeadline.target_completion_date !== beforeDeadline?.target_completion_date ||
        afterDeadline.tag_expiration_date !== beforeDeadline?.tag_expiration_date) &&
      beforeDeadline?.tag_expiration_date !== newExpiration,
    JSON.stringify({ recalc: recalc.status, before: beforeDeadline, after: afterDeadline, recalcRecord }),
  );

  await sleep(1100);
  const submittedPatch = await request(admin, "PATCH", `/api/transfers/${t1id}`, {
    vehicle_id: vehicle.id,
    status: "submitted",
    customer_name: "QA Date Customer",
    assigned_employee_id: staffUser.id,
  });
  t1 = await one("SELECT * FROM customer_transfers WHERE id = $1", [t1id]);
  check(
    "3b. Moving a transfer to Submitted records date_submitted automatically",
    submittedPatch.ok && t1.status === "submitted" && dateOnly(t1.date_submitted) === todayIso() && dateOnly(t1.date_requested) === todayIso(),
    `${submittedPatch.status} ${JSON.stringify(submittedPatch.data).slice(0, 200)} submitted=${t1.date_submitted}`,
  );
  check(
    "2b. Updating a transfer captures a newer updated_at",
    new Date(t1.updated_at) > new Date(t1.created_at),
    JSON.stringify({ created: t1.created_at, updated: t1.updated_at }),
  );

  const completedPatch = await request(admin, "PATCH", `/api/transfers/${t1id}`, {
    vehicle_id: vehicle.id,
    status: "completed",
    customer_name: "QA Date Customer",
    assigned_employee_id: staffUser.id,
  });
  t1 = await one("SELECT * FROM customer_transfers WHERE id = $1", [t1id]);
  check(
    "3c. Moving a transfer to Completed records date_completed automatically",
    completedPatch.ok && t1.status === "completed" && dateOnly(t1.date_completed) === todayIso() && dateOnly(t1.date_submitted) === todayIso(),
    `${completedPatch.status} completed=${t1.date_completed}`,
  );

  // Reopen the transfer: current milestones clear, history keeps the original events.
  const reopenPatch = await request(admin, "PATCH", `/api/transfers/${t1id}`, {
    vehicle_id: vehicle.id,
    status: "needs_transfer",
    customer_name: "QA Date Customer",
    assigned_employee_id: staffUser.id,
  });
  t1 = await one("SELECT * FROM customer_transfers WHERE id = $1", [t1id]);
  const history = await pool.query(
    "SELECT activity_type, description, metadata, created_at FROM title_deadline_activity_history WHERE transfer_id = $1 ORDER BY created_at ASC, id ASC",
    [t1id],
  );
  const submittedHistory = history.rows.find(
    (row) => row.activity_type === "submitted" && row.metadata?.date_submitted === todayIso(),
  );
  const reopenedHistory = history.rows.find(
    (row) => row.activity_type === "status_changed" && row.metadata?.previous_date_completed === todayIso(),
  );
  check(
    "4. Moving a transfer backward clears current milestones but preserves history",
    reopenPatch.ok &&
      t1.status === "needs_transfer" &&
      t1.date_submitted === null &&
      t1.date_completed === null &&
      Boolean(submittedHistory) &&
      Boolean(submittedHistory?.created_at) &&
      Boolean(reopenedHistory) &&
      Boolean((await one("SELECT id FROM title_completion_records WHERE transfer_id = $1", [t1id]))),
    JSON.stringify({ status: t1.status, submitted: t1.date_submitted, completed: t1.date_completed, hist: history.rows.length }),
  );
  const resubmitPatch = await request(admin, "PATCH", `/api/transfers/${t1id}`, {
    vehicle_id: vehicle.id,
    status: "submitted",
    customer_name: "QA Date Customer",
    assigned_employee_id: staffUser.id,
  });
  t1 = await one("SELECT * FROM customer_transfers WHERE id = $1", [t1id]);
  check(
    "Status change can occur again and records the new current milestone",
    resubmitPatch.ok && dateOnly(t1.date_submitted) === todayIso() && t1.date_completed === null,
    `${resubmitPatch.status} ${JSON.stringify(t1)}`,
  );

  /* ------------------------------------------------ completion date correction audit */
  // Use a separate vehicle: only one active transfer is allowed per vehicle.
  const vin2 = `QAC${suffix.toUpperCase()}`.slice(0, 17).padEnd(17, "0");
  const vehicle2 = await one(
    `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, created_by)
     VALUES ($1, 2021, 'QA', $2, 'in_inventory', $3, $4, $5) RETURNING id`,
    [vin2, `Correct${suffix}`, loc.name, loc.id, staffUser.id],
  );
  cleanup.vehicleIds.push(vehicle2.id);
  const titleRecord2 = await one(
    "INSERT INTO title_records (vehicle_id, title_status, title_location, title_location_id) VALUES ($1, 'in_house', $2, $3) RETURNING id",
    [vehicle2.id, loc.name, loc.id],
  );
  cleanup.titleRecordIds.push(titleRecord2.id);
  const createT2 = await request(admin, "POST", "/api/transfers", {
    ...transferPayload,
    vehicle_id: vehicle2.id,
    customer_name: "QA Date Correction",
  });
  const t2id = createT2.data?.transfer?.id;
  if (t2id) cleanup.transferIds.push(t2id);
  const completeFirst = await request(staff, "POST", `/api/transfers/${t2id}/complete`, {
    completion_date: todayIso(),
    completed_by_employee_id: staffUser.id,
    completion_notes: "QA first completion",
  });
  const yesterday = addDays(todayIso(), -1);
  const correctionNoReason = await request(staff, "POST", `/api/transfers/${t2id}/complete`, {
    completion_date: yesterday,
    completed_by_employee_id: staffUser.id,
    completion_notes: "QA corrected completion",
  });
  check(
    "5a. Correcting a completion date without a reason is rejected",
    completeFirst.ok && correctionNoReason.status === 400 && Boolean(correctionNoReason.data?.fields?.reason),
    `${completeFirst.status} / ${correctionNoReason.status} ${JSON.stringify(correctionNoReason.data)}`,
  );
  const correctionRes = await request(staff, "POST", `/api/transfers/${t2id}/complete`, {
    completion_date: yesterday,
    completed_by_employee_id: staffUser.id,
    completion_notes: "QA corrected completion",
    reason: "QA date correction reason",
  });
  const correctionRow = await one(
    `SELECT activity_type, description, metadata, actor_id, created_at
       FROM title_deadline_activity_history
      WHERE transfer_id = $1 AND activity_type = 'completion_corrected'
      ORDER BY created_at DESC LIMIT 1`,
    [t2id],
  );
  const t2 = await one("SELECT date_completed FROM customer_transfers WHERE id = $1", [t2id]);
  check(
    "5b. Correcting a completion date records original date, new date, employee, time and reason",
    correctionRes.ok &&
      dateOnly(t2?.date_completed) === yesterday &&
      correctionRow?.metadata?.previous_completion_date === todayIso() &&
      correctionRow?.metadata?.completion_date === yesterday &&
      correctionRow?.metadata?.reason === "QA date correction reason" &&
      correctionRow?.actor_id === staffUser.id &&
      Boolean(correctionRow?.created_at) &&
      String(correctionRow?.description ?? "").includes("QA date correction reason"),
    `${correctionRes.status} ${JSON.stringify(correctionRow)}`,
  );

  /* ------------------------------------------------ BMV workflow milestones */
  await pool.query(
    "INSERT INTO bmv_states (code, name, active) VALUES ('IN', 'Indiana', true) ON CONFLICT (code) DO UPDATE SET active = true",
  );
  const template = await one(
    `INSERT INTO bmv_workflow_templates (state_code, name, transaction_type, description, instructions, active, created_by, updated_by)
     VALUES ('IN', $1, 'Title transfer', 'QA date audit template', 'QA', true, $2, $2) RETURNING id`,
    [`QA Date Template ${suffix}`, adminUser.id],
  );
  cleanup.templateId = template.id;
  await pool.query(
    `INSERT INTO bmv_template_requirements (template_id, name, description, required, instructions, display_order)
     VALUES ($1, 'QA Requirement', 'QA', true, 'QA', 0)`,
    [template.id],
  );
  const startWf = await request(admin, "POST", "/api/bmv/workflows", {
    state_code: "IN",
    template_id: template.id,
    vehicle_id: vehicle.id,
    assigned_user_id: adminUser.id,
    start_date: "2020-01-02",
  });
  const workflowId = startWf.data?.workflow?.id;
  cleanup.workflowId = workflowId;
  let wfRow = workflowId ? await one("SELECT * FROM bmv_workflows WHERE id = $1", [workflowId]) : {};
  check(
    "3d. Starting a BMV workflow records the start date automatically",
    startWf.status === 201 && dateOnly(wfRow.start_date) === todayIso() && Boolean(wfRow.created_at),
    `${startWf.status} ${JSON.stringify(startWf.data)} start_date=${wfRow.start_date}`,
  );

  // Mark the QA requirement Not Applicable so status transitions are allowed.
  await pool.query(
    `UPDATE bmv_workflow_requirements
        SET not_applicable = true, not_applicable_at = now(), not_applicable_by = $2, not_applicable_reason = 'QA date audit'
      WHERE workflow_id = $1`,
    [workflowId, adminUser.id],
  );
  const wfSubmitted = await request(admin, "PATCH", `/api/bmv/workflows/${workflowId}`, { status: "submitted" });
  wfRow = await one("SELECT * FROM bmv_workflows WHERE id = $1", [workflowId]);
  check(
    "3e. Moving a BMV workflow to Submitted records submission date and timestamp automatically",
    wfSubmitted.ok && wfRow.status === "submitted" && dateOnly(wfRow.submission_date) === todayIso() && Boolean(wfRow.submitted_at),
    `${wfSubmitted.status} ${JSON.stringify(wfSubmitted.data).slice(0, 200)} submission_date=${wfRow.submission_date}`,
  );
  const wfCompleted = await request(admin, "PATCH", `/api/bmv/workflows/${workflowId}`, { status: "completed" });
  wfRow = await one("SELECT * FROM bmv_workflows WHERE id = $1", [workflowId]);
  const completedAt = wfRow.completed_at;
  const completedAtMs = new Date(completedAt).getTime();
  check(
    "3f. Moving a BMV workflow to Completed records completed_at automatically",
    wfCompleted.ok && wfRow.status === "completed" && Boolean(wfRow.completed_at),
    `${wfCompleted.status} completed_at=${wfRow.completed_at}`,
  );
  const wfReopened = await request(admin, "PATCH", `/api/bmv/workflows/${workflowId}`, { status: "on_hold" });
  wfRow = await one("SELECT * FROM bmv_workflows WHERE id = $1", [workflowId]);
  const wfDetail = await request(admin, "GET", `/api/bmv/workflows/${workflowId}`);
  const wfActivities = wfDetail.data?.activities ?? [];
  const completionActivity = wfActivities.find((row) => row.activity_type === "workflow.completed");
  const reopenActivity = wfActivities.find(
    (row) => row.activity_type === "workflow.status_changed" && row.metadata?.previousStatus === "completed",
  );
  check(
    "4b. Reopening a BMV workflow preserves the original completion timestamp and history",
    wfReopened.ok &&
      wfRow.status === "on_hold" &&
      new Date(wfRow.completed_at).getTime() === completedAtMs &&
      Boolean(completionActivity) &&
      Boolean(reopenActivity) &&
      reopenActivity?.metadata?.submissionDate === todayIso(),
    JSON.stringify({ status: wfRow.status, ok: wfReopened.ok, completedAt, preserved: wfRow.completed_at, completionActivity, reopenActivity }),
  );

  /* ------------------------------------------------ simplified mobile forms */
  const transferNewPage = await request(admin, "GET", "/transfers/new");
  const transferHtml = String(transferNewPage.data ?? "");
  check(
    "9a. New transfer form no longer asks for manual requested, submitted or completed dates",
    transferNewPage.status === 200 &&
      !transferHtml.includes('id="transfer-date-requested"') &&
      !transferHtml.includes('id="transfer-date-submitted"') &&
      !transferHtml.includes('id="transfer-date-completed"') &&
      transferHtml.includes("Automatic milestone dates"),
    `${transferNewPage.status} ${transferHtml.slice(0, 120)}`,
  );
  const workflowNewPage = await request(admin, "GET", "/bmv-documents/workflows/new");
  const workflowNewHtml = String(workflowNewPage.data ?? "");
  check(
    "9b. BMV workflow start form no longer asks for a manual start date",
    workflowNewPage.status === 200 &&
      !workflowNewHtml.includes('id="bmv-start-date"') &&
      workflowNewHtml.includes("recorded automatically"),
    `${workflowNewPage.status}`,
  );
  const workflowDetailPage = await request(admin, "GET", `/bmv-documents/workflows/${workflowId}`);
  const workflowDetailHtml = String(workflowDetailPage.data ?? "");
  check(
    "9c. BMV workflow detail no longer asks for a manual submission date",
    workflowDetailPage.status === 200 &&
      !workflowDetailHtml.includes('id="bmv-submission-date"') &&
      workflowDetailHtml.includes("Submission date") &&
      workflowDetailHtml.includes("Each status change and date is kept in the activity history"),
    `${workflowDetailPage.status} hasSubmitDateField=${workflowDetailHtml.includes('id="bmv-submission-date"')} hasLabel=${workflowDetailHtml.includes("Submission date")} hasNote=${workflowDetailHtml.includes("Each status change and date is kept in the activity history")}`,
  );

  const triggerCount = await one(
    `SELECT count(*)::int AS n
       FROM pg_trigger g
       JOIN pg_class cl ON cl.oid = g.tgrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE n.nspname = 'public' AND NOT g.tgisinternal AND g.tgname LIKE '%_set_updated_at'`,
  );
  check("Database update timestamp triggers exist for all updated tables", Number(triggerCount?.n) >= 19, JSON.stringify(triggerCount));
}

try {
  await main();
} catch (error) {
  console.error("QA date audit crashed:", error);
  check("QA run completed without crashing", false, String(error));
} finally {
  await cleanupAll().catch((error) => console.error("Cleanup failed:", error));
  await pool.end();
  const passed = results.filter((row) => row.pass).length;
  console.log(`\n${passed}/${results.length} checks passed.`);
  process.exit(passed === results.length ? 0 : 1);
}
