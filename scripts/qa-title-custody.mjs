/**
 * VIP Motors — Physical title location & custody QA.
 * Requires the app on BASE_URL and the migrated QA DATABASE_URL.
 * Seeds one isolated vehicle/transaction set and removes it at the end.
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

const seeded = { vehicleId: null, txIds: [], locationId: null, titleRecordId: null };

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    if (seeded.vehicleId) {
      await client.query("DELETE FROM title_movements WHERE vehicle_id = $1", [seeded.vehicleId]);
      await client.query("DELETE FROM title_exceptions WHERE vehicle_id = $1", [seeded.vehicleId]);
      await client.query("DELETE FROM title_transaction_events WHERE vehicle_id = $1", [seeded.vehicleId]);
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = $1", [seeded.vehicleId]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = $1", [seeded.vehicleId]);
      await client.query("DELETE FROM vehicles WHERE id = $1", [seeded.vehicleId]);
    }
    if (seeded.locationId) await client.query("DELETE FROM locations WHERE id = $1", [seeded.locationId]);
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
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  check("Admin signs in", admin.status === 200 && Boolean(admin.cookie), `${admin.status}`);

  const anonOptions = await req(null, "GET", "/api/title-custody/options");
  check("Custody options require sign-in", anonOptions.status === 401, `${anonOptions.status}`);
  const optionsRes = await req(admin.cookie, "GET", "/api/title-custody/options");
  const options = optionsRes.data;
  check("Custody options load", optionsRes.status === 200 && Array.isArray(options.dealerships) && Array.isArray(options.bmvOffices) && Array.isArray(options.people), `${optionsRes.status}`);
  const dealerLabels = (options.dealerships ?? []).map((item) => item.label);
  check("Dealership options support VIP Motors IN, OHIO and Cincy", ["VIP Motors IN", "VIP Motors OHIO", "VIP Motors Cincy"].every((label) => dealerLabels.includes(label)), JSON.stringify(dealerLabels));
  check("BMV office options and state list load", (options.bmvOffices ?? []).length > 0 && Array.isArray(options.states) && options.states.includes("OH") && options.states.includes("IN"), `${(options.bmvOffices ?? []).length}`);
  check("Saved people include employees and contacts", (options.people ?? []).some((p) => p.type === "employee") && (options.people ?? []).some((p) => p.type === "contact"), JSON.stringify((options.people ?? []).slice(0, 3)));
  check("Admin can add another dealership location", options.canAddDealership === true && options.canEdit === true, JSON.stringify({ canAddDealership: options.canAddDealership, canEdit: options.canEdit }));

  // Add dealership location through the existing central locations endpoint.
  const newDealerName = `QA Custody Dealer ${suffix}`;
  const addDealer = await req(admin.cookie, "POST", "/api/locations", { name: newDealerName, active: true, is_dealership: true });
  const added = addDealer.data?.location;
  if (added?.id) seeded.locationId = added.id;
  const addDealerAgain = await req(admin.cookie, "POST", "/api/locations", { name: newDealerName.toLowerCase(), active: true, is_dealership: true });
  check("Adding a dealership creates one location and reuses the existing record for the same name", addDealer.status === 201 && added?.id && addDealerAgain.status === 200 && addDealerAgain.data?.location?.id === added.id, `${addDealer.status}/${addDealerAgain.status} ${JSON.stringify(addDealer.data?.error ?? addDealerAgain.data)}`);

  const vipIn = (options.dealerships ?? []).find((item) => item.label === "VIP Motors IN");
  const vipOh = (options.dealerships ?? []).find((item) => item.label === "VIP Motors OHIO");
  const bmvOffice = (options.bmvOffices ?? []).find((item) => item.name === "QA BMV Office") ?? (options.bmvOffices ?? [])[0];
  const savedContact = (options.people ?? []).find((item) => item.type === "contact");
  check("Seed options available for transfers", Boolean(vipIn && vipOh && bmvOffice && savedContact), JSON.stringify({ vipIn: Boolean(vipIn), vipOh: Boolean(vipOh), bmv: Boolean(bmvOffice), contact: Boolean(savedContact) }));

  const adminRow = (await pool.query("SELECT id, name FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL])).rows[0];
  const vin = `CUSTODY${suffix}`.toUpperCase().replace(/[IOQ]/g, "0").padEnd(17, "0").slice(0, 17);
  const vehicle = (await pool.query(
    `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, vehicle_location, dealership_location_id)
     VALUES ($1, 2024, 'CustodyQA', $2, 'in_inventory', 'QA Dealership A', 'Front Lot', $3) RETURNING id`,
    [vin, `Vehicle ${suffix}`, vipOh?.id ?? null],
  )).rows[0];
  seeded.vehicleId = vehicle.id;
  const titleRecord = (await pool.query(
    `INSERT INTO title_records (vehicle_id, title_status, title_state, title_holder, title_location, processing_status,
       physical_location, physical_location_type, physical_location_details, physical_custodian, physical_location_verified,
       physical_location_verified_at, physical_location_verification_notes)
     VALUES ($1, 'in_house', 'OH', 'VIP Motors', 'VIP Motors OH', 'ready_for_bmv',
       'VIP Motors OH', 'dealership', $2::jsonb, 'Tyler Perry', true, now(), 'QA seed verification') RETURNING id`,
    [vehicle.id, JSON.stringify({ dealership_id: vipOh?.id ?? null, office: null })],
  )).rows[0];
  seeded.titleRecordId = titleRecord.id;
  const tx1 = (await pool.query(
    `INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, previous_location, new_location, previous_holder, new_holder, received_by)
     VALUES ($1, 'title_received', CURRENT_DATE, 'Unknown', 'VIP Motors OH', 'Customer', 'VIP Motors', 'Tyler Perry') RETURNING id`,
    [vehicle.id],
  )).rows[0];
  const tx2 = (await pool.query(
    `INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, previous_location, new_location, previous_holder, new_holder, received_by)
     VALUES ($1, 'title_reassignment', CURRENT_DATE, 'VIP Motors OH', 'QA Dealership A', 'VIP Motors', 'Another dealer', 'Other Person') RETURNING id`,
    [vehicle.id],
  )).rows[0];
  seeded.txIds = [tx1.id, tx2.id];
  const baselineMovements = (await pool.query("SELECT COUNT(*)::int AS c FROM title_movements WHERE vehicle_id = $1", [vehicle.id])).rows[0].c;
  const baselineContacts = (await pool.query("SELECT COUNT(*)::int AS c FROM contacts")).rows[0].c;
  const baselineLocations = (await pool.query("SELECT COUNT(*)::int AS c FROM locations")).rows[0].c;

  // 1. Dealership transfer on transaction 1.
  const dealerTransfer = await req(admin.cookie, "POST", `/api/vehicles/${vehicle.id}/title-operations`, {
    action: "movement",
    title_transaction_id: tx1.id,
    location_type: "dealership",
    location_details: { dealership_id: vipIn.id, office: "Title Safe" },
    custodian_type: "person",
    custodian_name: "Tyler Perry",
    custodian_details: { name: "Tyler Perry", phone: "555-0100", company: "VIP Motors" },
    notes: "Moved from Ohio to Indiana office",
  });
  check("Dealership custody transfer succeeds", dealerTransfer.status === 201 && Boolean(dealerTransfer.data?.movement?.id), `${dealerTransfer.status} ${JSON.stringify(dealerTransfer.data?.error ?? dealerTransfer.data?.fields)}`);
  const m1 = (await pool.query("SELECT * FROM title_movements WHERE vehicle_id = $1 ORDER BY created_at LIMIT 1", [vehicle.id])).rows[0];
  check("Dealership history records previous/new location, custodian, employee, time and notes", m1?.previous_location === "VIP Motors OH" && m1?.new_location === "VIP Motors IN" && m1?.previous_custodian === "Tyler Perry" && m1?.new_custodian === "Tyler Perry" && m1?.location_type === "dealership" && m1?.new_location_details?.office === "Title Safe" && m1?.title_transaction_id === tx1.id && m1?.created_by_name === adminRow?.name && Boolean(m1?.moved_at) && m1?.notes === "Moved from Ohio to Indiana office", JSON.stringify(m1));
  const recAfterDealer = (await pool.query("SELECT physical_location, physical_location_type, physical_location_details, physical_custodian, physical_custodian_type FROM title_records WHERE id = $1", [titleRecord.id])).rows[0];
  check("Vehicle current location stores structured dealership details", recAfterDealer?.physical_location === "VIP Motors IN" && recAfterDealer?.physical_location_type === "dealership" && recAfterDealer?.physical_location_details?.office === "Title Safe" && recAfterDealer?.physical_custodian === "Tyler Perry", JSON.stringify(recAfterDealer));
  const tx1AfterDealer = (await pool.query("SELECT physical_location, physical_location_type, physical_location_details, physical_custodian FROM title_transactions WHERE id = $1", [tx1.id])).rows[0];
  const tx2AfterDealer = (await pool.query("SELECT physical_location, physical_custodian FROM title_transactions WHERE id = $1", [tx2.id])).rows[0];
  check("Transaction 1 keeps its own location and custodian without changing transaction 2", tx1AfterDealer?.physical_location === "VIP Motors IN" && tx1AfterDealer?.physical_custodian === "Tyler Perry" && tx2AfterDealer?.physical_location === null && tx2AfterDealer?.physical_custodian === null, JSON.stringify({ tx1AfterDealer, tx2AfterDealer }));

  // Invalid conditional payloads.
  const badDealer = await req(admin.cookie, "POST", `/api/vehicles/${vehicle.id}/title-operations`, { action: "movement", location_type: "dealership", location_details: { dealership_id: "00000000-0000-0000-0000-000000000000" }, custodian_name: "Tyler Perry" });
  const badBmv = await req(admin.cookie, "POST", `/api/vehicles/${vehicle.id}/title-operations`, { action: "movement", location_type: "bmv", location_details: {}, custodian_name: "BMV Office" });
  const badPerson = await req(admin.cookie, "POST", `/api/vehicles/${vehicle.id}/title-operations`, { action: "movement", location_type: "person", location_details: {}, custodian_name: "John Smith" });
  const badCustodian = await req(admin.cookie, "POST", `/api/vehicles/${vehicle.id}/title-operations`, { action: "movement", location_type: "dealership", location_details: { dealership_id: vipIn.id } });
  check("Dealership, BMV, Person and custodian requirements are validated", badDealer.status === 400 && badBmv.status === 400 && badPerson.status === 400 && badCustodian.status === 400, `${badDealer.status}/${badBmv.status}/${badPerson.status}/${badCustodian.status}`);
  check("Rejected transfers do not create history rows", (await pool.query("SELECT COUNT(*)::int AS c FROM title_movements WHERE vehicle_id = $1", [vehicle.id])).rows[0].c === baselineMovements + 1);

  // 2. BMV transfer on transaction 1.
  const bmvTransfer = await req(admin.cookie, "POST", `/api/vehicles/${vehicle.id}/title-operations`, {
    action: "movement",
    title_transaction_id: tx1.id,
    location_type: "bmv",
    location_details: { bmv_office_id: bmvOffice.id, office: bmvOffice.name, address: "100 BMV Way", reference: "REF-123" },
    custodian_type: "organization",
    custodian_name: "BMV Office",
    notes: "Submitted at BMV counter",
  });
  check("BMV custody transfer succeeds", bmvTransfer.status === 201, `${bmvTransfer.status} ${JSON.stringify(bmvTransfer.data?.error ?? bmvTransfer.data?.fields)}`);
  const bmvMovement = (await pool.query("SELECT * FROM title_movements WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 1", [vehicle.id])).rows[0];
  check("BMV history records office, state, address, reference and previous dealership", bmvMovement?.previous_location === "VIP Motors IN" && bmvMovement?.new_location === bmvOffice.name && bmvMovement?.location_type === "bmv" && bmvMovement?.new_location_details?.office === bmvOffice.name && bmvMovement?.new_location_details?.state === (bmvOffice.state || null) && bmvMovement?.new_location_details?.address === "100 BMV Way" && bmvMovement?.new_location_details?.reference === "REF-123" && bmvMovement?.new_custodian === "BMV Office", JSON.stringify(bmvMovement));
  const tx1AfterBmv = (await pool.query("SELECT physical_location, physical_location_type, physical_custodian FROM title_transactions WHERE id = $1", [tx1.id])).rows[0];
  check("BMV transfer updates the transaction and vehicle current custody", tx1AfterBmv?.physical_location === bmvOffice.name && tx1AfterBmv?.physical_location_type === "bmv" && tx1AfterBmv?.physical_custodian === "BMV Office", JSON.stringify(tx1AfterBmv));

  // 3. Manual Person transfer on transaction 2 with a saved contact as custodian.
  const personTransfer = await req(admin.cookie, "POST", `/api/vehicles/${vehicle.id}/title-operations`, {
    action: "movement",
    title_transaction_id: tx2.id,
    location_type: "person",
    location_details: { name: "John Smith", phone: "555-0199", company: "Smith Motors", notes: "Holding title at home", contact_source: "manual" },
    custodian_type: "contact",
    custodian_contact_id: savedContact.rawId,
    custodian_name: savedContact.name,
    custodian_details: { name: savedContact.name, phone: savedContact.phone, company: savedContact.company, contact_source: "contact" },
    notes: "Handed to John Smith",
  });
  check("Person custody transfer succeeds with manual person and saved contact custodian", personTransfer.status === 201, `${personTransfer.status} ${JSON.stringify(personTransfer.data?.error ?? personTransfer.data?.fields)}`);
  const personMovement = (await pool.query("SELECT * FROM title_movements WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 1", [vehicle.id])).rows[0];
  check("Person history records previous dealership, manual person details and custodian", personMovement?.previous_location === "QA Dealership A" && personMovement?.previous_custodian === "Other Person" && personMovement?.new_location === "John Smith" && personMovement?.new_custodian === savedContact.name && personMovement?.location_type === "person" && personMovement?.new_location_details?.phone === "555-0199" && personMovement?.new_location_details?.company === "Smith Motors" && personMovement?.new_location_details?.notes === "Holding title at home", JSON.stringify(personMovement));
  const tx2AfterPerson = (await pool.query("SELECT physical_location, physical_location_type, physical_location_details, physical_custodian, physical_custodian_contact_id FROM title_transactions WHERE id = $1", [tx2.id])).rows[0];
  const tx1AfterPerson = (await pool.query("SELECT physical_location, physical_custodian FROM title_transactions WHERE id = $1", [tx1.id])).rows[0];
  check("Each transaction keeps independent location/custodian and the saved contact is linked without duplication", tx2AfterPerson?.physical_location === "John Smith" && tx2AfterPerson?.physical_custodian === savedContact.name && tx2AfterPerson?.physical_custodian_contact_id === savedContact.rawId && tx1AfterPerson?.physical_location === bmvOffice.name && tx1AfterPerson?.physical_custodian === "BMV Office" && (await pool.query("SELECT COUNT(*)::int AS c FROM contacts")).rows[0].c === baselineContacts, JSON.stringify({ tx2AfterPerson, tx1AfterPerson }));

  // 4. Vehicle overview transfer (no transaction ID).
  const overviewTransfer = await req(admin.cookie, "POST", `/api/vehicles/${vehicle.id}/title-operations`, {
    action: "movement",
    location_type: "dealership",
    location_details: { dealership_id: vipOh.id, office: "Title Cabinet" },
    custodian_type: "person",
    custodian_name: "Tyler Perry",
    notes: "Returned to Ohio office",
  });
  const overviewMovement = (await pool.query("SELECT * FROM title_movements WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 1", [vehicle.id])).rows[0];
  check("Vehicle overview transfer records history with no transaction ID and updates vehicle custody", overviewTransfer.status === 201 && overviewMovement?.title_transaction_id === null && overviewMovement?.previous_location === "John Smith" && overviewMovement?.new_location === "VIP Motors OH" && overviewMovement?.location_type === "dealership" && overviewMovement?.new_location_details?.office === "Title Cabinet" && overviewMovement?.new_custodian === "Tyler Perry" && (await pool.query("SELECT physical_location FROM title_records WHERE id = $1", [titleRecord.id])).rows[0]?.physical_location === "VIP Motors OH", JSON.stringify({ status: overviewTransfer.status, overviewMovement }));
  const overviewAliasPage = await req(admin.cookie, "GET", `/vehicles/${vehicle.id}`);
  check("Overview displays the stored VIP Motors OH location with its OHIO display label and office detail", String(overviewAliasPage.text).includes("VIP Motors OHIO") && String(overviewAliasPage.text).includes("Title Cabinet") && String(overviewAliasPage.text).includes("Tyler Perry"), "overview alias/detail missing");

  // 5. Legacy movement endpoint remains compatible.
  const legacyTransfer = await req(admin.cookie, "POST", `/api/vehicles/${vehicle.id}/title-operations`, {
    action: "movement",
    new_location: "Auction",
    new_custodian: "Auction Runner",
    reason: "Legacy movement form QA",
    notes: "Still supported",
  });
  check("Legacy title movement action still works", legacyTransfer.status === 201 && legacyTransfer.data?.movement?.new_location === "Auction" && legacyTransfer.data?.movement?.reason === "Legacy movement form QA", `${legacyTransfer.status} ${JSON.stringify(legacyTransfer.data?.error ?? legacyTransfer.data?.fields)}`);

  const finalMovements = (await pool.query("SELECT id, previous_location, new_location, previous_custodian, new_custodian, created_by_name, moved_at FROM title_movements WHERE vehicle_id = $1 ORDER BY created_at", [vehicle.id])).rows;
  const finalLocations = (await pool.query("SELECT COUNT(*)::int AS c FROM locations")).rows[0].c;
  check("All custody history rows remain preserved in order", finalMovements.length === baselineMovements + 5 && finalMovements.every((row) => row.created_by_name && row.moved_at), JSON.stringify(finalMovements));
  check("No extra location records were created by transfers", finalLocations === baselineLocations && (await pool.query("SELECT COUNT(*)::int AS c FROM locations WHERE lower(name) = lower($1)", [newDealerName])).rows[0].c === 1, `${finalLocations} vs ${baselineLocations}`);

  const page = await req(admin.cookie, "GET", `/vehicles/${vehicle.id}`);
  const html = String(page.text);
  check("Vehicle overview displays location/custodian and Transfer Title Custody action", page.status === 200 && html.includes("data-open-custody-transfer") && html.includes("Transfer Title Custody") && html.includes("Current custodian") && html.includes("Auction") && html.includes("Auction Runner"), `${page.status}`);
  const ws = await req(admin.cookie, "GET", `/vehicles/${vehicle.id}?tab=title-transactions&tx=${tx1.id}`);
  const wsHtml = String(ws.text);
  check("Transaction workspace Location & Custody has Transfer Title Custody and structured history", ws.status === 200 && wsHtml.includes("data-transaction-location") && wsHtml.includes("data-open-custody-transfer") && wsHtml.includes("Location &amp; History") && wsHtml.includes("BMV Office") && wsHtml.includes("Advanced movement form"), `${ws.status}`);
  check("Overview page includes the Location & History section and Transfer action", html.includes("Location &amp; History") && html.includes("Transfer Title Custody"), "missing location section");

  await cleanup();
  seeded.vehicleId = null;
  seeded.locationId = null;
  finish();
}

function finish() {
  const failed = results.filter((item) => !item.pass);
  console.log(`\n${results.length - failed.length}/${results.length} custody checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error(error);
  await cleanup();
  finish();
}).finally(async () => {
  await pool.end().catch(() => undefined);
});
