/**
 * VIP Motors — Title Transactions UI refinement regression check (read-only).
 * Requires the app on BASE_URL and the QA DATABASE_URL. Does not change data.
 * Covers: summary filters/counts, toolbar, compact table + mobile cards,
 * single side-panel workspace, deep-link open state, document/BMV/next-action
 * sections, and dashboard isolation.
 */
import pg from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || process.env.INITIAL_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];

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
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  return { status: res.status, cookie: cookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ") };
}

async function getPage(cookie, path) {
  const response = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie }, redirect: "manual", cache: "no-store" });
  return { status: response.status, text: await response.text() };
}

function textOf(html) {
  return html.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function countMatches(html, pattern) {
  return (html.match(new RegExp(pattern, "g")) || []).length;
}

async function main() {
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  check("Admin signs in", admin.status === 200 && Boolean(admin.cookie), `status ${admin.status}`);

  const vehicle = (
    await pool.query(
      `SELECT v.id, v.vin, count(t.id)::int AS tx_count
         FROM vehicles v JOIN title_transactions t ON t.vehicle_id = v.id
        GROUP BY v.id, v.vin
        ORDER BY tx_count DESC, v.created_at ASC
        LIMIT 1`,
    )
  ).rows[0];
  if (!vehicle) {
    check("A vehicle with title transactions exists in QA data", false, "no vehicle with transactions");
    return finish();
  }
  const txRows = (
    await pool.query(
      `SELECT t.id, t.processing_status FROM title_transactions t WHERE t.vehicle_id = $1 ORDER BY t.created_at DESC, t.id`,
      [vehicle.id],
    )
  ).rows;
  const txIds = txRows.map((row) => row.id);
  const txCount = txIds.length;
  // Use an active transaction for the workspace actions check; a completed
  // transaction correctly shows "No further action" and has no primary button.
  const deepTxId = (
    txRows.find((row) => !["completed", "cancelled"].includes(String(row.processing_status))) ?? txRows[0]
  ).id;

  const page = await getPage(admin.cookie, `/vehicles/${vehicle.id}?tab=title-transactions`);
  const html = page.text;
  check("Title Transactions tab renders", page.status === 200 && html.includes('data-vehicle-panel="title-transactions"'), `status ${page.status}`);
  check("Header shows compact title and subtitle", html.includes("Manage title processing, documents, submissions, and transaction status for this vehicle."), "subtitle missing");
  check("Header keeps New Title Transaction and Total-Loss Claim actions", html.includes("New Title Transaction") && html.includes('data-new-total-loss') && html.includes("Total-Loss Claim"), "header actions missing");
  check("Only one Title Transactions heading is rendered in the tab panel", countMatches(html, "<h2[^>]*>Title Transactions</h2>") === 1, `found ${countMatches(html, "<h2[^>]*>Title Transactions</h2>")}`);

  const filterMatches = [...html.matchAll(/<button[^>]*data-transaction-filter="([^"]+)"[^>]*>(.*?)<\/button>/g)];
  const filters = filterMatches.map((m) => ({ key: m[1], text: textOf(m[2]) }));
  const filterLabel = (key) => filters.find((item) => item.key === key)?.text || "";
  const filterNumber = (key) => {
    const match = filterLabel(key).match(/(\d+)\s*$/);
    return match ? Number(match[1]) : NaN;
  };
  check("Summary filter keys and order are preserved", filters.map((f) => f.key).join(",") === "all,active,needs_attention,submitted,completed", JSON.stringify(filters.map((f) => f.key)));
  check("Summary labels are shown", /^Total Transactions\s+\d+$/.test(filterLabel("all")) && /^Active\s+\d+$/.test(filterLabel("active")) && /^Needs Attention\s+\d+$/.test(filterLabel("needs_attention")) && /^Submitted\s+\d+$/.test(filterLabel("submitted")) && /^Completed\s+\d+$/.test(filterLabel("completed")), JSON.stringify(filters));
  check("Total count matches database transactions", filterNumber("all") === txCount, `${filterNumber("all")} vs ${txCount}`);
  check("Active plus completed equals total count", filterNumber("active") + filterNumber("completed") === filterNumber("all"), `${filterNumber("active")} + ${filterNumber("completed")} vs ${filterNumber("all")}`);
  check("Attention and submitted counts are within active count", filterNumber("needs_attention") <= filterNumber("active") && filterNumber("submitted") <= filterNumber("active"), JSON.stringify(filters.map((f) => f.text)));

  check("Search and collapsible filter toggle are present", html.includes("data-transaction-search") && html.includes("data-transaction-filter-toggle") && html.includes('aria-controls="transaction-filter-panel"'), "search/toggle missing");
  check("Toolbar has status, type, state, employee, date, sort and clear controls", ["Filter by status", "Filter by transaction type", "Filter by state", "Filter by assigned employee", "Filter by transaction date", "Sort transactions", "data-transaction-clear-filters"].every((needle) => html.includes(needle)), "toolbar control missing");
  check("Toolbar sort options match required set", ["Most recently updated", "Oldest first", "Needs attention first", "Status", "Assigned employee"].every((label) => html.includes(label)), "sort option missing");
  check("Desktop table has all seven columns", html.includes("data-transaction-table") && countMatches(html, "<th[^>]*>") >= 7 && ["Transaction", "Status", "Next action", "Assigned to", "State / Dealership", "Last updated", "Actions"].every((label) => html.includes(`>${label}</th>`)), "table column missing");
  check("Mobile compact transaction cards render", html.includes("data-transaction-cards") && countMatches(html, "<article[^>]*data-transaction-row=") === txCount, `cards ${countMatches(html, "<article[^>]*data-transaction-row=")} vs ${txCount}`);
  check("Every database transaction appears in the list", txIds.every((id) => html.includes(`data-transaction-row="${id}"`) && html.includes(`data-transaction-select="${id}"`)), "transaction row missing");
  check("Side panel is closed on initial load", /data-transaction-panel="closed"/.test(html) && countMatches(html, "data-transaction-workspace=") === 1, "panel state mismatch");

  const deep = await getPage(admin.cookie, `/vehicles/${vehicle.id}?tab=title-transactions&tx=${deepTxId}`);
  const deepHtml = deep.text;
  check("Transaction deep link opens the side panel for that transaction", deep.status === 200 && /data-transaction-panel="open"/.test(deepHtml) && countMatches(deepHtml, "data-transaction-workspace=") === 1 && deepHtml.includes(`data-transaction-workspace="${deepTxId}"`), "deep link workspace mismatch");
  check("Workspace has all required tabs", ["overview", "documents", "bmv", "location", "activity", "earnings"].every((key) => deepHtml.includes(`data-transaction-tab="${key}"`)), "workspace tab missing");
  check("Next required action and primary action are present", deepHtml.includes("data-transaction-next-action") && deepHtml.includes("data-transaction-primary-action") && /Next required action/i.test(deepHtml), "next action missing");
  check("Documents, BMV, custody, advanced and update sections are present", ["data-transaction-document-summary", "data-transaction-bmv", "data-transaction-location", "data-transaction-advanced", "data-transaction-update"].every((needle) => deepHtml.includes(needle)), "workspace section missing");
  check("BMV section separates submission, payment and title return stages", ["Before submission", "Submission", "Payment", "Title return"].every((label) => new RegExp(label, "i").test(deepHtml)), "BMV stage label missing");
  check("Location tab label keeps QA title while showing Location & Custody", deepHtml.includes("Location &amp; Custody") && deepHtml.includes('title="Location &amp; History"'), "location label mismatch");

  const dashboard = await getPage(admin.cookie, "/dashboard");
  check("Dashboard remains intact and has no transaction workspace markup", dashboard.status === 200 && dashboard.text.includes("data-dashboard-command-center") && !dashboard.text.includes("data-transaction-workspace="), `status ${dashboard.status}`);
  await finish();
}

async function finish() {
  await pool.end().catch(() => undefined);
  const failed = results.filter((item) => !item.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error(error);
  await pool.end().catch(() => undefined);
  process.exitCode = 1;
});
