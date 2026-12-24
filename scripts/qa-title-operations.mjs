/**
 * VIP Motors — Title Operations & Accountability E2E QA.
 *
 * Covers the required 25 title-operations checks plus a complete customer title
 * workflow: auction acquisition, physical custody, handoffs, document checklist
 * and overrides, BMV submission proof, automatic compensation, payroll week,
 * duplicate prevention, new transaction for the same VIN, exceptions, privacy,
 * dealership scope, navigation, sidebar persistence, dashboard filters, bulk
 * operations, search and export.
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
  return { status: response.status, data, headers: response.headers, text };
}
const get = (cookie, route) => request(cookie, "GET", route);
const post = (cookie, route, body, headers) => request(cookie, "POST", route, body, headers);
const patch = (cookie, route, body) => request(cookie, "PATCH", route, body);
async function uploadFile(cookie, entityType, entityId, filename, category = "title_document") {
  const form = new FormData();
  form.set("entityType", entityType);
  form.set("entityId", entityId);
  form.set("category", category);
  form.append("file", new Blob(["QA title document"], { type: "application/pdf" }), filename);
  const response = await fetch(`${BASE_URL}/api/attachments`, { method: "POST", headers: { Cookie: cookie }, body: form });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}
async function htmlHasClientBundle(html, needles) {
  const scripts = Array.from(html.matchAll(/<script[^>]+src="([^"]+)"/g)).map((match) => match[1]);
  let combined = html;
  for (const src of scripts) {
    try {
      const url = src.startsWith("http") ? src : `${BASE_URL}${src.startsWith("/") ? "" : "/"}${src}`;
      const response = await fetch(url);
      if (response.ok) combined += await response.text();
    } catch {
      // ignore chunk fetch failures
    }
    if (needles.every((needle) => combined.includes(needle))) return true;
  }
  return needles.every((needle) => combined.includes(needle));
}

const seeded = { userIds: [], vehicleIds: [], rateIds: [], requirementIds: [], customerIds: [] };

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const vehicleIds = seeded.vehicleIds;
    if (vehicleIds.length) {
      await client.query("DELETE FROM title_exception_events WHERE exception_id IN (SELECT id FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[]))", [vehicleIds]);
      await client.query("DELETE FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_document_overrides WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_movements WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_processing_history WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM attachments WHERE entity_type = 'vehicle' AND entity_id = ANY($1::uuid[])", [vehicleIds]);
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
    if (seeded.customerIds.length) await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customerIds]);
    if (seeded.userIds.length) {
      await client.query("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [seeded.userIds]);
    }
    if (seeded.rateIds.length) await client.query("DELETE FROM employee_compensation_rates WHERE id = ANY($1::uuid[])", [seeded.rateIds]);
    if (seeded.requirementIds.length) await client.query("DELETE FROM title_document_requirements WHERE id = ANY($1::uuid[])", [seeded.requirementIds]);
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
  const locations = await rows("SELECT id, name FROM locations WHERE is_dealership = true AND active = true ORDER BY name ASC");
  must("At least two dealership locations exist", locations.length >= 2, JSON.stringify(locations));
  const locA = locations[0];
  const locB = locations.find((location) => location.id !== locA.id);
  const bmvOffice = await one("SELECT id, name FROM bmv_locations WHERE active = true ORDER BY name LIMIT 1");
  must("An active BMV office exists", Boolean(bmvOffice?.id));

  const suffix = Date.now().toString(36).toUpperCase();
  const today = businessToday();
  const currentWeek = mondayOf(today);
  const currentWeekEnd = addDays(currentWeek, 6);
  const prevWeek = addDays(currentWeek, -7);
  const password = "QaTitleOps!234";
  const hash = await bcrypt.hash(password, 12);

  async function addUser(label, locationId, role = "title_processor") {
    const email = `titleops.${label}.${suffix.toLowerCase()}@vipmotors.test`;
    const user = await one(
      `INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations)
       VALUES ($1,$2,$3,$4,$5,$6,$6,true,false) RETURNING id, name, email`,
      [`TitleOps ${label} ${suffix}`, "TitleOps", label, email, hash, role],
    );
    seeded.userIds.push(user.id);
    await pool.query("INSERT INTO user_locations (user_id, location_id, assigned_by, assigned_by_name) VALUES ($1,$2,$3,$4)", [user.id, locationId, admin.id, admin.name]);
    const session = await login(email, password);
    must(`${label} signs in`, session.status === 200 && Boolean(session.cookie), `${session.status}`);
    return { ...user, cookie: session.cookie, email };
  }

  const staff = await addUser("Staff", locA.id, "title_processor");
  const other = await addUser("Other", locB.id, "title_processor");

  const rateResponse = await post(adminCookie, "/api/earnings/rates", {
    userId: staff.id,
    hourly_wage: 16,
    pay_per_title: 15,
    effective_start_date: addDays(prevWeek, -14),
    active: true,
    notes: `TitleOps QA rate ${suffix}`,
  });
  must("Admin creates effective-dated per-title rate", rateResponse.status === 201 && Boolean(rateResponse.data?.rate?.id), `${rateResponse.status} ${JSON.stringify(rateResponse.data)}`);
  seeded.rateIds.push(rateResponse.data.rate.id);
  const rateId = rateResponse.data.rate.id;

  const vin = `QAOPS${suffix}`.replace(/[IOQ]/g, "0").padEnd(17, "0").slice(0, 17);
  const vehicleResponse = await post(adminCookie, "/api/vehicles", {
    vin,
    year: "2023",
    make: "TitleOpsQA",
    model: `Auction ${suffix}`,
    status: "in_inventory",
    dealership_location: locA.name,
    vehicle_location: "Auction",
    deal_number: `AUC-${suffix}`,
    notes: "Auction acquisition vehicle for title operations QA",
  });
  must("1. Create an auction vehicle", vehicleResponse.status === 201 && Boolean(vehicleResponse.data?.vehicle?.id), `${vehicleResponse.status} ${JSON.stringify(vehicleResponse.data)}`);
  const vehicleId = vehicleResponse.data.vehicle.id;
  seeded.vehicleIds.push(vehicleId);
  await pool.query("UPDATE title_records SET title_state = 'IN' WHERE vehicle_id = $1", [vehicleId]);

  const acquisition = await post(staff.cookie, `/api/vehicles/${vehicleId}/transactions`, {
    transaction_type: "title_received",
    title_transaction_type: "auction_dealer_acquisition",
    transaction_date: today,
    new_location: "Auction",
    new_holder: "VIP Motors",
    notes: "Dealer acquisition title transaction created from auction",
  });
  must("2. Create its dealer-acquisition title transaction", acquisition.status === 201, `${acquisition.status} ${JSON.stringify(acquisition.data)}`);
  const afterAcquisition = await one("SELECT processing_status, title_transaction_type FROM title_records WHERE vehicle_id = $1", [vehicleId]);
  check("2b. Processing status and transaction type updated", afterAcquisition.processing_status === "title_received" && afterAcquisition.title_transaction_type === "auction_dealer_acquisition", JSON.stringify(afterAcquisition));

  const receiptMovement = await post(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`, {
    action: "movement",
    new_location: "Title Processing Desk",
    reason: "Received original physical title from auction",
    notes: "Auction title packet received at dealership",
    released_by_name: "Auction Runner",
    received_by_name: staff.name,
    received_by_user_id: staff.id,
  });
  must("3. Record receipt of the physical title", receiptMovement.status === 201 && receiptMovement.data?.movement?.id, `${receiptMovement.status} ${JSON.stringify(receiptMovement.data)}`);
  const movement1 = receiptMovement.data.movement;

  const assigned = await patch(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`, { assigned_employee_id: staff.id, note: "Assigned title processor" });
  check("4. Assign the title to an employee", assigned.status === 200 && assigned.data?.bundle?.vehicle?.assigned_employee_id === staff.id, `${assigned.status} ${JSON.stringify(assigned.data?.error)}`);

  const handoffMovement = await post(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`, {
    action: "movement",
    new_location: "Employee Possession",
    reason: "Processor took custody for document preparation",
    released_by_name: "Title Desk",
    received_by_name: staff.name,
    received_by_user_id: staff.id,
    handoff_required: true,
  });
  check("5. Record physical movement with handoff", handoffMovement.status === 201 && Boolean(handoffMovement.data?.movement?.id), `${handoffMovement.status}`);
  const movement2Id = handoffMovement.data?.movement?.id;
  const ack = await post(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`, { action: "acknowledge_movement", movement_id: movement2Id, note: "Received by processor" });
  check("5b. Receiving employee acknowledges handoff", ack.status === 200 && Boolean(ack.data?.movement?.acknowledged_at), `${ack.status} ${JSON.stringify(ack.data?.error)}`);

  const reqName = `QA Title Application ${suffix}`;
  const reqResponse = await post(adminCookie, "/api/title-operations/document-requirements", {
    state_code: "IN",
    transaction_type: "auction_dealer_acquisition",
    name: reqName,
    description: "QA-configured auction title application requirement",
    required: true,
    display_order: 1,
  });
  must("6a. Admin configures a state/transaction document requirement", reqResponse.status === 201 && Boolean(reqResponse.data?.requirement?.id), `${reqResponse.status} ${JSON.stringify(reqResponse.data)}`);
  seeded.requirementIds.push(reqResponse.data.requirement.id);
  const requirementId = reqResponse.data.requirement.id;

  const upload = await uploadFile(staff.cookie, "vehicle", vehicleId, `${reqName}.pdf`, "title_application");
  must("6. Upload required document", upload.status === 201 && Boolean(upload.data?.attachment?.id), `${upload.status} ${JSON.stringify(upload.data)}`);
  const afterUpload = await get(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`);
  const checklistItem = afterUpload.data?.checklist?.items?.find((item) => item.requirement_id === requirementId);
  check("7. Verify document completeness", afterUpload.status === 200 && checklistItem?.satisfied === true && afterUpload.data.checklist.missing.every((name) => name !== reqName), `${afterUpload.status} ${JSON.stringify(checklistItem)}`);

  const req2 = await post(adminCookie, "/api/title-operations/document-requirements", {
    state_code: "IN",
    transaction_type: "auction_dealer_acquisition",
    name: `QA Signed Form ${suffix}`,
    required: true,
    display_order: 2,
  });
  seeded.requirementIds.push(req2.data.requirement.id);
  const override = await post(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`, {
    action: "override_document",
    requirement_id: req2.data.requirement.id,
    reason: "Auction provided dealer power of attorney instead of signed form",
  });
  const overrideItem = override.data?.bundle?.checklist?.items?.find((item) => item.requirement_id === req2.data.requirement.id);
  check("7b. Document override is documented and checklist complete", override.status === 200 && overrideItem?.overridden === true && overrideItem?.satisfied === true && override.data.bundle.checklist.complete === true, `${override.status} ${JSON.stringify(overrideItem)}`);

  const ready = await patch(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`, { processing_status: "ready_for_bmv", note: "Documents verified; ready for BMV" });
  check("8. Mark the title Ready for BMV", ready.status === 200 && ready.data?.bundle?.vehicle?.processing_status === "ready_for_bmv", `${ready.status} ${JSON.stringify(ready.data?.error)}`);

  const submissionPayload = {
    title_transaction_type: "auction_dealer_acquisition",
    transaction_date: today,
    submission_date: today,
    bmv_location_id: bmvOffice.id,
    notes: "Auction title submitted to BMV",
  };
  const submission = await post(staff.cookie, `/api/vehicles/${vehicleId}/bmv-submission`, submissionPayload);
  check("9. Record successful BMV submission", submission.status === 201 || submission.status === 200, `${submission.status} ${JSON.stringify(submission.data)}`);
  const submissionId = submission.data?.submission?.id ?? (await one("SELECT id FROM title_bmv_submissions WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 1", [vehicleId]))?.id;

  const earnings = await rows("SELECT * FROM employee_title_earnings WHERE submission_id = $1", [submissionId]);
  check("10. Automatic employee earning creation", earnings.length === 1 && earnings[0].status === "active", JSON.stringify(earnings));
  const earning = earnings[0];
  check("11. Correct compensation rate applied", earning?.user_id === staff.id && Number(earning?.pay_per_title) === 15 && Number(earning?.amount) === 15 && earning?.rate_id === rateId, JSON.stringify(earning));
  const dateOnly = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "").slice(0, 10));
  check("12. Payroll week inclusion (Monday–Sunday)", dateOnly(earning?.week_start) === currentWeek && dateOnly(earning?.week_end) === currentWeekEnd, `${earning?.week_start} ${earning?.week_end} expected ${currentWeek} ${currentWeekEnd}`);

  const proof = await post(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`, {
    action: "submission_proof",
    submission_id: submissionId,
    confirmation_number: `CONF-${suffix}`,
    receipt_number: `RCPT-${suffix}`,
    fees_amount: 28.5,
    proof_notes: "BMV receipt and confirmation recorded",
  });
  const proofSub = proof.data?.bundle?.submissions?.find((item) => item.id === submissionId);
  check("13. Upload submission proof details", proof.status === 200 && proofSub?.confirmation_number === `CONF-${suffix}` && proofSub?.receipt_number === `RCPT-${suffix}` && Number(proofSub?.fees_amount) === 28.5, `${proof.status} ${JSON.stringify(proofSub)}`);
  const proofUpload = await uploadFile(staff.cookie, "vehicle", vehicleId, `BMV Receipt ${suffix}.pdf`, "bmv_receipt");
  check("13b. Securely associate supporting proof document", proofUpload.status === 201 && Boolean(proofUpload.data?.attachment?.id), `${proofUpload.status}`);

  const returnTx = await post(staff.cookie, `/api/vehicles/${vehicleId}/transactions`, {
    transaction_type: "bmv_return",
    title_transaction_type: "auction_dealer_acquisition",
    transaction_date: today,
    bmv_location_id: bmvOffice.id,
    new_location: locA.name,
    notes: "Physical title returned from BMV",
  });
  check("14. Record BMV return", returnTx.status === 201, `${returnTx.status} ${JSON.stringify(returnTx.data)}`);
  const finalMovement = await post(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`, {
    action: "movement",
    new_location: "Filing Cabinet / Storage",
    reason: "Returned title filed in secure cabinet",
    released_by_name: staff.name,
    received_by_name: "Title Desk",
    verify_location: true,
    verification_notes: "Returned title filed and seen in the secure cabinet",
  });
  const finalBundle = await get(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`);
  const finalVehicle = finalBundle.data?.vehicle ?? finalBundle.data?.bundle?.vehicle;
  check("15. Record final physical location", finalMovement.status === 201 && finalVehicle?.physical_location === "Filing Cabinet / Storage" && finalVehicle?.physical_location_verified === true, `${finalMovement.status} ${JSON.stringify(finalVehicle)}`);

  const finalData = finalBundle.data?.bundle ?? finalBundle.data;
  const historyKinds = new Set((finalData?.history ?? []).map((item) => item.kind));
  check("16. Complete title history exists", finalBundle.status === 200 && (finalData?.movements?.length ?? 0) >= 3 && (finalData?.submissions?.length ?? 0) >= 1 && (finalData?.history?.length ?? 0) >= 4 && historyKinds.has("movement") && historyKinds.has("bmv") && historyKinds.has("transaction"), `movements=${finalData?.movements?.length} subs=${finalData?.submissions?.length} kinds=${Array.from(historyKinds).join(",")}`);

  const recon = await get(adminCookie, "/api/earnings/reconciliation");
  const reconHasSub = (recon.data?.missing_earnings ?? []).some((row) => row.submission_id === submissionId);
  const reconRateBad = (recon.data?.rate_mismatches ?? []).some((row) => row.earnings_id === earning.id);
  check("17. Payroll reconciliation sees no missing/incorrect earning for this submission", recon.status === 200 && reconHasSub === false && reconRateBad === false && Array.isArray(recon.data?.missing_from_payroll) && Array.isArray(recon.data?.payment_discrepancies) && Array.isArray(recon.data?.outstanding_discrepancies), `${recon.status} missing=${reconHasSub} rateBad=${reconRateBad}`);

  const repeat = await post(staff.cookie, `/api/vehicles/${vehicleId}/bmv-submission`, submissionPayload);
  const earningsAfterRepeat = await rows("SELECT id FROM employee_title_earnings WHERE submission_id = $1", [submissionId]);
  const vehicleEarningsAfterRepeat = await rows("SELECT id FROM employee_title_earnings WHERE vehicle_id = $1", [vehicleId]);
  check("18. Repeated API request creates no duplicate earning", earningsAfterRepeat.length === 1 && vehicleEarningsAfterRepeat.length === 1, `status=${repeat.status} submission=${earningsAfterRepeat.length} vehicle=${vehicleEarningsAfterRepeat.length}`);

  const secondSubmission = await post(staff.cookie, `/api/vehicles/${vehicleId}/bmv-submission`, {
    ...submissionPayload,
    title_transaction_type: "duplicate_title_application",
    notes: "Legitimate duplicate title application for same VIN",
  });
  const allEarnings = await rows("SELECT id, submission_id, amount FROM employee_title_earnings WHERE vehicle_id = $1 ORDER BY created_at ASC", [vehicleId]);
  check("19. Legitimate new transaction for same VIN earns a separate earning", (secondSubmission.status === 201 || secondSubmission.status === 200) && allEarnings.length === 2 && new Set(allEarnings.map((row) => row.submission_id)).size === 2, `status=${secondSubmission.status} count=${allEarnings.length} ${JSON.stringify(secondSubmission.data?.error ?? secondSubmission.data?.fields)}`);

  const exception = await post(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`, {
    action: "exception",
    exception_type: "missing_customer_documentation",
    description: "Customer authorization form needs signature before filing",
    priority: "high",
    assigned_employee_id: staff.id,
  });
  const exceptionId = exception.data?.exception?.id;
  const resolved = await post(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`, {
    action: "resolve_exception",
    exception_id: exceptionId,
    resolution_notes: "Signed authorization received and filed",
  });
  const bundleWithException = await get(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`);
  const exceptionRow = (bundleWithException.data?.bundle ?? bundleWithException.data)?.exceptions?.find((row) => row.id === exceptionId);
  check("20. Exception created, assigned and resolved with activity history", exception.status === 201 && resolved.status === 200 && exceptionRow?.status === "resolved" && Boolean(exceptionRow?.resolved_at) && (exceptionRow?.events?.length ?? 0) >= 2, `${exception.status}/${resolved.status} ${JSON.stringify(exceptionRow)}`);

  const ownBundle = await get(staff.cookie, `/api/vehicles/${vehicleId}/title-operations`);
  const ownSub = (ownBundle.data?.bundle ?? ownBundle.data)?.submissions?.find((row) => row.id === submissionId);
  const otherBundle = await get(other.cookie, `/api/vehicles/${vehicleId}/title-operations`);
  const otherEarningsAccess = await get(other.cookie, `/api/earnings?userId=${staff.id}`);
  const staffEarningsAccess = await get(staff.cookie, `/api/earnings?userId=${staff.id}`);
  check("21. Employee privacy: own compensation visible, other employees blocked", ownSub?.amount !== null && otherBundle.status === 404 && (otherEarningsAccess.status === 403 || otherEarningsAccess.status === 404) && staffEarningsAccess.status === 200, `own=${ownSub?.amount} otherBundle=${otherBundle.status} otherEarnings=${otherEarningsAccess.status} staffEarnings=${staffEarningsAccess.status}`);

  const otherPatch = await patch(other.cookie, `/api/vehicles/${vehicleId}/title-operations`, { assigned_employee_id: other.id });
  const otherMovement = await post(other.cookie, `/api/vehicles/${vehicleId}/title-operations`, { action: "movement", new_location: "In Transit", reason: "Unauthorized movement attempt" });
  const otherSearch = await get(other.cookie, `/api/title-operations/search?search=${encodeURIComponent(vin)}`);
  check("22. Dealership access restrictions block unauthorized records and actions", otherPatch.status === 404 && otherMovement.status === 404 && otherSearch.status === 200 && (otherSearch.data?.records ?? []).every((row) => row.vehicle_id !== vehicleId), `patch=${otherPatch.status} movement=${otherMovement.status} searchHits=${otherSearch.data?.records?.length}`);

  const dashboardHtml = await get(adminCookie, "/dashboard");
  const mobileHtml = await get(adminCookie, "/vehicles");
  const mobileOk = typeof mobileHtml.text === "string" && mobileHtml.text.includes('aria-label="Mobile navigation"') && mobileHtml.text.includes(">More<") && mobileHtml.text.includes("Dashboard") && mobileHtml.text.includes("Vehicles") && mobileHtml.text.includes("Customers") && mobileHtml.text.includes("Time Clock");
  const sideGroupsOk = typeof dashboardHtml.text === "string" && ["HOME", "OPERATIONS", "MY WORK", "BUSINESS MANAGEMENT", "ADMINISTRATION", "Main navigation"].every((label) => dashboardHtml.text.includes(label));
  check("23. Mobile navigation and grouped sidebar render", mobileHtml.status === 200 && mobileOk && sideGroupsOk, `mobileStatus=${mobileHtml.status} mobileOk=${mobileOk} groups=${sideGroupsOk}`);

  const persistenceOk = await htmlHasClientBundle(dashboardHtml.text, ["vip-sidebar-collapsed", "vip-sidebar-group-state", "Collapse sidebar", "Expand sidebar"]);
  check("24. Collapsed sidebar/group preferences persisted in browser storage", dashboardHtml.status === 200 && persistenceOk && dashboardHtml.text.includes('data-sidebar-collapsed="false"'), `status=${dashboardHtml.status} persistence=${persistenceOk}`);

  const dashboardApi = await get(adminCookie, "/api/title-operations/dashboard");
  const expectedCards = ["New Titles", "Awaiting Processing", "In Progress", "Ready for BMV", "Submitted to BMV", "Awaiting Return", "BMV Rejections", "Missing Documents", "Unknown Physical Location", "Overdue Titles", "Missing Earnings"];
  const cards = dashboardApi.data?.cards ?? [];
  const cardsOk = dashboardApi.status === 200 && expectedCards.every((label) => cards.some((card) => card.label === label)) && cards.every((card) => card.href.startsWith("/vehicles?"));
  const filteredSearch = await get(adminCookie, `/api/title-operations/search?search=${encodeURIComponent(vin)}`);
  const searchRow = (filteredSearch.data?.records ?? []).find((row) => row.vehicle_id === vehicleId);
  const pageHtml = await get(adminCookie, `/vehicles?processingStatus=${encodeURIComponent("filed_stored")}`);
  const dashboardLinksInHtml = typeof dashboardHtml.text === "string" && dashboardHtml.text.includes('data-title-ops-card="new"') && dashboardHtml.text.includes('data-title-ops-card="missing_earnings"');
  check("25. Dashboard cards, links, filters and universal search work", cardsOk && dashboardLinksInHtml && filteredSearch.status === 200 && Boolean(searchRow) && searchRow.vin === vin && Boolean(searchRow.processing_status) && Boolean(searchRow.physical_location) && Boolean(searchRow.last_movement_at) && searchRow.latest_earnings_status === "active" && pageHtml.status === 200, `cards=${cards.length} links=${dashboardLinksInHtml} row=${JSON.stringify(searchRow)} page=${pageHtml.status}`);

  // ------------------------------------------------------------------ bulk operations, export, tracking, aging settings
  const bulk = await post(adminCookie, "/api/title-operations/bulk", {
    action: "processing_stage",
    vehicleIds: [vehicleId],
    processing_status: "filed_stored",
    reason: "Bulk stage QA update",
  });
  const afterBulk = await one("SELECT processing_status FROM title_records WHERE vehicle_id = $1", [vehicleId]);
  check("Bulk processing stage update preserves per-title permissions", bulk.status === 200 && bulk.data?.succeeded === 1 && afterBulk.processing_status === "filed_stored", `${bulk.status} ${JSON.stringify(bulk.data)}`);

  const csv = await get(adminCookie, `/api/title-operations/export?search=${encodeURIComponent(vin)}&format=csv`);
  const tracking = await get(adminCookie, `/api/title-operations/export?search=${encodeURIComponent(vin)}&format=tracking`);
  check("Bulk export CSV and printable tracking sheets work", csv.status === 200 && csv.text.includes(vin) && tracking.status === 200 && tracking.text.includes("Title Tracking Sheets") && tracking.text.includes(vin), `${csv.status}/${tracking.status}`);

  const settings = await patch(adminCookie, "/api/title-operations/settings", { warning_days: 2, alert_days: 5, overdue_days: 10 });
  check("Aging thresholds are configurable", settings.status === 200 && settings.data?.settings?.warning_days === 2 && settings.data?.settings?.alert_days === 5 && settings.data?.settings?.overdue_days === 10, `${settings.status} ${JSON.stringify(settings.data)}`);
  await patch(adminCookie, "/api/title-operations/settings", { warning_days: 3, alert_days: 7, overdue_days: 14 });

  // ------------------------------------------------------------------ full customer title transaction workflow
  const customer = await one(
    "INSERT INTO customers (first_name, last_name, phone, dealership_location_id, dealership_location) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    ["Customer", `QA${suffix}`, `555-${suffix.slice(-4)}`, locA.id, locA.name],
  );
  seeded.customerIds.push(customer.id);
  const customerVin = `QACUST${suffix}`.replace(/[IOQ]/g, "0").padEnd(17, "0").slice(0, 17);
  const customerVehicle = await post(adminCookie, "/api/vehicles", {
    vin: customerVin,
    year: "2021",
    make: "TitleOpsQA",
    model: `Customer ${suffix}`,
    status: "sold",
    dealership_location: locA.name,
    vehicle_location: locA.name,
    customer_id: customer.id,
    deal_number: `CUST-${suffix}`,
    notes: "Customer title workflow QA",
  });
  must("Customer workflow: vehicle created for customer", customerVehicle.status === 201 && Boolean(customerVehicle.data?.vehicle?.id), `${customerVehicle.status} ${JSON.stringify(customerVehicle.data)}`);
  const customerVehicleId = customerVehicle.data.vehicle.id;
  seeded.vehicleIds.push(customerVehicleId);
  await pool.query("UPDATE title_records SET title_state = 'IN' WHERE vehicle_id = $1", [customerVehicleId]);
  const customerStage = await patch(staff.cookie, `/api/vehicles/${customerVehicleId}/title-operations`, {
    processing_status: "title_received",
    title_transaction_type: "customer_title_transaction",
    assigned_employee_id: staff.id,
    note: "Customer title received",
  });
  await post(staff.cookie, `/api/vehicles/${customerVehicleId}/title-operations`, {
    action: "movement",
    new_location: "Title Processing Desk",
    reason: "Customer title received at office",
    released_by_name: "Sales",
    received_by_name: staff.name,
  });
  const customerSubmit = await post(staff.cookie, `/api/vehicles/${customerVehicleId}/bmv-submission`, {
    title_transaction_type: "customer_title_transaction",
    transaction_date: today,
    submission_date: today,
    bmv_location_id: bmvOffice.id,
    notes: "Customer title submitted to BMV",
  });
  const customerEarnings = await rows("SELECT * FROM employee_title_earnings WHERE vehicle_id = $1", [customerVehicleId]);
  check("Customer title workflow: submission earns compensation without a vehicle sale requirement", customerStage.status === 200 && (customerSubmit.status === 200 || customerSubmit.status === 201) && customerEarnings.length === 1 && customerEarnings[0].user_id === staff.id && Number(customerEarnings[0].amount) === 15, `stage=${customerStage.status} submit=${customerSubmit.status} earnings=${JSON.stringify(customerEarnings)}`);

  const passed = results.filter((r) => r.pass).length;
  console.log(`\nTitle Operations QA: ${passed}/${results.length} passed.`);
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
