/**
 * VIP Motors — data integrity repair QA.
 * Verifies the rules added in migration 062 and the related application fixes:
 * sold vehicles need a deal number, wholesale vehicles do not get retail deals,
 * deal numbers cannot duplicate, deals cannot be reassigned to another vehicle,
 * deal documents are supported, and physical title location is only marked
 * verified with explicit evidence.
 * Run only against QA/test data. Cleans its isolated fixtures.
 */
import { randomBytes } from "node:crypto";
import pg from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
const seeded = { vehicleIds: [], attachmentIds: [] };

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
  return { status: res.status, cookie: cookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ") };
}

async function req(cookie, method, path, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store", redirect: "manual" });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, text, data };
}

const get = (cookie, path) => req(cookie, "GET", path);
const post = (cookie, path, body) => req(cookie, "POST", path, body);
const patch = (cookie, path, body) => req(cookie, "PATCH", path, body);

async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const ids = seeded.vehicleIds;
    if (seeded.attachmentIds.length) {
      await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [seeded.attachmentIds]);
    }
    if (ids.length) {
      const tables = [
        "title_movements", "title_exceptions", "title_transaction_events", "title_processing_history",
        "title_document_overrides", "title_bmv_submissions", "employee_title_earnings", "customer_transfers",
        "attachments", "expenses", "customer_vehicles", "title_transactions", "title_records", "deals",
      ];
      for (const table of tables) {
        if (table === "attachments") {
          await client.query("DELETE FROM attachments WHERE entity_type = 'vehicle' AND entity_id = ANY($1::uuid[])", [ids]);
          await client.query("DELETE FROM attachments WHERE entity_type = 'title_record' AND entity_id IN (SELECT id FROM title_records WHERE vehicle_id = ANY($1::uuid[]))", [ids]);
          await client.query("DELETE FROM attachments WHERE entity_type = 'deal' AND entity_id IN (SELECT id FROM deals WHERE vehicle_id = ANY($1::uuid[]))", [ids]);
        } else if (table === "title_document_overrides" || table === "title_processing_history") {
          await client.query(`DELETE FROM ${table} WHERE vehicle_id = ANY($1::uuid[])`, [ids]);
        } else {
          await client.query(`DELETE FROM ${table} WHERE vehicle_id = ANY($1::uuid[])`, [ids]);
        }
      }
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [ids]);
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

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  const suffix = Date.now().toString(36);
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  check("1. Master Admin signs in", admin.status === 200 && Boolean(admin.cookie), `${admin.status}`);
  const adminUser = await one("SELECT id, name FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const location = await one("SELECT id, name FROM locations WHERE active = true AND is_dealership = true ORDER BY lower(name) LIMIT 1");
  check("2. Dealership location is available for fixtures", Boolean(location?.id), JSON.stringify(location));

  const base = {
    year: "2024",
    make: "IntegrityQA",
    model: `Vehicle ${suffix}`,
    dealership_location: location.name,
    vehicle_location: "Front Lot",
    status: "in_inventory",
  };

  // ---------------------------------------------------------------- sold / deal rules
  const soldWithoutDeal = await post(admin.cookie, "/api/vehicles", { ...base, vin: randVin(), status: "sold", deal_number: "" });
  check(
    "3. Sold vehicle without a deal number is rejected",
    soldWithoutDeal.status === 400 && Boolean(soldWithoutDeal.data?.fields?.deal_number),
    `${soldWithoutDeal.status} ${JSON.stringify(soldWithoutDeal.data?.fields ?? soldWithoutDeal.data)}`,
  );

  const soldNumber = `QA-SOLD-${suffix}`;
  const sold = await post(admin.cookie, "/api/vehicles", { ...base, vin: randVin(), status: "sold", deal_number: soldNumber });
  const soldId = sold.data?.vehicle?.id;
  if (soldId) seeded.vehicleIds.push(soldId);
  const soldVehicle = soldId ? await one("SELECT id, deal_id, deal_number, status FROM vehicles WHERE id = $1", [soldId]) : null;
  const soldDeal = soldVehicle?.deal_id ? await one("SELECT id, deal_number, vehicle_id FROM deals WHERE id = $1", [soldVehicle.deal_id]) : null;
  check(
    "4. Sold vehicle with a deal number creates one linked deal record",
    sold.status === 201 && Boolean(soldDeal) && soldDeal.vehicle_id === soldId && soldDeal.deal_number === soldNumber && soldVehicle.deal_number === soldNumber,
    `${sold.status} ${JSON.stringify({ soldVehicle, soldDeal })}`,
  );

  const soldDealCountBefore = (await one("SELECT COUNT(*)::int AS c FROM deals WHERE vehicle_id = $1", [soldId])).c;
  const rename = await patch(admin.cookie, `/api/vehicles/${soldId}`, {
    ...base,
    vin: soldVehicle ? (await one("SELECT vin FROM vehicles WHERE id = $1", [soldId])).vin : randVin(),
    status: "sold",
    deal_number: `${soldNumber}-B`,
    confirm_deal_change: true,
  });
  const soldDealCountAfter = (await one("SELECT COUNT(*)::int AS c FROM deals WHERE vehicle_id = $1", [soldId])).c;
  const renamedDeal = soldVehicle?.deal_id ? await one("SELECT deal_number FROM deals WHERE id = $1", [soldVehicle.deal_id]) : null;
  check(
    "5. Changing a vehicle deal number updates the same deal row",
    rename.status === 200 && soldDealCountAfter === 1 && soldDealCountAfter === soldDealCountBefore && renamedDeal?.deal_number === `${soldNumber}-B`,
    `${rename.status} count=${soldDealCountBefore}->${soldDealCountAfter} deal=${JSON.stringify(renamedDeal)}`,
  );

  const duplicateNumber = await post(admin.cookie, "/api/vehicles", { ...base, vin: randVin(), deal_number: `${soldNumber}-B` });
  check(
    "6. Duplicate deal number on another vehicle is rejected",
    duplicateNumber.status === 409 && !duplicateNumber.data?.vehicle?.id,
    `${duplicateNumber.status} ${JSON.stringify(duplicateNumber.data?.error ?? duplicateNumber.data)}`,
  );

  const otherVehicle = await post(admin.cookie, "/api/vehicles", { ...base, vin: randVin() });
  const otherId = otherVehicle.data?.vehicle?.id;
  if (otherId) seeded.vehicleIds.push(otherId);
  const otherRow = otherId ? await one("SELECT id, deal_id FROM vehicles WHERE id = $1", [otherId]) : null;
  check("7. Inventory vehicle without a deal number is allowed and has no deal row", otherVehicle.status === 201 && otherRow && otherRow.deal_id === null, `${otherVehicle.status} ${JSON.stringify(otherRow)}`);

  const wrongDeal = await patch(admin.cookie, `/api/vehicles/${otherId}`, {
    ...base,
    vin: (await one("SELECT vin FROM vehicles WHERE id = $1", [otherId])).vin,
    deal_id: soldDeal?.id,
    deal_number: `QA-OTHER-${suffix}`,
  });
  check(
    "8. Selecting a deal linked to another vehicle is rejected",
    wrongDeal.status === 409 && /another vehicle/i.test(wrongDeal.data?.error ?? ""),
    `${wrongDeal.status} ${JSON.stringify(wrongDeal.data?.error ?? wrongDeal.data)}`,
  );

  const dealCountBeforeWholesale = (await one("SELECT COUNT(*)::int AS c FROM deals")).c;
  const wholesale = await post(admin.cookie, "/api/vehicles", { ...base, vin: randVin(), status: "wholesale", deal_number: `QA-WHOLE-${suffix}` });
  const wholesaleId = wholesale.data?.vehicle?.id;
  if (wholesaleId) seeded.vehicleIds.push(wholesaleId);
  const wholesaleRow = wholesaleId ? await one("SELECT id, status, deal_id, deal_number FROM vehicles WHERE id = $1", [wholesaleId]) : null;
  const dealCountAfterWholesale = (await one("SELECT COUNT(*)::int AS c FROM deals")).c;
  check(
    "9. Wholesale vehicle keeps its reference number without creating a retail deal",
    wholesale.status === 201 && wholesaleRow?.status === "wholesale" && wholesaleRow?.deal_id === null && dealCountAfterWholesale === dealCountBeforeWholesale,
    `${wholesale.status} ${JSON.stringify({ wholesaleRow, dealCountBeforeWholesale, dealCountAfterWholesale })}`,
  );

  // ---------------------------------------------------------------- deal document support
  const form = new FormData();
  form.set("entityType", "deal");
  form.set("entityId", soldDeal.id);
  form.set("category", "title");
  form.set("file", new File([Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n")], `deal-${suffix}.pdf`, { type: "application/pdf" }));
  const uploadRes = await fetch(`${BASE}/api/attachments`, { method: "POST", headers: { Cookie: admin.cookie }, body: form });
  const uploadData = await uploadRes.json().catch(() => ({}));
  if (uploadData?.attachment?.id) seeded.attachmentIds.push(uploadData.attachment.id);
  const listDealDocs = await get(admin.cookie, `/api/attachments?entityType=deal&entityId=${soldDeal.id}`);
  check(
    "10. A document can be attached directly to a deal and listed",
    uploadRes.status === 201 && Boolean(uploadData?.attachment?.id) && listDealDocs.status === 200 && (listDealDocs.data?.attachments ?? []).some((item) => item.id === uploadData.attachment.id),
    `${uploadRes.status} ${JSON.stringify(uploadData?.error ?? uploadData).slice(0, 220)}`,
  );

  // ---------------------------------------------------------------- physical location verification
  const newTitle = await one("SELECT physical_location, physical_location_verified, physical_location_verified_at FROM title_records WHERE vehicle_id = $1", [otherId]);
  check(
    "11. New title records start with an unknown physical location and unverified flag",
    newTitle?.physical_location === null && newTitle?.physical_location_verified === false && newTitle?.physical_location_verified_at === null,
    JSON.stringify(newTitle),
  );

  const verifyUnknown = await post(admin.cookie, `/api/vehicles/${otherId}/title-operations`, { action: "verify_location", verification_notes: "Tried to verify before recording location" });
  check(
    "12. Verification is rejected before a physical location is recorded",
    verifyUnknown.status === 400 && /record where/i.test(verifyUnknown.data?.error ?? ""),
    `${verifyUnknown.status} ${JSON.stringify(verifyUnknown.data?.error ?? verifyUnknown.data)}`,
  );

  const moveDesk = await post(admin.cookie, `/api/vehicles/${otherId}/title-operations`, {
    action: "movement",
    new_location: "Title Processing Desk",
    new_custodian: "Title Clerk",
    reason: "Title placed on processing desk",
  });
  const afterMove = await one("SELECT physical_location, physical_location_verified, physical_location_verified_at, physical_location_verified_by_name FROM title_records WHERE vehicle_id = $1", [otherId]);
  check(
    "13. Recording a movement does not mark the location verified",
    moveDesk.status === 201 && afterMove?.physical_location === "Title Processing Desk" && afterMove?.physical_location_verified === false && afterMove?.physical_location_verified_at === null,
    `${moveDesk.status} ${JSON.stringify(afterMove)}`,
  );

  const verifyNoEvidence = await post(admin.cookie, `/api/vehicles/${otherId}/title-operations`, { action: "verify_location" });
  check(
    "14. Verification without notes or evidence is rejected",
    verifyNoEvidence.status === 400 && Boolean(verifyNoEvidence.data?.fields?.verification_notes),
    `${verifyNoEvidence.status} ${JSON.stringify(verifyNoEvidence.data?.fields ?? verifyNoEvidence.data)}`,
  );

  const verifyOk = await post(admin.cookie, `/api/vehicles/${otherId}/title-operations`, {
    action: "verify_location",
    verification_notes: "Seen on the processing desk with the title clerk",
  });
  const verifiedVehicle = verifyOk.data?.bundle?.vehicle;
  const afterVerify = await one("SELECT physical_location_verified, physical_location_verified_at, physical_location_verified_by, physical_location_verified_by_name, physical_location_verification_notes FROM title_records WHERE vehicle_id = $1", [otherId]);
  const history = await one(
    "SELECT COUNT(*)::int AS c FROM title_processing_history WHERE vehicle_id = $1 AND note ILIKE 'Physical title location verified%'",
    [otherId],
  );
  check(
    "15. Verification with notes records who, when and what evidence supports it",
    verifyOk.status === 200 && verifiedVehicle?.physical_location_verified === true && afterVerify?.physical_location_verified === true
      && Boolean(afterVerify?.physical_location_verified_at) && afterVerify?.physical_location_verified_by === adminUser.id
      && afterVerify?.physical_location_verified_by_name === adminUser.name
      && afterVerify?.physical_location_verification_notes?.includes("processing desk") && history.c === 1,
    `${verifyOk.status} ${JSON.stringify({ afterVerify, history })}`,
  );

  const moveAgain = await post(admin.cookie, `/api/vehicles/${otherId}/title-operations`, {
    action: "movement",
    new_location: "Filing Cabinet / Storage",
    reason: "Filed after verification",
  });
  const afterSecondMove = await one("SELECT physical_location_verified, physical_location_verified_at FROM title_records WHERE vehicle_id = $1", [otherId]);
  check(
    "16. A later movement clears the previous verification",
    moveAgain.status === 201 && afterSecondMove?.physical_location_verified === false && afterSecondMove?.physical_location_verified_at === null,
    `${moveAgain.status} ${JSON.stringify(moveAgain.data)} ${JSON.stringify(afterSecondMove)}`,
  );

  // Database backstop: verified true without a location must fail even if application code is bypassed.
  let constraintBlocked = false;
  try {
    await pool.query("UPDATE title_records SET physical_location = NULL, physical_location_verified = true WHERE vehicle_id = $1", [otherId]);
  } catch (error) {
    constraintBlocked = String(error?.constraint ?? "") === "title_records_verified_requires_location" || /title_records_verified_requires_location/.test(String(error?.message ?? ""));
  }
  check("17. Database constraint blocks verified=true without a real location", constraintBlocked);

  const audit = await one(
    "SELECT COUNT(*)::int AS c FROM deals WHERE lower(btrim(deal_number)) = lower($1)",
    [`QA-SOLD-${suffix}-B`],
  );
  check("18. Exactly one deal row exists for the corrected deal number", audit.c === 1, JSON.stringify(audit));

  const passed = results.filter((r) => r.pass).length;
  console.log(`\nData integrity repair QA: ${passed}/${results.length} passed.`);
  if (passed !== results.length) process.exitCode = 1;
}

try {
  await main();
} finally {
  await cleanup();
  await pool.end();
}
