/**
 * Vehicle lifecycle management QA.
 * Covers duplicate VIN detection and warning, authorized duplicate exceptions,
 * side-by-side comparison, merge field resolution, merge preservation,
 * archive/restore, duplicate restore review, restricted permanent deletion,
 * merge history/reversal, reversal safety block, permissions and audit records.
 * Run only against QA/test database. Cleans its isolated fixtures.
 */
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import pg from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
const seeded = { vehicleIds: [], customerIds: [], userIds: [], mergeIds: [] };

function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
}

function randVin(prefix = "1") {
  return `${prefix}${randomBytes(9).toString("hex").toUpperCase().slice(0, 16)}`;
}

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  return { status: res.status, cookie };
}

async function req(cookie, method, path, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store", redirect: "manual" });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, text, data, headers: response.headers };
}

const get = (cookie, path) => req(cookie, "GET", path);
const post = (cookie, path, body) => req(cookie, "POST", path, body);

async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const ids = seeded.vehicleIds;
    if (ids.length) {
      await client.query("DELETE FROM vehicle_merge_moved_records WHERE merge_id = ANY($1::uuid[])", [seeded.mergeIds.length ? seeded.mergeIds : ["00000000-0000-0000-0000-000000000000"]]);
      if (seeded.mergeIds.length) await client.query("DELETE FROM vehicle_merges WHERE id = ANY($1::uuid[])", [seeded.mergeIds]);
      const tables = [
        "title_movements", "title_exceptions", "title_transaction_events", "title_exceptions", "title_completions",
        "title_bmv_submissions", "employee_title_earnings", "customer_transfers", "attachments", "expenses",
        "customer_vehicles", "title_transactions", "title_records", "deals",
      ];
      for (const table of tables) {
        if (table === "attachments") {
          await client.query("DELETE FROM attachments WHERE entity_type = 'vehicle' AND entity_id = ANY($1::uuid[])", [ids]);
          await client.query("DELETE FROM attachments WHERE entity_type = 'title_record' AND entity_id IN (SELECT id FROM title_records WHERE vehicle_id = ANY($1::uuid[]))", [ids]);
        } else {
          await client.query(`DELETE FROM ${table} WHERE vehicle_id = ANY($1::uuid[])`, [ids]);
        }
      }
      await client.query("DELETE FROM vehicle_lifecycle_audit WHERE vehicle_id = ANY($1::uuid[])", [ids]);
      await client.query("UPDATE vehicles SET merged_into_vehicle_id = NULL WHERE merged_into_vehicle_id = ANY($1::uuid[])", [ids]).catch(() => undefined);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [ids]);
      await client.query("DELETE FROM audit_log WHERE details->>'vehicleId' = ANY($1::text[])", [ids.map(String)]);
    }
    if (seeded.customerIds.length) {
      await client.query("DELETE FROM customer_activities WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customer_vehicles WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customerIds]);
    }
    if (seeded.userIds.length) {
      await client.query("DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [seeded.userIds]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup warning:", error.message);
  } finally {
    client.release();
  }
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
}

async function createVehicle(cookie, overrides = {}) {
  const payload = {
    vin: randVin(),
    year: "2019",
    make: "Honda",
    model: "Accord",
    trim: "LX",
    dealership_location: LOCATION_A.name,
    vehicle_location: LOCATION_A.name,
    status: "in_inventory",
    notes: "QA vehicle lifecycle fixture",
    ...overrides,
  };
  const res = await post(cookie, "/api/vehicles", payload);
  const id = res.data?.vehicle?.id;
  if (id) seeded.vehicleIds.push(id);
  return { res, id, payload };
}

let LOCATION_A;
let LOCATION_B;

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  const suffix = Date.now().toString(36);
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  check("1. Master Admin sign-in works", admin.status === 200 && Boolean(admin.cookie), `${admin.status}`);
  const adminUser = await one("SELECT id FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const locations = (await pool.query("SELECT id, name FROM locations WHERE active = true AND is_dealership = true ORDER BY lower(name) LIMIT 2")).rows;
  LOCATION_A = locations[0];
  LOCATION_B = locations[1];
  check("Two dealership locations available for scope tests", Boolean(LOCATION_A && LOCATION_B));

  const password = "QaPassw0rd!234";
  const managerEmail = `qa.vehicle.manager.${suffix}@example.test`;
  const employeeEmail = `qa.vehicle.employee.${suffix}@example.test`;
  const managerUser = await one(
    `INSERT INTO users (name, email, password_hash, role, role_key, is_active, all_locations)
     VALUES ($1, $2, $3, 'manager', 'manager', true, false) RETURNING id`,
    ["QA Vehicle Manager", managerEmail, await bcrypt.hash(password, 10)],
  );
  seeded.userIds.push(managerUser.id);
  await pool.query("INSERT INTO user_locations (user_id, location_id) VALUES ($1, $2)", [managerUser.id, LOCATION_A.id]);
  const employeeUser = await one(
    `INSERT INTO users (name, email, password_hash, role, role_key, is_active, all_locations)
     VALUES ($1, $2, $3, 'user', 'employee', true, false) RETURNING id`,
    ["QA Vehicle Employee", employeeEmail, await bcrypt.hash(password, 10)],
  );
  seeded.userIds.push(employeeUser.id);
  await pool.query("INSERT INTO user_locations (user_id, location_id) VALUES ($1, $2)", [employeeUser.id, LOCATION_A.id]);
  const manager = await login(managerEmail, password);
  const employee = await login(employeeEmail, password);
  check("Restricted manager and employee sign in", manager.status === 200 && employee.status === 200, `${manager.status}/${employee.status}`);

  // ------------------------------------------------------------------ duplicate VIN detection
  const sharedVin = randVin();
  const a = await createVehicle(admin.cookie, { vin: sharedVin, notes: "Primary notes" });
  check("2. First vehicle with VIN is created", a.res.status === 201 && Boolean(a.id), `${a.res.status} ${a.res.text.slice(0, 160)}`);

  const duplicateBlocked = await post(admin.cookie, "/api/vehicles", { ...a.payload, vin: sharedVin, notes: "Duplicate attempt" });
  check(
    "3. Duplicate VIN create is blocked with existing record warning",
    duplicateBlocked.status === 409 && duplicateBlocked.data?.existingVehicle?.id === a.id && /already exists/i.test(duplicateBlocked.data?.error ?? ""),
    `${duplicateBlocked.status} ${JSON.stringify(duplicateBlocked.data).slice(0, 220)}`,
  );

  const dupLookup = await get(admin.cookie, `/api/vehicles/management/duplicates?vin=${encodeURIComponent(sharedVin)}&year=2019&make=Honda&model=Accord&dealershipLocation=${encodeURIComponent(LOCATION_A.name)}`);
  check(
    "4. Duplicate lookup identifies existing VIN and similar YMM record",
    dupLookup.status === 200 && dupLookup.data?.exactMatches?.[0]?.id === a.id && Array.isArray(dupLookup.data?.similarMatches),
    `${dupLookup.status} ${JSON.stringify(dupLookup.data).slice(0, 220)}`,
  );
  const existingPage = await get(employee.cookie, `/vehicles/${a.id}`);
  check("5. Existing matching vehicle can be opened from warning", existingPage.status === 200 && existingPage.text.includes(sharedVin), `${existingPage.status}`);

  const employeeException = await post(employee.cookie, "/api/vehicles", { ...a.payload, vin: sharedVin, duplicate_exception: true, duplicate_exception_reason: "Employee tries to bypass duplicate" });
  check("6. Employee cannot authorize a duplicate VIN exception", employeeException.status === 403 || employeeException.status === 409, `${employeeException.status}`);
  const managerException = await post(manager.cookie, "/api/vehicles", { ...a.payload, vin: randVin(), notes: "Manager duplicate" });
  check("7. Normal manager create stays allowed", managerException.status === 201, `${managerException.status}`);

  const b = await createVehicle(admin.cookie, {
    vin: sharedVin,
    notes: "Secondary notes",
    duplicate_exception: true,
    duplicate_exception_reason: "Imported duplicate created for merge review",
  });
  check("8. Authorized duplicate VIN exception creates separate duplicate record", b.res.status === 201 && Boolean(b.id) && b.id !== a.id, `${b.res.status} ${b.res.text.slice(0, 180)}`);

  // Create customer fixture and associations on B for merge preservation tests.
  const customer = await one(
    "INSERT INTO customers (customer_number, first_name, last_name, phone) VALUES ($1, 'QA', 'Merge Customer', $2) RETURNING id",
    [`QAMERGE-${suffix}`, `513555${String(Date.now()).slice(-4)}`],
  );
  seeded.customerIds.push(customer.id);
  const bTxRows = (await pool.query("SELECT id FROM title_transactions WHERE vehicle_id = $1 ORDER BY created_at LIMIT 1", [b.id])).rows;
  const bTitleRecord = await one("SELECT id FROM title_records WHERE vehicle_id = $1 LIMIT 1", [b.id]);
  const aTitleRecord = await one("SELECT id FROM title_records WHERE vehicle_id = $1 LIMIT 1", [a.id]);
  const extraTx = await one(
    `INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, notes, created_by, dealership_location_id)
     VALUES ($1, 'duplicate_title_application', CURRENT_DATE, 'Merge preservation transaction', $2, $3) RETURNING id`,
    [b.id, adminUser.id, LOCATION_A.id],
  );
  const movedTxIds = [...bTxRows.map((row) => row.id), extraTx.id];
  await pool.query(
    `INSERT INTO title_movements (vehicle_id, title_record_id, title_transaction_id, new_location, reason, created_by)
     VALUES ($1, $2, $3, $4, 'Merge fixture custody movement', $5)`,
    [b.id, bTitleRecord.id, extraTx.id, LOCATION_A.name, adminUser.id],
  );
  const vehicleAttachment = await one(
    `INSERT INTO attachments (entity_type, entity_id, original_filename, storage_path, mime_type, category)
     VALUES ('vehicle', $1, 'merge-vehicle-doc.txt', $2, 'text/plain', 'other') RETURNING id`,
    [b.id, `qa/merge-${suffix}-vehicle.txt`],
  );
  const titleAttachment = await one(
    `INSERT INTO attachments (entity_type, entity_id, original_filename, storage_path, mime_type, category)
     VALUES ('title_record', $1, 'merge-title-doc.txt', $2, 'text/plain', 'other') RETURNING id`,
    [bTitleRecord.id, `qa/merge-${suffix}-title.txt`],
  );
  const expense = await one(
    `INSERT INTO expenses (vehicle_id, description, category, amount, expense_date, created_by, dealership_location_id)
     VALUES ($1, 'Merge preservation expense', 'other', 42.50, CURRENT_DATE, $2, $3) RETURNING id`,
    [b.id, adminUser.id, LOCATION_A.id],
  );
  const customerLink = await one(
    `INSERT INTO customer_vehicles (customer_id, vehicle_id, relationship, is_current) VALUES ($1, $2, 'test', true) RETURNING id`,
    [customer.id, b.id],
  );
  await pool.query("UPDATE vehicles SET notes = 'Primary notes' WHERE id = $1", [a.id]);
  await pool.query("UPDATE vehicles SET notes = 'Secondary notes' WHERE id = $1", [b.id]);
  check("9. Merge preservation fixtures seeded", movedTxIds.length === 2 && Boolean(vehicleAttachment.id && titleAttachment.id && expense.id && customerLink.id));

  // ------------------------------------------------------------------ compare / merge permissions and failures
  const scan = await get(manager.cookie, "/api/vehicles/management/duplicates?scan=1");
  check("10. Duplicate candidate scan finds same-VIN group", scan.status === 200 && (scan.data?.candidates ?? []).some((c) => c.id === a.id) && (scan.data?.candidates ?? []).some((c) => c.id === b.id), `${scan.status}`);

  const compare = await post(manager.cookie, "/api/vehicles/management/compare", { ids: [a.id, b.id] });
  const compared = compare.data?.vehicles ?? [];
  check(
    "11. Side-by-side comparison returns both records, counts and conflicts",
    compare.status === 200 && compared.length === 2 && compared.every((v) => v.counts && Array.isArray(v.customers)) && compared.some((v) => v.notes === "Primary notes") && compared.some((v) => v.notes === "Secondary notes"),
    `${compare.status} ${compare.text.slice(0, 220)}`,
  );

  const employeeMerge = await post(employee.cookie, "/api/vehicles/management/merge", { primaryId: a.id, secondaryIds: [b.id], confirm: true, confirmText: "MERGE" });
  check("12. Employee cannot merge vehicles", employeeMerge.status === 403, `${employeeMerge.status}`);
  const badConfirmMerge = await post(manager.cookie, "/api/vehicles/management/merge", { primaryId: a.id, secondaryIds: [b.id], confirm: true, confirmText: "wrong" });
  check("13. Merge requires explicit MERGE confirmation", badConfirmMerge.status === 400, `${badConfirmMerge.status}`);
  const badResolutionMerge = await post(manager.cookie, "/api/vehicles/management/merge", { primaryId: a.id, secondaryIds: [b.id], resolutions: { notes: "Value not from either record" }, confirm: true, confirmText: "MERGE" });
  const afterFailed = await one("SELECT COUNT(*)::int AS c FROM vehicle_merges WHERE primary_vehicle_id = $1", [a.id]);
  const bState = await one("SELECT deleted_at, merged_into_vehicle_id FROM vehicles WHERE id = $1", [b.id]);
  check(
    "14. Failed merge leaves no partial changes",
    badResolutionMerge.status === 400 && afterFailed.c === 0 && !bState.deleted_at && !bState.merged_into_vehicle_id,
    `${badResolutionMerge.status} merges=${afterFailed.c} deleted=${bState.deleted_at}`,
  );

  // ------------------------------------------------------------------ merge success and preservation
  const mergeRes = await post(manager.cookie, "/api/vehicles/management/merge", {
    primaryId: a.id,
    secondaryIds: [b.id],
    resolutions: { notes: "Secondary notes" },
    confirm: true,
    confirmText: "MERGE",
  });
  const mergeId = mergeRes.data?.mergeId;
  if (mergeId) seeded.mergeIds.push(mergeId);
  check("15. Manager merges duplicate vehicles successfully", mergeRes.status === 200 && Boolean(mergeId), `${mergeRes.status} ${mergeRes.text.slice(0, 240)}`);
  const primaryAfterMerge = await one("SELECT notes, deleted_at FROM vehicles WHERE id = $1", [a.id]);
  const secondaryAfterMerge = await one("SELECT deleted_at, merged_into_vehicle_id, vin FROM vehicles WHERE id = $1", [b.id]);
  const mergeRow = mergeId ? await one("SELECT * FROM vehicle_merges WHERE id = $1", [mergeId]) : null;
  check(
    "16. Merge archives secondary, keeps primary and records conflict resolution + audit actor",
    primaryAfterMerge.notes === "Secondary notes" && !primaryAfterMerge.deleted_at && Boolean(secondaryAfterMerge.deleted_at) && secondaryAfterMerge.merged_into_vehicle_id === a.id && mergeRow?.status === "completed" && mergeRow?.performed_by === managerUser.id && JSON.stringify(mergeRow?.conflicts_resolved ?? []).includes("notes"),
    JSON.stringify({ notes: primaryAfterMerge.notes, sec: secondaryAfterMerge, status: mergeRow?.status }),
  );

  const movedTxRows = (await pool.query("SELECT id, vehicle_id FROM title_transactions WHERE id = ANY($1::uuid[])", [movedTxIds])).rows;
  const allATx = (await pool.query("SELECT id, vehicle_id FROM title_transactions WHERE vehicle_id IN ($1, $2)", [a.id, b.id])).rows;
  const aInitial = await one("SELECT id FROM title_transactions WHERE vehicle_id = $1 AND notes = 'Initial title record created' ORDER BY created_at LIMIT 1", [a.id]);
  check(
    "17. Independent title transactions preserved with original IDs and not combined",
    movedTxRows.length === movedTxIds.length && movedTxRows.every((row) => row.vehicle_id === a.id) && allATx.length === 3 && new Set(allATx.map((row) => row.id)).size === 3 && Boolean(aInitial?.id),
    `${JSON.stringify(movedTxRows)} all=${allATx.length}`,
  );
  check(
    "18. Historical title record remains preserved on archived secondary",
    (await one("SELECT COUNT(*)::int AS c FROM title_records WHERE vehicle_id = $1", [b.id])).c === 1 && (await one("SELECT COUNT(*)::int AS c FROM title_records WHERE vehicle_id = $1", [a.id])).c === 1,
  );
  check(
    "19. Documents consolidated without losing references",
    (await one("SELECT entity_id FROM attachments WHERE id = $1", [vehicleAttachment.id])).entity_id === a.id &&
      (await one("SELECT entity_id FROM attachments WHERE id = $1", [titleAttachment.id])).entity_id === aTitleRecord.id,
  );
  check("20. Expenses, custody history and customer association consolidated", (await one("SELECT vehicle_id FROM expenses WHERE id = $1", [expense.id])).vehicle_id === a.id && (await one("SELECT vehicle_id FROM title_movements WHERE title_transaction_id = $1", [extraTx.id])).vehicle_id === a.id && (await one("SELECT vehicle_id FROM customer_vehicles WHERE id = $1", [customerLink.id])).vehicle_id === a.id);
  const auditMerged = await one("SELECT COUNT(*)::int AS c FROM vehicle_lifecycle_audit WHERE event_type = 'vehicle.merged' AND vehicle_id = ANY($1::uuid[])", [[a.id, b.id]]);
  check("21. Merge audit trail records original, primary, employee, time and reconciled fields", auditMerged.c >= 2 && Boolean(mergeRow?.primary_snapshot && mergeRow?.secondary_snapshots && mergeRow?.performed_at), `audit=${auditMerged.c}`);

  const archivedSearch = await get(manager.cookie, `/vehicles/archived?search=${encodeURIComponent(sharedVin)}`);
  const activeSearch = await get(manager.cookie, `/vehicles?search=${encodeURIComponent(sharedVin)}`);
  const archivedDetail = await get(manager.cookie, `/vehicles/${b.id}`);
  const archivedDetailEmployee = await get(employee.cookie, `/vehicles/${b.id}`);
  check(
    "22. Archived view searches archived record, active list excludes it, archived detail is identifiable",
    archivedSearch.status === 200 && archivedSearch.text.includes(sharedVin) && archivedSearch.text.includes("Archived") &&
      activeSearch.status === 200 && !activeSearch.text.includes(b.id) && activeSearch.text.includes(a.id) &&
      archivedDetail.status === 200 && archivedDetail.text.includes("Archived vehicle") && archivedDetailEmployee.status === 404,
    `${archivedSearch.status}/${activeSearch.status}/${archivedDetail.status}/${archivedDetailEmployee.status}`,
  );

  const restoreMerged = await post(manager.cookie, "/api/vehicles/management/restore", { ids: [b.id], confirm: true });
  check("23. Merged secondary cannot be restored as a normal archive", restoreMerged.status === 409 && /merge/i.test(restoreMerged.data?.error ?? ""), `${restoreMerged.status} ${restoreMerged.text.slice(0, 160)}`);

  // ------------------------------------------------------------------ merge history & reversal
  const historyApiManager = await get(manager.cookie, "/api/vehicles/management/merges");
  const historyApiMaster = await get(admin.cookie, "/api/vehicles/management/merges");
  const historyPageManager = await get(manager.cookie, "/vehicles/merges");
  const historyPageMaster = await get(admin.cookie, "/vehicles/merges");
  check(
    "24. Merge history is master admin only",
    historyApiManager.status === 403 && historyApiMaster.status === 200 && (historyApiMaster.data?.merges ?? []).some((m) => m.id === mergeId) && [302, 307, 308].includes(historyPageManager.status) && historyPageMaster.status === 200 && historyPageMaster.text.includes("Merge History"),
    `${historyApiManager.status}/${historyApiMaster.status}/${historyPageManager.status}/${historyPageMaster.status}`,
  );

  const employeeReverse = await post(employee.cookie, `/api/vehicles/management/merges/${mergeId}/reverse`, { reason: "Employee attempts reversal", confirm: true, confirmText: "REVERSE" });
  const managerReverse = await post(manager.cookie, `/api/vehicles/management/merges/${mergeId}/reverse`, { reason: "Manager attempts reversal", confirm: true, confirmText: "REVERSE" });
  check("25. Only Master Admin can reverse a merge", employeeReverse.status === 403 && managerReverse.status === 403, `${employeeReverse.status}/${managerReverse.status}`);

  const reverseRes = await post(admin.cookie, `/api/vehicles/management/merges/${mergeId}/reverse`, { reason: "QA reversal verification", confirm: true, confirmText: "REVERSE" });
  const reversedMerge = mergeId ? await one("SELECT status, reversed_by, reversed_at, reversal_reason FROM vehicle_merges WHERE id = $1", [mergeId]) : null;
  const bRestored = await one("SELECT deleted_at, merged_into_vehicle_id, duplicate_exception_reason FROM vehicles WHERE id = $1", [b.id]);
  check("26. Master Admin reverses merge and restores original secondary", reverseRes.status === 200 && reversedMerge?.status === "reversed" && reversedMerge?.reversed_by === adminUser.id && !bRestored.deleted_at && !bRestored.merged_into_vehicle_id, `${reverseRes.status} ${reverseRes.text.slice(0, 220)}`);

  const restoredTxRows = (await pool.query("SELECT id, vehicle_id FROM title_transactions WHERE id = ANY($1::uuid[])", [movedTxIds])).rows;
  const restoredPrimary = await one("SELECT notes FROM vehicles WHERE id = $1", [a.id]);
  check(
    "27. Reversal restores original relationships, transaction IDs and primary fields",
    restoredTxRows.every((row) => row.vehicle_id === b.id) &&
      (await one("SELECT entity_id FROM attachments WHERE id = $1", [vehicleAttachment.id])).entity_id === b.id &&
      (await one("SELECT entity_id FROM attachments WHERE id = $1", [titleAttachment.id])).entity_id === bTitleRecord.id &&
      (await one("SELECT vehicle_id FROM expenses WHERE id = $1", [expense.id])).vehicle_id === b.id &&
      (await one("SELECT vehicle_id FROM customer_vehicles WHERE id = $1", [customerLink.id])).vehicle_id === b.id &&
      restoredPrimary.notes === "Primary notes",
    JSON.stringify({ tx: restoredTxRows, notes: restoredPrimary.notes }),
  );
  const auditReversed = await one("SELECT COUNT(*)::int AS c FROM vehicle_lifecycle_audit WHERE event_id IS NULL AND event_type IN ('vehicle.merge_reversed', 'vehicle.merge_reversed_restore') AND vehicle_id = ANY($1::uuid[])", [[a.id, b.id]]).catch(() => ({ c: 0 }));
  const auditReversedSimple = await one("SELECT COUNT(*)::int AS c FROM vehicle_lifecycle_audit WHERE event_type IN ('vehicle.merge_reversed', 'vehicle.merge_reversed_restore') AND vehicle_id = ANY($1::uuid[])", [[a.id, b.id]]);
  check("28. Reversal audit recorded", auditReversedSimple.c >= 2, `${auditReversedSimple.c}/${auditReversed.c}`);

  // ------------------------------------------------------------------ archive / restore distinct operations
  const e1 = await createVehicle(admin.cookie);
  const e2 = await createVehicle(admin.cookie);
  const e1TxBefore = (await pool.query("SELECT id FROM title_transactions WHERE vehicle_id = $1 ORDER BY id", [e1.id])).rows.map((r) => r.id).join(",");
  const employeeArchive = await post(employee.cookie, "/api/vehicles/management/archive", { ids: [e1.id], confirm: true });
  check("29. Employee cannot archive vehicles", employeeArchive.status === 403, `${employeeArchive.status}`);
  const unconfirmedArchive = await post(manager.cookie, "/api/vehicles/management/archive", { ids: [e1.id, e2.id], confirm: false });
  const archiveRes = await post(manager.cookie, "/api/vehicles/management/archive", { ids: [e1.id, e2.id], confirm: true, reason: "QA bulk archive check" });
  const e1Archived = await one("SELECT deleted_at, deleted_by, archive_reason FROM vehicles WHERE id = $1", [e1.id]);
  const e1TxAfter = (await pool.query("SELECT id FROM title_transactions WHERE vehicle_id = $1 ORDER BY id", [e1.id])).rows.map((r) => r.id).join(",");
  const archiveAudit = await one("SELECT COUNT(*)::int AS c FROM vehicle_lifecycle_audit WHERE event_type = 'vehicle.archived' AND vehicle_id = ANY($1::uuid[])", [[e1.id, e2.id]]);
  check(
    "30. Manager archives vehicles only after confirmation; history retained and audit recorded",
    unconfirmedArchive.status === 400 && archiveRes.status === 200 && Boolean(e1Archived.deleted_at) && e1Archived.deleted_by === managerUser.id && e1Archived.archive_reason === "QA bulk archive check" && e1TxBefore === e1TxAfter && archiveAudit.c >= 2,
    `${unconfirmedArchive.status}/${archiveRes.status} audit=${archiveAudit.c}`,
  );

  const unconfirmedRestore = await post(manager.cookie, "/api/vehicles/management/restore", { ids: [e1.id, e2.id], confirm: false });
  const restoreRes = await post(manager.cookie, "/api/vehicles/management/restore", { ids: [e1.id, e2.id], confirm: true, reason: "QA bulk restore check" });
  const e1Restored = await one("SELECT deleted_at, deleted_by FROM vehicles WHERE id = $1", [e1.id]);
  const restoreAudit = await one("SELECT COUNT(*)::int AS c FROM vehicle_lifecycle_audit WHERE event_type = 'vehicle.restored' AND vehicle_id = ANY($1::uuid[])", [[e1.id, e2.id]]);
  check(
    "31. Manager restores archived vehicles after confirmation with identifiers and audit preserved",
    unconfirmedRestore.status === 400 && restoreRes.status === 200 && !e1Restored.deleted_at && e1Restored.deleted_by === null && restoreAudit.c >= 2 && (await one("SELECT id FROM vehicles WHERE id = $1", [e1.id])).id === e1.id,
    `${unconfirmedRestore.status}/${restoreRes.status} audit=${restoreAudit.c}`,
  );

  // Restore duplicate VIN check
  const g = await createVehicle(admin.cookie, { vin: randVin() });
  await post(manager.cookie, "/api/vehicles/management/archive", { ids: [g.id], confirm: true });
  const h = await createVehicle(admin.cookie, {
    vin: g.payload.vin,
    duplicate_exception: true,
    duplicate_exception_reason: "Replacement vehicle created while old record archived",
  });
  const duplicateRestoreBlocked = await post(manager.cookie, "/api/vehicles/management/restore", { ids: [g.id], confirm: true });
  const duplicateRestoreConfirmed = await post(manager.cookie, "/api/vehicles/management/restore", { ids: [g.id], confirm: true, allowDuplicateException: true, reason: "Reviewed active duplicate and confirmed exception" });
  const gRestored = await one("SELECT deleted_at, duplicate_exception_reason FROM vehicles WHERE id = $1", [g.id]);
  check(
    "32. Restore alerts on active duplicate VIN and requires duplicate review confirmation",
    h.res.status === 201 && duplicateRestoreBlocked.status === 409 && duplicateRestoreBlocked.data?.code === "restore_duplicate_vin" && duplicateRestoreBlocked.data?.duplicateVehicle?.id === h.id && duplicateRestoreConfirmed.status === 200 && !gRestored.deleted_at && Boolean(gRestored.duplicate_exception_reason),
    `${duplicateRestoreBlocked.status}/${duplicateRestoreConfirmed.status} ${duplicateRestoreBlocked.text.slice(0, 180)}`,
  );

  // ------------------------------------------------------------------ permanent deletion restrictions
  const employeePermanent = await post(employee.cookie, "/api/vehicles/management/permanent-delete", { id: e1.id, confirm: true, confirmText: "DELETE", reason: "Employee attempts deletion" });
  const managerPermanent = await post(manager.cookie, "/api/vehicles/management/permanent-delete", { id: e1.id, confirm: true, confirmText: "DELETE", reason: "Manager attempts deletion" });
  const masterBlocked = await post(admin.cookie, "/api/vehicles/management/permanent-delete", { id: e1.id, confirm: true, confirmText: "DELETE", reason: "QA retention check" });
  const e1Still = await one("SELECT id FROM vehicles WHERE id = $1", [e1.id]);
  check(
    "33. Permanent delete is Master Admin only and blocked by retention records",
    employeePermanent.status === 403 && managerPermanent.status === 403 && masterBlocked.status === 409 && masterBlocked.data?.code === "retention_block" && Array.isArray(masterBlocked.data?.blocks) && masterBlocked.data.blocks.length > 0 && masterBlocked.data?.canArchive === true && Boolean(e1Still?.id),
    `${employeePermanent.status}/${managerPermanent.status}/${masterBlocked.status} ${masterBlocked.text.slice(0, 200)}`,
  );
  const bare = await one(
    `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, vehicle_location)
     VALUES ($1, 2018, 'QA', 'Bare Record', 'in_inventory', $2, $3, $2) RETURNING id`,
    [randVin("9"), LOCATION_A.name, LOCATION_A.id],
  );
  seeded.vehicleIds.push(bare.id);
  const missingReason = await post(admin.cookie, "/api/vehicles/management/permanent-delete", { id: bare.id, confirm: true, confirmText: "DELETE", reason: "" });
  const bareDelete = await post(admin.cookie, "/api/vehicles/management/permanent-delete", { id: bare.id, confirm: true, confirmText: "DELETE", reason: "QA legal review complete" });
  const bareGone = await one("SELECT id FROM vehicles WHERE id = $1", [bare.id]);
  const bareAudit = await one("SELECT actor_id, reason FROM vehicle_lifecycle_audit WHERE vehicle_id = $1 AND event_type = 'vehicle.permanently_deleted'", [bare.id]);
  check(
    "34. Master Admin permanent delete requires reason and keeps immutable deletion audit",
    missingReason.status === 400 && bareDelete.status === 200 && !bareGone && bareAudit?.actor_id === adminUser.id && bareAudit?.reason === "QA legal review complete",
    `${missingReason.status}/${bareDelete.status} gone=${!bareGone} audit=${Boolean(bareAudit)}`,
  );

  // ------------------------------------------------------------------ reversal safe-failure block
  const pVin = randVin();
  const p = await createVehicle(admin.cookie, { vin: pVin });
  const q = await createVehicle(admin.cookie, { vin: pVin, duplicate_exception: true, duplicate_exception_reason: "QA reversal block fixture" });
  const pqMerge = await post(manager.cookie, "/api/vehicles/management/merge", { primaryId: p.id, secondaryIds: [q.id], confirm: true, confirmText: "MERGE" });
  const pqMergeId = pqMerge.data?.mergeId;
  if (pqMergeId) seeded.mergeIds.push(pqMergeId);
  if (pqMergeId) {
    await pool.query(
      `INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, notes, created_by, dealership_location_id)
       VALUES ($1, 'other', CURRENT_DATE, 'Post-merge activity blocks reversal', $2, $3)`,
      [p.id, adminUser.id, LOCATION_A.id],
    );
  }
  const blockedReverse = await post(admin.cookie, `/api/vehicles/management/merges/${pqMergeId}/reverse`, { reason: "Attempt reversal after subsequent activity", confirm: true, confirmText: "REVERSE" });
  const pqAfter = await one("SELECT status FROM vehicle_merges WHERE id = $1", [pqMergeId]);
  const qStill = await one("SELECT deleted_at, merged_into_vehicle_id FROM vehicles WHERE id = $1", [q.id]);
  check(
    "35. Reversal is blocked when subsequent activity makes automatic reversal unsafe",
    pqMerge.status === 200 && blockedReverse.status === 409 && blockedReverse.data?.code === "merge_reversal_review_required" && pqAfter?.status === "completed" && Boolean(qStill.deleted_at) && qStill.merged_into_vehicle_id === p.id,
    `${pqMerge.status}/${blockedReverse.status} ${blockedReverse.text.slice(0, 220)}`,
  );

  // ------------------------------------------------------------------ UI markers and orphan check
  const masterDetail = await get(admin.cookie, `/vehicles/${a.id}`);
  const managerDetail = await get(manager.cookie, `/vehicles/${a.id}`);
  const employeeDetail = await get(employee.cookie, `/vehicles/${a.id}`);
  const mergePage = await get(manager.cookie, `/vehicles/merge`);
  const vehicleListManager = await get(manager.cookie, "/vehicles");
  const vehicleListEmployee = await get(employee.cookie, "/vehicles");
  check(
    "36. More Actions menu separates Merge, Archive and Master Admin permanent delete",
    masterDetail.status === 200 && masterDetail.text.includes("data-vehicle-management-menu") && masterDetail.text.includes("Merge Duplicate Vehicles") && masterDetail.text.includes("Archive Vehicle") && masterDetail.text.includes("Permanently Delete Vehicle") &&
      managerDetail.status === 200 && managerDetail.text.includes("Archive Vehicle") && !managerDetail.text.includes("Permanently Delete Vehicle") &&
      employeeDetail.status === 200 && !employeeDetail.text.includes("data-vehicle-management-menu"),
    `${masterDetail.status}/${managerDetail.status}/${employeeDetail.status}`,
  );
  check(
    "37. Archived view, merge workspace and management links render for authorized roles",
    mergePage.status === 200 && mergePage.text.includes("Merge Duplicate Vehicles") && mergePage.text.includes("Step 1") &&
      vehicleListManager.status === 200 && vehicleListManager.text.includes("Archived Vehicles") && vehicleListManager.text.includes("Merge Duplicates") &&
      vehicleListEmployee.status === 200 && !vehicleListEmployee.text.includes("Archived Vehicles"),
    `${mergePage.status}/${vehicleListManager.status}/${vehicleListEmployee.status}`,
  );

  const orphanTx = await one("SELECT COUNT(*)::int AS c FROM title_transactions tx WHERE NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.id = tx.vehicle_id)");
  const orphanExpenses = await one("SELECT COUNT(*)::int AS c FROM expenses e WHERE e.vehicle_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.id = e.vehicle_id)");
  const orphanAttachments = await one("SELECT COUNT(*)::int AS c FROM attachments a WHERE a.entity_type = 'vehicle' AND NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.id = a.entity_id)");
  const orphanLinks = await one("SELECT COUNT(*)::int AS c FROM customer_vehicles cv WHERE cv.vehicle_id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.id = cv.vehicle_id)", [seeded.vehicleIds]);
  const orphanRecords = await one("SELECT COUNT(*)::int AS c FROM vehicle_merge_moved_records m WHERE m.merge_id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.id = m.moved_to_vehicle_id)", [seeded.mergeIds.length ? seeded.mergeIds : ["00000000-0000-0000-0000-000000000000"]]);
  check(
    "38. No orphaned title, expense, attachment, moved-record or test association records remain",
    orphanTx.c === 0 && orphanExpenses.c === 0 && orphanAttachments.c === 0 && orphanLinks.c === 0 && orphanRecords.c === 0,
    JSON.stringify({ orphanTx, orphanExpenses, orphanAttachments, orphanLinks, orphanRecords }),
  );

  const failed = results.filter((entry) => !entry.pass);
  console.log(`\n${results.length - failed.length}/${results.length} vehicle management checks passed`);
  if (failed.length) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error("QA vehicle management failed:", error);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
}
