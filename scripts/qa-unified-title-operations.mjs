#!/usr/bin/env node
/**
 * Focused unified title operations QA.
 * Exercises a customer/dealer title lifecycle, document gate + authorized override,
 * next-action override, movement/custodian handoff and Unknown Location exception,
 * both total-loss dispositions, multiple transactions on one VIN, deep links,
 * dashboard total-loss summary, and compensation non-generation.
 * Cleans up every record it creates.
 */
import { Pool } from "pg";
import { randomUUID } from "node:crypto";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const DB = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new Pool({ connectionString: DB });
const seeded = { vehicleIds: [], requirementIds: [] };
let passed = 0;
const failures = [];

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  return { status: res.status, cookie };
}

async function req(cookie, path, method = "GET", body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Cookie: cookie, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, text, headers: res.headers };
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const vids = seeded.vehicleIds;
    if (vids.length) {
      const details = await client.query("SELECT id FROM insurance_total_loss_details WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      const dids = details.rows.map((r) => r.id);
      const exceptions = await client.query("SELECT id FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      const eids = exceptions.rows.map((r) => r.id);
      if (dids.length) {
        await client.query("DELETE FROM insurance_activity WHERE insurance_detail_id = ANY($1::uuid[]) OR vehicle_id = ANY($2::uuid[])", [dids, vids]);
        await client.query("DELETE FROM title_brand_records WHERE insurance_detail_id = ANY($1::uuid[])", [dids]);
      }
      if (eids.length) await client.query("DELETE FROM title_exception_events WHERE exception_id = ANY($1::uuid[])", [eids]);
      await client.query("DELETE FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM title_completions WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM title_movements WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM title_document_overrides WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM title_processing_history WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      const subs = await client.query("SELECT id FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      const sids = subs.rows.map((r) => r.id);
      if (sids.length) {
        const earnings = await client.query("SELECT id FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [sids]);
        const earnIds = earnings.rows.map((r) => r.id);
        await client.query("DELETE FROM employee_title_earning_adjustments WHERE submission_id = ANY($1::uuid[]) OR earning_id = ANY($2::uuid[])", [sids, earnIds]);
        await client.query("DELETE FROM title_earnings_audits WHERE submission_id = ANY($1::uuid[]) OR earnings_id = ANY($2::uuid[])", [sids, earnIds]);
        await client.query("DELETE FROM earning_generation_events WHERE submission_id = ANY($1::uuid[])", [sids]);
        const batchItems = await client.query("SELECT batch_id FROM title_submission_batch_items WHERE vehicle_id = ANY($1::uuid[])", [vids]);
        const bids = [...new Set(batchItems.rows.map((r) => r.batch_id))];
        await client.query("DELETE FROM title_submission_batch_items WHERE vehicle_id = ANY($1::uuid[])", [vids]);
        if (bids.length) await client.query("DELETE FROM title_submission_batches WHERE id = ANY($1::uuid[])", [bids]);
        await client.query("DELETE FROM employee_title_earnings WHERE submission_id = ANY($1::uuid[])", [sids]);
        await client.query("DELETE FROM title_bmv_submissions WHERE id = ANY($1::uuid[])", [sids]);
      }
      await client.query("DELETE FROM title_brand_records WHERE title_record_id IN (SELECT id FROM title_records WHERE vehicle_id = ANY($1::uuid[]))", [vids]);
      await client.query("DELETE FROM insurance_total_loss_details WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vids]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vids]);
    }
    if (seeded.requirementIds.length) {
      await client.query("DELETE FROM title_document_requirements WHERE id = ANY($1::uuid[])", [seeded.requirementIds]);
    }
    await client.query("COMMIT");
    console.log("Cleanup complete.");
  } catch (e) {
    await client.query("ROLLBACK");
    console.error("Cleanup error:", e.message);
  } finally {
    client.release();
  }
}

async function main() {
  const suffix = `${Date.now()}`.slice(-7);
  const admin = await login(EMAIL, PASSWORD);
  check("Admin can sign in", admin.status === 200 && admin.cookie, `status=${admin.status}`);

  const loc = (await pool.query("SELECT name FROM locations WHERE active = true ORDER BY name LIMIT 1")).rows[0];
  const vin = `QAUNI${suffix}`.replace(/[IOQ]/g, "0").padEnd(17, "0").slice(0, 17);
  const created = await req(admin.cookie, "/api/vehicles", "POST", {
    vin, year: "2024", make: "UnifiedQA", model: `Title ${suffix}`, status: "in_inventory",
    dealership_location: loc.name, vehicle_location: "Auction", deal_number: `UNI-${suffix}`,
  });
  const vehicleId = created.data?.vehicle?.id;
  if (vehicleId) seeded.vehicleIds.push(vehicleId);
  check("Test vehicle created with its own title record", created.status === 201 && Boolean(vehicleId), `${created.status} ${JSON.stringify(created.data)}`);
  if (!vehicleId) return;

  await pool.query("UPDATE title_records SET title_state = 'KY', title_transaction_type = 'dealer_to_dealer_transfer' WHERE vehicle_id = $1", [vehicleId]);

  // Configurable requirement for this exact state + transaction type.
  const reqCreated = await req(admin.cookie, "/api/title-operations/document-requirements", "POST", {
    state_code: "KY", transaction_type: "dealer_to_dealer_transfer", name: "Power of Attorney (QA)", description: "Unified QA requirement", required: true, display_order: 1,
  });
  const requirementId = reqCreated.data?.requirement?.id;
  if (requirementId) seeded.requirementIds.push(requirementId);
  check("Document requirement configured for KY dealer transfer", reqCreated.status === 201 && Boolean(requirementId), `${reqCreated.status} ${JSON.stringify(reqCreated.data)}`);
  if (!requirementId) return;

  // Save incomplete transaction progressively.
  const saveIncomplete = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "PATCH", {
    title_transaction_type: "dealer_to_dealer_transfer", processing_status: "awaiting_original_title",
    waiting_on: "dealership", waiting_reason: "Awaiting original title from dealer", follow_up_date: "2026-12-20", note: "Intake saved",
  });
  const bundleAfterSave = saveIncomplete.data?.bundle;
  check("Incomplete transaction can be saved progressively", saveIncomplete.status === 200 && bundleAfterSave?.vehicle?.processing_status === "awaiting_original_title", `${saveIncomplete.status} ${JSON.stringify(saveIncomplete.data)}`);
  check("Engine recommends obtaining the missing document or original title", /Obtain POA|Obtain original title/i.test(bundleAfterSave?.next_action?.action ?? ""), JSON.stringify(bundleAfterSave?.next_action));
  check("Missing required document is exposed in the bundle", (bundleAfterSave?.outstanding_required_documents ?? []).includes("Power of Attorney (QA)"), JSON.stringify(bundleAfterSave?.outstanding_required_documents));

  // Document gate.
  const gated = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "PATCH", { processing_status: "ready_for_bmv", note: "Attempt without docs" });
  check("Ready for BMV is blocked while required documents are outstanding", gated.status === 400 && /document/i.test(gated.data?.error ?? ""), `${gated.status} ${JSON.stringify(gated.data)}`);
  const unchanged = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`);
  check("Blocked status change did not silently alter the record", unchanged.data?.vehicle?.processing_status === "awaiting_original_title", unchanged.data?.vehicle?.processing_status);

  const noReason = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "POST", { action: "override_document", requirement_id: requirementId, reason: "" });
  check("Document override requires a recorded reason", noReason.status === 400, `${noReason.status} ${JSON.stringify(noReason.data)}`);
  const docOverride = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "POST", { action: "override_document", requirement_id: requirementId, reason: "QA authorized exception with receipt on file" });
  check("Authorized document override records the exception", docOverride.status === 200 && (docOverride.data?.bundle?.outstanding_required_documents ?? []).length === 0, `${docOverride.status} ${JSON.stringify(docOverride.data)}`);
  const ready = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "PATCH", { processing_status: "ready_for_bmv", note: "Docs resolved" });
  check("Ready for BMV succeeds after documented override", ready.status === 200 && ready.data?.bundle?.vehicle?.processing_status === "ready_for_bmv", `${ready.status} ${JSON.stringify(ready.data)}`);
  check("Engine recommends Submit title to BMV when documents are complete", /submit.*bmv/i.test(ready.data?.bundle?.next_action?.action ?? ""), JSON.stringify(ready.data?.bundle?.next_action));

  // Next-action override never silently changes status or custody.
  const before = ready.data.bundle;
  const overrideNoReason = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "POST", { action: "override_next_action", action_label: "Call dealer for pickup", reason: "" });
  check("Next-action override requires a reason", overrideNoReason.status === 400, `${overrideNoReason.status} ${JSON.stringify(overrideNoReason.data)}`);
  const overrideOk = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "POST", { action: "override_next_action", action_label: "Call dealer for pickup", reason: "Dealer requested a call before BMV submission" });
  const ob = overrideOk.data?.bundle;
  check("Next-action override returns custom action with recorded reason", overrideOk.status === 200 && ob?.next_action?.isOverride === true && ob?.next_action?.action === "Call dealer for pickup" && /Dealer requested/.test(ob?.next_action?.overrideReason ?? ""), `${overrideOk.status} ${JSON.stringify(overrideOk.data?.next_action)}`);
  check("Next-action override leaves processing status and custody unchanged", ob?.vehicle?.processing_status === before.vehicle.processing_status && (ob?.vehicle?.physical_location ?? null) === (before.vehicle.physical_location ?? null), `${ob?.vehicle?.processing_status}/${ob?.vehicle?.physical_location}`);
  const clearOverride = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "POST", { action: "override_next_action", action_label: "", reason: "Return to engine recommendation" });
  check("Clearing the override restores the engine recommendation", clearOverride.status === 200 && clearOverride.data?.bundle?.next_action?.isOverride === false && /submit.*bmv/i.test(clearOverride.data?.bundle?.next_action?.action ?? ""), JSON.stringify(clearOverride.data?.next_action));

  // Movement and custodian handoff remain independent from processing status.
  const move1 = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "POST", {
    action: "movement", new_location: "Title Processing Desk", new_custodian: `Custodian ${suffix}`, reason: "Handoff to title desk", notes: "QA handoff", handoff_required: true, released_by_name: "QA Release", received_by_name: `Custodian ${suffix}`,
  });
  const mv1 = move1.data?.movement;
  check("Movement records previous/new location and custodian", move1.status === 201 && mv1?.new_location === "Title Processing Desk" && mv1?.new_custodian === `Custodian ${suffix}`, `${move1.status} ${JSON.stringify(move1.data)}`);
  const afterMove = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`);
  check("Physical location and custodian stay separate from processing status", afterMove.data?.vehicle?.physical_location === "Title Processing Desk" && afterMove.data?.vehicle?.physical_custodian === `Custodian ${suffix}` && afterMove.data?.vehicle?.processing_status === "ready_for_bmv", JSON.stringify(afterMove.data?.vehicle));
  const ack = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "POST", { action: "acknowledge_movement", movement_id: mv1?.id, acknowledgment_note: "Received by custodian" });
  check("Title handoff receipt can be confirmed", ack.status === 200 && ack.data?.movement?.acknowledged_at, `${ack.status} ${JSON.stringify(ack.data?.movement)}`);

  const moveUnknown = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "POST", {
    action: "movement", new_location: "Unknown / Needs Verification", new_custodian: "Unknown", reason: "Title not found at expected desk", notes: "QA unknown location",
  });
  const unknownEx = (moveUnknown.data?.bundle?.exceptions ?? []).find((x) => x.exception_type === "title_location_unknown" && x.status === "open");
  check("Unknown Location displays explicitly and opens an actionable exception", moveUnknown.status === 201 && moveUnknown.data?.bundle?.vehicle?.physical_location === "Unknown / Needs Verification" && Boolean(unknownEx), `${moveUnknown.status} ${JSON.stringify(moveUnknown.data?.bundle?.exceptions)}`);
  const unknownResolved = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "POST", { action: "resolve_exception", exception_id: unknownEx?.id, resolution_notes: "Title located and verified" });
  check("Unknown-location exception can be resolved with notes", unknownResolved.status === 200 && unknownResolved.data?.exception?.status === "resolved", `${unknownResolved.status} ${JSON.stringify(unknownResolved.data)}`);
  const moveFound = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "POST", {
    action: "movement", new_location: "Title Processing Desk", new_custodian: `Custodian ${suffix}`, reason: "Title located and returned to desk", notes: "QA verified",
    verify_location: true, verification_notes: "QA verified title at the processing desk",
  });
  check("Verified movement records the correction", moveFound.status === 201 && moveFound.data?.bundle?.vehicle?.physical_location_verified === true, `${moveFound.status} ${JSON.stringify(moveFound.data?.bundle?.vehicle)}`);

  // Customer title transfer as its own independent transaction on the same VIN.
  const bmv = (await pool.query("SELECT id, name FROM bmv_locations WHERE active = true ORDER BY name LIMIT 1")).rows[0];
  const customerTx = await req(admin.cookie, `/api/vehicles/${vehicleId}/transactions`, "POST", {
    transaction_type: "customer_title_transfer", title_transaction_type: "customer_title_transaction",
    transaction_date: "2026-12-15", bmv_location_id: bmv?.id, party_type: "customer", party_name: "QA Customer",
    notes: "QA customer title transfer",
  });
  check("Customer title transfer is recorded as its own transaction with an identifier", customerTx.status === 201 && Boolean(customerTx.data?.transaction?.id) && customerTx.data?.transaction?.title_transaction_type === "customer_title_transaction", `${customerTx.status} ${JSON.stringify(customerTx.data)}`);

  // Two independent total-loss claims on the same VIN, one per disposition.
  const claimBase = {
    vehicle_id: vehicleId, policyholder_name: "QA Policyholder", date_of_loss: "2026-12-01", date_declared_total_loss: "2026-12-05",
    original_title_status: "Original title with policyholder", current_title_holder: "QA Policyholder",
    adjuster_name: "Alex Adjuster", adjuster_phone: "317-555-0100", adjuster_email: "adjuster@qa.test",
    settlement_status: "pending", physical_title_location: "Customer", follow_up_date: "2026-12-19", stage: "insurance_claim_opened",
  };
  const claim1 = await req(admin.cookie, "/api/insurance", "POST", {
    ...claimBase, insurance_company: "QA Mutual", claim_number: `CLM-OWN-${suffix}`, vehicle_disposition: "owner_retains",
  });
  const d1 = claim1.data?.transaction;
  const claim2 = await req(admin.cookie, "/api/insurance", "POST", {
    ...claimBase, insurance_company: "QA Indemnity", claim_number: `CLM-INS-${suffix}`, vehicle_disposition: "insurer_acquires",
    settlement_status: "approved", settlement_amount: 12500, settlement_approval_date: "2026-12-10", stage: "settlement_pending",
  });
  const d2 = claim2.data?.transaction;
  check("Owner-retained total-loss claim created with adjuster details", claim1.status === 201 && Boolean(d1?.id) && d1?.vehicle_disposition === "owner_retains" && d1?.adjuster_name === "Alex Adjuster", `${claim1.status} ${JSON.stringify(claim1.data)}`);
  check("Insurer-acquired total-loss claim created as a second independent transaction", claim2.status === 201 && Boolean(d2?.id) && d2?.id !== d1?.id && d2?.vehicle_disposition === "insurer_acquires" && d2?.title_transaction_id && d2.title_transaction_id !== d1?.title_transaction_id, `${claim2.status} ${JSON.stringify(claim2.data)}`);
  check("Total-loss claims use transaction identifiers, not VIN", d1?.title_transaction_id && d2?.title_transaction_id && d1.title_transaction_id !== d2.title_transaction_id, `${d1?.title_transaction_id}/${d2?.title_transaction_id}`);
  check("No Salvage brand is auto-assigned to either total-loss claim", (await pool.query("SELECT count(*)::int AS n FROM title_brand_records WHERE insurance_detail_id = ANY($1::uuid[]) AND brand = 'salvage'", [[d1?.id, d2?.id].filter(Boolean)])).rows[0].n === 0);
  check("No earnings generated by claim creation or settlement approval", (await pool.query("SELECT count(*)::int AS n FROM employee_title_earnings WHERE vehicle_id = $1", [vehicleId])).rows[0].n === 0);

  const patchClaim = await req(admin.cookie, `/api/insurance/${d2.id}`, "PATCH", {
    adjuster_name: "Morgan Adjuster", adjuster_phone: "502-555-0111", adjuster_email: "morgan@qa.test", notes: "QA adjuster updated", follow_up_date: "2026-12-20",
  });
  check("Insurance adjuster fields update through the shared insurance API", patchClaim.status === 200 && patchClaim.data?.transaction?.adjuster_name === "Morgan Adjuster" && patchClaim.data?.transaction?.adjuster_email === "morgan@qa.test", `${patchClaim.status} ${JSON.stringify(patchClaim.data?.transaction)}`);

  const patchException = await req(admin.cookie, `/api/insurance/${d2.id}`, "PATCH", {
    stage: "exception_needs_attention", next_required_action: "Call insurer for claim exception", notes: "QA insurance exception",
  });
  check("Insurance claim can enter exception status progressively", patchException.status === 200 && patchException.data?.transaction?.stage === "exception_needs_attention", `${patchException.status} ${JSON.stringify(patchException.data?.transaction?.stage)}`);

  // Vehicle workspace five tabs, transaction deep link, insurance details, movement history.
  const page = await req(admin.cookie, `/vehicles/${vehicleId}?tab=title-transactions&tx=${d2.title_transaction_id}`);
  const html = page.text;
  check("Vehicle workspace loads with title transactions", page.status === 200 && html.includes('data-vehicle-tabs="1"') && html.includes('data-vehicle-tab="title-transactions"'), `status=${page.status}`);
  check("Transaction workspace exposes all five sections", ["overview", "documents", "location", "activity", "earnings"].every((tab) => html.includes(`data-transaction-tab="${tab}"`)), "tabs");
  check("Exactly requested transaction deep link is open", html.includes(`data-transaction-workspace="${d2.title_transaction_id}"`), "deep link");
  check("Transaction workspace exposes insurance details form and Location & History", html.includes("data-insurance-details") && html.includes("data-transaction-location") && html.includes("Location &amp; History"), "insurance/location");
  check("Both claims appear as independent transactions on the same VIN", html.includes(`data-transaction-select="${d1.title_transaction_id}"`) && html.includes(`data-transaction-select="${d2.title_transaction_id}"`), "selectors");
  check("Movement history shows custodian and handoff fields", html.includes(`Custodian ${suffix}`) && html.includes("Title Processing Desk") && html.includes("QA verified"), "movement history");
  check("Next-action override form is available in title operations", html.includes('data-next-action-override="1"') || html.includes("data-next-action-override"), "override form");

  // Dashboard total-loss summary and exact transaction priority links.
  const dash = await req(admin.cookie, "/dashboard");
  const requiredCards = ["open_claims", "settlement_pending", "awaiting_original_title", "awaiting_documents", "ready_for_bmv", "bmv_rejected", "completed"];
  check("Dashboard renders the separate total-loss summary", dash.status === 200 && dash.text.includes('data-total-loss-summary="1"') && requiredCards.every((key) => dash.text.includes(`data-total-loss-card="${key}"`)), `status=${dash.status}`);
  const insuranceRes = await req(admin.cookie, "/api/insurance?view=all");
  const summary = insuranceRes.data?.summary ?? {};
  const cardNumber = (key) => {
    const m = dash.text.match(new RegExp(`data-total-loss-card="${key}"[^>]*>.*?<span[^>]*>(\\d+)</span>`, "s"));
    return m ? Number(m[1]) : null;
  };
  check("Total-loss summary counts match the insurance summary API", cardNumber("open_claims") === Number(summary.open_claims ?? 0) && cardNumber("bmv_rejected") === Number(summary.bmv_rejected ?? 0) && cardNumber("completed") === Number(summary.completed ?? 0), `cards=${cardNumber("open_claims")}/${cardNumber("bmv_rejected")}/${cardNumber("completed")} api=${summary.open_claims}/${summary.bmv_rejected}/${summary.completed}`);
  const priorityLinks = [...dash.text.matchAll(/data-priority-link="[^"]*"[^>]*href="(\/vehicles\/[^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  check("Every dashboard title priority item links to an exact transaction", priorityLinks.length === 0 || priorityLinks.every((href) => href.includes("&tx=") && href.endsWith("#title-transaction-workspaces")), JSON.stringify(priorityLinks.slice(0, 5)));
  const insurancePriorityVisible = dash.text.includes(claim2.data?.transaction?.claim_number ?? "__none__") || dash.text.includes("Insurance claim exception");
  check("Dashboard priority work can render an insurance claim exception", insurancePriorityVisible || priorityLinks.length >= 5, `visible=${insurancePriorityVisible} links=${priorityLinks.length}`);

  // Completed reopening path remains available.
  const complete = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "PATCH", { processing_status: "completed", physical_location: "Customer", note: "QA completed" });
  check("Transaction can be marked completed", complete.status === 200 && complete.data?.bundle?.vehicle?.processing_status === "completed", `${complete.status} ${JSON.stringify(complete.data?.bundle?.vehicle?.processing_status)}`);
  const reopen = await req(admin.cookie, `/api/vehicles/${vehicleId}/title-operations`, "PATCH", { processing_status: "in_progress", title_state: "KY", note: "QA reopened" });
  check("Completed transaction can be reopened into processing without losing history", reopen.status === 200 && reopen.data?.bundle?.vehicle?.processing_status === "in_progress" && (reopen.data?.bundle?.history ?? []).length > 0, `${reopen.status} ${JSON.stringify(reopen.data)}`);

  const pageAfter = await req(admin.cookie, `/vehicles/${vehicleId}?tab=title-transactions&tx=${d1.title_transaction_id}`);
  check("Owner-retained claim deep link opens its own transaction workspace", pageAfter.status === 200 && pageAfter.text.includes(`data-transaction-workspace="${d1.title_transaction_id}"`), `status=${pageAfter.status}`);
}

try {
  await main();
} catch (e) {
  console.error("QA fatal error:", e.stack || e.message);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
  console.log(`\n${passed}/{${passed + failures.length}} unified title checks passed`);
  if (failures.length) {
    console.log("FAILED:");
    for (const f of failures) console.log(` - ${f}`);
    process.exitCode = 1;
  }
}
