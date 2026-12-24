/**
 * Earnings, per-title BMV submission triggers, payments and weekly snapshots QA.
 *
 * Replaces the legacy pre-BMV-trigger earnings script (archived at
 * scripts/legacy/qa-earnings-legacy.mjs.bak). Uses a temporary employee at a
 * real dealership location and cleans up its records at the end.
 */
import pg from "pg";
import bcrypt from "bcryptjs";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "qa@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const MANAGER_EMAIL = process.env.QA_MANAGER_EMAIL || "manager@vipmotors.test";
const MANAGER_PASSWORD = process.env.QA_MANAGER_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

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
async function one(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows[0];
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
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function timestamp(dateIso, hourUtc, minuteUtc = 0) {
  return `${dateIso}T${String(hourUtc).padStart(2, "0")}:${String(minuteUtc).padStart(2, "0")}:00.000Z`;
}
async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  const cookie = setCookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  return { status: response.status, data, cookie };
}
async function request(cookie, method, route, body) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE_URL}${route}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return { status: response.status, data: await response.json().catch(() => null) };
  }
  return { status: response.status, data: await response.text() };
}
const get = (cookie, route) => request(cookie, "GET", route);
const post = (cookie, route, body) => request(cookie, "POST", route, body);
const patch = (cookie, route, body) => request(cookie, "PATCH", route, body);

const seeded = { userId: null, vehicleIds: [], entryIds: [], rateIds: [], paymentIds: [] };

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const vehicleIds = seeded.vehicleIds;
    const entryIds = seeded.entryIds;
    const rateIds = seeded.rateIds;
    const paymentIds = seeded.paymentIds;
    if (vehicleIds.length) {
      const submissions = await client.query("SELECT id FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      const submissionIds = submissions.rows.map((row) => row.id);
      if (submissionIds.length) {
        const earnings = await client.query("SELECT id FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [submissionIds]);
        const earningIds = earnings.rows.map((row) => row.id);
        await client.query("DELETE FROM title_earnings_audits WHERE submission_id = ANY($1::uuid[]) OR earnings_id = ANY($2::uuid[])", [submissionIds, earningIds]);
        await client.query("DELETE FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [submissionIds]);
        await client.query("DELETE FROM weekly_report_review_flags WHERE submission_id = ANY($1::uuid[])", [submissionIds]);
        await client.query("DELETE FROM title_bmv_submissions WHERE id = ANY($1::uuid[])", [submissionIds]);
      }
      const completions = await client.query("SELECT id FROM title_completions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      const completionIds = completions.rows.map((row) => row.id);
      if (completionIds.length) {
        await client.query("DELETE FROM title_completion_corrections WHERE title_completion_id = ANY($1::uuid[])", [completionIds]);
        await client.query("DELETE FROM title_completions WHERE id = ANY($1::uuid[])", [completionIds]);
      }
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vehicleIds]);
    }
    if (paymentIds.length) {
      await client.query("DELETE FROM attachments WHERE entity_type = 'payment' AND entity_id = ANY($1::uuid[])", [paymentIds]);
      await client.query("DELETE FROM payment_audits WHERE payment_id = ANY($1::uuid[])", [paymentIds]);
      await client.query("DELETE FROM payment_allocations WHERE payment_id = ANY($1::uuid[])", [paymentIds]);
      await client.query("DELETE FROM employee_payments WHERE id = ANY($1::uuid[])", [paymentIds]);
    }
    if (seeded.userId) {
      await client.query("DELETE FROM weekly_report_review_flags WHERE user_id = $1", [seeded.userId]);
      await client.query("DELETE FROM weekly_earnings_snapshots WHERE user_id = $1", [seeded.userId]);
      await client.query("DELETE FROM weekly_report_revisions WHERE user_id = $1", [seeded.userId]);
      await client.query("DELETE FROM weekly_reports WHERE user_id = $1", [seeded.userId]);
    }
    if (entryIds.length) {
      await client.query("DELETE FROM time_entry_audits WHERE time_entry_id = ANY($1::uuid[])", [entryIds]);
      await client.query("DELETE FROM time_entries WHERE id = ANY($1::uuid[])", [entryIds]);
    }
    if (rateIds.length) {
      await client.query("DELETE FROM weekly_report_review_flags WHERE rate_id = ANY($1::uuid[])", [rateIds]);
      await client.query("UPDATE employee_compensation_rates SET correction_of_id = NULL, superseded_by_id = NULL WHERE id = ANY($1::uuid[])", [rateIds]);
      await client.query("DELETE FROM employee_compensation_rates WHERE id = ANY($1::uuid[])", [rateIds]);
    }
    if (seeded.userId) {
      await client.query("UPDATE users SET is_active = false WHERE id = $1", [seeded.userId]);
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
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const managerLogin = await login(MANAGER_EMAIL, MANAGER_PASSWORD);
  must("Admin and manager logins work", adminLogin.status === 200 && managerLogin.status === 200, `${adminLogin.status}/${managerLogin.status}`);
  const adminCookie = adminLogin.cookie;
  const managerCookie = managerLogin.cookie;
  const admin = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const manager = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [MANAGER_EMAIL]);
  const location = await one("SELECT id, name FROM locations WHERE is_dealership = true AND active = true ORDER BY name ASC LIMIT 1");
  const bmvOffice = await one("SELECT id FROM bmv_locations WHERE active = true ORDER BY name LIMIT 1");
  must("Dealership and BMV office exist", Boolean(location?.id && bmvOffice?.id));

  const suffix = Date.now().toString(36).toUpperCase();
  const today = businessToday();
  const currentWeek = mondayOf(today);
  const week2 = addDays(currentWeek, -7);
  const week1 = addDays(currentWeek, -14);
  const password = "QaEarn!23456";
  const hash = await bcrypt.hash(password, 12);
  const email = `earnings.qa.${suffix.toLowerCase()}@vipmotors.test`;
  const tempUser = await one(
    `INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations)
     VALUES ($1, 'Earnings', 'QA', $2, $3, 'title_processor', 'title_processor', true, false) RETURNING id, name`,
    [`Earnings QA ${suffix}`, email, hash],
  );
  seeded.userId = tempUser.id;
  await pool.query("INSERT INTO user_locations (user_id, location_id, assigned_by, assigned_by_name) VALUES ($1,$2,$3,$4)", [tempUser.id, location.id, admin.id, admin.name]);
  const staffLogin = await login(email, password);
  must("Temporary employee signs in", staffLogin.status === 200 && Boolean(staffLogin.cookie), `${staffLogin.status}`);
  const staffCookie = staffLogin.cookie;
  const staff = { id: tempUser.id, name: tempUser.name };

  async function seedVehicle(prefix) {
    const vin = `${prefix}${suffix}`.replace(/[IOQ]/g, "0").padEnd(17, "0").slice(0, 17);
    const vehicle = await one(
      `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, vehicle_location)
       VALUES ($1, 2022, 'EarningsQA', $2, 'in_inventory', $3, $4, $3) RETURNING id`,
      [vin, `QA ${prefix}`, location.name, location.id],
    );
    seeded.vehicleIds.push(vehicle.id);
    await pool.query("INSERT INTO title_records (vehicle_id, title_status, title_holder, title_location, title_location_id) VALUES ($1,'in_house','VIP Motors',$2,$3)", [vehicle.id, location.name, location.id]);
    return vehicle.id;
  }
  async function addApprovedEntry(clockIn, clockOut, notes) {
    const created = await post(adminCookie, "/api/timesheet", {
      user_id: staff.id,
      clock_in: clockIn,
      clock_out: clockOut,
      break_minutes: 0,
      notes,
      location_id: location.id,
    });
    must("Manual time entry saved", created.status === 201 && Boolean(created.data?.entry?.id), `${created.status} ${JSON.stringify(created.data)}`);
    seeded.entryIds.push(created.data.entry.id);
    const approved = await patch(adminCookie, `/api/timesheet/entries/${created.data.entry.id}`, { action: "approve", note: "Earnings QA approval" });
    must("Manual time entry approved", approved.status === 200, `${approved.status} ${JSON.stringify(approved.data)}`);
    return created.data.entry.id;
  }
  async function weekly(cookie, week) {
    const response = await get(cookie, `/api/weekly-summary?week=${week}&userId=${staff.id}`);
    must(`Weekly summary loads for ${week}`, response.status === 200 && Boolean(response.data?.report?.earnings), `${response.status} ${JSON.stringify(response.data).slice(0, 160)}`);
    return response.data.report.earnings;
  }
  async function submitVehicle(vehicleId, submissionDate, label) {
    const response = await post(staffCookie, `/api/vehicles/${vehicleId}/bmv-submission`, {
      transaction_date: submissionDate,
      submission_date: submissionDate,
      bmv_location_id: bmvOffice.id,
      title_transaction_type: "customer_title_transaction",
      notes: `Earnings QA ${label} ${suffix}`,
      submission_reference: `EARN-${label}-${suffix}`,
    });
    must(`BMV submission ${label} saved`, response.status === 201 && Boolean(response.data?.submission?.id), `${response.status} ${JSON.stringify(response.data).slice(0, 220)}`);
    return response.data.submission.id;
  }

  // ------------------------------------------------------------ rates
  const rate1Response = await post(adminCookie, "/api/earnings/rates", {
    userId: staff.id,
    hourly_wage: 15,
    pay_per_title: 10,
    effective_start_date: addDays(week1, -7),
    active: true,
    notes: "Earnings QA initial rate",
  });
  must("Admin creates initial hourly and per-title rate", rate1Response.status === 201 && Boolean(rate1Response.data?.rate?.id), `${rate1Response.status} ${JSON.stringify(rate1Response.data)}`);
  const rate1 = rate1Response.data.rate;
  seeded.rateIds.push(rate1.id);
  check("Rate stores amounts, effective date and creator", rate1.hourly_wage === 15 && rate1.pay_per_title === 10 && rate1.created_by_name === admin.name && rate1.active === true && rate1.effective_end_date === null, JSON.stringify(rate1));
  check("Managers cannot read rate administration", (await get(managerCookie, `/api/earnings/rates?userId=${staff.id}`)).status === 403);
  check("Title Processor can read their own compensation rate", (await get(staffCookie, `/api/earnings/rates?userId=${staff.id}`)).status === 200);
  check("Employees cannot create their own rates", (await post(staffCookie, "/api/earnings/rates", { userId: staff.id, hourly_wage: 99, pay_per_title: 99, effective_start_date: week1 })).status === 403);
  check("Managers cannot create rates", (await post(managerCookie, "/api/earnings/rates", { userId: staff.id, hourly_wage: 99, pay_per_title: 99, effective_start_date: week1 })).status === 403);

  const rate2Response = await post(adminCookie, "/api/earnings/rates", {
    userId: staff.id,
    hourly_wage: 18,
    pay_per_title: 12,
    effective_start_date: week2,
    active: true,
    notes: "Earnings QA increased rate",
  });
  must("Admin sets new rate effective week 2", rate2Response.status === 201 && Boolean(rate2Response.data?.rate?.id), `${rate2Response.status} ${JSON.stringify(rate2Response.data)}`);
  const rate2 = rate2Response.data.rate;
  seeded.rateIds.push(rate2.id);
  const rate1After = await one("SELECT * FROM employee_compensation_rates WHERE id = $1", [rate1.id]);
  check("Rate change closes previous effective period without overwriting amounts", Number(rate1After.hourly_wage) === 15 && Number(rate1After.pay_per_title) === 10 && new Date(rate1After.effective_end_date).toISOString().slice(0, 10) === addDays(week2, -1) && rate1After.active === false, JSON.stringify(rate1After));
  const overlapAttempt = await post(adminCookie, "/api/earnings/rates", { userId: staff.id, hourly_wage: 20, pay_per_title: 14, effective_start_date: week2, active: true, notes: "Earnings QA overlapping rate" });
  check("Overlapping effective rate is rejected (409)", overlapAttempt.status === 409, `${overlapAttempt.status} ${JSON.stringify(overlapAttempt.data)}`);

  // ------------------------------------------------------------ week 1 time + BMV earnings
  const w1Tue = addDays(week1, 1);
  const w1Wed = addDays(week1, 2);
  const w1Thu = addDays(week1, 3);
  await addApprovedEntry(timestamp(w1Tue, 14), timestamp(w1Tue, 22), "Earnings QA week 1 shift 1");
  await addApprovedEntry(timestamp(w1Wed, 14), timestamp(w1Wed, 22), "Earnings QA week 1 shift 2");
  const v1 = await seedVehicle("EQ1");
  const v2 = await seedVehicle("EQ2");
  const sub1 = await submitVehicle(v1, w1Tue, "W1A");
  const duplicateAttempt = await post(staffCookie, `/api/vehicles/${v1}/bmv-submission`, {
    transaction_date: w1Tue,
    submission_date: w1Tue,
    bmv_location_id: bmvOffice.id,
    title_transaction_type: "customer_title_transaction",
    notes: "Earnings QA duplicate submission attempt",
    submission_reference: `EARN-DUP-${suffix}`,
  });
  check("Duplicate BMV submission for the same vehicle is rejected without creating a duplicate earning", duplicateAttempt.status === 409 && (await one("SELECT COUNT(*)::int AS count FROM employee_title_earnings WHERE submission_id = $1", [sub1])).count === 1 && (await one("SELECT COUNT(*)::int AS count FROM title_bmv_submissions WHERE vehicle_id = $1", [v1])).count === 1, `status=${duplicateAttempt.status} ${JSON.stringify(duplicateAttempt.data)}`);
  await submitVehicle(v2, w1Wed, "W1B");

  const w1 = await weekly(staffCookie, week1);
  check("Week 1 hourly earnings = approved hours × rate ($240)", w1.total_hours === 16 && w1.hourly_wage === 15 && w1.hourly_earnings === 240, JSON.stringify(w1));
  check("Week 1 per-title earnings = qualifying BMV submissions × rate ($20)", w1.completed_titles === 2 && w1.pay_per_title === 10 && w1.title_earnings === 20, JSON.stringify(w1));
  check("Week 1 total expected $260, unpaid", w1.total_expected === 260 && w1.payments_received === 0 && w1.remaining_unpaid === 260 && w1.payment_status === "unpaid", JSON.stringify(w1));
  check("Week 1 uses rate 1 only", w1.rates_used.length === 1 && w1.rates_used[0].rate_id === rate1.id, JSON.stringify(w1.rates_used));

  // ------------------------------------------------------------ payments + reconciliation
  const p1Response = await post(adminCookie, "/api/earnings/payments", {
    userId: staff.id,
    amount: 100,
    date_received: w1Thu,
    payment_method: "check",
    week_start: week1,
    reference_number: `CHK-${suffix}-1`,
    notes: "Earnings QA partial payment",
  });
  must("Admin records partial payment", p1Response.status === 201 && Boolean(p1Response.data?.payment?.id), `${p1Response.status} ${JSON.stringify(p1Response.data)}`);
  const p1 = p1Response.data.payment;
  seeded.paymentIds.push(p1.id);
  check("Payment stores amount, date, method, week, reference and recorder", p1.amount === 100 && p1.date_received === w1Thu && p1.payment_method === "check" && p1.week_start === week1 && p1.week_end === addDays(week1, 6) && p1.reference_number === `CHK-${suffix}-1` && p1.recorded_by_name === admin.name, JSON.stringify(p1));
  check("Payment has exactly one allocation row", (await one("SELECT COUNT(*)::int AS count FROM payment_allocations WHERE payment_id = $1", [p1.id])).count === 1);
  let paymentDeleteBlocked = false;
  try {
    await pool.query("DELETE FROM employee_payments WHERE id = $1", [p1.id]);
  } catch (error) {
    paymentDeleteBlocked = error.code === "23514" || /permanent/i.test(error.message);
  }
  let auditUpdateBlocked = false;
  try {
    await pool.query("UPDATE payment_audits SET reason = 'tampered' WHERE payment_id = $1", [p1.id]);
  } catch (error) {
    auditUpdateBlocked = error.code === "23514" || /append-only/i.test(error.message);
  }
  check("Database blocks payment hard deletion and audit tampering", paymentDeleteBlocked && auditUpdateBlocked);
  let duplicateAllocationBlocked = false;
  try {
    await pool.query(
      `INSERT INTO payment_allocations (payment_id, user_id, week_start, week_end, amount)
       SELECT payment_id, user_id, week_start, week_end, amount FROM payment_allocations WHERE payment_id = $1`,
      [p1.id],
    );
  } catch (error) {
    duplicateAllocationBlocked = error.code === "23505" || error.code === "23514";
  }
  check("Database blocks duplicate payment allocation", duplicateAllocationBlocked);

  const w1Partial = await weekly(staffCookie, week1);
  check("Partial payment shows Partially Paid, $100 received, $160 remaining", w1Partial.payments_received === 100 && w1Partial.remaining_unpaid === 160 && w1Partial.payment_status === "partially_paid", JSON.stringify(w1Partial));
  check("Employee cannot record payments", (await post(staffCookie, "/api/earnings/payments", { userId: staff.id, amount: 1, date_received: w1Thu, payment_method: "cash", week_start: week1 })).status === 403);
  check("Employee cannot read another employee's payments", (await get(staffCookie, `/api/earnings/payments?userId=${manager.id}`)).status === 403);
  const p2Response = await post(adminCookie, "/api/earnings/payments", {
    userId: staff.id,
    amount: 160,
    date_received: addDays(week1, 4),
    payment_method: "direct_deposit",
    week_start: week1,
    reference_number: `DD-${suffix}-2`,
  });
  must("Admin records balance payment", p2Response.status === 201 && Boolean(p2Response.data?.payment?.id), `${p2Response.status} ${JSON.stringify(p2Response.data)}`);
  const p2 = p2Response.data.payment;
  seeded.paymentIds.push(p2.id);
  const w1Paid = await weekly(staffCookie, week1);
  check("Full week 1 payment shows Paid with $0 remaining", w1Paid.payments_received === 260 && w1Paid.remaining_unpaid === 0 && w1Paid.payment_status === "paid", JSON.stringify(w1Paid));

  const submit1 = await post(staffCookie, "/api/weekly-summary/submit", { weekStart: week1 });
  must("Employee submits week 1 weekly report", submit1.status === 201 && Boolean(submit1.data?.revision?.snapshot?.data?.earnings), `${submit1.status} ${JSON.stringify(submit1.data).slice(0, 220)}`);
  const rev1 = submit1.data.revision;
  check("Week 1 snapshot records $260 expected and $260 received", rev1.snapshot.data.earnings.total_expected === 260 && rev1.snapshot.data.earnings.payments_received === 260 && rev1.snapshot.data.earnings.payment_status === "paid", JSON.stringify(rev1.snapshot.data.earnings));
  check("No review flag is raised for week 1 on normal submission", (await pool.query("SELECT 1 FROM weekly_report_review_flags WHERE user_id = $1 AND week_start = $2 AND resolved_at IS NULL", [staff.id, week1])).rows.length === 0);

  const correctDown = await patch(adminCookie, `/api/earnings/payments/${p2.id}`, { action: "correct", amount: 150, reason: "Earnings QA corrected payment amount" });
  must("Admin corrects recorded payment with reason", correctDown.status === 200 && correctDown.data?.payment?.amount === 150, `${correctDown.status} ${JSON.stringify(correctDown.data).slice(0, 220)}`);
  check("Payment correction keeps audit trail with previous amount", correctDown.data.payment.audits.length === 2 && correctDown.data.payment.audits.some((audit) => audit.action === "corrected" && audit.previous_values?.amount === 160 && audit.reason.includes("Earnings QA corrected")), JSON.stringify(correctDown.data.payment.audits));
  const w1AfterCorrection = await weekly(staffCookie, week1);
  check("Payment correction updates live balance to $10 remaining", w1AfterCorrection.payments_received === 250 && w1AfterCorrection.remaining_unpaid === 10 && w1AfterCorrection.payment_status === "partially_paid", JSON.stringify(w1AfterCorrection));
  const rev1After = await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev1.id]);
  check("Submitted week 1 snapshot is not silently rewritten by payment correction", rev1After.snapshot.data.earnings.payments_received === 260 && rev1After.snapshot.data.earnings.remaining_unpaid === 0 && rev1After.snapshot.data.earnings.payment_status === "paid");
  const correctBack = await patch(adminCookie, `/api/earnings/payments/${p2.id}`, { action: "correct", amount: 160, reason: "Earnings QA restore payment amount" });
  check("Payment correction back restores Paid status with audit trail", correctBack.status === 200 && correctBack.data.payment.audits.length === 3 && (await weekly(staffCookie, week1)).payment_status === "paid", JSON.stringify(correctBack.data.payment.audits));

  // ------------------------------------------------------------ BMV submission reverse / restore
  const submissionRow = await one("SELECT id FROM title_bmv_submissions WHERE vehicle_id = $1", [v1]);
  const earningRow = await one("SELECT id, amount, status FROM employee_title_earnings WHERE submission_id = $1", [submissionRow.id]);
  const unapprovedReverse = await post(adminCookie, "/api/earnings/submissions", { action: "reverse", submissionId: submissionRow.id, reason: "" });
  check("Reversal requires a reason", unapprovedReverse.status === 400 && Boolean(unapprovedReverse.data?.fields?.reason), `${unapprovedReverse.status}`);
  check("Manager cannot reverse per-title earnings", [403, 404, 405].includes((await post(managerCookie, "/api/earnings/submissions", { action: "reverse", submissionId: submissionRow.id, reason: "no" })).status));
  const reverse = await post(adminCookie, "/api/earnings/submissions", { action: "reverse", submissionId: submissionRow.id, reason: "Earnings QA reversal review" });
  check("Admin reverses per-title earnings with audit", reverse.status === 200 && (await one("SELECT status FROM employee_title_earnings WHERE id = $1", [earningRow.id])).status === "reversed" && Boolean((await one("SELECT id FROM title_earnings_audits WHERE submission_id = $1 AND action = 'reversed'", [submissionRow.id]))?.id));
  const w1Reversed = await weekly(staffCookie, week1);
  check("Reversed submission removes title from live earnings", w1Reversed.completed_titles === 1 && w1Reversed.title_earnings === 10 && w1Reversed.total_expected === 250, JSON.stringify(w1Reversed));
  check("Submitted week 1 snapshot stays unchanged after reversal", (await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev1.id])).snapshot.data.earnings.total_expected === 260);
  check("Duplicate reversal is rejected (409)", (await post(adminCookie, "/api/earnings/submissions", { action: "reverse", submissionId: submissionRow.id, reason: "duplicate" })).status === 409);
  const restoreUnapproved = await post(adminCookie, "/api/earnings/submissions", { action: "restore", submissionId: submissionRow.id, reason: "" });
  check("Restore requires a reason", restoreUnapproved.status === 400 && Boolean(restoreUnapproved.data?.fields?.reason));
  const restore = await post(adminCookie, "/api/earnings/submissions", { action: "restore", submissionId: submissionRow.id, reason: "Earnings QA restore review" });
  const restoredEarning = await one("SELECT status, reversed_at, reversal_reason FROM employee_title_earnings WHERE id = $1", [earningRow.id]);
  check("Admin restore activates earnings, clears reversal fields and audits it", restore.status === 200 && restoredEarning.status === "active" && restoredEarning.reversed_at === null && restoredEarning.reversal_reason === null && Boolean((await one("SELECT id FROM title_earnings_audits WHERE submission_id = $1 AND action = 'restored'", [submissionRow.id]))?.id));
  check("Restore never duplicates the earnings record", (await one("SELECT COUNT(*)::int AS count FROM employee_title_earnings WHERE submission_id = $1", [submissionRow.id])).count === 1);
  check("Live week 1 returns to 2 titles / $260 after restore", (await weekly(staffCookie, week1)).total_expected === 260);

  // ------------------------------------------------------------ week 2 + rate correction
  const w2Tue = addDays(week2, 1);
  const w2Thu = addDays(week2, 3);
  await addApprovedEntry(timestamp(w2Tue, 14), timestamp(w2Tue, 22), "Earnings QA week 2 shift 1");
  await addApprovedEntry(timestamp(w2Thu, 15), timestamp(w2Thu, 19), "Earnings QA week 2 shift 2");
  const v3 = await seedVehicle("EQ3");
  const v4 = await seedVehicle("EQ4");
  const v5 = await seedVehicle("EQ5");
  await submitVehicle(v3, w2Tue, "W2A");
  await submitVehicle(v4, w2Tue, "W2B");
  await submitVehicle(v5, w2Thu, "W2C");
  const w2Before = await weekly(staffCookie, week2);
  check("Week 2 uses new rates ($18/hr, $12/title): 12h = $216 + 3 titles = $36 = $252", w2Before.total_hours === 12 && w2Before.hourly_wage === 18 && w2Before.hourly_earnings === 216 && w2Before.completed_titles === 3 && w2Before.pay_per_title === 12 && w2Before.title_earnings === 36 && w2Before.total_expected === 252, JSON.stringify(w2Before));
  const w1Still = await weekly(staffCookie, week1);
  check("Week 1 live earnings remain based on the original rate", w1Still.total_expected === 260 && w1Still.hourly_wage === 15 && w1Still.pay_per_title === 10, JSON.stringify(w1Still));

  const p3Response = await post(adminCookie, "/api/earnings/payments", {
    userId: staff.id,
    amount: 200,
    date_received: addDays(week2, 4),
    payment_method: "direct_deposit",
    week_start: week2,
    reference_number: `DD-${suffix}-3`,
    notes: "Earnings QA week 2 partial payment",
  });
  must("Admin records week 2 partial payment", p3Response.status === 201 && Boolean(p3Response.data?.payment?.id), `${p3Response.status} ${JSON.stringify(p3Response.data)}`);
  seeded.paymentIds.push(p3Response.data.payment.id);
  const submit2 = await post(staffCookie, "/api/weekly-summary/submit", { weekStart: week2 });
  must("Employee submits week 2 weekly report", submit2.status === 201 && Boolean(submit2.data?.revision?.snapshot?.data?.earnings), `${submit2.status} ${JSON.stringify(submit2.data).slice(0, 220)}`);
  const rev2 = submit2.data.revision;
  check("Week 2 snapshot stores $252 expected, $200 received, $52 remaining", rev2.snapshot.data.earnings.total_expected === 252 && rev2.snapshot.data.earnings.payments_received === 200 && rev2.snapshot.data.earnings.remaining_unpaid === 52 && rev2.snapshot.data.earnings.payment_status === "partially_paid", JSON.stringify(rev2.snapshot.data.earnings));

  const correctionResponse = await patch(adminCookie, `/api/earnings/rates/${rate2.id}/correct`, {
    hourly_wage: 20,
    pay_per_title: 15,
    effective_start_date: week2,
    notes: "Earnings QA corrected rate",
    reason: "Earnings QA rate entered incorrectly",
  });
  must("Admin corrects rate preserving original rate", correctionResponse.status === 200 && Boolean(correctionResponse.data?.rate?.id), `${correctionResponse.status} ${JSON.stringify(correctionResponse.data)}`);
  const correctedRate = correctionResponse.data.rate;
  seeded.rateIds.push(correctedRate.id);
  check("Rate correction flags submitted reports for review", correctionResponse.data.flaggedReports >= 1, JSON.stringify(correctionResponse.data));
  const originalRate2 = await one("SELECT * FROM employee_compensation_rates WHERE id = $1", [rate2.id]);
  check("Original rate is preserved and marked replaced", Number(originalRate2.hourly_wage) === 18 && Number(originalRate2.pay_per_title) === 12 && originalRate2.superseded_by_id === correctedRate.id);
  check("Corrected rate stores new amounts, admin, reason and time", correctedRate.hourly_wage === 20 && correctedRate.pay_per_title === 15 && correctedRate.correction_of_id === rate2.id && correctedRate.corrected_by_name === admin.name && correctedRate.correction_reason === "Earnings QA rate entered incorrectly" && Boolean(correctedRate.corrected_at), JSON.stringify(correctedRate));
  const w2After = await weekly(staffCookie, week2);
  check("Unsubmitted/live week 2 hourly earnings recalculate to $240; saved per-title earnings remain fixed ($36) = $276", w2After.hourly_wage === 20 && w2After.hourly_earnings === 240 && w2After.title_earnings === 36 && w2After.total_expected === 276 && w2After.remaining_unpaid === 76, JSON.stringify({ hourly: w2After.hourly_wage, hourlyEarnings: w2After.hourly_earnings, titles: w2After.title_earnings, total: w2After.total_expected, remaining: w2After.remaining_unpaid, warnings: w2After.warnings }));
  const rev2After = await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev2.id]);
  check("Submitted week 2 snapshot is not silently rewritten by rate correction", rev2After.snapshot.data.earnings.total_expected === 252 && rev2After.snapshot.data.earnings.hourly_wage === 18 && rev2After.snapshot.data.earnings.pay_per_title === 12 && rev2After.snapshot.data.earnings.remaining_unpaid === 52);
  const openFlags = await pool.query("SELECT reason, flagged_by_name FROM weekly_report_review_flags WHERE user_id = $1 AND week_start = $2 AND resolved_at IS NULL", [staff.id, week2]);
  check("Submitted week 2 report carries review flag with reason and flagger", openFlags.rows.some((flag) => String(flag.reason).includes("Earnings QA rate entered incorrectly") && flag.flagged_by_name === admin.name), JSON.stringify(openFlags.rows));
  check("Week 1 live and submitted snapshot stay unchanged after week 2 rate correction", (await weekly(staffCookie, week1)).total_expected === 260 && (await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev1.id])).snapshot.data.earnings.total_expected === 260);
  check("Reversal/restore of a submitted week raises a review flag without changing its snapshot", (await pool.query("SELECT 1 FROM weekly_report_review_flags WHERE user_id = $1 AND week_start = $2 AND resolved_at IS NULL", [staff.id, week1])).rows.length >= 1 && (await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [rev1.id])).snapshot.data.earnings.total_expected === 260);

  // ------------------------------------------------------------ dashboard + privacy + UI
  const dashboard = await get(adminCookie, `/api/earnings?userId=${staff.id}`);
  must("Admin loads employee earnings dashboard", dashboard.status === 200 && Boolean(dashboard.data?.cards), `${dashboard.status}`);
  const cards = dashboard.data.cards;
  check("Dashboard cards show current week $0, outstanding $76 for week 2", cards.currentWeekExpected === 0 && cards.currentOutstandingBalance === 76, JSON.stringify(cards));
  const foreignEarnings = await get(staffCookie, `/api/earnings?userId=${admin.id}`);
  check("Employee cannot view another employee's earnings", foreignEarnings.status === 403, `${foreignEarnings.status}`);
  const managerHistory = await get(managerCookie, "/earnings/history");
  check("Manager cannot open Compensation History admin screen", managerHistory.status !== 200, `${managerHistory.status}`);
  const managerSettings = await get(managerCookie, "/earnings/settings");
  check("Manager cannot open Pay Rate Settings admin screen", managerSettings.status !== 200, `${managerSettings.status}`);
  const staffPage = await get(staffCookie, "/earnings");
  check("Employee earnings page hides payment recording and employee filter", staffPage.status === 200 && !String(staffPage.data).includes("+ Record Payment Received") && !String(staffPage.data).includes('id="dashboard-employee"'), `${staffPage.status}`);
  const history = await get(adminCookie, `/earnings/history?userId=${staff.id}`);
  const historyHtml = String(history.data ?? "").replace(/<!-- -->/g, "");
  check("Compensation History shows rate periods and correction details", history.status === 200 && historyHtml.includes("$15.00/hr") && historyHtml.includes("$18.00/hr") && historyHtml.includes("$20.00/hr") && historyHtml.includes("Replaced by correction") && historyHtml.includes("Earnings QA rate entered incorrectly"), `${history.status}`);
  const xlsx = await fetch(`${BASE_URL}/api/earnings/export?format=xlsx&from=${week1}&to=${addDays(week1, 6)}&userId=${staff.id}`, { headers: { Cookie: adminCookie }, cache: "no-store" });
  const pdf = await fetch(`${BASE_URL}/api/earnings/export?format=pdf&from=${week1}&to=${addDays(week1, 6)}&userId=${staff.id}`, { headers: { Cookie: adminCookie }, cache: "no-store" });
  const pdfBuffer = Buffer.from(await pdf.arrayBuffer());
  check("Admin earnings Excel and PDF exports succeed", xlsx.status === 200 && (xlsx.headers.get("content-type") ?? "").includes("spreadsheetml") && pdf.status === 200 && pdfBuffer.subarray(0, 5).toString() === "%PDF-", `${xlsx.status}/${pdf.status}`);

  console.log(`\n${results.filter((result) => result.pass).length}/${results.length} checks passed.`);
  const failures = results.filter((result) => !result.pass);
  if (failures.length > 0) {
    console.error("Failures:", failures.map((failure) => `${failure.name}: ${failure.detail}`).join("\n"));
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error("QA run failed:", error);
  process.exitCode = 1;
} finally {
  await cleanup();
}
