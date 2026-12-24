/**
 * End-to-end QA for the centralized BMV Location Directory and BMV fields on
 * title activities, BMV workflows, filters, weekly summaries and reports.
 * Requires the app on BASE_URL and the migrated QA PostgreSQL DATABASE_URL.
 * All QA records use a unique suffix and are removed at the end.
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
  officeIds: [],
  vehicleIds: [],
  templateIds: [],
  workflowIds: [],
  attachmentIds: [],
  revisionIds: [],
  reportIds: [],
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
    if (body instanceof FormData) {
      payload = body;
    } else if (isForm) {
      payload = body;
    } else {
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
  if (contentType.includes("application/json")) {
    data = await response.json().catch(() => null);
  } else {
    data = await response.text().catch(() => "");
  }
  return { status: response.status, ok: response.ok, data, headers: response.headers };
}

async function getPage(cookie, path) {
  const response = await request(cookie, "GET", path);
  return { status: response.status, html: typeof response.data === "string" ? response.data : "" };
}

async function getJson(cookie, path) {
  const response = await request(cookie, "GET", path);
  return { status: response.status, data: response.data };
}

function businessToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function mondayOf(dateIso) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

async function cleanup() {
  const ids = (list) => [...new Set(list.filter((value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value)))];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // QA cleanup only: bypass immutability triggers for the exact rows created by this test.
    await client.query("SET LOCAL session_replication_role = replica");
    const workflowIds = ids(seeded.workflowIds);
    if (workflowIds.length > 0) {
      const reqs = await client.query(
        "SELECT id FROM bmv_workflow_requirements WHERE workflow_id = ANY($1::uuid[])",
        [workflowIds],
      );
      const reqIds = reqs.rows.map((row) => row.id);
      if (reqIds.length > 0) {
        await client.query(
          "DELETE FROM attachments WHERE entity_type = 'bmv_requirement' AND entity_id = ANY($1::uuid[])",
          [reqIds],
        );
      }
      await client.query("DELETE FROM bmv_workflows WHERE id = ANY($1::uuid[])", [workflowIds]);
    }
    if (seeded.templateIds.length > 0) {
      await client.query("DELETE FROM bmv_workflow_templates WHERE id = ANY($1::uuid[])", [ids(seeded.templateIds)]);
    }
    if (seeded.attachmentIds.length > 0) {
      await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [ids(seeded.attachmentIds)]);
    }
    if (seeded.revisionIds.length > 0) {
      const revisionIds = ids(seeded.revisionIds);
      await client.query("DELETE FROM weekly_report_review_flags WHERE revision_id = ANY($1::uuid[])", [revisionIds]);
      await client.query("DELETE FROM weekly_earnings_snapshots WHERE revision_id = ANY($1::uuid[])", [revisionIds]);
      await client.query("DELETE FROM weekly_report_revisions WHERE id = ANY($1::uuid[])", [revisionIds]);
    }
    if (seeded.reportIds.length > 0) {
      const reportIds = ids(seeded.reportIds);
      await client.query("DELETE FROM weekly_report_review_flags WHERE report_id = ANY($1::uuid[])", [reportIds]);
      await client.query("DELETE FROM weekly_reports WHERE id = ANY($1::uuid[])", [reportIds]);
    }
    const vehicleIds = ids(seeded.vehicleIds);
    if (vehicleIds.length > 0) {
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vehicleIds]);
    }
    if (seeded.officeIds.length > 0) {
      await client.query("DELETE FROM bmv_locations WHERE id = ANY($1::uuid[])", [ids(seeded.officeIds)]);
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
  must("QA admin, manager and staff users exist", Boolean(admin && manager && staff));
  const adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const managerCookie = await login(MANAGER_EMAIL, MANAGER_PASSWORD);
  const staffCookie = await login(STAFF_EMAIL, STAFF_PASSWORD);

  const locations = await pool.query(
    "SELECT id, name FROM locations WHERE active = true AND is_dealership = true AND name IN ('VIP Motors IN', 'VIP Motors OH')",
  );
  const loc = Object.fromEntries(locations.rows.map((row) => [row.name, row.id]));
  must("Dealership locations exist", Boolean(loc["VIP Motors IN"] && loc["VIP Motors OH"]));
  const inId = loc["VIP Motors IN"];

  const suffix = Date.now().toString(36).toUpperCase();
  const today = businessToday();
  const weekStart = mondayOf(today);
  const vinSuffix = suffix.replace(/[IOQ]/g, "X");
  const officeName = `Cincinnati BMV QA ${suffix}`;
  const officeAddress = "123 Test Ave";
  const officePhone = "513-555-0101";
  let nextVin = 1;

  async function seedVehicle(label) {
    const vin = `BMVQ${vinSuffix}${String(nextVin++).padStart(4, "0")}`.slice(0, 17);
    const row = await one(
      `INSERT INTO vehicles
         (vin, year, make, model, status, dealership_location, dealership_location_id, created_by)
       VALUES ($1, 2022, 'BMVQA', $2, 'in_inventory', 'VIP Motors IN', $3, $4)
       RETURNING id, vin`,
      [vin, label, inId, admin.id],
    );
    seeded.vehicleIds.push(row.id);
    await pool.query(
      `INSERT INTO title_records (vehicle_id, title_status, title_holder, title_location, title_location_id)
       VALUES ($1, 'in_house', 'VIP Motors', 'VIP Motors IN', $2)`,
      [row.id, inId],
    );
    return row;
  }

  // ---------------------------------------------------------------- 1: add offices via shared API (admin-managed directory)
  const staffOfficeDenied = await request(staffCookie, "POST", "/api/bmv-locations", {
    name: `Forbidden ${officeName}`,
    state: "OH",
  });
  check("Staff cannot add shared BMV offices (admin-managed directory)", staffOfficeDenied.status === 403, `status ${staffOfficeDenied.status}`);
  const officeARes = await request(adminCookie, "POST", "/api/bmv-locations", {
    name: `  ${officeName}  `,
    state: "OH",
    street_address: officeAddress,
    city: "Cincinnati",
    zip: "45202",
    phone: officePhone,
    notes: `QA office ${suffix}`,
    active: true,
  });
  must(
    "1. Admin adds a new BMV office inline to the shared directory",
    officeARes.status === 201 && officeARes.data?.created === true && officeARes.data?.location?.id,
    JSON.stringify(officeARes.data).slice(0, 300),
  );
  const officeA = officeARes.data.location;
  seeded.officeIds.push(officeA.id);
  check(
    "New BMV office saves name, state, street, city, ZIP, phone, notes and active status",
    officeA.name === officeName &&
      officeA.state === "OH" &&
      officeA.street_address === officeAddress &&
      officeA.city === "Cincinnati" &&
      officeA.zip === "45202" &&
      officeA.phone === officePhone &&
      officeA.notes === `QA office ${suffix}` &&
      officeA.active === true,
    JSON.stringify(officeA),
  );

  const duplicateName = await request(adminCookie, "POST", "/api/bmv-locations", {
    name: `cincinnati-bmv qa ${suffix.toLowerCase()}`,
    state: "OH",
    street_address: "77 Different Way",
    city: "Cincinnati",
    zip: "45299",
    phone: "513-555-9998",
  });
  check(
    "Duplicate normalized office name in the same state reuses the existing office",
    duplicateName.status === 200 && duplicateName.data?.created === false && duplicateName.data?.location?.id === officeA.id,
    `status ${duplicateName.status} ${JSON.stringify(duplicateName.data).slice(0, 240)}`,
  );
  const duplicateAddress = await request(adminCookie, "POST", "/api/bmv-locations", {
    name: `Address Twin QA ${suffix}`,
    state: "OH",
    street_address: "123 TEST AVE.",
    city: "CINCINNATI",
    zip: "45202",
    phone: "513-555-0000",
  });
  check(
    "Duplicate normalized address in the same state reuses the existing office",
    duplicateAddress.status === 200 && duplicateAddress.data?.created === false && duplicateAddress.data?.location?.id === officeA.id,
    `status ${duplicateAddress.status} ${JSON.stringify(duplicateAddress.data).slice(0, 240)}`,
  );

  const officeBRes = await request(adminCookie, "POST", "/api/bmv-locations", {
    name: `Indianapolis Return BMV QA ${suffix}`,
    state: "IN",
    street_address: "456 Return Rd",
    city: "Indianapolis",
    zip: "46204",
    phone: "317-555-0102",
    notes: "Return office QA",
  });
  must(
    "Add second BMV office for BMV return",
    officeBRes.status === 201 && officeBRes.data?.location?.id,
    JSON.stringify(officeBRes.data).slice(0, 300),
  );
  const officeB = officeBRes.data.location;
  seeded.officeIds.push(officeB.id);

  const officeCRes = await request(adminCookie, "POST", "/api/bmv-locations", {
    name: officeName,
    state: "IN",
    street_address: "789 Unused Rd",
    city: "Indianapolis",
    zip: "46299",
    phone: "317-555-0199",
    notes: "Same name allowed in a different state; no activity references",
  });
  must(
    "Duplicate check is per state: same office name is allowed in a different state",
    officeCRes.status === 201 && officeCRes.data?.created === true && officeCRes.data.location.id !== officeA.id,
    JSON.stringify(officeCRes.data).slice(0, 300),
  );
  const officeC = officeCRes.data.location;
  seeded.officeIds.push(officeC.id);

  // ---------------------------------------------------------------- 5: search by city, ZIP and state
  const citySearch = await getJson(staffCookie, "/api/bmv-locations?search=Indianapolis");
  check(
    "5. Directory search finds offices by city",
    citySearch.status === 200 &&
      citySearch.data.locations.some((row) => row.id === officeB.id) &&
      citySearch.data.locations.some((row) => row.id === officeC.id) &&
      !citySearch.data.locations.some((row) => row.id === officeA.id),
    JSON.stringify(citySearch.data?.locations?.map((row) => row.name)),
  );
  const zipSearch = await getJson(staffCookie, "/api/bmv-locations?search=45202");
  check(
    "5. Directory search finds the office by ZIP code",
    zipSearch.status === 200 &&
      zipSearch.data.locations.some((row) => row.id === officeA.id) &&
      !zipSearch.data.locations.some((row) => row.id === officeB.id),
    JSON.stringify(zipSearch.data?.locations?.map((row) => row.zip)),
  );
  const stateSearch = await getJson(staffCookie, "/api/bmv-locations?search=OH");
  check(
    "5. Directory search finds the office by state code",
    stateSearch.status === 200 && stateSearch.data.locations.some((row) => row.id === officeA.id),
    JSON.stringify(stateSearch.data?.locations?.map((row) => row.state)),
  );
  const combinedState = await getJson(staffCookie, "/api/bmv-locations?state=IN");
  check(
    "Directory API supports state filter for pickers",
    combinedState.status === 200 && combinedState.data.locations.every((row) => row.state === "IN") && combinedState.data.locations.length >= 2,
    JSON.stringify(combinedState.data?.locations?.map((row) => row.state)),
  );

  // ---------------------------------------------------------------- permissions
  const staffEdit = await request(staffCookie, "PATCH", `/api/bmv-locations/${officeA.id}`, { ...officeA, phone: "000" });
  check("Staff cannot edit BMV directory offices", staffEdit.status === 403, `status ${staffEdit.status}`);
  const managerEdit = await request(managerCookie, "PATCH", `/api/bmv-locations/${officeA.id}`, { ...officeA, phone: "000" });
  check("Managers cannot edit BMV directory offices", managerEdit.status === 403, `status ${managerEdit.status}`);
  const staffUsage = await getJson(staffCookie, `/api/bmv-locations/${officeA.id}`);
  check("Staff cannot open directory usage review API", staffUsage.status === 403, `status ${staffUsage.status}`);
  const staffDirectoryPage = await getPage(staffCookie, "/settings/bmv-locations");
  check(
    "BMV directory management page redirects non-admin users",
    [302, 303, 307, 308].includes(staffDirectoryPage.status),
    `status ${staffDirectoryPage.status}`,
  );
  const staffDashboard = await getPage(staffCookie, "/dashboard");
  check(
    "BMV Locations admin nav link is hidden for staff",
    staffDashboard.status === 200 && !staffDashboard.html.includes('href="/settings/bmv-locations"'),
    `status ${staffDashboard.status}`,
  );

  // ---------------------------------------------------------------- seed vehicles and title records
  const vehicleA = await seedVehicle(`Main ${suffix}`);
  const vehicleB = await seedVehicle(`Return ${suffix}`);
  const vehicleC = await seedVehicle(`Transfer ${suffix}`);
  must("Seeded QA vehicles with title records", Boolean(vehicleA.id && vehicleB.id && vehicleC.id));

  // ---------------------------------------------------------------- 2: BMV Location required/applied to every BMV activity type
  const bmvTypes = [
    "bmv_submission",
    "customer_title_transfer",
    "title_registration",
    "title_correction",
    "duplicate_title_application",
    "repossession_title_processing",
    "bmv_return",
    "other_bmv",
  ];
  for (const type of bmvTypes) {
    const path = type === "bmv_submission" ? "bmv-submission" : "transactions";
    const missing = await request(adminCookie, "POST", `/api/vehicles/${vehicleA.id}/${path}`, {
      transaction_type: type,
      transaction_date: today,
      notes: `Missing BMV check ${type}`,
    });
    check(
      `BMV Office is required for ${type}`,
      missing.status === 400 && Boolean(missing.data?.fields?.bmv_location_id),
      `status ${missing.status} ${JSON.stringify(missing.data).slice(0, 200)}`,
    );
  }
  const nonBmv = await request(adminCookie, "POST", `/api/vehicles/${vehicleA.id}/transactions`, {
    transaction_type: "other",
    transaction_date: today,
    notes: `Non-BMV activity ${suffix}`,
  });
  check(
    "Non-BMV activities do not require a BMV location",
    nonBmv.status === 201 && nonBmv.data?.transaction?.bmv_location_id === null,
    `status ${nonBmv.status} ${JSON.stringify(nonBmv.data).slice(0, 240)}`,
  );

  // ---------------------------------------------------------------- full BMV submission on vehicle A
  const receiptNumber = `RCPT-${suffix}`;
  const trackingNumber = `TRK-${suffix}`;
  const submissionRes = await request(adminCookie, "POST", `/api/vehicles/${vehicleA.id}/bmv-submission`, {
    title_transaction_type: "customer_title_transaction",
    transaction_date: today,
    bmv_location_id: officeA.id,
    submission_date: today,
    return_date: null,
    receipt_number: receiptNumber,
    tracking_number: trackingNumber,
    given_by: "QA Submitter",
    received_by: "BMV Clerk",
    new_holder: "BMV",
    new_location: "BMV",
    notes: `BMV submission full fields ${suffix}`,
  });
  must(
    "2. Select and save the new BMV office on a Title Management BMV Submission",
    submissionRes.status === 201 && submissionRes.data?.transaction?.id,
    JSON.stringify(submissionRes.data).slice(0, 400),
  );
  const submissionTx = submissionRes.data.transaction;
  check(
    "Saved submission stores directory relationship, historical snapshot and all BMV fields",
    submissionTx.bmv_location_id === officeA.id &&
      submissionTx.bmv_location_name === officeName &&
      submissionTx.bmv_location_street_address === officeAddress &&
      submissionTx.bmv_location_city === "Cincinnati" &&
      submissionTx.bmv_location_state === "OH" &&
      submissionTx.bmv_location_zip === "45202" &&
      submissionTx.bmv_location_phone === officePhone &&
      submissionTx.submission_date === today &&
      submissionTx.receipt_number === receiptNumber &&
      submissionTx.tracking_number === trackingNumber &&
      submissionTx.given_by === "QA Submitter" &&
      submissionTx.received_by === "BMV Clerk" &&
      submissionTx.notes === `BMV submission full fields ${suffix}`,
    JSON.stringify(submissionTx),
  );

  // Document attachment on the title activity
  const attachForm = new FormData();
  attachForm.set("entityType", "title_transaction");
  attachForm.set("entityId", submissionTx.id);
  attachForm.set("category", "bmv_receipt");
  attachForm.set("file", new File([Buffer.from("%PDF-1.4\n% BMV location QA\n%%EOF\n")], `bmv-receipt-${suffix}.pdf`, { type: "application/pdf" }));
  const attachRes = await request(adminCookie, "POST", "/api/attachments", attachForm);
  if (attachRes.status === 201 || attachRes.status === 200) {
    if (attachRes.data?.attachment?.id) seeded.attachmentIds.push(attachRes.data.attachment.id);
  }
  check(
    "Document attachment can be saved on a BMV title activity",
    (attachRes.status === 201 || attachRes.status === 200) && Boolean(attachRes.data?.attachment?.id),
    `status ${attachRes.status} ${JSON.stringify(attachRes.data).slice(0, 240)}`,
  );
  const attachmentId = attachRes.data?.attachment?.id;

  // Additional relevant BMV activity types save the same office
  for (const type of ["title_registration", "duplicate_title_application", "repossession_title_processing", "other_bmv"]) {
    const res = await request(adminCookie, "POST", `/api/vehicles/${vehicleA.id}/transactions`, {
      transaction_type: type,
      transaction_date: today,
      bmv_location_id: officeA.id,
      submission_date: today,
      receipt_number: `RCPT-${type}-${suffix}`,
      notes: `${type} QA ${suffix}`,
    });
    check(
      `${type} saves the selected BMV office and snapshot`,
      res.status === 201 &&
        res.data?.transaction?.bmv_location_id === officeA.id &&
        res.data?.transaction?.bmv_location_name === officeName,
      `status ${res.status} ${JSON.stringify(res.data).slice(0, 240)}`,
    );
  }

  const correctionRes = await request(adminCookie, "POST", `/api/vehicles/${vehicleA.id}/transactions`, {
    transaction_type: "title_correction",
    transaction_date: today,
    bmv_location_id: officeA.id,
    submission_date: today,
    return_date: today,
    receipt_number: `RCPT-CORR-${suffix}`,
    tracking_number: `TRK-CORR-${suffix}`,
    given_by: "Correction Submitter",
    received_by: "Correction Receiver",
    notes: `Title correction QA ${suffix}`,
  });
  check(
    "Title Correction saves BMV office plus submission date, return date, receipt, tracking, submitted by and received by",
    correctionRes.status === 201 &&
      correctionRes.data?.transaction?.bmv_location_id === officeA.id &&
      correctionRes.data?.transaction?.submission_date === today &&
      correctionRes.data?.transaction?.return_date === today &&
      correctionRes.data?.transaction?.receipt_number === `RCPT-CORR-${suffix}` &&
      correctionRes.data?.transaction?.tracking_number === `TRK-CORR-${suffix}` &&
      correctionRes.data?.transaction?.given_by === "Correction Submitter" &&
      correctionRes.data?.transaction?.received_by === "Correction Receiver",
    JSON.stringify(correctionRes.data).slice(0, 300),
  );
  const titleAfterHistoryOnly = await one(
    "SELECT t.title_status, t.title_holder, t.title_location FROM title_records t JOIN vehicles v ON v.id = t.vehicle_id WHERE v.id = $1",
    [vehicleA.id],
  );
  check(
    "History-only BMV activities do not overwrite the current title holder or location",
    titleAfterHistoryOnly.title_status === "at_bmv" &&
      titleAfterHistoryOnly.title_holder === "BMV" &&
      titleAfterHistoryOnly.title_location === "BMV",
    JSON.stringify(titleAfterHistoryOnly),
  );

  // Title Transfer activity type on vehicle C (BMV required and saved)
  const transferRes = await request(adminCookie, "POST", `/api/vehicles/${vehicleC.id}/transactions`, {
    transaction_type: "customer_title_transfer",
    transaction_date: today,
    bmv_location_id: officeA.id,
    submission_date: today,
    submission_reference: `XFER-${suffix}`,
    destination_state: "OH",
    given_by: "QA Submitter",
    notes: `Title transfer QA ${suffix}`,
  });
  check(
    "Title Transfer (customer title transfer) saves the selected BMV office separately from title holder/location",
    transferRes.status === 201 &&
      transferRes.data?.transaction?.bmv_location_id === officeA.id &&
      transferRes.data?.transaction?.bmv_location_name === officeName &&
      transferRes.data?.transaction?.new_holder === "Customer" &&
      transferRes.data?.transaction?.new_location === "Customer",
    JSON.stringify(transferRes.data).slice(0, 300),
  );

  // ---------------------------------------------------------------- BMV submission then BMV return on vehicle B
  const returnVehicleSubmission = await request(adminCookie, "POST", `/api/vehicles/${vehicleB.id}/bmv-submission`, {
    title_transaction_type: "auction_dealer_acquisition",
    transaction_date: today,
    bmv_location_id: officeA.id,
    submission_date: today,
    receipt_number: `SUB-B-${suffix}`,
    given_by: "QA Submitter",
    received_by: "BMV Clerk A",
    new_holder: "BMV",
    new_location: "BMV",
    notes: `Vehicle B original submission at ${officeName}`,
  });
  must(
    "Vehicle B BMV submission saved at office A",
    returnVehicleSubmission.status === 201 && returnVehicleSubmission.data?.transaction?.id,
    JSON.stringify(returnVehicleSubmission.data).slice(0, 300),
  );
  const vehicleBSubmission = returnVehicleSubmission.data.transaction;

  const returnRes = await request(adminCookie, "POST", `/api/vehicles/${vehicleB.id}/transactions`, {
    transaction_type: "bmv_return",
    transaction_date: today,
    bmv_location_id: officeB.id,
    return_date: today,
    receipt_number: `RET-B-${suffix}`,
    tracking_number: `RET-TRK-${suffix}`,
    given_by: "BMV Return Clerk",
    received_by: "QA Receiver",
    new_holder: "VIP Motors",
    new_location: "VIP Motors IN",
    notes: `Vehicle B returned from ${officeB.name}`,
  });
  must(
    "Record a BMV return with a different handling BMV office",
    returnRes.status === 201 && returnRes.data?.transaction?.id,
    JSON.stringify(returnRes.data).slice(0, 300),
  );
  const returnTx = returnRes.data.transaction;
  check(
    "BMV return saves its own office, return date and full details without replacing title location with BMV office",
    returnTx.bmv_location_id === officeB.id &&
      returnTx.bmv_location_name === officeB.name &&
      returnTx.return_date === today &&
      returnTx.receipt_number === `RET-B-${suffix}` &&
      returnTx.new_location === "VIP Motors IN",
    JSON.stringify(returnTx),
  );

  const vehicleBTransactions = await getJson(adminCookie, `/api/vehicles/${vehicleB.id}/transactions`);
  const reopenedSubmission = vehicleBTransactions.data?.transactions?.find((row) => row.id === vehicleBSubmission.id);
  check(
    "Reopening the vehicle history keeps the original submission office on the historical submission record",
    reopenedSubmission?.bmv_location_id === officeA.id &&
      reopenedSubmission?.bmv_location_name === officeName &&
      reopenedSubmission?.bmv_location_street_address === officeAddress &&
      reopenedSubmission?.bmv_location_phone === officePhone &&
      reopenedSubmission?.receipt_number === `SUB-B-${suffix}`,
    JSON.stringify(reopenedSubmission),
  );

  // ---------------------------------------------------------------- workflow start using same directory office
  const templateRes = await request(adminCookie, "POST", "/api/bmv/templates", {
    state_code: "OH",
    name: `BMV Location QA Template ${suffix}`,
    transaction_type: "Repossession Title",
    description: "QA template for BMV location directory integration",
    instructions: "QA",
    active: true,
    requirements: [{ name: "Title Document", description: "QA", required: true, instructions: "QA", display_order: 1 }],
  });
  must(
    "Admin created QA Ohio workflow template",
    templateRes.status === 201 && templateRes.data?.template?.id,
    JSON.stringify(templateRes.data).slice(0, 300),
  );
  const template = templateRes.data.template;
  seeded.templateIds.push(template.id);

  const workflowRes = await request(adminCookie, "POST", "/api/bmv/workflows", {
    state_code: "OH",
    template_id: template.id,
    vehicle_id: vehicleA.id,
    bmv_location_id: officeA.id,
    start_date: today,
  });
  must(
    "3. Select the same BMV office in a BMV Document Center workflow",
    workflowRes.status === 201 && workflowRes.data?.workflow?.id,
    JSON.stringify(workflowRes.data).slice(0, 400),
  );
  const workflowId = workflowRes.data.workflow.id;
  seeded.workflowIds.push(workflowId);
  const workflowDetailBefore = await getJson(adminCookie, `/api/bmv/workflows/${workflowId}`);
  const workflowBefore = workflowDetailBefore.data?.workflow;
  check(
    "4. Workflow and title activity reference the exact same shared BMV directory entry",
    workflowBefore?.bmv_location_id === officeA.id &&
      reopenedSubmission?.bmv_location_id === officeA.id &&
      submissionTx.bmv_location_id === officeA.id,
    JSON.stringify({
      workflow: workflowBefore?.bmv_location_id,
      titleActivity: submissionTx.bmv_location_id,
      workflowNumber: workflowBefore?.workflow_number,
    }),
  );
  check(
    "Workflow stores office name and address snapshot plus shows office in directory options",
    workflowBefore?.bmv_location_name === officeName &&
      workflowBefore?.bmv_location_street_address === officeAddress &&
      workflowBefore?.bmv_location_city === "Cincinnati" &&
      workflowBefore?.bmv_location_state === "OH" &&
      workflowBefore?.bmv_location_zip === "45202" &&
      workflowBefore?.bmv_location_phone === officePhone &&
      workflowDetailBefore.data?.bmv_locations?.some((row) => row.id === officeA.id),
    JSON.stringify(workflowBefore),
  );

  // ---------------------------------------------------------------- 4 & display in history / details pages
  const vehicleAPage = await getPage(adminCookie, `/vehicles/${vehicleA.id}`);
  check(
    "Vehicle Title Management and Title Activity History display BMV office, address, phone and all BMV fields",
    vehicleAPage.status === 200 &&
      vehicleAPage.html.includes(officeName) &&
      vehicleAPage.html.includes(officeAddress) &&
      vehicleAPage.html.includes("Cincinnati, OH") &&
      vehicleAPage.html.includes(officePhone) &&
      vehicleAPage.html.includes(receiptNumber) &&
      vehicleAPage.html.includes(trackingNumber) &&
      vehicleAPage.html.includes("QA Submitter") &&
      vehicleAPage.html.includes("BMV Clerk") &&
      vehicleAPage.html.includes(`BMV submission full fields ${suffix}`) &&
      vehicleAPage.html.includes(`bmv-receipt-${suffix}.pdf`) &&
      (!attachmentId || vehicleAPage.html.includes(`/api/attachments/${attachmentId}/file`)),
    `status ${vehicleAPage.status}`,
  );

  const workflowPage = await getPage(adminCookie, `/bmv-documents/workflows/${workflowId}`);
  check(
    "BMV Document Center workflow details display the BMV office and full saved address",
    workflowPage.status === 200 &&
      workflowPage.html.includes(officeName) &&
      workflowPage.html.includes(officeAddress) &&
      workflowPage.html.includes("Cincinnati, OH") &&
      workflowPage.html.includes(officePhone),
    `status ${workflowPage.status}`,
  );

  // ---------------------------------------------------------------- 6: admin edits contact information
  const updatedName = `Cincinnati BMV Updated ${suffix}`;
  const updatedStreet = "999 Updated Blvd";
  const updatedPhone = "513-555-9999";
  const editRes = await request(adminCookie, "PATCH", `/api/bmv-locations/${officeA.id}`, {
    name: updatedName,
    state: "OH",
    street_address: updatedStreet,
    city: "Cincinnati",
    zip: "45203",
    phone: updatedPhone,
    notes: `Updated QA office ${suffix}`,
    active: true,
  });
  check(
    "6. Admin edits the BMV office name, address, ZIP and phone",
    editRes.status === 200 &&
      editRes.data?.location?.name === updatedName &&
      editRes.data?.location?.street_address === updatedStreet &&
      editRes.data?.location?.zip === "45203" &&
      editRes.data?.location?.phone === updatedPhone,
    `status ${editRes.status} ${JSON.stringify(editRes.data).slice(0, 240)}`,
  );

  // ---------------------------------------------------------------- 7: historical snapshots unchanged
  const vehicleBAfterEdit = await getJson(adminCookie, `/api/vehicles/${vehicleB.id}/transactions`);
  const submissionAfterEdit = vehicleBAfterEdit.data?.transactions?.find((row) => row.id === vehicleBSubmission.id);
  const returnAfterEdit = vehicleBAfterEdit.data?.transactions?.find((row) => row.id === returnTx.id);
  check(
    "7. Editing directory contact information does not rewrite historical title transaction snapshots",
    submissionAfterEdit?.bmv_location_id === officeA.id &&
      submissionAfterEdit?.bmv_location_name === officeName &&
      submissionAfterEdit?.bmv_location_street_address === officeAddress &&
      submissionAfterEdit?.bmv_location_zip === "45202" &&
      submissionAfterEdit?.bmv_location_phone === officePhone &&
      returnAfterEdit?.bmv_location_name === officeB.name,
    JSON.stringify({ submissionAfterEdit, returnAfterEdit }),
  );
  const workflowAfterEdit = await getJson(adminCookie, `/api/bmv/workflows/${workflowId}`);
  check(
    "7. Editing directory contact information does not rewrite workflow snapshots",
    workflowAfterEdit.data?.workflow?.bmv_location_id === officeA.id &&
      workflowAfterEdit.data?.workflow?.bmv_location_name === officeName &&
      workflowAfterEdit.data?.workflow?.bmv_location_street_address === officeAddress &&
      workflowAfterEdit.data?.workflow?.bmv_location_phone === officePhone &&
      workflowAfterEdit.data?.workflow?.bmv_location_city === "Cincinnati" &&
      workflowAfterEdit.data?.workflow?.bmv_location_zip === "45202",
    JSON.stringify(workflowAfterEdit.data?.workflow),
  );
  const vehicleBAfterEditPage = await getPage(adminCookie, `/vehicles/${vehicleB.id}`);
  check(
    "Historical title history page keeps the original office snapshot visible after directory edit",
    vehicleBAfterEditPage.status === 200 &&
      vehicleBAfterEditPage.html.includes(officeName) &&
      vehicleBAfterEditPage.html.includes(officeAddress) &&
      vehicleBAfterEditPage.html.includes(officePhone),
    `status ${vehicleBAfterEditPage.status}`,
  );
  const workflowAfterEditPage = await getPage(adminCookie, `/bmv-documents/workflows/${workflowId}`);
  check(
    "Historical workflow detail page keeps the original office snapshot visible after directory edit",
    workflowAfterEditPage.status === 200 &&
      workflowAfterEditPage.html.includes(officeName) &&
      workflowAfterEditPage.html.includes(officeAddress) &&
      workflowAfterEditPage.html.includes(officePhone),
    `status ${workflowAfterEditPage.status}`,
  );
  const directoryAfterEdit = await getJson(adminCookie, "/api/bmv-locations?search=45203");
  check(
    "Directory reflects the updated contact information for new selections",
    directoryAfterEdit.status === 200 &&
      directoryAfterEdit.data.locations.some(
        (row) => row.id === officeA.id && row.name === updatedName && row.street_address === updatedStreet,
      ),
    JSON.stringify(directoryAfterEdit.data?.locations),
  );

  // ---------------------------------------------------------------- 7: filters in title history, workflows, dashboard
  // Strip streamed client props so VIN checks only inspect rendered title records
  // (the always-present vehicle bulk selector lists every vehicle in its props).
  const renderOnly = (html) => String(html).replace(/<script[\s\S]*?<\/script>/g, "");
  const titleHistoryA = await getPage(adminCookie, `/vehicles?view=title_records&bmvLocationId=${officeA.id}`);
  const titleHistoryB = await getPage(adminCookie, `/vehicles?view=title_records&bmvLocationId=${officeB.id}`);
  const titleHistoryC = await getPage(adminCookie, `/vehicles?view=title_records&bmvLocationId=${officeC.id}`);
  const titleHistoryAHtml = renderOnly(titleHistoryA.html);
  const titleHistoryBHtml = renderOnly(titleHistoryB.html);
  const titleHistoryCHtml = renderOnly(titleHistoryC.html);
  check(
    "Title History filters by BMV office (office A matches A records, office B only B, unused office none)",
    titleHistoryA.status === 200 &&
      titleHistoryAHtml.includes(vehicleA.vin) &&
      titleHistoryAHtml.includes(vehicleB.vin) &&
      titleHistoryB.status === 200 &&
      titleHistoryBHtml.includes(vehicleB.vin) &&
      !titleHistoryBHtml.includes(vehicleA.vin) &&
      titleHistoryC.status === 200 &&
      !titleHistoryCHtml.includes(vehicleA.vin) &&
      !titleHistoryCHtml.includes(vehicleB.vin) &&
      titleHistoryAHtml.includes("BMV office") &&
      titleHistoryAHtml.includes(updatedName),
    `statuses ${titleHistoryA.status}/${titleHistoryB.status}/${titleHistoryC.status}`,
  );

  const workflowFilterA = await getJson(adminCookie, `/api/bmv/workflows?state=OH&bmvLocationId=${officeA.id}`);
  const workflowFilterC = await getJson(adminCookie, `/api/bmv/workflows?state=OH&bmvLocationId=${officeC.id}`);
  check(
    "Active Workflows API filters by BMV office",
    workflowFilterA.status === 200 &&
      workflowFilterA.data.workflows.some((row) => row.id === workflowId) &&
      workflowFilterC.status === 200 &&
      !workflowFilterC.data.workflows.some((row) => row.id === workflowId),
    JSON.stringify({ a: workflowFilterA.data?.workflows?.map((row) => row.id), c: workflowFilterC.data?.workflows?.map((row) => row.id) }),
  );
  const workflowPageA = await getPage(adminCookie, `/bmv-documents/workflows?state=OH&bmvLocationId=${officeA.id}`);
  const workflowPageC = await getPage(adminCookie, `/bmv-documents/workflows?state=OH&bmvLocationId=${officeC.id}`);
  check(
    "Active Workflows page filters by BMV office and shows office names",
    workflowPageA.status === 200 &&
      workflowPageA.html.includes(template.name) &&
      workflowPageA.html.includes(officeName) &&
      workflowPageC.status === 200 &&
      !workflowPageC.html.includes(template.name),
    `statuses ${workflowPageA.status}/${workflowPageC.status}`,
  );
  const dashboardFiltered = await getPage(adminCookie, `/bmv-documents?state=OH&bmvLocationId=${officeA.id}`);
  check(
    "BMV Document Center accepts and shows the BMV office filter",
    dashboardFiltered.status === 200 &&
      dashboardFiltered.html.includes("Filter by BMV office") &&
      dashboardFiltered.html.includes(updatedName) &&
      dashboardFiltered.html.includes(`bmvLocationId=${officeA.id}`),
    `status ${dashboardFiltered.status}`,
  );

  // Usage review API
  const usage = await getJson(adminCookie, `/api/bmv-locations/${officeA.id}`);
  check(
    "Admin directory usage review lists referencing title transactions and workflows",
    usage.status === 200 &&
      usage.data?.title_transaction_count >= 4 &&
      usage.data?.workflow_count >= 1 &&
      usage.data?.title_transactions?.some((row) => row.vehicle_id === vehicleA.id) &&
      usage.data?.workflows?.some((row) => row.id === workflowId) &&
      usage.data?.title_transactions?.some((row) => row.bmv_location_name_snapshot === officeName),
    JSON.stringify({ count: usage.data?.title_transaction_count, workflows: usage.data?.workflow_count }).slice(0, 240),
  );

  // ---------------------------------------------------------------- weekly summary and reports
  const weeklyAll = await getJson(adminCookie, `/api/weekly-summary?week=${weekStart}&userId=${admin.id}`);
  const weeklyA = await getJson(
    adminCookie,
    `/api/weekly-summary?week=${weekStart}&userId=${admin.id}&bmvLocationId=${officeA.id}`,
  );
  const weeklyB = await getJson(
    adminCookie,
    `/api/weekly-summary?week=${weekStart}&userId=${admin.id}&bmvLocationId=${officeB.id}`,
  );
  const weeklyC = await getJson(
    adminCookie,
    `/api/weekly-summary?week=${weekStart}&userId=${admin.id}&bmvLocationId=${officeC.id}`,
  );
  check(
    "Weekly Summary API filters title activities by BMV office and includes office snapshots",
    weeklyAll.status === 200 &&
      weeklyA.status === 200 &&
      weeklyB.status === 200 &&
      weeklyC.status === 200 &&
      weeklyAll.data.report.titles.activities.length > weeklyA.data.report.titles.activities.length &&
      weeklyA.data.report.titles.activities.length > 0 &&
      weeklyA.data.report.titles.activities.every((row) => row.bmv_location_id === officeA.id) &&
      weeklyA.data.report.titles.activities.some(
        (row) => row.bmv_location_name === officeName && row.bmv_location_street_address === officeAddress,
      ) &&
      weeklyB.data.report.titles.activities.length > 0 &&
      weeklyB.data.report.titles.activities.every((row) => row.bmv_location_id === officeB.id) &&
      weeklyC.data.report.titles.activities.length === 0,
    `all ${weeklyAll.data?.report?.titles?.activities?.length}, A ${weeklyA.data?.report?.titles?.activities?.length}, B ${weeklyB.data?.report?.titles?.activities?.length}, C ${weeklyC.data?.report?.titles?.activities?.length}`,
  );

  const weeklyPageA = await getPage(
    adminCookie,
    `/weekly-summary?week=${weekStart}&userId=${admin.id}&bmvLocationId=${officeA.id}`,
  );
  check(
    "Weekly Summary page filters to BMV office, shows the office in activities and disables full-report submission",
    weeklyPageA.status === 200 &&
      weeklyPageA.html.includes("BMV office view") &&
      weeklyPageA.html.includes(officeName) &&
      weeklyPageA.html.includes("Title activities are filtered to") &&
      weeklyPageA.html.includes("Weekly report submission uses All Locations and All BMV offices.") &&
      weeklyPageA.html.includes(`bmvLocationId=${officeA.id}`) &&
      !weeklyPageA.html.includes(`RET-B-${suffix}`),
    `status ${weeklyPageA.status}`,
  );

  const exportRes = await fetch(
    `${BASE_URL}/api/weekly-summary/export?format=xlsx&week=${weekStart}&userId=${admin.id}&bmvLocationId=${officeA.id}`,
    { headers: { Cookie: adminCookie }, cache: "no-store" },
  );
  let exportWorkbook = null;
  if (exportRes.ok) {
    exportWorkbook = new ExcelJS.Workbook();
    await exportWorkbook.xlsx.load(Buffer.from(await exportRes.arrayBuffer()));
  }
  const activitySheet = exportWorkbook?.getWorksheet("Title Activity");
  const exportRows = [];
  activitySheet?.eachRow((row) => exportRows.push(row.values));
  check(
    "Weekly Excel export shows BMV office columns and only the filtered office",
    exportRes.ok &&
      Boolean(activitySheet) &&
      activitySheet.getRow(1).values.includes("BMV Office") &&
      activitySheet.getRow(1).values.includes("BMV Office Address") &&
      exportRows.some((row) => row.some((cell) => String(cell ?? "").includes(officeName))) &&
      !exportRows.some((row) => row.some((cell) => String(cell ?? "").includes(`RET-B-${suffix}`))),
    `status ${exportRes.status}`,
  );

  const submitRes = await request(adminCookie, "POST", "/api/weekly-summary/submit", {
    weekStart,
    userId: admin.id,
  });
  must(
    "Submit weekly report snapshot for report filter tests",
    submitRes.status === 201 && submitRes.data?.revision?.id && submitRes.data?.report?.reportId,
    JSON.stringify(submitRes.data).slice(0, 300),
  );
  const revisionId = submitRes.data.revision.id;
  const reportId = submitRes.data.report.reportId;
  seeded.revisionIds.push(revisionId);
  seeded.reportIds.push(reportId);

  const reportsA = await getPage(adminCookie, `/weekly-summary/reports?bmvLocationId=${officeA.id}`);
  const reportsC = await getPage(adminCookie, `/weekly-summary/reports?bmvLocationId=${officeC.id}`);
  const snapshotA = await getPage(
    adminCookie,
    `/weekly-summary/reports/${revisionId}?bmvLocationId=${officeA.id}`,
  );
  const snapshotC = await getPage(
    adminCookie,
    `/weekly-summary/reports/${revisionId}?bmvLocationId=${officeC.id}`,
  );
  check(
    "Reports history filters submitted snapshots by BMV office",
    reportsA.status === 200 &&
      reportsA.html.includes("BMV office") &&
      reportsA.html.includes(updatedName) &&
      reportsA.html.includes(`/weekly-summary/reports/${revisionId}`) &&
      reportsC.status === 200 &&
      reportsC.html.includes("No weekly reports match the current filters.") &&
      !reportsC.html.includes(`/weekly-summary/reports/${revisionId}`),
    `statuses ${reportsA.status}/${reportsC.status}`,
  );
  check(
    "Stored report snapshot shows BMV office names and office-filtered view",
    snapshotA.status === 200 &&
      snapshotA.html.includes("BMV office:") &&
      snapshotA.html.includes(officeName) &&
      snapshotA.html.includes("BMV Office") &&
      snapshotA.html.includes("Title activities are narrowed") &&
      snapshotC.status === 404,
    `statuses ${snapshotA.status}/${snapshotC.status}`,
  );

  // ---------------------------------------------------------------- 8: deactivate office and check history visibility
  const deactivateRes = await request(adminCookie, "PATCH", `/api/bmv-locations/${officeA.id}`, { active: false });
  check(
    "8. Admin deactivates the referenced BMV office",
    deactivateRes.status === 200 && deactivateRes.data?.location?.active === false,
    `status ${deactivateRes.status} ${JSON.stringify(deactivateRes.data).slice(0, 240)}`,
  );
  const directoryActiveSearch = await getJson(staffCookie, "/api/bmv-locations?search=Cincinnati");
  const directoryInactiveSearch = await getJson(staffCookie, "/api/bmv-locations?search=Cincinnati&includeInactive=1");
  check(
    "Deactivated office is hidden from active pickers but remains available for historical filters",
    directoryActiveSearch.status === 200 &&
      !directoryActiveSearch.data.locations.some((row) => row.id === officeA.id) &&
      directoryInactiveSearch.status === 200 &&
      directoryInactiveSearch.data.locations.some((row) => row.id === officeA.id && row.active === false),
    JSON.stringify({
      active: directoryActiveSearch.data?.locations?.map((row) => row.name),
      inactive: directoryInactiveSearch.data?.locations?.map((row) => row.name),
    }),
  );

  const historicalPageADeactivated = await getPage(adminCookie, `/vehicles/${vehicleA.id}`);
  const historicalPageBDeactivated = await getPage(adminCookie, `/vehicles/${vehicleB.id}`);
  const workflowPageDeactivated = await getPage(adminCookie, `/bmv-documents/workflows/${workflowId}`);
  const workflowApiDeactivated = await getJson(adminCookie, `/api/bmv/workflows/${workflowId}`);
  check(
    "8. Deactivated office remains visible in historical title activities and workflow records",
    historicalPageADeactivated.status === 200 &&
      historicalPageADeactivated.html.includes(officeName) &&
      historicalPageADeactivated.html.includes(officeAddress) &&
      historicalPageBDeactivated.status === 200 &&
      historicalPageBDeactivated.html.includes(officeName) &&
      workflowPageDeactivated.status === 200 &&
      workflowPageDeactivated.html.includes(officeName) &&
      workflowPageDeactivated.html.includes(officeAddress) &&
      workflowApiDeactivated.data?.workflow?.bmv_location_name === officeName &&
      workflowApiDeactivated.data?.workflow?.bmv_location_street_address === officeAddress,
    `statuses ${historicalPageADeactivated.status}/${historicalPageBDeactivated.status}/${workflowPageDeactivated.status}`,
  );
  const usageAfterDeactivate = await getJson(adminCookie, `/api/bmv-locations/${officeA.id}`);
  check(
    "Deactivated office still reports historical references",
    usageAfterDeactivate.status === 200 &&
      usageAfterDeactivate.data?.location?.active === false &&
      usageAfterDeactivate.data?.title_transaction_count >= 4 &&
      usageAfterDeactivate.data?.workflow_count >= 1,
    JSON.stringify({ count: usageAfterDeactivate.data?.title_transaction_count, active: usageAfterDeactivate.data?.location?.active }),
  );
  const titleHistoryDeactivated = await getPage(adminCookie, `/vehicles?view=title_records&bmvLocationId=${officeA.id}`);
  check(
    "Title History BMV office filter still works for a deactivated referenced office",
    titleHistoryDeactivated.status === 200 &&
      titleHistoryDeactivated.html.includes(vehicleA.vin) &&
      titleHistoryDeactivated.html.includes(updatedName),
    `status ${titleHistoryDeactivated.status}`,
  );

  const reactivateRes = await request(adminCookie, "PATCH", `/api/bmv-locations/${officeA.id}`, { active: true });
  check(
    "Admin can reactivate a deactivated office",
    reactivateRes.status === 200 && reactivateRes.data?.location?.active === true,
    `status ${reactivateRes.status}`,
  );
  const staffDeactivate = await request(staffCookie, "PATCH", `/api/bmv-locations/${officeA.id}`, { active: false });
  check("Staff cannot deactivate BMV offices", staffDeactivate.status === 403, `status ${staffDeactivate.status}`);
  const managerDeactivate = await request(managerCookie, "PATCH", `/api/bmv-locations/${officeA.id}`, { active: false });
  check("Managers cannot deactivate BMV offices", managerDeactivate.status === 403, `status ${managerDeactivate.status}`);

  // ---------------------------------------------------------------- admin management page
  const adminDirectoryPage = await getPage(adminCookie, "/settings/bmv-locations");
  check(
    "Admin BMV Location Directory page lists offices, usage counts and management actions",
    adminDirectoryPage.status === 200 &&
      adminDirectoryPage.html.includes(updatedName) &&
      adminDirectoryPage.html.includes("Review where used") &&
      adminDirectoryPage.html.includes("title activities") &&
      adminDirectoryPage.html.includes("workflows") &&
      adminDirectoryPage.html.includes("Add BMV Location"),
    `status ${adminDirectoryPage.status}`,
  );
  const adminDashboard = await getPage(adminCookie, "/dashboard");
  check(
    "BMV Locations admin nav link is visible for admins",
    adminDashboard.status === 200 && adminDashboard.html.includes('href="/settings/bmv-locations"'),
    `status ${adminDashboard.status}`,
  );

  // Deactivate again so the final state is inactive for historical visibility check if inspected.
  await request(adminCookie, "PATCH", `/api/bmv-locations/${officeA.id}`, { active: false });

  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} checks passed.`);
  if (results.some((r) => !r.pass)) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error("QA failed:", error);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
}
