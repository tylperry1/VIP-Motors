#!/usr/bin/env node
/**
 * Focused QA for Vehicle Details <-> Customer Management <-> Deal Number integration.
 * Uses the authoritative deals table and covers all 15 required scenarios.
 * Run only against a QA/test database; cleans up its own fixtures.
 */
import { randomBytes } from "node:crypto";
import { Pool } from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const DB = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const STAFF_EMAIL = process.env.QA_STAFF_EMAIL || "staff@vipmotors.test";
const pool = new Pool({ connectionString: DB });
const seeded = { customerIds: [], vehicleIds: [], dealIds: [], contactIds: [] };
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

function randVin() {
  return `1${randomBytes(9).toString("hex").toUpperCase().slice(0, 16)}`;
}

async function login(email, password = ADMIN_PASSWORD) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    cache: "no-store",
  });
  const cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  return { status: res.status, cookie };
}

async function req(cookie, path, method = "GET", body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: "manual",
    cache: "no-store",
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, text };
}

async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}

function vehiclePayload(overrides) {
  return {
    vin: randVin(),
    year: "2022",
    make: "QA",
    model: "DealIntegration",
    trim: "Base",
    body_style: "SUV",
    exterior_color: "Blue",
    status: "in_inventory",
    dealership_location: "VIP Motors IN",
    vehicle_location: "VIP Motors IN",
    ...overrides,
  };
}

async function createCustomer(cookie, label) {
  const res = await req(cookie, "/api/customers", "POST", {
    first_name: `Deal${label}`,
    last_name: `${Date.now()}`.slice(-7),
    phone: `317-555-${String(Math.floor(Math.random() * 9000) + 1000)}`,
    dealership_location: "VIP Motors IN",
    confirmDuplicate: true,
  });
  const customer = res.data?.customer;
  if (customer?.id) seeded.customerIds.push(customer.id);
  if (customer?.contact_id) seeded.contactIds.push(customer.contact_id);
  return { res, customer };
}

async function createDeal(cookie, customerId, body) {
  const res = await req(cookie, `/api/customers/${customerId}/deal-numbers`, "POST", body);
  if (res.data?.dealNumber?.id) seeded.dealIds.push(res.data.dealNumber.id);
  return res;
}

async function createVehicle(cookie, payload) {
  const res = await req(cookie, "/api/vehicles", "POST", payload);
  if (res.data?.vehicle?.id) seeded.vehicleIds.push(res.data.vehicle.id);
  return res;
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const safeDelete = async (sql, params = []) => {
      await client.query("SAVEPOINT sp");
      try {
        await client.query(sql, params);
        await client.query("RELEASE SAVEPOINT sp");
      } catch {
        await client.query("ROLLBACK TO SAVEPOINT sp");
      }
    };
    if (seeded.vehicleIds.length) {
      for (const table of [
        "title_movements", "title_exceptions", "title_transaction_events", "title_completions",
        "title_bmv_submissions", "employee_title_earnings", "customer_transfers",
        "expenses", "customer_vehicles", "title_transactions", "title_records", "deals",
      ]) {
        await safeDelete(`DELETE FROM ${table} WHERE vehicle_id = ANY($1::uuid[])`, [seeded.vehicleIds]);
      }
      await safeDelete("DELETE FROM attachments WHERE entity_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await safeDelete("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [seeded.vehicleIds]);
    }
    if (seeded.customerIds.length) {
      await client.query("DELETE FROM deals WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customer_deal_numbers WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customer_activities WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customer_vehicles WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customerIds]);
    }
    if (seeded.contactIds.length) {
      await client.query("DELETE FROM contact_activities WHERE contact_id = ANY($1::uuid[])", [seeded.contactIds]);
      await client.query("DELETE FROM contact_roles WHERE contact_id = ANY($1::uuid[])", [seeded.contactIds]);
      await client.query("DELETE FROM contacts WHERE id = ANY($1::uuid[])", [seeded.contactIds]);
    }
    await client.query("COMMIT");
    console.log("Cleanup complete.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Cleanup error:", error.message);
  } finally {
    client.release();
  }
}

async function main() {
  const suffix = `${Date.now()}`.slice(-7);
  const admin = await login(ADMIN_EMAIL);
  const staff = await login(STAFF_EMAIL);
  check("Admin and vehicle-editing staff can sign in", admin.status === 200 && Boolean(admin.cookie) && staff.status === 200 && Boolean(staff.cookie), `${admin.status}/${staff.status}`);

  const locations = (await pool.query("SELECT id, name FROM locations WHERE active = true ORDER BY name LIMIT 2")).rows;
  const locA = locations[0];
  const locB = locations[1] ?? locations[0];
  check("Dealership locations exist for QA", Boolean(locA?.id));

  // 1. Customer with one deal.
  const { customer: customerA } = await createCustomer(admin.cookie, "A");
  const { customer: customerB } = await createCustomer(admin.cookie, "B");
  const { customer: customerC } = await createCustomer(admin.cookie, "C");
  check("QA customers created", Boolean(customerA?.id && customerB?.id && customerC?.id));
  const dealA1Res = await createDeal(admin.cookie, customerA.id, {
    deal_number: `VD-${suffix}-A1`, dealership_location_id: locA.id, deal_date: "2026-12-01", notes: "QA A1",
  });
  const dealA1 = dealA1Res.data?.dealNumber;
  check("1a. Customer can have one authoritative deal record", dealA1Res.status === 201 && Boolean(dealA1?.id) && dealA1?.deal_number === `VD-${suffix}-A1`, `${dealA1Res.status} ${JSON.stringify(dealA1Res.data)}`);
  const v1Res = await createVehicle(admin.cookie, vehiclePayload({
    model: "OneDeal", customer_id: customerA.id, deal_id: dealA1.id, deal_number: dealA1.deal_number,
    dealership_location: locA.name, vehicle_location: locA.name,
  }));
  const v1Id = v1Res.data?.vehicle?.id;
  const v1Row = v1Id ? await one("SELECT id, customer_id, deal_id, deal_number FROM vehicles WHERE id = $1", [v1Id]) : null;
  check("1b. Customer's single deal loads and links by deal record ID", v1Res.status === 201 && v1Row?.deal_id === dealA1.id && v1Row?.deal_number === dealA1.deal_number && v1Row?.customer_id === customerA.id, `${v1Res.status} ${JSON.stringify(v1Res.data)} ${JSON.stringify(v1Row)}`);
  const formWithCustomer = await req(admin.cookie, `/vehicles/new?customerId=${customerA.id}`);
  const order = ["id=\"customer\"", "data-deal-selector", "Deal number (optional)", "id=\"dealership_location\"", "id=\"vehicle_location\"", "id=\"status\"", "id=\"vin\""].map((needle) => formWithCustomer.text.indexOf(needle));
  check("1c. Vehicle form orders Customer, Deal Number, Dealership, Vehicle Location, Vehicle Status before remaining details", formWithCustomer.status === 200 && order.every((idx) => idx >= 0) && order.every((idx, i) => i === 0 || idx > order[i - 1]), `order=${JSON.stringify(order)}`);
  check("1d. Vehicle form uses one intelligent deal selector without manual deal number field", formWithCustomer.text.includes("data-deal-selector") && !formWithCustomer.text.includes("id=\"deal_number\""), "selector");

  // 2. Customer with multiple deals.
  const dealA2Res = await createDeal(admin.cookie, customerA.id, {
    deal_number: `VD-${suffix}-A2`, dealership_location_id: locA.id, deal_date: "2026-12-02",
  });
  const dealA2 = dealA2Res.data?.dealNumber;
  const listA = await req(admin.cookie, `/api/deals?customerId=${customerA.id}&limit=100`);
  const listNumbers = (listA.data?.deals ?? []).map((d) => d.deal_number);
  check("2a. Customer with multiple deals returns all eligible deals with dealership and date", dealA2Res.status === 201 && listA.status === 200 && listNumbers.includes(dealA1.deal_number) && listNumbers.includes(dealA2.deal_number) && (listA.data?.deals ?? []).every((d) => "dealership_location" in d && "deal_date" in d), `${listA.status} ${JSON.stringify(listNumbers)}`);
  const v2Res = await createVehicle(admin.cookie, vehiclePayload({
    model: "MultiDeal", customer_id: customerA.id, deal_id: dealA2.id, deal_number: dealA2.deal_number,
    dealership_location: locA.name, vehicle_location: locA.name,
  }));
  const v2Id = v2Res.data?.vehicle?.id;
  check("2b. Employee can select the correct deal when multiple exist", v2Res.status === 201 && (await one("SELECT deal_id FROM vehicles WHERE id = $1", [v2Id]))?.deal_id === dealA2.id, `${v2Res.status}`);

  // 3. Customer with no deals.
  const listC = await req(admin.cookie, `/api/deals?customerId=${customerC.id}`);
  const newVehicleForC = await req(admin.cookie, `/vehicles/new?customerId=${customerC.id}`);
  check("3. Customer with no deals has an empty deal list and form exposes Create New Deal Number", listC.status === 200 && (listC.data?.deals ?? []).length === 0 && newVehicleForC.status === 200 && newVehicleForC.text.includes("Create New Deal Number") && newVehicleForC.text.includes("data-deal-selector"), `${listC.status} deals=${listC.data?.deals?.length}`);

  // 4. Creating a deal from the vehicle form (staff with vehicle edit/create permission).
  const staffDealRes = await req(staff.cookie, "/api/deals", "POST", {
    customer_id: customerC.id,
    deal_number: `VD-${suffix}-C1`,
    dealership_location_id: locA.id,
    deal_date: "2026-12-03",
    notes: "Created from vehicle form QA",
  });
  const dealC1 = staffDealRes.data?.dealNumber;
  if (dealC1?.id) seeded.dealIds.push(dealC1.id);
  const profileC = await req(admin.cookie, `/api/customers/${customerC.id}`);
  check("4a. Creating a deal from the vehicle form writes one centralized deal record and immediately appears on Customer Profile", staffDealRes.status === 201 && Boolean(dealC1?.id) && (profileC.data?.dealNumbers ?? []).some((d) => d.id === dealC1.id && d.deal_number === `VD-${suffix}-C1` && d.notes === "Created from vehicle form QA"), `${staffDealRes.status} ${JSON.stringify(staffDealRes.data)}`);
  const v3Res = await createVehicle(staff.cookie, vehiclePayload({
    model: "NoDealFlow", customer_id: customerC.id, deal_id: dealC1.id, deal_number: dealC1.deal_number,
    dealership_location: locA.name, vehicle_location: locA.name,
  }));
  const v3Id = v3Res.data?.vehicle?.id;
  const v3Row = v3Id ? await one("SELECT customer_id, deal_id, deal_number FROM vehicles WHERE id = $1", [v3Id]) : null;
  const profileC2 = await req(admin.cookie, `/api/customers/${customerC.id}`);
  const profileCVehicle = (profileC2.data?.vehicles ?? []).find((v) => v.id === v3Id);
  check("4b. New deal associates with customer and vehicle and stays visible on Customer Profile", v3Res.status === 201 && v3Row?.deal_id === dealC1.id && v3Row?.deal_number === dealC1.deal_number && profileCVehicle?.deal_number === dealC1.deal_number && (profileC2.data?.dealNumbers ?? []).find((d) => d.id === dealC1.id)?.vehicle_id === v3Id, `${v3Res.status} ${JSON.stringify(v3Row)}`);

  // 5. Saving a vehicle with an existing deal.
  const v1Full = await one("SELECT vin, year::text AS year, make, trim, body_style, exterior_color, status, notes FROM vehicles WHERE id = $1", [v1Id]);
  const v1PatchSame = await req(admin.cookie, `/api/vehicles/${v1Id}`, "PATCH", {
    ...v1Full,
    model: "OneDealEdited", customer_id: customerA.id, deal_id: dealA1.id, deal_number: dealA1.deal_number,
    dealership_location: locA.name, vehicle_location: locA.name,
  });
  const v1AfterEdit = await one("SELECT deal_id, deal_number, model FROM vehicles WHERE id = $1", [v1Id]);
  const titleRowV1 = await one("SELECT deal_number FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL", [v1Id]);
  check("5. Saving an existing vehicle with its existing deal keeps the same deal record ID and syncs title record", v1PatchSame.status === 200 && v1AfterEdit?.deal_id === dealA1.id && v1AfterEdit?.deal_number === dealA1.deal_number && v1AfterEdit?.model === "OneDealEdited" && titleRowV1?.deal_number === dealA1.deal_number, `${v1PatchSame.status} ${JSON.stringify(v1AfterEdit)}`);

  // 6. Changing a vehicle's customer and changing a vehicle's deal.
  const dealB1Res = await createDeal(admin.cookie, customerB.id, {
    deal_number: `VD-${suffix}-B1`, dealership_location_id: locB.id, deal_date: "2026-12-04",
  });
  const dealB1 = dealB1Res.data?.dealNumber;
  const v1Vin = await one("SELECT vin, year::text AS year, make, trim, body_style, exterior_color, status, notes FROM vehicles WHERE id = $1", [v1Id]);
  const mismatchChange = await req(admin.cookie, `/api/vehicles/${v1Id}`, "PATCH", {
    ...v1Vin, model: "Mismatch", customer_id: customerB.id, deal_id: dealA1.id, deal_number: dealA1.deal_number,
    dealership_location: locA.name, vehicle_location: locA.name,
  });
  check("6a. Changing customer does not silently transfer a deal that belongs to the old customer", mismatchChange.status === 409 && Boolean(mismatchChange.data?.fields?.deal_id), `${mismatchChange.status} ${JSON.stringify(mismatchChange.data)}`);
  const clearOldDeal = await req(admin.cookie, `/api/vehicles/${v1Id}`, "PATCH", {
    ...v1Vin, model: "CustomerChanged", customer_id: customerB.id, deal_id: null, deal_number: "",
    confirm_deal_change: true, dealership_location: locA.name, vehicle_location: locA.name,
  });
  const v1AfterCustomer = await one("SELECT customer_id, deal_id, deal_number FROM vehicles WHERE id = $1", [v1Id]);
  const dealA1Still = await one("SELECT id, customer_id FROM deals WHERE id = $1", [dealA1.id]);
  check("6b. Old deal must be explicitly cleared and is preserved on the original customer", clearOldDeal.status === 200 && v1AfterCustomer?.customer_id === customerB.id && v1AfterCustomer?.deal_id === null && dealA1Still?.customer_id === customerA.id, `${clearOldDeal.status} ${JSON.stringify(v1AfterCustomer)}`);

  const v2VinRow = await one("SELECT vin, year::text AS year, make, trim, body_style, exterior_color, status, notes FROM vehicles WHERE id = $1", [v2Id]);
  const changeWithoutConfirm = await req(admin.cookie, `/api/vehicles/${v2Id}`, "PATCH", {
    ...v2VinRow, model: "MultiDeal", customer_id: customerB.id, deal_id: dealB1.id, deal_number: dealB1.deal_number,
    dealership_location: locA.name, vehicle_location: locA.name,
  });
  check("7a. Changing to a different deal requires explicit confirmation", changeWithoutConfirm.status === 409 && Boolean(changeWithoutConfirm.data?.fields?.deal_id), `${changeWithoutConfirm.status} ${JSON.stringify(changeWithoutConfirm.data)}`);

  const changeWithConfirm = await req(admin.cookie, `/api/vehicles/${v2Id}`, "PATCH", {
    ...v2VinRow, model: "MultiDeal", customer_id: customerB.id, deal_id: dealB1.id, deal_number: dealB1.deal_number,
    confirm_deal_change: true, dealership_location: locA.name, vehicle_location: locA.name,
  });
  const v2AfterChange = await one("SELECT customer_id, deal_id, deal_number FROM vehicles WHERE id = $1", [v2Id]);
  const dealA2Still = await one("SELECT id, customer_id FROM deals WHERE id = $1", [dealA2.id]);
  check("7b. Confirmed deal and customer change links the new deal and preserves the old deal record", changeWithConfirm.status === 200 && v2AfterChange?.customer_id === customerB.id && v2AfterChange?.deal_id === dealB1.id && v2AfterChange?.deal_number === dealB1.deal_number && dealA2Still?.customer_id === customerA.id, `${changeWithConfirm.status} ${JSON.stringify(v2AfterChange)}`);

  // 8. Clearing a deal association.
  const dealA3Res = await createDeal(admin.cookie, customerA.id, {
    deal_number: `VD-${suffix}-A3`, dealership_location_id: locA.id, deal_date: "2026-12-05",
  });
  const dealA3 = dealA3Res.data?.dealNumber;
  const v4Res = await createVehicle(admin.cookie, vehiclePayload({
    model: "ClearDeal", customer_id: customerA.id, deal_id: dealA3.id, deal_number: dealA3.deal_number,
    dealership_location: locA.name, vehicle_location: locA.name,
  }));
  const v4Id = v4Res.data?.vehicle?.id;
  const v4Row = await one("SELECT vin, year::text AS year, make, trim, body_style, exterior_color, status, notes, customer_id FROM vehicles WHERE id = $1", [v4Id]);
  const clearDeal = await req(admin.cookie, `/api/vehicles/${v4Id}`, "PATCH", {
    ...v4Row, model: "ClearDeal", deal_id: null, deal_number: "", confirm_deal_change: true,
    dealership_location: locA.name, vehicle_location: locA.name,
  });
  const v4After = await one("SELECT deal_id, deal_number FROM vehicles WHERE id = $1", [v4Id]);
  const dealA3Still = await one("SELECT id FROM deals WHERE id = $1 AND customer_id = $2", [dealA3.id, customerA.id]);
  const titleV4 = await one("SELECT deal_number FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL", [v4Id]);
  check("8. Deal association can be explicitly cleared while the customer's deal record is preserved", clearDeal.status === 200 && v4After?.deal_id === null && v4After?.deal_number === null && Boolean(dealA3Still?.id) && titleV4?.deal_number === null, `${clearDeal.status} ${JSON.stringify(v4After)}`);

  // 9. Inventory vehicle without a customer.
  const dealsBeforeInventory = Number((await one("SELECT COUNT(*)::int AS n FROM deals")).n);
  const v5Res = await createVehicle(admin.cookie, vehiclePayload({
    model: "InventoryOnly", dealership_location: locA.name, vehicle_location: locA.name,
  }));
  const v5Id = v5Res.data?.vehicle?.id;
  const v5Row = v5Id ? await one("SELECT customer_id, deal_id, deal_number FROM vehicles WHERE id = $1", [v5Id]) : null;
  const dealsAfterInventory = Number((await one("SELECT COUNT(*)::int AS n FROM deals")).n);
  check("9a. Inventory vehicle saves without a customer, deal record or invented association", v5Res.status === 201 && v5Row?.customer_id === null && v5Row?.deal_id === null && v5Row?.deal_number === null && dealsAfterInventory === dealsBeforeInventory, `${v5Res.status} ${JSON.stringify(v5Row)}`);
  const v5Vin = v5Row ? await one("SELECT vin, year::text AS year, make, trim, body_style, exterior_color, status, notes FROM vehicles WHERE id = $1", [v5Id]) : null;
  const linkLater = await req(admin.cookie, `/api/vehicles/${v5Id}`, "PATCH", {
    ...v5Vin, model: "InventoryOnly", customer_id: customerA.id, deal_id: dealA1.id, deal_number: dealA1.deal_number,
    dealership_location: locA.name, vehicle_location: locA.name,
  });
  const v5After = await one("SELECT customer_id, deal_id, deal_number FROM vehicles WHERE id = $1", [v5Id]);
  check("9b. Inventory vehicle can be linked to a customer and existing deal later", linkLater.status === 200 && v5After?.customer_id === customerA.id && v5After?.deal_id === dealA1.id, `${linkLater.status} ${JSON.stringify(v5After)}`);

  // 10. Editing existing vehicle records preserves deal association.
  const v3VinRow = await one("SELECT vin, year::text AS year, make, trim, body_style, exterior_color, status, notes FROM vehicles WHERE id = $1", [v3Id]);
  const editV3 = await req(admin.cookie, `/api/vehicles/${v3Id}`, "PATCH", {
    ...v3VinRow, model: "EditedExisting", notes: "QA edit existing vehicle",
    customer_id: customerC.id, deal_id: dealC1.id, deal_number: dealC1.deal_number,
    dealership_location: locA.name, vehicle_location: locA.name,
  });
  const v3AfterEdit = await one("SELECT deal_id, deal_number, model, notes FROM vehicles WHERE id = $1", [v3Id]);
  check("10. Editing an existing vehicle keeps its deal association and updates vehicle details", editV3.status === 200 && v3AfterEdit?.deal_id === dealC1.id && v3AfterEdit?.deal_number === dealC1.deal_number && v3AfterEdit?.model === "EditedExisting", `${editV3.status} ${JSON.stringify(v3AfterEdit)}`);

  // 11. Customer profile synchronization across modules.
  const profileA = await req(admin.cookie, `/api/customers/${customerA.id}`);
  const profileADealNumbers = (profileA.data?.dealNumbers ?? []).map((d) => d.deal_number);
  const profileAV5 = (profileA.data?.vehicles ?? []).find((v) => v.id === v5Id);
  const profilePage = await req(admin.cookie, `/customers/${customerA.id}?tab=deals`);
  const vehiclePageV5 = await req(admin.cookie, `/vehicles/${v5Id}`);
  const searchByDeal = await req(admin.cookie, `/api/search?q=${encodeURIComponent(dealA1.deal_number)}`);
  const vehicleGroup = (searchByDeal.data?.groups ?? []).find((g) => g.key === "vehicles");
  const customerGroup = (searchByDeal.data?.groups ?? []).find((g) => g.key === "customers");
  check("11a. Customer Profile Deal Numbers show all authoritative deals", profileA.status === 200 && [dealA1.deal_number, dealA2.deal_number, dealA3.deal_number].every((n) => profileADealNumbers.includes(n)), JSON.stringify(profileADealNumbers));
  check("11b. Customer Vehicle List shows the same deal number as Vehicle Details", Boolean(profileAV5) && profileAV5?.deal_number === dealA1.deal_number && vehiclePageV5.status === 200 && vehiclePageV5.text.includes(dealA1.deal_number), `profile=${profileAV5?.deal_number}`);
  check("11c. Customer profile page and Global Search show the same deal relationship", profilePage.status === 200 && profilePage.text.includes(dealA1.deal_number) && searchByDeal.status === 200 && (customerGroup?.results ?? []).some((r) => r.href === `/customers/${customerA.id}`) && (vehicleGroup?.results ?? []).some((r) => r.href === `/vehicles/${v5Id}` && (r.subtitle || "").includes(dealA1.deal_number)), JSON.stringify(vehicleGroup));

  // 12. Title transaction deal association.
  const titleV3 = await one("SELECT deal_number FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL", [v3Id]);
  const today = new Date().toISOString().slice(0, 10);
  const txCreate = await req(admin.cookie, `/api/vehicles/${v3Id}/transactions`, "POST", {
    transaction_type: "title_received", transaction_date: today, notes: "QA deal association transaction",
  });
  const titlePageV3 = await req(admin.cookie, `/vehicles/${v3Id}`);
  check("12. Title Transaction Workspace uses the same authoritative deal number as Vehicle Details", titleV3?.deal_number === dealC1.deal_number && txCreate.status === 201 && titlePageV3.status === 200 && titlePageV3.text.includes(dealC1.deal_number), `title=${titleV3?.deal_number} tx=${txCreate.status}`);

  // 13. Preventing duplicate deal records.
  const dealsBeforeDup = Number((await one("SELECT COUNT(*)::int AS n FROM deals")).n);
  const dupOther = await req(admin.cookie, "/api/deals", "POST", {
    customer_id: customerB.id, deal_number: `  ${dealA1.deal_number.toLowerCase()}  `, dealership_location_id: locA.id,
  });
  const dupSame = await req(admin.cookie, "/api/deals", "POST", {
    customer_id: customerA.id, deal_number: dealA1.deal_number, dealership_location_id: locB.id,
  });
  const dealsAfterDup = Number((await one("SELECT COUNT(*)::int AS n FROM deals")).n);
  check("13. Duplicate deal numbers are rejected and no duplicate deal row is created", dupOther.status === 409 && dupSame.status === 409 && dealsAfterDup === dealsBeforeDup, `${dupOther.status}/${dupSame.status} count=${dealsBeforeDup}->${dealsAfterDup}`);

  // 14. Preserving existing relationships and safe migration structures.
  const preserved = await pool.query(
    "SELECT id, customer_id FROM deals WHERE id = ANY($1::uuid[]) ORDER BY id",
    [[dealA1.id, dealA2.id, dealA3.id]],
  );
  const conflictTable = await one("SELECT to_regclass('public.deal_migration_conflicts') AS name");
  const legacyTable = await one("SELECT to_regclass('public.customer_deal_numbers') AS name");
  check("14. Previously linked deal rows remain intact after customer/deal changes and migration review structures exist", preserved.rows.length === 3 && preserved.rows.every((r) => r.customer_id === customerA.id) && Boolean(conflictTable?.name) && Boolean(legacyTable?.name), JSON.stringify(preserved.rows));

  // 15. Employee permission enforcement.
  const unauthDeal = await req("", "/api/deals", "POST", { customer_id: customerC.id, deal_number: `UNAUTH-${suffix}` });
  const staffProfileDeal = await req(staff.cookie, `/api/customers/${customerC.id}/deal-numbers`, "POST", {
    deal_number: `STAFF-PROFILE-${suffix}`,
  });
  const staffDealsRead = await req(staff.cookie, `/api/deals?customerId=${customerA.id}`);
  check("15. Deal creation requires vehicle/customer permission; staff cannot edit profile deals without customers:edit", unauthDeal.status === 401 && staffProfileDeal.status === 403 && staffDealRes.status === 201 && staffDealsRead.status === 200, `unauth=${unauthDeal.status} profile=${staffProfileDeal.status} vehicleDeal=${staffDealRes.status} read=${staffDealsRead.status}`);
}

try {
  await main();
} catch (error) {
  console.error("FATAL", error);
  failures.push(`Fatal: ${error.message}`);
} finally {
  await cleanup();
  await pool.end();
  console.log(`\n${passed}/${passed + failures.length} vehicle deal integration checks passed`);
  if (failures.length) {
    console.log("FAILED:");
    for (const failure of failures) console.log(` - ${failure}`);
    process.exitCode = 1;
  }
}
