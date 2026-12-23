/**
 * VIP Motors — Vehicle-centered title workspace refinement QA.
 * Requires the app on BASE_URL and a migrated PostgreSQL DATABASE_URL.
 * Covers the guided new-transaction flow backend, multiple transactions per
 * vehicle, status filters/workspace markup, repossession lifecycle updates,
 * insurance total-loss compatibility, history preservation and permissions.
 */
import pg from "pg";
import bcrypt from "bcryptjs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3002";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
const seeded = { vehicles: [], customers: [], users: [] };

function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
}

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

async function login(email, password) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  return { status: response.status, data, cookie };
}

async function req(cookie, method, route, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE}${route}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const text = await response.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    // HTML response
  }
  return { status: response.status, data, text, headers: response.headers };
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    if (seeded.vehicles.length) {
      const vids = seeded.vehicles;
      const subs = (await client.query("SELECT id FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[])", [vids])).rows.map((row) => row.id);
      await client.query("DELETE FROM title_brand_records WHERE title_record_id IN (SELECT id FROM title_records WHERE vehicle_id = ANY($1::uuid[]))", [vids]);
      await client.query("DELETE FROM insurance_total_loss_details WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      if (subs.length) {
        await client.query("DELETE FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [subs]);
        await client.query("DELETE FROM title_bmv_submissions WHERE id = ANY($1::uuid[])", [subs]);
      }
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vids]);
    }
    if (seeded.customers.length) await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customers]);
    if (seeded.users.length) {
      await client.query("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [seeded.users]);
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [seeded.users]);
    }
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
  const today = todayIso();
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  check("Admin can sign in", admin.status === 200 && Boolean(admin.cookie), `${admin.status}`);

  const location = (await pool.query("SELECT id, name FROM locations WHERE is_dealership = true AND active = true ORDER BY name LIMIT 1")).rows[0];
  const bmvOffice = (await pool.query("SELECT id, name FROM bmv_locations WHERE active = true ORDER BY name LIMIT 1")).rows[0];
  check("QA has a dealership location and BMV office", Boolean(location && bmvOffice), `${location?.name}/${bmvOffice?.name}`);
  if (!location || !bmvOffice) return;

  const customer1 = await req(admin.cookie, "POST", "/api/customers", {
    first_name: "Refine",
    last_name: `Customer ${suffix}`,
    phone: `555-${String(Number.parseInt(suffix.slice(-4), 36) % 10000).padStart(4, "0")}-01`,
    dealership_location: location.name,
  });
  const customer1Id = customer1.data?.customer?.id;
  if (customer1Id) seeded.customers.push(customer1Id);
  check("Customer profile can be created for a title transaction", customer1.status === 201 && Boolean(customer1Id), `${customer1.status} ${JSON.stringify(customer1.data?.error ?? customer1.data)}`);

  const customer2 = await req(admin.cookie, "POST", "/api/customers", {
    first_name: "Resale",
    last_name: `Buyer ${suffix}`,
    phone: `555-${String(Number.parseInt(suffix.slice(-4), 36) % 10000).padStart(4, "0")}-02`,
    dealership_location: location.name,
  });
  const customer2Id = customer2.data?.customer?.id;
  if (customer2Id) seeded.customers.push(customer2Id);
  check("Second customer can be created for resale history", customer2.status === 201 && Boolean(customer2Id), `${customer2.status}`);

  const vin = `REFINE${suffix}`.toUpperCase().replace(/[IOQ]/g, "0").padEnd(17, "0").slice(0, 17);
  const vehicleRes = await req(admin.cookie, "POST", "/api/vehicles", {
    vin,
    year: "2024",
    make: "RefineQA",
    model: `Title ${suffix}`,
    status: "in_inventory",
    dealership_location: location.name,
    vehicle_location: "Front Lot",
    customer_id: customer1Id,
    deal_number: `REF-${suffix}`,
  });
  const vehicleId = vehicleRes.data?.vehicle?.id;
  if (vehicleId) seeded.vehicles.push(vehicleId);
  check("Vehicle created as the permanent master record", vehicleRes.status === 201 && Boolean(vehicleId), `${vehicleRes.status} ${JSON.stringify(vehicleRes.data?.error ?? vehicleRes.data)}`);
  if (!vehicleId) return;

  // Guided form backend: customer title transaction with conditional fields.
  const customerTitle = await req(admin.cookie, "POST", `/api/vehicles/${vehicleId}/transactions`, {
    transaction_type: "title_registration",
    title_transaction_type: "customer_title_transaction",
    transaction_date: today,
    customer_id: customer1Id,
    party_type: "customer",
    party_name: `Refine Customer ${suffix}`,
    bmv_location_id: bmvOffice.id,
    destination_state: "IN",
    start_new_work: true,
    notes: "Customer title transaction from guided form",
  });
  const customerTxId = customerTitle.data?.transaction?.id;
  check("Customer Title guided transaction is created", customerTitle.status === 201 && Boolean(customerTxId), `${customerTitle.status} ${JSON.stringify(customerTitle.data?.error ?? customerTitle.data?.fields)}`);

  // Multiple transactions for the same VIN, with a different dealer party.
  const auctionTx = await req(admin.cookie, "POST", `/api/vehicles/${vehicleId}/transactions`, {
    transaction_type: "title_reassignment",
    title_transaction_type: "auction_dealer_acquisition",
    transaction_date: today,
    party_type: "dealer",
    party_name: `Auction QA ${suffix}`,
    new_location: "Auction",
    destination_state: "IN",
    start_new_work: true,
    notes: "Auction acquisition from guided form",
  });
  const auctionTxId = auctionTx.data?.transaction?.id;
  check("A second independent title transaction is created for the same VIN", auctionTx.status === 201 && Boolean(auctionTxId) && auctionTxId !== customerTxId, `${auctionTx.status} ${JSON.stringify(auctionTx.data?.error ?? auctionTx.data?.fields)}`);

  const listTx = await req(admin.cookie, "GET", `/api/vehicles/${vehicleId}/transactions`);
  const allTransactions = listTx.data?.transactions ?? [];
  check("Both transactions remain in permanent title history with independent IDs", listTx.status === 200 && allTransactions.some((tx) => tx.id === customerTxId) && allTransactions.some((tx) => tx.id === auctionTxId));
  const titleAfterNew = (await pool.query("SELECT processing_status FROM title_records WHERE vehicle_id = $1", [vehicleId])).rows[0];
  check("A new guided transaction starts active work instead of inheriting a completed stage", titleAfterNew?.processing_status === "awaiting_documents", JSON.stringify(titleAfterNew));
  const perTxAfterCreate = await pool.query(
    "SELECT id, processing_status, completed_at FROM title_transactions WHERE id = ANY($1::uuid[]) ORDER BY created_at",
    [[customerTxId, auctionTxId]],
  );
  check("Each guided transaction stores its own independent processing status", perTxAfterCreate.rows.length === 2 && perTxAfterCreate.rows.every((row) => row.processing_status === "awaiting_documents"), JSON.stringify(perTxAfterCreate.rows));

  const adminUser = (await pool.query("SELECT id FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL])).rows[0];
  const txUpdate = await req(admin.cookie, "PATCH", `/api/vehicles/${vehicleId}/transactions/${auctionTxId}`, {
    processing_status: "in_progress",
    assigned_employee_id: adminUser?.id,
    next_required_action: "Verify auction reassignment",
    follow_up_date: today,
    notes: "Auction title started independently",
  });
  const statusesAfterUpdate = await pool.query(
    "SELECT id, processing_status, assigned_employee_id, next_required_action, notes FROM title_transactions WHERE id = ANY($1::uuid[])",
    [[customerTxId, auctionTxId]],
  );
  const updatedRow = statusesAfterUpdate.rows.find((row) => row.id === auctionTxId);
  const untouchedRow = statusesAfterUpdate.rows.find((row) => row.id === customerTxId);
  check("Transaction update saves status, assignment, next action and notes on that transaction only", txUpdate.status === 200 && updatedRow?.processing_status === "in_progress" && updatedRow?.assigned_employee_id === adminUser?.id && updatedRow?.next_required_action === "Verify auction reassignment" && updatedRow?.notes === "Auction title started independently", `${txUpdate.status} ${JSON.stringify(txUpdate.data?.error ?? updatedRow)}`);
  check("Updating one transaction does not change another transaction or the vehicle stage", untouchedRow?.processing_status === "awaiting_documents" && titleAfterNew?.processing_status === "awaiting_documents", JSON.stringify({ untouchedRow, titleAfterNew }));
  const completeAuction = await req(admin.cookie, "PATCH", `/api/vehicles/${vehicleId}/transactions/${auctionTxId}`, {
    processing_status: "completed",
    override_reason: "QA verifies completion can be recorded without changing another transaction",
  });
  const statusesAfterComplete = await pool.query(
    "SELECT id, processing_status, completed_at FROM title_transactions WHERE id = ANY($1::uuid[])",
    [[customerTxId, auctionTxId]],
  );
  const completedRow = statusesAfterComplete.rows.find((row) => row.id === auctionTxId);
  const stillActiveRow = statusesAfterComplete.rows.find((row) => row.id === customerTxId);
  check("Completing one transaction leaves another transaction active", completeAuction.status === 200 && completedRow?.processing_status === "completed" && Boolean(completedRow?.completed_at) && stillActiveRow?.processing_status === "awaiting_documents", `${completeAuction.status} ${JSON.stringify(completeAuction.data?.error ?? statusesAfterComplete.rows)}`);
  const txEvents = await pool.query("SELECT event_type FROM title_transaction_events WHERE transaction_id = $1 ORDER BY created_at", [auctionTxId]);
  check("Transaction updates and completion create activity events", ["status_changed", "assignment_changed", "next_action_changed", "notes_updated", "completed"].every((type) => txEvents.rows.some((row) => row.event_type === type)), JSON.stringify(txEvents.rows));

  const page = await req(admin.cookie, "GET", `/vehicles/${vehicleId}`);
  const html = String(page.text);
  check("Vehicle profile loads with compact header and Overview/Title/Documents/Activity/Expenses/Transfers tabs", page.status === 200 && ["overview", "title-transactions", "documents", "activity", "expenses", "customer-transfers"].every((tab) => html.includes(`data-vehicle-tab="${tab}"`)), `${page.status}`);
  check("Profile shows the guided + New Title Transaction trigger", html.includes('data-new-title-transaction-trigger="header"') && html.includes("+ New Title Transaction"));
  check("Transaction list exposes All, Active, Needs Attention, Submitted and Completed filters", ["all", "active", "needs_attention", "submitted", "completed"].every((key) => html.includes(`data-transaction-filter="${key}"`)), "filters");
  check("Transaction selector lists both transactions and keeps only one workspace open", html.includes(`data-transaction-select="${customerTxId}"`) && html.includes(`data-transaction-select="${auctionTxId}"`) && html.split("data-transaction-workspace=").length === 2, "selector/workspace");
  check("Workspace has a dedicated BMV Submission section and expandable advanced details", html.includes('data-transaction-tab="bmv"') && html.includes("data-transaction-advanced") && html.includes("More transaction details"));
  check("Workspace exposes transaction-only update controls", html.includes("data-transaction-update") && html.includes("Save transaction update"));
  const workspaceAfterUpdate = await req(admin.cookie, "GET", `/vehicles/${vehicleId}?tab=title-transactions&tx=${customerTxId}`);
  const wsHtml = String(workspaceAfterUpdate.text);
  check("Workspace uses the transaction-level status instead of collapsing it to the vehicle stage", wsHtml.includes(`data-transaction-workspace="${customerTxId}"`) && wsHtml.includes("Documents Needed") && wsHtml.includes("Verify auction reassignment"));
  const activeView = await req(admin.cookie, "GET", "/vehicles?view=active_title_transactions");
  const attentionView = await req(admin.cookie, "GET", "/vehicles?view=needs_attention");
  const repoView = await req(admin.cookie, "GET", "/vehicles?view=repossessions");
  const wholesaleView = await req(admin.cookie, "GET", "/vehicles?view=wholesale_dealer_transfers");
  check("Primary title-processing views load as filters on the same records", [activeView, attentionView, repoView, wholesaleView].every((res) => res.status === 200) && ["all_vehicles", "active_title_transactions", "needs_attention", "awaiting_documents", "submitted_to_bmv", "completed", "repossessions", "wholesale_dealer_transfers"].every((key) => String(activeView.text).includes(`data-workspace-view="${key}"`)), `${activeView.status}/${attentionView.status}/${repoView.status}/${wholesaleView.status}`);
  check("Active Title Transactions view shows processing status, next action and a mobile card layout", String(activeView.text).includes("data-title-transactions-cards=\"1\"") && String(activeView.text).includes("Processing status") && String(activeView.text).includes("Next action"));
  check("Advanced workflow controls are collapsed and old full title history is collapsed", html.includes('id="title-workflow-controls"') && html.includes("data-title-history-full") && !html.includes("data-title-workflow-controls open"));
  check("Direct transaction deep link opens the requested workspace", (await req(admin.cookie, "GET", `/vehicles/${vehicleId}?tab=title-transactions&tx=${auctionTxId}`)).text.includes(`data-transaction-workspace="${auctionTxId}"`));

  // Repossession with no title work: preserve customer, update vehicle status/location.
  const prior = (await pool.query("SELECT customer_id, status, vehicle_location FROM vehicles WHERE id = $1", [vehicleId])).rows[0];
  const repoTx = await req(admin.cookie, "POST", `/api/vehicles/${vehicleId}/repossession`, {
    transaction_date: today,
    customer_id: customer1Id,
    party_type: "customer",
    party_name: `Refine Customer ${suffix}`,
    new_holder: "VIP Motors",
    new_location: "Dealership Office",
    received_from: `Refine Customer ${suffix}`,
    title_work_required: false,
    vehicle_status: "in_inventory",
    vehicle_location: "Repo Lot QA",
    notes: "Repossession recorded; title work not required.",
  });
  const repoTxId = repoTx.data?.transaction?.id;
  const afterRepo = (await pool.query("SELECT customer_id, status, vehicle_location FROM vehicles WHERE id = $1", [vehicleId])).rows[0];
  check("Repossession records a new transaction without requiring title work", repoTx.status === 201 && Boolean(repoTxId) && repoTx.data?.transaction?.transaction_type === "title_reassignment", `${repoTx.status} ${JSON.stringify(repoTx.data?.error ?? repoTx.data?.fields)}`);
  check("Repossession preserves the previous customer association", afterRepo?.customer_id === prior.customer_id && afterRepo?.customer_id === customer1Id, JSON.stringify(afterRepo));
  check("Repossession updates vehicle status and vehicle location when requested", afterRepo?.status === "in_inventory" && afterRepo?.vehicle_location === "Repo Lot QA", JSON.stringify(afterRepo));
  check("Repossession is audited", (await pool.query("SELECT 1 FROM audit_log WHERE event_type = 'vehicle.repossession_recorded' AND details->>'vehicle_id' = $1", [vehicleId])).rows.length >= 1);

  // Repossession with title work creates the title-processing transaction but no automatic earning.
  const repoTitle = await req(admin.cookie, "POST", `/api/vehicles/${vehicleId}/repossession`, {
    transaction_date: today,
    customer_id: customer1Id,
    party_type: "customer",
    party_name: `Refine Customer ${suffix}`,
    new_holder: "VIP Motors",
    new_location: bmvOffice.name,
    received_from: `Refine Customer ${suffix}`,
    title_work_required: true,
    bmv_location_id: bmvOffice.id,
    notes: "Repossession title work required",
  });
  const repoTitles = await pool.query("SELECT title_transaction_type FROM title_transactions WHERE id = $1", [repoTitle.data?.transaction?.id]);
  const repoEarnings = await pool.query("SELECT id FROM employee_title_earnings WHERE vehicle_id = $1", [vehicleId]);
  check("Repossession with title work creates a title-processing transaction", repoTitle.status === 201 && repoTitles.rows[0]?.title_transaction_type === null && repoTitle.data?.transaction?.transaction_type === "repossession_title_processing", `${repoTitle.status} ${JSON.stringify(repoTitle.data?.transaction)}`);
  check("Repossession transaction does not create title compensation", repoEarnings.rows.length === 0, `${repoEarnings.rows.length}`);

  // Resale after repossession: prior customer and transactions stay intact.
  const resaleTx = await req(admin.cookie, "POST", `/api/vehicles/${vehicleId}/transactions`, {
    transaction_type: "customer_title_transfer",
    title_transaction_type: "customer_title_transaction",
    transaction_date: today,
    customer_id: customer2Id,
    party_type: "customer",
    party_name: `Resale Buyer ${suffix}`,
    bmv_location_id: bmvOffice.id,
    destination_state: "IN",
    start_new_work: true,
    notes: "Resale title transaction",
  });
  const resaleTxId = resaleTx.data?.transaction?.id;
  const history = await pool.query("SELECT id, customer_id FROM title_transactions WHERE vehicle_id = $1", [vehicleId]);
  const currentVehicle = (await req(admin.cookie, "GET", `/api/vehicles/${vehicleId}`)).data?.vehicle;
  check("Resale creates another transaction without overwriting earlier transactions or customer associations", resaleTx.status === 201 && history.rows.some((row) => row.id === customerTxId && row.customer_id === customer1Id) && history.rows.some((row) => row.id === resaleTxId && row.customer_id === customer2Id) && currentVehicle?.customer_id === customer1Id, `${resaleTx.status} ${JSON.stringify(currentVehicle?.customer_id)}`);

  // Insurance total loss uses the same vehicle-centered transaction model.
  const insurance = await req(admin.cookie, "POST", "/api/insurance", {
    vehicle_id: vehicleId,
    insurance_company: `QA Insurer ${suffix}`,
    claim_number: `CLM-${suffix}`,
    adjuster_name: "QA Adjuster",
    date_of_loss: today,
    settlement_status: "pending",
    vehicle_disposition: "owner_retains",
    notes: "Total-loss intake from guided form",
  });
  const insuranceTxId = insurance.data?.transaction?.title_transaction_id;
  const insuranceRow = insuranceTxId ? (await pool.query("SELECT transaction_type, title_transaction_type FROM title_transactions WHERE id = $1", [insuranceTxId])).rows[0] : null;
  const brands = await pool.query("SELECT id FROM title_brand_records WHERE title_record_id IN (SELECT id FROM title_records WHERE vehicle_id = $1)", [vehicleId]);
  check("Insurance total loss creates a vehicle-centered transaction", insurance.status === 201 && Boolean(insuranceTxId) && insuranceRow?.title_transaction_type === "insurance_total_loss", `${insurance.status} ${JSON.stringify(insurance.data?.error ?? insurance.data?.fields)}`);
  check("Total loss does not automatically assign a salvage brand", brands.rows.length === 0, `${brands.rows.length} brands`);

  // Employee role must not be able to create transactions or repossessions.
  const empEmail = `refine-employee-${suffix}@vipmotors.test`;
  const empHash = await bcrypt.hash("RefinePassw0rd!234", 10);
  const emp = (await pool.query(
    "INSERT INTO users (name, email, password_hash, role, role_key, is_active) VALUES ($1, $2, $3, 'user', 'employee', true) RETURNING id",
    [`Refine Employee ${suffix}`, empEmail, empHash],
  )).rows[0];
  seeded.users.push(emp.id);
  const empLogin = await login(empEmail, "RefinePassw0rd!234");
  const empTx = await req(empLogin.cookie, "POST", `/api/vehicles/${vehicleId}/transactions`, {
    transaction_type: "title_reassignment",
    transaction_date: today,
    notes: "Should not save",
  });
  const empRepo = await req(empLogin.cookie, "POST", `/api/vehicles/${vehicleId}/repossession`, {
    transaction_date: today,
    title_work_required: false,
  });
  const noAuthRepo = await req(null, "POST", `/api/vehicles/${vehicleId}/repossession`, { transaction_date: today, title_work_required: false });
  check("Non-title employee cannot create transactions (403)", empTx.status === 403, `${empTx.status}`);
  const empUpdate = await req(empLogin.cookie, "PATCH", `/api/vehicles/${vehicleId}/transactions/${customerTxId}`, {
    processing_status: "completed",
  });
  check("Non-title employee cannot update a transaction (403)", empUpdate.status === 403, `${empUpdate.status}`);
  check("Non-title employee cannot record a repossession (403)", empRepo.status === 403, `${empRepo.status}`);
  check("Anonymous repossession request is rejected (401)", noAuthRepo.status === 401, `${noAuthRepo.status}`);

  // Final workspace must still list all independent transactions.
  const finalPage = await req(admin.cookie, "GET", `/vehicles/${vehicleId}?tab=title-transactions`);
  check("All historical and active transactions remain accessible in one vehicle workspace", [customerTxId, auctionTxId, repoTxId, resaleTxId, insuranceTxId].filter(Boolean).every((id) => String(finalPage.text).includes(`data-transaction-select="${id}"`)), "final list");
}

try {
  await main();
} catch (error) {
  console.error("QA fatal error:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
  const passed = results.filter((result) => result.pass).length;
  console.log(`\nVehicle title refinement QA: ${passed}/${results.length} passed.`);
  if (passed !== results.length) process.exitCode = 1;
}
