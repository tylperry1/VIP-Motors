/**
 * QA for the custody reconciliation queue, duplicate customer transfer guard,
 * global search index-backed query, and authorized team workload.
 * Requires the app on BASE_URL and the migrated QA PostgreSQL DATABASE_URL.
 * All QA records are removed at the end (or in finally on failure).
 */
import pg from "pg";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "qa@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const STAFF_EMAIL = process.env.QA_STAFF_EMAIL || "staff@vipmotors.test";
const STAFF_PASSWORD = process.env.QA_STAFF_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const suffix = Date.now().toString(36);
const results = [];
const cleanup = { vehicleIds: [], transferIds: [], customerIds: [], contactIds: [] };

function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
}

async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}

async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`Login failed for ${email}`);
  const cookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  return cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
}

async function request(cookie, method, path, body) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: payload,
    redirect: "manual",
    cache: "no-store",
  });
  const type = response.headers.get("content-type") ?? "";
  const data = type.includes("application/json") ? await response.json().catch(() => null) : await response.text();
  return { status: response.status, ok: response.ok, data };
}

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

function vinFor(index) {
  return `QAR${suffix}${index}`.toUpperCase().slice(0, 17).padEnd(17, "0");
}

async function seedVehicle(loc, userId, index, titleFields) {
  const vin = vinFor(index);
  const vehicle = await one(
    `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, created_by)
     VALUES ($1, 2021, 'QA', $2, 'in_inventory', $3, $4, $5) RETURNING id`,
    [vin, `Recon${index}${suffix}`, loc.name, loc.id, userId],
  );
  cleanup.vehicleIds.push(vehicle.id);
  const title = await one(
    `INSERT INTO title_records
       (vehicle_id, title_status, title_location, title_location_id, processing_status,
        physical_location, physical_custodian, physical_location_verified,
        physical_location_verified_at, physical_location_verified_by_name)
     VALUES ($1, 'in_house', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      vehicle.id,
      loc.name,
      loc.id,
      titleFields.processing_status ?? "awaiting_original_title",
      titleFields.physical_location ?? null,
      titleFields.physical_custodian ?? null,
      titleFields.physical_location_verified ?? false,
      titleFields.physical_location_verified ? new Date() : null,
      titleFields.physical_location_verified ? "QA Admin" : null,
    ],
  );
  return { vehicleId: vehicle.id, titleRecordId: title.id, vin };
}

async function cleanupAll() {
  // QA fixtures can include permanent BMV submission rows. Delete only this
  // run's recorded IDs with replication triggers disabled inside one transaction.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    for (const id of cleanup.transferIds) {
      for (const table of [
        "title_completion_records",
        "title_deadline_activity_history",
        "title_deadline_payment_records",
        "title_deadline_calculations",
        "title_deadline_overrides",
        "temporary_tag_records",
      ]) {
        await client.query(`DELETE FROM ${table} WHERE transfer_id = $1`, [id]);
      }
      await client.query("DELETE FROM title_transactions WHERE customer_transfer_id = $1", [id]);
      await client.query("DELETE FROM customer_transfers WHERE id = $1", [id]);
    }
    for (const id of cleanup.vehicleIds) {
      await client.query(
        "DELETE FROM title_exception_events WHERE exception_id IN (SELECT id FROM title_exceptions WHERE vehicle_id = $1)",
        [id],
      );
      for (const table of ["title_exceptions", "title_movements", "title_bmv_submissions", "title_transactions", "title_records"]) {
        await client.query(`DELETE FROM ${table} WHERE vehicle_id = $1`, [id]);
      }
      await client.query("DELETE FROM vehicles WHERE id = $1", [id]);
    }
    for (const id of cleanup.customerIds) {
      await client.query("DELETE FROM customer_notes WHERE customer_id = $1", [id]);
      await client.query("DELETE FROM customer_activities WHERE customer_id = $1", [id]);
      await client.query("DELETE FROM customers WHERE id = $1", [id]);
    }
    for (const id of cleanup.contactIds) {
      await client.query("DELETE FROM contact_roles WHERE contact_id = $1", [id]);
      await client.query("DELETE FROM contact_activities WHERE contact_id = $1", [id]);
      await client.query("DELETE FROM contacts WHERE id = $1", [id]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const staff = await login(STAFF_EMAIL, STAFF_PASSWORD);
  const adminUser = await one("SELECT id FROM users WHERE email = $1", [ADMIN_EMAIL]);
  const loc = await one("SELECT id, name FROM locations WHERE lower(name) = 'vip motors in' AND is_dealership = true");

  // Vehicle A: missing location and unknown custodian.
  const a = await seedVehicle(loc, adminUser.id, 1, {
    processing_status: "awaiting_original_title",
    physical_location: null,
    physical_custodian: null,
    physical_location_verified: false,
  });

  // Vehicle B: completed title, conflicting handoff location, BMV submission missing proof details.
  const b = await seedVehicle(loc, adminUser.id, 2, {
    processing_status: "completed",
    physical_location: loc.name,
    physical_custodian: null,
    physical_location_verified: false,
  });
  await pool.query(
    `INSERT INTO title_movements (vehicle_id, title_record_id, new_location, reason, created_by)
     VALUES ($1, $2, 'Another Dealer', 'QA reconciliation conflict', $3)`,
    [b.vehicleId, b.titleRecordId, adminUser.id],
  );
  const tx = await one(
    `INSERT INTO title_transactions (vehicle_id, transaction_type, dealership_location_id)
     VALUES ($1, 'bmv_submission', $2) RETURNING id`,
    [b.vehicleId, loc.id],
  );
  await pool.query(
    `INSERT INTO title_bmv_submissions (title_transaction_id, vehicle_id, submission_date, submission_key, bmv_status, status)
     VALUES ($1, $2, CURRENT_DATE, $3, 'submitted', 'qualifying')`,
    [tx.id, b.vehicleId, `qa-recon-${suffix}`],
  );

  // Vehicle C: clean, verified custody. Must not appear in the queue.
  const c = await seedVehicle(loc, adminUser.id, 3, {
    processing_status: "in_progress",
    physical_location: loc.name,
    physical_custodian: "QA Verified Custodian",
    physical_location_verified: true,
  });

  // Vehicle D: duplicate active transfer guard.
  const d = await seedVehicle(loc, adminUser.id, 4, {
    processing_status: "awaiting_original_title",
    physical_location: loc.name,
    physical_custodian: "QA Custodian",
    physical_location_verified: true,
  });
  const tagRule = await one(
    "SELECT id, tag_type FROM temp_tag_rules WHERE state_code = 'IN' AND active = true ORDER BY is_default DESC LIMIT 1",
  );
  const today = todayIso();
  const transferPayload = {
    vehicle_id: d.vehicleId,
    customer_name: `QA Recon Customer ${suffix}`,
    customer_phone: "513-555-0123",
    current_title_state: "OH",
    destination_title_state: "OH",
    status: "needs_transfer",
    dealership_location_id: loc.id,
    assigned_employee_id: adminUser.id,
    purchase_state: "IN",
    purchase_date: today,
    date_requested: today,
    ...(tagRule ? { tag_rule_id: tagRule.id, tag_type: tagRule.tag_type } : {}),
  };

  /* ---------------------------------------------------- reconciliation queue */
  const queuePage = await request(admin, "GET", "/title-reconciliation");
  const html = String(queuePage.data ?? "");
  check("Reconciliation page loads for authorized admin", queuePage.status === 200 && html.includes("data-title-reconciliation"), `status ${queuePage.status}`);
  check("Missing location and custodian title appears in queue", html.includes(a.vin) && html.includes("Missing location") && html.includes("Unknown custodian"), `A ${a.vin}`);
  check("Completed unclear custody, conflicting location and BMV missing details appear", html.includes(b.vin) && html.includes("Completed, custody unclear") && html.includes("Conflicting location") && html.includes("BMV details missing"), `B ${b.vin}`);
  check("Clean verified title is not flagged", !html.includes(c.vin), `C ${c.vin}`);
  check("Queue explains that it never auto-resolves discrepancies", html.includes("never resolves a discrepancy automatically"), "missing explanation");
  const bmvFilter = await request(admin, "GET", "/title-reconciliation?category=bmv_missing_details");
  const bmvHtml = String(bmvFilter.data ?? "");
  check("Category filter narrows the queue to BMV missing details", bmvFilter.status === 200 && bmvHtml.includes(b.vin) && !bmvHtml.includes(a.vin), `status ${bmvFilter.status}`);

  /* ---------------------------------------------------- duplicate transfer guard */
  const first = await request(admin, "POST", "/api/transfers", transferPayload);
  const t1 = first.data?.transfer?.id;
  if (t1) cleanup.transferIds.push(t1);
  const firstRow = t1 ? await one("SELECT customer_id FROM customer_transfers WHERE id = $1", [t1]) : null;
  if (firstRow?.customer_id) {
    cleanup.customerIds.push(firstRow.customer_id);
    const customer = await one("SELECT contact_id FROM customers WHERE id = $1", [firstRow.customer_id]);
    if (customer?.contact_id) cleanup.contactIds.push(customer.contact_id);
  }
  check("First active customer transfer is created", first.status === 201 && Boolean(t1), `${first.status} ${JSON.stringify(first.data).slice(0, 200)}`);

  const duplicate = await request(admin, "POST", "/api/transfers", transferPayload);
  check(
    "Second active transfer for the same vehicle is rejected with 409",
    duplicate.status === 409 && String(duplicate.data?.error ?? "").includes("active customer title transfer"),
    `${duplicate.status} ${JSON.stringify(duplicate.data)}`,
  );

  const completeFirst = t1
    ? await request(admin, "PATCH", `/api/transfers/${t1}`, {
        vehicle_id: d.vehicleId,
        status: "completed",
        customer_name: transferPayload.customer_name,
        assigned_employee_id: adminUser.id,
      })
    : { status: 0 };
  check("Existing transfer can be completed", completeFirst.status === 200 || completeFirst.status === 201, `${completeFirst.status} ${JSON.stringify(completeFirst.data).slice(0, 200)}`);

  const next = await request(admin, "POST", "/api/transfers", transferPayload);
  const t2 = next.data?.transfer?.id;
  if (t2) cleanup.transferIds.push(t2);
  check("New transfer is allowed after the previous one is completed", next.status === 201 && Boolean(t2), `${next.status} ${JSON.stringify(next.data).slice(0, 200)}`);

  const capped = await request(admin, "POST", "/api/transfers", transferPayload);
  check("The new active transfer blocks another duplicate", capped.status === 409, `${capped.status}`);

  /* ---------------------------------------------------- global search */
  const search = await request(admin, "GET", `/api/search?q=${encodeURIComponent(a.vin)}`);
  const vehicleGroup = (search.data?.groups ?? []).find((group) => group.key === "vehicles");
  check(
    "Global search finds the seeded vehicle by VIN",
    search.status === 200 && (vehicleGroup?.results ?? []).some((row) => row.href === `/vehicles/${a.vehicleId}`),
    `${search.status} ${JSON.stringify(search.data).slice(0, 200)}`,
  );

  /* ---------------------------------------------------- workload authorization */
  const adminDash = await request(admin, "GET", "/dashboard");
  const staffDash = await request(staff, "GET", "/dashboard");
  check(
    "Supervisor dashboard shows team workload; non-supervisor dashboard does not",
    adminDash.status === 200 &&
      String(adminDash.data).includes("data-team-workload") &&
      staffDash.status === 200 &&
      !String(staffDash.data).includes("data-team-workload"),
    `admin ${adminDash.status} / staff ${staffDash.status}`,
  );
}

try {
  await main();
} catch (error) {
  console.error("QA run failed:", error);
  results.push({ name: "Unhandled QA error", pass: false, detail: String(error) });
} finally {
  await cleanupAll().catch((error) => console.error("Cleanup failed:", error));
  const failed = results.filter((result) => !result.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  await pool.end();
  process.exit(failed.length ? 1 : 0);
}
