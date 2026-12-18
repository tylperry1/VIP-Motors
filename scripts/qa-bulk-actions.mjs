/**
 * Focused QA verification for the shared bulk-action system.
 * Requires the app on BASE_URL and a migrated QA PostgreSQL DATABASE_URL.
 * All seeded records are isolated with a unique suffix and removed at the end;
 * append-only audit rows from the QA run remain in the QA database.
 */
import pg from "pg";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD;
const STAFF_EMAIL = process.env.QA_STAFF_EMAIL;
const STAFF_PASSWORD = process.env.QA_STAFF_PASSWORD;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
const seeded = {
  dealers: [],
  customers: [],
  vehicles: [],
  expenses: [],
  attachments: [],
  timeEntries: [],
  weeklyReportIds: [],
  weeklyRevisionIds: [],
};

function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
}

function assert(name, condition, detail = "") {
  if (!condition) {
    check(name, false, detail);
    throw new Error(`Assertion failed: ${name} ${detail}`);
  }
  check(name, true);
}

async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Login failed for ${email}: ${JSON.stringify(data)}`);
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  if (!cookie) throw new Error(`No session cookie for ${email}`);
  return cookie;
}

async function post(cookie, path, body) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

async function getPage(cookie, path) {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { Cookie: cookie },
    redirect: "manual",
  });
  return { status: response.status, html: await response.text() };
}

async function getJson(cookie, path) {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { Cookie: cookie },
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

async function one(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows[0];
}

async function cleanup() {
  try {
    if (seeded.weeklyRevisionIds.length) await pool.query("DELETE FROM weekly_report_revisions WHERE id = ANY($1::uuid[])", [seeded.weeklyRevisionIds]);
    if (seeded.weeklyReportIds.length) await pool.query("DELETE FROM weekly_reports WHERE id = ANY($1::uuid[])", [seeded.weeklyReportIds]);
    if (seeded.attachments.length) await pool.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [seeded.attachments]);
    if (seeded.timeEntries.length) await pool.query("DELETE FROM time_entries WHERE id = ANY($1::uuid[])", [seeded.timeEntries]);
    if (seeded.expenses.length) await pool.query("DELETE FROM expenses WHERE id = ANY($1::uuid[])", [seeded.expenses]);
    if (seeded.vehicles.length) await pool.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [seeded.vehicles]);
    if (seeded.customers.length) await pool.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customers]);
    if (seeded.dealers.length) await pool.query("DELETE FROM dealers WHERE id = ANY($1::uuid[])", [seeded.dealers]);
  } catch (error) {
    console.error("Cleanup warning:", error.message);
  }
}

async function main() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !STAFF_EMAIL || !STAFF_PASSWORD) {
    throw new Error("Set QA_ADMIN_EMAIL, QA_ADMIN_PASSWORD, QA_STAFF_EMAIL and QA_STAFF_PASSWORD to run this QA script.");
  }
  const adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const staffCookie = await login(STAFF_EMAIL, STAFF_PASSWORD);
  const admin = await one("SELECT id, email FROM users WHERE email = $1", [ADMIN_EMAIL]);
  const staff = await one("SELECT id, email FROM users WHERE email = $1", [STAFF_EMAIL]);
  assert("Admin and staff QA logins work", Boolean(adminCookie && staffCookie && admin && staff));

  const revision = await one(
    "SELECT id, md5(snapshot::text) AS snapshot_hash FROM weekly_report_revisions ORDER BY submitted_at DESC LIMIT 1",
  );
  assert("Submitted weekly report revision exists for snapshot preservation check", Boolean(revision?.id));

  const suffix = Date.now().toString(36).toUpperCase();
  const vin1 = `QA1${suffix.padEnd(14, "X").slice(0, 14)}`;
  const vin2 = `QA2${suffix.padEnd(14, "X").slice(0, 14)}`;
  const vin3 = `QA3${suffix.padEnd(14, "X").slice(0, 14)}`;
  const label = (name) => `Bulk QA ${name} ${suffix}`;
  const customerNumber = (name) => `BQA-${suffix}-${name}`;

  // ---------------------------------------------------------------- seed data
  const dClean = (await one("INSERT INTO dealers (name) VALUES ($1) RETURNING id", [label("Dealer Clean")])).id;
  const dRef = (await one("INSERT INTO dealers (name) VALUES ($1) RETURNING id", [label("Dealer Referenced")])).id;
  seeded.dealers.push(dClean, dRef);

  const insertCustomer = async (name) =>
    (await one(
      "INSERT INTO customers (first_name, last_name, customer_number) VALUES ($1, $2, $3) RETURNING id",
      ["BulkQA", `${name} ${suffix}`, customerNumber(name)],
    )).id;
  const cBlocked = await insertCustomer("Blocked");
  const cCleanOne = await insertCustomer("CleanOne");
  const cCleanTwo = await insertCustomer("CleanTwo");
  const cPurge = await insertCustomer("Purge");
  const cPreArchived = await insertCustomer("PreArchived");
  const cHistorical = await insertCustomer("Historical");
  seeded.customers.push(cBlocked, cCleanOne, cCleanTwo, cPurge, cPreArchived, cHistorical);
  await pool.query("UPDATE customers SET archived_at = now(), archived_by = $2 WHERE id = $1", [cPreArchived, admin.id]);

  const insertVehicle = async (vin, make, model, customerId = null) =>
    (await one(
      "INSERT INTO vehicles (vin, year, make, model, customer_id, status) VALUES ($1, 2020, $2, $3, $4, 'in_inventory') RETURNING id",
      [vin, make, model, customerId],
    )).id;
  const v1 = await insertVehicle(vin1, `BulkMake1${suffix}`, "BulkModel1", cBlocked);
  const v2 = await insertVehicle(vin2, `BulkMake2${suffix}`, "BulkModel2");
  const v3 = await insertVehicle(vin3, `BulkMake3${suffix}`, "BulkModel3");
  seeded.vehicles.push(v1, v2, v3);
  await pool.query(
    "INSERT INTO customer_vehicles (customer_id, vehicle_id, relationship, is_current, start_date) VALUES ($1, $2, 'customer', false, CURRENT_DATE)",
    [cHistorical, v3],
  );

  const insertTitleRecord = async (vehicleId) =>
    (await one(
      "INSERT INTO title_records (vehicle_id, title_status, title_holder, title_location, deal_number) VALUES ($1, 'waiting_to_receive', 'VIP Motors', 'Office', $2) RETURNING id",
      [vehicleId, `BQA-DEAL-${suffix}`],
    )).id;
  const tr1 = await insertTitleRecord(v1);
  const tr2 = await insertTitleRecord(v2);

  const ct1 = (await one(
    `INSERT INTO customer_transfers (vehicle_id, customer_id, customer_name, current_title_state, destination_title_state, date_requested, status)
     VALUES ($1, $2, $3, 'OH', 'OH', '2026-12-16', 'needs_transfer') RETURNING id`,
    [v1, cBlocked, label("Transfer")],
  )).id;

  const tt1 = (await one(
    `INSERT INTO title_transactions
       (vehicle_id, transaction_type, transaction_date, previous_holder, new_holder, previous_location, new_location,
        party_type, party_name, dealer_id, customer_id, customer_transfer_id, notes, created_by)
     VALUES ($1, 'other', '2026-12-16', 'VIP Motors', 'VIP Motors', 'Office', 'Office',
             'dealer', $2, $3, $4, $5, $6, $7) RETURNING id`,
    [v1, label("Dealer Referenced"), dRef, cBlocked, ct1, `Bulk QA title activity ${suffix}`, admin.id],
  )).id;

  const e1 = (await one(
    `INSERT INTO expenses (expense_date, description, category, amount, payment_method, vehicle_id, dealer_id, customer_id)
     VALUES ('2026-12-17', $1, 'other', 12.34, 'cash', $2, $3, $4) RETURNING id`,
    [label("Expense"), v1, dRef, cBlocked],
  )).id;
  seeded.expenses.push(e1);

  const insertAttachment = async (entityType, entityId, filename, category = "other") =>
    (await one(
      `INSERT INTO attachments (entity_type, entity_id, original_filename, storage_path, category, mime_type, file_size, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, 'application/pdf', 123, $6) RETURNING id`,
      [entityType, entityId, filename, `bulk-qa/${suffix}/${filename}`, category, admin.id],
    )).id;
  const aReceipt = await insertAttachment("expense", e1, `bulk-qa-receipt-${suffix}.pdf`, "receipt");
  const aClean = await insertAttachment("customer", cCleanOne, `bulk-qa-clean-${suffix}.pdf`, "other");
  seeded.attachments.push(aReceipt, aClean);
  // Customer cCleanOne has a linked attachment, which is preserved if the customer is archived.

  const insertTimeEntry = async (clockIn, clockOut, notes) =>
    (await one(
      `INSERT INTO time_entries (user_id, clock_in, clock_out, break_minutes, total_hours, notes, original_clock_in, original_clock_out, created_by)
       VALUES ($1, $2, $3, 0, 8, $4, $2, $3, $1) RETURNING id`,
      [admin.id, clockIn, clockOut, notes],
    )).id;
  const te1 = await insertTimeEntry("2026-12-15T14:00:00Z", "2026-12-15T22:00:00Z", label("Time in submitted report"));
  const te2 = await insertTimeEntry("2026-11-10T14:00:00Z", "2026-11-10T22:00:00Z", label("Clean time entry"));
  const te3 = (
    await one(
      `INSERT INTO time_entries (user_id, clock_in, break_minutes, notes, original_clock_in, created_by)
       VALUES ($1, now(), 0, $2, now(), $1) RETURNING id`,
      [staff.id, label("Open shift")],
    )
  ).id;
  seeded.timeEntries.push(te1, te2, te3);

  // Submit the admin's weekly report for the week containing te1 so the
  // submitted-report locks have a guaranteed fixture regardless of earlier QA runs.
  const submitTimeReport = await post(adminCookie, "/api/weekly-summary/submit", { userId: admin.id, weekStart: "2026-12-14" });
  assert(
    "Submitted weekly report fixture for time entry lock is created",
    (submitTimeReport.status === 200 || submitTimeReport.status === 201) && Boolean(submitTimeReport.data?.report?.id),
    JSON.stringify(submitTimeReport.data),
  );
  if (submitTimeReport.data?.report?.id) seeded.weeklyRevisionIds.push(submitTimeReport.data.report.id);
  if (submitTimeReport.data?.report?.reportId) seeded.weeklyReportIds.push(submitTimeReport.data.report.reportId);

  const auditCount = async (actorEmail, eventType) =>
    Number(
      (await one("SELECT COUNT(*)::int AS count FROM audit_log WHERE actor_email = $1 AND event_type = $2", [actorEmail, eventType]))
        ?.count ?? 0,
    );

  // ---------------------------------------------------------------- customer protection + atomic rollback
  const previewBlocked = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "customer", ids: [cBlocked] });
  assert("Preview customer with active vehicle/title returns 200", previewBlocked.status === 200, JSON.stringify(previewBlocked.data));
  assert(
    "Customer with active vehicle and open title is blocked from archive",
    previewBlocked.data.preview?.canArchiveAll === false && previewBlocked.data.preview?.archiveBlockReasons?.length > 0,
    JSON.stringify(previewBlocked.data),
  );
  assert(
    "Preview lists related vehicles and open title records",
    previewBlocked.data.preview?.dependencies?.some((entry) => entry.label === "Active vehicles" && entry.count >= 1) &&
      previewBlocked.data.preview?.dependencies?.some((entry) => entry.label === "Open title records" && entry.count >= 1),
    JSON.stringify(previewBlocked.data.preview?.dependencies),
  );
  const archiveBlocked = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "customer", ids: [cBlocked] });
  assert("Blocked customer archive returns 409", archiveBlocked.status === 409, JSON.stringify(archiveBlocked.data));
  assert("Blocked customer remains active", (await one("SELECT archived_at FROM customers WHERE id = $1", [cBlocked])).archived_at === null);

  const mixedBlocked = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "customer", ids: [cBlocked, cCleanOne] });
  assert("Mixed selection with one blocked customer fails atomically (409)", mixedBlocked.status === 409, JSON.stringify(mixedBlocked.data));
  const cleanAfterMixed = await one("SELECT archived_at FROM customers WHERE id = $1", [cCleanOne]);
  assert("Clean customer in failed mixed batch was NOT archived (transaction rollback)", cleanAfterMixed.archived_at === null);
  const singleArchiveBlocked = await post(adminCookie, `/api/customers/${cBlocked}/archive`, { archived: true });
  assert(
    "Single customer archive also blocks active vehicle/title dependencies",
    singleArchiveBlocked.status === 409 &&
      (await one("SELECT archived_at FROM customers WHERE id = $1", [cBlocked])).archived_at === null,
    JSON.stringify(singleArchiveBlocked.data),
  );
  const historicalPreview = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "customer", ids: [cHistorical] });
  assert(
    "Historical non-current customer_vehicles link does not block customer archive",
    historicalPreview.status === 200 &&
      historicalPreview.data.preview?.canArchiveAll === true &&
      !historicalPreview.data.preview?.dependencies?.some((entry) => entry.label === "Active vehicles"),
    JSON.stringify(historicalPreview.data),
  );
  const historicalArchive = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "customer", ids: [cHistorical] });
  assert("Customer with only historical vehicle link archives successfully", historicalArchive.status === 200 && historicalArchive.data.processed === 1);
  const historicalRestore = await post(adminCookie, "/api/bulk-actions/restore", { recordType: "customer", ids: [cHistorical] });
  assert("Historical-link customer restores successfully", historicalRestore.status === 200 && historicalRestore.data.processed === 1);
  const preArchivedMixed = await post(adminCookie, "/api/bulk-actions/archive", {
    recordType: "customer",
    ids: [cCleanOne, cPreArchived],
  });
  assert("Batch containing already-archived record fails atomically (409)", preArchivedMixed.status === 409);
  assert(
    "Clean customer stays active after stale-selection failure",
    (await one("SELECT archived_at FROM customers WHERE id = $1", [cCleanOne])).archived_at === null,
  );

  // ---------------------------------------------------------------- bulk archive + restore + audit
  const archiveCustomers = await post(adminCookie, "/api/bulk-actions/archive", {
    recordType: "customer",
    ids: [cCleanOne, cCleanTwo],
  });
  assert(
    "Bulk archive two customers succeeds with a processed count message",
    archiveCustomers.status === 200 &&
      archiveCustomers.data.processed === 2 &&
      archiveCustomers.data.requested === 2 &&
      String(archiveCustomers.data.message).includes("2 of 2 records processed"),
    JSON.stringify(archiveCustomers.data),
  );
  const archivedRows = await pool.query("SELECT id, archived_at, archived_by FROM customers WHERE id = ANY($1::uuid[])", [
    [cCleanOne, cCleanTwo],
  ]);
  assert(
    "Archived customers record who archived them and when",
    archivedRows.rows.every((row) => row.archived_at !== null && row.archived_by === admin.id),
    JSON.stringify(archivedRows.rows),
  );
  assert(
    "Bulk archive writes audit_log row with actor and selected IDs",
    Boolean(
      await one(
        "SELECT id FROM audit_log WHERE event_type = 'bulk.archive' AND actor_id = $1 AND details->>'recordType' = 'customer' AND (details->'records')::text LIKE $2",
        [admin.id, `%${cCleanOne}%`],
      ),
    ),
  );
  const customersPageArchived = await getPage(adminCookie, "/customers");
  assert(
    "Archived customers are hidden from active customers list",
    customersPageArchived.status === 200 &&
      !customersPageArchived.html.includes(customerNumber("CleanOne")) &&
      !customersPageArchived.html.includes(customerNumber("CleanTwo")),
  );
  const staffRestore = await post(staffCookie, "/api/bulk-actions/restore", { recordType: "customer", ids: [cCleanOne] });
  assert("Regular user cannot restore archived records (403)", staffRestore.status === 403, JSON.stringify(staffRestore.data));
  const staffDelete = await post(staffCookie, "/api/bulk-actions/delete", {
    recordType: "customer",
    ids: [cPurge],
    confirm: true,
  });
  assert("Regular user cannot permanently delete records (403)", staffDelete.status === 403, JSON.stringify(staffDelete.data));

  // Recently Deleted page is admin-only and shows the archived records.
  const deletedPageAdmin = await getPage(adminCookie, "/settings/recently-deleted");
  assert(
    "Recently Deleted page shows archived customer to admin",
    deletedPageAdmin.status === 200 && deletedPageAdmin.html.includes(customerNumber("CleanOne")),
  );
  const deletedPageStaff = await getPage(staffCookie, "/settings/recently-deleted");
  assert("Recently Deleted page is not available to regular user", deletedPageStaff.status !== 200 || !deletedPageStaff.html.includes("Recently Deleted"));

  const restoreCustomers = await post(adminCookie, "/api/bulk-actions/restore", {
    recordType: "customer",
    ids: [cCleanOne, cCleanTwo],
  });
  assert(
    "Admin restores archived customers in bulk",
    restoreCustomers.status === 200 &&
      restoreCustomers.data.processed === 2 &&
      String(restoreCustomers.data.message).includes("Restored 2"),
    JSON.stringify(restoreCustomers.data),
  );
  const restoredRows = await pool.query("SELECT id, archived_at, archived_by FROM customers WHERE id = ANY($1::uuid[])", [
    [cCleanOne, cCleanTwo],
  ]);
  assert("Restored customers are active and have no archived_by", restoredRows.rows.every((row) => row.archived_at === null && row.archived_by === null));
  assert(
    "Restore records a customer activity entry",
    Number((await one("SELECT COUNT(*)::int AS count FROM customer_activities WHERE customer_id = $1 AND activity_type = 'customer.restored'", [cCleanOne])).count) >= 1,
  );
  assert(
    "Bulk restore writes audit_log row",
    (await auditCount(admin.email, "bulk.restore")) >= 1 && (await auditCount(admin.email, "bulk.archive")) >= 1,
  );

  // Archive one customer again and verify includeDeleted preview + Recently Deleted page.
  await post(adminCookie, "/api/bulk-actions/archive", { recordType: "customer", ids: [cCleanTwo] });
  const deletedPreview = await post(adminCookie, "/api/bulk-actions/preview", {
    recordType: "customer",
    ids: [cCleanTwo],
    includeDeleted: true,
  });
  assert(
    "Recently Deleted preview identifies archived record",
    deletedPreview.status === 200 && deletedPreview.data.preview?.items?.[0]?.deleted === true,
    JSON.stringify(deletedPreview.data),
  );
  const restoreSingle = await post(adminCookie, "/api/bulk-actions/restore", { recordType: "customer", ids: [cCleanTwo] });
  assert("Admin restores single archived customer", restoreSingle.status === 200 && restoreSingle.data.processed === 1);

  // ---------------------------------------------------------------- permanent delete admin-only
  const purgePreview = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "customer", ids: [cPurge] });
  assert(
    "Admin preview offers permanent delete for an unlinked record",
    purgePreview.status === 200 &&
      purgePreview.data.preview?.adminCanDelete === true &&
      purgePreview.data.preview?.canDeleteAll === true &&
      purgePreview.data.preview?.canArchiveAll === true,
    JSON.stringify(purgePreview.data),
  );
  const purgeNoConfirm = await post(adminCookie, "/api/bulk-actions/delete", { recordType: "customer", ids: [cPurge] });
  assert("Permanent delete requires explicit confirmation", purgeNoConfirm.status === 400, JSON.stringify(purgeNoConfirm.data));
  const purgeCustomer = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "customer",
    ids: [cPurge],
    confirm: true,
  });
  assert(
    "Admin permanently deletes unlinked customer",
    purgeCustomer.status === 200 && purgeCustomer.data.processed === 1,
    JSON.stringify(purgeCustomer.data),
  );
  assert("Permanently deleted customer row is gone", !(await one("SELECT id FROM customers WHERE id = $1", [cPurge])));
  const purgeWithHistory = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "customer",
    ids: [cCleanOne],
    confirm: true,
  });
  assert(
    "Customer with activity history is blocked from permanent deletion",
    purgeWithHistory.status === 409 && Boolean(await one("SELECT id FROM customers WHERE id = $1", [cCleanOne])),
    JSON.stringify(purgeWithHistory.data),
  );

  // ---------------------------------------------------------------- dealers directory protection
  const dealerBlockedPreview = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "dealer", ids: [dRef] });
  assert(
    "Referenced dealer preview shows title/expense references and blocks archive",
    dealerBlockedPreview.status === 200 &&
      dealerBlockedPreview.data.preview?.canArchiveAll === false &&
      dealerBlockedPreview.data.preview?.canDeleteAll === false &&
      dealerBlockedPreview.data.preview?.dependencies?.some((entry) => entry.label === "Title activities" && entry.count >= 1) &&
      dealerBlockedPreview.data.preview?.dependencies?.some((entry) => entry.label === "Expenses" && entry.count >= 1),
    JSON.stringify(dealerBlockedPreview.data),
  );
  const dealerBlockedArchive = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "dealer", ids: [dRef] });
  assert("Referenced dealer archive is blocked (409)", dealerBlockedArchive.status === 409);
  const dealerBlockedDelete = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "dealer",
    ids: [dRef],
    confirm: true,
  });
  assert("Referenced dealer permanent delete is blocked", dealerBlockedDelete.status === 409);
  assert("Referenced dealer still exists", Boolean(await one("SELECT id FROM dealers WHERE id = $1", [dRef])));

  const staffDealerArchive = await post(staffCookie, "/api/bulk-actions/archive", { recordType: "dealer", ids: [dClean] });
  assert("Regular user cannot archive dealers (403)", staffDealerArchive.status === 403, JSON.stringify(staffDealerArchive.data));
  const adminDealerArchive = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "dealer", ids: [dClean] });
  assert("Admin archives unreferenced dealer", adminDealerArchive.status === 200 && adminDealerArchive.data.processed === 1);
  const dealerRow = await one("SELECT deleted_at, deleted_by FROM dealers WHERE id = $1", [dClean]);
  assert("Dealer soft delete records deleted_by and timestamp", dealerRow.deleted_at !== null && dealerRow.deleted_by === admin.id);
  const dealersPageArchived = await getPage(adminCookie, "/dealers");
  assert("Archived dealer is hidden from active dealer list", dealersPageArchived.status === 200 && !dealersPageArchived.html.includes(label("Dealer Clean")));
  const restoreDealer = await post(adminCookie, "/api/bulk-actions/restore", { recordType: "dealer", ids: [dClean] });
  assert("Admin restores archived dealer", restoreDealer.status === 200 && restoreDealer.data.processed === 1);
  const dealersPageRestored = await getPage(adminCookie, "/dealers");
  assert("Restored dealer reappears in dealer list", dealersPageRestored.status === 200 && dealersPageRestored.html.includes(label("Dealer Clean")));
  const purgeDealer = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "dealer",
    ids: [dClean],
    confirm: true,
  });
  assert("Admin permanently deletes unreferenced dealer", purgeDealer.status === 200 && purgeDealer.data.processed === 1);
  assert("Permanently deleted dealer row is gone", !(await one("SELECT id FROM dealers WHERE id = $1", [dClean])));

  // ---------------------------------------------------------------- vehicle protection
  const vehiclePreview = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "vehicle", ids: [v1] });
  assert(
    "Vehicle preview lists linked title/expense/transfer/attachment information",
    vehiclePreview.status === 200 &&
      vehiclePreview.data.preview?.canArchiveAll === true &&
      vehiclePreview.data.preview?.canDeleteAll === false &&
      vehiclePreview.data.preview?.dependencies?.some((entry) => entry.label === "Title activities" && entry.count >= 1) &&
      vehiclePreview.data.preview?.dependencies?.some((entry) => entry.label === "Expenses" && entry.count >= 1) &&
      vehiclePreview.data.preview?.dependencies?.some((entry) => entry.label === "Customer title transfers" && entry.count >= 1) &&
      vehiclePreview.data.preview?.deleteBlockReasons?.length > 0,
    JSON.stringify(vehiclePreview.data),
  );
  const staffVehicleArchive = await post(staffCookie, "/api/bulk-actions/archive", { recordType: "vehicle", ids: [v1] });
  assert("Regular user cannot archive vehicles (403)", staffVehicleArchive.status === 403, JSON.stringify(staffVehicleArchive.data));
  const vehicleDeleteBlocked = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "vehicle",
    ids: [v1],
    confirm: true,
  });
  assert("Vehicle with title history/expenses/transfers is blocked from permanent delete", vehicleDeleteBlocked.status === 409, JSON.stringify(vehicleDeleteBlocked.data));
  const vehicleChildrenStillThere = await one(
    `SELECT
       (SELECT COUNT(*)::int FROM vehicles WHERE id = $1) AS vehicle,
       (SELECT COUNT(*)::int FROM title_records WHERE id = $2) AS title_record,
       (SELECT COUNT(*)::int FROM title_transactions WHERE id = $3) AS title_activity,
       (SELECT COUNT(*)::int FROM customer_transfers WHERE id = $4) AS transfer,
       (SELECT COUNT(*)::int FROM expenses WHERE id = $5) AS expense`,
    [v1, tr1, tt1, ct1, e1],
  );
  assert(
    "Failed vehicle delete leaves vehicle and all linked records intact",
    Object.values(vehicleChildrenStillThere).every((value) => Number(value) === 1),
    JSON.stringify(vehicleChildrenStillThere),
  );

  // ---------------------------------------------------------------- title records (record + linked vehicle)
  const staffTitleRecordArchive = await post(staffCookie, "/api/bulk-actions/archive", { recordType: "title_record", ids: [tr2] });
  assert("Regular user cannot archive title records (403)", staffTitleRecordArchive.status === 403);
  const titleRecordDelete = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "title_record",
    ids: [tr2],
    confirm: true,
  });
  assert("Title record cannot be permanently deleted separately (409)", titleRecordDelete.status === 409);
  const archiveTitleRecord = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "title_record", ids: [tr2] });
  assert("Admin archives title record", archiveTitleRecord.status === 200 && archiveTitleRecord.data.processed === 1);
  const titleArchived = await one(
    `SELECT tr.deleted_at AS record_deleted_at, tr.deleted_by AS record_deleted_by,
            v.deleted_at AS vehicle_deleted_at, v.deleted_by AS vehicle_deleted_by
       FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id WHERE tr.id = $1`,
    [tr2],
  );
  assert(
    "Archiving title record also archives linked vehicle and records actor",
    titleArchived.record_deleted_at !== null &&
      titleArchived.vehicle_deleted_at !== null &&
      titleArchived.record_deleted_by === admin.id &&
      titleArchived.vehicle_deleted_by === admin.id,
    JSON.stringify(titleArchived),
  );
  const vehiclesPageAfterTitleArchive = await getPage(adminCookie, "/vehicles");
  const titleRecordsPageAfterArchive = await getPage(adminCookie, "/vehicles?view=title_records");
  assert(
    "Archived title record and linked vehicle are hidden from active lists",
    vehiclesPageAfterTitleArchive.status === 200 &&
      !vehiclesPageAfterTitleArchive.html.includes(`BulkMake2${suffix}`) &&
      titleRecordsPageAfterArchive.status === 200 &&
      !titleRecordsPageAfterArchive.html.includes(`BulkMake2${suffix}`),
  );
  const restoreTitleRecord = await post(adminCookie, "/api/bulk-actions/restore", { recordType: "title_record", ids: [tr2] });
  assert(
    "Admin restores title record and response reports linked vehicle affected ID",
    restoreTitleRecord.status === 200 &&
      restoreTitleRecord.data.processed === 1 &&
      Array.isArray(restoreTitleRecord.data.affectedIds) &&
      restoreTitleRecord.data.affectedIds.includes(tr2) &&
      restoreTitleRecord.data.affectedIds.includes(v2),
    JSON.stringify(restoreTitleRecord.data),
  );
  const staleVehicleDelete = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "vehicle",
    ids: [v2],
    confirm: true,
    deletedOnly: true,
  });
  assert(
    "Recently Deleted purge rejects an active restored vehicle (deletedOnly)",
    staleVehicleDelete.status === 409 && Boolean(await one("SELECT id FROM vehicles WHERE id = $1", [v2])),
    JSON.stringify(staleVehicleDelete.data),
  );
  const titleRestored = await one(
    `SELECT tr.deleted_at AS record_deleted_at, v.deleted_at AS vehicle_deleted_at
       FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id WHERE tr.id = $1`,
    [tr2],
  );
  assert("Restoring title record restores linked vehicle", titleRestored.record_deleted_at === null && titleRestored.vehicle_deleted_at === null);
  const titleRecordsPageRestored = await getPage(adminCookie, "/vehicles?view=title_records");
  assert("Restored title record is back on Title Records page", titleRecordsPageRestored.status === 200 && titleRecordsPageRestored.html.includes(`BulkMake2${suffix}`));

  // ---------------------------------------------------------------- title activity
  const staffActivityArchive = await post(staffCookie, "/api/bulk-actions/archive", { recordType: "title_activity", ids: [tt1] });
  assert("Regular user cannot archive title activities (403)", staffActivityArchive.status === 403);
  const activityPreview = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "title_activity", ids: [tt1] });
  assert(
    "Title activity preview blocks permanent delete when in submitted report and linked",
    activityPreview.status === 200 &&
      activityPreview.data.preview?.canArchiveAll === true &&
      activityPreview.data.preview?.canDeleteAll === false &&
      activityPreview.data.preview?.deleteBlockReasons?.length > 0,
    JSON.stringify(activityPreview.data),
  );
  const activityDeleteBlocked = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "title_activity",
    ids: [tt1],
    confirm: true,
  });
  assert("Title activity in submitted weekly report cannot be permanently deleted (409)", activityDeleteBlocked.status === 409);
  const activityArchive = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "title_activity", ids: [tt1] });
  assert("Admin archives title activity", activityArchive.status === 200 && activityArchive.data.processed === 1);
  const vehiclePageAfterActivityArchive = await getPage(adminCookie, `/vehicles/${v1}`);
  assert(
    "Archived title activity is hidden from vehicle title history",
    vehiclePageAfterActivityArchive.status === 200 && !vehiclePageAfterActivityArchive.html.includes(`Bulk QA title activity ${suffix}`),
  );
  const activityRestore = await post(adminCookie, "/api/bulk-actions/restore", { recordType: "title_activity", ids: [tt1] });
  assert("Admin restores title activity", activityRestore.status === 200 && activityRestore.data.processed === 1);
  const vehiclePageAfterActivityRestore = await getPage(adminCookie, `/vehicles/${v1}`);
  assert(
    "Restored title activity reappears in vehicle title history",
    vehiclePageAfterActivityRestore.status === 200 && vehiclePageAfterActivityRestore.html.includes(`Bulk QA title activity ${suffix}`),
  );

  // ---------------------------------------------------------------- customer title transfer
  const staffTransferArchive = await post(staffCookie, "/api/bulk-actions/archive", { recordType: "transfer", ids: [ct1] });
  assert("Regular user cannot archive customer title transfers (403)", staffTransferArchive.status === 403);
  const transferPreview = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "transfer", ids: [ct1] });
  assert(
    "Transfer preview blocks permanent delete with linked title history/report",
    transferPreview.status === 200 &&
      transferPreview.data.preview?.canArchiveAll === true &&
      transferPreview.data.preview?.canDeleteAll === false &&
      transferPreview.data.preview?.deleteBlockReasons?.length > 0,
    JSON.stringify(transferPreview.data),
  );
  const transferDeleteBlocked = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "transfer",
    ids: [ct1],
    confirm: true,
  });
  assert("Transfer with linked history cannot be permanently deleted (409)", transferDeleteBlocked.status === 409);
  const transferArchive = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "transfer", ids: [ct1] });
  assert("Admin archives customer title transfer", transferArchive.status === 200 && transferArchive.data.processed === 1);
  const transferRestore = await post(adminCookie, "/api/bulk-actions/restore", { recordType: "transfer", ids: [ct1] });
  assert("Admin restores customer title transfer", transferRestore.status === 200 && transferRestore.data.processed === 1);

  // ---------------------------------------------------------------- expenses + receipt lock
  const staffExpenseArchive = await post(staffCookie, "/api/bulk-actions/archive", { recordType: "expense", ids: [e1] });
  assert("Regular user cannot archive expenses (403)", staffExpenseArchive.status === 403);
  const expensePreview = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "expense", ids: [e1] });
  assert(
    "Expense preview shows receipt and submitted report dependencies and blocks permanent delete",
    expensePreview.status === 200 &&
      expensePreview.data.preview?.canArchiveAll === true &&
      expensePreview.data.preview?.canDeleteAll === false &&
      expensePreview.data.preview?.dependencies?.some((entry) => entry.label === "Receipts & documents" && entry.count >= 1) &&
      expensePreview.data.preview?.dependencies?.some((entry) => entry.label === "Submitted weekly reports" && entry.count >= 1),
    JSON.stringify(expensePreview.data),
  );
  const expenseDeleteBlocked = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "expense",
    ids: [e1],
    confirm: true,
  });
  assert("Expense with receipt/submitted report cannot be permanently deleted (409)", expenseDeleteBlocked.status === 409);
  const expenseArchive = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "expense", ids: [e1] });
  assert("Admin archives expense", expenseArchive.status === 200 && expenseArchive.data.processed === 1);
  const expenseRow = await one("SELECT deleted_at, deleted_by FROM expenses WHERE id = $1", [e1]);
  assert("Archived expense keeps soft-delete metadata", expenseRow.deleted_at !== null && expenseRow.deleted_by === admin.id);
  const expenseRestore = await post(adminCookie, "/api/bulk-actions/restore", { recordType: "expense", ids: [e1] });
  assert("Admin restores expense", expenseRestore.status === 200 && expenseRestore.data.processed === 1);

  const lockedReceiptStaff = await post(staffCookie, "/api/bulk-actions/archive", { recordType: "attachment", ids: [aReceipt] });
  const lockedReceiptAdmin = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "attachment", ids: [aReceipt] });
  const lockedReceiptPurge = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "attachment",
    ids: [aReceipt],
    confirm: true,
  });
  assert(
    "Receipt locked by submitted weekly report is blocked for archive and permanent delete",
    [403, 409].includes(lockedReceiptStaff.status) && lockedReceiptAdmin.status === 409 && lockedReceiptPurge.status === 409,
    `${lockedReceiptStaff.status}/${lockedReceiptAdmin.status}/${lockedReceiptPurge.status}`,
  );
  assert("Locked receipt still exists and is active", Boolean(await one("SELECT id FROM attachments WHERE id = $1 AND deleted_at IS NULL", [aReceipt])));

  // ---------------------------------------------------------------- receipts/documents archive + restore + purge
  const staffAttachmentPreview = await post(staffCookie, "/api/bulk-actions/preview", { recordType: "attachment", ids: [aClean] });
  assert(
    "Regular user cannot preview bulk attachment actions (403)",
    staffAttachmentPreview.status === 403,
    JSON.stringify(staffAttachmentPreview.data),
  );
  const staffAttachmentArchive = await post(staffCookie, "/api/bulk-actions/archive", { recordType: "attachment", ids: [aClean] });
  assert("Regular user cannot bulk archive attachments (403)", staffAttachmentArchive.status === 403);
  assert("Attachment stays active after rejected staff archive", (await one("SELECT deleted_at FROM attachments WHERE id = $1", [aClean])).deleted_at === null);
  const adminAttachmentPreview = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "attachment", ids: [aClean] });
  assert(
    "Admin preview allows attachment archive and permanent delete",
    adminAttachmentPreview.status === 200 &&
      adminAttachmentPreview.data.preview?.canArchiveAll === true &&
      adminAttachmentPreview.data.preview?.canDeleteAll === true &&
      adminAttachmentPreview.data.preview?.adminCanDelete === true,
    JSON.stringify(adminAttachmentPreview.data),
  );
  const adminAttachmentArchive = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "attachment", ids: [aClean] });
  assert("Admin can archive attachment", adminAttachmentArchive.status === 200 && adminAttachmentArchive.data.processed === 1);
  const attachmentRow = await one("SELECT deleted_at, deleted_by FROM attachments WHERE id = $1", [aClean]);
  assert("Attachment soft delete records deleted_by admin user", attachmentRow.deleted_at !== null && attachmentRow.deleted_by === admin.id);
  const attachmentFileDeleted = await fetch(`${BASE_URL}/api/attachments/${aClean}/file`, {
    headers: { Cookie: adminCookie },
    redirect: "manual",
  });
  assert("Archived attachment file route returns 404", attachmentFileDeleted.status === 404, String(attachmentFileDeleted.status));
  const attachmentList = await getJson(adminCookie, `/api/attachments?entityType=customer&entityId=${cCleanOne}`);
  assert(
    "Archived attachment is hidden from attachments API",
    attachmentList.status === 200 && !(attachmentList.data.attachments ?? []).some((item) => item.id === aClean),
    JSON.stringify(attachmentList.data),
  );
  const staffAttachmentRestore = await post(staffCookie, "/api/bulk-actions/restore", { recordType: "attachment", ids: [aClean] });
  assert("Regular user cannot restore attachments (403)", staffAttachmentRestore.status === 403);
  const adminAttachmentRestore = await post(adminCookie, "/api/bulk-actions/restore", { recordType: "attachment", ids: [aClean] });
  assert("Admin restores archived attachment", adminAttachmentRestore.status === 200 && adminAttachmentRestore.data.processed === 1);
  const attachmentListRestored = await getJson(adminCookie, `/api/attachments?entityType=customer&entityId=${cCleanOne}`);
  assert(
    "Restored attachment returns to attachments API",
    attachmentListRestored.status === 200 && (attachmentListRestored.data.attachments ?? []).some((item) => item.id === aClean),
  );
  await post(adminCookie, "/api/bulk-actions/archive", { recordType: "attachment", ids: [aClean] });
  const purgeAttachment = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "attachment",
    ids: [aClean],
    confirm: true,
  });
  assert("Admin permanently deletes archived attachment", purgeAttachment.status === 200 && purgeAttachment.data.processed === 1);
  assert("Permanently deleted attachment row is gone", !(await one("SELECT id FROM attachments WHERE id = $1", [aClean])));

  // ---------------------------------------------------------------- timesheet entries + audit history
  const staffTimeArchive = await post(staffCookie, "/api/bulk-actions/archive", { recordType: "time_entry", ids: [te1] });
  assert("Regular user cannot archive timesheet entries (403)", staffTimeArchive.status === 403);
  const timePreviewLocked = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "time_entry", ids: [te1] });
  assert(
    "Timesheet entry preview blocks permanent delete when included in submitted report",
    timePreviewLocked.status === 200 &&
      timePreviewLocked.data.preview?.canArchiveAll === true &&
      timePreviewLocked.data.preview?.canDeleteAll === false &&
      timePreviewLocked.data.preview?.deleteBlockReasons?.length > 0,
    JSON.stringify(timePreviewLocked.data),
  );
  const timePreviewClean = await post(adminCookie, "/api/bulk-actions/preview", { recordType: "time_entry", ids: [te2] });
  assert(
    "Clean timesheet entry preview allows admin permanent delete",
    timePreviewClean.status === 200 && timePreviewClean.data.preview?.canDeleteAll === true,
    JSON.stringify(timePreviewClean.data),
  );
  const timeDeleteLocked = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "time_entry",
    ids: [te1],
    confirm: true,
  });
  assert("Timesheet entry in submitted weekly report is blocked from permanent delete (409)", timeDeleteLocked.status === 409);
  const archiveTime = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "time_entry", ids: [te1, te2] });
  assert(
    "Admin bulk archives two timesheet entries",
    archiveTime.status === 200 && archiveTime.data.processed === 2 && String(archiveTime.data.message).includes("2 of 2 records processed"),
    JSON.stringify(archiveTime.data),
  );
  const timeRowsArchived = await pool.query("SELECT id, deleted_at, deleted_by FROM time_entries WHERE id = ANY($1::uuid[])", [[te1, te2]]);
  assert(
    "Timesheet entries record deleted_by and timestamp",
    timeRowsArchived.rows.every((row) => row.deleted_at !== null && row.deleted_by === admin.id),
    JSON.stringify(timeRowsArchived.rows),
  );
  const deletionAudits = await pool.query(
    "SELECT id, action, changed_by, reason FROM time_entry_audits WHERE time_entry_id = ANY($1::uuid[]) AND action = 'deletion'",
    [[te1, te2]],
  );
  assert(
    "Timesheet archive writes time_entry_audits deletion rows for both entries",
    deletionAudits.rows.length === 2 && deletionAudits.rows.every((row) => row.changed_by === admin.id && row.reason === "Archived in bulk"),
    JSON.stringify(deletionAudits.rows),
  );
  const timesheetApiArchived = await getJson(adminCookie, `/api/timesheet?userId=${admin.id}&from=2026-11-01&to=2026-12-31`);
  assert(
    "Archived timesheet entries are excluded from timesheet API",
    timesheetApiArchived.status === 200 &&
      !(timesheetApiArchived.data.entries ?? []).some((entry) => entry.id === te1 || entry.id === te2),
    JSON.stringify(timesheetApiArchived.data).slice(0, 300),
  );
  const restoreTime = await post(adminCookie, "/api/bulk-actions/restore", { recordType: "time_entry", ids: [te1, te2] });
  assert("Admin restores timesheet entries", restoreTime.status === 200 && restoreTime.data.processed === 2);
  const timeRowsRestored = await pool.query("SELECT id, deleted_at, deleted_by FROM time_entries WHERE id = ANY($1::uuid[])", [[te1, te2]]);
  assert("Restored timesheet entries are active", timeRowsRestored.rows.every((row) => row.deleted_at === null && row.deleted_by === null));
  const restorationAudits = await pool.query(
    "SELECT id, action, changed_by FROM time_entry_audits WHERE time_entry_id = ANY($1::uuid[]) AND action = 'restoration'",
    [[te1, te2]],
  );
  assert(
    "Timesheet restore writes restoration audit rows",
    restorationAudits.rows.length === 2 && restorationAudits.rows.every((row) => row.changed_by === admin.id),
    JSON.stringify(restorationAudits.rows),
  );
  const timesheetApiRestored = await getJson(adminCookie, `/api/timesheet?userId=${admin.id}&from=2026-11-01&to=2026-12-31`);
  assert(
    "Restored timesheet entries return to timesheet API",
    timesheetApiRestored.status === 200 &&
      [te1, te2].every((id) => (timesheetApiRestored.data.entries ?? []).some((entry) => entry.id === id)),
  );
  const purgeTime = await post(adminCookie, "/api/bulk-actions/delete", {
    recordType: "time_entry",
    ids: [te2],
    confirm: true,
  });
  assert("Admin permanently deletes clean timesheet entry", purgeTime.status === 200 && purgeTime.data.processed === 1);
  assert("Permanently deleted time entry row is gone", !(await one("SELECT id FROM time_entries WHERE id = $1", [te2])));
  const auditAfterTimePurge = await one(
    "SELECT COUNT(*)::int AS count FROM time_entry_audits WHERE time_entry_id IS NULL AND reason = 'Archived in bulk' AND changed_by = $1",
    [admin.id],
  );
  assert("Time entry audit history survives permanent purge", Number(auditAfterTimePurge.count) >= 1, JSON.stringify(auditAfterTimePurge));

  // Open-shift archive must not block the user from clocking in again.
  const openShiftArchive = await post(adminCookie, "/api/bulk-actions/archive", { recordType: "time_entry", ids: [te3] });
  assert("Admin archives an open shift", openShiftArchive.status === 200 && openShiftArchive.data.processed === 1, JSON.stringify(openShiftArchive.data));
  const staffClockState = await getJson(staffCookie, "/api/timesheet/clock");
  assert("Archived open shift is no longer reported as active", staffClockState.status === 200 && staffClockState.data.activeEntry === null);
  const clockLocation = await one(
    "SELECT id FROM locations WHERE active = true AND is_dealership = true ORDER BY name LIMIT 1",
  );
  const staffClockIn = await post(staffCookie, "/api/timesheet/clock", { action: "in", location_id: clockLocation?.id });
  assert("Staff can clock in after an open shift was archived", staffClockIn.status === 200 && Boolean(staffClockIn.data.entry?.id), JSON.stringify(staffClockIn.data));
  if (staffClockIn.data.entry?.id) {
    seeded.timeEntries.push(staffClockIn.data.entry.id);
    const staffClockOut = await post(staffCookie, "/api/timesheet/clock", { action: "out", break_minutes: 0 });
    assert("Staff clocks out cleanly after clock-in test", staffClockOut.status === 200, JSON.stringify(staffClockOut.data));
  }

  const failedMissing = await post(adminCookie, "/api/bulk-actions/archive", {
    recordType: "time_entry",
    ids: [te1, "00000000-0000-4000-8000-000000000000"],
  });
  assert("Bulk archive with a missing record fails atomically (409)", failedMissing.status === 409, JSON.stringify(failedMissing.data));
  assert("Surviving selected time entry is unchanged after failed batch", (await one("SELECT deleted_at FROM time_entries WHERE id = $1", [te1])).deleted_at === null);

  // ---------------------------------------------------------------- final audit + submitted report snapshot
  const auditRows = await pool.query(
    "SELECT event_type, actor_id, actor_email, details FROM audit_log WHERE actor_email = $1 AND event_type IN ('bulk.archive','bulk.restore','bulk.purge') ORDER BY created_at ASC",
    [admin.email],
  );
  assert(
    "Audit history records every bulk action type with actor and counts",
    ["bulk.archive", "bulk.restore", "bulk.purge"].every((type) => auditRows.rows.some((row) => row.event_type === type)) &&
      auditRows.rows.every((row) => row.actor_id === admin.id && row.actor_email === admin.email && Number(row.details?.count) >= 1 && Array.isArray(row.details?.records)),
    JSON.stringify(auditRows.rows.slice(-5)),
  );
  const revisionAfter = await one("SELECT id, md5(snapshot::text) AS snapshot_hash FROM weekly_report_revisions WHERE id = $1", [revision.id]);
  assert(
    "Submitted weekly report revision snapshot is unchanged",
    revisionAfter?.snapshot_hash === revision.snapshot_hash,
    `${revision.snapshot_hash} vs ${revisionAfter?.snapshot_hash}`,
  );

  // Reference seeded CT1 usage to keep the variable meaningful for readers.
  assert("Seeded customer title transfer exists", Boolean(await one("SELECT id FROM customer_transfers WHERE id = $1", [ct1])));
  assert("Seeded first title record exists", Boolean(await one("SELECT id FROM title_records WHERE id = $1", [tr1])));
}

try {
  await main();
} catch (error) {
  console.error("QA ABORTED:", error.message);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
  const failed = results.filter((entry) => !entry.pass);
  console.log(`\nQA summary: ${results.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) {
    for (const entry of failed) console.log(`FAILED: ${entry.name} ${entry.detail}`);
    process.exitCode = 1;
  }
}
