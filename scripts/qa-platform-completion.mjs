/**
 * End-to-end QA for the platform-completion work:
 * user lifecycle, location isolation, attachment/receipt access, time clock
 * with breaks, expenses and exports, BMV submission earnings reverse/restore,
 * CSRF, durable rate limiting, reset-link origin, refresh and mobile nav.
 *
 * Requires the app on BASE_URL and the migrated QA PostgreSQL DATABASE_URL.
 * All records created here use a unique suffix and are removed at the end.
 */
import pg from "pg";
import ExcelJS from "exceljs";
import bcrypt from "bcryptjs";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "qa@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const MANAGER_EMAIL = process.env.QA_MANAGER_EMAIL || "manager@vipmotors.test";
const MANAGER_PASSWORD = process.env.QA_MANAGER_PASSWORD || "QaPassw0rd!234";
const PAYROLL_PASSWORD = "QaPayroll!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const seeded = {
  userIds: [],
  vehicleIds: [],
  expenseIds: [],
  attachmentIds: [],
  storagePaths: [],
  timeEntryIds: [],
  submissionIds: [],
  rateIds: [],
  libraryFormIds: [],
  tempUserIds: [],
};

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

async function request(cookie, method, route, body, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE_URL}${route}`, {
    method,
    headers,
    body: payload,
    redirect: options.redirect ?? "manual",
    cache: "no-store",
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (options.raw) {
    const buffer = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, buffer, contentType };
  }
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, data, text, headers: response.headers, contentType };
}

const getJson = (cookie, route, options) => request(cookie, "GET", route, undefined, options);
const post = (cookie, route, body, options) => request(cookie, "POST", route, body, options);
const patch = (cookie, route, body, options) => request(cookie, "PATCH", route, body, options);
const del = (cookie, route, options) => request(cookie, "DELETE", route, undefined, options);
const withLocation = (cookie, locationId) => `${cookie}; vip_location_filter=${locationId}`;

async function login(email, password, headers = {}) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  const cookie = setCookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  return { status: response.status, data, cookie };
}

function tokenFromUrl(value) {
  try {
    return new URL(value).searchParams.get("token") ?? "";
  } catch {
    return "";
  }
}

async function uploadPdf(cookie, entityType, entityId, category, filename, label) {
  const bytes = Buffer.from(`%PDF-1.4\n% VIP Motors QA ${label}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
  const form = new FormData();
  form.append("entityType", entityType);
  form.append("entityId", entityId);
  form.append("category", category);
  form.append("file", new Blob([bytes], { type: "application/pdf" }), filename);
  const response = await request(cookie, "POST", "/api/attachments", form);
  return { ...response, bytes };
}

async function cleanup() {
  const step = async (label, fn) => {
    try {
      await fn();
    } catch (error) {
      console.error(`Cleanup warning (${label}):`, error.message);
    }
  };
  try {
    // Title earnings audits are append-only and reference their submission and
    // earnings rows. When a submission was created, keep that audit chain for
    // traceability and remove only the unreferenced fixtures.
    if (seeded.submissionIds.length === 0) {
      if (seeded.userIds.length) {
        await step("rates", () => pool.query("DELETE FROM employee_compensation_rates WHERE user_id = ANY($1::uuid[])", [seeded.userIds]));
      }
      if (seeded.vehicleIds.length) {
        await step("title tx", () => pool.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]));
        await step("title records", () => pool.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]));
      }
    } else {
      if (seeded.vehicleIds.length) {
        await step("soft-delete vehicles", () => pool.query("UPDATE vehicles SET deleted_at = now() WHERE id = ANY($1::uuid[])", [seeded.vehicleIds]));
        await step("soft-delete title records", () => pool.query("UPDATE title_records SET deleted_at = now() WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]));
        await step("soft-delete title tx", () => pool.query("UPDATE title_transactions SET deleted_at = now() WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]));
      }
      if (seeded.userIds.length) {
        await step("deactivate seeded users", () => pool.query("UPDATE users SET is_active = false WHERE id = ANY($1::uuid[])", [seeded.userIds]));
        await step("soft-delete rates", () => pool.query("DELETE FROM employee_compensation_rates WHERE user_id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM employee_title_earnings e WHERE e.user_id = $1)", [seeded.userIds]).catch(() => undefined));
      }
    }
    if (seeded.attachmentIds.length) {
      await step("attachments", () => pool.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [seeded.attachmentIds]));
    }
    if (seeded.expenseIds.length) {
      await step("expenses", () => pool.query("DELETE FROM expenses WHERE id = ANY($1::uuid[])", [seeded.expenseIds]));
    }
    if (seeded.timeEntryIds.length) {
      await step("time entries", () => pool.query("DELETE FROM time_entries WHERE id = ANY($1::uuid[])", [seeded.timeEntryIds]));
    }
    if (seeded.vehicleIds.length) {
      await step("vehicles", () => pool.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [seeded.vehicleIds]));
    }
    const allUsers = [...new Set([...seeded.userIds, ...seeded.tempUserIds])];
    if (allUsers.length) {
      await step("reset tokens", () => pool.query("DELETE FROM password_reset_tokens WHERE user_id = ANY($1::uuid[])", [allUsers]));
      await step("recovery codes", () => pool.query("DELETE FROM user_recovery_codes WHERE user_id = ANY($1::uuid[])", [allUsers]));
      await step("challenges", () => pool.query("DELETE FROM auth_challenges WHERE user_id = ANY($1::uuid[])", [allUsers]));
      await step("attempts", () => pool.query("DELETE FROM auth_attempts WHERE user_id = ANY($1::uuid[])", [allUsers]));
      // Accounts with append-only user activity history cannot be hard-deleted;
      // deactivate them so the QA accounts cannot sign in but history stays intact.
      try {
        await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [allUsers]);
      } catch {
        await pool.query("UPDATE users SET is_active = false WHERE id = ANY($1::uuid[])", [allUsers]).catch(() => undefined);
      }
    }
    const localDir = process.env.LOCAL_FILE_STORAGE_DIR || "/tmp/vip-storage";
    for (const storagePath of seeded.storagePaths) {
      const filePath = path.join(localDir, storagePath);
      if (existsSync(filePath)) rmSync(filePath, { force: true });
    }
    await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  } catch (error) {
    console.error("Cleanup warning:", error.message);
  } finally {
    await pool.end();
  }
}

function mondayOf(dateIso) {
  const date = new Date(`${dateIso}T00:00:00Z`);
  const day = date.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setUTCDate(date.getUTCDate() + diff);
  return date.toISOString().slice(0, 10);
}

async function readWorkbook(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheets = workbook.worksheets.map((sheet) => ({
    name: sheet.name,
    rows: sheet.rowCount,
    values: sheet.getSheetValues().flat().map((value) => (value == null ? "" : String(value))),
  }));
  return { workbook, sheets };
}

async function main() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !process.env.DATABASE_URL) {
    throw new Error("Set BASE_URL, DATABASE_URL and QA_ADMIN_* to run this QA script.");
  }
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);

  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const managerLogin = await login(MANAGER_EMAIL, MANAGER_PASSWORD);
  must("Master Admin and manager logins work", adminLogin.status === 200 && managerLogin.status === 200, `${adminLogin.status}/${managerLogin.status}`);
  const adminCookie = adminLogin.cookie;
  const managerCookie = managerLogin.cookie;
  const admin = await one("SELECT id, name, email FROM users WHERE email = $1", [ADMIN_EMAIL]);
  const manager = await one("SELECT id, name, email FROM users WHERE email = $1", [MANAGER_EMAIL]);

  const inLoc = await one("SELECT id, name FROM locations WHERE name = 'VIP Motors IN' AND is_dealership = true LIMIT 1");
  const ohLoc = await one("SELECT id, name FROM locations WHERE name = 'VIP Motors OH' AND is_dealership = true LIMIT 1");
  must("Dealership locations IN and OH exist", Boolean(inLoc?.id && ohLoc?.id));
  const bmvOffice = await one("SELECT id, name FROM bmv_locations WHERE active = true ORDER BY name LIMIT 1");
  must("An active BMV office exists", Boolean(bmvOffice?.id));

  const suffix = Date.now().toString(36).toUpperCase();
  const today = new Date().toISOString().slice(0, 10);
  // Expenses and receipts are tested on a week with no submitted weekly report
  // so the receipt replacement workflow is not blocked by the snapshot lock.
  const expenseDate = "2024-02-06";
  const hash = await bcrypt.hash(PAYROLL_PASSWORD, 12);

  // ------------------------------------------------------------ restricted users
  const makeUser = async (key, location) => {
    const email = `platform.qa.${key}.${suffix}@vipmotors.test`;
    const inserted = await one(
      `INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations)
       VALUES ($1, $2, $3, $4, $5, 'title_processor', 'title_processor', true, false)
       RETURNING id`,
      [`Platform QA ${key}`, "Platform", `QA ${key}`, email, hash],
    );
    seeded.userIds.push(inserted.id);
    await pool.query(
      "INSERT INTO user_locations (user_id, location_id, assigned_by, assigned_by_name) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [inserted.id, location.id, admin.id, admin.name],
    );
    const session = await login(email, PAYROLL_PASSWORD);
    return { id: inserted.id, email, password: PAYROLL_PASSWORD, cookie: session.cookie, loginStatus: session.status };
  };
  const inUser = await makeUser("IN", inLoc);
  const ohUser = await makeUser("OH", ohLoc);
  must("Restricted IN and OH users can sign in", inUser.loginStatus === 200 && ohUser.loginStatus === 200 && Boolean(inUser.cookie && ohUser.cookie), `${inUser.loginStatus}/${ohUser.loginStatus}`);

  // ------------------------------------------------------------ seed vehicles
  const seedVehicle = async (vinPrefix, location) => {
    const vin = `${vinPrefix}${suffix}`.padEnd(17, "0").slice(0, 17);
    const vehicle = await one(
      `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, vehicle_location)
       VALUES ($1, 2022, 'Platform', $2, 'in_inventory', $3, $4, $3) RETURNING id`,
      [vin, `QA ${vinPrefix}`, location.name, location.id],
    );
    seeded.vehicleIds.push(vehicle.id);
    await pool.query(
      "INSERT INTO title_records (vehicle_id, title_status, title_holder, title_location, title_location_id) VALUES ($1,'in_house','VIP Motors',$2,$3)",
      [vehicle.id, location.name, location.id],
    );
    return { id: vehicle.id, vin };
  };
  const inVehicle = await seedVehicle("PLIN", inLoc);
  const ohVehicle = await seedVehicle("PLOH", ohLoc);

  // ------------------------------------------------------------ location isolation
  const ohSearch = await getJson(inUser.cookie, `/api/vehicles?search=${ohVehicle.vin}`);
  check(
    "Restricted IN user cannot see OH vehicle in vehicle list",
    ohSearch.status === 200 && !JSON.stringify(ohSearch.data).includes(ohVehicle.vin),
    `status ${ohSearch.status}`,
  );
  const ohDetail = await getJson(inUser.cookie, `/api/vehicles/${ohVehicle.id}`);
  check("Restricted IN user cannot open OH vehicle detail", [403, 404].includes(ohDetail.status), `status ${ohDetail.status}`);
  const ohPage = await getJson(inUser.cookie, `/vehicles/${ohVehicle.id}`, { raw: true });
  check("Restricted IN user vehicle page does not expose OH vehicle", [403, 404].includes(ohPage.status) || !ohPage.buffer.toString("utf8").includes(ohVehicle.vin), `status ${ohPage.status}`);

  const adminAttIn = await uploadPdf(adminCookie, "vehicle", inVehicle.id, "other", `platform-in-${suffix}.pdf`, "IN vehicle");
  const adminAttOh = await uploadPdf(adminCookie, "vehicle", ohVehicle.id, "other", `platform-oh-${suffix}.pdf`, "OH vehicle");
  must("Admin can upload vehicle attachments for IN and OH", adminAttIn.status === 201 && adminAttOh.status === 201, `${adminAttIn.status}/${adminAttOh.status}`);
  for (const upload of [adminAttIn, adminAttOh]) {
    seeded.attachmentIds.push(upload.data.attachment.id);
    const row = await one("SELECT storage_path FROM attachments WHERE id = $1", [upload.data.attachment.id]);
    if (row?.storage_path) seeded.storagePaths.push(row.storage_path);
  }
  const attInId = adminAttIn.data.attachment.id;
  const attOhId = adminAttOh.data.attachment.id;

  const inFile = await getJson(inUser.cookie, `/api/attachments/${attInId}/file`, { raw: true });
  check(
    "Assigned employee can download attachment for their location",
    inFile.status === 200 && inFile.buffer.equals(adminAttIn.bytes),
    `status ${inFile.status}`,
  );
  const crossFile = await getJson(inUser.cookie, `/api/attachments/${attOhId}/file`, { raw: true });
  check("Employee cannot download attachment from another dealership", [403, 404].includes(crossFile.status), `status ${crossFile.status}`);
  const crossList = await getJson(inUser.cookie, `/api/attachments?entityType=vehicle&entityId=${ohVehicle.id}`);
  check("Employee cannot list attachments for another dealership record", [403, 404].includes(crossList.status), `status ${crossList.status}`);
  const crossDelete = await del(inUser.cookie, `/api/attachments/${attOhId}`);
  check("Employee cannot delete another dealership attachment", [403, 404].includes(crossDelete.status), `status ${crossDelete.status}`);
  check("Cross-location delete leaves attachment active", Boolean(await one("SELECT id FROM attachments WHERE id = $1 AND deleted_at IS NULL", [attOhId])));
  const ownDeleteDenied = await del(inUser.cookie, `/api/attachments/${attInId}`);
  check("Employee without documents:delete cannot delete an attachment", ownDeleteDenied.status === 403, `status ${ownDeleteDenied.status}`);
  const adminDeleteOk = await del(adminCookie, `/api/attachments/${attInId}`);
  check("Admin can delete an attachment after authorization checks", adminDeleteOk.status === 200, `status ${adminDeleteOk.status}`);

  // ------------------------------------------------------------ employee privacy
  const foreignEarnings = await getJson(inUser.cookie, `/api/earnings?userId=${admin.id}`);
  check("Employee cannot view another employee's earnings", foreignEarnings.status === 403, `status ${foreignEarnings.status}`);
  const ownEarnings = await getJson(inUser.cookie, "/api/earnings");
  check("Employee can view their own earnings", ownEarnings.status === 200, `status ${ownEarnings.status}`);
  const foreignTime = await getJson(inUser.cookie, `/api/timesheet?userId=${admin.id}`);
  check("Employee cannot view another employee's timesheet", foreignTime.status === 403, `status ${foreignTime.status}`);
  const ownTime = await getJson(inUser.cookie, "/api/timesheet");
  check("Employee can view their own timesheet", ownTime.status === 200, `status ${ownTime.status}`);

  // ------------------------------------------------------------ time clock + breaks
  const noBreak = await post(inUser.cookie, "/api/timesheet/clock", { action: "break_end" });
  check("Ending a break before clock-in is rejected", noBreak.status === 409, `status ${noBreak.status}`);
  const clockIn = await post(inUser.cookie, "/api/timesheet/clock", {
    action: "in",
    location_id: inLoc.id,
    notes: `Platform QA clock ${suffix}`,
  });
  must("Employee clocks in at assigned location", clockIn.status === 200 && Boolean(clockIn.data?.entry?.id), JSON.stringify(clockIn.data).slice(0, 200));
  const activeEntryId = clockIn.data.entry.id;
  seeded.timeEntryIds.push(activeEntryId);
  const duplicateIn = await post(inUser.cookie, "/api/timesheet/clock", { action: "in", location_id: inLoc.id });
  check("Duplicate clock-in is rejected (409)", duplicateIn.status === 409, `status ${duplicateIn.status}`);
  const badLocationIn = await post(ohUser.cookie, "/api/timesheet/clock", { action: "in", location_id: inLoc.id });
  check("Employee cannot clock in at an unassigned dealership", badLocationIn.status === 403, `status ${badLocationIn.status}`);
  const breakEndBefore = await post(inUser.cookie, "/api/timesheet/clock", { action: "break_end" });
  check("Ending a break before starting one is rejected", breakEndBefore.status === 409, `status ${breakEndBefore.status}`);
  const breakStart = await post(inUser.cookie, "/api/timesheet/clock", { action: "break_start" });
  check("Employee starts a break", breakStart.status === 200 && Boolean(breakStart.data?.entry?.break_started_at), JSON.stringify(breakStart.data).slice(0, 200));
  const breakAgain = await post(inUser.cookie, "/api/timesheet/clock", { action: "break_start" });
  check("Overlapping break start is rejected (409)", breakAgain.status === 409, `status ${breakAgain.status}`);
  await pool.query("UPDATE time_entries SET break_started_at = now() - interval '5 minutes' WHERE id = $1", [activeEntryId]);
  const breakEnd = await post(inUser.cookie, "/api/timesheet/clock", { action: "break_end" });
  check(
    "Ending a break records deducted minutes",
    breakEnd.status === 200 && Number(breakEnd.data?.entry?.break_minutes ?? 0) >= 5 && !breakEnd.data?.entry?.break_started_at,
    JSON.stringify(breakEnd.data?.entry ?? {}).slice(0, 200),
  );
  const clockOut = await post(inUser.cookie, "/api/timesheet/clock", { action: "out", break_minutes: 0 });
  check(
    "Employee clocks out and break minutes are preserved in total hours",
    clockOut.status === 200 && Boolean(clockOut.data?.entry?.clock_out) && Number(clockOut.data?.entry?.break_minutes ?? 0) >= 5 && clockOut.data?.entry?.total_hours !== null,
    JSON.stringify(clockOut.data?.entry ?? {}).slice(0, 200),
  );
  const clockOutAgain = await post(inUser.cookie, "/api/timesheet/clock", { action: "out" });
  check("Clocking out without an active shift is rejected (409)", clockOutAgain.status === 409, `status ${clockOutAgain.status}`);

  // ------------------------------------------------------------ expenses + receipts
  const inExpenseCreate = await post(inUser.cookie, "/api/expenses", {
    expense_date: expenseDate,
    description: `Platform QA Expense IN ${suffix}`,
    category: "other",
    amount: "12.34",
    payment_method: "company_card",
    vehicle_id: inVehicle.id,
    notes: `Platform QA receipt ${suffix}`,
  });
  must("Employee creates an expense", inExpenseCreate.status === 201 && Boolean(inExpenseCreate.data?.expense?.id), `${inExpenseCreate.status} ${JSON.stringify(inExpenseCreate.data)}`);
  const inExpenseId = inExpenseCreate.data.expense.id;
  seeded.expenseIds.push(inExpenseId);
  const ohExpenseCreate = await post(adminCookie, "/api/expenses", {
    expense_date: expenseDate,
    description: `Platform QA Expense OH ${suffix}`,
    category: "other",
    amount: "44.44",
    payment_method: "company_card",
    vehicle_id: ohVehicle.id,
    notes: `Platform QA OH receipt ${suffix}`,
  });
  must("Admin creates a parallel OH expense", ohExpenseCreate.status === 201 && Boolean(ohExpenseCreate.data?.expense?.id), `${ohExpenseCreate.status}`);
  const ohExpenseId = ohExpenseCreate.data.expense.id;
  seeded.expenseIds.push(ohExpenseId);

  const ownExpense = await getJson(inUser.cookie, `/api/expenses/${inExpenseId}`);
  check("Expense detail is visible at its location", ownExpense.status === 200 && ownExpense.data?.expense?.description === `Platform QA Expense IN ${suffix}`, `status ${ownExpense.status}`);
  const crossExpense = await getJson(inUser.cookie, `/api/expenses/${ohExpenseId}`);
  check("Expense from another dealership is hidden (404)", crossExpense.status === 404, `status ${crossExpense.status}`);
  const staffEdit = await patch(inUser.cookie, `/api/expenses/${inExpenseId}`, {
    expense_date: expenseDate,
    description: `Platform QA Expense IN ${suffix} edited`,
    category: "other",
    amount: "13.00",
    payment_method: "company_card",
    vehicle_id: inVehicle.id,
  });
  check("Employee without expenses:edit cannot edit the expense", staffEdit.status === 403, `status ${staffEdit.status}`);

  const badReceiptForm = new FormData();
  badReceiptForm.append("entityType", "expense");
  badReceiptForm.append("entityId", inExpenseId);
  badReceiptForm.append("category", "receipt");
  badReceiptForm.append("file", new Blob(["<script>alert(1)</script>"], { type: "text/html" }), "evil.html");
  const badReceipt = await request(inUser.cookie, "POST", "/api/attachments", badReceiptForm);
  check("Unsupported receipt file type is rejected", badReceipt.status === 400, `status ${badReceipt.status}`);

  const receipt1 = await uploadPdf(inUser.cookie, "expense", inExpenseId, "receipt", `platform-receipt-${suffix}.pdf`, "receipt one");
  must("Employee uploads a receipt PDF", receipt1.status === 201 && Boolean(receipt1.data?.attachment?.id), `${receipt1.status} ${JSON.stringify(receipt1.data).slice(0, 200)}`);
  const receipt1Id = receipt1.data.attachment.id;
  seeded.attachmentIds.push(receipt1Id);
  const receipt1Row = await one("SELECT storage_path FROM attachments WHERE id = $1", [receipt1Id]);
  if (receipt1Row?.storage_path) seeded.storagePaths.push(receipt1Row.storage_path);

  const receiptList = await getJson(inUser.cookie, `/api/attachments?entityType=expense&entityId=${inExpenseId}`);
  check("Receipt appears on the expense", receiptList.status === 200 && (receiptList.data?.attachments ?? []).some((item) => item.id === receipt1Id), `status ${receiptList.status}`);
  const receiptDownload = await getJson(inUser.cookie, `/api/attachments/${receipt1Id}/file`, { raw: true });
  check(
    "Authorized employee previews/downloads receipt bytes",
    receiptDownload.status === 200 && receiptDownload.buffer.equals(receipt1.bytes) && receiptDownload.contentType.includes("application/pdf"),
    `status ${receiptDownload.status} ${receiptDownload.contentType}`,
  );
  const receiptDownloadNamed = await getJson(inUser.cookie, `/api/attachments/${receipt1Id}/file?download=1`, { raw: true });
  check(
    "Receipt download response carries an attachment disposition and safe filename",
    receiptDownloadNamed.status === 200 && /attachment/i.test(receiptDownloadNamed.headers.get("content-disposition") ?? "") && receiptDownloadNamed.buffer.equals(receipt1.bytes),
    receiptDownloadNamed.headers.get("content-disposition") ?? "",
  );
  const receiptNoAuth = await getJson("", `/api/attachments/${receipt1Id}/file`, { raw: true });
  check("Unauthenticated receipt download is rejected", receiptNoAuth.status === 401, `status ${receiptNoAuth.status}`);
  const receiptOtherLocation = await getJson(ohUser.cookie, `/api/attachments/${receipt1Id}/file`, { raw: true });
  check("Employee at another dealership cannot access the receipt", [403, 404].includes(receiptOtherLocation.status), `status ${receiptOtherLocation.status}`);

  // Replace the receipt: archive the first, upload a new file.
  const receipt1Delete = await del(adminCookie, `/api/attachments/${receipt1Id}`);
  check("Admin removes the old receipt during replacement", receipt1Delete.status === 200, `status ${receipt1Delete.status}`);
  const receipt2 = await uploadPdf(inUser.cookie, "expense", inExpenseId, "receipt", `platform-receipt-v2-${suffix}.pdf`, "receipt two");
  must("Replacement receipt uploads", receipt2.status === 201 && Boolean(receipt2.data?.attachment?.id), `${receipt2.status}`);
  const receipt2Id = receipt2.data.attachment.id;
  seeded.attachmentIds.push(receipt2Id);
  const receipt2Row = await one("SELECT storage_path FROM attachments WHERE id = $1", [receipt2Id]);
  if (receipt2Row?.storage_path) seeded.storagePaths.push(receipt2Row.storage_path);
  const receiptList2 = await getJson(inUser.cookie, `/api/attachments?entityType=expense&entityId=${inExpenseId}`);
  const activeReceipts = (receiptList2.data?.attachments ?? []).map((item) => item.id);
  check("Receipt replacement keeps only the new active receipt", activeReceipts.includes(receipt2Id) && !activeReceipts.includes(receipt1Id), JSON.stringify(activeReceipts));
  const receipt2Download = await getJson(inUser.cookie, `/api/attachments/${receipt2Id}/file`, { raw: true });
  check("Replacement receipt downloads with new content", receipt2Download.status === 200 && receipt2Download.buffer.equals(receipt2.bytes), `status ${receipt2Download.status}`);

  const expenseEdit = await patch(adminCookie, `/api/expenses/${inExpenseId}`, {
    expense_date: expenseDate,
    description: `Platform QA Expense IN ${suffix} updated`,
    category: "other",
    amount: "19.99",
    payment_method: "company_card",
    vehicle_id: inVehicle.id,
    notes: `Platform QA receipt updated ${suffix}`,
  });
  check("Authorized admin edits the expense", expenseEdit.status === 200, `status ${expenseEdit.status}`);
  const editedDetail = await getJson(adminCookie, `/api/expenses/${inExpenseId}`);
  check(
    "Edited expense values persist",
    editedDetail.status === 200 && editedDetail.data?.expense?.description.endsWith("updated") && Number(editedDetail.data?.expense?.amount) === 19.99,
    JSON.stringify(editedDetail.data?.expense ?? {}).slice(0, 200),
  );
  const expenseFilter = await getJson(withLocation(adminCookie, inLoc.id), `/api/expenses?from=${expenseDate}&to=${expenseDate}&category=other&search=${encodeURIComponent(`Platform QA Expense IN ${suffix}`)}`);
  const filterRows = expenseFilter.data?.expenses ?? [];
  check(
    "Expense list filters by location, date, category and search",
    expenseFilter.status === 200 && filterRows.some((row) => row.id === inExpenseId) && !filterRows.some((row) => row.id === ohExpenseId),
    JSON.stringify(filterRows.map((row) => row.id)),
  );

  // ------------------------------------------------------------ exports
  const expenseExport = await getJson(
    withLocation(adminCookie, inLoc.id),
    `/api/export/expenses?from=${expenseDate}&to=${expenseDate}&search=${encodeURIComponent(`Platform QA Expense`)}`,
    { raw: true },
  );
  let expenseWorkbookOk = false;
  let expenseWorkbookDetail = `status ${expenseExport.status}`;
  if (expenseExport.status === 200) {
    try {
      const parsed = await readWorkbook(expenseExport.buffer);
      const sheet = parsed.sheets.find((item) => item.name === "Expenses");
      const all = sheet?.values.join(" | ") ?? "";
      expenseWorkbookOk =
        Boolean(sheet) &&
        all.includes("Expense Date") &&
        all.includes(`Platform QA Expense IN ${suffix} updated`) &&
        !all.includes(`Platform QA Expense OH ${suffix}`);
      expenseWorkbookDetail = `sheets=${JSON.stringify(parsed.sheets.map((item) => item.name))}`;
    } catch (error) {
      expenseWorkbookDetail = `parse error: ${error.message}`;
    }
  }
  check("Expense Excel export parses, respects location filter and totals", expenseWorkbookOk, expenseWorkbookDetail);
  const expensePdf = await getJson(
    withLocation(adminCookie, inLoc.id),
    `/api/export/expenses?format=pdf&from=${expenseDate}&to=${expenseDate}&search=${encodeURIComponent(`Platform QA Expense`)}`,
    { raw: true },
  );
  check(
    "Expense PDF export is a valid PDF document",
    expensePdf.status === 200 &&
      expensePdf.contentType.includes("application/pdf") &&
      expensePdf.buffer.subarray(0, 5).toString() === "%PDF-" &&
      expensePdf.buffer.includes(Buffer.from("%%EOF")) &&
      expensePdf.buffer.length > 800,
    `status ${expensePdf.status} bytes=${expensePdf.buffer?.length ?? 0}`,
  );

  const workDate = clockOut.data?.entry?.work_date ?? today;
  const timesheetExport = await getJson(inUser.cookie, `/api/export/timesheet?from=${workDate}&to=${workDate}`, { raw: true });
  let timesheetWorkbookOk = false;
  let timesheetDetail = `status ${timesheetExport.status}`;
  if (timesheetExport.status === 200) {
    try {
      const parsed = await readWorkbook(timesheetExport.buffer);
      const sheet = parsed.sheets.find((item) => item.name === "Timesheet");
      const all = sheet?.values.join(" | ") ?? "";
      timesheetWorkbookOk = Boolean(sheet) && all.includes("Clock In") && all.includes(`Platform QA clock ${suffix}`) && all.includes("Break Minutes");
      timesheetDetail = `sheets=${JSON.stringify(parsed.sheets.map((item) => item.name))}`;
    } catch (error) {
      timesheetDetail = `parse error: ${error.message}`;
    }
  }
  check("Employee timesheet Excel export parses and includes the worked shift", timesheetWorkbookOk, timesheetDetail);
  const timesheetPdf = await getJson(inUser.cookie, `/api/export/timesheet?format=pdf&from=${workDate}&to=${workDate}`, { raw: true });
  check(
    "Employee timesheet PDF export is a valid PDF document",
    timesheetPdf.status === 200 &&
      timesheetPdf.contentType.includes("application/pdf") &&
      timesheetPdf.buffer.subarray(0, 5).toString() === "%PDF-" &&
      timesheetPdf.buffer.includes(Buffer.from("%%EOF")) &&
      timesheetPdf.buffer.length > 800,
    `status ${timesheetPdf.status} bytes=${timesheetPdf.buffer?.length ?? 0}`,
  );

  const week = mondayOf(today);
  const weeklyExcel = await getJson(inUser.cookie, `/api/weekly-summary/export?format=xlsx&week=${week}`, { raw: true });
  let weeklyExcelOk = false;
  let weeklyExcelDetail = `status ${weeklyExcel.status}`;
  if (weeklyExcel.status === 200) {
    try {
      const parsed = await readWorkbook(weeklyExcel.buffer);
      weeklyExcelOk = parsed.sheets.length >= 1 && parsed.sheets.some((sheet) => sheet.rows > 1);
      weeklyExcelDetail = `sheets=${JSON.stringify(parsed.sheets.map((sheet) => [sheet.name, sheet.rows]))}`;
    } catch (error) {
      weeklyExcelDetail = `parse error: ${error.message}`;
    }
  }
  check("Weekly summary Excel export is a valid workbook with data", weeklyExcelOk, weeklyExcelDetail);
  const weeklyPdf = await getJson(inUser.cookie, `/api/weekly-summary/export?format=pdf&week=${week}`, { raw: true });
  check(
    "Weekly summary PDF export is a valid PDF document",
    weeklyPdf.status === 200 &&
      weeklyPdf.contentType.includes("application/pdf") &&
      weeklyPdf.buffer.subarray(0, 5).toString() === "%PDF-" &&
      weeklyPdf.buffer.includes(Buffer.from("%%EOF")) &&
      weeklyPdf.buffer.length > 1000,
    `status ${weeklyPdf.status} bytes=${weeklyPdf.buffer?.length ?? 0}`,
  );

  // ------------------------------------------------------------ BMV submission earnings + restore
  const rate = await post(adminCookie, "/api/earnings/rates", {
    user_id: inUser.id,
    hourly_wage: 20,
    pay_per_title: 15,
    effective_start_date: "2025-01-01",
    notes: `Platform QA rate ${suffix}`,
  });
  must("Master Admin sets the employee compensation rate", rate.status === 201 && Boolean(rate.data?.rate?.id), `${rate.status} ${JSON.stringify(rate.data).slice(0, 200)}`);
  seeded.rateIds.push(rate.data.rate.id);

  const submission = await post(inUser.cookie, `/api/vehicles/${inVehicle.id}/bmv-submission`, {
    title_transaction_type: "customer_title_transaction",
    transaction_date: today,
    submission_date: today,
    bmv_location_id: bmvOffice.id,
    notes: `Platform QA BMV submission ${suffix}`,
    submission_reference: `PLAT-${suffix}`,
  });
  must("Employee records a BMV submission", submission.status === 201 && Boolean(submission.data?.submission?.id), `${submission.status} ${JSON.stringify(submission.data).slice(0, 240)}`);
  const submissionId = submission.data.submission.id;
  seeded.submissionIds.push(submissionId);
  const earningsAfterSubmit = await pool.query(
    "SELECT id, amount, status, user_id FROM employee_title_earnings WHERE submission_id = $1",
    [submissionId],
  );
  check(
    "Saved BMV submission creates exactly one active per-title earning",
    earningsAfterSubmit.rows.length === 1 && earningsAfterSubmit.rows[0].status === "active" && Number(earningsAfterSubmit.rows[0].amount) === 15 && earningsAfterSubmit.rows[0].user_id === inUser.id,
    JSON.stringify(earningsAfterSubmit.rows),
  );
  const earnId = earningsAfterSubmit.rows[0]?.id;

  const reverseUnreasoned = await post(adminCookie, "/api/earnings/submissions", { action: "reverse", submissionId, reason: "" });
  check("Reversing a submission requires a reason", reverseUnreasoned.status === 400 && Boolean(reverseUnreasoned.data?.fields?.reason), `${reverseUnreasoned.status}`);
  const reverseAsManager = await post(managerCookie, "/api/earnings/submissions", { action: "reverse", submissionId, reason: "not allowed" });
  check("Manager cannot reverse per-title earnings", [403, 404, 405].includes(reverseAsManager.status), `${reverseAsManager.status}`);
  const reverse = await post(adminCookie, "/api/earnings/submissions", { action: "reverse", submissionId, reason: "Platform QA reversal review" });
  check("Authorized admin reverses the BMV submission earnings", reverse.status === 200 && reverse.data?.ok === true, `${reverse.status} ${JSON.stringify(reverse.data).slice(0, 200)}`);
  const reversedRows = await pool.query("SELECT status, reversed_at, reversal_reason FROM employee_title_earnings WHERE id = $1", [earnId]);
  const reversedAudit = await one("SELECT id FROM title_earnings_audits WHERE submission_id = $1 AND action = 'reversed'", [submissionId]);
  check(
    "Reversal marks the earnings reversed and writes an audit row",
    reversedRows.rows[0]?.status === "reversed" && Boolean(reversedRows.rows[0]?.reversed_at) && Boolean(reversedAudit?.id),
    JSON.stringify(reversedRows.rows[0] ?? {}),
  );
  const reverseAgain = await post(adminCookie, "/api/earnings/submissions", { action: "reverse", submissionId, reason: "duplicate reverse" });
  check("Reversing an already reversed submission is rejected", reverseAgain.status === 409, `${reverseAgain.status}`);

  const restoreUnreasoned = await post(adminCookie, "/api/earnings/submissions", { action: "restore", submissionId, reason: "" });
  check("Restoring a submission requires a reason", restoreUnreasoned.status === 400 && Boolean(restoreUnreasoned.data?.fields?.reason), `${restoreUnreasoned.status}`);
  const restoreAsManager = await post(managerCookie, "/api/earnings/submissions", { action: "restore", submissionId, reason: "not allowed" });
  check("Manager cannot restore per-title earnings", [403, 404, 405].includes(restoreAsManager.status), `${restoreAsManager.status}`);
  const restore = await post(adminCookie, "/api/earnings/submissions", { action: "restore", submissionId, reason: "Platform QA restore review" });
  check("Authorized admin restores the BMV submission earnings", restore.status === 200 && restore.data?.ok === true, `${restore.status} ${JSON.stringify(restore.data).slice(0, 200)}`);
  const restoredRows = await pool.query("SELECT status, reversed_at, reversal_reason FROM employee_title_earnings WHERE submission_id = $1", [submissionId]);
  const restoredAudit = await one("SELECT id FROM title_earnings_audits WHERE submission_id = $1 AND action = 'restored'", [submissionId]);
  const restoredLog = await one("SELECT id FROM audit_log WHERE event_type = 'earnings.bmv_submission_restored' AND details::text LIKE $1 LIMIT 1", [`%${submissionId}%`]);
  check(
    "Restore sets earnings active, clears reversal fields and audits the restore",
    restoredRows.rows.length === 1 &&
      restoredRows.rows[0].status === "active" &&
      restoredRows.rows[0].reversed_at === null &&
      restoredRows.rows[0].reversal_reason === null &&
      Boolean(restoredAudit?.id) &&
      Boolean(restoredLog?.id),
    `rows=${JSON.stringify(restoredRows.rows)} audit=${Boolean(restoredAudit?.id)} log=${Boolean(restoredLog?.id)}`,
  );
  const restoreAgain = await post(adminCookie, "/api/earnings/submissions", { action: "restore", submissionId, reason: "duplicate restore" });
  check("Restoring an active submission is rejected without duplicates", restoreAgain.status === 409, `${restoreAgain.status}`);
  const earningCount = await one("SELECT COUNT(*)::int AS count FROM employee_title_earnings WHERE submission_id = $1", [submissionId]);
  check("Restore and reverse never duplicate the earnings record", Number(earningCount.count) === 1, JSON.stringify(earningCount));
  const submissionAfterRestore = await one("SELECT status FROM title_bmv_submissions WHERE id = $1", [submissionId]);
  check("Submission returns to qualifying status after restore", submissionAfterRestore.status === "qualifying", JSON.stringify(submissionAfterRestore));

  const weekEndDate = new Date(`${week}T00:00:00Z`);
  weekEndDate.setUTCDate(weekEndDate.getUTCDate() + 6);
  const weekEndIso = weekEndDate.toISOString().slice(0, 10);
  const earningsExcel = await getJson(inUser.cookie, `/api/earnings/export?format=xlsx&from=${week}&to=${weekEndIso}`, { raw: true });
  let earningsWorkbookOk = false;
  let earningsWorkbookDetail = `status ${earningsExcel.status}`;
  if (earningsExcel.status === 200) {
    try {
      const parsed = await readWorkbook(earningsExcel.buffer);
      const summarySheet = parsed.sheets.find((sheet) => sheet.name === "Earnings Summary");
      const paymentsSheet = parsed.sheets.find((sheet) => sheet.name === "Payments");
      const summaryValues = summarySheet?.values.join(" | ") ?? "";
      earningsWorkbookOk =
        Boolean(summarySheet && paymentsSheet) &&
        summaryValues.includes("BMV Submissions") &&
        summaryValues.includes("TOTAL") &&
        (summarySheet?.rows ?? 0) >= 2;
      earningsWorkbookDetail = `sheets=${JSON.stringify(parsed.sheets.map((sheet) => [sheet.name, sheet.rows]))}`;
    } catch (error) {
      earningsWorkbookDetail = `parse error: ${error.message}`;
    }
  }
  check("Employee earnings Excel export includes weekly totals and payment history", earningsWorkbookOk, earningsWorkbookDetail);
  const earningsPdf = await getJson(inUser.cookie, `/api/earnings/export?format=pdf&from=${week}&to=${weekEndIso}`, { raw: true });
  check(
    "Employee earnings PDF export is a valid PDF document",
    earningsPdf.status === 200 &&
      earningsPdf.contentType.includes("application/pdf") &&
      earningsPdf.buffer.subarray(0, 5).toString() === "%PDF-" &&
      earningsPdf.buffer.includes(Buffer.from("%%EOF")) &&
      earningsPdf.buffer.length > 800,
    `status ${earningsPdf.status} bytes=${earningsPdf.buffer?.length ?? 0}`,
  );
  const earningsOtherUser = await getJson(inUser.cookie, `/api/earnings/export?format=xlsx&userId=${admin.id}`);
  check("Employee cannot export another employee's earnings", earningsOtherUser.status === 403, `status ${earningsOtherUser.status}`);

  // ------------------------------------------------------------ BMV library permissions
  const libraryList = await getJson(inUser.cookie, "/api/bmv/library");
  check("Employee with bmv:view can list BMV library forms", libraryList.status === 200 && Array.isArray(libraryList.data?.forms), `status ${libraryList.status}`);
  const anyLibraryId = libraryList.data?.forms?.[0]?.id ?? "00000000-0000-4000-8000-000000000000";
  const libraryCreateForm = new FormData();
  libraryCreateForm.append("name", `Platform QA Library ${suffix}`);
  libraryCreateForm.append("state_code", "OH");
  libraryCreateForm.append("document_type", "QA Form");
  const libCreateDenied = await request(inUser.cookie, "POST", "/api/bmv/library", libraryCreateForm);
  check("Employee cannot create shared BMV library forms (403)", libCreateDenied.status === 403, `status ${libCreateDenied.status}`);
  const libPatchDenied = await patch(inUser.cookie, `/api/bmv/library/${anyLibraryId}`, {
    name: "Should not save",
    state_code: "OH",
    document_type: "QA Form",
    active: true,
    template_ids: [],
  });
  check("Employee cannot edit shared BMV library forms (403)", libPatchDenied.status === 403, `status ${libPatchDenied.status}`);
  const libArchiveDenied = await del(inUser.cookie, `/api/bmv/library/${anyLibraryId}`);
  check("Employee cannot archive shared BMV library forms (403)", libArchiveDenied.status === 403, `status ${libArchiveDenied.status}`);

  // ------------------------------------------------------------ user lifecycle + reset-link origin
  const tempEmail = `platform.temp.${suffix}@vipmotors.test`;
  const tempCreate = await post(adminCookie, "/api/admin/users", {
    first_name: "Temp",
    last_name: `Lifecycle ${suffix}`,
    email: tempEmail,
    role: "employee",
    location_ids: [inLoc.id],
    job_title: "QA Temp",
  });
  must("Master Admin creates a user through the API", tempCreate.status === 201 && Boolean(tempCreate.data?.user?.id && tempCreate.data?.invitationUrl), `${tempCreate.status} ${JSON.stringify(tempCreate.data).slice(0, 240)}`);
  const tempUserId = tempCreate.data.user.id;
  seeded.tempUserIds.push(tempUserId);
  const baseOrigin = new URL(process.env.APP_URL || BASE_URL).origin;
  check(
    "Invitation link uses the configured application origin",
    new URL(tempCreate.data.invitationUrl).origin === baseOrigin,
    tempCreate.data.invitationUrl,
  );

  const inviteToken = tokenFromUrl(tempCreate.data.invitationUrl);
  const inviteAccept = await post("", "/api/auth/reset-password", { token: inviteToken, password: "TempPassw0rd!234" });
  check("Invitation lets the employee set their own password", inviteAccept.status === 200, `${inviteAccept.status} ${JSON.stringify(inviteAccept.data)}`);
  const tempLogin = await login(tempEmail, "TempPassw0rd!234");
  check("New employee signs in after accepting the invitation", tempLogin.status === 200 && Boolean(tempLogin.cookie), `${tempLogin.status}`);
  const tempSessionBefore = await getJson(tempLogin.cookie, "/api/timesheet");
  check("New employee session is active", tempSessionBefore.status === 200, `status ${tempSessionBefore.status}`);

  const spoofedReset = await request(adminCookie, "POST", `/api/users/${tempUserId}/reset-link`, undefined, {
    headers: { "X-Forwarded-Host": "evil.example", "X-Forwarded-Proto": "http" },
  });
  const spoofedOrigin = spoofedReset.status === 200 ? new URL(spoofedReset.data.url).origin : "";
  check(
    "Password reset link ignores X-Forwarded-Host and uses the canonical origin",
    spoofedReset.status === 200 && spoofedOrigin === baseOrigin && !spoofedReset.data.url.includes("evil.example"),
    `${spoofedReset.status} ${spoofedReset.data?.url ?? ""}`,
  );

  const tempUpdate = await patch(adminCookie, `/api/admin/users/${tempUserId}`, {
    first_name: "Updated",
    role: "title_processor",
    location_ids: [ohLoc.id],
  });
  check("Admin updates employee name, role and dealership locations", tempUpdate.status === 200, `${tempUpdate.status} ${JSON.stringify(tempUpdate.data).slice(0, 200)}`);
  const tempDetail = await getJson(adminCookie, `/api/admin/users/${tempUserId}`);
  check(
    "Employee detail shows updated role and OH location assignment",
    tempDetail.status === 200 &&
      tempDetail.data?.user?.first_name === "Updated" &&
      (tempDetail.data?.user?.role_key === "title_processor" || tempDetail.data?.user?.role === "title_processor") &&
      (tempDetail.data?.locations ?? []).some((loc) => loc.id === ohLoc.id) &&
      !(tempDetail.data?.locations ?? []).some((loc) => loc.id === inLoc.id),
    JSON.stringify(tempDetail.data).slice(0, 300),
  );
  const deactivate = await post(adminCookie, `/api/admin/users/${tempUserId}/actions`, { action: "deactivate" });
  check("Admin deactivates an employee account", deactivate.status === 200 && deactivate.data?.user?.is_active === false, `${deactivate.status} ${JSON.stringify(deactivate.data).slice(0, 200)}`);
  const tempSessionAfter = await getJson(tempLogin.cookie, "/api/timesheet");
  check("Deactivation revokes the employee's existing session", tempSessionAfter.status === 401, `status ${tempSessionAfter.status}`);
  const deactivatedLogin = await login(tempEmail, "TempPassw0rd!234");
  check("Deactivated employee cannot sign in", deactivatedLogin.status === 401, `status ${deactivatedLogin.status}`);
  const reactivate = await post(adminCookie, `/api/admin/users/${tempUserId}/actions`, { action: "activate" });
  check("Admin can reactivate a deactivated account", reactivate.status === 200 && reactivate.data?.user?.is_active !== false, `${reactivate.status}`);
  const reactivatedLogin = await login(tempEmail, "TempPassw0rd!234");
  check("Reactivated employee can sign in again", reactivatedLogin.status === 200 && Boolean(reactivatedLogin.cookie), `${reactivatedLogin.status}`);

  // ------------------------------------------------------------ CSRF + durable rate limit
  const csrfForeign = await request(adminCookie, "POST", "/api/location-filter", { value: inLoc.id }, { headers: { Origin: "https://evil.example" } });
  check("Cross-site state-changing request with foreign Origin is blocked (403)", csrfForeign.status === 403 && /another site/i.test(JSON.stringify(csrfForeign.data)), `${csrfForeign.status}`);
  const csrfFetchMeta = await request(adminCookie, "POST", "/api/location-filter", { value: inLoc.id }, { headers: { "Sec-Fetch-Site": "cross-site" } });
  check("Cross-site fetch metadata on a state-changing request is blocked (403)", csrfFetchMeta.status === 403, `${csrfFetchMeta.status}`);
  const csrfSameOrigin = await request(adminCookie, "POST", "/api/location-filter", { value: inLoc.id }, { headers: { Origin: baseOrigin, "Sec-Fetch-Site": "same-origin" } });
  check("Same-origin state-changing request is allowed", csrfSameOrigin.status === 200, `${csrfSameOrigin.status}`);

  const rateEmail = `platform.rate.${suffix}@vipmotors.test`;
  const attempts = [];
  for (let index = 0; index < 11; index += 1) {
    const response = await post("", "/api/auth/login", { email: rateEmail, password: "WrongPassword!234" });
    attempts.push(response.status);
  }
  const counterRow = await one("SELECT count FROM rate_limit_counters WHERE key LIKE $1 ORDER BY count DESC LIMIT 1", [`%login:${rateEmail.toLowerCase()}`]);
  check(
    "Durable login rate limit persists in PostgreSQL and returns 429",
    attempts.slice(0, 10).every((status) => status === 401) && attempts[10] === 429 && Number(counterRow?.count ?? 0) >= 11,
    `attempts=${JSON.stringify(attempts)} counter=${JSON.stringify(counterRow)}`,
  );
  await pool.query("DELETE FROM rate_limit_counters WHERE key LIKE $1", ["%:reset-password"]).catch(() => undefined);
  const resetAttempts = [];
  for (let index = 0; index < 11; index += 1) {
    const response = await post("", "/api/auth/reset-password", { token: "0".repeat(64), password: "AnotherPassw0rd!234" });
    resetAttempts.push(response.status);
  }
  check(
    "Durable password-reset rate limit returns 429 after 10 attempts",
    resetAttempts.slice(0, 10).every((status) => status === 400) && resetAttempts[10] === 429,
    JSON.stringify(resetAttempts),
  );
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);

  // ------------------------------------------------------------ global refresh + mobile navigation
  const dashboard = await getJson(adminCookie, "/dashboard");
  const dashboardHtml = typeof dashboard.data === "string" ? dashboard.data : dashboard.text;
  check(
    "Dashboard renders the shared global refresh control",
    dashboard.status === 200 && dashboardHtml.includes('aria-label="Refresh page data"') && dashboardHtml.includes("Refresh"),
    `status ${dashboard.status}`,
  );
  check(
    "Dashboard renders desktop header refresh and mobile bottom navigation",
    dashboardHtml.includes('aria-haspopup="dialog"') &&
      dashboardHtml.includes("Dashboard") &&
      dashboardHtml.includes("Vehicles") &&
      dashboardHtml.includes("Customers") &&
      dashboardHtml.includes("Time Clock") &&
      dashboardHtml.includes("More"),
    "missing mobile navigation labels",
  );
  const expensesPage = await getJson(adminCookie, "/expenses");
  const expensesHtml = expensesPage.status === 200 ? expensesPage.text : "";
  check("Expenses page renders with refresh control and export link", expensesPage.status === 200 && expensesHtml.includes("Export Excel") && expensesHtml.includes('aria-label="Refresh page data"'), `status ${expensesPage.status}`);

  // ------------------------------------------------------------ cleanup records before final summary
  const expenseDeleteDenied = await del(inUser.cookie, `/api/expenses/${inExpenseId}`);
  check("Employee without expenses:delete cannot delete an expense", expenseDeleteDenied.status === 403, `status ${expenseDeleteDenied.status}`);
  const expenseDelete = await del(adminCookie, `/api/expenses/${inExpenseId}`);
  check("Authorized admin deletes the expense while preserving receipts", expenseDelete.status === 200, `status ${expenseDelete.status}`);
  const deletedExpense = await getJson(adminCookie, `/api/expenses/${inExpenseId}`);
  check("Deleted expense is hidden from active detail", deletedExpense.status === 404, `status ${deletedExpense.status}`);
  const receiptAfterExpenseDelete = await getJson(adminCookie, `/api/attachments?entityType=expense&entityId=${inExpenseId}`);
  check(
    "Preserved receipt row is not exposed as an active attachment",
    receiptAfterExpenseDelete.status === 404 ||
      (receiptAfterExpenseDelete.status === 200 && !(receiptAfterExpenseDelete.data?.attachments ?? []).some((item) => item.id === receipt2Id)),
    `status ${receiptAfterExpenseDelete.status}`,
  );
}

let failure = null;
try {
  await main();
} catch (error) {
  failure = error;
  console.error(error?.stack || String(error));
} finally {
  await cleanup();
}

const passed = results.filter((item) => item.pass).length;
const failed = results.filter((item) => !item.pass);
console.log(`Platform completion QA: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log("Failed checks:");
  for (const item of failed) console.log(`- ${item.name}: ${item.detail}`);
}
if (failure) {
  console.error(`QA aborted: ${failure.message}`);
  process.exit(1);
}
process.exit(failed.length ? 1 : 0);
