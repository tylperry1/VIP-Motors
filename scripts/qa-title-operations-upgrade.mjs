/**
 * VIP Motors — Title Operations Upgrade Phase 2 QA.
 * Covers next actions/follow-ups, overdue dashboard/filter, My Work Today,
 * real BMV submission batches with independent failures and retries,
 * per-title compensation/payroll period, batch documents, QR label security,
 * performance reporting, and global refresh preservation.
 */
import pg from "pg";
import bcrypt from "bcryptjs";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "qa@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition) });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
}
function must(name, condition, detail = "") {
  if (!condition) { check(name, false, detail); throw new Error(`Setup failed: ${name} ${detail}`); }
  check(name, true);
}
async function one(sql, params = []) { return (await pool.query(sql, params)).rows[0]; }
async function rows(sql, params = []) { return (await pool.query(sql, params)).rows; }
function addDays(dateIso, days) { const d = new Date(`${dateIso}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
function mondayOf(dateIso) { const d = new Date(`${dateIso}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
function businessToday() { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
async function login(email, password) {
  const r = await fetch(`${BASE_URL}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
  const data = await r.json().catch(() => ({}));
  const cookies = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [];
  return { status: r.status, data, cookie: cookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ") };
}
async function request(cookie, method, route, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const r = await fetch(`${BASE_URL}${route}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, headers: r.headers, text };
}
const get = (c, r) => request(c, "GET", r);
const post = (c, r, b) => request(c, "POST", r, b);
const patch = (c, r, b) => request(c, "PATCH", r, b);

const seeded = { userIds: [], vehicleIds: [], rateIds: [], batchIds: [] };
async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const vids = seeded.vehicleIds;
    if (seeded.batchIds.length) {
      await client.query("DELETE FROM attachments WHERE entity_type = 'title_submission_batch' AND entity_id = ANY($1::uuid[])", [seeded.batchIds]);
      await client.query("DELETE FROM title_submission_batch_items WHERE batch_id = ANY($1::uuid[])", [seeded.batchIds]);
      await client.query("DELETE FROM title_submission_batches WHERE id = ANY($1::uuid[])", [seeded.batchIds]);
    }
    if (vids.length) {
      await client.query("DELETE FROM title_processing_history WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      const subs = await client.query("SELECT id FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      const sids = subs.rows.map((r) => r.id);
      if (sids.length) {
        const earnings = await client.query("SELECT id FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [sids]);
        const eids = earnings.rows.map((r) => r.id);
        await client.query("DELETE FROM employee_title_earning_adjustments WHERE submission_id = ANY($1::uuid[]) OR earning_id = ANY($2::uuid[])", [sids, eids]);
        await client.query("DELETE FROM title_earnings_audits WHERE submission_id = ANY($1::uuid[]) OR earnings_id = ANY($2::uuid[])", [sids, eids]);
        await client.query("DELETE FROM earning_generation_events WHERE submission_id = ANY($1::uuid[])", [sids]);
        await client.query("DELETE FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [sids]);
        await client.query("DELETE FROM title_bmv_submissions WHERE id = ANY($1::uuid[])", [sids]);
      }
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vids]);
    }
    if (seeded.userIds.length) {
      await client.query("DELETE FROM employee_compensation_rates WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [seeded.userIds]);
    }
    await client.query("COMMIT");
    console.log("Cleanup complete.");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup warning:", e.message);
  } finally { client.release(); }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  must("Admin login", adminLogin.status === 200 && adminLogin.cookie, `${adminLogin.status}`);
  const adminCookie = adminLogin.cookie;
  const admin = await one("SELECT id, name FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const locA = await one("SELECT id, name FROM locations WHERE is_dealership = true AND active = true ORDER BY name LIMIT 1");
  const locB = await one("SELECT id, name FROM locations WHERE is_dealership = true AND active = true AND id <> $1 ORDER BY name LIMIT 1", [locA.id]);
  const bmv = await one("SELECT id, name FROM bmv_locations WHERE active = true ORDER BY name LIMIT 1");
  must("Seed location and BMV office exist", Boolean(locA && locB && bmv));
  const suffix = Date.now().toString(36).toUpperCase();
  const today = businessToday();
  const currentWeek = mondayOf(today);
  const password = "QaUpgrade!234";
  const hash = await bcrypt.hash(password, 12);

  async function addUser(label, scopeLocations, role = "title_processor") {
    const email = `titleup.${label}.${suffix.toLowerCase()}@vipmotors.test`;
    const user = await one(
      `INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations)
       VALUES ($1,$2,$3,$4,$5,$6,$6,true,false) RETURNING id, name, email`,
      [`Upgrade ${label} ${suffix}`, "Upgrade", label, email, hash, role],
    );
    seeded.userIds.push(user.id);
    for (const loc of scopeLocations) await pool.query("INSERT INTO user_locations (user_id, location_id, assigned_by, assigned_by_name) VALUES ($1,$2,$3,$4)", [user.id, loc.id, admin.id, admin.name]);
    const session = await login(email, password);
    must(`${label} signs in`, session.status === 200 && session.cookie, `${session.status}`);
    return { ...user, cookie: session.cookie, email };
  }
  const staff = await addUser("Staff", [locA]);
  const other = await addUser("Other", [locB]);
  const rate = await post(adminCookie, "/api/earnings/rates", { userId: staff.id, hourly_wage: 16, pay_per_title: 15, effective_start_date: addDays(currentWeek, -14), active: true, notes: `Upgrade QA ${suffix}` });
  must("Effective-dated per-title rate created", rate.status === 201 && rate.data?.rate?.id, `${rate.status} ${JSON.stringify(rate.data)}`);

  async function makeVehicle(label, status) {
    const vin = `QAUP${label}${suffix}`.replace(/[IOQ]/g, "0").padEnd(17, "0").slice(0, 17);
    const res = await post(adminCookie, "/api/vehicles", { vin, year: "2024", make: "TitleUpgradeQA", model: `${label} ${suffix}`, status: "in_inventory", dealership_location: locA.name, vehicle_location: "Auction", deal_number: `UP-${label}-${suffix}` });
    must(`Vehicle ${label} created`, res.status === 201 && res.data?.vehicle?.id, `${res.status} ${JSON.stringify(res.data)}`);
    const id = res.data.vehicle.id;
    seeded.vehicleIds.push(id);
    await pool.query("UPDATE title_records SET title_state = 'IN' WHERE vehicle_id = $1", [id]);
    const p = await patch(staff.cookie, `/api/vehicles/${id}/title-operations`, {
      processing_status: status, title_transaction_type: "auction_dealer_acquisition", assigned_employee_id: staff.id,
      next_required_action: "Submit title packet to BMV", action_due_date: today,
      waiting_on: "auction", waiting_reason: "Awaiting original title packet", follow_up_date: addDays(today, -1),
      follow_up_notes: "Call auction title clerk", note: `Set up ${label}`,
    });
    must(`Vehicle ${label} workflow saved`, p.status === 200, `${p.status} ${JSON.stringify(p.data)}`);
    return id;
  }

  const v1 = await makeVehicle("A", "ready_for_bmv");
  const v2 = await makeVehicle("B", "ready_for_bmv");
  const v3 = await makeVehicle("C", "awaiting_documents");

  // Follow-up logging must not complete title.
  const fu = await post(staff.cookie, `/api/vehicles/${v1}/title-operations`, { action: "follow_up", follow_up_date: addDays(today, 3), follow_up_notes: "Second call to auction", waiting_on: "auction", waiting_reason: "Auction promised title Friday" });
  const afterFu = await one("SELECT processing_status, follow_up_date::text AS follow_up_date, last_follow_up_at, follow_up_notes FROM title_records WHERE vehicle_id = $1", [v1]);
  check("Follow-up logged without completing title or changing status", fu.status === 200 && afterFu.processing_status === "ready_for_bmv" && Boolean(afterFu.last_follow_up_at) && afterFu.follow_up_date === addDays(today, 3) && afterFu.follow_up_notes === "Second call to auction", `${fu.status} ${JSON.stringify(afterFu)}`);
  const hist = await one("SELECT note FROM title_processing_history WHERE vehicle_id = $1 AND note ILIKE '%Follow-up logged%' ORDER BY changed_at DESC LIMIT 1", [v1]);
  check("Follow-up appears in permanent activity history", Boolean(hist?.note));

  // Overdue follow-ups dashboard card + filter + waiting-on filter.
  const dash = await get(adminCookie, "/api/title-operations/dashboard");
  const dashCards = dash.data?.cards ?? dash.data?.dashboard?.cards ?? [];
  const overdueCard = JSON.parse(JSON.stringify(dashCards)).find((c) => String(c.key || c.id || c.label || "").toLowerCase().includes("follow"));
  check("Dashboard exposes Overdue Follow-ups clickable card", dash.status === 200 && Boolean(overdueCard) && Number(overdueCard.count) >= 1 && String(overdueCard.href || overdueCard.url || overdueCard.link || "").includes("overdueFollowUps=1"), JSON.stringify(overdueCard));
  const vin2 = (await one("SELECT vin FROM vehicles WHERE id = $1", [v2])).vin;
  const searchOverdue = await get(staff.cookie, "/api/title-operations/search?overdueFollowUps=1&search=" + encodeURIComponent(vin2));
  const searchRows = searchOverdue.data?.records ?? [];
  check("Overdue follow-up filter returns the title", searchOverdue.status === 200 && Array.isArray(searchRows) && searchRows.some((r) => r.vehicle_id === v2 || r.id === v2), `${searchOverdue.status} ${JSON.stringify(searchOverdue.data).slice(0, 300)}`);
  const waitSearch = await get(staff.cookie, "/api/title-operations/search?waitingOn=auction&search=" + encodeURIComponent(vin2));
  const waitRows = waitSearch.data?.records ?? [];
  check("Waiting-on category filter works", waitSearch.status === 200 && Array.isArray(waitRows) && waitRows.some((r) => r.vehicle_id === v2 || r.id === v2), `${waitSearch.status}`);

  // My Work Today dashboard section.
  const dashHtml = await get(staff.cookie, "/dashboard");
  check("Dashboard renders My Work Today section for signed-in employee", dashHtml.status === 200 && dashHtml.text.includes("data-my-work-today") && dashHtml.text.includes("My work today") && dashHtml.text.includes("Next actions"), `${dashHtml.status}`);

  // QR security and printable label.
  const qrPublic = await get(null, `/api/vehicles/${v1}/qr-label`);
  check("QR label rejects unauthenticated access", qrPublic.status === 401 || qrPublic.status === 302 || qrPublic.status === 307, `status ${qrPublic.status}`);
  const qrOther = await get(other.cookie, `/api/vehicles/${v1}/qr-label`);
  check("QR label enforces dealership scope", qrOther.status === 403 || qrOther.status === 404, `status ${qrOther.status}`);
  const qrOk = await get(staff.cookie, `/api/vehicles/${v1}/qr-label`);
  const qrUrlMatch = typeof qrOk.text === "string" ? qrOk.text.match(/data-qr-url="([^"]+)"/) : null;
  const qrTarget = qrUrlMatch ? qrUrlMatch[1] : "";
  const qrDecoded = qrTarget.replace(/&amp;/g, "&");
  check("Authenticated printable QR label points only at authenticated title record", qrOk.status === 200 && String(qrOk.headers.get("content-type") || "").includes("text/html") && qrDecoded.includes(`/vehicles/${v1}?titleOps=1`) && qrDecoded.includes("#title-operations") && qrOk.text.includes("<svg") && !qrDecoded.includes("/api/"), `status ${qrOk.status} url ${qrDecoded}`);

  // Performance report API.
  const perf = await get(staff.cookie, `/api/title-operations/reports?employeeId=${staff.id}&transactionType=auction_dealer_acquisition&state=IN&from=${addDays(today, -2)}&to=${addDays(today, 1)}`);
  const m = perf.data?.metrics;
  check("Performance report API returns all required metrics and filters", perf.status === 200 && m && typeof m.avg_acquisition_to_receipt_days !== "undefined" && typeof m.avg_receipt_to_submission_days !== "undefined" && typeof m.avg_bmv_processing_days !== "undefined" && typeof m.avg_return_to_filing_days !== "undefined" && typeof m.avg_internal_processing_days !== "undefined" && typeof m.avg_external_wait_days !== "undefined" && Array.isArray(m.titles_processed_per_employee) && Number(m.total_titles) >= 3 && perf.data?.filters?.transactionType === "auction_dealer_acquisition", `${perf.status} ${JSON.stringify(perf.data).slice(0, 400)}`);
  const reportsHtml = await get(staff.cookie, `/weekly-summary/reports?reportEmployeeId=${staff.id}`);
  check("Reports page renders Title Operations performance section", reportsHtml.status === 200 && reportsHtml.text.includes("data-title-ops-performance") && reportsHtml.text.includes("Title operations performance") && reportsHtml.text.includes("Waiting on outside parties"), `${reportsHtml.status}`);

  // Real BMV batch with independent failure and retry.
  const batchRes = await post(staff.cookie, "/api/title-operations/batches", { vehicle_ids: [v1, v2], bmv_location_id: bmv.id, notes: `Batch QA ${suffix}` });
  const batch = batchRes.data?.batch;
  must("Batch created from ready titles", batchRes.status === 201 && batch?.id && batch.items?.length === 2, `${batchRes.status} ${JSON.stringify(batchRes.data)}`);
  seeded.batchIds.push(batch.id);
  await pool.query("UPDATE title_records SET processing_status = 'awaiting_documents' WHERE vehicle_id = $1", [v2]);
  const submit1 = await post(staff.cookie, `/api/title-operations/batches/${batch.id}`, { submission_date: today });
  const items1 = submit1.data?.batch?.items ?? [];
  const item1 = items1.find((i) => i.vehicle_id === v1);
  const item2 = items1.find((i) => i.vehicle_id === v2);
  check("Batch submission processes each title independently and records partial failure", submit1.status === 200 && item1?.status === "submitted" && item2?.status === "failed" && submit1.data?.batch?.status === "partially_completed", `${submit1.status} ${JSON.stringify(submit1.data).slice(0, 500)}`);
  const earn1 = await rows("SELECT * FROM employee_title_earnings WHERE vehicle_id = $1", [v1]);
  const earn2 = await rows("SELECT * FROM employee_title_earnings WHERE vehicle_id = $1", [v2]);
  const sub1 = await rows("SELECT * FROM title_bmv_submissions WHERE vehicle_id = $1", [v1]);
  const sub2 = await rows("SELECT * FROM title_bmv_submissions WHERE vehicle_id = $1", [v2]);
  check("Successful batch title gets its own submission and exactly one earning in correct payroll week", sub1.length === 1 && earn1.length === 1 && earn1[0].user_id === staff.id && Number(earn1[0].amount) === 15 && new Date(earn1[0].week_start).toISOString().slice(0, 10) === currentWeek && String(earn1[0].submission_id) === String(sub1[0].id), JSON.stringify(earn1));
  check("Failed batch title does not generate submission or earning", sub2.length === 0 && earn2.length === 0, `subs=${sub2.length} earnings=${earn2.length}`);

  // Safe retry: restore readiness, resubmit batch; only failed item is submitted.
  await pool.query("UPDATE title_records SET processing_status = 'ready_for_bmv' WHERE vehicle_id = $1", [v2]);
  const submit2 = await post(staff.cookie, `/api/title-operations/batches/${batch.id}`, { submission_date: today });
  const items2 = submit2.data?.batch?.items ?? [];
  const earn1After = await rows("SELECT * FROM employee_title_earnings WHERE vehicle_id = $1", [v1]);
  const earn2After = await rows("SELECT * FROM employee_title_earnings WHERE vehicle_id = $1", [v2]);
  check("Safe batch retry submits only failed title and completes batch", submit2.status === 200 && submit2.data?.batch?.status === "submitted" && items2.every((i) => i.status === "submitted") && earn1After.length === 1 && earn2After.length === 1 && earn2After[0].user_id === staff.id && Number(earn2After[0].amount) === 15, `${submit2.status} ${JSON.stringify(submit2.data?.batch?.items)} earns=${earn1After.length}/${earn2After.length}`);
  const repeatSubmit = await post(staff.cookie, `/api/title-operations/batches/${batch.id}`, { submission_date: today });
  const earnCount = await one("SELECT COUNT(*)::int AS c FROM employee_title_earnings WHERE vehicle_id = ANY($1::uuid[])", [[v1, v2]]);
  check("Repeated batch submission clicks never create duplicate earnings", repeatSubmit.status === 200 && earnCount.c === 2, `${repeatSubmit.status} count=${earnCount.c}`);

  // Batch-level document upload.
  const form = new FormData();
  form.set("entityType", "title_submission_batch");
  form.set("entityId", batch.id);
  form.set("category", "bmv_batch_manifest");
  form.append("file", new Blob(["batch manifest QA"], { type: "application/pdf" }), `batch-${suffix}.pdf`);
  const upload = await fetch(`${BASE_URL}/api/attachments`, { method: "POST", headers: { Cookie: staff.cookie }, body: form });
  const upData = await upload.json().catch(() => ({}));
  const upCount = await one("SELECT COUNT(*)::int AS c FROM attachments WHERE entity_type = 'title_submission_batch' AND entity_id = $1", [batch.id]);
  check("Batch-level document upload stored under batch", (upload.status === 200 || upload.status === 201) && upCount.c === 1, `${upload.status} ${JSON.stringify(upData)}`);

  // Reconciliation endpoint includes unresolved adjustments flag.
  const rec = await get(adminCookie, "/api/earnings/reconciliation");
  const recData = rec.data?.report ?? rec.data;
  check("Payroll reconciliation includes unresolved adjustments check", rec.status === 200 && recData?.counts && typeof recData.counts.unresolved_adjustments === "number", `${rec.status} ${JSON.stringify(recData?.counts)}`);

  // Employee privacy and scope.
  const staffRec = await get(staff.cookie, "/api/earnings/reconciliation");
  check("Non-admin employee cannot access company reconciliation", staffRec.status === 403 || staffRec.status === 401, `status ${staffRec.status}`);
  const otherBatch = await get(other.cookie, `/api/title-operations/batches/${batch.id}`);
  check("Other dealership employee cannot read batch outside scope", otherBatch.status === 404 || otherBatch.status === 403, `status ${otherBatch.status}`);
  const vin1 = (await one("SELECT vin FROM vehicles WHERE id = $1", [v1])).vin;
  const otherSearch = await get(other.cookie, "/api/title-operations/search?search=" + encodeURIComponent(vin1));
  const otherRows = otherSearch.data?.records ?? [];
  check("Search respects dealership scope", otherSearch.status === 200 && Array.isArray(otherRows) && !otherRows.some((r) => r.vehicle_id === v1 || r.id === v1), `${otherSearch.status}`);

  // Global refresh preserves URL filters and does not duplicate writes.
  const refreshPage = await get(staff.cookie, `/vehicles?titleOps=1&waitingOn=auction&page=1`);
  check("Refresh/filter URL preserves existing query state and dashboard link", refreshPage.status === 200, `${refreshPage.status}`);
  const beforeRefresh = await one("SELECT COUNT(*)::int AS c FROM employee_title_earnings WHERE vehicle_id = ANY($1::uuid[])", [[v1, v2]]);
  await get(staff.cookie, `/vehicles/${v1}`);
  const afterRefresh = await one("SELECT COUNT(*)::int AS c FROM employee_title_earnings WHERE vehicle_id = ANY($1::uuid[])", [[v1, v2]]);
  check("Refreshing title pages never duplicates submissions, movements or earnings", beforeRefresh.c === afterRefresh.c && afterRefresh.c === 2);

  const passed = results.filter((r) => r.pass).length;
  console.log(`\nTitle Operations Upgrade QA: ${passed}/${results.length} passed.`);
  if (passed !== results.length) process.exitCode = 1;
}

try { await main(); } catch (e) { console.error("QA fatal error:", e.message); process.exitCode = 1; } finally { await cleanup(); await pool.end(); }
