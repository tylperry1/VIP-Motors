/**
 * End-to-end QA for Earnings & Pay Tracking.
 * Requires the app on BASE_URL and the migrated QA PostgreSQL DATABASE_URL.
 * All QA records are removed at the end (or in finally on failure).
 */
import pg from "pg";
import ExcelJS from "exceljs";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "qa@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const MANAGER_EMAIL = process.env.QA_MANAGER_EMAIL || "manager@vipmotors.test";
const MANAGER_PASSWORD = process.env.QA_MANAGER_PASSWORD || "QaPassw0rd!234";
const STAFF_EMAIL = process.env.QA_STAFF_EMAIL || "staff@vipmotors.test";
const STAFF_PASSWORD = process.env.QA_STAFF_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const results = [];
const seeded = {
  vehicleIds: [],
  completionIds: [],
  entryIds: [],
  paymentIds: [],
  revisionIds: [],
  reportIds: [],
  rateIds: [],
  attachmentIds: [],
  staffId: null,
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

async function one(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows[0];
}

async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Login failed for ${email}: ${JSON.stringify(data)}`);
  const cookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  if (!cookie) throw new Error(`No session cookie for ${email}`);
  return cookie;
}

async function request(cookie, method, path, body, isForm = false) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    if (isForm) payload = body;
    else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: payload,
    redirect: "manual",
    cache: "no-store",
  });
  const contentType = response.headers.get("content-type") ?? "";
  let data = null;
  let buffer = null;
  if (contentType.includes("application/json")) {
    data = await response.json().catch(() => null);
  } else {
    buffer = Buffer.from(await response.arrayBuffer());
    const text = buffer.toString("utf8");
    data = text;
  }
  return { status: response.status, ok: response.ok, data, buffer, headers: response.headers };
}

function money(value) {
  return Number(Number(value).toFixed(2));
}

function addDays(dateIso, days) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function mondayOf(dateIso) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

function businessToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function timestamp(dateIso, hourUtc, minuteUtc = 0) {
  return `${dateIso}T${String(hourUtc).padStart(2, "0")}:${String(minuteUtc).padStart(2, "0")}:00.000Z`;
}

async function setTitleStatus(vehicleId, status) {
  await pool.query("UPDATE title_records SET title_status = $2 WHERE vehicle_id = $1", [vehicleId, status]);
}

async function cleanup() {
  const ids = (list) => [...new Set(list.filter((value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value)))];
  const vehicleIds = ids(seeded.vehicleIds);
  const entryIds = ids(seeded.entryIds);
  const paymentIds = ids(seeded.paymentIds);
  const revisionIds = ids(seeded.revisionIds);
  const reportIds = ids(seeded.reportIds);
  const rateIds = ids(seeded.rateIds);
  const attachmentIds = ids(seeded.attachmentIds);
  let completionIds = ids(seeded.completionIds);
  const client = await pool.connect();
  try {
    if (vehicleIds.length > 0) {
      const completions = await client.query("SELECT id FROM title_completions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      completionIds = ids([...completionIds, ...completions.rows.map((row) => row.id)]);
    }
    await client.query("BEGIN");
    // QA cleanup only: bypass immutability triggers for the exact rows created by this test.
    await client.query("SET LOCAL session_replication_role = replica");
    if (attachmentIds.length > 0) {
      await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [attachmentIds]);
    }
    if (paymentIds.length > 0) {
      await client.query("DELETE FROM attachments WHERE entity_type = 'payment' AND entity_id = ANY($1::uuid[])", [paymentIds]);
      await client.query("DELETE FROM payment_audits WHERE payment_id = ANY($1::uuid[])", [paymentIds]);
      await client.query("DELETE FROM payment_allocations WHERE payment_id = ANY($1::uuid[])", [paymentIds]);
      await client.query("DELETE FROM employee_payments WHERE id = ANY($1::uuid[])", [paymentIds]);
    }
    if (revisionIds.length > 0) {
      await client.query("DELETE FROM weekly_report_review_flags WHERE revision_id = ANY($1::uuid[])", [revisionIds]);
      await client.query("DELETE FROM weekly_earnings_snapshots WHERE revision_id = ANY($1::uuid[])", [revisionIds]);
      await client.query("DELETE FROM weekly_report_revisions WHERE id = ANY($1::uuid[])", [revisionIds]);
    }
    if (reportIds.length > 0) {
      await client.query("DELETE FROM weekly_report_review_flags WHERE report_id = ANY($1::uuid[])", [reportIds]);
      await client.query("DELETE FROM weekly_reports WHERE id = ANY($1::uuid[])", [reportIds]);
    }
    if (completionIds.length > 0) {
      await client.query("DELETE FROM weekly_report_review_flags WHERE title_completion_id = ANY($1::uuid[])", [completionIds]);
      await client.query("DELETE FROM title_completion_corrections WHERE title_completion_id = ANY($1::uuid[])", [completionIds]);
    }
    if (rateIds.length > 0) {
      await client.query("DELETE FROM weekly_report_review_flags WHERE rate_id = ANY($1::uuid[])", [rateIds]);
      await client.query("UPDATE employee_compensation_rates SET correction_of_id = NULL, superseded_by_id = NULL WHERE id = ANY($1::uuid[])", [rateIds]);
      await client.query("DELETE FROM employee_compensation_rates WHERE id = ANY($1::uuid[])", [rateIds]);
    }
    if (vehicleIds.length > 0) {
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_completions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vehicleIds]);
    }
    if (entryIds.length > 0) {
      await client.query("DELETE FROM time_entry_audits WHERE time_entry_id = ANY($1::uuid[])", [entryIds]);
      await client.query("DELETE FROM time_entries WHERE id = ANY($1::uuid[])", [entryIds]);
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

async function main() {
  const admin = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const manager = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [MANAGER_EMAIL]);
  const staff = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [STAFF_EMAIL]);
  must("QA accounts exist", Boolean(admin && manager && staff), "seed QA users first");
  seeded.staffId = staff.id;
  const adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const managerCookie = await login(MANAGER_EMAIL, MANAGER_PASSWORD);
  const staffCookie = await login(STAFF_EMAIL, STAFF_PASSWORD);

  const location = await one(
    "SELECT id, name FROM locations WHERE is_dealership = true AND active = true ORDER BY name ASC LIMIT 1",
  );
  must("A dealership location exists", Boolean(location), "run migrations");
  const today = businessToday();
  const currentWeek = mondayOf(today);
  const week2 = addDays(currentWeek, -7);
  const week1 = addDays(currentWeek, -14);
  const suffix = Math.random().toString(36).replace(/[^a-z0-9]/g, "").toUpperCase().padEnd(6, "0").slice(0, 6);
  const suffixVin = suffix.replace(/[IOQ]/g, "0");

  // ---------------------------------------------------------------- schema checks
  const tables = await pool.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('employee_compensation_rates','weekly_earnings_snapshots','employee_payments',
                           'payment_allocations','payment_audits','title_completion_corrections',
                           'weekly_report_review_flags')
      ORDER BY table_name`,
  );
  check("Database tables for rates, snapshots, payments, allocations, audits and flags exist", tables.rows.length === 7, JSON.stringify(tables.rows));

  async function createVehicle(label) {
    const vin = `EARN${suffixVin}${String(seeded.vehicleIds.length + 1).padStart(7, "0")}`.slice(0, 17);
    const row = await one(
      `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, created_by)
       VALUES ($1, 2021, 'QA', $2, 'in_inventory', $3, $4, $5)
       RETURNING id, vin`,
      [vin, label, location.name, location.id, admin.id],
    );
    seeded.vehicleIds.push(row.id);
    await pool.query(
      `INSERT INTO title_records (vehicle_id, title_status, title_location, title_location_id)
       VALUES ($1, 'in_house', $2, $3)`,
      [row.id, location.name, location.id],
    );
    return row;
  }

  async function insertCompletion(vehicleId, completedAt, completedBy = staff.id, source = "qa_seed") {
    const row = await one(
      `INSERT INTO title_completions (vehicle_id, completed_at, completed_by, source, dealership_location_id)
       VALUES ($1, $2::timestamptz, $3, $4, $5)
       RETURNING id`,
      [vehicleId, completedAt, completedBy, source, location.id],
    );
    seeded.completionIds.push(row.id);
    return row.id;
  }

  async function addManualEntry(clockIn, clockOut, notes, breakMinutes = 0) {
    const response = await request(adminCookie, "POST", "/api/timesheet", {
      user_id: staff.id,
      clock_in: clockIn,
      clock_out: clockOut,
      break_minutes: breakMinutes,
      notes,
      location_id: location.id,
    });
    must("Manual time entry saved through timesheet API", response.status === 201, JSON.stringify(response.data));
    seeded.entryIds.push(response.data.entry.id);
    return response.data.entry.id;
  }

  async function weekly(cookie, week, userId = staff.id) {
    const response = await request(cookie, "GET", `/api/weekly-summary?week=${week}&userId=${userId}`);
    must(`Weekly summary loads for ${week}`, response.status === 200, JSON.stringify(response.data));
    return response.data;
  }

  // ---------------------------------------------------------------- 1 & 2: configure rates
  const rate1Response = await request(adminCookie, "POST", "/api/earnings/rates", {
    userId: staff.id,
    hourly_wage: 15,
    pay_per_title: 10,
    effective_start_date: addDays(week1, -7),
    active: true,
    notes: "QA initial hourly and per-title rate",
  });
  must("Configure hourly wage and per-title rate", rate1Response.status === 201, JSON.stringify(rate1Response.data));
  const rate1 = rate1Response.data.rate;
  seeded.rateIds.push(rate1.id);
  check("Rate 1 stores $15/hr, $10/title, effective date, creator and notes", rate1.hourly_wage === 15 && rate1.pay_per_title === 10 && rate1.effective_start_date === addDays(week1, -7) && rate1.created_by_name === "QA Administrator" && rate1.notes.includes("QA initial"), JSON.stringify(rate1));
  check("Rate 1 starts active and open-ended", rate1.active === true && rate1.effective_end_date === null, JSON.stringify(rate1));

  check("Configured rate appears in admin rate history API", (await request(adminCookie, "GET", `/api/earnings/rates?userId=${staff.id}`)).data?.rates?.some((rate) => rate.id === rate1.id));
  check("Managers cannot read compensation rate administration API", (await request(managerCookie, "GET", `/api/earnings/rates?userId=${staff.id}`)).status === 403);
  check("Staff cannot read compensation rate administration API", (await request(staffCookie, "GET", `/api/earnings/rates?userId=${staff.id}`)).status === 403);
  check("Staff cannot create compensation rates", (await request(staffCookie, "POST", "/api/earnings/rates", { userId: staff.id, hourly_wage: 99, pay_per_title: 99, effective_start_date: week1, notes: "x" })).status === 403);
  check("Managers cannot create compensation rates", (await request(managerCookie, "POST", "/api/earnings/rates", { userId: staff.id, hourly_wage: 99, pay_per_title: 99, effective_start_date: week1, notes: "x" })).status === 403);

  // Wage increase effective week2
  const rate2Response = await request(adminCookie, "POST", "/api/earnings/rates", {
    userId: staff.id,
    hourly_wage: 18,
    pay_per_title: 12,
    effective_start_date: week2,
    active: true,
    notes: "QA pay increase effective new work week",
  });
  must("Configure updated rate effective week 2", rate2Response.status === 201, JSON.stringify(rate2Response.data));
  const rate2 = rate2Response.data.rate;
  seeded.rateIds.push(rate2.id);
  const ratesAfterChange = (await request(adminCookie, "GET", `/api/earnings/rates?userId=${staff.id}`)).data.rates;
  const rate1AfterChange = ratesAfterChange.find((rate) => rate.id === rate1.id);
  check("Rate change closes previous period without overwriting previous amounts", rate1AfterChange.hourly_wage === 15 && rate1AfterChange.pay_per_title === 10 && rate1AfterChange.effective_start_date === addDays(week1, -7) && rate1AfterChange.effective_end_date === addDays(week2, -1) && rate1AfterChange.active === false, JSON.stringify(rate1AfterChange));
  check("New rate 2 stores $18/hr and $12/title", rate2.hourly_wage === 18 && rate2.pay_per_title === 12 && rate2.effective_start_date === week2 && rate2.effective_end_date === null && rate2.active === true, JSON.stringify(rate2));
  const olderDateAttempt = await request(adminCookie, "POST", "/api/earnings/rates", {
    userId: staff.id,
    hourly_wage: 20,
    pay_per_title: 14,
    effective_start_date: week2,
    active: true,
    notes: "QA invalid duplicate effective date",
  });
  check("New rate cannot share or precede the current rate effective date", olderDateAttempt.status === 409, JSON.stringify(olderDateAttempt.data));

  // ---------------------------------------------------------------- week 1 work records
  const w1Tue = addDays(week1, 1);
  const w1Wed = addDays(week1, 2);
  const w1Thu = addDays(week1, 3);
  await addManualEntry(timestamp(w1Tue, 14), timestamp(w1Tue, 22), "QA-EARN week 1 shift 1");
  const w1Entry2 = await addManualEntry(timestamp(w1Wed, 14), timestamp(w1Wed, 22), "QA-EARN week 1 shift 2");
  // Duplicate saved shift with identical clock-in/out must not double-count earnings.
  const duplicateEntry = await one(
    `INSERT INTO time_entries (user_id, clock_in, clock_out, break_minutes, total_hours, notes,
                               original_clock_in, original_clock_out, created_by, location_id, deleted_at)
     SELECT user_id, clock_in, clock_out, break_minutes, total_hours, 'QA-EARN duplicate shift',
            original_clock_in, original_clock_out, created_by, location_id, NULL
       FROM time_entries WHERE id = $1
     RETURNING id`,
    [w1Entry2],
  );
  seeded.entryIds.push(duplicateEntry.id);

  const v1 = await createVehicle("Week1 A");
  const v2 = await createVehicle("Week1 B");
  await insertCompletion(v1.id, timestamp(w1Tue, 18));
  await insertCompletion(v1.id, timestamp(w1Wed, 18)); // duplicate completion for same vehicle
  await insertCompletion(v2.id, timestamp(w1Tue, 18, 30));

  const w1Live = await weekly(staffCookie, week1);
  const w1Earnings = w1Live.report.earnings;
  check("Hourly earnings = counted completed hours × applicable hourly rate ($240)", w1Earnings.total_hours === 16 && w1Earnings.hourly_wage === 15 && w1Earnings.hourly_earnings === 240, JSON.stringify(w1Earnings));
  check("Duplicate shift excluded from hourly earnings and duplicate title counted once", w1Earnings.total_hours === 16 && w1Earnings.completed_titles === 2, JSON.stringify(w1Earnings));
  check("Per-title earnings = unique qualifying titles × rate ($20)", w1Earnings.pay_per_title === 10 && w1Earnings.completed_titles === 2 && w1Earnings.title_earnings === 20, JSON.stringify(w1Earnings));
  check("Combined weekly earnings total $260 with $0 received and Unpaid status", w1Earnings.total_expected === 260 && w1Earnings.payments_received === 0 && w1Earnings.remaining_unpaid === 260 && w1Earnings.payment_status === "unpaid", JSON.stringify(w1Earnings));
  check("Week 1 uses rate 1 only", w1Earnings.rates_used.length === 1 && w1Earnings.rates_used[0].rate_id === rate1.id && w1Earnings.rates_used[0].hourly_wage === 15 && w1Earnings.rates_used[0].pay_per_title === 10, JSON.stringify(w1Earnings.rates_used));

  // ---------------------------------------------------------------- payment 1 (partial) + proof
  const pay1Response = await request(managerCookie, "POST", "/api/earnings/payments", {
    userId: staff.id,
    amount: 100,
    date_received: w1Thu,
    payment_method: "check",
    week_start: week1,
    reference_number: `CHK-${suffix}-1`,
    notes: "QA partial payment",
  });
  must("Record first partial payment", pay1Response.status === 201, JSON.stringify(pay1Response.data));
  const pay1 = pay1Response.data.payment;
  seeded.paymentIds.push(pay1.id);
  check("Payment record saves amount, date, method, work week, reference and recorded by", pay1.amount === 100 && pay1.date_received === w1Thu && pay1.payment_method === "check" && pay1.week_start === week1 && pay1.week_end === addDays(week1, 6) && pay1.reference_number === `CHK-${suffix}-1` && pay1.recorded_by_name === "QA Manager", JSON.stringify(pay1));
  check("Every payment has exactly one allocation row", (await one("SELECT COUNT(*)::int AS count FROM payment_allocations WHERE payment_id = $1", [pay1.id])).count === 1);
  let paymentDeleteBlocked = false;
  try {
    await pool.query("DELETE FROM employee_payments WHERE id = $1", [pay1.id]);
  } catch (error) {
    paymentDeleteBlocked = error.code === "23514" || /permanent/i.test(error.message);
  }
  let paymentAuditUpdateBlocked = false;
  try {
    await pool.query("UPDATE payment_audits SET reason = 'tampered' WHERE payment_id = $1", [pay1.id]);
  } catch (error) {
    paymentAuditUpdateBlocked = error.code === "23514" || /append-only/i.test(error.message);
  }
  check("Database blocks hard deletion of payment records and changes to payment audit history", paymentDeleteBlocked && paymentAuditUpdateBlocked);
  let duplicateAllocationBlocked = false;
  try {
    await pool.query(
      `INSERT INTO payment_allocations (payment_id, user_id, week_start, week_end, amount)
       SELECT payment_id, user_id, week_start, week_end, amount FROM payment_allocations WHERE payment_id = $1`,
      [pay1.id],
    );
  } catch (error) {
    duplicateAllocationBlocked = error.code === "23505";
  }
  check("Database blocks applying the same payment twice (unique payment allocation)", duplicateAllocationBlocked);

  const form = new FormData();
  form.set("entityType", "payment");
  form.set("entityId", pay1.id);
  form.set("category", "payment_proof");
  form.set("file", new File([Buffer.from("%PDF-1.4\n%QA payment proof\n%%EOF\n")], "payment-proof.pdf", { type: "application/pdf" }));
  const proofResponse = await request(managerCookie, "POST", "/api/attachments", form, true);
  must("Upload optional payment proof attachment", proofResponse.status === 201, JSON.stringify(proofResponse.data));
  const proofId = proofResponse.data.attachment.id;
  seeded.attachmentIds.push(proofId);
  check("Payment proof linked to payment attachment entity", proofResponse.data.attachment.entity_type === "payment" && proofResponse.data.attachment.entity_id === pay1.id && proofResponse.data.attachment.category === "payment_proof");
  const proofFile = await request(staffCookie, "GET", `/api/attachments/${proofId}/file`);
  check("Employee can view their own payment proof file", proofFile.status === 200 && proofFile.buffer?.subarray(0, 4).toString() === "%PDF");
  const proofDelete = await request(adminCookie, "DELETE", `/api/attachments/${proofId}`, { reason: "QA should be blocked" });
  check("Payment proof files cannot be deleted directly", proofDelete.status === 409, JSON.stringify(proofDelete.data));

  const w1Partial = await weekly(staffCookie, week1);
  check("Partial payment shows Partially Paid, $100 received and $160 remaining", w1Partial.report.earnings.payments_received === 100 && w1Partial.report.earnings.remaining_unpaid === 160 && w1Partial.report.earnings.payment_status === "partially_paid" && w1Partial.report.earnings.payments.length === 1, JSON.stringify(w1Partial.report.earnings));

  // Submit week 1 snapshot
  const submit1 = await request(staffCookie, "POST", "/api/weekly-summary/submit", { weekStart: week1 });
  must("Submit week 1 weekly report", submit1.status === 201, JSON.stringify(submit1.data));
  const rev1 = submit1.data.revision;
  seeded.revisionIds.push(rev1.id);
  seeded.reportIds.push(rev1.report_id);
  check("Week 1 snapshot captures rates, earnings, partial payment and status", rev1.snapshot.data.earnings.hourly_wage === 15 && rev1.snapshot.data.earnings.pay_per_title === 10 && rev1.snapshot.data.earnings.total_expected === 260 && rev1.snapshot.data.earnings.payments_received === 100 && rev1.snapshot.data.earnings.remaining_unpaid === 160 && rev1.snapshot.data.earnings.payment_status === "partially_paid", JSON.stringify(rev1.snapshot.data.earnings));
  const snap1 = await one("SELECT * FROM weekly_earnings_snapshots WHERE revision_id = $1", [rev1.id]);
  check("Weekly earnings snapshot row stored for submitted report", snap1 && Number(snap1.total_expected) === 260 && Number(snap1.payments_received) === 100 && Number(snap1.remaining_unpaid) === 160 && snap1.payment_status === "partially_paid", JSON.stringify(snap1));

  // ---------------------------------------------------------------- payment 2 (full reconciliation)
  const pay2Response = await request(adminCookie, "POST", "/api/earnings/payments", {
    userId: staff.id,
    amount: 160,
    date_received: addDays(week1, 4),
    payment_method: "cash",
    week_start: week1,
    reference_number: `CASH-${suffix}-2`,
    notes: "QA second payment",
  });
  must("Record second payment for same work week", pay2Response.status === 201, JSON.stringify(pay2Response.data));
  const pay2 = pay2Response.data.payment;
  seeded.paymentIds.push(pay2.id);
  check("Two payments remain separate permanent records", pay1.id !== pay2.id && (await one("SELECT COUNT(*)::int AS count FROM employee_payments WHERE user_id = $1 AND id = ANY($2::uuid[])", [staff.id, [pay1.id, pay2.id]])).count === 2);
  const w1Paid = await weekly(managerCookie, week1);
  check("Second payment reconciles week 1 to Paid with $0 remaining", w1Paid.report.earnings.payments_received === 260 && w1Paid.report.earnings.remaining_unpaid === 0 && w1Paid.report.earnings.payment_status === "paid" && w1Paid.report.earnings.payments.length === 2, JSON.stringify(w1Paid.report.earnings));
  const rev1Again = await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev1.id]);
  check("Submitted week 1 snapshot stays unchanged after later payments", rev1Again.snapshot.data.earnings.payments_received === 100 && rev1Again.snapshot.data.earnings.remaining_unpaid === 160 && rev1Again.snapshot.data.earnings.payment_status === "partially_paid");

  // Correct payment 2 while retaining audit history
  const correctPayDown = await request(managerCookie, "PATCH", `/api/earnings/payments/${pay2.id}`, {
    action: "correct",
    amount: 150,
    reason: "QA payment amount recorded incorrectly",
  });
  must("Authorized manager corrects a recorded payment", correctPayDown.status === 200, JSON.stringify(correctPayDown.data));
  check("Payment correction retains audit history and previous amount", correctPayDown.data.payment.amount === 150 && correctPayDown.data.payment.audits.length === 2 && correctPayDown.data.payment.audits.some((audit) => audit.action === "corrected" && audit.previous_values?.amount === 160 && audit.reason.includes("QA payment amount")), JSON.stringify(correctPayDown.data.payment));
  const w1AfterCorrection = await weekly(staffCookie, week1);
  check("Payment correction updates live remaining balance to $10 Partially Paid", w1AfterCorrection.report.earnings.payments_received === 250 && w1AfterCorrection.report.earnings.remaining_unpaid === 10 && w1AfterCorrection.report.earnings.payment_status === "partially_paid", JSON.stringify(w1AfterCorrection.report.earnings));
  const correctPayBack = await request(adminCookie, "PATCH", `/api/earnings/payments/${pay2.id}`, {
    action: "correct", amount: 160, reason: "QA restore corrected amount",
  });
  check("Payment correction back to $160 restores Paid status with full audit trail", correctPayBack.status === 200 && correctPayBack.data.payment.audits.length === 3 && (await weekly(staffCookie, week1)).report.earnings.payment_status === "paid", JSON.stringify(correctPayBack.data.payment));
  check("Staff cannot record payments received", (await request(staffCookie, "POST", "/api/earnings/payments", { userId: staff.id, amount: 1, date_received: w1Thu, payment_method: "cash", week_start: week1 })).status === 403);
  check("Staff cannot correct payments", (await request(staffCookie, "PATCH", `/api/earnings/payments/${pay2.id}`, { action: "correct", amount: 1, reason: "no" })).status === 403);
  check("Staff cannot read another employee's payments", (await request(staffCookie, "GET", `/api/earnings/payments?userId=${manager.id}`)).status === 403);

  // ---------------------------------------------------------------- week 2 work records with new rates
  const w2Tue = addDays(week2, 1);
  const w2Thu = addDays(week2, 3);
  await addManualEntry(timestamp(w2Tue, 14), timestamp(w2Tue, 22), "QA-EARN week 2 shift 1");
  await addManualEntry(timestamp(w2Thu, 15), timestamp(w2Thu, 19), "QA-EARN week 2 shift 2");
  const v3 = await createVehicle("Week2 A");
  const v4 = await createVehicle("Week2 B");
  const v5 = await createVehicle("Week2 C");
  await insertCompletion(v3.id, timestamp(w2Tue, 18));
  await insertCompletion(v3.id, timestamp(addDays(week2, 2), 18));
  await insertCompletion(v4.id, timestamp(w2Tue, 18, 30));
  const v5CompletionId = await insertCompletion(v5.id, timestamp(w2Thu, 18));

  const w2Live = await weekly(staffCookie, week2);
  const w2Earnings = w2Live.report.earnings;
  check("Week 2 uses new rates ($18/hr, $12/title) with $216 hourly, $36 title, $252 total", w2Earnings.total_hours === 12 && w2Earnings.hourly_wage === 18 && w2Earnings.hourly_earnings === 216 && w2Earnings.completed_titles === 3 && w2Earnings.pay_per_title === 12 && w2Earnings.title_earnings === 36 && w2Earnings.total_expected === 252, JSON.stringify(w2Earnings));
  check("Week 2 rates used list points to rate 2 only", w2Earnings.rates_used.length === 1 && w2Earnings.rates_used[0].rate_id === rate2.id, JSON.stringify(w2Earnings.rates_used));
  const w1Still = await weekly(staffCookie, week1);
  check("Week 1 live earnings remain based on original rates after rate change", w1Still.report.earnings.hourly_wage === 15 && w1Still.report.earnings.pay_per_title === 10 && w1Still.report.earnings.total_expected === 260, JSON.stringify(w1Still.report.earnings));
  const rev1AfterRateChange = await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev1.id]);
  check("Previously submitted week 1 report stays unchanged after rate change", rev1AfterRateChange.snapshot.data.earnings.hourly_wage === 15 && rev1AfterRateChange.snapshot.data.earnings.pay_per_title === 10 && rev1AfterRateChange.snapshot.data.earnings.total_expected === 260);

  const pay3Response = await request(managerCookie, "POST", "/api/earnings/payments", {
    userId: staff.id,
    amount: 200,
    date_received: addDays(week2, 4),
    payment_method: "direct_deposit",
    week_start: week2,
    reference_number: `DD-${suffix}-3`,
    notes: "QA week 2 partial direct deposit",
  });
  must("Record week 2 payment", pay3Response.status === 201, JSON.stringify(pay3Response.data));
  const pay3 = pay3Response.data.payment;
  seeded.paymentIds.push(pay3.id);
  const submit2 = await request(staffCookie, "POST", "/api/weekly-summary/submit", { weekStart: week2 });
  must("Submit week 2 weekly report", submit2.status === 201, JSON.stringify(submit2.data));
  const rev2v1 = submit2.data.revision;
  seeded.revisionIds.push(rev2v1.id);
  seeded.reportIds.push(rev2v1.report_id);
  check("Week 2 submitted snapshot stores new rates, $252 expected, $200 received, $52 remaining", rev2v1.snapshot.data.earnings.hourly_wage === 18 && rev2v1.snapshot.data.earnings.pay_per_title === 12 && rev2v1.snapshot.data.earnings.total_expected === 252 && rev2v1.snapshot.data.earnings.payments_received === 200 && rev2v1.snapshot.data.earnings.remaining_unpaid === 52 && rev2v1.snapshot.data.earnings.payment_status === "partially_paid", JSON.stringify(rev2v1.snapshot.data.earnings));

  // ---------------------------------------------------------------- rate correction + review flags
  const correctionResponse = await request(adminCookie, "PATCH", `/api/earnings/rates/${rate2.id}/correct`, {
    hourly_wage: 20,
    pay_per_title: 15,
    effective_start_date: week2,
    notes: "QA corrected rate record",
    reason: "QA rate entered incorrectly",
  });
  must("Administrator corrects an incorrectly entered rate", correctionResponse.status === 200, JSON.stringify(correctionResponse.data));
  const correctedRate = correctionResponse.data.rate;
  seeded.rateIds.push(correctedRate.id);
  check("Rate correction reports submitted reports flagged for review", correctionResponse.data.flaggedReports >= 1, JSON.stringify(correctionResponse.data));
  const ratesAfterCorrection = (await request(adminCookie, "GET", `/api/earnings/rates?userId=${staff.id}`)).data.rates;
  const originalRate2 = ratesAfterCorrection.find((rate) => rate.id === rate2.id);
  const newRateRow = ratesAfterCorrection.find((rate) => rate.id === correctedRate.id);
  check("Correction preserves original rate record and marks it replaced", originalRate2.hourly_wage === 18 && originalRate2.pay_per_title === 12 && originalRate2.superseded_by_id === correctedRate.id, JSON.stringify(originalRate2));
  check("Correction stores new amounts, effective date, administrator and reason", newRateRow.hourly_wage === 20 && newRateRow.pay_per_title === 15 && newRateRow.effective_start_date === week2 && newRateRow.correction_of_id === rate2.id && newRateRow.corrected_by_name === "QA Administrator" && newRateRow.correction_reason === "QA rate entered incorrectly" && Boolean(newRateRow.corrected_at), JSON.stringify(newRateRow));

  const w2AfterCorrection = await weekly(staffCookie, week2);
  check("Unsubmitted/live earnings recalculate after rate correction (12×$20 + 3×$15 = $285)", w2AfterCorrection.report.earnings.hourly_earnings === 240 && w2AfterCorrection.report.earnings.title_earnings === 45 && w2AfterCorrection.report.earnings.total_expected === 285 && w2AfterCorrection.report.earnings.remaining_unpaid === 85 && w2AfterCorrection.report.earnings.hourly_wage === 20 && w2AfterCorrection.report.earnings.pay_per_title === 15, JSON.stringify(w2AfterCorrection.report.earnings));
  const rev2v1AfterCorrection = await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev2v1.id]);
  check("Submitted week 2 snapshot is not silently changed by rate correction", rev2v1AfterCorrection.snapshot.data.earnings.total_expected === 252 && rev2v1AfterCorrection.snapshot.data.earnings.hourly_wage === 18 && rev2v1AfterCorrection.snapshot.data.earnings.pay_per_title === 12);
  const openFlagsAfterRate = await pool.query("SELECT * FROM weekly_report_review_flags WHERE user_id = $1 AND week_start = $2 AND resolved_at IS NULL", [staff.id, week2]);
  check("Submitted week 2 report flagged for review with reason and flagger", openFlagsAfterRate.rows.length >= 1 && openFlagsAfterRate.rows.some((flag) => flag.reason.includes("QA rate entered incorrectly") && flag.flagged_by_name === "QA Administrator"), JSON.stringify(openFlagsAfterRate.rows));
  const w1AfterRateCorrection = await weekly(staffCookie, week1);
  check("Week 1 and its submitted snapshot stay unchanged after rate correction", w1AfterRateCorrection.report.earnings.total_expected === 260 && (await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev1.id])).snapshot.data.earnings.total_expected === 260);
  check("No review flag is raised for week 1", (await pool.query("SELECT 1 FROM weekly_report_review_flags WHERE user_id = $1 AND week_start = $2 AND resolved_at IS NULL", [staff.id, week1])).rows.length === 0);

  // Compensation history screen content
  const historyResponse = await request(adminCookie, "GET", `/earnings/history?userId=${staff.id}`);
  const historyHtml = String(historyResponse.data ?? "").replace(/<!-- -->/g, "");
  check("Compensation History page accessible to administrators", historyResponse.status === 200, `status ${historyResponse.status}`);
  check("Compensation History shows both rate periods, replacement and correction details", historyHtml.includes("$15.00/hr") && historyHtml.includes("$10.00/title") && historyHtml.includes("$18.00/hr") && historyHtml.includes("$12.00/title") && historyHtml.includes("$20.00/hr") && historyHtml.includes("$15.00/title") && historyHtml.includes("Replaced by correction") && historyHtml.includes("QA rate entered incorrectly") && historyHtml.includes(addDays(week1, -7)) && historyHtml.includes(week2), "history content missing expected rate strings");
  check("Compensation History lists associated weekly earnings periods", historyHtml.includes("Associated Weekly Earnings Periods") && historyHtml.includes("$285.00"));
  check("Managers cannot open Compensation History admin screen", (await request(managerCookie, "GET", `/earnings/history`)).status !== 200);
  const settingsResponse = await request(adminCookie, "GET", `/earnings/settings?userId=${staff.id}`);
  check("Pay Rate Settings page accessible to administrators", settingsResponse.status === 200 && String(settingsResponse.data).includes("Hourly Wage") && String(settingsResponse.data).includes("Pay Per Title"));
  check("Managers cannot open Pay Rate Settings admin screen", (await request(managerCookie, "GET", `/earnings/settings`)).status !== 200);

  // ---------------------------------------------------------------- title completion correction
  await setTitleStatus(v5.id, "completed"); // restore flow requires the vehicle title to be Completed again
  const excludeResponse = await request(managerCookie, "POST", `/api/earnings/title-completions/${v5CompletionId}`, {
    action: "exclude",
    reason: "QA title was incorrectly marked complete",
  });
  must("Authorized manager excludes an incorrectly completed title", excludeResponse.status === 200, JSON.stringify(excludeResponse.data));
  const w2Excluded = await weekly(staffCookie, week2);
  check("Excluded title is removed from title earnings and live totals recalculate", w2Excluded.report.earnings.completed_titles === 2 && w2Excluded.report.earnings.title_earnings === 30 && w2Excluded.report.earnings.total_expected === 270 && w2Excluded.report.earnings.excluded_titles.length === 1, JSON.stringify(w2Excluded.report.earnings));
  check("Excluded title creates correction history and flags submitted report", (await one("SELECT COUNT(*)::int AS count FROM title_completion_corrections WHERE title_completion_id = $1 AND action = 'excluded'", [v5CompletionId])).count === 1 && (await pool.query("SELECT 1 FROM weekly_report_review_flags WHERE user_id = $1 AND week_start = $2 AND resolved_at IS NULL AND title_completion_id = $3", [staff.id, week2, v5CompletionId])).rows.length >= 1);
  const restoreResponse = await request(adminCookie, "POST", `/api/earnings/title-completions/${v5CompletionId}`, {
    action: "restore",
    reason: "QA completion was excluded by mistake",
  });
  must("Authorized administrator restores a title completion", restoreResponse.status === 200, JSON.stringify(restoreResponse.data));
  const w2Restored = await weekly(staffCookie, week2);
  check("Restored title returns to earnings and correction history keeps both actions", w2Restored.report.earnings.completed_titles === 3 && w2Restored.report.earnings.total_expected === 285 && (await one("SELECT COUNT(*)::int AS count FROM title_completion_corrections WHERE title_completion_id = $1", [v5CompletionId])).count === 2, JSON.stringify(w2Restored.report.earnings));
  check("Staff cannot correct title completions", (await request(staffCookie, "POST", `/api/earnings/title-completions/${v5CompletionId}`, { action: "exclude", reason: "no" })).status === 403);

  // Resubmit week 2 with correction reason; flags resolve; original revision preserved
  const missingReason = await request(staffCookie, "POST", "/api/weekly-summary/submit", { weekStart: week2 });
  check("Correction resubmission requires a reason", missingReason.status === 409, JSON.stringify(missingReason.data));
  const resubmit2 = await request(staffCookie, "POST", "/api/weekly-summary/submit", {
    weekStart: week2,
    correction_reason: "QA resubmit with corrected rates and title completion review",
  });
  must("Correct and resubmit week 2 weekly report", resubmit2.status === 200, JSON.stringify(resubmit2.data));
  const rev2v2 = resubmit2.data.revision;
  seeded.revisionIds.push(rev2v2.id);
  seeded.reportIds.push(rev2v2.report_id);
  check("Resubmitted week 2 snapshot uses corrected rates and resolution totals", rev2v2.version === 2 && rev2v2.status === "corrected_resubmitted" && rev2v2.snapshot.data.earnings.hourly_wage === 20 && rev2v2.snapshot.data.earnings.pay_per_title === 15 && rev2v2.snapshot.data.earnings.total_expected === 285 && rev2v2.snapshot.data.earnings.payments_received === 200 && rev2v2.snapshot.data.earnings.remaining_unpaid === 85 && rev2v2.snapshot.data.earnings.payment_status === "partially_paid", JSON.stringify(rev2v2.snapshot.data.earnings));
  check("Original week 2 revision 1 snapshot is preserved", (await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev2v1.id])).snapshot.data.earnings.total_expected === 252);
  const resolvedFlags = await pool.query("SELECT * FROM weekly_report_review_flags WHERE user_id = $1 AND week_start = $2", [staff.id, week2]);
  check("Resubmission resolves submitted-report review flags with audit note", resolvedFlags.rows.length >= 1 && resolvedFlags.rows.every((flag) => flag.resolved_at !== null && flag.resolved_by !== null && flag.resolution_note), JSON.stringify(resolvedFlags.rows));
  const snapshotsWeek2 = await pool.query("SELECT * FROM weekly_earnings_snapshots WHERE user_id = $1 AND week_start = $2 ORDER BY created_at ASC", [staff.id, week2]);
  check("Both week 2 earnings snapshots retained (original $252 and corrected $285)", snapshotsWeek2.rows.length === 2 && snapshotsWeek2.rows.some((row) => Number(row.total_expected) === 252) && snapshotsWeek2.rows.some((row) => Number(row.total_expected) === 285));

  // Void a temporary payment after resubmission to verify permanent records and excluded totals
  const tempPayResponse = await request(managerCookie, "POST", "/api/earnings/payments", {
    userId: staff.id,
    amount: 10,
    date_received: addDays(week2, 5),
    payment_method: "other",
    week_start: week2,
    reference_number: `QA-VOID-${suffix}`,
    notes: "QA temporary payment to void",
  });
  must("Record temporary payment for void test", tempPayResponse.status === 201, JSON.stringify(tempPayResponse.data));
  const tempPay = tempPayResponse.data.payment;
  seeded.paymentIds.push(tempPay.id);
  const voidResponse = await request(managerCookie, "PATCH", `/api/earnings/payments/${tempPay.id}`, {
    action: "void",
    reason: "QA duplicate payment recorded by mistake",
  });
  must("Authorized manager voids payment while retaining record and audit history", voidResponse.status === 200 && voidResponse.data.payment.voided_at && voidResponse.data.payment.void_reason.includes("QA duplicate") && voidResponse.data.payment.audits.some((audit) => audit.action === "voided"), JSON.stringify(voidResponse.data));
  const w2AfterVoid = await weekly(staffCookie, week2);
  check("Voided payment is excluded from received totals but remains in payment history", w2AfterVoid.report.earnings.payments_received === 200 && w2AfterVoid.report.earnings.remaining_unpaid === 85 && w2AfterVoid.report.earnings.payments.length === 2 && w2AfterVoid.report.earnings.payments.some((payment) => payment.id === tempPay.id && payment.voided_at), JSON.stringify(w2AfterVoid.report.earnings));

  // ---------------------------------------------------------------- current week clock-in/clock-out + title API attribution
  const clockIn = await request(staffCookie, "POST", "/api/timesheet/clock", { action: "in", location_id: location.id, notes: "QA-EARN clock in" });
  must("Clock in through timesheet API", clockIn.status === 200 && clockIn.data.entry?.id, JSON.stringify(clockIn.data));
  seeded.entryIds.push(clockIn.data.entry.id);
  const openShiftWeek = await weekly(staffCookie, currentWeek);
  check("Open incomplete shift is excluded from finalized hourly earnings", openShiftWeek.report.earnings.total_hours === 0 && openShiftWeek.report.earnings.total_expected === 0 && openShiftWeek.report.timesheet.incomplete_count === 1, JSON.stringify(openShiftWeek.report.earnings));
  const clockOut = await request(staffCookie, "POST", "/api/timesheet/clock", { action: "out", break_minutes: 0, notes: "QA-EARN clock out" });
  must("Clock out through timesheet API", clockOut.status === 200 && clockOut.data.entry?.clock_out, JSON.stringify(clockOut.data));
  const closedShiftWeek = await weekly(staffCookie, currentWeek);
  check("Completed clock-in/clock-out shift is saved and no longer incomplete", closedShiftWeek.report.timesheet.incomplete_count === 0 && closedShiftWeek.report.earnings.total_hours === 0, JSON.stringify(closedShiftWeek.report.earnings));
  await addManualEntry(timestamp(currentWeek, 14), timestamp(currentWeek, 22), "QA-EARN current week shift");
  const v6 = await createVehicle("Current Week API Completion");
  const titlePatch = await request(staffCookie, "PATCH", `/api/vehicles/${v6.id}/title`, {
    title_status: "completed",
    title_state: "OH",
    title_holder: "VIP Motors",
    title_location: location.name,
    notes: "QA current week completion through title API",
  });
  must("Complete a title through vehicle title API", titlePatch.status === 200, JSON.stringify(titlePatch.data));
  const completionRow = await one("SELECT * FROM title_completions WHERE vehicle_id = $1 ORDER BY completed_at DESC LIMIT 1", [v6.id]);
  seeded.completionIds.push(completionRow.id);
  check("Title completion trigger attributes completion to signed-in employee", completionRow.completed_by === staff.id, JSON.stringify(completionRow));
  const currentWeekReport = await weekly(staffCookie, currentWeek);
  check("Current week earnings use effective corrected rate ($160 hourly + $15 title = $175)", currentWeekReport.report.earnings.total_hours === 8 && currentWeekReport.report.earnings.hourly_wage === 20 && currentWeekReport.report.earnings.hourly_earnings === 160 && currentWeekReport.report.earnings.completed_titles === 1 && currentWeekReport.report.earnings.pay_per_title === 15 && currentWeekReport.report.earnings.title_earnings === 15 && currentWeekReport.report.earnings.total_expected === 175 && currentWeekReport.report.earnings.remaining_unpaid === 175 && currentWeekReport.report.earnings.payment_status === "unpaid", JSON.stringify(currentWeekReport.report.earnings));

  // ---------------------------------------------------------------- dashboard
  const dashboard = await request(adminCookie, "GET", `/api/earnings?userId=${staff.id}`);
  must("Admin can load employee earnings dashboard", dashboard.status === 200, JSON.stringify(dashboard.data));
  const cards = dashboard.data.cards;
  const monthStart = `${today.slice(0, 7)}-01`;
  const expectedMonth = [week1, week2, currentWeek].every((week) => week >= monthStart) ? 720 : null;
  check("Dashboard cards: current week expected $175 and received $0", cards.currentWeekExpected === 175 && cards.currentWeekReceived === 0, JSON.stringify(cards));
  check("Dashboard current outstanding balance sums unpaid weeks ($85 + $175 = $260)", cards.currentOutstandingBalance === 260, JSON.stringify(cards));
  check("Dashboard month-to-date and year-to-date earnings are accurate", cards.monthToDateEarnings === 720 && cards.yearToDateEarnings === 720 && (expectedMonth === null || expectedMonth === 720), JSON.stringify(cards));
  const filteredDashboard = await request(adminCookie, "GET", `/api/earnings?userId=${staff.id}&from=${week1}&to=${week2}`);
  must("Admin can filter dashboard by employee and date range", filteredDashboard.status === 200, JSON.stringify(filteredDashboard.data));
  const period = filteredDashboard.data.period;
  check("Dashboard filtered period shows $545 expected, $460 received, $85 remaining, 5 titles and 28 hours", period.expected === 545 && period.received === 460 && period.remaining === 85 && period.titles === 5 && period.hours === 28 && period.status === "partially_paid", JSON.stringify(period));
  check("Dashboard filtered period lists both submitted work weeks", filteredDashboard.data.weekly.length === 2, JSON.stringify(filteredDashboard.data.weekly));
  const ownDashboard = await request(staffCookie, "GET", "/api/earnings");
  check("Staff can view their own earnings dashboard", ownDashboard.status === 200 && ownDashboard.data.scope.userId === staff.id && ownDashboard.data.cards.currentWeekExpected === 175, JSON.stringify(ownDashboard.data?.scope));
  check("Staff cannot view another employee's earnings dashboard", (await request(staffCookie, "GET", `/api/earnings?userId=${manager.id}`)).status === 403);
  check("Unauthenticated dashboard API request is rejected", (await request("", "GET", "/api/earnings")).status === 401);

  // ---------------------------------------------------------------- exports
  const xlsxResponse = await request(staffCookie, "GET", `/api/weekly-summary/export?format=xlsx&revisionId=${rev2v2.id}`);
  must("Excel export for corrected week 2 snapshot downloads", xlsxResponse.status === 200 && xlsxResponse.buffer && xlsxResponse.buffer.length > 1000, `status ${xlsxResponse.status}`);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(xlsxResponse.buffer);
  const sheetNames = workbook.worksheets.map((sheet) => sheet.name);
  check("Excel export includes Earnings, Rates Used and Payments sheets", sheetNames.includes("Summary") && sheetNames.includes("Earnings") && sheetNames.includes("Rates Used") && sheetNames.includes("Payments"), JSON.stringify(sheetNames));
  const summaryValues = {};
  workbook.getWorksheet("Summary").eachRow((row) => {
    const field = row.getCell(1).value;
    const value = row.getCell(2).value;
    if (typeof field === "string") summaryValues[field] = value;
  });
  check("Excel export shows Total Expected $285, Payments Received $200, Remaining Balance $85", Number(summaryValues["Total Expected"]) === 285 && Number(summaryValues["Payments Received"]) === 200 && Number(summaryValues["Remaining Balance"]) === 85 && summaryValues["Payment Status"] === "Partially Paid", JSON.stringify(summaryValues));
  const ratesSheetRows = [];
  workbook.getWorksheet("Rates Used").eachRow((row) => ratesSheetRows.push(row.values));
  check("Excel Rates Used sheet shows $20/hr and $15/title", ratesSheetRows.some((row) => Number(row[5]) === 20 && Number(row[6]) === 15 && Number(row[9]) === 3 && Number(row[10]) === 45), JSON.stringify(ratesSheetRows));
  const paymentRows = [];
  workbook.getWorksheet("Payments").eachRow((row) => paymentRows.push(row.values));
  check("Excel Payments sheet shows payment date and $200 amount", paymentRows.some((row) => row[2] === addDays(week2, 4) && Number(row[3]) === 200 && row[4] === "Direct Deposit"), JSON.stringify(paymentRows));
  const xlsxWeek1 = await request(staffCookie, "GET", `/api/weekly-summary/export?format=xlsx&revisionId=${rev1.id}`);
  const workbook1 = new ExcelJS.Workbook();
  await workbook1.xlsx.load(xlsxWeek1.buffer);
  const summary1 = {};
  workbook1.getWorksheet("Summary").eachRow((row) => {
    if (typeof row.getCell(1).value === "string") summary1[row.getCell(1).value] = row.getCell(2).value;
  });
  const rates1Rows = [];
  workbook1.getWorksheet("Rates Used").eachRow((row) => rates1Rows.push(row.values));
  check("Historical week 1 export retains original $15/hr, $10/title and $260 total", Number(summary1["Total Expected"]) === 260 && Number(summary1["Hourly Wage"]) === 15 && Number(summary1["Pay Per Title"]) === 10 && rates1Rows.some((row) => Number(row[5]) === 15 && Number(row[6]) === 10), JSON.stringify({ summary1, rates1Rows }));
  const pdfResponse = await request(staffCookie, "GET", `/api/weekly-summary/export?format=pdf&revisionId=${rev2v2.id}`);
  check("PDF export returns a valid PDF for the corrected week 2 snapshot", pdfResponse.status === 200 && pdfResponse.buffer?.subarray(0, 4).toString() === "%PDF" && pdfResponse.buffer.length > 2000, `status ${pdfResponse.status} bytes ${pdfResponse.buffer?.length}`);

  // ---------------------------------------------------------------- page rendering + mobile-friendly markup
  const weeklyPage = await request(adminCookie, "GET", `/weekly-summary?week=${week2}&userId=${staff.id}`);
  const weeklyHtml = String(weeklyPage.data ?? "");
  check("Weekly Summary page renders Earnings section, summary cards and + Record Payment Received", weeklyPage.status === 200 && weeklyHtml.includes("Earnings &amp; Pay") && weeklyHtml.includes("Hourly Earnings") && weeklyHtml.includes("Title Earnings") && weeklyHtml.includes("Total Expected") && weeklyHtml.includes("Payments Received") && weeklyHtml.includes("Remaining Balance") && weeklyHtml.includes("+ Record Payment Received") && weeklyHtml.includes("Earnings Summary"), "weekly summary page missing earnings content");
  const snapshotPage = await request(staffCookie, "GET", `/weekly-summary/reports/${rev2v2.id}`);
  const snapshotHtml = String(snapshotPage.data ?? "");
  check("Submitted snapshot page shows frozen corrected earnings and historical payment state", snapshotPage.status === 200 && snapshotHtml.includes("$285.00") && snapshotHtml.includes("$200.00") && snapshotHtml.includes("$85.00") && snapshotHtml.includes("Earnings &amp; Pay") && snapshotHtml.includes("Partially Paid"), "snapshot page content missing");
  const oldSnapshotPage = await request(staffCookie, "GET", `/weekly-summary/reports/${rev2v1.id}`);
  check("Original week 2 snapshot page retains $252 expected and $52 remaining", oldSnapshotPage.status === 200 && String(oldSnapshotPage.data).includes("$252.00") && String(oldSnapshotPage.data).includes("$52.00"));
  const oldWeek1Page = await request(staffCookie, "GET", `/weekly-summary/reports/${rev1.id}`);
  check("Historical week 1 snapshot page retains $260 expected and $160 remaining", oldWeek1Page.status === 200 && String(oldWeek1Page.data).includes("$260.00") && String(oldWeek1Page.data).includes("$160.00"));
  const dashboardPage = await request(adminCookie, "GET", `/earnings?userId=${staff.id}`);
  const dashboardHtml = String(dashboardPage.data ?? "");
  check("Earnings dashboard page renders cards, payment history and prominent payment button", dashboardPage.status === 200 && dashboardHtml.includes("Current Week Expected") && dashboardHtml.includes("Current Outstanding Balance") && dashboardHtml.includes("Month-to-Date Earnings") && dashboardHtml.includes("Year-to-Date Earnings") && dashboardHtml.includes("Total Titles Processed") && dashboardHtml.includes("Total Hours Worked") && dashboardHtml.includes("+ Record Payment Received") && dashboardHtml.includes("Payment History &amp; Reconciliation") && dashboardHtml.includes("Weekly Breakdown"), "dashboard page content missing");
  check("Mobile markup: viewport meta, 44px touch controls, responsive grids and no forced horizontal widths", weeklyHtml.includes('name="viewport"') && weeklyHtml.includes("width=device-width") && dashboardHtml.includes("min-h-[52px]") && dashboardHtml.includes("grid-cols-2") && dashboardHtml.includes("sm:grid-cols-3") && !dashboardHtml.includes("min-w-[600px]"), "mobile markup check failed");
  const staffPage = await request(staffCookie, "GET", "/earnings");
  const staffHtml = String(staffPage.data ?? "");
  check("Staff earnings page hides payment recording and employee filter but keeps own date-range filter", staffPage.status === 200 && !staffHtml.includes("+ Record Payment Received") && !staffHtml.includes('id="dashboard-employee"') && staffHtml.includes('id="dashboard-from"') && staffHtml.includes("Current Week Expected"), "staff page should be read-only with own date filter");

  // Backdated new rate effective inside an already-submitted week flags that report for review.
  const rate3Response = await request(adminCookie, "POST", "/api/earnings/rates", {
    userId: staff.id,
    hourly_wage: 22,
    pay_per_title: 16,
    effective_start_date: addDays(week2, 1),
    active: true,
    notes: "QA backdated rate inside submitted week",
  });
  must("Create backdated rate effective inside submitted week", rate3Response.status === 201, JSON.stringify(rate3Response.data));
  seeded.rateIds.push(rate3Response.data.rate.id);
  check("Backdated new rate flags already-submitted weekly report for review", rate3Response.data.flaggedReports >= 1 && (await pool.query("SELECT 1 FROM weekly_report_review_flags WHERE user_id = $1 AND week_start = $2 AND resolved_at IS NULL AND rate_id = $3", [staff.id, week2, rate3Response.data.rate.id])).rows.length >= 1, JSON.stringify(rate3Response.data));
  const rev2v2AfterRate3 = await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev2v2.id]);
  check("Backdated rate does not silently change the submitted week 2 snapshot", rev2v2AfterRate3.snapshot.data.earnings.total_expected === 285 && rev2v2AfterRate3.snapshot.data.earnings.hourly_wage === 20);

  console.log(`\n${results.filter((result) => result.pass).length}/${results.length} checks passed.`);
  const failures = results.filter((result) => !result.pass);
  if (failures.length > 0) {
    console.error("Failures:", failures.map((failure) => `${failure.name}: ${failure.detail}`).join("\n"));
    process.exitCode = 1;
  }
}

function formatDisplayDate(dateIso) {
  const [year, month, day] = dateIso.split("-");
  return `${month}/${day}/${year}`;
}

try {
  await main();
} catch (error) {
  console.error("QA run failed:", error);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
}
