/**
 * Focused QA verification for the shared global + section location filtering system.
 * Requires the app on BASE_URL and a migrated QA PostgreSQL DATABASE_URL.
 * Seeded records are isolated with a unique suffix and removed at the end.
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
  locations: [],
  customers: [],
  vehicles: [],
  titleTransactions: [],
  expenses: [],
  timeEntries: [],
  weeklyReports: [],
  deals: [],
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

function withLocation(cookie, value) {
  return `${cookie}; vip_location_filter=${encodeURIComponent(value)}`;
}

async function post(cookie, path, body) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  const setCookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  return { status: response.status, data, setCookies };
}

async function getPage(cookie, path) {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: cookie ? { Cookie: cookie } : {},
    redirect: "manual",
    cache: "no-store",
  });
  const html = (await response.text()).replace(/<!--[\s\S]*?-->/g, "");
  return { status: response.status, html, headers: response.headers };
}

async function getJson(cookie, path) {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: cookie ? { Cookie: cookie } : {},
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

async function one(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows[0];
}

function scopeClause(column, scope, startIndex = 1) {
  if (scope === "all") return { sql: "TRUE", params: [] };
  if (scope === "unassigned") return { sql: `${column} IS NULL`, params: [] };
  return { sql: `${column} = $${startIndex}::uuid`, params: [scope] };
}

async function cleanup() {
  try {
    if (seeded.weeklyReports.length) {
      await pool.query("DELETE FROM weekly_report_revisions WHERE report_id = ANY($1::uuid[])", [seeded.weeklyReports]);
      await pool.query("DELETE FROM weekly_reports WHERE id = ANY($1::uuid[])", [seeded.weeklyReports]);
    }
    if (seeded.titleTransactions.length) {
      await pool.query("DELETE FROM title_transactions WHERE id = ANY($1::uuid[])", [seeded.titleTransactions]);
    }
    if (seeded.timeEntries.length) {
      await pool.query("DELETE FROM time_entries WHERE id = ANY($1::uuid[])", [seeded.timeEntries]);
    }
    if (seeded.expenses.length) {
      await pool.query("DELETE FROM expenses WHERE id = ANY($1::uuid[])", [seeded.expenses]);
    }
    if (seeded.deals.length) {
      await pool.query("DELETE FROM deals WHERE id = ANY($1::uuid[])", [seeded.deals]);
    }
    if (seeded.customers.length || seeded.vehicles.length) {
      await pool.query(
        "DELETE FROM customer_vehicles WHERE customer_id = ANY($1::uuid[]) OR vehicle_id = ANY($2::uuid[])",
        [seeded.customers, seeded.vehicles],
      );
    }
    if (seeded.vehicles.length) {
      await pool.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [seeded.vehicles]);
    }
    if (seeded.customers.length) {
      await pool.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customers]);
    }
    if (seeded.locations.length) {
      await pool.query("DELETE FROM locations WHERE id = ANY($1::uuid[])", [seeded.locations]);
    }
  } catch (error) {
    console.error("Cleanup warning:", error.message);
  }
}

function statValue(html, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`${escaped}</p>\\s*<p[^>]*>([^<]+)</p>`));
  return match ? match[1].trim() : null;
}

function moneyNumber(text) {
  if (!text) return NaN;
  return Number(text.replace(/[$,]/g, ""));
}

async function expectedDashboard(scope, userId) {
  const counts = scopeClause("v.dealership_location_id", scope, 1);
  const week = scopeClause("e.location_id", scope, 2);
  const month = scopeClause("COALESCE(v.dealership_location_id, c.dealership_location_id)", scope, 1);
  const countRow = await one(
    `SELECT
       (SELECT COUNT(*)::int FROM vehicles v WHERE v.deleted_at IS NULL AND ${counts.sql}) AS vehicles,
       (SELECT COUNT(*)::int FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id
         WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL AND tr.title_holder = 'VIP Motors' AND ${counts.sql}) AS titles_held,
       (SELECT COUNT(*)::int FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id
         WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL
           AND (tr.title_holder = 'Another dealer' OR tr.title_status = 'with_dealer') AND ${counts.sql}) AS titles_with_dealer,
       (SELECT COUNT(*)::int FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id
         WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL AND tr.title_status = 'waiting_to_receive' AND ${counts.sql}) AS titles_waiting,
       (SELECT COUNT(*)::int FROM customer_transfers ct JOIN vehicles v ON v.id = ct.vehicle_id
         WHERE ct.deleted_at IS NULL AND v.deleted_at IS NULL AND ct.status <> 'completed' AND ${counts.sql}) AS outstanding_transfers`,
    counts.params,
  );
  const weekRow = await one(
    `WITH e AS (
       SELECT COALESCE(total_hours, GREATEST(0, EXTRACT(EPOCH FROM (COALESCE(clock_out, now()) - clock_in)) / 3600.0 - break_minutes / 60.0)) AS hours,
              (clock_in AT TIME ZONE 'America/New_York')::date AS work_date
         FROM time_entries e WHERE user_id = $1 AND deleted_at IS NULL AND ${week.sql}
     )
     SELECT COALESCE(SUM(hours) FILTER (
       WHERE work_date >= date_trunc('week', now() AT TIME ZONE 'America/New_York')::date
         AND work_date <= (now() AT TIME ZONE 'America/New_York')::date
     ), 0)::float AS hours FROM e`,
    [userId, ...week.params],
  );
  const monthRow = await one(
    `SELECT COALESCE(SUM(e.amount), 0)::float AS total
       FROM expenses e
       LEFT JOIN vehicles v ON v.id = e.vehicle_id
       LEFT JOIN customers c ON c.id = COALESCE(e.customer_id, v.customer_id)
      WHERE e.deleted_at IS NULL AND e.expense_date >= date_trunc('month', CURRENT_DATE)::date AND ${month.sql}`,
    month.params,
  );
  return {
    vehicles: countRow.vehicles,
    titlesHeld: countRow.titles_held,
    titlesWithDealer: countRow.titles_with_dealer,
    titlesWaiting: countRow.titles_waiting,
    outstandingTransfers: countRow.outstanding_transfers,
    hours: Number(weekRow.hours),
    expenses: Number(monthRow.total),
  };
}

async function main() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !STAFF_EMAIL || !STAFF_PASSWORD) {
    throw new Error("Set QA_ADMIN_EMAIL, QA_ADMIN_PASSWORD, QA_STAFF_EMAIL and QA_STAFF_PASSWORD to run this QA script.");
  }
  const adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const staffCookie = await login(STAFF_EMAIL, STAFF_PASSWORD);
  const staff2Cookie = await login("staff2@vipmotors.test", STAFF_PASSWORD);
  const admin = await one("SELECT id, email FROM users WHERE email = $1", [ADMIN_EMAIL]);
  const staff = await one("SELECT id, email FROM users WHERE email = $1", [STAFF_EMAIL]);
  const staff2 = await one("SELECT id, email FROM users WHERE email = $1", ["staff2@vipmotors.test"]);
  must("Admin, staff and staff2 QA logins/users exist", Boolean(adminCookie && staffCookie && admin && staff && staff2));

  const locRows = await pool.query(
    "SELECT id, name FROM locations WHERE active = true AND name = ANY($1::text[])",
    [["VIP Motors IN", "VIP Motors OH", "VIP Cincy", "BMV", "Customer", "Another Dealer", "Other"]],
  );
  const loc = Object.fromEntries(locRows.rows.map((row) => [row.name, row.id]));
  must(
    "Directory has VIP Motors IN, VIP Motors OH, VIP Cincy and non-dealership aliases",
    Boolean(loc["VIP Motors IN"] && loc["VIP Motors OH"] && loc["VIP Cincy"] && loc.BMV && loc.Customer && loc["Another Dealer"] && loc.Other),
  );
  const inId = loc["VIP Motors IN"];
  const ohId = loc["VIP Motors OH"];
  const cincyId = loc["VIP Cincy"];
  const bmvId = loc.BMV;

  const suffix = Date.now().toString(36).toUpperCase();
  const tempLocation = await one("INSERT INTO locations (name, active) VALUES ($1, true) RETURNING id, name", [`QA Loc ${suffix}`]);
  seeded.locations.push(tempLocation.id);

  // ---------------------------------------------------------------- seed data
  const insertCustomer = async (label, locationId, locationName) =>
    (await one(
      `INSERT INTO customers (first_name, last_name, customer_number, dealership_location_id, dealership_location)
       VALUES ('LocQA', $1, $2, $3, $4) RETURNING id`,
      [`${label} ${suffix}`, `LQA-${suffix}-${label}`, locationId, locationName],
    )).id;
  const cIn = await insertCustomer("CustomerIn", inId, "VIP Motors IN");
  const cOh = await insertCustomer("CustomerOh", ohId, "VIP Motors OH");
  const cUnassigned = await insertCustomer("CustomerUnassigned", null, null);
  seeded.customers.push(cIn, cOh, cUnassigned);

  const insertVehicle = async ({ vin, customerId, dealershipId, dealershipName, vehicleLocId, vehicleLocName, titleLocId, titleLocName }) => {
    const vehicle = await one(
      `INSERT INTO vehicles
         (vin, year, make, model, customer_id, status, dealership_location_id, dealership_location,
          vehicle_location_id, vehicle_location, deal_number)
       VALUES ($1, 2021, 'LocQA', $2, $3, 'in_inventory', $4, $5, $6, $7, $8)
       RETURNING id`,
      [vin, `Model ${suffix}`, customerId, dealershipId, dealershipName, vehicleLocId, vehicleLocName, `LQA-${suffix}-${vin.slice(-4)}`],
    );
    await pool.query(
      `INSERT INTO title_records (vehicle_id, title_status, title_location, title_location_id)
       VALUES ($1, 'waiting_to_receive', $2, $3)
       ON CONFLICT (vehicle_id) DO UPDATE
         SET title_status = EXCLUDED.title_status, title_location = EXCLUDED.title_location, title_location_id = EXCLUDED.title_location_id`,
      [vehicle.id, titleLocName, titleLocId],
    );
    seeded.vehicles.push(vehicle.id);
    return vehicle.id;
  };

  const vinIn = `LQIN${suffix}`.padEnd(17, "X").slice(0, 17);
  const vinOh = `LQOH${suffix}`.padEnd(17, "X").slice(0, 17);
  const vinUnassigned = `LQUN${suffix}`.padEnd(17, "X").slice(0, 17);
  // Sold through VIP Motors IN, physically at VIP Motors OH, title at BMV.
  const vIn = await insertVehicle({
    vin: vinIn,
    customerId: cIn,
    dealershipId: inId,
    dealershipName: "VIP Motors IN",
    vehicleLocId: ohId,
    vehicleLocName: "VIP Motors OH",
    titleLocId: bmvId,
    titleLocName: "BMV",
  });
  const vOh = await insertVehicle({
    vin: vinOh,
    customerId: cOh,
    dealershipId: ohId,
    dealershipName: "VIP Motors OH",
    vehicleLocId: inId,
    vehicleLocName: "VIP Motors IN",
    titleLocId: inId,
    titleLocName: "VIP Motors IN",
  });
  const vUnassigned = await insertVehicle({
    vin: vinUnassigned,
    customerId: cUnassigned,
    dealershipId: null,
    dealershipName: "",
    vehicleLocId: inId,
    vehicleLocName: "VIP Motors IN",
    titleLocId: inId,
    titleLocName: "VIP Motors IN",
  });

  const insertTransfer = async (vehicleId, customerId, customerName, notes, locationId) =>
    (await one(
      `INSERT INTO customer_transfers
         (vehicle_id, customer_id, customer_name, current_title_state, destination_title_state,
          date_requested, status, notes, created_by, dealership_location_id)
       VALUES ($1, $2, $3, 'IN', 'OH', CURRENT_DATE, 'needs_transfer', $4, $5, $6) RETURNING id`,
      [vehicleId, customerId, customerName, notes, admin.id, locationId],
    )).id;
  const tIn = await insertTransfer(vIn, cIn, `LocQA TransferIn ${suffix}`, `LocQA transfer IN ${suffix}`, inId);
  const tOh = await insertTransfer(vOh, cOh, `LocQA TransferOh ${suffix}`, `LocQA transfer OH ${suffix}`, ohId);
  const tUnassigned = await insertTransfer(vUnassigned, cUnassigned, `LocQA TransferUnassigned ${suffix}`, `LocQA transfer UN ${suffix}`, null);

  const insertExpense = async ({ date, description, amount, vehicleId = null, customerId = null, notes, locationId = null }) =>
    (await one(
      `INSERT INTO expenses
         (expense_date, description, category, amount, payment_method, vehicle_id, customer_id, notes, created_by, dealership_location_id)
       VALUES ($1::date, $2, 'other', $3, 'company_card', $4, $5, $6, $7, $8) RETURNING id`,
      [date, description, amount, vehicleId, customerId, notes, admin.id, locationId],
    )).id;
  const todayIso = new Date().toISOString().slice(0, 10);
  const eIn = await insertExpense({ date: todayIso, description: `LocQA ExpenseIn ${suffix}`, amount: 11.11, vehicleId: vIn, notes: `LocQA expense IN ${suffix}`, locationId: inId });
  const eOh = await insertExpense({ date: todayIso, description: `LocQA ExpenseOh ${suffix}`, amount: 22.22, vehicleId: vOh, notes: `LocQA expense OH ${suffix}`, locationId: ohId });
  const eUnassigned = await insertExpense({ date: todayIso, description: `LocQA ExpenseUnassigned ${suffix}`, amount: 33.33, notes: `LocQA expense UN ${suffix}`, locationId: null });
  const eCustomerOh = await insertExpense({ date: todayIso, description: `LocQA ExpenseCustomerOh ${suffix}`, amount: 44.44, customerId: cOh, notes: `LocQA expense customer OH ${suffix}`, locationId: ohId });
  seeded.expenses.push(eIn, eOh, eUnassigned, eCustomerOh);

  const insertTitleTransaction = async (vehicleId, date, notes, locationId) =>
    (await one(
      `INSERT INTO title_transactions
         (vehicle_id, transaction_type, transaction_date, previous_holder, new_holder, previous_location, new_location, notes, created_by, dealership_location_id)
       VALUES ($1, 'title_received', $2::date, 'Dealer', 'VIP Motors', 'Dealer lot', 'VIP lot', $3, $4, $5) RETURNING id`,
      [vehicleId, date, notes, admin.id, locationId],
    )).id;
  const ttIn = await insertTitleTransaction(vIn, todayIso, `LocQA title IN ${suffix}`, inId);
  const ttOh = await insertTitleTransaction(vOh, todayIso, `LocQA title OH ${suffix}`, ohId);
  const ttUnassigned = await insertTitleTransaction(vUnassigned, todayIso, `LocQA title UN ${suffix}`, null);
  seeded.titleTransactions.push(ttIn, ttOh, ttUnassigned);

  // Link an IN vehicle to the OH customer to verify customer profile scoping.
  await pool.query(
    "INSERT INTO customer_vehicles (customer_id, vehicle_id, relationship, is_current, start_date) VALUES ($1, $2, 'customer', false, CURRENT_DATE)",
    [cOh, vIn],
  );

  const insertEntry = async ({ userId, clockIn, clockOut, notes, locationId }) =>
    (await one(
      `INSERT INTO time_entries
         (user_id, clock_in, clock_out, break_minutes, total_hours, notes, original_clock_in, original_clock_out, created_by, location_id)
       VALUES ($1, $2::timestamptz, $3::timestamptz, 0, 1, $4, $2::timestamptz, $3::timestamptz, $1, $5) RETURNING id`,
      [userId, clockIn, clockOut, notes, locationId],
    )).id;
  const nowMs = Date.now();
  const hoursAgo = (hours) => new Date(nowMs - hours * 3600 * 1000).toISOString();
  const teIn = await insertEntry({ userId: admin.id, clockIn: hoursAgo(2), clockOut: hoursAgo(1), notes: `LocQA entry IN ${suffix}`, locationId: inId });
  const teOh = await insertEntry({ userId: admin.id, clockIn: hoursAgo(4), clockOut: hoursAgo(3), notes: `LocQA entry OH ${suffix}`, locationId: ohId });
  const teUnassigned = await insertEntry({ userId: admin.id, clockIn: hoursAgo(6), clockOut: hoursAgo(5), notes: `LocQA entry UN ${suffix}`, locationId: null });
  seeded.timeEntries.push(teIn, teOh, teUnassigned);

  // Past week for staff2: used to test stored weekly report snapshots and exports.
  const pastWeek = "2024-01-01";
  const existingPast = await one("SELECT id FROM weekly_reports WHERE user_id = $1 AND week_start = $2::date", [staff2.id, pastWeek]);
  must("Past QA week is unused for staff2", !existingPast);
  const peIn = await insertEntry({ userId: staff2.id, clockIn: "2024-01-02T14:00:00Z", clockOut: "2024-01-02T15:00:00Z", notes: `LocQA past entry IN ${suffix}`, locationId: inId });
  const peOh = await insertEntry({ userId: staff2.id, clockIn: "2024-01-03T14:00:00Z", clockOut: "2024-01-03T15:00:00Z", notes: `LocQA past entry OH ${suffix}`, locationId: ohId });
  const peUnassigned = await insertEntry({ userId: staff2.id, clockIn: "2024-01-04T14:00:00Z", clockOut: "2024-01-04T15:00:00Z", notes: `LocQA past entry UN ${suffix}`, locationId: null });
  seeded.timeEntries.push(peIn, peOh, peUnassigned);
  const peExpIn = await insertExpense({ date: "2024-01-02", description: `LocQA PastExpenseIn ${suffix}`, amount: 5.55, vehicleId: vIn, notes: `LocQA past expense IN ${suffix}`, locationId: inId });
  const peExpOh = await insertExpense({ date: "2024-01-03", description: `LocQA PastExpenseOh ${suffix}`, amount: 6.66, vehicleId: vOh, notes: `LocQA past expense OH ${suffix}`, locationId: ohId });
  const peExpUn = await insertExpense({ date: "2024-01-04", description: `LocQA PastExpenseUn ${suffix}`, amount: 7.77, notes: `LocQA past expense UN ${suffix}`, locationId: null });
  seeded.expenses.push(peExpIn, peExpOh, peExpUn);
  const pttIn = await insertTitleTransaction(vIn, "2024-01-02", `LocQA past title IN ${suffix}`, inId);
  const pttOh = await insertTitleTransaction(vOh, "2024-01-03", `LocQA past title OH ${suffix}`, ohId);
  const pttUn = await insertTitleTransaction(vUnassigned, "2024-01-04", `LocQA past title UN ${suffix}`, null);
  seeded.titleTransactions.push(pttIn, pttOh, pttUn);

  // Historical snapshot fixture: records created at IN, then the vehicle/customer move to OH.
  const cHist = await insertCustomer("CustomerHist", inId, "VIP Motors IN");
  seeded.customers.push(cHist);
  const vinHist = `1HGCM82633A${String(Date.now()).slice(-6)}`;
  const vHist = await insertVehicle({
    vin: vinHist,
    customerId: cHist,
    dealershipId: inId,
    dealershipName: "VIP Motors IN",
    vehicleLocId: inId,
    vehicleLocName: "VIP Motors IN",
    titleLocId: inId,
    titleLocName: "VIP Motors IN",
  });
  const dealHist = await one(
    `INSERT INTO deals (deal_number, customer_id, vehicle_id, location_id, dealership_location, created_by)
     VALUES ($1, $2, $3, $4, 'VIP Motors IN', $5) RETURNING id`,
    [`LQH-${suffix}`, cHist, vHist, inId, admin.id],
  );
  seeded.deals.push(dealHist.id);
  await pool.query("UPDATE vehicles SET deal_id = $2, deal_number = $3 WHERE id = $1", [vHist, dealHist.id, `LQH-${suffix}`]);
  const tHist = await insertTransfer(vHist, cHist, `LocQA HistTransfer ${suffix}`, `LocQA hist transfer ${suffix}`, inId);
  const eHist = await insertExpense({ date: "2024-01-08", description: `LocQA HistExpense ${suffix}`, amount: 8.88, vehicleId: vHist, notes: `LocQA hist expense ${suffix}`, locationId: inId });
  seeded.expenses.push(eHist);
  const ttHist = await insertTitleTransaction(vHist, "2024-01-08", `LocQA HistTitle ${suffix}`, inId);
  seeded.titleTransactions.push(ttHist);

  const hashRows = async () => {
    const row = await one(
      `SELECT md5(
         (SELECT string_agg(id::text || ':' || COALESCE(dealership_location_id::text, '') || ':' || COALESCE(vehicle_location_id::text, ''), ',' ORDER BY id) FROM vehicles WHERE id = ANY($1::uuid[]))
         || '|' || (SELECT string_agg(id::text || ':' || COALESCE(dealership_location_id::text, ''), ',' ORDER BY id) FROM customers WHERE id = ANY($2::uuid[]))
         || '|' || (SELECT string_agg(id::text || ':' || COALESCE(location_id::text, ''), ',' ORDER BY id) FROM time_entries WHERE id = ANY($3::uuid[]))
         || '|' || (SELECT string_agg(id::text || ':' || amount::text, ',' ORDER BY id) FROM expenses WHERE id = ANY($4::uuid[]))
       ) AS hash`,
      [seeded.vehicles, seeded.customers, seeded.timeEntries, seeded.expenses],
    );
    return row.hash;
  };
  const beforeHash = await hashRows();

  // ------------------------------------------------------- global selector API
  const unauthPost = await post("", "/api/location-filter", { value: inId });
  check("Global selector API rejects unauthenticated requests", unauthPost.status === 401, `status ${unauthPost.status}`);
  const staffSet = await post(staffCookie, "/api/location-filter", { value: inId });
  check(
    "Staff can set the global location cookie",
    staffSet.status === 200 && staffSet.setCookies.some((entry) => entry.includes("vip_location_filter=") && entry.includes(inId)),
    `status ${staffSet.status}`,
  );
  const pseudoSet = await post(adminCookie, "/api/location-filter", { value: bmvId });
  check("Global selector API rejects non-dealership directory aliases", pseudoSet.status === 400, `status ${pseudoSet.status}`);
  const inactiveSet = await post(adminCookie, "/api/location-filter", { value: "00000000-0000-0000-0000-000000000000" });
  check("Global selector API rejects unknown location ids", inactiveSet.status === 400, `status ${inactiveSet.status}`);
  const allSet = await post(adminCookie, "/api/location-filter", { value: "all" });
  check("Global selector API accepts All Locations", allSet.status === 200 && allSet.data?.selection?.kind === "all", JSON.stringify(allSet.data));
  const unassignedSet = await post(adminCookie, "/api/location-filter", { value: "unassigned" });
  check("Global selector API accepts Unassigned", unassignedSet.status === 200 && unassignedSet.data?.selection?.kind === "unassigned", JSON.stringify(unassignedSet.data));

  // -------------------------------------------------------- selector rendering
  const allDash = await getPage(withLocation(adminCookie, "all"), "/dashboard");
  check("Dashboard renders with All Locations", allDash.status === 200 && allDash.html.includes("Viewing: All Locations"), `status ${allDash.status}`);
  check("Dashboard selector includes active directory dealerships and additional active location", allDash.html.includes("VIP Motors IN") && allDash.html.includes("VIP Motors OH") && allDash.html.includes("VIP Cincy") && allDash.html.includes(tempLocation.name));
  check("Global selector excludes BMV/Customer/Another Dealer/Other aliases", !allDash.html.includes(`value="${bmvId}"`) && !allDash.html.includes(`value="${loc.Customer}"`) && !allDash.html.includes(`value="${loc["Another Dealer"]}"`) && !allDash.html.includes(`value="${loc.Other}"`));
  check("Global selector excludes non-dealership directory entries", !allDash.html.includes("Midwest Title Group"));
  check("Global selector includes All Locations and Unassigned options", allDash.html.includes('value="all"') && allDash.html.includes('value="unassigned"'));
  check(
    "Dashboard has one global location selector in navigation and no duplicate dashboard card",
    allDash.html.includes('aria-label="Global dealership location"') &&
      allDash.html.includes("Global dealership location") &&
      !allDash.html.includes("Applies to the dashboard and every section"),
  );

  // -------------------------------------------------------- dashboard switching
  for (const [label, scope, expectedLabel] of [
    ["VIP Motors IN", inId, "VIP Motors IN"],
    ["VIP Motors OH", ohId, "VIP Motors OH"],
    ["Unassigned", "unassigned", "Unassigned"],
    ["All Locations", "all", "All Locations"],
  ]) {
    const page = await getPage(withLocation(adminCookie, scope), "/dashboard");
    const expected = await expectedDashboard(scope, admin.id);
    const vehicles = statValue(page.html, "Vehicles tracked");
    const held = statValue(page.html, "Titles held by VIP Motors");
    const dealer = statValue(page.html, "Titles with another dealer");
    const waiting = statValue(page.html, "Titles waiting to be received");
    const transfers = statValue(page.html, "Customer transfers outstanding");
    const hoursMatch = page.html.match(/Hours this week: <strong[^>]*>([^<]+)<\/strong>/);
    const expenseMatch = page.html.match(/Expenses this month<\/p>[\s\S]{0,500}?<p[^>]*>([^<]+)<\/p>/);
    check(
      `Dashboard totals match database for ${label}`,
      page.status === 200 &&
        page.html.includes(`Viewing: ${expectedLabel}`) &&
        Number(vehicles) === expected.vehicles &&
        Number(held) === expected.titlesHeld &&
        Number(dealer) === expected.titlesWithDealer &&
        Number(waiting) === expected.titlesWaiting &&
        Number(transfers) === expected.outstandingTransfers &&
        Math.abs(Number(hoursMatch?.[1] ?? NaN) - expected.hours) < 0.011 &&
        Math.abs(moneyNumber(expenseMatch?.[1]) - expected.expenses) < 0.011,
      `got vehicles=${vehicles}/${expected.vehicles} held=${held}/${expected.titlesHeld} dealer=${dealer}/${expected.titlesWithDealer} waiting=${waiting}/${expected.titlesWaiting} transfers=${transfers}/${expected.outstandingTransfers} hours=${hoursMatch?.[1]}/${expected.hours} expenses=${expenseMatch?.[1]}/${expected.expenses}`,
    );
    if (scope === inId) {
      check("Dashboard IN shows IN records and hides OH/Unassigned records", page.html.includes(vinIn) && !page.html.includes(vinOh) && !page.html.includes(vinUnassigned));
    } else if (scope === ohId) {
      check("Dashboard OH shows OH records and hides IN/Unassigned records", page.html.includes(vinOh) && !page.html.includes(vinIn) && !page.html.includes(vinUnassigned));
    } else if (scope === "unassigned") {
      check("Dashboard Unassigned shows unassigned records and hides located records", page.html.includes(vinUnassigned) && !page.html.includes(vinIn) && !page.html.includes(vinOh));
    }
  }

  // ------------------------------------------------------------- list pages
  const vehiclesIn = await getPage(withLocation(adminCookie, inId), `/vehicles?search=${suffix}`);
  check("Vehicles global IN shows only IN vehicle", vehiclesIn.status === 200 && vehiclesIn.html.includes(vinIn) && !vehiclesIn.html.includes(vinOh) && !vehiclesIn.html.includes(vinUnassigned));
  check("Vehicles page shows active location and clear link", vehiclesIn.html.includes("VIP Motors IN") && vehiclesIn.html.includes("Clear filters"));
  const vehiclesMulti = await getPage(withLocation(adminCookie, "all"), `/vehicles?search=${suffix}&locations=${inId},${ohId}`);
  check("Vehicles multi-location filter shows IN + OH and hides Unassigned", vehiclesMulti.html.includes(vinIn) && vehiclesMulti.html.includes(vinOh) && !vehiclesMulti.html.includes(vinUnassigned));
  const vehiclesUnassigned = await getPage(withLocation(adminCookie, "all"), `/vehicles?search=${suffix}&locations=unassigned`);
  check("Vehicles Unassigned filter shows only unassigned vehicle", vehiclesUnassigned.html.includes(vinUnassigned) && !vehiclesUnassigned.html.includes(vinIn) && !vehiclesUnassigned.html.includes(vinOh));
  const vehiclesPhysical = await getPage(withLocation(adminCookie, inId), `/vehicles?search=${suffix}&vehicleLocation=${encodeURIComponent("VIP Motors OH")}`);
  check("Physical vehicle location filter is separate from dealership location", vehiclesPhysical.html.includes(vinIn) && !vehiclesPhysical.html.includes(vinOh));
  const vehiclesTitleLoc = await getPage(withLocation(adminCookie, inId), `/vehicles?search=${suffix}&titleLocation=${encodeURIComponent("BMV")}`);
  check("Physical title location filter is separate from dealership location", vehiclesTitleLoc.html.includes(vinIn) && !vehiclesTitleLoc.html.includes(vinOh));
  const vehiclesWrongPhysical = await getPage(withLocation(adminCookie, ohId), `/vehicles?search=${suffix}&vehicleLocation=${encodeURIComponent("VIP Motors OH")}`);
  check("Global dealership scope still excludes a vehicle physically at OH but sold by IN", !vehiclesWrongPhysical.html.includes(vinIn) && !vehiclesWrongPhysical.html.includes(vinOh));
  const vehiclesLegacyLocation = await getPage(withLocation(adminCookie, "all"), `/vehicles?search=${suffix}&location=${encodeURIComponent("VIP Motors OH")}`);
  check("Legacy location query matches dealership location only, not physical vehicle location", vehiclesLegacyLocation.html.includes(vinOh) && !vehiclesLegacyLocation.html.includes(vinIn));
  const vehiclesIntersectNone = await getPage(withLocation(adminCookie, inId), `/vehicles?search=${suffix}&locations=${ohId}`);
  check("Page location filter intersects with global scope", !vehiclesIntersectNone.html.includes(vinIn) && !vehiclesIntersectNone.html.includes(vinOh) && !vehiclesIntersectNone.html.includes(vinUnassigned));
  const vehiclesCombined = await getPage(withLocation(adminCookie, "all"), `/vehicles?search=${suffix}&status=in_inventory&locations=${inId},unassigned`);
  check("Vehicles combines search + status + multi-location", vehiclesCombined.html.includes(vinIn) && vehiclesCombined.html.includes(vinUnassigned) && !vehiclesCombined.html.includes(vinOh));

  const titlesIn = await getPage(withLocation(adminCookie, inId), `/vehicles?view=title_records&search=${suffix}`);
  check("Title Management global IN shows only IN title record", titlesIn.status === 200 && titlesIn.html.includes(vinIn) && !titlesIn.html.includes(vinOh) && !titlesIn.html.includes(vinUnassigned));
  const titlesMulti = await getPage(withLocation(adminCookie, "all"), `/vehicles?view=title_records&search=${suffix}&locations=${ohId},unassigned`);
  check("Title Management multi-location filter works", titlesMulti.html.includes(vinOh) && titlesMulti.html.includes(vinUnassigned) && !titlesMulti.html.includes(vinIn));

  const transfersIn = await getPage(withLocation(adminCookie, inId), `/transfers?search=${suffix}`);
  check("Transfers global IN shows only IN transfer", transfersIn.status === 200 && transfersIn.html.includes(`LocQA TransferIn ${suffix}`) && !transfersIn.html.includes(`LocQA TransferOh ${suffix}`) && !transfersIn.html.includes(`LocQA TransferUnassigned ${suffix}`));
  const transfersMulti = await getPage(withLocation(adminCookie, "all"), `/transfers?search=${suffix}&locations=${ohId},unassigned`);
  check("Transfers multi-location filter works", transfersMulti.html.includes(`LocQA TransferOh ${suffix}`) && transfersMulti.html.includes(`LocQA TransferUnassigned ${suffix}`) && !transfersMulti.html.includes(`LocQA TransferIn ${suffix}`));

  const customersIn = await getPage(withLocation(adminCookie, inId), `/customers?search=${suffix}`);
  check("Customers global IN shows only IN customer", customersIn.status === 200 && customersIn.html.includes(`CustomerIn ${suffix}`) && !customersIn.html.includes(`CustomerOh ${suffix}`) && !customersIn.html.includes(`CustomerUnassigned ${suffix}`));
  const customersMulti = await getPage(withLocation(adminCookie, "all"), `/customers?search=${suffix}&locations=${ohId},unassigned`);
  check("Customers multi-location filter works", customersMulti.html.includes(`CustomerOh ${suffix}`) && customersMulti.html.includes(`CustomerUnassigned ${suffix}`) && !customersMulti.html.includes(`CustomerIn ${suffix}`));

  const expensesIn = await getPage(withLocation(adminCookie, inId), `/expenses?search=${suffix}`);
  check("Expenses global IN shows only IN-derived expense", expensesIn.status === 200 && expensesIn.html.includes(`LocQA ExpenseIn ${suffix}`) && !expensesIn.html.includes(`LocQA ExpenseOh ${suffix}`) && !expensesIn.html.includes(`LocQA ExpenseUnassigned ${suffix}`) && !expensesIn.html.includes(`LocQA ExpenseCustomerOh ${suffix}`));
  const expensesMulti = await getPage(withLocation(adminCookie, "all"), `/expenses?search=${suffix}&locations=${ohId},unassigned`);
  check("Expenses multi-location filter includes vehicle/customer-derived OH and unassigned", expensesMulti.html.includes(`LocQA ExpenseOh ${suffix}`) && expensesMulti.html.includes(`LocQA ExpenseCustomerOh ${suffix}`) && expensesMulti.html.includes(`LocQA ExpenseUnassigned ${suffix}`) && !expensesMulti.html.includes(`LocQA ExpenseIn ${suffix}`));
  const expensesCombined = await getPage(withLocation(adminCookie, "all"), `/expenses?search=${suffix}&from=2026-12-01&to=2026-12-31&locations=${inId}`);
  check("Expenses combines search + date + location", expensesCombined.html.includes(`LocQA ExpenseIn ${suffix}`) && !expensesCombined.html.includes(`LocQA ExpenseOh ${suffix}`));

  // ------------------------------------------------------------- detail guards
  const guardChecks = [
    ["Transfer detail", `/transfers/${tOh}`, `/transfers/${tIn}`],
    ["Expense detail", `/expenses/${eOh}`, `/expenses/${eIn}`],
  ];
  for (const [label, hiddenPath, visiblePath] of guardChecks) {
    const hidden = await getPage(withLocation(adminCookie, inId), hiddenPath);
    const visible = await getPage(withLocation(adminCookie, inId), visiblePath);
    check(`${label} respects global location scope`, hidden.status === 404 && visible.status === 200, `hidden=${hidden.status} visible=${visible.status}`);
  }

  // Vehicle and customer detail pages follow the user's assigned dealership
  // locations (not the global view filter). staff2 is assigned to VIP Motors IN only.
  const restrictedHiddenVehicle = await getPage(withLocation(staff2Cookie, "all"), `/vehicles/${vOh}`);
  const restrictedVisibleVehicle = await getPage(withLocation(staff2Cookie, "all"), `/vehicles/${vIn}`);
  check("Vehicle detail enforces assigned dealership locations", restrictedHiddenVehicle.status === 404 && restrictedVisibleVehicle.status === 200, `hidden=${restrictedHiddenVehicle.status} visible=${restrictedVisibleVehicle.status}`);
  const restrictedHiddenCustomer = await getPage(withLocation(staff2Cookie, "all"), `/customers/${cOh}`);
  const restrictedVisibleCustomer = await getPage(withLocation(staff2Cookie, "all"), `/customers/${cIn}`);
  check("Customer detail enforces assigned dealership locations", restrictedHiddenCustomer.status === 404 && restrictedVisibleCustomer.status === 200, `hidden=${restrictedHiddenCustomer.status} visible=${restrictedVisibleCustomer.status}`);

  const profileOh = await getPage(withLocation(adminCookie, ohId), `/customers/${cOh}`);
  const profileOhRestricted = await getPage(withLocation(staff2Cookie, "all"), `/customers/${cOh}`);
  check("Customer profile is hidden outside assigned dealership locations", profileOh.status === 200 && profileOh.html.includes(`CustomerOh ${suffix}`) && profileOh.html.includes(vinOh) && profileOhRestricted.status === 404, `admin=${profileOh.status} restricted=${profileOhRestricted.status}`);

  // ------------------------------------------------------------- JSON APIs
  const apiVehicleOptions = await getJson(withLocation(adminCookie, inId), `/api/vehicles?options=1&search=${suffix}`);
  const apiOptionVins = (apiVehicleOptions.data?.options ?? []).map((row) => row.vin);
  check("Vehicle picker options respect global location scope", apiVehicleOptions.status === 200 && apiOptionVins.includes(vinIn) && !apiOptionVins.includes(vinOh) && !apiOptionVins.includes(vinUnassigned), JSON.stringify(apiOptionVins));
  const apiVehicles = await getJson(withLocation(adminCookie, inId), `/api/vehicles?search=${suffix}`);
  const apiVehicleVins = (apiVehicles.data?.vehicles ?? []).map((row) => row.vin);
  check("Vehicles API respects global location scope", apiVehicles.status === 200 && apiVehicleVins.includes(vinIn) && !apiVehicleVins.includes(vinOh) && !apiVehicleVins.includes(vinUnassigned), JSON.stringify(apiVehicleVins));
  const apiCustomers = await getJson(withLocation(adminCookie, inId), `/api/customers?search=${suffix}`);
  const apiCustomerNames = (apiCustomers.data?.customers ?? []).map((row) => `${row.first_name} ${row.last_name}`);
  check("Customers API respects global location scope", apiCustomers.status === 200 && apiCustomerNames.includes(`LocQA CustomerIn ${suffix}`) && !apiCustomerNames.includes(`LocQA CustomerOh ${suffix}`), JSON.stringify(apiCustomerNames));
  const apiTransfers = await getJson(withLocation(adminCookie, inId), `/api/transfers?search=${suffix}`);
  const apiTransferNames = (apiTransfers.data?.transfers ?? []).map((row) => row.customer_name);
  check("Transfers API respects global location scope", apiTransfers.status === 200 && apiTransferNames.includes(`LocQA TransferIn ${suffix}`) && !apiTransferNames.includes(`LocQA TransferOh ${suffix}`), JSON.stringify(apiTransferNames));
  const apiExpenses = await getJson(withLocation(adminCookie, inId), `/api/expenses?search=${suffix}`);
  const apiExpenseDescriptions = (apiExpenses.data?.expenses ?? []).map((row) => row.description);
  check("Expenses API respects global location scope and totals", apiExpenses.status === 200 && apiExpenseDescriptions.includes(`LocQA ExpenseIn ${suffix}`) && !apiExpenseDescriptions.includes(`LocQA ExpenseOh ${suffix}`) && Number(apiExpenses.data?.totals?.monthTotal ?? NaN) >= 11.11, JSON.stringify({ descriptions: apiExpenseDescriptions, totals: apiExpenses.data?.totals }));

  // ------------------------------------------------------------- timesheets
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const tsIn = await getJson(withLocation(adminCookie, inId), `/api/timesheet?userId=${admin.id}&from=${monthStart}&to=${today}`);
  const tsInIds = (tsIn.data?.entries ?? []).map((row) => row.id);
  check("Timesheet API global IN shows only IN entry", tsIn.status === 200 && tsInIds.includes(teIn) && !tsInIds.includes(teOh) && !tsInIds.includes(teUnassigned), JSON.stringify(tsInIds));
  const tsMulti = await getJson(withLocation(adminCookie, "all"), `/api/timesheet?userId=${admin.id}&from=${monthStart}&to=${today}&locations=${inId},${ohId}`);
  const tsMultiIds = (tsMulti.data?.entries ?? []).map((row) => row.id);
  check("Timesheet API multi-location filter works", tsMultiIds.includes(teIn) && tsMultiIds.includes(teOh) && !tsMultiIds.includes(teUnassigned), JSON.stringify(tsMultiIds));
  const tsUnassigned = await getJson(withLocation(adminCookie, "unassigned"), `/api/timesheet?userId=${admin.id}&from=${monthStart}&to=${today}`);
  const tsUnassignedIds = (tsUnassigned.data?.entries ?? []).map((row) => row.id);
  check("Timesheet API Unassigned filter works", tsUnassignedIds.includes(teUnassigned) && !tsUnassignedIds.includes(teIn) && !tsUnassignedIds.includes(teOh), JSON.stringify(tsUnassignedIds));
  const tsPage = await getPage(withLocation(adminCookie, inId), "/timesheet");
  check("Timesheet page renders location filter and active location", tsPage.status === 200 && tsPage.html.includes("Global location view: VIP Motors IN") && tsPage.html.includes("Dealership location"));
  const tsExport = await getPage(withLocation(adminCookie, inId), `/api/export/timesheet?userId=${admin.id}&from=${monthStart}&to=${today}`);
  check("Timesheet export accepts global location scope", tsExport.status === 200, `status ${tsExport.status}`);

  // ------------------------------------------------------- weekly live report
  const liveWeekDate = new Date(`${today}T00:00:00.000Z`);
  const liveWeek = new Date(liveWeekDate.getTime() - ((liveWeekDate.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
  const liveIn = await getJson(withLocation(adminCookie, inId), `/api/weekly-summary?week=${liveWeek}&userId=${admin.id}`);
  const liveInActivities = (liveIn.data?.report?.titles?.activities ?? []).map((row) => row.id);
  const liveInExpenses = (liveIn.data?.report?.expenses?.items ?? []).map((row) => row.id);
  const liveInEntries = (liveIn.data?.report?.timesheet?.entries ?? []).map((row) => row.id);
  check(
    "Weekly summary API global IN filters title activity, expenses and time entries",
    liveIn.status === 200 &&
      liveInActivities.includes(ttIn) && !liveInActivities.includes(ttOh) && !liveInActivities.includes(ttUnassigned) &&
      liveInExpenses.includes(eIn) && !liveInExpenses.includes(eOh) && !liveInExpenses.includes(eUnassigned) &&
      liveInEntries.includes(teIn) && !liveInEntries.includes(teOh) && !liveInEntries.includes(teUnassigned),
    `status=${liveIn.status} activities=${JSON.stringify(liveInActivities)} expenses=${JSON.stringify(liveInExpenses)} entries=${JSON.stringify(liveInEntries)}`,
  );
  const liveInHours = (liveIn.data?.report?.timesheet?.entries ?? []).filter((row) => row.counted).reduce((sum, row) => sum + Number(row.hours ?? 0), 0);
  const liveInExpenseSum = (liveIn.data?.report?.expenses?.items ?? []).reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  check(
    "Weekly summary API IN totals equal filtered rows",
    Math.abs(Number(liveIn.data?.report?.timesheet?.total_hours ?? NaN) - liveInHours) < 0.011 &&
      Math.abs(Number(liveIn.data?.report?.expenses?.total ?? NaN) - liveInExpenseSum) < 0.011 &&
      liveInExpenses.includes(eIn) && !liveInExpenses.includes(eOh),
    `hours=${liveIn.data?.report?.timesheet?.total_hours}/${liveInHours} expenses=${liveIn.data?.report?.expenses?.total}/${liveInExpenseSum}`,
  );
  const liveMulti = await getJson(withLocation(adminCookie, "all"), `/api/weekly-summary?week=${liveWeek}&userId=${admin.id}&locations=${inId},${ohId}`);
  const liveMultiActivities = (liveMulti.data?.report?.titles?.activities ?? []).map((row) => row.id);
  const liveMultiEntries = (liveMulti.data?.report?.timesheet?.entries ?? []).map((row) => row.id);
  check(
    "Weekly summary API multi-location filter works",
    liveMultiActivities.includes(ttIn) && liveMultiActivities.includes(ttOh) && !liveMultiActivities.includes(ttUnassigned) &&
      liveMultiEntries.includes(teIn) && liveMultiEntries.includes(teOh) && !liveMultiEntries.includes(teUnassigned),
    `activities=${JSON.stringify(liveMultiActivities)} entries=${JSON.stringify(liveMultiEntries)}`,
  );
  const livePageIn = await getPage(withLocation(adminCookie, inId), `/weekly-summary?week=${liveWeek}`);
  check(
    "Weekly summary page shows filtered location status and hides submit panel",
    livePageIn.status === 200 && livePageIn.html.includes("Location view: VIP Motors IN") && livePageIn.html.includes("This page shows VIP Motors IN records only") && !livePageIn.html.includes("SUBMIT WEEKLY REPORT"),
    `status=${livePageIn.status}`,
  );
  const livePageAll = await getPage(withLocation(adminCookie, "all"), `/weekly-summary?week=${liveWeek}`);
  check("Weekly summary page All Locations keeps submit panel", livePageAll.status === 200 && livePageAll.html.includes("SUBMIT WEEKLY REPORT"));
  const livePdfMatch = livePageIn.html.match(/href="(\/api\/weekly-summary\/export\?format=pdf[^"]*)"/);
  const livePdfHref = livePdfMatch ? livePdfMatch[1].replace(/&amp;/g, "&") : "";
  check(
    "Filtered weekly summary exports live scoped report when stored snapshot has no location metadata",
    Boolean(livePdfHref) && livePdfHref.includes(`week=${liveWeek}`) && !livePdfHref.includes("revisionId=") && livePageIn.html.includes("No submitted snapshot matches the current filters"),
    livePdfHref,
  );
  const livePdf = livePdfHref ? await getPage(withLocation(adminCookie, inId), livePdfHref) : { status: 0 };
  check("Filtered weekly summary live PDF export returns 200", livePdf.status === 200, `status=${livePdf.status}`);
  const weekControlsPage = await getPage(withLocation(adminCookie, "all"), `/weekly-summary?week=${liveWeek}&locations=${inId}`);
  check("Weekly week/employee controls preserve section location tokens", weekControlsPage.status === 200 && weekControlsPage.html.includes(`locations=${inId}`) && weekControlsPage.html.includes("Previous week"));

  // ------------------------------------------- stored weekly report snapshot
  const submit = await post(adminCookie, "/api/weekly-summary/submit", { userId: staff2.id, weekStart: pastWeek });
  must("Seeded staff2 weekly report submits", submit.status === 201 || submit.status === 200, `status=${submit.status} ${JSON.stringify(submit.data)}`);
  const revisionId = submit.data?.report?.id;
  const reportId = submit.data?.report?.reportId;
  must("Submitted weekly revision id returned", Boolean(revisionId && reportId));
  seeded.weeklyReports.push(reportId);

  const storedIn = await getJson(withLocation(adminCookie, inId), `/api/weekly-summary?week=${pastWeek}&userId=${staff2.id}`);
  const storedInActivities = (storedIn.data?.report?.titles?.activities ?? []).map((row) => row.id);
  const storedInExpenses = (storedIn.data?.report?.expenses?.items ?? []).map((row) => row.id);
  const storedInEntries = (storedIn.data?.report?.timesheet?.entries ?? []).map((row) => row.id);
  check(
    "Stored weekly snapshot filters to IN rows and totals",
    storedIn.status === 200 &&
      storedInActivities.includes(pttIn) && !storedInActivities.includes(pttOh) && !storedInActivities.includes(pttUn) &&
      storedInExpenses.includes(peExpIn) && !storedInExpenses.includes(peExpOh) && !storedInExpenses.includes(peExpUn) &&
      storedInEntries.includes(peIn) && !storedInEntries.includes(peOh) && !storedInEntries.includes(peUnassigned) &&
      Math.abs(Number(storedIn.data?.report?.timesheet?.total_hours ?? NaN) - 1) < 0.011 &&
      Math.abs(Number(storedIn.data?.report?.expenses?.total ?? NaN) - 5.55) < 0.011,
    `status=${storedIn.status} activities=${JSON.stringify(storedInActivities)} expenses=${JSON.stringify(storedInExpenses)} entries=${JSON.stringify(storedInEntries)} hours=${storedIn.data?.report?.timesheet?.total_hours} total=${storedIn.data?.report?.expenses?.total}`,
  );
  const storedOh = await getJson(withLocation(adminCookie, ohId), `/api/weekly-summary?week=${pastWeek}&userId=${staff2.id}`);
  const storedOhActivities = (storedOh.data?.report?.titles?.activities ?? []).map((row) => row.id);
  const storedOhEntries = (storedOh.data?.report?.timesheet?.entries ?? []).map((row) => row.id);
  check(
    "Stored weekly snapshot filters to OH rows and totals",
    storedOhActivities.includes(pttOh) && !storedOhActivities.includes(pttIn) &&
      storedOhEntries.includes(peOh) && !storedOhEntries.includes(peIn) &&
      Math.abs(Number(storedOh.data?.report?.expenses?.total ?? NaN) - 6.66) < 0.011,
    `activities=${JSON.stringify(storedOhActivities)} entries=${JSON.stringify(storedOhEntries)} total=${storedOh.data?.report?.expenses?.total}`,
  );
  const storedUn = await getJson(withLocation(adminCookie, "unassigned"), `/api/weekly-summary?week=${pastWeek}&userId=${staff2.id}`);
  const storedUnActivities = (storedUn.data?.report?.titles?.activities ?? []).map((row) => row.id);
  const storedUnEntries = (storedUn.data?.report?.timesheet?.entries ?? []).map((row) => row.id);
  check(
    "Stored weekly snapshot filters to Unassigned rows and totals",
    storedUnActivities.includes(pttUn) && !storedUnActivities.includes(pttIn) &&
      storedUnEntries.includes(peUnassigned) && !storedUnEntries.includes(peIn) &&
      Math.abs(Number(storedUn.data?.report?.expenses?.total ?? NaN) - 7.77) < 0.011,
    `activities=${JSON.stringify(storedUnActivities)} entries=${JSON.stringify(storedUnEntries)} total=${storedUn.data?.report?.expenses?.total}`,
  );

  const reportsIn = await getPage(withLocation(adminCookie, inId), `/weekly-summary/reports?userId=${staff2.id}`);
  check("Reports list shows matching stored revision under IN", reportsIn.status === 200 && reportsIn.html.includes(revisionId) && reportsIn.html.includes("VIP Motors IN"));
  const reportsEmpty = await getPage(withLocation(adminCookie, tempLocation.id), `/weekly-summary/reports?userId=${staff2.id}`);
  check("Reports list hides revision with no rows in selected location", reportsEmpty.status === 200 && !reportsEmpty.html.includes(revisionId));
  const detailIn = await getPage(withLocation(adminCookie, inId), `/weekly-summary/reports/${revisionId}`);
  check("Report detail filters snapshot rows for IN", detailIn.status === 200 && detailIn.html.includes(vinIn) && !detailIn.html.includes(vinOh) && !detailIn.html.includes(vinUnassigned));
  const detailOh = await getPage(withLocation(adminCookie, ohId), `/weekly-summary/reports/${revisionId}`);
  check("Report detail filters snapshot rows for OH", detailOh.status === 200 && detailOh.html.includes(vinOh) && !detailOh.html.includes(vinIn));
  const exportIn = await getPage(withLocation(adminCookie, inId), `/api/weekly-summary/export?format=xlsx&revisionId=${revisionId}`);
  check("Weekly Excel export accepts location scope for stored revision", exportIn.status === 200, `status=${exportIn.status}`);
  const exportPdf = await getPage(withLocation(adminCookie, inId), `/api/weekly-summary/export?format=pdf&revisionId=${revisionId}`);
  check("Weekly PDF export accepts location scope for stored revision", exportPdf.status === 200, `status=${exportPdf.status}`);

  // ------------------------------------------------------------- staff access
  const staffDash = await getPage(withLocation(staffCookie, inId), "/dashboard");
  check("Staff dashboard respects global location and shows active location", staffDash.status === 200 && staffDash.html.includes("Viewing: VIP Motors IN") && staffDash.html.includes(vinIn) && !staffDash.html.includes(vinOh));
  const staffVehicles = await getPage(withLocation(staffCookie, inId), `/vehicles?search=${suffix}`);
  check("Staff vehicle list respects global location", staffVehicles.status === 200 && staffVehicles.html.includes(vinIn) && !staffVehicles.html.includes(vinOh));
  const staffLocations = await getPage(staffCookie, "/settings/locations");
  check("Existing staff permission restriction remains intact", staffLocations.status >= 300 && staffLocations.status < 400, `status ${staffLocations.status}`);

  // ------------------------------------------------------- no record mutation
  const afterHash = await hashRows();
  check("Switching and filtering locations does not modify underlying records", beforeHash === afterHash, `${beforeHash} != ${afterHash}`);

  // ------------------------------------------- historical location snapshots
  const vehiclePatch = await fetch(`${BASE_URL}/api/vehicles/${vHist}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify({
      vin: vinHist,
      year: "2021",
      make: "LocQA",
      model: `Model ${suffix}`,
      trim: "",
      body_style: "",
      exterior_color: "",
      deal_number: `LQH-${suffix}`,
      deal_id: dealHist.id,
      customer_id: cHist,
      dealership_location: "VIP Motors OH",
      vehicle_location: "VIP Motors IN",
      status: "in_inventory",
      notes: "",
    }),
  });
  const vehiclePatchBody = await vehiclePatch.text().catch(() => "");
  check("Historical fixture vehicle moves to OH", vehiclePatch.status === 200, `status=${vehiclePatch.status} ${vehiclePatchBody}`);
  await pool.query("UPDATE customers SET dealership_location_id = $2, dealership_location = 'VIP Motors OH' WHERE id = $1", [cHist, ohId]);
  const dealAfterMove = await one("SELECT location_id, dealership_location FROM deals WHERE id = $1", [dealHist.id]);
  check("Existing deal keeps its originating dealership location after the vehicle moves", dealAfterMove.location_id === inId && dealAfterMove.dealership_location === "VIP Motors IN", JSON.stringify(dealAfterMove));
  const histTransferIn = await getJson(withLocation(adminCookie, inId), `/api/transfers?search=${encodeURIComponent(`HistTransfer ${suffix}`)}`);
  const histTransferOh = await getJson(withLocation(adminCookie, ohId), `/api/transfers?search=${encodeURIComponent(`HistTransfer ${suffix}`)}`);
  check("Historical transfer stays with its originating dealership location", (histTransferIn.data?.transfers ?? []).some((row) => row.id === tHist) && !(histTransferOh.data?.transfers ?? []).some((row) => row.id === tHist));
  const histExpenseIn = await getJson(withLocation(adminCookie, inId), `/api/expenses?search=${encodeURIComponent(`HistExpense ${suffix}`)}`);
  const histExpenseOh = await getJson(withLocation(adminCookie, ohId), `/api/expenses?search=${encodeURIComponent(`HistExpense ${suffix}`)}`);
  check("Historical expense stays with its originating dealership location", (histExpenseIn.data?.expenses ?? []).some((row) => row.id === eHist) && !(histExpenseOh.data?.expenses ?? []).some((row) => row.id === eHist));
  const histTxIn = await getJson(withLocation(adminCookie, inId), `/api/vehicles/${vHist}/transactions`);
  const histTxRow = await one("SELECT dealership_location_id FROM title_transactions WHERE id = $1", [ttHist]);
  check("Historical title activity keeps its originating dealership location", histTxIn.status === 200 && (histTxIn.data?.transactions ?? []).some((row) => row.id === ttHist) && histTxRow?.dealership_location_id === inId, JSON.stringify(histTxRow));
  const histWeekIn = await getJson(withLocation(adminCookie, inId), `/api/weekly-summary?week=2024-01-08&userId=${staff2.id}`);
  const histWeekOh = await getJson(withLocation(adminCookie, ohId), `/api/weekly-summary?week=2024-01-08&userId=${staff2.id}`);
  check(
    "Weekly summary uses historical location snapshots",
    (histWeekIn.data?.report?.titles?.activities ?? []).some((row) => row.id === ttHist) &&
      (histWeekIn.data?.report?.expenses?.items ?? []).some((row) => row.id === eHist) &&
      !(histWeekOh.data?.report?.titles?.activities ?? []).some((row) => row.id === ttHist) &&
      !(histWeekOh.data?.report?.expenses?.items ?? []).some((row) => row.id === eHist),
  );

  const failed = results.filter((row) => !row.pass);
  console.log(`\nLocation QA: ${results.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log("Failed checks:");
    for (const row of failed) console.log(`- ${row.name}${row.detail ? `: ${row.detail}` : ""}`);
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
}
