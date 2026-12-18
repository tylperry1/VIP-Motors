/**
 * VIP Motors — Unified Title Compensation System QA.
 *
 * Covers customer, auction/dealer, dealer-to-dealer, duplicate and other title
 * submissions; duplicate prevention; BMV status handling; attribution; rates;
 * weekly payroll; privacy and location scope; adjustments and audit; outbox
 * failure recovery; reconciliation; and dashboard filters.
 *
 * Requires the app on BASE_URL and the migrated PostgreSQL DATABASE_URL.
 * Requires QA admin/manager fixtures (same defaults as the other QA suites).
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
async function rows(sql, params = []) {
  return (await pool.query(sql, params)).rows;
}
function addDays(dateIso, days) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function mondayOf(dateIso) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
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
  const cookie = cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  return { status: response.status, data, cookie };
}
async function request(cookie, method, route, body, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE_URL}${route}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, data, headers: response.headers };
}
const get = (cookie, route) => request(cookie, "GET", route);
const post = (cookie, route, body, headers) => request(cookie, "POST", route, body, headers);
const patch = (cookie, route, body) => request(cookie, "PATCH", route, body);

const seeded = {
  userIds: [],
  vehicleIds: [],
  rateIds: [],
  paymentIds: [],
};

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const vehicleIds = seeded.vehicleIds;
    if (vehicleIds.length) {
      const submissions = await client.query("SELECT id FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      const submissionIds = submissions.rows.map((row) => row.id);
      if (submissionIds.length) {
        const earnings = await client.query("SELECT id FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [submissionIds]);
        const earningIds = earnings.rows.map((row) => row.id);
        await client.query("DELETE FROM employee_title_earning_adjustments WHERE submission_id = ANY($1::uuid[]) OR earning_id = ANY($2::uuid[])", [submissionIds, earningIds]);
        await client.query("DELETE FROM title_earnings_audits WHERE submission_id = ANY($1::uuid[]) OR earnings_id = ANY($2::uuid[])", [submissionIds, earningIds]);
        await client.query("DELETE FROM earning_generation_events WHERE submission_id = ANY($1::uuid[])", [submissionIds]);
        await client.query("DELETE FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [submissionIds]);
        await client.query("DELETE FROM weekly_report_review_flags WHERE submission_id = ANY($1::uuid[])", [submissionIds]);
        await client.query("DELETE FROM title_bmv_submissions WHERE id = ANY($1::uuid[])", [submissionIds]);
      }
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vehicleIds]);
    }
    if (seeded.userIds.length) {
      for (const userId of seeded.userIds) {
        const payments = await client.query("SELECT id FROM employee_payments WHERE user_id = $1", [userId]);
        const paymentIds = payments.rows.map((row) => row.id);
        if (paymentIds.length) {
          await client.query("DELETE FROM attachments WHERE entity_type = 'payment' AND entity_id = ANY($1::uuid[])", [paymentIds]);
          await client.query("DELETE FROM payment_audits WHERE payment_id = ANY($1::uuid[])", [paymentIds]);
          await client.query("DELETE FROM payment_allocations WHERE payment_id = ANY($1::uuid[])", [paymentIds]);
          await client.query("DELETE FROM employee_payments WHERE id = ANY($1::uuid[])", [paymentIds]);
        }
        const revisions = await client.query("SELECT id FROM weekly_report_revisions WHERE user_id = $1", [userId]);
        const revisionIds = revisions.rows.map((row) => row.id);
        if (revisionIds.length) {
          await client.query("DELETE FROM weekly_earnings_snapshots WHERE revision_id = ANY($1::uuid[])", [revisionIds]);
          await client.query("DELETE FROM weekly_report_revisions WHERE id = ANY($1::uuid[])", [revisionIds]);
        }
        await client.query("DELETE FROM weekly_report_review_flags WHERE user_id = $1", [userId]);
        await client.query("DELETE FROM weekly_reports WHERE user_id = $1", [userId]);
      }
    }
    if (seeded.rateIds.length) {
      await client.query("UPDATE employee_compensation_rates SET correction_of_id = NULL, superseded_by_id = NULL WHERE id = ANY($1::uuid[])", [seeded.rateIds]);
      await client.query("DELETE FROM weekly_report_review_flags WHERE rate_id = ANY($1::uuid[])", [seeded.rateIds]);
      await client.query("DELETE FROM employee_compensation_rates WHERE id = ANY($1::uuid[])", [seeded.rateIds]);
    }
    if (seeded.userIds.length) {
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
  must("QA admin login works", adminLogin.status === 200 && Boolean(adminLogin.cookie), `${adminLogin.status} ${JSON.stringify(adminLogin.data)}`);
  const adminCookie = adminLogin.cookie;
  const admin = await one("SELECT id, name FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const locations = await rows("SELECT id, name FROM locations WHERE is_dealership = true AND active = true ORDER BY name ASC");
  must("At least two dealership locations exist", locations.length >= 2, JSON.stringify(locations));
  const locA = locations[0];
  const locB = locations.find((location) => location.id !== locA.id);
  const bmvOffice = await one("SELECT id, name FROM bmv_locations WHERE active = true ORDER BY name LIMIT 1");
  must("An active BMV office exists", Boolean(bmvOffice?.id));

  const suffix = Date.now().toString(36).toUpperCase();
  const today = businessToday();
  const currentWeek = mondayOf(today);
  const prevWeek = addDays(currentWeek, -7);
  const password = "QaUnified!2345";
  const hash = await bcrypt.hash(password, 12);

  async function addUser(label, locationId, role = "title_processor") {
    const email = `unified.${label}.${suffix.toLowerCase()}@vipmotors.test`;
    const user = await one(
      `INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations)
       VALUES ($1, $2, $3, $4, $5, $6, $6, true, false) RETURNING id, name, email`,
      [`Unified ${label} ${suffix}`, `Unified`, label, email, hash, role],
    );
    seeded.userIds.push(user.id);
    await pool.query("INSERT INTO user_locations (user_id, location_id, assigned_by, assigned_by_name) VALUES ($1,$2,$3,$4)", [user.id, locationId, admin.id, admin.name]);
    const session = await login(email, password);
    must(`${label} employee signs in`, session.status === 200 && Boolean(session.cookie), `${session.status}`);
    return { ...user, cookie: session.cookie, email };
  }

  const alice = await addUser("Alice", locA.id, "title_processor");
  const bob = await addUser("Bob", locB.id, "title_processor");
  const carol = await addUser("Carol", locA.id, "title_processor");

  async function setRate(userId, hourly, perTitle, effectiveStart, category = null, notes = "Unified QA rate") {
    const response = await post(adminCookie, "/api/earnings/rates", {
      userId,
      hourly_wage: hourly,
      pay_per_title: perTitle,
      effective_start_date: effectiveStart,
      title_transaction_type: category,
      active: true,
      notes: `${notes} ${suffix}`,
    });
    must("Admin creates compensation rate", response.status === 201 && Boolean(response.data?.rate?.id), `${response.status} ${JSON.stringify(response.data)}`);
    seeded.rateIds.push(response.data.rate.id);
    return response.data.rate;
  }

  const aliceRate1 = await setRate(alice.id, 15, 10, addDays(prevWeek, -14));
  const bobRate1 = await setRate(bob.id, 16, 20, addDays(prevWeek, -14));

  async function seedVehicle(prefix, location = locA, extra = {}) {
    const vin = `${prefix}${suffix}`.replace(/[IOQ]/g, "0").padEnd(17, "0").slice(0, 17);
    const vehicle = await one(
      `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, vehicle_location, deal_number, customer_id)
       VALUES ($1, 2022, 'UnifiedQA', $2, 'in_inventory', $3, $4, $3, $5, $6) RETURNING id`,
      [vin, `QA ${prefix}`, location.name, location.id, extra.dealNumber ?? `DEAL-${prefix}-${suffix}`, extra.customerId ?? null],
    );
    seeded.vehicleIds.push(vehicle.id);
    await pool.query(
      "INSERT INTO title_records (vehicle_id, title_status, title_holder, title_location, title_location_id) VALUES ($1,'in_house','VIP Motors',$2,$3)",
      [vehicle.id, location.name, location.id],
    );
    return vehicle.id;
  }

  async function submit(vehicleId, cookie, payload, headers = {}) {
    return post(cookie, `/api/vehicles/${vehicleId}/bmv-submission`, {
      transaction_date: payload.submission_date ?? today,
      submission_date: payload.submission_date ?? today,
      bmv_location_id: bmvOffice.id,
      ...payload,
    }, headers);
  }

  const earningsForVehicle = (vehicleId) =>
    rows(
      `SELECT e.*, s.title_transaction_type AS submission_type, s.bmv_status, s.submitted_by_name,
              s.vin AS submission_vin, s.title_transaction_id, s.id AS submission_id, s.dealership_location_id,
              s.bmv_location_id, s.bmv_location_name, s.submitted_at AS submission_submitted_at
         FROM employee_title_earnings e
         JOIN title_bmv_submissions s ON s.id = e.submission_id
        WHERE e.vehicle_id = $1 ORDER BY e.created_at ASC`,
      [vehicleId],
    );

  // ------------------------------------------------------------------ no earning before BMV submission
  const customer = await one(
    "INSERT INTO customers (first_name, last_name, phone, dealership_location_id, dealership_location) VALUES ('Unified','Buyer',$1,$2,$3) RETURNING id",
    [`555-${suffix.slice(-4)}`, locA.id, locA.name],
  ).catch(() => null);
  const vehicleNoEarn = await seedVehicle("NOE", locA, customer ? { customerId: customer.id } : {});
  check("1. Vehicle creation alone creates no BMV submission or earning", (await one("SELECT COUNT(*)::int AS c FROM title_bmv_submissions WHERE vehicle_id = $1", [vehicleNoEarn])).c === 0 && (await earningsForVehicle(vehicleNoEarn)).length === 0);
  const auctionReceived = await post(alice.cookie, `/api/vehicles/${vehicleNoEarn}/transactions`, {
    transaction_type: "title_received",
    transaction_date: today,
    new_location: locA.name,
    new_holder: "VIP Motors",
    notes: "Auction purchase and title received",
  });
  check("2. Auction purchase / receiving a title alone creates no earning", auctionReceived.status === 201 && (await earningsForVehicle(vehicleNoEarn)).length === 0, `${auctionReceived.status}`);
  await post(alice.cookie, `/api/vehicles/${vehicleNoEarn}/transactions`, {
    transaction_type: "other",
    transaction_date: today,
    notes: "Internal paperwork started",
  });
  await patch(alice.cookie, `/api/vehicles/${vehicleNoEarn}/title`, { title_status: "completed", title_holder: "VIP Motors", title_location: locA.name });
  check("3. Internal paperwork and Completed status create no earning", (await earningsForVehicle(vehicleNoEarn)).length === 0);
  const missingType = await submit(vehicleNoEarn, alice.cookie, { notes: "No type" });
  check("Title Transaction Type is required for a new BMV submission (400)", missingType.status === 400 && Boolean(missingType.data?.fields?.title_transaction_type), `${missingType.status} ${JSON.stringify(missingType.data)}`);

  // ------------------------------------------------------------------ one earning for each category
  const categories = [
    ["4. Customer title submission generates one earning", "customer_title_transaction", "CT"],
    ["5. Auction / dealer acquisition title submission generates one earning", "auction_dealer_acquisition", "AU"],
    ["6. Dealer-to-dealer transfer generates one earning", "dealer_to_dealer_transfer", "DD"],
    ["7. Qualifying duplicate title submission generates one earning", "duplicate_title_application", "DU"],
  ];
  const submitted = {};
  for (const [name, type, prefix] of categories) {
    const vehicleId = await seedVehicle(prefix, locA, customer ? { customerId: customer.id } : {});
    const response = await submit(vehicleId, alice.cookie, { title_transaction_type: type, submission_date: today, notes: name });
    const earnings = await earningsForVehicle(vehicleId);
    check(
      name,
      response.status === 201 &&
        response.data?.submission?.title_transaction_type === type &&
        earnings.length === 1 &&
        Number(earnings[0].amount) === Number(aliceRate1.pay_per_title) &&
        earnings[0].user_id === alice.id &&
        earnings[0].status === "active",
      `${response.status} earnings=${JSON.stringify(earnings)}`,
    );
    submitted[type] = { vehicleId, submissionId: response.data?.submission?.id, transactionId: response.data?.transaction?.id, earnings: earnings[0] };
  }

  const otherVehicle = await seedVehicle("OT", locA);
  const otherMissing = await submit(otherVehicle, alice.cookie, { title_transaction_type: "other_title_transaction", notes: "Other without description" });
  check("Other title transaction requires a description (400)", otherMissing.status === 400 && Boolean(otherMissing.data?.fields?.transaction_description), `${otherMissing.status} ${JSON.stringify(otherMissing.data)}`);
  const otherResponse = await submit(otherVehicle, alice.cookie, {
    title_transaction_type: "other_title_transaction",
    transaction_description: "Out-of-state registration correction",
    notes: "Other qualifying work",
  });
  const otherEarnings = await earningsForVehicle(otherVehicle);
  check(
    "8. Other qualifying transaction generates one earning",
    otherResponse.status === 201 && otherEarnings.length === 1 && otherEarnings[0].title_transaction_type === "other_title_transaction" && otherEarnings[0].transaction_description === "Out-of-state registration correction",
    `${otherResponse.status} ${JSON.stringify(otherEarnings)}`,
  );
  submitted.other_title_transaction = { vehicleId: otherVehicle, submissionId: otherResponse.data?.submission?.id, earnings: otherEarnings[0] };

  // ------------------------------------------------------------------ captured attribution fields
  const customerRec = submitted.customer_title_transaction;
  const customerEarning = customerRec.earnings;
  const capturedTransaction = customerEarning
    ? await one("SELECT id, vehicle_id, transaction_type FROM title_transactions WHERE id = $1", [customerEarning.title_transaction_id])
    : null;
  const captureChecks = {
    earning: Boolean(customerEarning),
    employee: customerEarning?.user_id === alice.id,
    date: (customerEarning?.submission_date instanceof Date ? customerEarning.submission_date.toISOString().slice(0, 10) : String(customerEarning?.submission_date).slice(0, 10)) === today,
    time: Boolean(customerEarning?.submission_submitted_at),
    vin: customerEarning?.submission_vin?.length === 17,
    vehicle: customerEarning?.vehicle_id === customerRec.vehicleId,
    transactionId: customerEarning?.title_transaction_id === customerRec.transactionId && capturedTransaction?.id === customerEarning?.title_transaction_id,
    transactionType: customerEarning?.title_transaction_type === "customer_title_transaction",
    dealership: customerEarning?.dealership_location_id === locA.id,
    bmv: Boolean(customerEarning?.bmv_location_id) && Boolean(customerEarning?.bmv_location_name),
    rate: customerEarning?.rate_id === aliceRate1.id,
    pay: Number(customerEarning?.pay_per_title) === 10,
    amount: Number(customerEarning?.amount) === 10,
  };
  check(
    "Earning captures employee, submission date/time, VIN, vehicle, transaction, locations, rate, amount",
    Object.values(captureChecks).every(Boolean),
    JSON.stringify({ captureChecks, customerRec, capturedTransaction, customerEarning }),
  );

  // ------------------------------------------------------------------ duplicate prevention
  const idemKey = `idem-${suffix}-customer`;
  const idemVehicle = await seedVehicle("IDM", locA);
  const idemFirst = await submit(idemVehicle, alice.cookie, { title_transaction_type: "customer_title_transaction", notes: "Idempotent submission" }, { "Idempotency-Key": idemKey });
  const idemSecond = await submit(idemVehicle, alice.cookie, { title_transaction_type: "customer_title_transaction", notes: "Repeated request" }, { "Idempotency-Key": idemKey });
  const idemEarnings = await earningsForVehicle(idemVehicle);
  check(
    "9. Repeated API request with same idempotency key returns original submission and no duplicate earning",
    idemFirst.status === 201 &&
      idemSecond.status === 200 &&
      idemSecond.data?.idempotent_replay === true &&
      idemSecond.data?.submission?.id === idemFirst.data?.submission?.id &&
      idemEarnings.length === 1 &&
      (await one("SELECT COUNT(*)::int AS c FROM title_bmv_submissions WHERE vehicle_id = $1", [idemVehicle])).c === 1,
    `${idemFirst.status}/${idemSecond.status} earnings=${idemEarnings.length}`,
  );
  const naturalDup = await submit(idemVehicle, alice.cookie, { title_transaction_type: "customer_title_transaction", notes: "Same type and date without key" });
  check("Duplicate same vehicle/type/date submission is rejected (409) with no duplicate earning", naturalDup.status === 409 && (await earningsForVehicle(idemVehicle)).length === 1, `${naturalDup.status}`);

  const editSubmissionId = customerRec.submissionId;
  const edited = await post(alice.cookie, `/api/vehicles/${customerRec.vehicleId}/bmv-submission`, {
    editingSubmissionId: editSubmissionId,
    title_transaction_type: "customer_title_transaction",
    submission_date: today,
    transaction_date: today,
    bmv_location_id: bmvOffice.id,
    notes: "Edited notes only",
  });
  await patch(alice.cookie, `/api/vehicles/${customerRec.vehicleId}/title`, { title_status: "in_house", title_holder: "VIP Motors", title_location: locA.name, notes: "Title edited" });
  check(
    "10. Editing a BMV submission or title record does not create duplicate earnings",
    (edited.status === 200 || edited.status === 201) && (await earningsForVehicle(customerRec.vehicleId)).length === 1 && (await one("SELECT COUNT(*)::int AS c FROM title_bmv_submissions WHERE vehicle_id = $1", [customerRec.vehicleId])).c === 1,
    `${edited.status}`,
  );

  // Legitimate separate transaction for the same VIN
  const secondForSameVin = await submit(customerRec.vehicleId, alice.cookie, {
    title_transaction_type: "duplicate_title_application",
    submission_date: today,
    new_transaction: true,
    notes: "Separate legitimate duplicate title transaction for the same VIN",
  });
  const sameVinEarnings = await earningsForVehicle(customerRec.vehicleId);
  check(
    "11. A legitimate new transaction for the same VIN generates a separate earning",
    secondForSameVin.status === 201 &&
      secondForSameVin.data?.submission?.id !== editSubmissionId &&
      sameVinEarnings.length === 2 &&
      new Set(sameVinEarnings.map((earning) => earning.submission_id)).size === 2,
    `${secondForSameVin.status} earnings=${sameVinEarnings.length} ${JSON.stringify(secondForSameVin.data)?.slice(0, 200)}`,
  );

  // Database-level duplicate prevention
  let duplicateEarningBlocked = false;
  try {
    await pool.query(
      `INSERT INTO employee_title_earnings (submission_id, vehicle_id, user_id, rate_id, pay_per_title, amount, submission_date, week_start, week_end)
       SELECT submission_id, vehicle_id, user_id, rate_id, pay_per_title, amount, submission_date, week_start, week_end
         FROM employee_title_earnings WHERE submission_id = $1`,
      [customerRec.submissionId],
    );
  } catch (error) {
    duplicateEarningBlocked = error.code === "23505";
  }
  let duplicateKeyBlocked = false;
  try {
    await pool.query(
      `INSERT INTO title_bmv_submissions (title_transaction_id, vehicle_id, submission_date, submission_key, idempotency_key)
       SELECT title_transaction_id, vehicle_id, submission_date, 'other-key', idempotency_key
         FROM title_bmv_submissions WHERE id = $1`,
      [idemFirst.data.submission.id],
    );
  } catch (error) {
    duplicateKeyBlocked = error.code === "23505";
  }
  check("Database blocks duplicate earnings per submission and duplicate idempotency keys", duplicateEarningBlocked && duplicateKeyBlocked, `${duplicateEarningBlocked}/${duplicateKeyBlocked}`);

  // ------------------------------------------------------------------ BMV statuses
  const statusSubmissionId = customerRec.submissionId;
  const pending = await post(adminCookie, "/api/earnings/submissions", { action: "update_bmv_status", submissionId: statusSubmissionId, bmv_status: "pending", reason: "Waiting on BMV" });
  const afterPending = await one("SELECT status, review_flagged_at FROM employee_title_earnings WHERE submission_id = $1", [statusSubmissionId]);
  check("12. BMV pending status does not reverse earnings", pending.status === 200 && afterPending.status === "active" && afterPending.review_flagged_at === null, `${pending.status} ${JSON.stringify(afterPending)}`);
  const approved = await post(adminCookie, "/api/earnings/submissions", { action: "update_bmv_status", submissionId: statusSubmissionId, bmv_status: "approved", reason: "Approved" });
  const afterApproved = await one("SELECT status, review_flagged_at FROM employee_title_earnings WHERE submission_id = $1", [statusSubmissionId]);
  check("BMV approval keeps earned compensation active", approved.status === 200 && afterApproved.status === "active", `${approved.status}`);
  const rejectNoReason = await post(adminCookie, "/api/earnings/submissions", { action: "update_bmv_status", submissionId: statusSubmissionId, bmv_status: "rejected" });
  const rejected = await post(adminCookie, "/api/earnings/submissions", { action: "update_bmv_status", submissionId: statusSubmissionId, bmv_status: "rejected", reason: "QA simulated BMV rejection" });
  const afterRejected = await one("SELECT status, review_flagged_at, review_flag_reason FROM employee_title_earnings WHERE submission_id = $1", [statusSubmissionId]);
  const rejectionAudit = await one("SELECT id FROM title_earnings_audits WHERE submission_id = $1 AND action = 'flagged_for_review'", [statusSubmissionId]);
  check(
    "13. BMV rejection flags the earning for review without reversing it",
    rejectNoReason.status === 400 && rejected.status === 200 && rejected.data?.reviewFlagged === true && afterRejected.status === "active" && Boolean(afterRejected.review_flagged_at) && /reject/i.test(String(afterRejected.review_flag_reason)) && Boolean(rejectionAudit?.id),
    `${rejectNoReason.status}/${rejected.status} ${JSON.stringify(afterRejected)}`,
  );

  // ------------------------------------------------------------------ employee attribution
  const bobVehicle = await seedVehicle("BOB", locB, customer ? { customerId: customer.id } : {});
  const bobSubmit = await submit(bobVehicle, bob.cookie, { title_transaction_type: "auction_dealer_acquisition", notes: "Bob submits auction title" });
  const bobEarnings = await earningsForVehicle(bobVehicle);
  check(
    "14. Employee attribution credits the employee who performed the BMV submission",
    bobSubmit.status === 201 && bobEarnings.length === 1 && bobEarnings[0].user_id === bob.id && Number(bobEarnings[0].amount) === 20 && bobEarnings[0].submitted_by_name === bob.name && bobEarnings[0].user_id !== admin.id && bobEarnings[0].user_id !== alice.id,
    `${bobSubmit.status} ${JSON.stringify(bobEarnings)}`,
  );

  // ------------------------------------------------------------------ effective-dated rates + history preservation
  const rateStart = addDays(today, -1) > addDays(prevWeek, -14) ? today : today;
  const newRateEffective = addDays(today, -1) < addDays(prevWeek, -14) ? today : addDays(currentWeek, 7);
  const aliceRate2 = await setRate(alice.id, 18, 12, newRateEffective, null, "Unified QA future rate");
  const oldEarningAfterRate = await one("SELECT amount, pay_per_title, rate_id FROM employee_title_earnings WHERE id = $1", [customerEarning.id]);
  check(
    "16. Historical earnings remain unchanged after a rate update",
    Number(oldEarningAfterRate.amount) === 10 && Number(oldEarningAfterRate.pay_per_title) === 10 && oldEarningAfterRate.rate_id === aliceRate1.id,
    JSON.stringify(oldEarningAfterRate),
  );
  const futureVehicle = await seedVehicle("FUT", locA);
  const futureDate = newRateEffective;
  const futureSubmit = await submit(futureVehicle, alice.cookie, { title_transaction_type: "customer_title_transaction", submission_date: futureDate, notes: "Uses future effective rate" });
  const futureEarnings = await earningsForVehicle(futureVehicle);
  check(
    "15. Effective-dated compensation rates work",
    futureSubmit.status === 201 && futureEarnings.length === 1 && futureEarnings[0].rate_id === aliceRate2.id && Number(futureEarnings[0].amount) === 12 && Number(futureEarnings[0].pay_per_title) === 12,
    `${futureSubmit.status} ${JSON.stringify(futureEarnings)}`,
  );
  void rateStart;

  // ------------------------------------------------------------------ weekly payroll includes both categories
  const weekStart = mondayOf(today);
  const sameWeekVehicle = await seedVehicle("WKS", locA);
  await submit(sameWeekVehicle, alice.cookie, { title_transaction_type: "customer_title_transaction", submission_date: today, notes: "Same week customer" });
  const weekly = await get(alice.cookie, `/api/weekly-summary?week=${weekStart}`);
  const weekEarnings = weekly.data?.report?.earnings;
  check(
    "17. Weekly payroll includes both customer and inventory/auction submissions with category counts",
    weekly.status === 200 &&
      Boolean(weekEarnings) &&
      weekEarnings.customer_submissions >= 2 &&
      weekEarnings.auction_submissions >= 1 &&
      weekEarnings.completed_titles >= 4 &&
      weekEarnings.title_earnings >= 46 &&
      weekEarnings.total_expected >= weekEarnings.title_earnings,
    `${weekly.status} ${JSON.stringify(weekEarnings && { customer: weekEarnings.customer_submissions, auction: weekEarnings.auction_submissions, titles: weekEarnings.completed_titles, title_earnings: weekEarnings.title_earnings, total: weekEarnings.total_expected })}`,
  );
  const weekRow = await one("SELECT customer_submissions, auction_submissions, other_submissions, completed_titles, title_earnings FROM weekly_earnings_snapshots WHERE user_id = $1 AND week_start = $2 ORDER BY created_at DESC LIMIT 1", [alice.id, weekStart]);
  void weekRow;

  // Submit weekly snapshot before a correction, then verify unchanged + flag
  const submitWeekResponse = await post(alice.cookie, "/api/weekly-summary/submit", { weekStart });
  must("Weekly snapshot can be submitted", submitWeekResponse.status === 201 && Boolean(submitWeekResponse.data?.revision?.snapshot?.data?.earnings), `${submitWeekResponse.status} ${JSON.stringify(submitWeekResponse.data).slice(0, 200)}`);
  const snapshotRevisionId = submitWeekResponse.data.revision.id;
  const snapshotBefore = (await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [snapshotRevisionId])).snapshot.data.earnings;

  // ------------------------------------------------------------------ privacy + location scope
  const foreign = await get(bob.cookie, `/api/earnings?userId=${alice.id}`);
  const foreignList = await get(bob.cookie, `/api/earnings/submissions`);
  check("18. Unauthorized users cannot view another employee's compensation", foreign.status === 403 && foreignList.status === 403, `${foreign.status}/${foreignList.status}`);
  const bobViewInVehicle = await get(bob.cookie, `/api/vehicles/${customerRec.vehicleId}/bmv-submission`);
  const bobViewEarnings = await get(bob.cookie, `/api/earnings?from=${addDays(prevWeek, -7)}&to=${addDays(currentWeek, 6)}`);
  const bobOwnTitles = (bobViewEarnings.data?.weekly ?? []).flatMap((week) => week.employees ?? []).filter((employee) => employee.user_id === bob.id);
  check("18b. Employee only sees their own earnings totals", bobViewEarnings.status === 200 && bobOwnTitles.every((row) => row.user_id === bob.id) && (bobViewEarnings.data?.scope?.users ?? []).every((user) => user.id === bob.id), JSON.stringify(bobViewEarnings.data?.scope));
  check("19a. Location permissions block another location's vehicle submission", [403, 404].includes(bobViewInVehicle.status), `${bobViewInVehicle.status}`);
  const bobSubmitInVehicle = await submit(customerRec.vehicleId, bob.cookie, { title_transaction_type: "other_title_transaction", transaction_description: "Wrong location", new_transaction: true });
  check("19b. Location permissions block submitting a title at an unassigned location", [403, 404].includes(bobSubmitInVehicle.status), `${bobSubmitInVehicle.status}`);
  const aliceViewOwnVehicle = await get(alice.cookie, `/api/vehicles/${bobVehicle.id}/bmv-submission`);
  check("19c. Location-scoped employee cannot see another location's title submission", [403, 404].includes(aliceViewOwnVehicle.status), `${aliceViewOwnVehicle.status}`);
  const bobSubmissionLeak = await get(carol.cookie, `/api/vehicles/${customerRec.vehicleId}/bmv-submission`);
  check(
    "18c. Other employee compensation details are hidden on shared title records",
    bobSubmissionLeak.status === 200 && (bobSubmissionLeak.data?.submissions ?? []).some((row) => row.earnings_user_id === null && row.compensation_restricted === true && row.amount === null),
    JSON.stringify(bobSubmissionLeak.data?.submissions?.[0]),
  );
  const aliceVehicleTrace = await get(alice.cookie, `/api/vehicles/${customerRec.vehicleId}/bmv-submission`);
  check(
    "Title-level compensation history traces the earning to the BMV submission",
    aliceVehicleTrace.status === 200 &&
      (aliceVehicleTrace.data?.submissions ?? []).some((row) => row.id === customerRec.submissionId && row.earnings_id && row.earnings_user_id === alice.id && row.bmv_location_name && row.week_start && row.rate_id),
    JSON.stringify(aliceVehicleTrace.data?.submissions?.slice(0, 1)),
  );

  // ------------------------------------------------------------------ adjustments fully audited
  const noReasonAdjust = await post(adminCookie, "/api/earnings/submissions", { action: "adjust", submissionId: otherResponse.data.submission.id, amount_delta: 5 });
  const employeeAdjust = await post(alice.cookie, "/api/earnings/submissions", { action: "adjust", submissionId: otherResponse.data.submission.id, amount_delta: 5, reason: "not allowed" });
  const adjust = await post(adminCookie, "/api/earnings/submissions", { action: "adjust", submissionId: otherResponse.data.submission.id, amount_delta: 5, reason: "Unified QA correction after payroll snapshot" });
  const adjustedEarning = await one("SELECT amount, adjustment_total, status FROM employee_title_earnings WHERE submission_id = $1", [otherResponse.data.submission.id]);
  const adjustmentRow = await one("SELECT * FROM employee_title_earning_adjustments WHERE submission_id = $1", [otherResponse.data.submission.id]);
  const adjustAudit = await one("SELECT * FROM title_earnings_audits WHERE submission_id = $1 AND action = 'adjusted'", [otherResponse.data.submission.id]);
  check(
    "20. Adjustments preserve the original earning and are fully audited",
    noReasonAdjust.status === 400 &&
      employeeAdjust.status === 403 &&
      adjust.status === 200 &&
      Number(adjustedEarning.amount) === 10 &&
      Number(adjustedEarning.adjustment_total) === 5 &&
      adjustedEarning.status === "active" &&
      Number(adjustmentRow.amount_delta) === 5 &&
      adjustmentRow.reason.includes("Unified QA correction") &&
      adjustmentRow.adjusted_by === admin.id &&
      Boolean(adjustmentRow.adjusted_by_name) &&
      Boolean(adjustAudit?.id) &&
      adjustAudit.changed_by === admin.id &&
      String(adjustAudit.reason).includes("Unified QA correction"),
    `${noReasonAdjust.status}/${employeeAdjust.status}/${adjust.status} ${JSON.stringify(adjustedEarning)}`,
  );
  const snapshotAfterAdjust = (await one("SELECT snapshot FROM weekly_report_revisions WHERE id = $1", [snapshotRevisionId])).snapshot.data.earnings;
  const reviewFlagAfterAdjust = await one("SELECT id FROM weekly_report_review_flags WHERE submission_id = $1 AND resolved_at IS NULL", [otherResponse.data.submission.id]);
  check(
    "A correction after weekly payroll was submitted keeps the snapshot unchanged and creates an auditable review flag",
    snapshotAfterAdjust.total_expected === snapshotBefore.total_expected &&
      snapshotAfterAdjust.title_earnings === snapshotBefore.title_earnings &&
      Boolean(reviewFlagAfterAdjust?.id),
    `${snapshotAfterAdjust.total_expected}/${snapshotBefore.total_expected} flag=${Boolean(reviewFlagAfterAdjust?.id)}`,
  );
  const weeklyAfterAdjust = await get(alice.cookie, `/api/weekly-summary?week=${weekStart}`);
  check(
    "Live weekly totals include the adjustment without rewriting the submitted snapshot",
    weeklyAfterAdjust.status === 200 && weeklyAfterAdjust.data.report.earnings.title_earnings === snapshotBefore.title_earnings + 5,
    `${weeklyAfterAdjust.data?.report?.earnings?.title_earnings} vs ${snapshotBefore.title_earnings}`,
  );

  // ------------------------------------------------------------------ outbox failure + safe retry
  const carolVehicle = await seedVehicle("CAR", locA);
  const failedSubmit = await submit(carolVehicle, carol.cookie, { title_transaction_type: "customer_title_transaction", notes: "No rate yet — generation should fail visibly" });
  const failedSubmissionId = failedSubmit.data?.submission?.id;
  const failedEarningCount = (await earningsForVehicle(carolVehicle)).length;
  const failedEvent = await one("SELECT status, attempts, last_error FROM earning_generation_events WHERE submission_id = $1", [failedSubmissionId]);
  const failedAudit = await one("SELECT id FROM title_earnings_audits WHERE submission_id = $1 AND action = 'earning_generation_failed'", [failedSubmissionId]);
  check(
    "Failed earning generation is visible on the saved submission, event and audit trail",
    failedSubmit.status === 201 &&
      Boolean(failedSubmit.data?.warning) &&
      failedEarningCount === 0 &&
      failedEvent?.status === "failed" &&
      failedEvent.attempts >= 1 &&
      Boolean(failedEvent.last_error) &&
      Boolean(failedAudit?.id),
    `${failedSubmit.status} ${JSON.stringify(failedSubmit.data)?.slice(0, 240)} event=${JSON.stringify(failedEvent)}`,
  );
  const reportBefore = await get(adminCookie, "/api/earnings/reconciliation");
  check(
    "Reconciliation report identifies missing earnings and failed generation events",
    reportBefore.status === 200 &&
      reportBefore.data?.counts?.failed_events >= 1 &&
      reportBefore.data?.counts?.missing_earnings >= 1 &&
      reportBefore.data?.failed_events.some((event) => event.submission_id === failedSubmissionId),
    `${reportBefore.status} ${JSON.stringify(reportBefore.data?.counts)}`,
  );
  const rateForCarol = await setRate(carol.id, 14, 9, addDays(prevWeek, -14), null, "Unified QA Carol rate");
  const retry = await post(adminCookie, "/api/earnings/reconciliation", { submissionId: failedSubmissionId });
  const retryAgain = await post(adminCookie, "/api/earnings/reconciliation", { submissionId: failedSubmissionId });
  const carolEarnings = await earningsForVehicle(carolVehicle);
  const retriedEvent = await one("SELECT status, attempts, last_error FROM earning_generation_events WHERE submission_id = $1", [failedSubmissionId]);
  const retriedAudit = await one("SELECT id FROM title_earnings_audits WHERE submission_id = $1 AND action = 'earning_generation_retried'", [failedSubmissionId]);
  check(
    "Failed earning generation can be retried safely without creating a second earning",
    retry.status === 200 &&
      retry.data?.created === true &&
      retryAgain.status === 200 &&
      retryAgain.data?.created === false &&
      carolEarnings.length === 1 &&
      carolEarnings[0].user_id === carol.id &&
      carolEarnings[0].rate_id === rateForCarol.id &&
      carolEarnings[0].status === "active" &&
      retriedEvent.status === "completed" &&
      retriedEvent.last_error === null &&
      Boolean(retriedAudit?.id),
    `${retry.status}/${retryAgain.status} earnings=${carolEarnings.length} event=${JSON.stringify(retriedEvent)}`,
  );
  const unauthorizedRetry = await post(alice.cookie, "/api/earnings/reconciliation", { submissionId: failedSubmissionId });
  const unauthorizedReport = await get(alice.cookie, "/api/earnings/reconciliation");
  check("Reconciliation and retry require administrative compensation permission", unauthorizedRetry.status === 403 && unauthorizedReport.status === 403, `${unauthorizedRetry.status}/${unauthorizedReport.status}`);
  const reportAfter = await get(adminCookie, "/api/earnings/reconciliation");
  check(
    "Reconciliation report no longer lists the recovered submission as missing or failed",
    reportAfter.status === 200 &&
      !(reportAfter.data?.failed_events ?? []).some((event) => event.submission_id === failedSubmissionId) &&
      !(reportAfter.data?.missing_earnings ?? []).some((row) => row.submission_id === failedSubmissionId),
    JSON.stringify(reportAfter.data?.counts),
  );

  // ------------------------------------------------------------------ dashboard totals + filters
  const dashboard = await get(
    adminCookie,
    `/api/earnings?userId=${alice.id}&from=${weekStart}&to=${addDays(weekStart, 6)}&transactionType=auction_dealer_acquisition&dealershipId=${locA.id}&paymentStatus=unpaid`,
  );
  check(
    "Dashboard shows category totals, per-title earnings, outstanding, payments and filters",
    dashboard.status === 200 &&
      typeof dashboard.data?.cards?.totalCustomerSubmissions === "number" &&
      typeof dashboard.data?.cards?.totalAuctionSubmissions === "number" &&
      typeof dashboard.data?.cards?.totalOtherSubmissions === "number" &&
      typeof dashboard.data?.cards?.totalQualifyingSubmissions === "number" &&
      typeof dashboard.data?.cards?.totalPerTitleEarnings === "number" &&
      typeof dashboard.data?.cards?.outstandingEarnings === "number" &&
      typeof dashboard.data?.cards?.paymentsReceived === "number" &&
      dashboard.data?.filters?.transactionType === "auction_dealer_acquisition" &&
      dashboard.data?.filters?.dealershipId === locA.id &&
      dashboard.data?.filters?.paymentStatus === "unpaid" &&
      (dashboard.data?.weekly ?? []).every((week) => week.auction_submissions >= 0),
    `${dashboard.status} ${JSON.stringify(dashboard.data?.cards)}`,
  );
  const paymentResponse = await post(adminCookie, "/api/earnings/payments", {
    userId: alice.id,
    amount: 25,
    date_received: today,
    payment_method: "check",
    week_start: weekStart,
    reference_number: `UNI-${suffix}`,
    notes: "Unified QA payment",
  });
  must("Admin records a payment against the week", paymentResponse.status === 201 && Boolean(paymentResponse.data?.payment?.id), `${paymentResponse.status}`);
  seeded.paymentIds.push(paymentResponse.data.payment.id);
  const dashboardAfterPayment = await get(adminCookie, `/api/earnings?userId=${alice.id}&from=${weekStart}&to=${addDays(weekStart, 6)}&paymentStatus=partially_paid`);
  check(
    "Payment status filter works and payments received are reported",
    dashboardAfterPayment.status === 200 && dashboardAfterPayment.data?.filters?.paymentStatus === "partially_paid" && dashboardAfterPayment.data?.cards?.paymentsReceived >= 25,
    JSON.stringify(dashboardAfterPayment.data?.cards),
  );

  // ------------------------------------------------------------------ audit trail completeness
  const auditActions = (await rows("SELECT DISTINCT action FROM title_earnings_audits WHERE submission_id = ANY($1::uuid[])", [[customerRec.submissionId, otherResponse.data.submission.id, failedSubmissionId]])).map((row) => row.action);
  const transactionTypeChange = await post(alice.cookie, `/api/vehicles/${customerRec.vehicleId}/bmv-submission`, {
    editingSubmissionId: editSubmissionId,
    title_transaction_type: "other_title_transaction",
    transaction_description: "Reclassified after review",
    submission_date: today,
    transaction_date: today,
    bmv_location_id: bmvOffice.id,
    notes: "Type change",
  });
  const typeChangeAudit = await one("SELECT id FROM title_earnings_audits WHERE submission_id = $1 AND action = 'transaction_type_changed'", [editSubmissionId]);
  check(
    "Audit history records submission statuses, attribution, compensation, adjustments, review flags and transaction type changes",
    ["earned", "bmv_status_changed", "flagged_for_review", "adjusted", "earning_generation_failed", "earning_generation_retried"].every((action) => auditActions.includes(action)) &&
      (transactionTypeChange.status === 200 || transactionTypeChange.status === 201) &&
      Boolean(typeChangeAudit?.id),
    `${auditActions.join(",")} typeChange=${transactionTypeChange.status} audit=${Boolean(typeChangeAudit?.id)}`,
  );
  const finalEarningCount = await one("SELECT COUNT(*)::int AS c FROM employee_title_earnings WHERE submission_id = $1", [editSubmissionId]);
  check("Changing the title transaction type never creates a second earning", finalEarningCount.c === 1, String(finalEarningCount.c));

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
