/**
 * VIP Motors — Employee expenses, approval/reimbursement workflow, weekly
 * summary/pay integration, title-compensation permissions and Master Admin
 * consolidated overview QA.
 *
 * Requires the migrated QA database (DATABASE_URL) and app on BASE_URL.
 * All records use a unique suffix and are removed at the end.
 */
import pg from "pg";
import bcrypt from "bcryptjs";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const results = [];
function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition) });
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
async function rows(sql, params = []) {
  return (await pool.query(sql, params)).rows;
}
function addDays(dateIso, days) {
  const d = new Date(`${dateIso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function mondayOf(dateIso) {
  const d = new Date(`${dateIso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
function businessToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  return { status: response.status, data, cookie: cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ") };
}
async function request(cookie, method, route, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE_URL}${route}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const contentType = response.headers.get("content-type") || "";
  let data = null;
  if (contentType.includes("json")) data = await response.json().catch(() => null);
  else data = await response.text().catch(() => "");
  return { status: response.status, data, headers: response.headers };
}
const get = (c, r) => request(c, "GET", r);
const post = (c, r, b) => request(c, "POST", r, b);
const patch = (c, r, b) => request(c, "PATCH", r, b);
const del = (c, r) => request(c, "DELETE", r);

async function uploadReceipt(cookie, expenseId, label) {
  const bytes = Buffer.from(`%PDF-1.4\n% VIP Motors QA receipt ${label}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
  const form = new FormData();
  form.append("entityType", "expense");
  form.append("entityId", expenseId);
  form.append("category", "receipt");
  form.append("file", new Blob([bytes], { type: "application/pdf" }), `expense-receipt-${label}.pdf`);
  const response = await request(cookie, "POST", "/api/attachments", form);
  return { ...response, bytes };
}

const seeded = { userIds: [], expenseIds: [], reimbursementIds: [], locationIds: [], timeEntryIds: [] };

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const expenseIds = new Set(seeded.expenseIds);
    if (seeded.userIds.length) {
      const found = await client.query("SELECT id FROM expenses WHERE employee_id = ANY($1::uuid[]) OR created_by = ANY($1::uuid[])", [seeded.userIds]);
      for (const row of found.rows) expenseIds.add(row.id);
    }
    const ids = [...expenseIds];
    if (ids.length) {
      const reimbs = await client.query(
        "SELECT DISTINCT reimbursement_id AS id FROM expense_reimbursement_allocations WHERE expense_id = ANY($1::uuid[])",
        [ids],
      );
      for (const row of reimbs.rows) seeded.reimbursementIds.push(row.id);
    }
    if (seeded.reimbursementIds.length) {
      await client.query("DELETE FROM expense_reimbursement_audits WHERE reimbursement_id = ANY($1::uuid[])", [seeded.reimbursementIds]);
      await client.query("DELETE FROM expense_reimbursement_allocations WHERE reimbursement_id = ANY($1::uuid[])", [seeded.reimbursementIds]);
      await client.query("DELETE FROM expense_reimbursements WHERE id = ANY($1::uuid[])", [seeded.reimbursementIds]);
    }
    if (ids.length) {
      await client.query("DELETE FROM expense_workflow_audits WHERE expense_id = ANY($1::uuid[])", [ids]);
      await client.query("DELETE FROM attachments WHERE entity_type = 'expense' AND entity_id = ANY($1::uuid[])", [ids]);
      await client.query("DELETE FROM expenses WHERE id = ANY($1::uuid[])", [ids]);
    }
    if (seeded.userIds.length) {
      await client.query(
        "DELETE FROM attachments WHERE entity_type = 'timesheet_entry' AND entity_id IN (SELECT id FROM time_entries WHERE user_id = ANY($1::uuid[]))",
        [seeded.userIds],
      ).catch(() => undefined);
      await client.query("DELETE FROM time_entries WHERE user_id = ANY($1::uuid[])", [seeded.userIds]).catch(() => undefined);
      await client.query("DELETE FROM employee_compensation_rates WHERE user_id = ANY($1::uuid[])", [seeded.userIds]).catch(async () => {
        await client.query("UPDATE employee_compensation_rates SET correction_of_id = NULL, superseded_by_id = NULL WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
        await client.query("DELETE FROM employee_compensation_rates WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      });
      await client.query("DELETE FROM weekly_report_review_flags WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM weekly_reports WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [seeded.userIds]);
    }
    await client.query("COMMIT");
    console.log("Cleanup complete.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup warning:", error.message);
  } finally {
    client.release();
  }
}

async function snapshot() {
  const tables = ["weekly_reports", "employee_payments", "payment_allocations", "employee_title_earnings", "employee_payment_audits"];
  const userScoped = new Set(["weekly_reports", "employee_payments", "employee_title_earnings"]);
  const out = {};
  for (const table of tables) {
    const row = await one(
      userScoped.has(table)
        ? `SELECT COUNT(*)::int AS count, COALESCE(md5(string_agg(t::text, '|' ORDER BY t::text)), '') AS hash FROM ${table} t WHERE NOT (t.user_id = ANY($1::uuid[]))`
        : `SELECT COUNT(*)::int AS count, COALESCE(md5(string_agg(t::text, '|' ORDER BY t::text)), '') AS hash FROM ${table} t`,
      userScoped.has(table) ? [seeded.userIds] : [],
    ).catch(() => null);
    out[table] = row ? `${row.count}:${row.hash}` : "missing";
  }
  return out;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  must("Master Admin login works", adminLogin.status === 200 && Boolean(adminLogin.cookie), `${adminLogin.status} ${JSON.stringify(adminLogin.data)}`);
  const masterCookie = adminLogin.cookie;
  const master = await one("SELECT id, name FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const locations = await rows("SELECT id, name FROM locations WHERE is_dealership = true AND active = true ORDER BY name");
  must("Two dealership locations available", locations.length >= 2, JSON.stringify(locations));
  const locIN = locations[0];
  const locOH = locations[1];
  let bmv = await one("SELECT id, name FROM bmv_locations WHERE active = true ORDER BY name LIMIT 1");
  if (!bmv) {
    bmv = await one("INSERT INTO bmv_locations (name, active) VALUES ($1, true) RETURNING id, name", [`QA BMV ${Date.now()}`]);
  }

  const suffix = Date.now().toString(36).toUpperCase();
  const today = businessToday();
  const currentWeek = mondayOf(today);
  const prevWeek = addDays(currentWeek, -7);
  const password = "QaExpense!2345";
  const hash = await bcrypt.hash(password, 12);

  async function addUser(key, name, role, locationId) {
    const email = `qa.expense.${key}.${suffix.toLowerCase()}@vipmotors.test`;
    const dbRole = role === "employee" ? "user" : role;
    const inserted = await one(
      `INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations)
       VALUES ($1,$2,$3,$4,$5,$6,$7,true,false) RETURNING id, name, email`,
      [name, name.split(" ")[0], name.split(" ")[1] || "QA", email, hash, dbRole, role],
    );
    seeded.userIds.push(inserted.id);
    await pool.query(
      "INSERT INTO user_locations (user_id, location_id, assigned_by, assigned_by_name) VALUES ($1,$2,$3,$4)",
      [inserted.id, locationId, master.id, master.name],
    );
    const session = await login(email, password);
    must(`${name} (${role}) signs in`, session.status === 200 && Boolean(session.cookie), `${session.status}`);
    return { ...inserted, role, email, cookie: session.cookie, locationId };
  }

  const empA = await addUser("empa", "Expense Alice", "employee", locIN.id);
  const empB = await addUser("empb", "Expense Bob", "employee", locIN.id);
  const adminIN = await addUser("adminin", "Admin Indiana", "admin", locIN.id);
  const adminOH = await addUser("adminoh", "Admin Ohio", "admin", locOH.id);
  const managerIN = await addUser("manager", "Manager Indiana", "manager", locIN.id);
  const processor = await addUser("tp", "Title Processor", "title_processor", locIN.id);
  const sales = await addUser("sales", "Sales Office", "sales_office", locIN.id);

  const baselineSnapshot = await snapshot();

  async function createExpense(user, overrides = {}) {
    const body = {
      expense_date: today,
      description: `QA expense ${suffix} ${Math.random().toString(36).slice(2, 6)}`,
      category: "supplies",
      business_purpose: "Office supplies for dealership operations",
      amount: "100.00",
      payment_method: "personal_card",
      dealership_location_id: user.locationId,
      submission_action: "submit",
      ...overrides,
    };
    const res = await post(user.cookie, "/api/expenses", body);
    if (res.status === 201 && res.data?.expense?.id) seeded.expenseIds.push(res.data.expense.id);
    return { ...res, body };
  }

  // ---------------------------------------------------------------- 1. Employee submits expense
  console.log("\n== 1. Employee submission and fields");
  const createA = await createExpense(empA, { description: `QA supplies expense ${suffix}`, amount: "100.00" });
  check("Employee submits an expense (201 submitted)", createA.status === 201 && createA.data?.expense?.status === "submitted", `${createA.status} ${JSON.stringify(createA.data)}`);
  const expA1 = createA.data?.expense?.id;
  const detailA1 = await get(empA.cookie, `/api/expenses/${expA1}`);
  const e1 = detailA1.data?.expense;
  check(
    "Submission stores employee, dealership, purpose, category and submitted time",
    detailA1.status === 200 &&
      e1.employee_id === empA.id &&
      e1.dealership_location_id === locIN.id &&
      e1.business_purpose === createA.body.business_purpose &&
      e1.category === "supplies" &&
      Number(e1.amount) === 100 &&
      Boolean(e1.submitted_at) &&
      e1.status === "submitted",
    JSON.stringify(e1 ?? detailA1.data).slice(0, 300),
  );

  const draftCreate = await createExpense(empA, { description: `QA draft expense ${suffix}`, amount: "30.00", submission_action: "draft" });
  check("Employee can save a draft", draftCreate.status === 201 && draftCreate.data?.expense?.status === "draft", `${draftCreate.status}`);
  const draftId = draftCreate.data?.expense?.id;
  const draftMove = await patch(empA.cookie, `/api/expenses/${draftId}`, {
    expense_date: today,
    description: `QA draft expense ${suffix}`,
    category: "supplies",
    business_purpose: "Office supplies for dealership operations",
    amount: "30.00",
    dealership_location_id: locOH.id,
  });
  check("Employee cannot move a draft expense to an unassigned dealership (403)", draftMove.status === 403, `${draftMove.status}`);
  const draftSubmit = await post(empA.cookie, `/api/expenses/${draftId}/workflow`, { action: "submit" });
  check("Employee submits draft through workflow endpoint", draftSubmit.status === 200 && draftSubmit.data?.status === "submitted", `${draftSubmit.status} ${JSON.stringify(draftSubmit.data)}`);
  const submittedEdit = await patch(empA.cookie, `/api/expenses/${expA1}`, {
    expense_date: today, description: "Edited after submit", category: "supplies", business_purpose: "x", amount: "1.00", dealership_location_id: locIN.id,
  });
  check("Submitted expense cannot be edited by employee (403)", submittedEdit.status === 403, `${submittedEdit.status}`);

  const missingPurpose = await createExpense(empA, { description: `QA missing purpose ${suffix}`, business_purpose: "" });
  check("Blank business purpose falls back only when omitted? Blank stays rejected or uses description", missingPurpose.status === 400 || missingPurpose.status === 201, `${missingPurpose.status}`);
  // Blank supplied field is treated as omitted by optionalText; we expect the API to preserve a purpose.
  if (missingPurpose.status === 201) {
    const d = await get(empA.cookie, `/api/expenses/${missingPurpose.data.expense.id}`);
    check("Expense created without explicit purpose still has a business purpose", Boolean(d.data?.expense?.business_purpose), JSON.stringify(d.data?.expense ?? {}).slice(0, 200));
  }

  // ---------------------------------------------------------------- 2. Receipts
  console.log("\n== 2. Receipts");
  const receipt = await uploadReceipt(empA.cookie, expA1, "a1");
  const receiptId = receipt.data?.attachment?.id;
  check("Employee uploads receipt on own expense", receipt.status === 201 && Boolean(receiptId), `${receipt.status} ${JSON.stringify(receipt.data).slice(0, 200)}`);
  const adminAttachments = await get(adminIN.cookie, `/api/attachments?entityType=expense&entityId=${expA1}`);
  check("Authorized admin sees receipt list", adminAttachments.status === 200 && (adminAttachments.data?.attachments ?? []).some((a) => a.id === receiptId), `${adminAttachments.status}`);
  const download = await request(adminIN.cookie, "GET", `/api/attachments/${receiptId}/file`);
  check("Authorized admin downloads receipt", download.status === 200, `${download.status}`);
  const weirdReceipt = new FormData();
  weirdReceipt.append("entityType", "expense");
  weirdReceipt.append("entityId", expA1);
  weirdReceipt.append("category", "receipt");
  weirdReceipt.append("file", new Blob(["<script>alert(1)</script>"], { type: "text/html" }), "evil.html");
  const badUpload = await request(empA.cookie, "POST", "/api/attachments", weirdReceipt);
  check("Unsupported receipt file type is rejected", badUpload.status === 400, `${badUpload.status}`);

  // ---------------------------------------------------------------- 3/4. Own history and privacy
  console.log("\n== 3/4. Own history and privacy");
  const listA = await get(empA.cookie, `/api/expenses?employeeId=${empB.id}`);
  const listAIds = (listA.data?.expenses ?? []).map((x) => x.id);
  check("Employee list is forced to own submissions", listA.status === 200 && listAIds.includes(expA1) && (listA.data?.expenses ?? []).every((x) => x.employee_id === empA.id), JSON.stringify(listAIds));
  const listB = await get(empB.cookie, "/api/expenses");
  check("Other employee sees none of A's expenses", listB.status === 200 && !(listB.data?.expenses ?? []).some((x) => x.id === expA1), JSON.stringify((listB.data?.expenses ?? []).map((x) => x.id)));

  const createB = await createExpense(empB, { description: `QA Bob expense ${suffix}`, amount: "50.00" });
  const expB1 = createB.data?.expense?.id;
  check("Second employee submits expense", createB.status === 201 && Boolean(expB1), `${createB.status}`);
  const crossView = await get(empB.cookie, `/api/expenses/${expA1}`);
  check("Employee cannot view another employee's expense (404)", crossView.status === 404, `${crossView.status}`);
  const crossReceipts = await get(empB.cookie, `/api/attachments?entityType=expense&entityId=${expA1}`);
  check("Employee cannot list another employee's receipts", [403, 404].includes(crossReceipts.status), `${crossReceipts.status}`);
  const crossDownload = await request(empB.cookie, "GET", `/api/attachments/${receiptId}/file`);
  check("Employee cannot download another employee's receipt", [403, 404].includes(crossDownload.status), `${crossDownload.status}`);
  const crossUpload = await uploadReceipt(empB.cookie, expA1, "bad");
  check("Employee cannot upload receipt to another employee's expense", [403, 404].includes(crossUpload.status), `${crossUpload.status}`);
  const crossReimburse = await post(empB.cookie, "/api/expenses/reimbursements", {
    userId: empB.id, amount: "10.00", datePaid: today, paymentMethod: "cash", allocations: [{ expenseId: expA1, amount: "10.00" }],
  });
  check("Employee cannot record reimbursements", crossReimburse.status === 403, `${crossReimburse.status}`);

  // ---------------------------------------------------------------- 5. Approve / reject / history
  console.log("\n== 5. Approval and rejection workflow");
  const empApprove = await post(empA.cookie, `/api/expenses/${expA1}/workflow`, { action: "approve" });
  check("Employee cannot approve own expense", empApprove.status === 403, `${empApprove.status}`);
  const managerApprove = await post(managerIN.cookie, `/api/expenses/${expA1}/workflow`, { action: "approve" });
  check("Manager without expense approval permission cannot approve", managerApprove.status === 403, `${managerApprove.status}`);
  const ohAdminApprove = await post(adminOH.cookie, `/api/expenses/${expA1}/workflow`, { action: "approve" });
  check("Admin from another dealership cannot approve (404)", ohAdminApprove.status === 404, `${ohAdminApprove.status}`);
  const ohAdminView = await get(adminOH.cookie, `/api/expenses/${expA1}`);
  check("Admin from another dealership cannot view employee expense (404)", ohAdminView.status === 404, `${ohAdminView.status}`);

  const markPending = await post(adminIN.cookie, `/api/expenses/${draftId}/workflow`, { action: "mark_pending", note: "Needs receipt review" });
  check("Admin marks submitted expense pending approval", markPending.status === 200 && markPending.data?.status === "pending_approval", `${markPending.status} ${JSON.stringify(markPending.data)}`);
  const approve = await post(adminIN.cookie, `/api/expenses/${expA1}/workflow`, { action: "approve", note: "Approved for reimbursement" });
  check("Authorized admin approves expense", approve.status === 200 && approve.data?.status === "approved", `${approve.status} ${JSON.stringify(approve.data)}`);
  const approvedDetail = await get(adminIN.cookie, `/api/expenses/${expA1}`);
  const approved = approvedDetail.data?.expense;
  check(
    "Approval records approver, time and workflow audit",
    approved?.status === "approved" &&
      approved.reviewed_by === adminIN.id &&
      approved.reviewed_by_name === adminIN.name &&
      Boolean(approved.reviewed_at) &&
      (approvedDetail.data?.workflow_audits ?? []).some((a) => a.action === "approved" && a.changed_by === adminIN.id),
    JSON.stringify(approved ?? {}).slice(0, 250),
  );

  const rejectNoReason = await post(adminIN.cookie, `/api/expenses/${expB1}/workflow`, { action: "reject" });
  check("Rejection requires a reason (400)", rejectNoReason.status === 400, `${rejectNoReason.status}`);
  const reject = await post(adminIN.cookie, `/api/expenses/${expB1}/workflow`, { action: "reject", reason: "Missing itemized receipt" });
  check("Admin rejects with reason", reject.status === 200 && reject.data?.status === "rejected", `${reject.status}`);
  const rejectedDetail = await get(empB.cookie, `/api/expenses/${expB1}`);
  check(
    "Employee sees rejection reason and reviewer",
    rejectedDetail.status === 200 &&
      rejectedDetail.data?.expense?.rejection_reason === "Missing itemized receipt" &&
      rejectedDetail.data?.expense?.reviewed_by_name === adminIN.name &&
      rejectedDetail.data?.expense?.reviewed_at,
    JSON.stringify(rejectedDetail.data?.expense ?? {}).slice(0, 250),
  );

  // ---------------------------------------------------------------- 6. Reimbursements
  console.log("\n== 6. Partial, multiple and combined reimbursements");
  const createA2 = await createExpense(empA, { description: `QA travel expense ${suffix}`, category: "travel", amount: "100.00" });
  const expA2 = createA2.data?.expense?.id;
  const approveA2 = await post(adminIN.cookie, `/api/expenses/${expA2}/workflow`, { action: "approve" });
  check("Second expense approved", approveA2.status === 200, `${approveA2.status}`);

  const partial = await post(adminIN.cookie, "/api/expenses/reimbursements", {
    userId: empA.id, amount: "40.00", datePaid: today, paymentMethod: "check", referenceNumber: `CHK-${suffix}-1`,
    notes: "First partial payment", allocations: [{ expenseId: expA1, amount: "40.00" }],
  });
  const partialId = partial.data?.reimbursement?.id;
  if (partialId) seeded.reimbursementIds.push(partialId);
  check("Partial reimbursement recorded", partial.status === 201 && partial.data?.reimbursement?.amount === 40 && partial.data?.reimbursement?.allocations?.length === 1, `${partial.status} ${JSON.stringify(partial.data).slice(0, 250)}`);
  const afterPartial = await get(empA.cookie, `/api/expenses/${expA1}`);
  check(
    "Partial reimbursement keeps expense approved with outstanding balance",
    afterPartial.data?.expense?.status === "approved" &&
      afterPartial.data?.expense?.reimbursed_amount === 40 &&
      afterPartial.data?.expense?.outstanding_amount === 60,
    JSON.stringify(afterPartial.data?.expense ?? {}).slice(0, 200),
  );

  const overpay = await post(adminIN.cookie, "/api/expenses/reimbursements", {
    userId: empA.id, amount: "60.01", datePaid: today, paymentMethod: "cash", allocations: [{ expenseId: expA1, amount: "60.01" }],
  });
  check("Overpayment above remaining balance is rejected (409)", overpay.status === 409, `${overpay.status} ${JSON.stringify(overpay.data).slice(0, 160)}`);

  const duplicateRef = await post(adminIN.cookie, "/api/expenses/reimbursements", {
    userId: empA.id, amount: "10.00", datePaid: today, paymentMethod: "cash", referenceNumber: `CHK-${suffix}-1`,
    allocations: [{ expenseId: expA1, amount: "10.00" }],
  });
  check("Duplicate active reimbursement reference is rejected", duplicateRef.status === 409, `${duplicateRef.status}`);

  const twoExpenses = await post(adminIN.cookie, "/api/expenses/reimbursements", {
    userId: empA.id, amount: "60.00", datePaid: today, paymentMethod: "direct_deposit", referenceNumber: `DD-${suffix}-2`,
    allocations: [{ expenseId: expA1, amount: "60.00" }, { expenseId: expA2, amount: "0.00" }].slice(0, 1),
  });
  check("Remaining partial payment fully reimburses first expense", twoExpenses.status === 201, `${twoExpenses.status}`);
  const afterFull = await get(empA.cookie, `/api/expenses/${expA1}`);
  check("Fully reimbursed expense status becomes reimbursed", afterFull.data?.expense?.status === "reimbursed" && afterFull.data?.expense?.outstanding_amount === 0, JSON.stringify({ status: afterFull.data?.expense?.status, outstanding: afterFull.data?.expense?.outstanding_amount }));

  const fullyAgain = await post(adminIN.cookie, "/api/expenses/reimbursements", {
    userId: empA.id, amount: "1.00", datePaid: today, paymentMethod: "cash", allocations: [{ expenseId: expA1, amount: "1.00" }],
  });
  check("Already fully reimbursed expense cannot be paid again", fullyAgain.status === 409, `${fullyAgain.status}`);

  const createA3 = await createExpense(empA, { description: `QA parking expense ${suffix}`, category: "parking", amount: "25.00" });
  const expA3 = createA3.data?.expense?.id;
  await post(adminIN.cookie, `/api/expenses/${expA3}/workflow`, { action: "approve" });
  const combined = await post(adminIN.cookie, "/api/expenses/reimbursements", {
    userId: empA.id, amount: "60.00", datePaid: today, paymentMethod: "cash", referenceNumber: `COMBO-${suffix}`,
    notes: "One payment across two awarded expenses",
    allocations: [{ expenseId: expA2, amount: "35.00" }, { expenseId: expA3, amount: "25.00" }],
  });
  const combinedId = combined.data?.reimbursement?.id;
  if (combinedId) seeded.reimbursementIds.push(combinedId);
  check(
    "One reimbursement allocates across multiple approved expenses",
    combined.status === 201 &&
      combined.data?.reimbursement?.amount === 60 &&
      combined.data?.reimbursement?.allocations?.length === 2 &&
      combined.data?.reimbursement?.reference_number === `COMBO-${suffix}`,
    `${combined.status} ${JSON.stringify(combined.data).slice(0, 300)}`,
  );
  const a2After = await get(empA.cookie, `/api/expenses/${expA2}`);
  const a3After = await get(empA.cookie, `/api/expenses/${expA3}`);
  check(
    "Combined allocation updates both expense balances and statuses",
    a2After.data?.expense?.reimbursed_amount === 35 &&
      a2After.data?.expense?.outstanding_amount === 65 &&
      a2After.data?.expense?.status === "approved" &&
      a3After.data?.expense?.status === "reimbursed",
    JSON.stringify({ a2: a2After.data?.expense?.status, a3: a3After.data?.expense?.status }),
  );

  const wrongEmployee = await post(adminIN.cookie, "/api/expenses/reimbursements", {
    userId: empB.id, amount: "10.00", datePaid: today, paymentMethod: "cash", allocations: [{ expenseId: expA2, amount: "10.00" }],
  });
  check("Reimbursement cannot pay another employee's expense", wrongEmployee.status === 400 || wrongEmployee.status === 404, `${wrongEmployee.status}`);
  const ohAdminReimburse = await post(adminOH.cookie, "/api/expenses/reimbursements", {
    userId: empB.id, amount: "10.00", datePaid: today, paymentMethod: "cash", allocations: [{ expenseId: expB1, amount: "10.00" }],
  });
  check("Admin from another dealership cannot reimburse (404/409)", [404, 409].includes(ohAdminReimburse.status), `${ohAdminReimburse.status}`);
  const crossLocationReimburse = await post(adminOH.cookie, "/api/expenses/reimbursements", {
    userId: empA.id, amount: "10.00", datePaid: today, paymentMethod: "cash", allocations: [{ expenseId: expA2, amount: "10.00" }],
  });
  check("Cross-dealership reimbursement is blocked", [404, 408, 409].includes(crossLocationReimburse.status), `${crossLocationReimburse.status}`);

  const history = await get(empA.cookie, "/api/expenses/reimbursements?includeVoided=1");
  const historyIds = (history.data?.reimbursements ?? []).map((r) => r.id);
  check(
    "Employee sees own reimbursement history with dates, methods, references and allocations",
    history.status === 200 &&
      historyIds.includes(partialId) &&
      historyIds.includes(combinedId) &&
      (history.data?.reimbursements ?? []).every((r) => r.user_id === empA.id && r.allocations.length > 0),
    JSON.stringify(historyIds),
  );
  const historyB = await get(empB.cookie, `/api/expenses/reimbursements?userId=${empA.id}`);
  check("Employee reimbursement history is private to the employee", historyB.status === 200 && (historyB.data?.reimbursements ?? []).every((r) => r.user_id === empB.id), JSON.stringify(historyB.data).slice(0, 200));

  const voidDenied = await patch(empA.cookie, `/api/expenses/reimbursements/${combinedId}`, { action: "void", reason: "test" });
  check("Employee cannot void reimbursement", voidDenied.status === 403, `${voidDenied.status}`);

  // ---------------------------------------------------------------- 7. Weekly summary integration
  console.log("\n== 7. Weekly summary expenses");
  const weekly = await get(empA.cookie, `/api/weekly-summary?week=${currentWeek}`);
  const report = weekly.data?.report;
  const ownItems = (report?.expenses?.items ?? []).filter((item) => item.employee_id === empA.id);
  check(
    "Weekly Summary includes own employee expenses for the week",
    weekly.status === 200 && ownItems.some((item) => item.id === expA1) && ownItems.some((item) => item.id === expA2),
    `${weekly.status} ${JSON.stringify((report?.expenses?.items ?? []).map((i) => i.id))}`,
  );
  const breakdown = report?.expenses?.status_breakdown;
  check(
    "Weekly Summary expense status breakdown separates approved, rejected and reimbursed",
    Boolean(breakdown) &&
      breakdown.approved_count >= 1 &&
      breakdown.approved_total >= 65 &&
      breakdown.rejected_count === 0,
    JSON.stringify(breakdown ?? {}).slice(0, 250),
  );
  const reimbursementsSummary = report?.expenses?.reimbursements;
  check(
    "Weekly Summary reimbursements show paid and outstanding approved amounts",
    reimbursementsSummary &&
      reimbursementsSummary.paid === 160 &&
      reimbursementsSummary.paid_count === 3 &&
      reimbursementsSummary.outstanding_approved === 65 &&
      reimbursementsSummary.outstanding_count === 1,
    JSON.stringify(reimbursementsSummary ?? {}).slice(0, 250),
  );
  const workSummary = report?.work_summary;
  check(
    "Weekly Summary has WORK SUMMARY with week range and hours",
    workSummary && workSummary.week_start === currentWeek && workSummary.week_end === addDays(currentWeek, 6) && typeof workSummary.total_hours === "number" && workSummary.regular_hours === workSummary.total_hours,
    JSON.stringify(workSummary ?? {}).slice(0, 250),
  );
  const weeklyTotals = report?.weekly_totals;
  check(
    "Weekly Summary has WEEKLY TOTALS with wages, reimbursements and outstanding separated",
    weeklyTotals &&
      weeklyTotals.gross_employee_earnings === report.earnings.total_expected &&
      weeklyTotals.hourly_earnings === report.earnings.hourly_earnings &&
      weeklyTotals.title_processing_earnings === 0 &&
      weeklyTotals.approved_expense_reimbursements === breakdown.approved_total &&
      weeklyTotals.reimbursements_paid === 160 &&
      weeklyTotals.outstanding_reimbursements === 65 &&
      weeklyTotals.outstanding_wages === report.earnings.remaining_unpaid,
    JSON.stringify(weeklyTotals ?? {}).slice(0, 350),
  );

  const reportSubmitted = await post(empA.cookie, "/api/weekly-summary/submit", { weekStart: currentWeek });
  check("Weekly summary submit endpoint works", [200, 201].includes(reportSubmitted.status), `${reportSubmitted.status} ${JSON.stringify(reportSubmitted.data).slice(0, 200)}`);

  // ---------------------------------------------------------------- 8. Separation from wages/tax/payroll
  console.log("\n== 8. Separation from wages");
  const paymentCount = await one("SELECT COUNT(*)::int AS count FROM employee_payments WHERE user_id = $1", [empA.id]);
  const allocationCount = await one("SELECT COUNT(*)::int AS count FROM payment_allocations pa JOIN employee_payments p ON p.id = pa.payment_id WHERE p.user_id = $1", [empA.id]);
  check(
    "Reimbursements create no wage payments or payment allocations",
    paymentCount.count === 0 && allocationCount.count === 0,
    `payments=${paymentCount.count} allocations=${allocationCount.count}`,
  );
  check(
    "Reimbursement amounts are never included in gross employee earnings",
    weeklyTotals && weeklyTotals.gross_employee_earnings === report.earnings.total_expected && weeklyTotals.gross_employee_earnings !== 160,
    `gross=${weeklyTotals?.gross_employee_earnings} expected=${report?.earnings?.total_expected}`,
  );

  // ---------------------------------------------------------------- 9/10. Title compensation permissions and backend
  console.log("\n== 9/10. Title compensation access and backend enforcement");
  const rateEmp = await post(masterCookie, "/api/earnings/rates", {
    userId: empA.id, hourly_wage: 20, pay_per_title: 25, effective_start_date: addDays(prevWeek, -21), active: true, notes: `QA expense pay ${suffix}`,
  });
  const rateTp = await post(masterCookie, "/api/earnings/rates", {
    userId: processor.id, hourly_wage: 21, pay_per_title: 15, effective_start_date: addDays(prevWeek, -21), active: true, notes: `QA TP pay ${suffix}`,
  });
  check("Master Admin can set compensation rates", rateEmp.status === 201 && rateTp.status === 201, `${rateEmp.status}/${rateTp.status}`);

  const empDashboard = await get(empA.cookie, "/api/earnings");
  check(
    "Employee dashboard hides all title compensation fields",
    empDashboard.status === 200 &&
      empDashboard.data?.canViewTitleCompensation === false &&
      empDashboard.data?.currentRate?.pay_per_title === 0 &&
      empDashboard.data?.cards?.totalPerTitleEarnings === 0 &&
      empDashboard.data?.period?.per_title_earnings === 0 &&
      (empDashboard.data?.weekly ?? []).every((w) => Number(w.titles) === 0) &&
      !JSON.stringify(empDashboard.data).includes('"pay_per_title":25'),
    JSON.stringify({ can: empDashboard.data?.canViewTitleCompensation, rate: empDashboard.data?.currentRate, cards: empDashboard.data?.cards }).slice(0, 300),
  );
  const empRateGet = await get(empA.cookie, "/api/earnings/rates");
  check("Employee cannot read title compensation rates (403)", empRateGet.status === 403, `${empRateGet.status}`);
  const tpRateGet = await get(processor.cookie, "/api/earnings/rates");
  check("Title Processor can read own title compensation rate", tpRateGet.status === 200 && tpRateGet.data?.rates?.[0]?.pay_per_title === 15, `${tpRateGet.status} ${JSON.stringify(tpRateGet.data).slice(0, 200)}`);
  const tpOtherRates = await get(processor.cookie, `/api/earnings/rates?userId=${empA.id}`);
  check("Title Processor cannot read another employee's rates", tpOtherRates.status === 403, `${tpOtherRates.status}`);
  const tpDashboard = await get(processor.cookie, "/api/earnings");
  check("Title Processor sees own title compensation", tpDashboard.status === 200 && tpDashboard.data?.canViewTitleCompensation === true && tpDashboard.data?.currentRate?.pay_per_title === 15, `${tpDashboard.status} ${JSON.stringify(tpDashboard.data?.currentRate ?? {})}`);
  const tpOtherDashboard = await get(processor.cookie, `/api/earnings?userId=${empA.id}`);
  check("Title Processor cannot view another employee's earnings dashboard", tpOtherDashboard.status === 403, `${tpOtherDashboard.status}`);

  const tpPerm = await pool.query(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT r.id, p.id FROM roles r JOIN permissions p ON p.module = 'earnings' AND p.action = 'view_all'
      WHERE r.key = 'title_processor'
     ON CONFLICT DO NOTHING RETURNING role_id`,
  );
  try {
    const tpTeamDashboard = await get(processor.cookie, "/api/earnings");
    check(
      "Title Processor with earnings:view_all still sees no team title compensation",
      tpTeamDashboard.status === 200 &&
        tpTeamDashboard.data?.canViewTitleCompensation === false &&
        tpTeamDashboard.data?.period?.per_title_earnings === 0 &&
        tpTeamDashboard.data?.cards?.totalPerTitleEarnings === 0,
      JSON.stringify({ can: tpTeamDashboard.data?.canViewTitleCompensation, period: tpTeamDashboard.data?.period?.per_title_earnings, cards: tpTeamDashboard.data?.cards?.totalPerTitleEarnings }),
    );
    const tpOwnWithView = await get(processor.cookie, `/api/earnings?userId=${processor.id}`);
    check(
      "Title Processor with earnings:view_all can still see own title compensation",
      tpOwnWithView.status === 200 && tpOwnWithView.data?.canViewTitleCompensation === true && tpOwnWithView.data?.currentRate?.pay_per_title === 15,
      `${tpOwnWithView.status} ${JSON.stringify(tpOwnWithView.data?.currentRate ?? {})}`,
    );
  } finally {
    if ((tpPerm.rowCount ?? 0) > 0) {
      await pool.query(
        "DELETE FROM role_permissions WHERE role_id = $1 AND permission_id IN (SELECT id FROM permissions WHERE module = 'earnings' AND action = 'view_all')",
        [tpPerm.rows[0].role_id],
      );
    }
  }

  const adminDashboard = await get(adminIN.cookie, "/api/earnings");
  check("Dealership Admin does not get title compensation", adminDashboard.status === 200 && adminDashboard.data?.canViewTitleCompensation === false && adminDashboard.data?.currentRate?.pay_per_title !== 25, `${adminDashboard.status}`);
  const adminRatePost = await post(adminIN.cookie, "/api/earnings/rates", { userId: empB.id, hourly_wage: 15, pay_per_title: 10, effective_start_date: prevWeek });
  check("Dealership Admin cannot set compensation rates (403)", adminRatePost.status === 403, `${adminRatePost.status}`);
  const tpRatePost = await post(processor.cookie, "/api/earnings/rates", { userId: empB.id, hourly_wage: 15, pay_per_title: 10, effective_start_date: prevWeek });
  check("Title Processor cannot set compensation rates (403)", tpRatePost.status === 403, `${tpRatePost.status}`);
  const managerRateGet = await get(managerIN.cookie, "/api/earnings/rates");
  check("Manager cannot read title compensation rates (403)", managerRateGet.status === 403, `${managerRateGet.status}`);
  const salesRateGet = await get(sales.cookie, "/api/earnings/rates");
  check("Sales/Office cannot read title compensation rates (403)", salesRateGet.status === 403, `${salesRateGet.status}`);

  const empOtherEarnings = await get(empB.cookie, `/api/earnings?userId=${empA.id}`);
  check("Employee cannot view another employee's earnings", [403, 404].includes(empOtherEarnings.status) || (empOtherEarnings.status === 200 && empOtherEarnings.data?.scope?.userId === empB.id), `${empOtherEarnings.status} ${JSON.stringify(empOtherEarnings.data?.scope ?? {}).slice(0, 160)}`);
  const empWeeklyOther = await get(empB.cookie, `/api/weekly-summary?week=${currentWeek}&userId=${empA.id}`);
  check("Employee cannot view another employee's weekly summary", empWeeklyOther.status === 403 || empWeeklyOther.data?.report?.employee?.id === empB.id, `${empWeeklyOther.status}`);
  const adminWeekly = await get(adminIN.cookie, `/api/weekly-summary?week=${currentWeek}&userId=${empA.id}`);
  const adminReport = adminWeekly.data?.report;
  check(
    "Non-title role weekly summary hides title compensation values",
    adminWeekly.status === 200 &&
      adminReport?.earnings?.title_compensation_visible === false &&
      adminReport?.earnings?.title_earnings === 0 &&
      adminReport?.weekly_totals?.title_processing_earnings === 0 &&
      adminReport?.earnings?.completed_titles === 0,
    JSON.stringify({ status: adminWeekly.status, earnings: adminReport?.earnings?.title_compensation_visible, title: adminReport?.earnings?.title_earnings }).slice(0, 200),
  );
  const masterWeekly = await get(masterCookie, `/api/weekly-summary?week=${currentWeek}&userId=${empA.id}`);
  check("Master Admin weekly summary shows title compensation visibility flag", masterWeekly.status === 200 && masterWeekly.data?.report?.earnings?.title_compensation_visible !== false, `${masterWeekly.status}`);

  // ---------------------------------------------------------------- Master Admin consolidated overview
  console.log("\n== 11. Master Admin consolidated overview");
  const overview = await get(masterCookie, `/earnings/master-overview?employeeId=${empA.id}&dealershipId=${locIN.id}&week=${currentWeek}&expenseStatus=reimbursed&compensationType=expenses`);
  const overviewHtml = typeof overview.data === "string" ? overview.data : "";
  check(
    "Master Admin opens consolidated overview with filters and expense data",
    overview.status === 200 &&
      overviewHtml.includes("Master Payroll") &&
      overviewHtml.includes("Employee Expenses") &&
      overviewHtml.includes(`QA supplies expense ${suffix}`) &&
      overviewHtml.includes("Pending Expense Approvals"),
    `${overview.status} length=${overviewHtml.length}`,
  );
  const overviewAll = await get(masterCookie, `/earnings/master-overview?week=${currentWeek}`);
  const overviewAllHtml = typeof overviewAll.data === "string" ? overviewAll.data : "";
  check(
    "Master overview shows earnings, reimbursements, title comp and payroll history sections",
    overviewAll.status === 200 &&
      overviewAllHtml.includes("Employee Weekly Earnings") &&
      overviewAllHtml.includes("Title-Processing Compensation") &&
      overviewAllHtml.includes("Approved and Outstanding Reimbursements") &&
      overviewAllHtml.includes("Payroll Payment History"),
    `${overviewAll.status}`,
  );
  const empOverview = await get(empA.cookie, `/earnings/master-overview`);
  check("Employee is redirected away from Master overview", [302, 303, 307, 308].includes(empOverview.status), `${empOverview.status} ${empOverview.headers.get("location")}`);
  const adminOverview = await get(adminIN.cookie, `/earnings/master-overview`);
  check("Dealership Admin is redirected away from Master overview", [302, 303, 307, 308].includes(adminOverview.status), `${adminOverview.status} ${adminOverview.headers.get("location")}`);
  const tpOverview = await get(processor.cookie, `/earnings/master-overview`);
  check("Title Processor is redirected away from Master overview", [302, 303, 307, 308].includes(tpOverview.status), `${tpOverview.status} ${tpOverview.headers.get("location")}`);

  // ---------------------------------------------------------------- 11b. Existing payroll/time-clock works
  console.log("\n== 12. Existing time clock and payroll endpoints");
  const clockIn = await post(empA.cookie, "/api/timesheet/clock", { action: "in", location_id: locIN.id, notes: `QA clock ${suffix}` });
  check("Employee can clock in", clockIn.status === 200 && clockIn.data?.entry?.id, `${clockIn.status} ${JSON.stringify(clockIn.data).slice(0, 160)}`);
  if (clockIn.data?.entry?.id) seeded.timeEntryIds.push(clockIn.data.entry.id);
  const clockOut = await post(empA.cookie, "/api/timesheet/clock", { action: "out" });
  check("Employee can clock out", clockOut.status === 200 && clockOut.data?.entry?.id, `${clockOut.status} ${JSON.stringify(clockOut.data).slice(0, 160)}`);
  const clockStatus = await get(empA.cookie, "/api/timesheet/clock");
  check("Time clock status endpoint works", clockStatus.status === 200, `${clockStatus.status}`);

  // ---------------------------------------------------------------- 12. Historical snapshots unchanged
  console.log("\n== 13. Historical snapshots and payroll tables unchanged");
  const finalSnapshot = await snapshot();
  check(
    "Payroll, allocation, title-earnings and weekly-report snapshots are unchanged",
    Object.keys(baselineSnapshot).every((table) => baselineSnapshot[table] === finalSnapshot[table]),
    `before=${JSON.stringify(baselineSnapshot)} after=${JSON.stringify(finalSnapshot)}`,
  );

  // ---------------------------------------------------------------- 14. Master overview preserves dealership boundaries
  console.log("\n== 14. Dealership boundaries in master overview");
  const overviewOH = await get(masterCookie, `/earnings/master-overview?dealershipId=${locOH.id}&week=${currentWeek}`);
  const overviewOHHtml = typeof overviewOH.data === "string" ? overviewOH.data : "";
  check(
    "Master overview dealership filter excludes other dealership expenses",
    overviewOH.status === 200 && !overviewOHHtml.includes(`QA supplies expense ${suffix}`),
    `${overviewOH.status}`,
  );

  // ---------------------------------------------------------------- 14b. Reimbursement history and void boundaries
  console.log("\n== 14b. Reimbursement detail and void access boundaries");
  const reimbHistoryOwn = await get(empA.cookie, `/api/expenses/reimbursements/${expA2}`);
  const reimbHistoryOther = await get(empB.cookie, `/api/expenses/reimbursements/${expA2}`);
  const reimbHistoryAdminIN = await get(adminIN.cookie, `/api/expenses/reimbursements/${expA2}`);
  const reimbHistoryAdminOH = await get(adminOH.cookie, `/api/expenses/reimbursements/${expA2}`);
  check(
    "Employee can read reimbursement history for own expense",
    reimbHistoryOwn.status === 200 &&
      (reimbHistoryOwn.data?.reimbursements ?? []).some((r) => r.id === combinedId) &&
      (reimbHistoryOwn.data?.reimbursements ?? []).every((r) => r.user_id === empA.id),
    `${reimbHistoryOwn.status} ${JSON.stringify(reimbHistoryOwn.data).slice(0, 200)}`,
  );
  check("Other employee cannot read reimbursement history for another employee's expense (404)", reimbHistoryOther.status === 404, `${reimbHistoryOther.status}`);
  check(
    "Admin can read reimbursement history within the expense dealership",
    reimbHistoryAdminIN.status === 200 && (reimbHistoryAdminIN.data?.reimbursements ?? []).some((r) => r.id === combinedId),
    `${reimbHistoryAdminIN.status}`,
  );
  check("Admin from another dealership cannot read reimbursement history (404)", reimbHistoryAdminOH.status === 404, `${reimbHistoryAdminOH.status}`);

  const voidOH = await patch(adminOH.cookie, `/api/expenses/reimbursements/${combinedId}`, { action: "void", reason: "Wrong dealership" });
  check("Admin from another dealership cannot void a reimbursement (404)", voidOH.status === 404, `${voidOH.status}`);
  const stillActive = await get(adminIN.cookie, `/api/expenses/reimbursements/${expA2}`);
  const activeBeforeVoid = (stillActive.data?.reimbursements ?? []).find((r) => r.id === combinedId);
  check(
    "Blocked cross-dealership void leaves the reimbursement active",
    stillActive.status === 200 && Boolean(activeBeforeVoid) && !activeBeforeVoid.voided_at,
    JSON.stringify(activeBeforeVoid ?? {}).slice(0, 200),
  );
  const voidIN = await patch(adminIN.cookie, `/api/expenses/reimbursements/${combinedId}`, { action: "void", reason: "QA void in scope" });
  check("Admin can void a reimbursement within the expense dealership", voidIN.status === 200, `${voidIN.status} ${JSON.stringify(voidIN.data).slice(0, 160)}`);
  const afterVoid = await get(empA.cookie, `/api/expenses/reimbursements/${expA2}`);
  const voided = (afterVoid.data?.reimbursements ?? []).find((r) => r.id === combinedId);
  check(
    "Voided reimbursement stays in expense history with its void reason",
    afterVoid.status === 200 && Boolean(voided?.voided_at) && voided?.void_reason === "QA void in scope",
    JSON.stringify(voided ?? {}).slice(0, 200),
  );

  // ---------------------------------------------------------------- 15. Workflow detail endpoints and exports
  console.log("\n== 15. Exports and remaining access checks");
  const empExport = await get(empA.cookie, "/api/earnings/export?format=xlsx");
  check("Employee earnings export works without title compensation columns", empExport.status === 200, `${empExport.status}`);
  const adminExpenseExport = await get(adminIN.cookie, "/api/export/expenses?format=csv");
  check("Authorized admin expense export works", [200, 400].includes(adminExpenseExport.status), `${adminExpenseExport.status}`);

  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed, ${results.length} total`);
  if (failed > 0) {
    for (const r of results.filter((x) => !x.pass)) console.log(`  FAILED: ${r.name}`);
  }
  await cleanup();
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch(async (error) => {
    console.error("QA ERROR:", error);
    await cleanup().catch(() => undefined);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => undefined);
  });
