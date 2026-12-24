#!/usr/bin/env node
/**
 * Focused QA for lightweight customer deal numbers.
 * Covers zero/one/multiple entries, duplicate prevention per customer and
 * dealership, edit, remove confirmation endpoint, customer search, global search,
 * audit activity, and preservation of existing customer/vehicle/title records.
 */
import { Pool } from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const DB = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new Pool({ connectionString: DB });
const seeded = { customerIds: [], contactIds: [] };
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

async function login() {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  return { status: res.status, cookie };
}

async function req(cookie, path, method = "GET", body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, text };
}

async function counts() {
  const r = await pool.query(`SELECT
    (SELECT COUNT(*)::int FROM customers) AS customers,
    (SELECT COUNT(*)::int FROM vehicles) AS vehicles,
    (SELECT COUNT(*)::int FROM title_records) AS title_records,
    (SELECT COUNT(*)::int FROM title_transactions) AS title_transactions`);
  return r.rows[0];
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    if (seeded.customerIds.length) {
      await client.query("DELETE FROM deals WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customer_deal_numbers WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customer_activities WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customerIds]);
    }
    if (seeded.contactIds.length) {
      await client.query("DELETE FROM contact_activities WHERE contact_id = ANY($1::uuid[])", [seeded.contactIds]);
      await client.query("DELETE FROM contact_roles WHERE contact_id = ANY($1::uuid[])", [seeded.contactIds]);
      await client.query("DELETE FROM contacts WHERE id = ANY($1::uuid[])", [seeded.contactIds]);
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
  const admin = await login();
  check("Admin can sign in", admin.status === 200 && admin.cookie, `status=${admin.status}`);

  const before = await counts();
  const locations = (await pool.query("SELECT id, name FROM locations WHERE active = true ORDER BY name LIMIT 2")).rows;
  check("At least two active dealership locations exist for QA", locations.length >= 2, `count=${locations.length}`);
  if (locations.length < 2) return;
  const [locA, locB] = locations;

  const created = await req(admin.cookie, "/api/customers", "POST", {
    first_name: "DealNumberQA", last_name: suffix, phone: `317-555-${suffix.slice(-4)}`,
    dealership_location: locA.name, confirmDuplicate: true,
  });
  const customer = created.data?.customer;
  if (customer?.id) seeded.customerIds.push(customer.id);
  if (customer?.contact_id) seeded.contactIds.push(customer.contact_id);
  check("Test customer created", created.status === 201 && Boolean(customer?.id), `${created.status} ${JSON.stringify(created.data)}`);
  if (!customer?.id) return;
  const customerId = customer.id;

  // 1. No deal numbers.
  const emptyPage = await req(admin.cookie, `/customers/${customerId}`);
  const emptyProfile = await req(admin.cookie, `/api/customers/${customerId}`);
  check("Customer with no deal numbers shows the empty Deal Numbers section", emptyPage.status === 200 && emptyPage.text.includes("Deal Numbers") && emptyPage.text.includes("No deal numbers recorded for this customer yet.") && !emptyPage.text.includes("Associated Deal Numbers"), `status=${emptyPage.status}`);
  check("Empty profile API returns an empty deal-number list", emptyProfile.status === 200 && Array.isArray(emptyProfile.data?.deal_numbers) === false && Array.isArray(emptyProfile.data?.dealNumbers) && emptyProfile.data.dealNumbers.length === 0, JSON.stringify(emptyProfile.data?.dealNumbers));
  check("Add Deal Number button is available for an authorized user", emptyPage.text.includes("Add Deal Number") && emptyPage.text.includes("data-add-deal-number"), "button");

  // 2. One deal number, optional location and date.
  const first = await req(admin.cookie, `/api/customers/${customerId}/deal-numbers`, "POST", {
    deal_number: `QA-100-${suffix}`, dealership_location_id: locA.id, deal_date: "2026-11-05",
  });
  const firstDeal = first.data?.dealNumber;
  check("One deal number can be added with dealership and date", first.status === 201 && firstDeal?.deal_number === `QA-100-${suffix}` && firstDeal?.dealership_location === locA.name && firstDeal?.deal_date === "2026-11-05", `${first.status} ${JSON.stringify(first.data)}`);

  // Duplicate for same customer and dealership is rejected (case/space insensitive).
  const duplicate = await req(admin.cookie, `/api/customers/${customerId}/deal-numbers`, "POST", {
    deal_number: `  qa-100-${suffix}  `, dealership_location_id: locA.id,
  });
  check("Duplicate deal number for the same customer and dealership is rejected", duplicate.status === 409, `${duplicate.status} ${JSON.stringify(duplicate.data)}`);

  // The authoritative deals table keeps one row per normalized deal number across dealerships.
  const duplicateOtherLocation = await req(admin.cookie, `/api/customers/${customerId}/deal-numbers`, "POST", {
    deal_number: `QA-100-${suffix}`, dealership_location_id: locB.id,
  });
  check("Duplicate deal number is rejected across dealerships", duplicateOtherLocation.status === 409, `${duplicateOtherLocation.status} ${JSON.stringify(duplicateOtherLocation.data)}`);

  // A different deal number at another dealership is allowed.
  const second = await req(admin.cookie, `/api/customers/${customerId}/deal-numbers`, "POST", {
    deal_number: `QA-100B-${suffix}`, dealership_location_id: locB.id,
  });
  const secondDeal = second.data?.dealNumber;
  check("Different deal number at a different dealership is allowed", second.status === 201 && Boolean(secondDeal?.id) && secondDeal?.dealership_location === locB.name, `${second.status} ${JSON.stringify(second.data)}`);

  // 3. Multiple deal numbers, optional location/date omitted.
  const third = await req(admin.cookie, `/api/customers/${customerId}/deal-numbers`, "POST", {
    deal_number: `QA-NO-DATE-${suffix}`,
  });
  const thirdDeal = third.data?.dealNumber;
  check("Multiple deal numbers are supported, including without location or date", third.status === 201 && thirdDeal?.dealership_location_id === null && thirdDeal?.deal_date === null, `${third.status} ${JSON.stringify(third.data)}`);
  const multi = await req(admin.cookie, `/api/customers/${customerId}`);
  check("Profile API returns all deal numbers for the customer", Array.isArray(multi.data?.dealNumbers) && multi.data.dealNumbers.length === 3, JSON.stringify(multi.data?.dealNumbers?.map((d) => d.deal_number)));

  // 4. Edit.
  const edited = await req(admin.cookie, `/api/customers/${customerId}/deal-numbers/${secondDeal.id}`, "PATCH", {
    deal_number: `QA-200-${suffix}`, dealership_location_id: locA.id, deal_date: "2026-12-01",
  });
  check("Existing deal number can be edited", edited.status === 200 && edited.data?.dealNumber?.deal_number === `QA-200-${suffix}` && edited.data?.dealNumber?.dealership_location === locA.name && edited.data?.dealNumber?.deal_date === "2026-12-01", `${edited.status} ${JSON.stringify(edited.data)}`);
  const editDuplicate = await req(admin.cookie, `/api/customers/${customerId}/deal-numbers/${secondDeal.id}`, "PATCH", {
    deal_number: `QA-100-${suffix}`, dealership_location_id: locA.id,
  });
  check("Edit cannot create a duplicate for the same customer and dealership", editDuplicate.status === 409, `${editDuplicate.status} ${JSON.stringify(editDuplicate.data)}`);

  // Profile page displays table fields and actions.
  const withDeals = await req(admin.cookie, `/customers/${customerId}?tab=deals`);
  check("Customer profile renders Deal Number, Dealership Location, Date and Actions", withDeals.status === 200 && withDeals.text.includes("Deal Numbers") && withDeals.text.includes("Deal Number") && withDeals.text.includes("Dealership Location") && withDeals.text.includes("Actions") && withDeals.text.includes(`QA-200-${suffix}`), `status=${withDeals.status}`);
  check("Profile page includes edit and remove controls for authorized users", withDeals.text.includes("Edit") && withDeals.text.includes("Remove") && withDeals.text.includes(`data-edit-deal-number=\"${secondDeal.id}\"`), "actions");

  // 5. Remove.
  const removed = await req(admin.cookie, `/api/customers/${customerId}/deal-numbers/${firstDeal.id}`, "DELETE");
  const afterRemove = await req(admin.cookie, `/api/customers/${customerId}`);
  check("Deal number can be removed", removed.status === 200 && removed.data?.ok === true && Array.isArray(afterRemove.data?.dealNumbers) && afterRemove.data.dealNumbers.length === 2 && !afterRemove.data.dealNumbers.some((d) => d.id === firstDeal.id), `${removed.status} remaining=${afterRemove.data?.dealNumbers?.length}`);
  const removedAgain = await req(admin.cookie, `/api/customers/${customerId}/deal-numbers/${firstDeal.id}`, "DELETE");
  check("Removing an already removed deal number returns not found", removedAgain.status === 404, `${removedAgain.status}`);

  // 6. Search by deal number.
  const searchRes = await req(admin.cookie, `/api/customers?search=${encodeURIComponent(`QA-200-${suffix}`)}`);
  check("Customer search by deal number returns the correct customer", searchRes.status === 200 && (searchRes.data?.customers ?? []).some((c) => c.id === customerId), `${searchRes.status} ${JSON.stringify((searchRes.data?.customers ?? []).map((c) => c.id))}`);
  const globalRes = await req(admin.cookie, `/api/search?q=${encodeURIComponent(`QA-200-${suffix}`)}`);
  const customerGroup = (globalRes.data?.groups ?? []).find((g) => g.key === "customers");
  check("Global search by deal number returns the correct customer profile", globalRes.status === 200 && (customerGroup?.results ?? []).some((r) => r.href === `/customers/${customerId}`), JSON.stringify(customerGroup));
  const searchPage = await req(admin.cookie, `/customers?search=${encodeURIComponent(`QA-200-${suffix}`)}`);
  check("Customers page search renders the matching customer", searchPage.status === 200 && searchPage.text.includes(`/customers/${customerId}`) && searchPage.text.includes(`DealNumberQA ${suffix}`), `status=${searchPage.status}`);
  const oldSearch = await req(admin.cookie, `/api/customers?search=${encodeURIComponent(`QA-100-${suffix}`)}`);
  const oldMatch = (oldSearch.data?.customers ?? []).find((c) => c.id === customerId);
  check("Removed deal number no longer finds the customer", !oldMatch, JSON.stringify(oldSearch.data?.customers?.map((c) => c.id)));

  // 7. Correct association and audit history.
  const detail = await req(admin.cookie, `/api/customers/${customerId}`);
  const activityTypes = (detail.data?.activities ?? []).map((a) => a.activity_type);
  check("Deal-number add, edit and remove actions are recorded in customer activity", ["customer.deal_number_added", "customer.deal_number_updated", "customer.deal_number_removed"].every((type) => activityTypes.includes(type)), JSON.stringify(activityTypes));
  check("Remaining deal numbers keep the correct customer and dealership", afterRemove.data.dealNumbers.every((d) => d.customer_id === customerId) && afterRemove.data.dealNumbers.some((d) => d.deal_number === `QA-200-${suffix}` && d.dealership_location === locA.name) && afterRemove.data.dealNumbers.some((d) => d.deal_number === `QA-NO-DATE-${suffix}` && d.dealership_location === null), JSON.stringify(afterRemove.data.dealNumbers));

  // Authorization: write endpoints require a signed-in user.
  const unauth = await req("", `/api/customers/${customerId}/deal-numbers`, "POST", { deal_number: "UNAUTH" });
  check("Deal-number write endpoint requires authentication", unauth.status === 401, `${unauth.status}`);

  // 8. Existing records unaffected.
  const after = await counts();
  check("Existing customer, vehicle, title record and title transaction counts are unchanged", after.vehicles === before.vehicles && after.title_records === before.title_records && after.title_transactions === before.title_transactions && after.customers === before.customers + 1, `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
}

try {
  await main();
} catch (e) {
  console.error("QA fatal error:", e.stack || e.message);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
  console.log(`\n${passed}/${passed + failures.length} customer deal-number checks passed`);
  if (failures.length) {
    console.log("FAILED:");
    for (const f of failures) console.log(` - ${f}`);
    process.exitCode = 1;
  }
}
