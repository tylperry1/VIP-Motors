/**
 * Data visibility and duplicate recovery QA.
 *
 * Run only against a local or QA database. Never run this cleanup script on
 * production. It creates isolated fixtures with a unique suffix, verifies that
 * existing VINs and customers stay visible and searchable, verifies duplicate
 * checks return the existing record ID without creating a second row, verifies
 * records without optional relationships stay visible, and verifies location
 * view filters do not block authorized detail pages. Fixtures are removed at
 * the end and baseline counts must match.
 *
 * Requires the app on BASE_URL and a migrated PostgreSQL DATABASE_URL.
 */
import { randomBytes } from "node:crypto";
import pg from "pg";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3000";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const results = [];
const seeded = {
  vehicleIds: [],
  customerIds: [],
  contactIds: [],
  locationIds: [],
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

async function one(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows[0];
}

async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Login failed: ${JSON.stringify(data)}`);
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  if (!cookie) throw new Error("Login returned no session cookie.");
  return cookie;
}

async function request(cookie, method, route, body) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE_URL}${route}`, {
    method,
    headers,
    body: payload,
    redirect: "manual",
    cache: "no-store",
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return { status: response.status, data: await response.json().catch(() => null) };
  }
  return { status: response.status, data: await response.text() };
}

const get = (cookie, route) => request(cookie, "GET", route);
const post = (cookie, route, body) => request(cookie, "POST", route, body);

function withLocation(cookie, locationId) {
  return `${cookie}; vip_location_filter=${encodeURIComponent(locationId)}`;
}

function randomVin() {
  return `1${randomBytes(9).toString("hex").toUpperCase().slice(0, 16)}`;
}

async function snapshotCounts() {
  return one(`SELECT
    (SELECT COUNT(*)::int FROM vehicles) AS vehicles,
    (SELECT COUNT(*)::int FROM vehicles WHERE deleted_at IS NULL) AS active_vehicles,
    (SELECT COUNT(*)::int FROM customers) AS customers,
    (SELECT COUNT(*)::int FROM contacts) AS contacts,
    (SELECT COUNT(*)::int FROM title_records) AS title_records,
    (SELECT COUNT(*)::int FROM title_transactions) AS title_transactions,
    (SELECT COUNT(*)::int FROM customer_vehicles) AS customer_vehicles,
    (SELECT COUNT(*)::int FROM employee_title_earnings) AS earnings,
    (SELECT COUNT(*)::int FROM employee_payments) AS payments,
    (SELECT COUNT(*)::int FROM payment_allocations) AS payment_allocations,
    (SELECT COUNT(*)::int FROM weekly_earnings_snapshots) AS snapshots,
    (SELECT COUNT(*)::int FROM schema_migrations) AS migrations`);
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    if (seeded.vehicleIds.length) {
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM customer_vehicles WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM customer_activities WHERE metadata->>'vehicleId' = ANY($1::text[])", [
        seeded.vehicleIds,
      ]);
      await client.query("DELETE FROM attachments WHERE entity_type = 'vehicle' AND entity_id = ANY($1::uuid[])", [
        seeded.vehicleIds,
      ]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [seeded.vehicleIds]);
    }
    if (seeded.customerIds.length) {
      await client.query("DELETE FROM customer_activities WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customer_vehicles WHERE customer_id = ANY($1::uuid[])", [seeded.customerIds]);
      await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customerIds]);
    }
    if (seeded.contactIds.length) {
      await client.query("DELETE FROM contact_activities WHERE contact_id = ANY($1::uuid[])", [seeded.contactIds]);
      await client.query("DELETE FROM contact_roles WHERE contact_id = ANY($1::uuid[])", [seeded.contactIds]);
      await client.query("DELETE FROM contacts WHERE id = ANY($1::uuid[])", [seeded.contactIds]);
    }
    if (seeded.locationIds.length) {
      await client.query("DELETE FROM locations WHERE id = ANY($1::uuid[])", [seeded.locationIds]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup warning:", error.message);
  } finally {
    client.release();
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  const before = await snapshotCounts();

  const cookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  must("Admin login works", Boolean(cookie));
  const admin = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  must("Admin user exists", Boolean(admin?.id));

  const locations = (
    await pool.query(
      "SELECT id, name FROM locations WHERE active = true AND is_dealership = true ORDER BY lower(name) LIMIT 2",
    )
  ).rows;
  if (locations.length === 0) {
    const inserted = await one(
      "INSERT INTO locations (name, active, is_dealership) VALUES ($1, true, true) RETURNING id, name",
      [`QA Visibility ${Date.now()}`],
    );
    seeded.locationIds.push(inserted.id);
    locations.push(inserted);
  }
  if (locations.length === 1) {
    const inserted = await one(
      "INSERT INTO locations (name, active, is_dealership) VALUES ($1, true, true) RETURNING id, name",
      [`QA Visibility B ${Date.now()}`],
    );
    seeded.locationIds.push(inserted.id);
    locations.push(inserted);
  }
  const locationA = locations[0];
  const locationB = locations[1];
  must("Two dealership locations are available for the view-filter check", Boolean(locationA?.id && locationB?.id));

  const suffix = Date.now().toString(36).toUpperCase();
  const vin = randomVin();
  const orphanVin = randomVin();
  const firstName = "QA";
  const lastName = `Visibility ${suffix}`;
  const phone = `513555${String(Date.now()).slice(-4)}`;
  const email = `qa.visibility.${suffix.toLowerCase()}@example.test`;

  // ---------------------------------------------------------------- existing vehicle flow
  const createdVehicle = await post(cookie, "/api/vehicles", {
    vin,
    year: "2020",
    make: "QA",
    model: "Visibility",
    deal_number: `QA-${suffix}`,
    customer_id: null,
    dealership_location: locationA.name,
    vehicle_location: locationA.name,
    status: "in_inventory",
    notes: "QA data visibility fixture",
  });
  must(
    "Fixture vehicle is created",
    createdVehicle.status === 201 && Boolean(createdVehicle.data?.vehicle?.id),
    `${createdVehicle.status} ${JSON.stringify(createdVehicle.data)}`,
  );
  const vehicleId = createdVehicle.data.vehicle.id;
  seeded.vehicleIds.push(vehicleId);

  const vehicleSearch = await get(cookie, `/api/vehicles?search=${encodeURIComponent(vin)}`);
  check(
    "Existing VIN remains searchable",
    vehicleSearch.status === 200 && vehicleSearch.data?.vehicles?.some((row) => row.id === vehicleId),
    JSON.stringify(vehicleSearch.data).slice(0, 300),
  );

  const duplicateVehicle = await post(cookie, "/api/vehicles", {
    vin,
    year: "2020",
    make: "QA",
    model: "Visibility Duplicate",
    dealership_location: locationA.name,
    vehicle_location: locationA.name,
    status: "in_inventory",
  });
  check(
    "Duplicate VIN returns the existing vehicle ID",
    duplicateVehicle.status === 409 &&
      duplicateVehicle.data?.existingVehicle?.id === vehicleId &&
      duplicateVehicle.data?.existingVehicle?.dealership_location === locationA.name &&
      duplicateVehicle.data?.existingVehicle?.title_status === "waiting_to_receive",
    `${duplicateVehicle.status} ${JSON.stringify(duplicateVehicle.data)}`,
  );
  check(
    "Duplicate VIN response includes active title transaction count",
    typeof duplicateVehicle.data?.existingVehicle?.active_title_transactions === "number",
    JSON.stringify(duplicateVehicle.data?.existingVehicle),
  );
  check(
    "Duplicate VIN does not create a second vehicle row",
    (await one("SELECT COUNT(*)::int AS count FROM vehicles WHERE upper(vin) = upper($1)", [vin])).count === 1,
  );

  // A title transaction stays accessible even when a different global view filter is set.
  const transactionCreate = await post(cookie, `/api/vehicles/${vehicleId}/transactions`, {
    transaction_type: "title_received",
    transaction_date: "2026-12-18",
    notes: "QA data visibility transaction",
  });
  must(
    "Fixture title transaction is recorded",
    transactionCreate.status === 201 && Boolean(transactionCreate.data?.transaction?.id),
    `${transactionCreate.status} ${JSON.stringify(transactionCreate.data)}`,
  );
  const transactionRead = await get(withLocation(cookie, locationB.id), `/api/vehicles/${vehicleId}/transactions`);
  check(
    "Existing title transaction stays accessible under another location view filter",
    transactionRead.status === 200 &&
      transactionRead.data?.transactions?.some((row) => row.id === transactionCreate.data.transaction.id),
    `${transactionRead.status} ${JSON.stringify(transactionRead.data).slice(0, 300)}`,
  );
  const vehicleDetail = await get(withLocation(cookie, locationB.id), `/vehicles/${vehicleId}`);
  check(
    "Vehicle detail opens even when the global view filter points to another location",
    vehicleDetail.status === 200 && String(vehicleDetail.data).includes(vin),
    `${vehicleDetail.status}`,
  );

  // ---------------------------------------------------------------- missing optional relationship
  const orphan = await one(
    `INSERT INTO vehicles
       (vin, year, make, model, dealership_location, vehicle_location,
        dealership_location_id, vehicle_location_id, status, notes, created_by, customer_id)
     VALUES ($1, 2018, 'QA', 'Orphan', $2, $2, $3, $3, 'in_inventory', 'QA missing title fixture', $4, NULL)
     RETURNING id`,
    [orphanVin, locationA.name, locationA.id, admin.id],
  );
  seeded.vehicleIds.push(orphan.id);

  const orphanSearch = await get(cookie, `/api/vehicles?search=${encodeURIComponent(orphanVin)}`);
  check(
    "Vehicle without a title record remains searchable",
    orphanSearch.status === 200 && orphanSearch.data?.vehicles?.some((row) => row.id === orphan.id),
    JSON.stringify(orphanSearch.data).slice(0, 300),
  );
  const orphanOptions = await get(cookie, `/api/vehicles?options=1&search=${encodeURIComponent(orphanVin)}`);
  check(
    "Vehicle without a title record stays in vehicle picker options",
    orphanOptions.status === 200 && orphanOptions.data?.options?.some((row) => row.id === orphan.id),
    JSON.stringify(orphanOptions.data).slice(0, 300),
  );
  const orphanDetail = await get(cookie, `/vehicles/${orphan.id}`);
  check(
    "Vehicle without a title record opens instead of returning 404",
    orphanDetail.status === 200 &&
      String(orphanDetail.data).includes(orphanVin) &&
      String(orphanDetail.data).includes("No title record"),
    `${orphanDetail.status}`,
  );
  const orphanDuplicate = await post(cookie, "/api/vehicles", {
    vin: orphanVin,
    year: "2018",
    make: "QA",
    model: "Orphan",
    dealership_location: locationA.name,
    vehicle_location: locationA.name,
    status: "in_inventory",
  });
  check(
    "Duplicate check finds a vehicle that has no title record",
    orphanDuplicate.status === 409 && orphanDuplicate.data?.existingVehicle?.id === orphan.id,
    `${orphanDuplicate.status} ${JSON.stringify(orphanDuplicate.data)}`,
  );

  const activeVehicleCount = (await one("SELECT COUNT(*)::int AS count FROM vehicles WHERE deleted_at IS NULL")).count;
  const vehicleList = await get(cookie, "/api/vehicles");
  check(
    "All Locations vehicle list matches all active database vehicles",
    vehicleList.status === 200 && vehicleList.data?.total === activeVehicleCount,
    `api=${vehicleList.data?.total} db=${activeVehicleCount}`,
  );

  // ---------------------------------------------------------------- existing customer flow
  const createdCustomer = await post(cookie, "/api/customers", {
    first_name: firstName,
    last_name: lastName,
    phone,
    email,
    dealership_location: locationA.name,
  });
  must(
    "Fixture customer is created",
    createdCustomer.status === 201 && Boolean(createdCustomer.data?.customer?.id),
    `${createdCustomer.status} ${JSON.stringify(createdCustomer.data)}`,
  );
  const customer = createdCustomer.data.customer;
  seeded.customerIds.push(customer.id);
  if (customer.contact_id) seeded.contactIds.push(customer.contact_id);

  const customerSearch = await get(cookie, `/api/customers?search=${encodeURIComponent(lastName)}`);
  check(
    "Existing customer remains searchable",
    customerSearch.status === 200 && customerSearch.data?.customers?.some((row) => row.id === customer.id),
    JSON.stringify(customerSearch.data).slice(0, 300),
  );

  const duplicateCustomer = await post(cookie, "/api/customers", {
    first_name: firstName,
    last_name: lastName,
    phone,
    email,
    dealership_location: locationA.name,
  });
  check(
    "Duplicate customer check returns the existing customer ID",
    duplicateCustomer.status === 409 &&
      duplicateCustomer.data?.duplicates?.some((match) => match.customer_id === customer.id),
    `${duplicateCustomer.status} ${JSON.stringify(duplicateCustomer.data)}`,
  );
  check(
    "Duplicate customer check does not create another customer",
    (await one("SELECT COUNT(*)::int AS count FROM customers WHERE contact_id = $1", [customer.contact_id])).count === 1,
  );

  const archive = await post(cookie, `/api/customers/${customer.id}/archive`, { archived: true });
  must(
    "Fixture customer is archived",
    archive.status === 200 && Boolean(archive.data?.customer?.archived_at),
    `${archive.status} ${JSON.stringify(archive.data)}`,
  );

  const archivedSearch = await get(cookie, `/api/customers?status=archived&search=${encodeURIComponent(lastName)}`);
  check(
    "Archived customer is visible in the archived view",
    archivedSearch.status === 200 && archivedSearch.data?.customers?.some((row) => row.id === customer.id),
    JSON.stringify(archivedSearch.data).slice(0, 300),
  );
  const allSearch = await get(cookie, `/api/customers?status=all&search=${encodeURIComponent(lastName)}`);
  check(
    "Archived customer is searchable in the all-customers view",
    allSearch.status === 200 && allSearch.data?.customers?.some((row) => row.id === customer.id),
    JSON.stringify(allSearch.data).slice(0, 300),
  );
  const archivedDuplicate = await post(cookie, "/api/customers", {
    first_name: firstName,
    last_name: lastName,
    phone,
    email,
    dealership_location: locationA.name,
  });
  check(
    "Duplicate customer warning identifies the archived existing customer",
    archivedDuplicate.status === 409 &&
      archivedDuplicate.data?.duplicates?.some(
        (match) => match.customer_id === customer.id && Boolean(match.archived_at),
      ),
    `${archivedDuplicate.status} ${JSON.stringify(archivedDuplicate.data)}`,
  );

  // Link the vehicle without a title record to the archived customer. Both the
  // customer and the vehicle must stay visible on the customer profile.
  await pool.query("UPDATE vehicles SET customer_id = $1 WHERE id = $2", [customer.id, orphan.id]);
  const customerDetail = await get(withLocation(cookie, locationB.id), `/customers/${customer.id}`);
  check(
    "Archived customer opens even when the global view filter points to another location",
    customerDetail.status === 200 && String(customerDetail.data).includes(lastName),
    `${customerDetail.status}`,
  );
  check(
    "Customer profile shows a vehicle that has no title record",
    customerDetail.status === 200 && String(customerDetail.data).includes(orphanVin),
    `${customerDetail.status}`,
  );

  // ---------------------------------------------------------------- cleanup and count comparison
  await cleanup();
  const after = await snapshotCounts();
  check(
    "Vehicle and customer counts return to baseline after cleanup",
    after.vehicles === before.vehicles && after.customers === before.customers && after.contacts === before.contacts,
    `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`,
  );
  check(
    "Historical title, earnings, payment and migration counts are unchanged",
    after.title_records === before.title_records &&
      after.title_transactions === before.title_transactions &&
      after.customer_vehicles === before.customer_vehicles &&
      after.earnings === before.earnings &&
      after.payments === before.payments &&
      after.payment_allocations === before.payment_allocations &&
      after.snapshots === before.snapshots &&
      after.migrations === before.migrations,
    `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`,
  );

  const failed = results.filter((entry) => !entry.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length > 0) {
    console.error("Failed checks:");
    for (const entry of failed) console.error(`- ${entry.name}: ${entry.detail}`);
    process.exitCode = 1;
  }
}

main()
  .catch(async (error) => {
    console.error("QA data visibility failed:", error.message);
    await cleanup().catch(() => undefined);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => undefined);
  });
