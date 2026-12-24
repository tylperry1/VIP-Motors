/**
 * VIP Motors — Physical title location verification QA.
 * Requires the app on BASE_URL and the migrated QA DATABASE_URL.
 * Seeds isolated vehicles/transactions and removes them at the end.
 */
import pg from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || process.env.INITIAL_ADMIN_EMAIL || "admin@vipmotors.test";
const EMPLOYEE_EMAIL = process.env.QA_EMPLOYEE_EMAIL || "employee@vipmotors.test";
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

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  return { status: res.status, cookie: cookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ") };
}

async function req(cookie, method, path, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${BASE}${path}`, {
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

async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}
async function many(sql, params = []) {
  return (await pool.query(sql, params)).rows;
}

const seeded = { vehicleIds: [], titleRecordIds: [], txIds: [], newLocationName: null };

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const vehicleIds = seeded.vehicleIds;
    if (vehicleIds.length) {
      await client.query("DELETE FROM insurance_activity WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_movements WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_processing_history WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_exception_events WHERE exception_id IN (SELECT id FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[]))", [vehicleIds]);
      await client.query("DELETE FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_transaction_events WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vehicleIds]);
    }
    if (seeded.newLocationName) {
      await client.query("DELETE FROM title_custody_locations WHERE name = $1", [seeded.newLocationName]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("cleanup failed", error.message);
  } finally {
    client.release();
  }
}

async function seedVehicle(suffix, label, titleFields, txFields) {
  const admin = await one("SELECT id, name FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const vipIn = await one("SELECT id, name FROM locations WHERE lower(name) = 'vip motors in' LIMIT 1");
  const vin = `LOC${suffix}${label}`.toUpperCase().replace(/[^A-Z0-9]/g, "").padEnd(17, "0").slice(0, 17);
  const vehicle = await one(
    `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, vehicle_location, dealership_location_id)
     VALUES ($1, 2024, 'LocationQA', $2, 'in_inventory', 'QA Dealership A', 'Front Lot', $3) RETURNING id`,
    [vin, `${label} ${suffix}`, vipIn?.id ?? null],
  );
  seeded.vehicleIds.push(vehicle.id);
  const rec = await one(
    `INSERT INTO title_records
       (vehicle_id, title_status, title_state, title_holder, title_location, processing_status,
        physical_location, physical_location_type, physical_location_details,
        physical_custodian, physical_custodian_type, physical_custodian_details,
        physical_location_verified, physical_location_verified_at, physical_location_verified_by,
        physical_location_verified_by_name, physical_location_verification_notes,
        previous_physical_location, previous_physical_custodian)
     VALUES ($1, 'in_house', 'IN', 'VIP Motors IN, LLC', NULL, 'ready_for_bmv',
        $2, $3, $4::jsonb, $5, $6, $7::jsonb,
        $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
    [
      vehicle.id,
      titleFields.physical_location ?? null,
      titleFields.physical_location_type ?? null,
      JSON.stringify(titleFields.physical_location_details ?? {}),
      titleFields.physical_custodian ?? null,
      titleFields.physical_custodian_type ?? null,
      JSON.stringify(titleFields.physical_custodian_details ?? {}),
      Boolean(titleFields.physical_location_verified),
      titleFields.physical_location_verified_at ?? null,
      titleFields.physical_location_verified_by ?? null,
      titleFields.physical_location_verified_by_name ?? null,
      titleFields.physical_location_verification_notes ?? null,
      titleFields.previous_physical_location ?? null,
      titleFields.previous_physical_custodian ?? null,
    ],
  );
  seeded.titleRecordIds.push(rec.id);
  const tx = await one(
    `INSERT INTO title_transactions
       (vehicle_id, transaction_type, transaction_date, previous_location, new_location,
        previous_holder, new_holder, received_by,
        physical_location, physical_location_type, physical_location_details,
        physical_custodian, physical_custodian_type, physical_custodian_details)
     VALUES ($1, 'title_received', CURRENT_DATE, $2, $3, 'Customer', 'VIP Motors IN, LLC', $4,
             $5, $6, $7::jsonb, $8, $9, $10::jsonb) RETURNING id`,
    [
      vehicle.id,
      txFields.previous_location ?? null,
      txFields.new_location ?? null,
      txFields.received_by ?? null,
      txFields.physical_location ?? null,
      txFields.physical_location_type ?? null,
      JSON.stringify(txFields.physical_location_details ?? {}),
      txFields.physical_custodian ?? null,
      txFields.physical_custodian_type ?? null,
      JSON.stringify(txFields.physical_custodian_details ?? {}),
    ],
  );
  seeded.txIds.push(tx.id);
  return { vehicleId: vehicle.id, titleRecordId: rec.id, txId: tx.id, admin, vipIn };
}

async function openLocationException(vehicleId, titleRecordId, admin, description) {
  const ex = await one(
    `INSERT INTO title_exceptions
       (vehicle_id, title_record_id, exception_type, description, priority, status,
        opened_by, opened_by_name, next_action)
     VALUES ($1,$2,'title_location_unknown',$3,'high','open',$4,$5,'Verify physical title location')
     RETURNING id`,
    [vehicleId, titleRecordId, description, admin.id, admin.name],
  );
  await one(
    "INSERT INTO title_exception_events (exception_id, event_type, note, actor_id, actor_name) VALUES ($1,'opened',$2,$3,$4) RETURNING id",
    [ex.id, description, admin.id, admin.name],
  );
  return ex.id;
}

async function main() {
  const suffix = Date.now().toString(36);
  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const employeeLogin = await login(EMPLOYEE_EMAIL, ADMIN_PASSWORD);
  must("Admin and employee sign in", adminLogin.status === 200 && Boolean(adminLogin.cookie) && employeeLogin.status === 200 && Boolean(employeeLogin.cookie), `${adminLogin.status}/${employeeLogin.status}`);

  const optionsRes = await req(adminLogin.cookie, "GET", "/api/title-custody/options");
  const options = optionsRes.data;
  must(
    "Location options include dealerships, BMV offices and registered locations",
    optionsRes.status === 200 && Array.isArray(options.dealerships) && options.dealerships.length > 0 && Array.isArray(options.bmvOffices) && options.bmvOffices.length > 0 && Array.isArray(options.custodyLocations) && options.custodyLocations.length > 0,
    `${optionsRes.status} ${JSON.stringify({ d: options.dealerships?.length, b: options.bmvOffices?.length, r: options.custodyLocations?.length })}`,
  );
  check("Legacy placeholder is not offered as a registered location", !options.custodyLocations.some((item) => /unknown|needs verification/i.test(item.name)), JSON.stringify(options.custodyLocations));
  const vipIn = options.dealerships.find((item) => item.name === "VIP Motors IN") ?? options.dealerships[0];
  const vipOh = options.dealerships.find((item) => item.name !== vipIn.name) ?? options.dealerships[1];
  const bmvOffice = options.bmvOffices[0];
  const registered = options.custodyLocations[0];

  // Vehicle A: valid recorded location, unverified. This is the reported symptom.
  const a = await seedVehicle(
    suffix,
    "A",
    {
      physical_location: vipIn.name,
      physical_location_type: "dealership",
      physical_location_details: { dealership_id: vipIn.id, office: "Title Safe" },
      physical_custodian: "VIP Motors IN, LLC",
      physical_custodian_type: "organization",
      physical_custodian_details: { name: "VIP Motors IN, LLC", company: "VIP Motors IN, LLC" },
      physical_location_verified: false,
      previous_physical_location: "Unknown / Needs Verification",
      previous_physical_custodian: "Unknown",
    },
    {
      previous_location: "Unknown / Needs Verification",
      new_location: vipIn.name,
      received_by: "VIP Motors IN, LLC",
      physical_location: vipIn.name,
      physical_location_type: "dealership",
      physical_location_details: { dealership_id: vipIn.id, office: "Title Safe" },
      physical_custodian: "VIP Motors IN, LLC",
      physical_custodian_type: "organization",
      physical_custodian_details: { name: "VIP Motors IN, LLC", company: "VIP Motors IN, LLC" },
    },
  );
  await one(
    `INSERT INTO title_movements
       (vehicle_id, title_record_id, title_transaction_id, vin, previous_location, new_location,
        previous_custodian, new_custodian, moved_at, reason, notes, created_by, created_by_name,
        location_type, new_location_details, custodian_type, new_custodian_details)
     VALUES ($1,$2,$3,(SELECT vin FROM vehicles WHERE id=$1),'Unknown / Needs Verification',$4,
        'Unknown',$5,now() - interval '1 day','Legacy intake','Seeded legacy custody row',$6,$7,
        'dealership',$8::jsonb,'organization',$9::jsonb) RETURNING id`,
    [a.vehicleId, a.titleRecordId, a.txId, vipIn.name, "VIP Motors IN, LLC", a.admin.id, a.admin.name, JSON.stringify({ dealership_id: vipIn.id, office: "Title Safe" }), JSON.stringify({ name: "VIP Motors IN, LLC" })],
  );
  const legacyMovement = await one("SELECT id, previous_location, new_location, previous_custodian, new_custodian FROM title_movements WHERE vehicle_id = $1", [a.vehicleId]);
  const exceptionA = await openLocationException(a.vehicleId, a.titleRecordId, a.admin, "Physical title location is unknown or needs verification.");

  // Vehicle B: missing location; must not be assumed to be VIP Motors.
  const b = await seedVehicle(
    suffix,
    "B",
    {
      physical_location: null,
      physical_location_type: null,
      physical_location_details: {},
      physical_custodian: "VIP Motors IN, LLC",
      physical_custodian_type: "organization",
      physical_custodian_details: { name: "VIP Motors IN, LLC" },
      physical_location_verified: false,
    },
    {
      previous_location: null,
      new_location: null,
      received_by: "VIP Motors IN, LLC",
      physical_location: null,
      physical_location_type: null,
      physical_location_details: {},
      physical_custodian: "VIP Motors IN, LLC",
      physical_custodian_type: "organization",
      physical_custodian_details: { name: "VIP Motors IN, LLC" },
    },
  );
  const exceptionB = await openLocationException(b.vehicleId, b.titleRecordId, b.admin, "No physical title location has been recorded.");
  const baselineVehicleB = await one("SELECT physical_location, physical_location_verified FROM title_records WHERE id = $1", [b.titleRecordId]);

  // 1. Reported UI symptom: recorded but unverified must show the real place, not Unknown Location.
  const pageA = await req(adminLogin.cookie, "GET", `/vehicles/${a.vehicleId}?tx=${a.txId}`);
  const htmlA = String(pageA.text);
  check("Recorded-but-unverified location does not display Unknown Location", pageA.status === 200 && !htmlA.includes("Unknown Location") && !htmlA.includes("create or resolve a location exception"), `${pageA.status}`);
  check("Recorded-but-unverified location shows the recorded place and a clear missing step", htmlA.includes("VIP Motors IN") && htmlA.includes("recorded but not verified yet") && htmlA.includes("Resolve Location"), "recorded location or resolve action missing");
  check("Location tab explains the open exception and keeps custodian separate", htmlA.includes("Open exception") && htmlA.includes("VIP Motors IN, LLC") && htmlA.includes("Current custodian"), "exception help or custodian missing");
  check("Legacy previous place is shown as Not recorded, not as a technical warning", htmlA.includes("Previous location") && htmlA.includes("Not recorded"), "previous location label missing");

  const pageB = await req(adminLogin.cookie, "GET", `/vehicles/${b.vehicleId}?tx=${b.txId}`);
  const htmlB = String(pageB.text);
  check("Missing location shows Not recorded and explains what is missing", pageB.status === 200 && htmlB.includes("Not recorded") && htmlB.includes("No physical title location is recorded"), `${pageB.status}`);
  const stillMissingB = await one("SELECT physical_location, physical_location_verified FROM title_records WHERE id = $1", [b.titleRecordId]);
  check("Missing location is not automatically assumed to be VIP Motors", stillMissingB.physical_location === null && stillMissingB.physical_location_verified === false, JSON.stringify(stillMissingB));

  // 2. Server-side permissions.
  const anon = await req(null, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { action: "resolve_location", location_type: "dealership", location_details: { dealership_id: vipIn.id } });
  const employee = await req(employeeLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { action: "resolve_location", location_type: "dealership", location_details: { dealership_id: vipIn.id } });
  const noLocation = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { action: "resolve_location", location_type: "dealership", location_details: {} });
  check("Resolve Location requires sign-in and title edit permission", anon.status === 401 && employee.status === 403 && noLocation.status === 400, `${anon.status}/${employee.status}/${noLocation.status}`);
  const unchangedA = await one("SELECT physical_location, physical_location_verified, physical_custodian FROM title_records WHERE id = $1", [a.titleRecordId]);
  check("Rejected resolve attempts do not change the title record", unchangedA.physical_location === vipIn.name && unchangedA.physical_location_verified === false && unchangedA.physical_custodian === "VIP Motors IN, LLC", JSON.stringify(unchangedA));

  // 3. Validation for each location type and confirmation.
  const validateBase = { action: "resolve_location", title_transaction_id: a.txId, custodian_mode: "keep" };
  const noConfirm = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { ...validateBase, location_type: "dealership", location_details: { dealership_id: vipIn.id }, verify: true, verification_notes: "QA" });
  const noEvidence = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { ...validateBase, location_type: "dealership", location_details: { dealership_id: vipIn.id }, verify: true, confirmed: true });
  const badDealer = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { ...validateBase, location_type: "dealership", location_details: { dealership_id: "00000000-0000-0000-0000-000000000000" } });
  const badBmv = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { ...validateBase, location_type: "bmv", location_details: { bmv_office_id: "00000000-0000-0000-0000-000000000000" } });
  const badRegistered = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { ...validateBase, location_type: "registered", location_details: { custody_location_id: "00000000-0000-0000-0000-000000000000" } });
  const badNew = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { ...validateBase, location_type: "new", location_name: "Unknown / Needs Verification" });
  const badPerson = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { ...validateBase, location_type: "person", location_details: { name: "" } });
  const legacyPlaceholder = await one("SELECT id FROM title_custody_locations WHERE name = 'Unknown / Needs Verification' LIMIT 1");
  const badPlaceholder = legacyPlaceholder
    ? await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, { ...validateBase, location_type: "registered", location_details: { custody_location_id: legacyPlaceholder.id } })
    : { status: 400 };
  const placeholderCount = await one("SELECT count(*)::int c FROM title_custody_locations WHERE name ~* '(unknown|needs verification)'");
  check(
    "Verification requires confirmation plus evidence, and each location type is validated",
    noConfirm.status === 400 && noEvidence.status === 400 && badDealer.status === 400 && badBmv.status === 400 && badRegistered.status === 400 && badNew.status === 400 && badPerson.status === 400 && badPlaceholder.status === 400,
    `${noConfirm.status}/${noEvidence.status}/${badDealer.status}/${badBmv.status}/${badRegistered.status}/${badNew.status}/${badPerson.status}/${badPlaceholder.status}`,
  );
  check("Failed validation did not create a new placeholder location", placeholderCount.c === 1, `placeholder rows: ${placeholderCount.c}`);

  const titleBaseline = await one("SELECT title_status, title_holder, processing_status FROM title_records WHERE id = $1", [a.titleRecordId]);
  const vehicleBaseline = await one("SELECT status, vin FROM vehicles WHERE id = $1", [a.vehicleId]);
  const movementsBaseline = await one("SELECT count(*)::int c FROM title_movements WHERE vehicle_id = $1", [a.vehicleId]);

  // 4. Save existing dealership location without verification. Exception must stay open.
  const saveUnverified = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, {
    ...validateBase,
    location_type: "dealership",
    location_details: { dealership_id: vipIn.id },
    storage_description: "Title Safe, shelf 2",
    verify: false,
  });
  const recAfterUnverified = await one("SELECT physical_location, physical_location_type, physical_location_details, physical_custodian, physical_location_verified, physical_location_verified_at, previous_physical_location, previous_physical_custodian FROM title_records WHERE id = $1", [a.titleRecordId]);
  const exAfterUnverified = await one("SELECT status, resolved_at FROM title_exceptions WHERE id = $1", [exceptionA]);
  const txAfterUnverified = await one("SELECT physical_location, physical_location_details, physical_custodian FROM title_transactions WHERE id = $1", [a.txId]);
  const movementAfterUnverified = await one("SELECT previous_location, new_location, previous_custodian, new_custodian, reason FROM title_movements WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 1", [a.vehicleId]);
  check("Existing dealership can be saved with a storage description without verification", saveUnverified.status === 200 && recAfterUnverified.physical_location === vipIn.name && recAfterUnverified.physical_location_details?.storage_description === "Title Safe, shelf 2" && recAfterUnverified.physical_location_verified === false && recAfterUnverified.physical_location_verified_at === null, `${saveUnverified.status} ${JSON.stringify(saveUnverified.data?.error ?? recAfterUnverified)}`);
  check("Saving without verification keeps the open location exception", exAfterUnverified.status === "open" && exAfterUnverified.resolved_at === null, JSON.stringify(exAfterUnverified));
  check("Location save updates the transaction without changing the custodian", txAfterUnverified.physical_location === vipIn.name && txAfterUnverified.physical_location_details?.storage_description === "Title Safe, shelf 2" && txAfterUnverified.physical_custodian === "VIP Motors IN, LLC", JSON.stringify(txAfterUnverified));
  check("Location change preserves previous location and custodian in movement history", movementAfterUnverified.previous_location === vipIn.name && movementAfterUnverified.new_location === vipIn.name && movementAfterUnverified.previous_custodian === "VIP Motors IN, LLC" && movementAfterUnverified.new_custodian === "VIP Motors IN, LLC" && /resolved/i.test(movementAfterUnverified.reason), JSON.stringify(movementAfterUnverified));

  // 5. Confirm and verify the existing dealership location.
  const verifyDealer = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, {
    ...validateBase,
    location_type: "dealership",
    location_details: { dealership_id: vipIn.id },
    storage_description: "Title Safe, shelf 2",
    verify: true,
    confirmed: true,
    verification_notes: "QA saw the paper title in the safe on 12/24",
  });
  const recVerified = await one("SELECT physical_location, physical_location_verified, physical_location_verified_at, physical_location_verified_by, physical_location_verified_by_name, physical_location_verification_notes, physical_custodian, previous_physical_location FROM title_records WHERE id = $1", [a.titleRecordId]);
  const exResolved = await one("SELECT status, resolution_notes, resolved_at, resolved_by, resolved_by_name FROM title_exceptions WHERE id = $1", [exceptionA]);
  const exEvents = await many("SELECT event_type, note, actor_name FROM title_exception_events WHERE exception_id = $1 ORDER BY id", [exceptionA]);
  const movementsAfterVerify = await one("SELECT count(*)::int c FROM title_movements WHERE vehicle_id = $1", [a.vehicleId]);
  check("Confirming an existing dealership location verifies it and records who and when", verifyDealer.status === 200 && recVerified.physical_location === vipIn.name && recVerified.physical_location_verified === true && Boolean(recVerified.physical_location_verified_at) && recVerified.physical_location_verified_by === a.admin.id && recVerified.physical_location_verified_by_name === a.admin.name && recVerified.physical_location_verification_notes === "QA saw the paper title in the safe on 12/24", `${verifyDealer.status} ${JSON.stringify(verifyDealer.data?.error ?? recVerified)}`);
  check("Verifying the location resolves the open location exception with audit history", exResolved.status === "resolved" && Boolean(exResolved.resolved_at) && exResolved.resolved_by === a.admin.id && /Title Safe/.test(exResolved.resolution_notes ?? "") && exEvents.some((e) => e.event_type === "opened") && exEvents.some((e) => e.event_type === "resolved" && e.actor_name === a.admin.name), JSON.stringify({ exResolved, exEvents }));
  check("Re-confirming the same place does not add a fake movement", movementsAfterVerify.c === movementsBaseline.c + 1, `${movementsAfterVerify.c} vs ${movementsBaseline.c + 1}`);

  const pageVerified = await req(adminLogin.cookie, "GET", `/vehicles/${a.vehicleId}?tx=${a.txId}`);
  const htmlVerified = String(pageVerified.text);
  check("Location tab shows verified status, verifier and timestamp", pageVerified.status === 200 && htmlVerified.includes("Verified") && htmlVerified.includes(a.admin.name) && htmlVerified.includes("QA saw the paper title in the safe on 12/24") && !htmlVerified.includes("recorded but not verified yet"), "verified metadata missing from UI");

  // 6. Custodian-only change must not change location, verification or processing status.
  const custodianOnly = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, {
    action: "resolve_location",
    title_transaction_id: a.txId,
    location_type: "dealership",
    location_details: { dealership_id: vipIn.id },
    storage_description: "Title Safe, shelf 2",
    verify: false,
    custodian_mode: "set",
    custodian_type: "person",
    custodian_name: "QA Custodian Two",
    custodian_details: { name: "QA Custodian Two", contact_source: "manual" },
  });
  const recAfterCustodian = await one("SELECT physical_location, physical_location_details, physical_location_verified, physical_location_verified_at, physical_location_verified_by, physical_custodian, previous_physical_location, previous_physical_custodian, processing_status, title_status, title_holder FROM title_records WHERE id = $1", [a.titleRecordId]);
  const movementsAfterCustodian = await one("SELECT count(*)::int c FROM title_movements WHERE vehicle_id = $1", [a.vehicleId]);
  check("Changing only the custodian keeps the physical location and verification unchanged", custodianOnly.status === 200 && recAfterCustodian.physical_location === vipIn.name && recAfterCustodian.physical_location_verified === true && recAfterCustodian.physical_location_verified_by === a.admin.id && recAfterCustodian.physical_custodian === "QA Custodian Two" && recAfterCustodian.previous_physical_custodian === "VIP Motors IN, LLC", `${custodianOnly.status} ${JSON.stringify(custodianOnly.data?.error ?? recAfterCustodian)}`);
  check("Custodian-only change adds no movement and keeps processing, ownership and vehicle status", movementsAfterCustodian.c === movementsBaseline.c + 1 && recAfterCustodian.processing_status === titleBaseline.processing_status && recAfterCustodian.title_status === titleBaseline.title_status && recAfterCustodian.title_holder === titleBaseline.title_holder, JSON.stringify({ recAfterCustodian, movementsAfterCustodian }));

  // 7. Existing BMV office.
  const bmvUpdate = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, {
    ...validateBase,
    location_type: "bmv",
    location_details: { bmv_office_id: bmvOffice.id },
    storage_description: "BMV counter folder",
    verify: true,
    confirmed: true,
    verification_notes: "QA submitted and saw title at BMV counter",
  });
  const recAfterBmv = await one("SELECT physical_location, physical_location_type, physical_location_details, physical_location_verified, physical_custodian, previous_physical_location, previous_physical_custodian FROM title_records WHERE id = $1", [a.titleRecordId]);
  const bmvMovement = await one("SELECT previous_location, new_location, previous_custodian, new_custodian, location_type, new_location_details FROM title_movements WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 1", [a.vehicleId]);
  check("Existing BMV office can be verified while keeping the custodian", bmvUpdate.status === 200 && recAfterBmv.physical_location === bmvOffice.name && recAfterBmv.physical_location_type === "bmv" && recAfterBmv.physical_location_details?.bmv_office_id === bmvOffice.id && recAfterBmv.physical_location_details?.storage_description === "BMV counter folder" && recAfterBmv.physical_location_verified === true && recAfterBmv.physical_custodian === "QA Custodian Two", `${bmvUpdate.status} ${JSON.stringify(bmvUpdate.data?.error ?? recAfterBmv)}`);
  check("BMV resolution preserves the previous location and records the handoff", bmvMovement.previous_location === vipIn.name && bmvMovement.new_location === bmvOffice.name && bmvMovement.previous_custodian === "QA Custodian Two" && bmvMovement.new_custodian === "QA Custodian Two" && bmvMovement.location_type === "bmv", JSON.stringify(bmvMovement));

  // 8. Another registered location (saved unverified so the next step proves verification is not automatic).
  const registeredUpdate = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, {
    ...validateBase,
    location_type: "registered",
    location_details: { custody_location_id: registered.id },
    storage_description: "Registered cabinet",
    verify: false,
    custodian_mode: "keep",
  });
  const recAfterRegistered = await one("SELECT physical_location, physical_location_type, physical_location_details, physical_location_verified, physical_location_verified_at, previous_physical_location FROM title_records WHERE id = $1", [a.titleRecordId]);
  check("Another registered location can be selected and stays unverified until confirmed", registeredUpdate.status === 200 && recAfterRegistered.physical_location === registered.name && recAfterRegistered.physical_location_type === "registered" && recAfterRegistered.physical_location_details?.custody_location_id === registered.id && recAfterRegistered.physical_location_verified === false && recAfterRegistered.physical_location_verified_at === null && recAfterRegistered.previous_physical_location === bmvOffice.name, `${registeredUpdate.status} ${JSON.stringify(registeredUpdate.data?.error ?? recAfterRegistered)}`);

  // 9. Create a new location and verify it.
  const newLocationName = `QA Title Vault ${suffix}`;
  seeded.newLocationName = newLocationName;
  const newLocationUpdate = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, {
    ...validateBase,
    location_type: "new",
    location_name: newLocationName,
    storage_description: "Locker 7",
    verify: true,
    confirmed: true,
    verification_notes: "QA placed and confirmed title in locker 7",
  });
  const createdLocation = await one("SELECT id, name, active FROM title_custody_locations WHERE name = $1", [newLocationName]);
  const recAfterNew = await one("SELECT physical_location, physical_location_type, physical_location_details, physical_location_verified, previous_physical_location FROM title_records WHERE id = $1", [a.titleRecordId]);
  const optionsAfterNew = await req(adminLogin.cookie, "GET", "/api/title-custody/options");
  check("Creating a new location adds one registered location and verifies it", newLocationUpdate.status === 200 && Boolean(createdLocation?.id) && createdLocation.active === true && recAfterNew.physical_location === newLocationName && recAfterNew.physical_location_type === "registered" && recAfterNew.physical_location_details?.custody_location_id === createdLocation.id && recAfterNew.physical_location_details?.storage_description === "Locker 7" && recAfterNew.physical_location_verified === true && recAfterNew.previous_physical_location === registered.name, `${newLocationUpdate.status} ${JSON.stringify(newLocationUpdate.data?.error ?? { recAfterNew, createdLocation })}`);
  check("The new location appears in resolver options", optionsAfterNew.status === 200 && (optionsAfterNew.data?.custodyLocations ?? []).some((item) => item.id === createdLocation?.id && item.name === newLocationName), "new location missing from options");

  // 10. Update existing dealership to another dealership and verify.
  const otherDealerUpdate = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, {
    ...validateBase,
    location_type: "dealership",
    location_details: { dealership_id: vipOh.id },
    storage_description: "Ohio title cabinet",
    verify: true,
    confirmed: true,
    verification_notes: "QA moved title to Ohio office",
  });
  const recAfterOtherDealer = await one("SELECT physical_location, physical_location_type, physical_location_details, physical_location_verified, physical_custodian, previous_physical_location FROM title_records WHERE id = $1", [a.titleRecordId]);
  check("Another existing dealership location can be selected and verified", otherDealerUpdate.status === 200 && recAfterOtherDealer.physical_location === vipOh.name && recAfterOtherDealer.physical_location_type === "dealership" && recAfterOtherDealer.physical_location_details?.dealership_id === vipOh.id && recAfterOtherDealer.physical_location_verified === true && recAfterOtherDealer.previous_physical_location === newLocationName && recAfterOtherDealer.physical_custodian === "QA Custodian Two", `${otherDealerUpdate.status} ${JSON.stringify(otherDealerUpdate.data?.error ?? recAfterOtherDealer)}`);

  // 11. Person/other holder location.
  const personUpdate = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, {
    ...validateBase,
    location_type: "person",
    location_details: { name: "QA Holder", phone: "555-0101", company: "QA Holdings", contact_source: "manual" },
    verify: true,
    confirmed: true,
    verification_notes: "QA holder confirmed possession",
  });
  const recAfterPerson = await one("SELECT physical_location, physical_location_type, physical_location_details, physical_location_verified, previous_physical_location FROM title_records WHERE id = $1", [a.titleRecordId]);
  check("Person or other holder location can be verified with details", personUpdate.status === 200 && recAfterPerson.physical_location === "QA Holder" && recAfterPerson.physical_location_type === "person" && recAfterPerson.physical_location_details?.phone === "555-0101" && recAfterPerson.physical_location_details?.company === "QA Holdings" && recAfterPerson.physical_location_verified === true && recAfterPerson.previous_physical_location === vipOh.name, `${personUpdate.status} ${JSON.stringify(personUpdate.data?.error ?? recAfterPerson)}`);

  // 12. Resolve the missing-location vehicle with an existing dealership.
  const resolveMissing = await req(adminLogin.cookie, "POST", `/api/vehicles/${b.vehicleId}/title-operations`, {
    action: "resolve_location",
    title_transaction_id: b.txId,
    location_type: "dealership",
    location_details: { dealership_id: vipIn.id },
    storage_description: "Incoming title tray",
    verify: true,
    confirmed: true,
    verification_notes: "QA confirmed title arrived in the incoming tray",
    custodian_mode: "keep",
  });
  const recB = await one("SELECT physical_location, physical_location_details, physical_location_verified, physical_location_verified_by_name, physical_custodian FROM title_records WHERE id = $1", [b.titleRecordId]);
  const exB = await one("SELECT status, resolved_by_name FROM title_exceptions WHERE id = $1", [exceptionB]);
  const movementB = await one("SELECT previous_location, new_location, previous_custodian, new_custodian FROM title_movements WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 1", [b.vehicleId]);
  check("Missing location can be resolved and verified without changing the existing custodian", resolveMissing.status === 200 && recB.physical_location === vipIn.name && recB.physical_location_details?.storage_description === "Incoming title tray" && recB.physical_location_verified === true && recB.physical_location_verified_by_name === b.admin.name && recB.physical_custodian === "VIP Motors IN, LLC", `${resolveMissing.status} ${JSON.stringify(resolveMissing.data?.error ?? recB)}`);
  check("Resolving a missing location closes its exception and preserves the unknown starting point in history", exB.status === "resolved" && exB.resolved_by_name === b.admin.name && movementB.previous_location === "Unknown / Needs Verification" && movementB.new_location === vipIn.name && movementB.previous_custodian === "VIP Motors IN, LLC" && movementB.new_custodian === "VIP Motors IN, LLC", JSON.stringify({ exB, movementB }));

  // 13. Existing verify_location action also resolves an open location exception.
  const exceptionAdvanced = await openLocationException(a.vehicleId, a.titleRecordId, a.admin, "QA advanced verification exception");
  const advancedVerify = await req(adminLogin.cookie, "POST", `/api/vehicles/${a.vehicleId}/title-operations`, {
    action: "verify_location",
    verification_notes: "QA rechecked title with holder",
  });
  const advancedEx = await one("SELECT status, resolved_by_name, resolution_notes FROM title_exceptions WHERE id = $1", [exceptionAdvanced]);
  check("Existing verify action resolves an open location exception too", advancedVerify.status === 200 && advancedEx.status === "resolved" && advancedEx.resolved_by_name === a.admin.name && /verified at QA Holder/i.test(advancedEx.resolution_notes ?? ""), `${advancedVerify.status} ${JSON.stringify(advancedVerify.data?.error ?? advancedEx)}`);

  // 14. History, processing status, ownership and vehicle status remain intact.
  const finalMovements = await many("SELECT id, previous_location, new_location, previous_custodian, new_custodian, created_by_name, moved_at FROM title_movements WHERE vehicle_id = $1 ORDER BY created_at", [a.vehicleId]);
  const legacyStillThere = finalMovements.find((row) => row.id === legacyMovement.id);
  const expectedMovements = movementsBaseline.c + 1 + 1 + 1 + 1 + 1 + 1;
  check("All historical movement rows are preserved in order and unchanged", finalMovements.length === expectedMovements && legacyStillThere?.previous_location === legacyMovement.previous_location && legacyStillThere?.new_location === legacyMovement.new_location && legacyStillThere?.previous_custodian === legacyMovement.previous_custodian && legacyStillThere?.new_custodian === legacyMovement.new_custodian && finalMovements.every((row) => row.created_by_name && row.moved_at), `${finalMovements.length} vs ${expectedMovements} ${JSON.stringify(finalMovements)}`);
  const finalRec = await one("SELECT processing_status, title_status, title_holder, physical_location, physical_custodian, physical_location_verified FROM title_records WHERE id = $1", [a.titleRecordId]);
  const finalVehicle = await one("SELECT status, vin FROM vehicles WHERE id = $1", [a.vehicleId]);
  check("No resolution changed title processing status, completion state, ownership or vehicle status", finalRec.processing_status === titleBaseline.processing_status && finalRec.title_status === titleBaseline.title_status && finalRec.title_holder === titleBaseline.title_holder && finalVehicle.status === vehicleBaseline.status && finalVehicle.vin === vehicleBaseline.vin, JSON.stringify({ finalRec, finalVehicle, titleBaseline, vehicleBaseline }));
  check("Final location is the last confirmed place with verified metadata", finalRec.physical_location === "QA Holder" && finalRec.physical_location_verified === true && finalRec.physical_custodian === "QA Custodian Two", JSON.stringify(finalRec));

  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} checks passed`);
  if (results.some((r) => !r.pass)) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
    await pool.end();
  });
