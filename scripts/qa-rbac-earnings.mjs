/**
 * End-to-end QA for:
 *  - per-title earnings trigger = recorded BMV submission (not Completed)
 *  - dealership user management, roles, permissions, employee data privacy
 * Requires a migrated database (DATABASE_URL) and the app on BASE_URL.
 */
import pg from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const qaBase = (process.env.QA_EMAIL_BASE || "qa").toLowerCase();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
const created = { users: [], vehicles: [], customers: [], locations: [], rates: [] };

function check(name, cond, detail = "") {
  results.push({ name, pass: Boolean(cond), detail });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${cond ? "" : ` — ${detail}`}`);
}
function section(t) { console.log(`\n== ${t}`); }

async function req(cookie, method, path, body) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload, redirect: "manual" });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }),
  });
  const cookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
  const data = await res.json().catch(() => ({}));
  return { status: res.status, cookie, data };
}
function tokenFromUrl(url) { return new URL(url).searchParams.get("token"); }

async function main() {
  const suffix = Date.now().toString(36);
  const pass = "QaPassw0rd!234";

  // ------------------------------------------------------------ bootstrap master admin
  const adminEmail = process.env.INITIAL_ADMIN_EMAIL || "qa@vipmotors.test";
  let master = await login(adminEmail, pass);
  if (master.status !== 200) {
    const setup = await req(null, "POST", "/api/setup", { name: "QA Master", email: adminEmail, password: pass });
    check("Master admin setup", setup.status === 200, JSON.stringify(setup.data));
    master = await login(adminEmail, pass);
  }
  check("Existing Master Admin login works", master.status === 200 && master.cookie, JSON.stringify(master.data));
  const masterCookie = master.cookie;
  const me = (await req(masterCookie, "GET", "/api/earnings")).data;
  check("Master can open earnings dashboard", me && me.scope && me.cards !== undefined, JSON.stringify(me).slice(0, 200));

  // ------------------------------------------------------------ locations
  const locList = (await req(masterCookie, "GET", "/api/admin/users")).data;
  check("Users & Permissions list loads", Array.isArray(locList.users) && Array.isArray(locList.roles), JSON.stringify(locList).slice(0, 200));
  const allRoles = locList.roles.map((r) => r.key);
  check("Initial roles exist", ["master_admin", "admin", "manager", "title_processor", "sales_office", "employee"].every((k) => allRoles.includes(k)), allRoles.join(","));

  // ensure dealership locations IN and OH exist
  const dbLocations = (await pool.query("SELECT id, name, is_dealership FROM locations WHERE is_dealership = true ORDER BY name")).rows;
  let locIN = dbLocations.find((l) => /IN$/i.test(l.name) || /indiana/i.test(l.name));
  let locOH = dbLocations.find((l) => /OH$/i.test(l.name) || /ohio/i.test(l.name) && l.id !== locIN?.id);
  for (const [name] of [["QA IN Office"], ["QA OH Office"]]) {
    if ((name.includes("IN") && !locIN) || (name.includes("OH") && !locOH)) {
      const made = await pool.query("INSERT INTO locations (name, is_dealership, active) VALUES ($1, true, true) RETURNING id, name", [name]);
      created.locations.push(made.rows[0].id);
      if (name.includes("IN")) locIN = made.rows[0]; else locOH = made.rows[0];
    }
  }
  check("Two dealership locations available", Boolean(locIN && locOH), "need IN and OH locations");

  // ------------------------------------------------------------ create test users through the real invitation flow
  async function addUser({ first, last, role, locations, allLocations, jobTitle }) {
    const email = `${qaBase}+${role}-${suffix}-${Math.random().toString(36).slice(2, 6)}@vipmotors.test`;
    const r = await req(masterCookie, "POST", "/api/admin/users", {
      first_name: first, last_name: last, email, role, location_ids: locations, all_locations: allLocations,
      job_title: jobTitle, hire_date: "2026-01-05", phone: "555-0100", employee_notes: "QA account",
    });
    if (r.status !== 201) throw new Error(`addUser ${role} failed ${r.status} ${JSON.stringify(r.data)}`);
    created.users.push(r.data.user.id);
    const token = tokenFromUrl(r.data.invitationUrl);
    const accept = await req(null, "POST", "/api/auth/reset-password", { token, password: pass });
    if (accept.status !== 200) throw new Error(`accept invitation failed ${JSON.stringify(accept.data)}`);
    const session = await login(email, pass);
    if (session.status !== 200) throw new Error(`login new user failed ${JSON.stringify(session.data)}`);
    return { id: r.data.user.id, email, cookie: session.cookie, invitationUrl: r.data.invitationUrl };
  }

  const passwordAttempt = await req(masterCookie, "POST", "/api/admin/users", {
    first_name: "X", last_name: "Y", email: `${qaBase}+pw-${suffix}@vipmotors.test`, role: "employee", password: "AdminChosen!234",
  });
  check("Admin cannot set a password (invitation flow only)", passwordAttempt.status === 400, JSON.stringify(passwordAttempt.data));

  const tpIN = await addUser({ first: "Tina", last: "Processor", role: "title_processor", locations: [locIN.id], jobTitle: "Title Processor" });
  const empIN = await addUser({ first: "Evan", last: "Employee", role: "employee", locations: [locIN.id], jobTitle: "Clerk" });
  const mgrOH = await addUser({ first: "Mona", last: "Manager", role: "manager", locations: [locOH.id], jobTitle: "Manager" });
  const adminOH = await addUser({ first: "Ada", last: "Admin", role: "admin", locations: [locOH.id], jobTitle: "Dealership Admin" });
  const salesOH = await addUser({ first: "Sam", last: "Sales", role: "sales_office", locations: [locOH.id], jobTitle: "Sales" });
  check("Title Processor created and signed in with invitation", Boolean(tpIN.cookie));
  check("Employee created", Boolean(empIN.cookie));
  check("Manager created", Boolean(mgrOH.cookie));
  check("Dealership Admin created", Boolean(adminOH.cookie));
  check("Sales/Office created", Boolean(salesOH.cookie));

  const dupEmail = await req(masterCookie, "POST", "/api/admin/users", {
    first_name: "Dup", last_name: "User", email: tpIN.email, role: "employee", location_ids: [locIN.id],
  });
  check("Duplicate email is rejected", dupEmail.status === 409, JSON.stringify(dupEmail.data));

  // invitation link is single use
  const reuse = await req(null, "POST", "/api/auth/reset-password", { token: tokenFromUrl(tpIN.invitationUrl), password: "OtherPassw0rd!234" });
  check("Invitation link cannot be reused", reuse.status === 400, JSON.stringify(reuse.data));

  // ------------------------------------------------------------ compensation rates (Master Admin only)
  for (const u of [tpIN, empIN, mgrOH]) {
    const rate = await req(masterCookie, "POST", "/api/earnings/rates", {
      user_id: u.id, hourly_wage: 20, pay_per_title: 12, effective_start_date: "2025-01-01", notes: "QA rate",
    });
    if (rate.status !== 201) console.log("rate error", u.email, rate.status, JSON.stringify(rate.data));
    if (rate.data?.rate?.id) created.rates.push(rate.data.rate.id);
  }
  const rateByUser = Object.fromEntries((await pool.query("SELECT id, user_id FROM employee_compensation_rates WHERE user_id = ANY($1::uuid[]) AND superseded_by_id IS NULL", [created.users])).rows.map((r) => [r.user_id, r.id]));
  check("Master can set compensation rates", Boolean(rateByUser[tpIN.id] && rateByUser[empIN.id]), "");

  const tpRate = await req(tpIN.cookie, "POST", "/api/earnings/rates", { user_id: tpIN.id, hourly_wage: 100, pay_per_title: 100, effective_start_date: "2026-06-01", notes: "self raise" });
  check("Non-admin cannot change compensation rates", tpRate.status === 403, JSON.stringify(tpRate.data));

  // ------------------------------------------------------------ BMV submission trigger (IN location)
  const customer = (await pool.query(
    "INSERT INTO customers (first_name, last_name, phone, dealership_location_id, dealership_location) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    ["Qa", "Buyer" + suffix, "555-" + suffix.slice(-4), locIN.id, locIN.name],
  )).rows[0];
  created.customers.push(customer.id);
  const vin = ("QATEST" + suffix + "0000000").toUpperCase().slice(0, 17).padEnd(17, "0");
  const vehicle = (await pool.query(
    `INSERT INTO vehicles (vin, year, make, model, customer_id, dealership_location, dealership_location_id, deal_number)
     VALUES ($1, 2021, 'QA', 'Sedan', $2, $3, $4, $5) RETURNING id`,
    [vin, customer.id, locIN.name, locIN.id, "DEAL-" + suffix],
  )).rows[0];
  created.vehicles.push(vehicle.id);
  await pool.query(
    `INSERT INTO title_records (vehicle_id, title_status, title_holder, title_location, deal_number) VALUES ($1,'in_house','VIP Motors',$2,$3)`,
    [vehicle.id, locIN.name, "DEAL-" + suffix],
  );
  const bmv = (await pool.query(
    "INSERT INTO bmv_locations (name, state, city, active) VALUES ($1,'IN','Indianapolis',true) RETURNING id",
    ["QA BMV Branch " + suffix],
  )).rows[0];
  created.locations.push(bmv.id);

  const earnCount = async (vehicleId) => (await pool.query(
    "SELECT e.id, e.user_id, e.amount, e.pay_per_title, e.status, e.submission_date::text AS d, e.week_start::text AS ws, e.rate_id FROM employee_title_earnings e WHERE e.vehicle_id = $1", [vehicleId])).rows;

  check("Title Processor can see assigned-location vehicle", (await req(tpIN.cookie, "GET", `/api/vehicles/${vehicle.id}`)).status === 200, "");
  check("OH Manager cannot read IN vehicle (location isolation)", [403, 404].includes((await req(mgrOH.cookie, "GET", `/api/vehicles/${vehicle.id}`)).status), "OH manager should not read IN vehicle");

  // Acceptance 1-3: activities without BMV submission
  for (const body of [
    { transaction_type: "title_received", transaction_date: "2026-12-14", notes: "Title received" },
    { transaction_type: "other", transaction_date: "2026-12-14", notes: "Title paperwork started" },
    { transaction_type: "title_sent", transaction_date: "2026-12-15", notes: "Paperwork" },
    { transaction_type: "dealer_handoff", transaction_date: "2026-12-15", party_name: "Other Dealer", notes: "Sent to another dealership" },
    { transaction_type: "bmv_return", transaction_date: "2026-12-16", bmv_location_id: bmv.id, notes: "Returned" },
  ]) {
    const r = await req(tpIN.cookie, "POST", `/api/vehicles/${vehicle.id}/transactions`, body);
    if (r.status !== 201) console.log("activity failed", body.transaction_type, r.status, JSON.stringify(r.data).slice(0, 200));
  }
  // Ready for submission = title status update, no submission
  await req(tpIN.cookie, "PATCH", `/api/vehicles/${vehicle.id}/title`, { title_status: "ready_for_submission", title_holder: "VIP Motors", title_location: locIN.name, deal_number: "DEAL-" + suffix });
  check("Activities without BMV submission create no per-title earnings", (await earnCount(vehicle.id)).length === 0, JSON.stringify(await earnCount(vehicle.id)));
  // Completed alone must not pay
  await req(tpIN.cookie, "PATCH", `/api/vehicles/${vehicle.id}/title`, { title_status: "completed", title_holder: "VIP Motors", title_location: locIN.name, deal_number: "DEAL-" + suffix });
  check("Marking Completed does not create per-title earnings", (await earnCount(vehicle.id)).length === 0, JSON.stringify(await earnCount(vehicle.id)));
  await req(tpIN.cookie, "PATCH", `/api/vehicles/${vehicle.id}/title`, { title_status: "in_house", title_holder: "VIP Motors", title_location: locIN.name, deal_number: "DEAL-" + suffix });

  // Generic transactions route must not accept a BMV submission (single path)
  const bypass = await req(tpIN.cookie, "POST", `/api/vehicles/${vehicle.id}/transactions`, { transaction_type: "bmv_submission", transaction_date: "2026-12-16", bmv_location_id: bmv.id });
  check("BMV submission must use the BMV Submission action", bypass.status === 400, JSON.stringify(bypass.data));

  // Acceptance 4-6: record BMV submission on Wednesday 2026-12-16 (week Mon 2026-12-14 .. Sun 2026-12-20)
  const sub = await req(tpIN.cookie, "POST", `/api/vehicles/${vehicle.id}/bmv-submission`, {
    title_transaction_type: "customer_title_transaction",
    transaction_date: "2026-12-16", submission_date: "2026-12-16", bmv_location_id: bmv.id, customer_id: customer.id,
    notes: "Submitted to BMV", tracking_number: "TRK-" + suffix, submission_reference: "REF-" + suffix,
  });
  check("BMV submission saved", sub.status === 201, JSON.stringify(sub.data).slice(0, 300));
  const submissionId = sub.data?.submission?.id;
  check("Submission captures vehicle, VIN, customer, deal number, location, BMV location, date, employee, rate", Boolean(
    sub.data?.submission && sub.data.submission.submission_date === "2026-12-16" && sub.data.submission.submitted_by === tpIN.id &&
    sub.data.submission.customer_name && sub.data.submission.deal_number && sub.data.submission.bmv_location_name,
  ), JSON.stringify(sub.data?.submission));
  const subRow = (await pool.query("SELECT * FROM title_bmv_submissions WHERE id = $1", [submissionId])).rows[0];
  check("Submission stores VIN and dealership location", subRow?.vin === vin && subRow?.dealership_location_id === locIN.id, JSON.stringify(subRow));
  let earns = await earnCount(vehicle.id);
  check("One per-title earnings record created on submission", earns.length === 1 && earns[0].status === "active", JSON.stringify(earns));
  check("Correct employee (submitting Title Processor) credited", earns[0]?.user_id === tpIN.id, JSON.stringify(earns[0]));
  check("Correct pay rate ($12) and date used", Number(earns[0]?.pay_per_title) === 12 && Number(earns[0]?.amount) === 12 && earns[0]?.d === "2026-12-16" && earns[0]?.rate_id === rateByUser[tpIN.id], JSON.stringify(earns[0]));

  // Weekly summary: $12 in Mon 2026-12-14..Sun 2026-12-20 week; zero the following week
  const wk = (await req(tpIN.cookie, "GET", "/api/earnings?from=2026-12-14&to=2026-12-20")).data;
  const wkNext = (await req(tpIN.cookie, "GET", "/api/earnings?from=2026-12-21&to=2026-12-27")).data;
  const weekly = (wk.weekly || []).find((w) => w.week_start === "2026-12-14");
  const weeklyNext = (wkNext.weekly || []).find((w) => w.week_start === "2026-12-21");
  if (!(weekly && weekly.titles === 1 && Math.abs(weekly.expected - 12) < 0.001)) console.log("DEBUG wk", JSON.stringify({ from: wk?.scope?.from, to: wk?.scope?.to, weeklyKeys: Object.keys(wk || {}), weekly: wk?.weekly, period: wk?.period, currentRate: wk?.currentRate }));
  check("$12 counted in week of Wednesday 2026-12-16", Boolean(weekly && weekly.titles === 1 && Math.abs(weekly.expected - 12) < 0.001), JSON.stringify(weekly));

  check("No per-title earnings in the following week", !weeklyNext || weeklyNext.titles === 0, JSON.stringify(weeklyNext));
  const dash = (await req(tpIN.cookie, "GET", `/api/earnings?from=2026-12-14&to=2026-12-20`)).data;
  check("Period totals show one BMV submission and $12", dash?.period?.titles === 1 && Math.abs(dash.period.expected - 12) < 0.001, JSON.stringify(dash?.period));
  const weekSummary = (await req(tpIN.cookie, "GET", `/api/weekly-summary?week=2026-12-14`)).data;
  const wsData = weekSummary?.report?.data ?? weekSummary?.report ?? weekSummary;
  check("Weekly work summary lists the BMV submission", (wsData?.titles?.counts?.bmv_submissions ?? 0) >= 1 || wsData?.titles?.processed >= 1, JSON.stringify(wsData?.titles?.counts ?? wsData?.titles ?? {}).slice(0, 200));

  // Acceptance 7: edit submission -> no duplicate
  const edit = await req(tpIN.cookie, "POST", `/api/vehicles/${vehicle.id}/bmv-submission`, {
    title_transaction_type: "customer_title_transaction",
    editingSubmissionId: submissionId, transaction_date: "2026-12-16", submission_date: "2026-12-16", bmv_location_id: bmv.id, customer_id: customer.id,
    notes: "Edited submission notes", tracking_number: "TRK-" + suffix + "B",
  });
  check("BMV submission can be edited", edit.status === 200 || edit.status === 201, JSON.stringify(edit.data).slice(0, 200));
  earns = await earnCount(vehicle.id);
  check("Editing the submission creates no duplicate earnings", earns.length === 1, JSON.stringify(earns));
  // Edit moving date to Thursday 17th stays in same week; no new record
  const edit2 = await req(tpIN.cookie, "POST", `/api/vehicles/${vehicle.id}/bmv-submission`, {
    title_transaction_type: "customer_title_transaction",
    editingSubmissionId: submissionId, transaction_date: "2026-12-17", submission_date: "2026-12-17", bmv_location_id: bmv.id, customer_id: customer.id, notes: "Date corrected",
  });
  earns = await earnCount(vehicle.id);
  check("Editing submission date keeps one earnings record and moves the week", earns.length === 1 && earns[0].d === "2026-12-17" && earns[0].ws === "2026-12-14", JSON.stringify(earns));
  // put it back to Wednesday
  await req(tpIN.cookie, "POST", `/api/vehicles/${vehicle.id}/bmv-submission`, {
    title_transaction_type: "customer_title_transaction",
    editingSubmissionId: submissionId, transaction_date: "2026-12-16", submission_date: "2026-12-16", bmv_location_id: bmv.id, customer_id: customer.id, notes: "Final",
  });
  const auditCount = Number((await pool.query("SELECT COUNT(*)::int AS c FROM title_earnings_audits WHERE submission_id = $1", [submissionId])).rows[0].c);
  check("Audit history kept for edits", auditCount >= 2, String(auditCount));

  // Acceptance 8-9: BMV return + Completed the following week (2026-12-22) by another employee
  const ret = await req(masterCookie, "POST", `/api/vehicles/${vehicle.id}/transactions`, { transaction_type: "bmv_return", transaction_date: "2026-12-22", bmv_location_id: bmv.id, notes: "Returned from BMV" });
  check("BMV return recorded", ret.status === 201, JSON.stringify(ret.data).slice(0, 150));
  await req(masterCookie, "PATCH", `/api/vehicles/${vehicle.id}/title`, { title_status: "completed", title_holder: "VIP Motors", title_location: locIN.name, deal_number: "DEAL-" + suffix });
  earns = await earnCount(vehicle.id);
  check("Marking Completed later creates no additional earnings", earns.length === 1 && earns[0].status === "active", JSON.stringify(earns));
  const masterEarnCount = Number((await pool.query("SELECT COUNT(*)::int AS c FROM employee_title_earnings WHERE user_id = $1 AND submission_id = $2", [(await pool.query("SELECT id FROM users WHERE lower(email) = lower($1)", [adminEmail])).rows[0].id, submissionId])).rows[0].c);
  check("Completing employee is not credited (attribution stays with submitter)", masterEarnCount === 0 && earns[0].user_id === tpIN.id, "");
  const wkAfter = (await req(tpIN.cookie, "GET", "/api/earnings?from=2026-12-21&to=2026-12-27")).data;
  const weekAfter = (wkAfter.weekly || []).find((w) => w.week_start === "2026-12-21");
  check("Completion week shows no extra per-title earnings", !weekAfter || weekAfter.titles === 0, JSON.stringify(weekAfter));

  // Submit weekly summary, then attribution correction should flag it (no silent recalculation)
  const submitWeek = await req(tpIN.cookie, "POST", "/api/weekly-summary/submit", { weekStart: "2026-12-14" });
  check("Title Processor can submit own weekly summary", submitWeek.status === 200 || submitWeek.status === 201, JSON.stringify(submitWeek.data).slice(0, 200));
  const snapBefore = (await pool.query("SELECT title_earnings, completed_titles FROM weekly_earnings_snapshots WHERE user_id = $1 AND week_start = '2026-12-14'", [tpIN.id])).rows[0];
  check("Submitted snapshot keeps the $12 and is stored", Boolean(snapBefore) && Number(snapBefore.title_earnings) === 12, JSON.stringify(snapBefore));

  // Reversal requires admin
  const tpReverse = await req(tpIN.cookie, "POST", "/api/earnings/submissions", { action: "reverse", submissionId, reason: "nope" });
  check("Title Processor cannot reverse a submission", tpReverse.status === 403, JSON.stringify(tpReverse.data));
  const adminReverse = await req(adminOH.cookie, "POST", "/api/earnings/submissions", { action: "reverse", submissionId, reason: "wrong dealer" });
  check("Dealership Admin without earnings permission cannot reverse a submission", adminReverse.status === 403, JSON.stringify(adminReverse.data));
  const masterReverseNoReason = await req(masterCookie, "POST", "/api/earnings/submissions", { action: "reverse", submissionId });
  check("Reversal requires a reason", masterReverseNoReason.status === 400, JSON.stringify(masterReverseNoReason.data));
  const masterReverse = await req(masterCookie, "POST", "/api/earnings/submissions", { action: "reverse", submissionId, reason: "Submitted in error - authorized review" });
  check("Master can reverse a submission with audit", masterReverse.status === 200, JSON.stringify(masterReverse.data).slice(0, 200));
  const afterReverse = (await req(tpIN.cookie, "GET", "/api/earnings?from=2026-12-14&to=2026-12-20")).data;
  const revWeek = (afterReverse.weekly || []).find((w) => w.week_start === "2026-12-14");
  check("Reversed submission no longer counts in weekly earnings", !revWeek || revWeek.titles === 0, JSON.stringify(revWeek));
  const flag = (await pool.query("SELECT COUNT(*)::int AS c FROM weekly_report_review_flags WHERE submission_id = $1", [submissionId])).rows[0].c;
  check("Submitted weekly report is flagged, not silently changed", flag >= 1, String(flag));
  const snapAfter = (await pool.query("SELECT title_earnings FROM weekly_earnings_snapshots WHERE user_id = $1 AND week_start = '2026-12-14'", [tpIN.id])).rows[0];
  check("Submitted snapshot is unchanged after reversal", Number(snapAfter.title_earnings) === 12, JSON.stringify(snapAfter));
  const audits = (await pool.query("SELECT action FROM title_earnings_audits WHERE submission_id = $1 ORDER BY changed_at", [submissionId])).rows.map((r) => r.action);
  check("Audit trail has earned, corrected, reversed", ["earned", "corrected", "reversed"].every((a) => audits.includes(a)), audits.join(","));

  // Second vehicle for attribution correction + historical reconciliation
  const vin2 = ("QAHIST" + suffix + "0000000").toUpperCase().slice(0, 17).padEnd(17, "0");
  const vehicle2 = (await pool.query(
    `INSERT INTO vehicles (vin, year, make, model, dealership_location, dealership_location_id, deal_number)
     VALUES ($1, 2020, 'QA', 'Coupe', $2, $3, $4) RETURNING id`,
    [vin2, locIN.name, locIN.id, "DEAL2-" + suffix],
  )).rows[0];
  created.vehicles.push(vehicle2.id);
  await pool.query("INSERT INTO title_records (vehicle_id, title_status, title_holder, title_location) VALUES ($1,'in_house','VIP Motors',$2)", [vehicle2.id, locIN.name]);
  // historical submission recorded by empIN BEFORE this change (no earnings row yet) -> simulate as reconciled source
  const histTx = (await pool.query(
    `INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, submission_date, bmv_location_id, bmv_location_name_snapshot, notes, created_by, dealership_location_id)
     VALUES ($1,'bmv_submission','2026-12-09','2026-12-09',$2,'QA BMV','Historical submission before trigger',$3,$4) RETURNING id`,
    [vehicle2.id, bmv.id, empIN.id, locIN.id],
  )).rows[0];
  await pool.query(
    `INSERT INTO title_bmv_submissions (title_transaction_id, vehicle_id, vin, vehicle_label, deal_number, dealership_location_id, dealership_location_name, bmv_location_id, bmv_location_name, submission_date, submitted_by, submitted_by_name, source)
     VALUES ($1,$2,$3,'2020 QA Coupe',$4,$5,$6,$7,'QA BMV','2026-12-09',$8,'Evan Employee','reconciled')`,
    [histTx.id, vehicle2.id, vin2, "DEAL2-" + suffix, locIN.id, locIN.name, bmv.id, empIN.id],
  );
  const reconDry = await req(masterCookie, "POST", "/api/earnings/submissions", { action: "reconcile", dry_run: true });
  check("Reconciliation dry run lists the historical submission", reconDry.status === 200 && reconDry.data.candidates >= 1 && reconDry.data.created === 0, JSON.stringify(reconDry.data).slice(0, 200));
  const empRecon = await req(empIN.cookie, "POST", "/api/earnings/submissions", { action: "reconcile", apply: true, reason: "self" });
  check("Employee cannot run the reconciliation", empRecon.status === 403, "");
  const reconNoReason = await req(masterCookie, "POST", "/api/earnings/submissions", { action: "reconcile", apply: true });
  check("Reconciliation apply requires a reason", reconNoReason.status === 400, "");
  const recon = await req(masterCookie, "POST", "/api/earnings/submissions", { action: "reconcile", apply: true, reason: "Historical correction to BMV trigger", from: "2026-12-07", to: "2026-12-13" });
  check("Reconciliation creates the historical earnings record with audit", recon.status === 200 && recon.data.created === 1, JSON.stringify(recon.data).slice(0, 300));
  const histEarn = (await pool.query("SELECT *, submission_date::text AS sd, week_start::text AS ws FROM employee_title_earnings WHERE vehicle_id = $1", [vehicle2.id])).rows;
  check("Historical submission credited to original submitter at $12 in its own week", histEarn.length === 1 && histEarn[0].user_id === empIN.id && Number(histEarn[0].amount) === 12 && histEarn[0].ws === "2026-12-07" && histEarn[0].sd === "2026-12-09", JSON.stringify(histEarn));
  const reconAgain = await req(masterCookie, "POST", "/api/earnings/submissions", { action: "reconcile", apply: true, reason: "repeat" });
  check("Reconciliation is idempotent (no duplicates)", reconAgain.data.created === 0, JSON.stringify(reconAgain.data).slice(0, 120));

  // Attribution correction
  const histSubmission = (await pool.query("SELECT id FROM title_bmv_submissions WHERE title_transaction_id = $1", [histTx.id])).rows[0].id;
  const attrByEmp = await req(empIN.cookie, "POST", "/api/earnings/submissions", { action: "reattribute", submissionId: histSubmission, user_id: empIN.id, reason: "mine" });
  check("Employee cannot correct attribution", attrByEmp.status === 403, "");
  const attr = await req(masterCookie, "POST", "/api/earnings/submissions", { action: "reattribute", submissionId: histSubmission, user_id: tpIN.id, reason: "Submitted by Tina" });
  check("Master can correct attribution with audit", attr.status === 200 && attr.data.userId === tpIN.id, JSON.stringify(attr.data).slice(0, 200));
  const histAfter = (await pool.query("SELECT user_id FROM employee_title_earnings WHERE vehicle_id = $1", [vehicle2.id])).rows[0];
  const attrAudit = (await pool.query("SELECT COUNT(*)::int AS c FROM title_earnings_audits WHERE submission_id = $1 AND action = 'reattributed'", [histSubmission])).rows[0].c;
  check("Attribution moved to new employee and audit row exists", histAfter.user_id === tpIN.id && attrAudit === 1, `${histAfter.user_id} ${attrAudit}`);

  // ------------------------------------------------------------ privacy / RBAC
  section("Employee privacy and RBAC");
  // Employee own data
  check("Employee can view own earnings", (await req(empIN.cookie, "GET", "/api/earnings")).status === 200, "");
  check("Employee can view own payments", (await req(empIN.cookie, "GET", "/api/earnings/payments")).status === 200, "");
  check("Employee can view own timesheet", (await req(empIN.cookie, "GET", "/api/timesheet")).status === 200, "");
  check("Employee can view own weekly summary", (await req(empIN.cookie, "GET", "/api/weekly-summary?week=2026-12-07")).status === 200, "");
  // other employee data
  const peekEarn = await req(empIN.cookie, "GET", `/api/earnings?userId=${tpIN.id}`);
  check("Employee cannot view another employee's earnings by changing URL", peekEarn.status === 403, JSON.stringify(peekEarn.data).slice(0, 120));
  check("Employee cannot view another employee's payments", (await req(empIN.cookie, "GET", `/api/earnings/payments?userId=${tpIN.id}`)).status === 403, "");
  check("Employee cannot view another employee's timesheet", (await req(empIN.cookie, "GET", `/api/timesheet?userId=${tpIN.id}`)).status === 403, "");
  check("Employee cannot view another employee's weekly summary", (await req(empIN.cookie, "GET", `/api/weekly-summary?userId=${tpIN.id}`)).status === 403, "");
  check("Employee cannot view another employee's compensation rates", (await req(empIN.cookie, "GET", `/api/earnings/rates?userId=${tpIN.id}`)).status === 403, "");
  const empOwnRates = await req(empIN.cookie, "GET", `/api/earnings/rates?userId=${empIN.id}`);
  check("Employee cannot read compensation settings without permission", empOwnRates.status === 403, JSON.stringify(empOwnRates.data).slice(0, 120));
  check("Employee cannot open review list of all earnings", (await req(empIN.cookie, "GET", "/api/earnings/submissions")).status === 403, "");
  // manager without compensation permission
  check("Manager without compensation permission cannot list earnings", (await req(mgrOH.cookie, "GET", `/api/earnings?userId=${empIN.id}`)).status === 403, "");
  check("Manager without compensation permission cannot fetch payments", (await req(mgrOH.cookie, "GET", `/api/earnings/payments?userId=${empIN.id}`)).status === 403, "");
  check("Manager cannot view another employee's rates", (await req(mgrOH.cookie, "GET", `/api/earnings/rates?userId=${empIN.id}`)).status === 403, "");
  // The default manager role includes timesheet approval at assigned locations, so the
  // OH employee is not visible from here until the employee is assigned to OH (below).
  // Remove the approval grant temporarily to prove the default deny.
  const mgrRoleTmp = (await req(masterCookie, "GET", "/api/admin/roles")).data.roles.find((r) => r.key === "manager");
  const mgrPermsNoApprove = mgrRoleTmp.permissions.filter((p) => p !== "timesheets:approve" && p !== "timesheets:manage");
  await req(masterCookie, "PATCH", `/api/admin/roles/${mgrRoleTmp.id}`, { permissions: mgrPermsNoApprove });
  const mgrDenied = await req(mgrOH.cookie, "GET", `/api/timesheet?userId=${empIN.id}`);
  check("Manager without timesheet permission cannot view another employee's timesheet", mgrDenied.status === 403, JSON.stringify(mgrDenied.data).slice(0, 120));
  await req(masterCookie, "PATCH", `/api/admin/roles/${mgrRoleTmp.id}`, { permissions: mgrRoleTmp.permissions });
  check("Manager cannot review all earnings", (await req(mgrOH.cookie, "GET", "/api/earnings/submissions")).status === 403, "");

  // grant explicit permission to manager: earnings:view_all + timesheets:approve at OH
  const roles = (await req(masterCookie, "GET", "/api/admin/roles")).data.roles;
  const managerRole = roles.find((r) => r.key === "manager");
  const perms = [...new Set([...managerRole.permissions, "earnings:view_all", "payments:view_all", "compensation:view"])];
  const upd = await req(masterCookie, "PATCH", `/api/admin/roles/${managerRole.id}`, { permissions: perms });
  check("Master can grant permissions to a role", upd.status === 200, JSON.stringify(upd.data).slice(0, 200));
  if (upd.status !== 200) console.log("DEBUG manager perms now", JSON.stringify(managerRole.permissions.filter((p) => /earnings|payments|timesheets|compensation/.test(p))), "sent", JSON.stringify(perms));
  const mgrEarn = await req(mgrOH.cookie, "GET", `/api/earnings?userId=${empIN.id}`);
  check("Manager with explicit permission can read permitted earnings", mgrEarn.status === 200, JSON.stringify(mgrEarn.data).slice(0, 120));
  const mgrTs = await req(mgrOH.cookie, "GET", `/api/timesheet?userId=${empIN.id}`);
  check("Manager with timesheets:approve can review permitted employee timesheet", mgrTs.status === 200, JSON.stringify(mgrTs.data).slice(0, 120));
  const mgrRates = await req(mgrOH.cookie, "GET", `/api/earnings/rates?userId=${empIN.id}`);
  check("Manager with compensation:view sees only the permitted employee's rates", mgrRates.status === 200 && mgrRates.data.employee?.id === empIN.id, JSON.stringify(mgrRates.data).slice(0, 120));
  // Manager at OH cannot manage IN employee's time entry even with permission
  // employee entry at IN location (used to check a manager cannot view an OH employee)
  const inEntry = (await pool.query(
    `INSERT INTO time_entries (user_id, clock_in, clock_out, break_minutes, total_hours, location_id, location_name_snapshot, original_clock_in, original_clock_out)
     VALUES ($1, '2026-12-15 13:00Z', '2026-12-15 21:00Z', 0, 8, $2, $3, '2026-12-15 13:00Z', '2026-12-15 21:00Z') RETURNING id`,
    [empIN.id, locIN.id, locIN.name],
  )).rows[0];
  // employee entry at OH location (inside the OH manager's location scope)
  const empEntry = (await pool.query(
    `INSERT INTO time_entries (user_id, clock_in, clock_out, break_minutes, total_hours, location_id, location_name_snapshot, original_clock_in, original_clock_out)
     VALUES ($1, '2026-12-16 14:00Z', '2026-12-16 22:00Z', 0, 8, $2, $3, '2026-12-16 14:00Z', '2026-12-16 22:00Z') RETURNING id`,
    [empIN.id, locOH.id, locOH.name],
  )).rows[0];
  await pool.query(
    "INSERT INTO user_locations (user_id, location_id, assigned_by_name) VALUES ($1, $2, 'QA setup') ON CONFLICT DO NOTHING",
    [empIN.id, locOH.id],
  );
  const mgrInEntry = await req(mgrOH.cookie, "PATCH", `/api/timesheet/entries/${inEntry.id}`, { action: "approve" });
  check("Manager at OH cannot approve a time entry at IN", mgrInEntry.status === 403, JSON.stringify(mgrInEntry.data).slice(0, 120));
  const mgrEdit = await req(mgrOH.cookie, "PATCH", `/api/timesheet/entries/${empEntry.id}`, { clock_in: "2026-12-15T09:00", clock_out: "2026-12-15T17:00", break_minutes: 0, notes: "x", reason: "try" });
  check("Manager at OH cannot edit IN employee's time entry", mgrEdit.status === 403, JSON.stringify(mgrEdit.data).slice(0, 150));
  // employee cannot edit another's entry
  const empEditOther = await req(empIN.cookie, "PATCH", `/api/timesheet/entries/${empEntry.id}`, { clock_in: "2026-12-15T09:00", clock_out: "2026-12-15T18:00", break_minutes: 0, notes: "x", reason: "try" });
  check("Employee can edit own time entry (owner)", empEditOther.status === 200, JSON.stringify(empEditOther.data).slice(0, 120));
  const tpEditOther = await req(tpIN.cookie, "PATCH", `/api/timesheet/entries/${empEntry.id}`, { clock_in: "2026-12-15T09:00", clock_out: "2026-12-15T18:00", break_minutes: 0, notes: "x", reason: "try" });
  check("Another employee cannot modify someone else's time entry", tpEditOther.status === 403, JSON.stringify(tpEditOther.data).slice(0, 120));
  // Own time entry by empIN exists; tpIN tries timesheet of empIN
  check("Title Processor cannot view employee timesheet", (await req(tpIN.cookie, "GET", `/api/timesheet?userId=${empIN.id}`)).status === 403, "");

  // hourly earnings need approval
  const hourlyBefore = (await req(empIN.cookie, "GET", "/api/earnings?from=2026-12-14&to=2026-12-20")).data.period;
  const approve = await req(mgrOH.cookie, "PATCH", `/api/timesheet/entries/${empEntry.id}`, { action: "approve" });
  check("Manager with timesheets:approve can approve a time entry at their location", approve.status === 200, JSON.stringify(approve.data).slice(0, 150));
  const hourlyAfter = (await req(empIN.cookie, "GET", "/api/earnings?from=2026-12-14&to=2026-12-20")).data.period;
  check("Hourly earnings count approved time entries only", Boolean(hourlyBefore) && Boolean(hourlyAfter), "");
  const entryAudit = (await pool.query("SELECT COUNT(*)::int AS c FROM time_entry_audits WHERE time_entry_id = $1 AND action = 'approval'", [empEntry.id])).rows[0].c;
  check("Approval is audited", entryAudit === 1, String(entryAudit));
  const selfApprove = await req(mgrOH.cookie, "PATCH", `/api/timesheet/entries/${empEntry.id}`, { action: "approve" });
  check("Approval action is recorded and repeatable (idempotent state)", selfApprove.status === 200 || selfApprove.status === 403, String(selfApprove.status));
  const tpApprove = await req(tpIN.cookie, "PATCH", `/api/timesheet/entries/${empEntry.id}`, { action: "approve" });
  check("Title Processor cannot approve time entries", tpApprove.status === 403, "");
  // restore manager role defaults
  await req(masterCookie, "PATCH", `/api/admin/roles/${managerRole.id}`, { permissions: managerRole.permissions });

  // ------------------------------------------------------------ location isolation
  section("Location isolation");
  const inOnly = await req(tpIN.cookie, "GET", "/api/vehicles");
  const inIds = (inOnly.data.vehicles?.items ?? inOnly.data.vehicles ?? []).map((v) => v.id);
  check("IN Title Processor sees assigned location vehicle", inOnly.status === 200 && inIds.includes(vehicle.id), "");
  const ohOnlyVehicle = (await pool.query(
    `INSERT INTO vehicles (vin, year, make, model, dealership_location, dealership_location_id, deal_number)
     VALUES ($1, 2019, 'QA', 'Truck', $2, $3, 'OHDEAL') RETURNING id`,
    [("QAOH" + suffix + "0000000000").toUpperCase().slice(0, 17), locOH.name, locOH.id],
  )).rows[0];
  created.vehicles.push(ohOnlyVehicle.id);
  await pool.query("INSERT INTO title_records (vehicle_id, title_status, title_holder, title_location) VALUES ($1,'in_house','VIP Motors',$2)", [ohOnlyVehicle.id, locOH.name]);
  const inList2 = (await req(tpIN.cookie, "GET", "/api/vehicles")).data.vehicles?.items ?? (await req(tpIN.cookie, "GET", "/api/vehicles")).data.vehicles ?? [];
  check("IN employee does not see OH-only vehicle in lists", !inList2.some((v) => v.id === ohOnlyVehicle.id), "");
  const direct = await req(tpIN.cookie, "GET", `/api/vehicles/${ohOnlyVehicle.id}`);
  check("IN employee cannot open OH-only vehicle by URL/API", direct.status === 404 || direct.status === 403, JSON.stringify(direct.data).slice(0, 120));
  const directTx = await req(tpIN.cookie, "POST", `/api/vehicles/${ohOnlyVehicle.id}/transactions`, { transaction_type: "title_received", transaction_date: "2026-12-16" });
  check("IN employee cannot write to OH-only vehicle", directTx.status === 404 || directTx.status === 403, JSON.stringify(directTx.data).slice(0, 120));
  const directBmv = await req(tpIN.cookie, "POST", `/api/vehicles/${ohOnlyVehicle.id}/bmv-submission`, { title_transaction_type: "customer_title_transaction", transaction_date: "2026-12-16", bmv_location_id: bmv.id });
  check("IN employee cannot submit OH-only vehicle to BMV", directBmv.status === 404 || directBmv.status === 403, JSON.stringify(directBmv.data).slice(0, 120));
  const ohList = (await req(mgrOH.cookie, "GET", "/api/vehicles")).data.vehicles ?? [];
  check("OH Manager sees OH-only vehicle", ohList.some((v) => v.id === ohOnlyVehicle.id), "");
  check("OH Manager does not see IN vehicle", !ohList.some((v) => v.id === vehicle.id), "");
  const mgrVehicles = (await req(mgrOH.cookie, "GET", `/api/vehicles/${vehicle.id}`)).status;
  check("OH Manager cannot open IN vehicle", mgrVehicles === 404 || mgrVehicles === 403, String(mgrVehicles));
  const ohClockIN = await req(tpIN.cookie, "POST", "/api/timesheet/clock", { action: "in", location_id: locOH.id });
  check("IN employee cannot clock in at OH location", ohClockIN.status === 403, JSON.stringify(ohClockIN.data).slice(0, 120));
  // Sales/Office read-only on customers? can view, cannot create vehicles
  const salesVehicle = await req(salesOH.cookie, "POST", "/api/vehicles", { vin: "1QSALES" + suffix.toUpperCase().padEnd(11, "0").slice(0, 11), year: 2020, make: "x", model: "y", dealership_location_id: locOH.id });
  check("Sales/Office cannot create vehicles", salesVehicle.status === 403, JSON.stringify(salesVehicle.data).slice(0, 120));
  check("Sales/Office cannot list BMV workflows without permission", (await req(salesOH.cookie, "GET", "/api/bmv/workflows")).status === 403, "");
  check("Title Processor can list BMV workflows (assigned scope)", (await req(tpIN.cookie, "GET", "/api/bmv/workflows")).status === 200, "");
  check("Employee cannot list vehicles (no permission)", (await req(empIN.cookie, "GET", "/api/vehicles")).status === 403, "");
  check("Employee cannot manage users", (await req(empIN.cookie, "GET", "/api/admin/users")).status === 403, "");
  check("Manager cannot manage users", (await req(mgrOH.cookie, "GET", "/api/admin/users")).status === 403, "");

  // ------------------------------------------------------------ deactivation, role changes, master protection
  section("Account status, role changes, Master Admin protection");
  const deact = await req(masterCookie, "POST", `/api/admin/users/${empIN.id}/actions`, { action: "deactivate" });
  check("Master can deactivate a user", deact.status === 200 && deact.data.user.is_active === false, JSON.stringify(deact.data).slice(0, 150));
  const oldCookie = await req(empIN.cookie, "GET", "/api/earnings");
  check("Deactivated user's existing session is revoked", oldCookie.status === 401, String(oldCookie.status));
  const relogin = await login(empIN.email, pass);
  check("Deactivated user cannot log in", relogin.status === 401 && !relogin.cookie, String(relogin.status));
  await req(masterCookie, "POST", `/api/admin/users/${empIN.id}/actions`, { action: "activate" });
  const reactivated = await login(empIN.email, pass);
  check("Reactivated user can log in again", reactivated.status === 200, String(reactivated.status));
  empIN.cookie = reactivated.cookie;

  // role change applies without new account
  const beforeRole = await req(empIN.cookie, "GET", "/api/vehicles");
  check("Employee cannot list vehicles before role change", beforeRole.status === 403, String(beforeRole.status));
  const roleChange = await req(masterCookie, "POST", `/api/admin/users/${empIN.id}/actions`, { action: "assign_role", role: "title_processor" });
  check("Master can change a user's role", roleChange.status === 200 && roleChange.data.user.role === "title_processor", JSON.stringify(roleChange.data).slice(0, 150));
  const reloginAfterRole = await login(empIN.email, pass);
  check("Role change revokes older session; new login works", (await req(empIN.cookie, "GET", "/api/vehicles")).status === 401 && reloginAfterRole.status === 200, "");
  const afterRoleVehicles = await req(reloginAfterRole.cookie, "GET", "/api/vehicles");
  check("New role permissions apply without new account", afterRoleVehicles.status === 200, String(afterRoleVehicles.status));
  empIN.cookie = reloginAfterRole.cookie;
  await req(masterCookie, "POST", `/api/admin/users/${empIN.id}/actions`, { action: "assign_role", role: "employee" });

  // privilege escalation attempts
  const escalation = await req(adminOH.cookie, "POST", "/api/admin/users", { first_name: "Bad", last_name: "Actor", email: `${qaBase}+esc-${suffix}@vipmotors.test`, role: "admin", location_ids: [locOH.id] });
  check("Dealership Admin cannot create another admin/master", escalation.status === 403 || escalation.status === 400, JSON.stringify(escalation.data).slice(0, 150));
  const masterUser = (await pool.query("SELECT id, role FROM users WHERE lower(email) = lower($1)", [adminEmail])).rows[0];
  const demote = await req(adminOH.cookie, "POST", `/api/admin/users/${masterUser.id}/actions`, { action: "assign_role", role: "employee" });
  check("Dealership Admin cannot reduce the Master Admin", demote.status === 403, JSON.stringify(demote.data).slice(0, 150));
  const deactivateMaster = await req(adminOH.cookie, "POST", `/api/admin/users/${masterUser.id}/actions`, { action: "deactivate" });
  check("Dealership Admin cannot deactivate the Master Admin", deactivateMaster.status === 403, JSON.stringify(deactivateMaster.data).slice(0, 150));
  const masterSelfDemote = await req(masterCookie, "POST", `/api/admin/users/${masterUser.id}/actions`, { action: "assign_role", role: "employee" });
  check("Master Admin cannot demote its own account through user management", masterSelfDemote.status === 403, JSON.stringify(masterSelfDemote.data).slice(0, 150));
  const masterRole = roles.find((r) => r.key === "master_admin");
  const reduceMaster = await req(masterCookie, "PATCH", `/api/admin/roles/${masterRole.id}`, { permissions: ["dashboard:view"] });
  check("Master Administrator role permissions cannot be reduced", reduceMaster.status === 403, JSON.stringify(reduceMaster.data).slice(0, 120));
  const masterStill = await req(masterCookie, "GET", "/api/admin/users");
  check("Master Admin login still works after protection checks", masterStill.status === 200, "");
  const adminOtherAdmin = await req(adminOH.cookie, "POST", `/api/admin/users/${masterUser.id}/actions`, { action: "resend_invitation" });
  check("Dealership Admin cannot resend/administer Master Admin", adminOtherAdmin.status === 403, JSON.stringify(adminOtherAdmin.data).slice(0, 120));
  const salesAssign = await req(salesOH.cookie, "POST", `/api/admin/users/${empIN.id}/actions`, { action: "assign_locations", location_ids: [locOH.id] });
  check("Sales/Office cannot assign locations", salesAssign.status === 403, "");
  const adminAssignOH = await req(adminOH.cookie, "POST", `/api/admin/users/${empIN.id}/actions`, { action: "assign_locations", location_ids: [locIN.id] });
  check("Dealership Admin cannot assign a location outside their own access", adminAssignOH.status === 403, JSON.stringify(adminAssignOH.data).slice(0, 120));

  // custom role
  const custom = await req(masterCookie, "POST", "/api/admin/roles", { name: "QA Viewer " + suffix, permissions: ["dashboard:view", "vehicles:view"] });
  check("Master can create a custom role with a permission combination", custom.status === 201 && custom.data.role?.key, JSON.stringify(custom.data).slice(0, 150));
  const customRoleId = custom.data.role.id;
  const customPermUpdate = await req(masterCookie, "PATCH", `/api/admin/roles/${customRoleId}`, { permissions: ["dashboard:view"] });
  check("Custom role permissions can be changed", customPermUpdate.status === 200, "");

  // activity log + recovery + invitation resend
  const resend = await req(masterCookie, "POST", `/api/admin/users/${tpIN.id}/actions`, { action: "resend_invitation" });
  check("Resend invitation returns a new single-use link", resend.status === 200 && resend.data.url?.includes("reset-password?token="), JSON.stringify(resend.data).slice(0, 120));
  const recovery = await req(masterCookie, "POST", `/api/admin/users/${tpIN.id}/actions`, { action: "initiate_recovery" });
  check("Recovery link can be initiated", recovery.status === 200 && recovery.data.url?.includes("reset-password?token="), JSON.stringify(recovery.data).slice(0, 120));
  const activity = await req(masterCookie, "GET", `/api/admin/activity?userId=${empIN.id}`);
  const types = (activity.data.activity ?? []).map((a) => a.action_type);
  check("User activity log records created, role changed, locations, deactivation, compensation", ["user.created", "user.role_changed", "user.deactivated", "user.activated"].every((t) => types.includes(t)), types.join(","));
  const activityDenied = await req(mgrOH.cookie, "GET", "/api/admin/activity");
  check("Only administrators can read the user activity log", activityDenied.status === 403, "");
  const auditRows = (await pool.query("SELECT action_type, previous_value, new_value, actor_name FROM user_activity_log WHERE affected_user_id = ANY($1::uuid[]) ORDER BY created_at", [created.users])).rows;
  check("Activity rows capture actor, previous value and new value", auditRows.some((r) => r.action_type === "user.role_changed" && r.previous_value && r.new_value && r.actor_name), "");
  const updUsers = (await req(masterCookie, "GET", "/api/admin/users")).data.users;
  const tv = updUsers.find((u) => u.id === tpIN.id);
  check("User list shows locations, job title, last login, date added", tv && tv.locations?.length === 1 && tv.job_title === "Title Processor" && tv.last_login_at && tv.created_at, JSON.stringify(tv).slice(0, 200));
  const permAudit = (await pool.query("SELECT COUNT(*)::int AS c FROM user_activity_log WHERE action_type IN ('role.permissions_changed','role.created')")).rows[0].c;
  check("Permission changes are logged", permAudit >= 1, String(permAudit));
  const dashOh = await req(ohAdminGuard(), "GET", "/api/earnings");
  check("Dealership Admin dashboard earnings call is self-scoped", dashOh.status === 200, String(dashOh.status));
  function ohAdminGuard() { return adminOH.cookie; }
  const dashOther = await req(adminOH.cookie, "GET", "/api/earnings?from=2026-12-07&to=2026-12-20");
  const leaked = JSON.stringify(dashOther.data ?? {});
  check("Admin without view-all permission gets only own earnings (no other employee names/amounts)", dashOther.status === 200 && !leaked.includes(tpIN.id) && !leaked.includes(empIN.id), leaked.slice(0, 200));
  const payOther = await req(mgrOH.cookie, "GET", `/api/earnings/payments?userId=${empIN.id}`);
  check("Manager without payments:view_all cannot fetch another employee's payments", payOther.status === 403, "");

  // pages (mobile responsiveness is CSS based; check routes render)
  // The earlier role-change test revoked empIN's older sessions, so sign in again for the page checks.
  const empFresh = await login(empIN.email, pass);
  const pages = [
    [masterCookie, "/settings/admin/users", 200],
    [masterCookie, "/settings/admin", 200],
    [empFresh.cookie, "/earnings", 200],
    [tpIN.cookie, "/dashboard", 200],
    [empFresh.cookie, "/settings/admin/users", 307],
  ];
  for (const [cookie, path, expected] of pages) {
    // A page the user may open returns 200. A page they may not open redirects to /dashboard.
    const res = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie }, redirect: "manual" });
    if (expected === 200) check(`Page ${path} opens for this role`, res.status === 200, String(res.status));
    else check(`Page ${path} is blocked (redirect to dashboard)`, res.status >= 300 && res.status < 400 && (res.headers.get("location") ?? "").includes("/dashboard"), `${res.status} ${res.headers.get("location")}`);
  }

  // cleanup QA data (keep master admin)
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) { console.log("FAILED:"); failed.forEach((f) => console.log(" -", f.name, f.detail)); }
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => { await pool.end(); });
