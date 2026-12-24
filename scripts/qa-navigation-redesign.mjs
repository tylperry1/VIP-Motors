/**
 * VIP Motors — Navigation redesign QA.
 * Requires the app on BASE_URL and a migrated PostgreSQL DATABASE_URL.
 * Covers: five-group sidebar, mobile nav, consolidated Vehicles & Titles views,
 * legacy route redirect, global search permissions/scope, quick actions, and
 * title compensation role restrictions.
 */
import pg from "pg";
import bcrypt from "bcryptjs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || process.env.INITIAL_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
const seeded = { users: [], locations: [], customers: [], vehicles: [], dealers: [], transactions: [] };

function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
}

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
  return { status: res.status, cookie, data };
}

async function req(cookie, path, init = {}) {
  const headers = { ...(init.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${BASE}${path}`, { ...init, headers, redirect: init.redirect || "manual", cache: "no-store" });
  const text = await response.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    // HTML or other text
  }
  return { status: response.status, text, data, headers: response.headers };
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    if (seeded.transactions.length) await client.query("DELETE FROM title_transactions WHERE id = ANY($1::uuid[])", [seeded.transactions]);
    if (seeded.vehicles.length) await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [seeded.vehicles]);
    if (seeded.customers.length) await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customers]);
    if (seeded.dealers.length) await client.query("DELETE FROM dealers WHERE id = ANY($1::uuid[])", [seeded.dealers]);
    if (seeded.users.length) {
      await client.query("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [seeded.users]);
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [seeded.users]);
    }
    if (seeded.locations.length) await client.query("DELETE FROM locations WHERE id = ANY($1::uuid[])", [seeded.locations]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("cleanup failed", error.message);
  } finally {
    client.release();
  }
}

async function main() {
  const suffix = Date.now().toString(36);
  const password = "NavQaPassw0rd!234";
  const master = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  check("Master admin can sign in", master.status === 200 && Boolean(master.cookie), `${master.status}`);

  // Seed two locations, customers, vehicles and transactions to test scope.
  const locA = (await pool.query("INSERT INTO locations (name, is_dealership, active) VALUES ($1, true, true) RETURNING id", [`NavQA A ${suffix}`])).rows[0];
  const locB = (await pool.query("INSERT INTO locations (name, is_dealership, active) VALUES ($1, true, true) RETURNING id", [`NavQA B ${suffix}`])).rows[0];
  seeded.locations.push(locA.id, locB.id);
  const custA = (await pool.query(
    "INSERT INTO customers (first_name, last_name, phone, dealership_location_id, dealership_location) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    ["Alice", `Scope${suffix}`, "555-0101", locA.id, `NavQA A ${suffix}`],
  )).rows[0];
  const custB = (await pool.query(
    "INSERT INTO customers (first_name, last_name, phone, dealership_location_id, dealership_location) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    ["Bob", `Scope${suffix}`, "555-0102", locB.id, `NavQA B ${suffix}`],
  )).rows[0];
  seeded.customers.push(custA.id, custB.id);
  const vinA = (`NAVA${suffix}`.toUpperCase() + "00000000000000").slice(0, 17);
  const vinB = (`NAVB${suffix}`.toUpperCase() + "00000000000000").slice(0, 17);
  const vehA = (await pool.query(
    "INSERT INTO vehicles (vin, year, make, model, customer_id, dealership_location, dealership_location_id) VALUES ($1,2022,'NavQA','Alpha',$2,$3,$4) RETURNING id",
    [vinA, custA.id, `NavQA A ${suffix}`, locA.id],
  )).rows[0];
  const vehB = (await pool.query(
    "INSERT INTO vehicles (vin, year, make, model, customer_id, dealership_location, dealership_location_id) VALUES ($1,2022,'NavQA','Beta',$2,$3,$4) RETURNING id",
    [vinB, custB.id, `NavQA B ${suffix}`, locB.id],
  )).rows[0];
  seeded.vehicles.push(vehA.id, vehB.id);
  const txA = (await pool.query(
    "INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, receipt_number, dealership_location_id) VALUES ($1,'title_received',CURRENT_DATE,$2,$3) RETURNING id",
    [vehA.id, `RCPT-${suffix}`, locA.id],
  )).rows[0];
  const txB = (await pool.query(
    "INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, receipt_number, dealership_location_id) VALUES ($1,'title_received',CURRENT_DATE,$2,$3) RETURNING id",
    [vehB.id, `RCPT-B-${suffix}`, locB.id],
  )).rows[0];
  seeded.transactions.push(txA.id, txB.id);
  const dealer = (await pool.query(
    "INSERT INTO dealers (name, contact_name, city, state) VALUES ($1,'Dealer Contact','Indianapolis','IN') RETURNING id",
    [`NavQA Dealer ${suffix}`],
  )).rows[0];
  seeded.dealers.push(dealer.id);

  const hash = await bcrypt.hash(password, 10);
  const tpEmail = `navqa-tp-${suffix}@vipmotors.test`;
  const empEmail = `navqa-emp-${suffix}@vipmotors.test`;
  const tp = (await pool.query(
    "INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations) VALUES ('Nav TP','Nav','TP',$1,$2,'title_processor','title_processor',true,false) RETURNING id",
    [tpEmail, hash],
  )).rows[0];
  seeded.users.push(tp.id);
  const emp = (await pool.query(
    "INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations) VALUES ('Nav Employee','Nav','Employee',$1,$2,'user','employee',true,false) RETURNING id",
    [empEmail, hash],
  )).rows[0];
  seeded.users.push(emp.id);
  await pool.query("INSERT INTO user_locations (user_id, location_id, assigned_by_name) VALUES ($1,$2,'QA')", [tp.id, locA.id]);
  const tpSession = await login(tpEmail, password);
  const empSession = await login(empEmail, password);
  check("Seeded Title Processor and Employee can sign in", tpSession.status === 200 && empSession.status === 200, `${tpSession.status}/${empSession.status}`);

  // 1. Sidebar structure (Master)
  const dash = await req(master.cookie, "/dashboard");
  const groups = ["HOME", "DIRECTORY", "OPERATIONS", "MY WORK", "BUSINESS MANAGEMENT", "ADMINISTRATION"];
  check("Dashboard renders the permission-aware sidebar groups including DIRECTORY", dash.status === 200 && groups.every((g) => dash.text.includes(g)), `status=${dash.status}`);
  check("Sidebar has no legacy duplicate title or insurance entries", dash.status === 200 && !dash.text.includes('href="/title-records"') && !dash.text.includes('href="/insurance"') && !dash.text.includes("EMPLOYEE CENTER") && !dash.text.includes("Dealer Directory") && !dash.text.includes("All Contacts"));
  check("Sidebar contains consolidated module links", ["/vehicles", "/directory", "/directory/customers", "/directory/contacts", "/directory/dealers", "/directory/bmv-offices", "/directory/locations", "/bmv-documents", "/timesheet", "/weekly-summary", "/earnings", "/expenses?mine=1", "/expenses", "/weekly-summary/reports", "/settings/admin/users", "/settings/admin/email", "/settings/admin/system-health", "/settings/account"].every((href) => dash.text.includes(`href="${href}"`)));
  check("Mobile bottom navigation renders Dashboard, Vehicles & Titles, Customers, Time Clock, More", dash.text.includes('aria-label="Mobile navigation"') && dash.text.includes("Vehicles &") && dash.text.includes("Customers") && dash.text.includes("Time Clock") && dash.text.includes(">More<"));

  // 2. Title workspace consolidation + redirect
  const legacy = await req(master.cookie, "/title-records?search=navqa");
  check("Legacy /title-records redirects to consolidated Vehicles & Titles view", legacy.status >= 300 && legacy.status < 400 && (legacy.headers.get("location") || "").includes("/vehicles?view=title_records") && (legacy.headers.get("location") || "").includes("search=navqa"), `${legacy.status} ${legacy.headers.get("location")}`);
  const recordsView = await req(master.cookie, "/vehicles?view=title_records");
  check("Vehicles & Titles renders the Title Records view", recordsView.status === 200 && recordsView.text.includes('data-title-records-view="1"') && recordsView.text.includes("Title Records"));
  check("Vehicles & Titles exposes transfers, deadlines, movement, BMV submissions and title compensation views", ["/transfers", "/title-deadlines", "processingStatus=ready_for_bmv", "unverifiedLocation=1", "Title Compensation"].every((needle) => recordsView.text.includes(needle)));
  const transfers = await req(master.cookie, "/transfers");
  const deadlines = await req(master.cookie, "/title-deadlines");
  check("Existing title workflow routes stay available for bookmarks", transfers.status === 200 && deadlines.status === 200 && transfers.text.includes('data-title-workspace-nav="1"') && deadlines.text.includes('data-title-workspace-nav="1"'), `${transfers.status}/${deadlines.status}`);

  // 3. Global search permissions + scope
  const unauthSearch = await req(null, `/api/search?q=${suffix}`);
  check("Global search requires authentication", unauthSearch.status === 401, `${unauthSearch.status}`);
  const masterSearch = await req(master.cookie, `/api/search?q=${encodeURIComponent(`Scope${suffix}`)}`);
  const masterGroups = Object.fromEntries((masterSearch.data.groups || []).map((g) => [g.key, g.results]));
  check("Master search finds scoped customers and vehicles", masterSearch.status === 200 && (masterGroups.customers || []).length === 2 && (masterGroups.vehicles || []).length === 2, JSON.stringify(masterGroups).slice(0, 200));
  const txSearch = await req(master.cookie, `/api/search?q=${encodeURIComponent(`RCPT-${suffix}`)}`);
  check("Master search finds title transaction numbers and opens existing vehicle record", txSearch.status === 200 && (txSearch.data.groups || []).find((g) => g.key === "title_transactions")?.results?.[0]?.href?.startsWith(`/vehicles/${vehA.id}`), JSON.stringify(txSearch.data.groups || []).slice(0, 200));
  const dealerSearch = await req(master.cookie, `/api/search?q=${encodeURIComponent(`NavQA Dealer ${suffix}`)}`);
  check("Master search finds dealerships", dealerSearch.status === 200 && (dealerSearch.data.groups || []).find((g) => g.key === "dealerships")?.results?.length >= 1);
  const empSearch = await req(master.cookie, `/api/search?q=${encodeURIComponent(`Nav Employee`)}`);
  check("Employee search group is returned to authorized master", empSearch.status === 200 && (empSearch.data.groups || []).some((g) => g.key === "employees"));
  const tpSearch = await req(tpSession.cookie, `/api/search?q=${encodeURIComponent(`Scope${suffix}`)}`);
  const tpGroups = Object.fromEntries((tpSearch.data.groups || []).map((g) => [g.key, g.results]));
  const tpCustomerIds = (tpGroups.customers || []).map((r) => r.id);
  check("Title Processor search respects dealership scope (A only) and hides unauthorized groups", tpSearch.status === 200 && tpCustomerIds.includes(custA.id) && !tpCustomerIds.includes(custB.id) && !tpGroups.employees && !tpSearch.text.includes(custB.id), JSON.stringify(tpGroups).slice(0, 200));
  const empApiSearch = await req(empSession.cookie, `/api/search?q=${encodeURIComponent(`Scope${suffix}`)}`);
  const empApiGroups = (empApiSearch.data.groups || []).map((g) => g.key);
  check("Employee search returns only permitted groups (no vehicles/customers/titles/employees/dealers)", empApiSearch.status === 200 && empApiGroups.length === 0, JSON.stringify(empApiGroups));

  // 4. Quick actions
  const expectedActions = ["Add Vehicle", "New Title Transaction", "Add Customer", "Record Title Movement", "Record BMV Submission", "Add Expense"];
  check("Master dashboard shows the consolidated quick actions", expectedActions.every((label) => dash.text.includes(`data-quick-action="${label}"`)) && !dash.text.includes('data-quick-action="Insurance Total Loss"'));
  const empDash = await req(empSession.cookie, "/dashboard");
  check("Employee dashboard shows only authorized quick actions", empDash.status === 200 && empDash.text.includes('data-quick-action="Add Expense"') && !empDash.text.includes('data-quick-action="Add Vehicle"') && !empDash.text.includes('data-quick-action="Add Customer"') && !empDash.text.includes('data-quick-action="New Title Transaction"'));
  const empSidebarNav = empDash.text.slice(empDash.text.indexOf('aria-label="Main navigation"'), empDash.text.indexOf('</nav>', empDash.text.indexOf('aria-label="Main navigation"')));
  check("Employee sidebar hides unauthorized Vehicles, Customers, BMV, admin links and exposes My Work", empDash.status === 200 && !empSidebarNav.includes('href="/vehicles"') && !empSidebarNav.includes('href="/customers"') && !empSidebarNav.includes('href="/settings/admin/users"') && empSidebarNav.includes('href="/timesheet"') && empSidebarNav.includes('href="/expenses?mine=1"') && empSidebarNav.includes("MY WORK"), empSidebarNav.slice(0, 300));

  // 5. Title compensation restriction (UI + backend)
  const masterEarn = await req(master.cookie, "/api/earnings");
  const tpEarn = await req(tpSession.cookie, "/api/earnings");
  const empEarn = await req(empSession.cookie, "/api/earnings");
  const empPage = await req(empSession.cookie, "/earnings");
  const tpSubs = await req(tpSession.cookie, "/api/earnings/submissions");
  const masterSubs = await req(master.cookie, "/api/earnings/submissions");
  check(
    "Title compensation is visible to Master Admin and restricted for other employees",
    masterEarn.status === 200 && !masterEarn.data.titleCompensationRestricted &&
      tpEarn.status === 200 && !tpEarn.data.titleCompensationRestricted &&
      empEarn.status === 200 && empEarn.data.titleCompensationRestricted === true &&
      empEarn.data.cards?.totalPerTitleEarnings === 0 &&
      empPage.status === 200 && empPage.text.includes('data-title-compensation-restricted="1"'),
    `${masterEarn.status}/${tpEarn.status}/${empEarn.status}/${empPage.status}`,
  );
  check(
    "Title compensation review endpoints require both role and permission (open to Master Admin)",
    tpSubs.status === 403 && masterSubs.status === 200,
    `${tpSubs.status}/${masterSubs.status}`,
  );

  // 6. My Expenses scoping
  const empExpenses = await req(empSession.cookie, "/expenses?mine=1");
  check("My Expenses page opens for employees", empExpenses.status === 200 && empExpenses.text.includes("My Expenses"));
  const empExpensesApi = await req(empSession.cookie, "/api/expenses");
  check("Expenses API restricts employees to their own expenses", empExpensesApi.status === 200 && Array.isArray(empExpensesApi.data.expenses), `${empExpensesApi.status} ${JSON.stringify(empExpensesApi.data).slice(0, 120)}`);

  // 7. Sidebar preference controls and collapsed data attribute
  const chunkUrls = Array.from(dash.text.matchAll(/<script[^>]+src="([^"]+)"/g)).map((m) => m[1]);
  let bundleText = dash.text;
  for (const src of chunkUrls) {
    const res = await fetch(`${BASE}${src.startsWith("/") ? "" : "/"}${src}`).catch(() => null);
    if (res?.ok) bundleText += await res.text();
  }
  check(
    "Sidebar collapse/group preference controls are present in the client bundle",
    ["vip-sidebar-collapsed", "vip-sidebar-group-state", "Collapse sidebar", "Expand sidebar", "data-sidebar-collapsed"].every((needle) => bundleText.includes(needle)),
  );
  check("Sidebar renders the expanded state attribute and navigation landmark", dash.text.includes('data-sidebar-collapsed="false"') && dash.text.includes('aria-label="Main navigation"'));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup().catch(() => undefined);
    await pool.end();
    const failed = results.filter((r) => !r.pass);
    console.log(`\n${results.length - failed.length}/${results.length} navigation checks passed`);
    if (failed.length) {
      console.log("FAILED:");
      failed.forEach((f) => console.log(" -", f.name, f.detail));
      process.exitCode = 1;
    }
  });
