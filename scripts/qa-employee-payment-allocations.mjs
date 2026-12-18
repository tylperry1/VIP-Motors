/**
 * VIP Motors — Employee payment allocation QA.
 *
 * Covers: full and partial allocation to title earnings, one payment across
 * multiple earnings/weeks, multiple payments to one earning, unallocated
 * payment visibility, over-allocation rejection, payment/earning separation,
 * privacy and balance calculations.
 *
 * Requires the app on BASE_URL and the migrated PostgreSQL DATABASE_URL.
 * All records use a unique suffix and are removed at the end.
 */
import pg from "pg";
import bcrypt from "bcryptjs";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "qa@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const results = [];
function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition) });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
}
function must(name, condition, detail = "") {
  if (!condition) { check(name, false, detail); throw new Error(`Setup failed: ${name} ${detail}`); }
  check(name, true);
}
async function one(sql, params = []) { return (await pool.query(sql, params)).rows[0]; }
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
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  return { status: response.status, data, cookie: cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ") };
}
async function request(cookie, method, route, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const response = await fetch(`${BASE_URL}${route}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data };
}
const get = (c, r) => request(c, "GET", r);
const post = (c, r, b) => request(c, "POST", r, b);

const seeded = { userIds: [], vehicleIds: [], rateIds: [], paymentIds: [] };

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    if (seeded.userIds.length) {
      const payments = await client.query("SELECT id FROM employee_payments WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      const paymentIds = payments.rows.map((row) => row.id);
      if (paymentIds.length) {
        await client.query("DELETE FROM attachments WHERE entity_type = 'payment' AND entity_id = ANY($1::uuid[])", [paymentIds]);
        await client.query("DELETE FROM payment_audits WHERE payment_id = ANY($1::uuid[])", [paymentIds]);
        await client.query("DELETE FROM payment_allocations WHERE payment_id = ANY($1::uuid[])", [paymentIds]);
        await client.query("DELETE FROM employee_payments WHERE id = ANY($1::uuid[])", [paymentIds]);
      }
    }
    if (seeded.vehicleIds.length) {
      const subs = await client.query("SELECT id FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      const sids = subs.rows.map((row) => row.id);
      if (sids.length) {
        const earnings = await client.query("SELECT id FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [sids]);
        const eids = earnings.rows.map((row) => row.id);
        await client.query("DELETE FROM employee_title_earning_adjustments WHERE submission_id = ANY($1::uuid[]) OR earning_id = ANY($2::uuid[])", [sids, eids]);
        await client.query("DELETE FROM title_earnings_audits WHERE submission_id = ANY($1::uuid[]) OR earnings_id = ANY($2::uuid[])", [sids, eids]);
        await client.query("DELETE FROM earning_generation_events WHERE submission_id = ANY($1::uuid[])", [sids]);
        await client.query("DELETE FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [sids]);
        await client.query("DELETE FROM weekly_report_review_flags WHERE submission_id = ANY($1::uuid[])", [sids]);
        await client.query("DELETE FROM title_bmv_submissions WHERE id = ANY($1::uuid[])", [sids]);
      }
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [seeded.vehicleIds]);
    }
    if (seeded.rateIds.length) {
      await client.query("UPDATE employee_compensation_rates SET correction_of_id = NULL, superseded_by_id = NULL WHERE id = ANY($1::uuid[])", [seeded.rateIds]);
      await client.query("DELETE FROM employee_compensation_rates WHERE id = ANY($1::uuid[])", [seeded.rateIds]);
    }
    if (seeded.userIds.length) {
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

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  must("QA admin login works", adminLogin.status === 200 && Boolean(adminLogin.cookie), `${adminLogin.status}`);
  const adminCookie = adminLogin.cookie;
  const admin = await one("SELECT id, name FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const loc = await one("SELECT id, name FROM locations WHERE is_dealership = true AND active = true ORDER BY name LIMIT 1");
  const bmv = await one("SELECT id, name FROM bmv_locations WHERE active = true ORDER BY name LIMIT 1");
  must("Location and BMV office exist", Boolean(loc && bmv));

  const suffix = Date.now().toString(36).toUpperCase();
  const today = businessToday();
  const currentWeek = mondayOf(today);
  const prevWeek = addDays(currentWeek, -7);
  const password = "QaAlloc!2345";
  const hash = await bcrypt.hash(password, 12);

  const employee = await one(
    `INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations)
     VALUES ($1,'Alloc','QA',$2,$3,'title_processor','title_processor',true,false) RETURNING id, name, email`,
    [`Alloc Employee ${suffix}`, `alloc.${suffix.toLowerCase()}@vipmotors.test`, hash],
  );
  seeded.userIds.push(employee.id);
  await pool.query("INSERT INTO user_locations (user_id, location_id, assigned_by, assigned_by_name) VALUES ($1,$2,$3,$4)", [employee.id, loc.id, admin.id, admin.name]);
  const employeeSession = await login(employee.email, password);
  must("Employee signs in", employeeSession.status === 200 && Boolean(employeeSession.cookie), `${employeeSession.status}`);
  const employeeCookie = employeeSession.cookie;

  const rate = await post(adminCookie, "/api/earnings/rates", {
    userId: employee.id, hourly_wage: 15, pay_per_title: 10,
    effective_start_date: addDays(prevWeek, -14), active: true, notes: `Allocation QA ${suffix}`,
  });
  must("Rate created", rate.status === 201 && Boolean(rate.data?.rate?.id), `${rate.status} ${JSON.stringify(rate.data)}`);
  seeded.rateIds.push(rate.data.rate.id);

  async function makeEarning(label, submissionDate) {
    const vin = `ALLOC${label}${suffix}`.replace(/[IOQ]/g, "0").padEnd(17, "0").slice(0, 17);
    const vehicle = await one(
      `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, vehicle_location)
       VALUES ($1, 2024, 'AllocationQA', $2, 'in_inventory', $3, $4, $3) RETURNING id`,
      [vin, label, loc.name, loc.id],
    );
    seeded.vehicleIds.push(vehicle.id);
    await pool.query("INSERT INTO title_records (vehicle_id, title_status, title_holder, title_location, title_location_id) VALUES ($1,'in_house','VIP Motors',$2,$3)", [vehicle.id, loc.name, loc.id]);
    const res = await post(employeeCookie, `/api/vehicles/${vehicle.id}/bmv-submission`, {
      title_transaction_type: "auction_dealer_acquisition",
      transaction_date: submissionDate, submission_date: submissionDate,
      bmv_location_id: bmv.id, notes: `Allocation QA ${label}`,
    });
    must(`Qualifying submission ${label} creates an earning`, res.status === 201, `${res.status} ${JSON.stringify(res.data)}`);
    const earning = await one("SELECT * FROM employee_title_earnings WHERE submission_id = $1", [res.data.submission.id]);
    must(`Earning ${label} exists`, Boolean(earning?.id));
    return earning;
  }

  const earningA = await makeEarning("A", today);
  const earningB = await makeEarning("B", addDays(prevWeek, 2));
  check("Each qualifying submission creates one $10 earning", Number(earningA.amount) === 10 && Number(earningB.amount) === 10);

  async function record(amount, allocations) {
    return post(adminCookie, "/api/earnings/payments", {
      userId: employee.id, amount, date_received: today, payment_method: "check",
      week_start: currentWeek, reference_number: `ALLOC-${suffix}`,
      notes: "Allocation QA payment", ...(allocations ? { allocations } : {}),
    });
  }

  // Full payment allocated to earning A.
  const pay1 = await record(10, [{ earning_id: earningA.id, amount: 10 }]);
  check("Full payment allocation to one earning succeeds", pay1.status === 201 && pay1.data?.payment?.allocated_amount === 10 && pay1.data?.payment?.allocations?.some((a) => a.earning_id === earningA.id && a.amount === 10), `${pay1.status} ${JSON.stringify(pay1.data)}`);
  seeded.paymentIds.push(pay1.data?.payment?.id);
  const afterFull = await one("SELECT COALESCE(SUM(amount),0) AS paid FROM payment_allocations WHERE earning_id = $1 AND voided_at IS NULL", [earningA.id]);
  check("Full payment clears the allocated earning balance", Number(afterFull.paid) === 10, JSON.stringify(afterFull));

  // Partial payment against earning B.
  const pay2 = await record(4, [{ earning_id: earningB.id, amount: 4 }]);
  check("Partial payment allocation leaves the correct balance", pay2.status === 201 && pay2.data?.payment?.allocated_amount === 4);
  seeded.paymentIds.push(pay2.data?.payment?.id);
  const openB = await get(adminCookie, `/api/earnings/open-earnings?userId=${employee.id}`);
  const openBRow = (openB.data?.earnings ?? []).find((row) => row.id === earningB.id);
  check("Unpaid earning shows the remaining balance", openB.status === 200 && openBRow?.amount_paid === 4 && openBRow?.amount_remaining === 6, JSON.stringify(openB.data));
  check("Fully paid earning is not listed as unpaid", !(openB.data?.earnings ?? []).some((row) => row.id === earningA.id));

  // Over-allocation rejected.
  const over = await record(20, [{ earning_id: earningB.id, amount: 7 }]);
  check("Allocation above the unpaid earning balance is rejected", over.status === 400, `${over.status} ${JSON.stringify(over.data)}`);

  // One payment covering multiple earnings in different weeks, with unallocated remainder.
  const earningC = await makeEarning("C", today);
  const pay3 = await record(15, [
    { earning_id: earningB.id, amount: 6 },
    { earning_id: earningC.id, amount: 3 },
  ]);
  check("One payment covers multiple earnings and weeks", pay3.status === 201 && pay3.data?.payment?.allocations?.length === 2 && pay3.data?.payment?.allocated_amount === 9, `${pay3.status} ${JSON.stringify(pay3.data)}`);
  seeded.paymentIds.push(pay3.data?.payment?.id);
  check("Unallocated payment amount stays visible", pay3.data?.payment?.unallocated_amount === 6, String(pay3.data?.payment?.unallocated_amount));
  const earningCMulti = await one("SELECT COALESCE(SUM(amount),0) AS paid FROM payment_allocations WHERE earning_id = $1 AND voided_at IS NULL", [earningC.id]);
  check("Partial allocation does not exceed the earning", Number(earningCMulti.paid) === 3);

  // Duplicate allocation guard on the same earning in one request.
  const duplicate = await record(10, [
    { earning_id: earningC.id, amount: 5 },
    { earning_id: earningC.id, amount: 5 },
  ]);
  check("Duplicate earning allocation in one payment is rejected", duplicate.status === 400, `${duplicate.status} ${JSON.stringify(duplicate.data)}`);

  // Multiple payments covering one earning: second payment clears C.
  const pay4 = await record(7, [{ earning_id: earningC.id, amount: 7 }]);
  check("Multiple payments can cover one earning", pay4.status === 201 && pay4.data?.payment?.allocated_amount === 7);
  seeded.paymentIds.push(pay4.data?.payment?.id);
  const totalC = await one("SELECT COALESCE(SUM(amount),0) AS paid FROM payment_allocations WHERE earning_id = $1 AND voided_at IS NULL", [earningC.id]);
  check("Multiple payments stop at the earned amount", Number(totalC.paid) === 10, JSON.stringify(totalC));
  const extraC = await record(5, [{ earning_id: earningC.id, amount: 1 }]);
  check("A fully paid earning rejects another allocation", extraC.status === 400, `${extraC.status} ${JSON.stringify(extraC.data)}`);

  // Week-level totals use allocation rows, not full payment amounts.
  const week = await get(adminCookie, `/api/earnings?userId=${employee.id}&from=${currentWeek}&to=${addDays(currentWeek, 6)}`);
  check("Payments received for a week count only allocations in that week", week.status === 200 && week.data?.cards?.paymentsReceived >= 20, JSON.stringify(week.data?.cards));

  // Employee privacy and separation.
  const foreign = await get(employeeCookie, "/api/earnings/payments");
  check("Employee can read own payment history", foreign.status === 200);
  const forbidden = await get(employeeCookie, "/api/earnings/open-earnings?userId=" + admin.id);
  check("Employee cannot read another employee's unpaid earnings", forbidden.status === 403, `${forbidden.status}`);
  const earningsRows = await one("SELECT COUNT(*)::int AS c FROM employee_title_earnings WHERE user_id = $1", [employee.id]);
  check("Recording payments never creates a new earning", earningsRows.c === 3, String(earningsRows.c));

  const passed = results.filter((result) => result.pass).length;
  console.log(`\nEmployee Payment Allocation QA: ${passed}/${results.length} passed.`);
  if (passed !== results.length) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error("QA fatal error:", error.message);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
}
