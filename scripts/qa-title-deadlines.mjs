/**
 * End-to-end QA for the Customer Title Deadline and Priority Management System.
 * Requires the app on BASE_URL and the migrated QA PostgreSQL DATABASE_URL.
 * All QA records are removed at the end (or in finally on failure).
 */
import pg from "pg";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "qa@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const MANAGER_EMAIL = process.env.QA_MANAGER_EMAIL || "manager@vipmotors.test";
const MANAGER_PASSWORD = process.env.QA_MANAGER_PASSWORD || "QaPassw0rd!234";
const STAFF_EMAIL = process.env.QA_STAFF_EMAIL || "staff@vipmotors.test";
const STAFF_PASSWORD = process.env.QA_STAFF_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const results = [];
const seeded = {
  vehicleIds: [],
  customerIds: [],
  transferIds: [],
  attachmentIds: [],
  ruleIds: [],
};

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);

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
  if (!response.ok) throw new Error(`Login failed for ${email}: ${JSON.stringify(data)}`);
  const cookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  if (!cookie) throw new Error(`No session cookie for ${email}`);
  return cookie;
}

async function request(cookie, method, path, body) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    if (body instanceof FormData) payload = body;
    else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: payload,
    redirect: "manual",
    cache: "no-store",
  });
  const contentType = response.headers.get("content-type") ?? "";
  let data = null;
  if (contentType.includes("application/json")) data = await response.json().catch(() => null);
  else data = await response.text().catch(() => "");
  return { status: response.status, ok: response.ok, data, headers: response.headers };
}

async function getJson(cookie, path) {
  return request(cookie, "GET", path);
}

async function getPage(cookie, path) {
  const response = await request(cookie, "GET", path);
  return {
    status: response.status,
    html: typeof response.data === "string" ? response.data : "",
    headers: response.headers,
  };
}

function businessToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(dateIso, days) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
}

function mondayOf(dateIso) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

async function cleanup() {
  const ids = (list) => [...new Set(list.filter((value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value)))];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // QA cleanup only: bypass immutability/audit triggers for the exact rows created by this test.
    await client.query("SET LOCAL session_replication_role = replica");
    const transferIds = ids(seeded.transferIds);
    const vehicleIds = ids(seeded.vehicleIds);
    const customerIds = ids(seeded.customerIds);
    const attachmentIds = ids(seeded.attachmentIds);
    const ruleIds = ids(seeded.ruleIds);
    if (attachmentIds.length > 0) {
      await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [attachmentIds]);
    }
    if (transferIds.length > 0) {
      await client.query(
        "DELETE FROM attachments WHERE entity_type = 'customer_transfer' AND entity_id = ANY($1::uuid[])",
        [transferIds],
      );
      for (const table of [
        "title_deadline_activity_history",
        "title_completion_records",
        "title_deadline_payment_records",
        "title_deadline_overrides",
        "title_deadline_calculations",
        "temporary_tag_records",
      ]) {
        await client.query(`DELETE FROM ${table} WHERE transfer_id = ANY($1::uuid[])`, [transferIds]);
      }
      await client.query("DELETE FROM title_transactions WHERE customer_transfer_id = ANY($1::uuid[])", [transferIds]);
      await client.query("DELETE FROM customer_transfers WHERE id = ANY($1::uuid[])", [transferIds]);
    }
    if (vehicleIds.length > 0) {
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_completions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vehicleIds]);
    }
    if (customerIds.length > 0) {
      await client.query("DELETE FROM customer_activities WHERE customer_id = ANY($1::uuid[])", [customerIds]);
      await client.query("DELETE FROM customer_vehicles WHERE customer_id = ANY($1::uuid[])", [customerIds]);
      await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [customerIds]);
    }
    if (ruleIds.length > 0) {
      await client.query("DELETE FROM temp_tag_rule_versions WHERE rule_id = ANY($1::uuid[])", [ruleIds]);
      await client.query("DELETE FROM temp_tag_rules WHERE id = ANY($1::uuid[])", [ruleIds]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Cleanup failed:", error);
  } finally {
    client.release();
  }
}

async function main() {
  const admin = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const manager = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [MANAGER_EMAIL]);
  const staff = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [STAFF_EMAIL]);
  must("QA accounts exist", Boolean(admin && manager && staff), "seed QA users first");
  const adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const managerCookie = await login(MANAGER_EMAIL, MANAGER_PASSWORD);
  const staffCookie = await login(STAFF_EMAIL, STAFF_PASSWORD);

  const locations = await pool.query(
    "SELECT id, name FROM locations WHERE active = true AND is_dealership = true ORDER BY name ASC",
  );
  const loc = Object.fromEntries(locations.rows.map((row) => [row.name, row.id]));
  must(
    "Dealership locations exist",
    Boolean(loc["VIP Motors IN"] && loc["VIP Motors OH"] && loc["VIP Cincy"]),
    JSON.stringify(loc),
  );
  const inLocationId = loc["VIP Motors IN"];
  const ohLocationId = loc["VIP Motors OH"];
  const kyLocationId = loc["VIP Cincy"];

  const today = businessToday();
  const weekStart = mondayOf(today);
  const suffix = Date.now().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(-5);
  const vinBase = suffix.replace(/[IOQ]/g, "X");
  let nextVin = 1;

  // ---------------------------------------------------------------- schema checks
  const tables = await pool.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('title_deadline_settings','temp_tag_rules','temp_tag_rule_versions',
                           'temporary_tag_records','title_deadline_calculations','title_deadline_overrides',
                           'title_deadline_payment_records','title_completion_records',
                           'title_deadline_activity_history','customer_transfers')
      ORDER BY table_name`,
  );
  check(
    "Deadline database entities and extended customer_transfers table exist",
    tables.rows.length === 10,
    JSON.stringify(tables.rows),
  );

  async function seedVehicleAndCustomer(label, locationId, locationName) {
    const vin = `DL${vinBase}${String(nextVin++).padStart(8, "0")}`.slice(0, 17);
    const vehicle = await one(
      `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, created_by)
       VALUES ($1, 2024, 'QA', $2, 'in_inventory', $3, $4, $5)
       RETURNING id, vin`,
      [vin, `Deadline ${label}`, locationName, locationId, staff.id],
    );
    seeded.vehicleIds.push(vehicle.id);
    await pool.query(
      `INSERT INTO title_records (vehicle_id, title_status, title_holder, title_location, title_location_id)
       VALUES ($1, 'in_house', 'VIP Motors', $2, $3)`,
      [vehicle.id, locationName, locationId],
    );
    const customer = await one(
      `INSERT INTO customers (first_name, last_name, phone, state, dealership_location_id, dealership_location, created_by)
       VALUES ('QA Deadline', $1, '513-555-0199', 'OH', $2, $3, $4)
       RETURNING id, first_name, last_name`,
      [`${label}${suffix}`, locationId, locationName, staff.id],
    );
    seeded.customerIds.push(customer.id);
    return {
      vehicle,
      customer,
      customerName: `${customer.first_name} ${customer.last_name}`,
      lastName: customer.last_name,
      dealNumber: `QA-DL-${suffix}-${label}`,
    };
  }

  async function createTransfer(cookie, label, locationId, locationName, overrides) {
    const base = await seedVehicleAndCustomer(label, locationId, locationName);
    const body = {
      vehicle_id: base.vehicle.id,
      customer_id: base.customer.id,
      customer_name: base.customerName,
      customer_phone: "513-555-0199",
      deal_number: base.dealNumber,
      current_title_state: "OH",
      destination_title_state: overrides.purchase_state || "OH",
      date_requested: today,
      status: "needs_transfer",
      dealership_location_id: locationId,
      assigned_employee_id: staff.id,
      ...overrides,
    };
    const res = await request(cookie, "POST", "/api/transfers", body);
    if (res.status !== 201 || !res.data?.transfer?.id) {
      return { ...base, res, id: null, transfer: null, deadline: null };
    }
    const id = res.data.transfer.id;
    seeded.transferIds.push(id);
    const detail = await getJson(cookie, `/api/transfers/${id}`);
    return {
      ...base,
      res,
      id,
      transfer: detail.data?.transfer ?? null,
      deadline: detail.data?.transfer?.deadline ?? null,
    };
  }

  async function patchTransfer(cookie, transferId, patch) {
    const current = await getJson(cookie, `/api/transfers/${transferId}`);
    const t = current.data?.transfer;
    if (!t) throw new Error(`Transfer ${transferId} not found before PATCH`);
    const body = {
      vehicle_id: t.vehicle_id,
      customer_id: t.customer_id,
      customer_name: t.customer_name,
      customer_phone: t.customer_phone,
      deal_number: t.deal_number,
      current_title_state: t.current_title_state,
      destination_title_state: t.destination_title_state,
      date_requested: dateOnly(t.date_requested),
      date_submitted: dateOnly(t.date_submitted),
      bmv_receipt: t.bmv_receipt,
      date_completed: dateOnly(t.date_completed),
      status: t.status,
      notes: t.notes,
      purchase_state: t.purchase_state,
      purchase_date: dateOnly(t.purchase_date),
      delivery_date: dateOnly(t.delivery_date),
      tag_rule_id: t.tag_rule_id,
      tag_type: t.tag_type,
      temp_tag_issue_date: dateOnly(t.temp_tag_issue_date),
      temp_tag_number: t.temp_tag_number,
      actual_expiration_date: t.tag_expiration_type === "actual" ? dateOnly(t.tag_expiration_date) : "",
      tag_confirmed: t.tag_confirmed,
      assigned_employee_id: t.assigned_employee_id,
      customer_documents_missing: t.customer_documents_missing,
      dealership_location_id: t.dealership_location_id,
      ...patch,
    };
    const res = await request(cookie, "PATCH", `/api/transfers/${transferId}`, body);
    return { res, deadline: res.data?.deadline ?? null };
  }

  async function detail(cookie, transferId) {
    const res = await getJson(cookie, `/api/title-deadlines/${transferId}`);
    return res.data ?? null;
  }

  // ================================================================ 1/2/9/10/11: initial configs + Indiana
  const rulesRes = await getJson(staffCookie, "/api/tag-rules");
  const rules = rulesRes.data?.rules ?? [];
  check("Staff can read configured state temporary tag rules", rulesRes.status === 200 && rules.length >= 6, JSON.stringify(rulesRes.data).slice(0, 200));
  const inRule = rules.find((rule) => rule.state_code === "IN" && rule.tag_type === "dealer_interim_plate");
  const in30Rule = rules.find((rule) => rule.state_code === "IN" && rule.tag_type === "bmv_temporary_registration_permit");
  const in96Rule = rules.find((rule) => rule.state_code === "IN" && rule.tag_type === "temporary_delivery_permit");
  const ohRule = rules.find((rule) => rule.state_code === "OH" && rule.tag_type === "purchaser_temporary_registration");
  const ohDealerRule = rules.find((rule) => rule.state_code === "OH" && rule.tag_type === "dealer_issued_temporary_registration");
  const kyRule = rules.find((rule) => rule.state_code === "KY" && rule.tag_type === "dealer_temporary_registration_plate");

  check(
    "2. Indiana initial 45-day dealer interim plate configuration",
    Boolean(
      inRule &&
        inRule.state_name === "Indiana" &&
        inRule.default_validity_days === 45 &&
        inRule.counting_method === "calendar_days" &&
        inRule.start_event === "sale_or_lease_date" &&
        inRule.is_default === true &&
        inRule.active === true &&
        inRule.effective_date &&
        inRule.last_verified_date &&
        inRule.source_url?.startsWith("https://"),
    ),
    JSON.stringify(inRule),
  );
  check(
    "Indiana separate 30-day BMV permit and 96-hour delivery permit are not merged with dealer plates",
    Boolean(
      in30Rule &&
        in30Rule.default_validity_days === 30 &&
        in30Rule.counting_method === "calendar_days" &&
        in30Rule.start_event === "issuance_date" &&
        in30Rule.is_default === false &&
        in96Rule &&
        in96Rule.default_validity_days === 96 &&
        in96Rule.counting_method === "hours" &&
        in96Rule.start_event === "issuance_date" &&
        in96Rule.is_default === false,
    ),
    JSON.stringify({ in30Rule, in96Rule }),
  );
  check(
    "6. Ohio initial 45-day purchaser temporary registration configuration",
    Boolean(
      ohRule &&
        ohRule.state_name === "Ohio" &&
        ohRule.default_validity_days === 45 &&
        ohRule.counting_method === "calendar_days" &&
        ohRule.start_event === "issuance_date" &&
        ohRule.is_default === true &&
        ohRule.active === true &&
        ohDealerRule &&
        ohDealerRule.default_validity_days === 45 &&
        ohDealerRule.start_event === "issuance_date" &&
        ohDealerRule.is_default === false,
    ),
    JSON.stringify({ ohRule, ohDealerRule }),
  );
  check(
    "8. Kentucky initial 60-day dealer temporary registration plate configuration",
    Boolean(
      kyRule &&
        kyRule.state_name === "Kentucky" &&
        kyRule.default_validity_days === 60 &&
        kyRule.counting_method === "calendar_days" &&
        kyRule.start_event === "delivery_date" &&
        kyRule.is_default === true &&
        kyRule.active === true,
    ),
    JSON.stringify(kyRule),
  );
  const settingsRes = await getJson(staffCookie, "/api/title-deadline-settings");
  const settings = settingsRes.data?.settings;
  check(
    "Default settings are 14-day payment window, 7-day safety buffer, 7-day due soon and 3-day urgent",
    settings?.payment_window_days === 14 &&
      settings?.safety_buffer_days === 7 &&
      settings?.due_soon_days === 7 &&
      settings?.urgent_days === 3,
    JSON.stringify(settings),
  );
  const inRuleDetail = await getJson(staffCookie, `/api/tag-rules/${inRule?.id}`);
  check(
    "Tag rules keep an initial version history entry",
    inRuleDetail.status === 200 && inRuleDetail.data?.versions?.length === 1 && inRuleDetail.data.versions[0].version === 1,
    JSON.stringify(inRuleDetail.data?.versions?.slice(0, 1)),
  );
  check(
    "Staff cannot change state tag rules or deadline settings",
    (await request(staffCookie, "POST", "/api/tag-rules", { state_code: "IL", tag_type_label: "Staff attempt" })).status === 403 &&
      (await request(staffCookie, "PATCH", `/api/tag-rules/${inRule?.id}`, { default_validity_days: 99 })).status === 403 &&
      (await request(staffCookie, "PATCH", "/api/title-deadline-settings", { payment_window_days: 30, safety_buffer_days: 7, due_soon_days: 7, urgent_days: 3 })).status === 403,
  );
  const settingsAdminRes = await request(adminCookie, "PATCH", "/api/title-deadline-settings", {
    payment_window_days: 14,
    safety_buffer_days: 7,
    due_soon_days: 7,
    urgent_days: 3,
  });
  check(
    "Administrator can save deadline settings",
    settingsAdminRes.status === 200 &&
      settingsAdminRes.data?.settings?.payment_window_days === 14 &&
      settingsAdminRes.data?.settings?.safety_buffer_days === 7,
    JSON.stringify(settingsAdminRes.data),
  );

  // 1. Create Indiana transfer (estimated from sale date)
  const tIN = await createTransfer(staffCookie, "IN", inLocationId, "VIP Motors IN", {
    purchase_state: "IN",
    purchase_date: today,
    temp_tag_number: `INTAG-${suffix}`,
    tag_confirmed: true,
  });
  must(
    "1. Create an Indiana customer title transfer",
    tIN.res.status === 201 && Boolean(tIN.id) && Boolean(tIN.deadline),
    JSON.stringify(tIN.res.data).slice(0, 400),
  );
  check(
    "Indiana default rule estimates 45 calendar days from sale/purchase date",
    tIN.deadline.tag_rule_id === inRule?.id &&
      tIN.deadline.tag_rule_snapshot?.default_validity_days === 45 &&
      tIN.deadline.tag_start_event === "sale_or_lease_date" &&
      dateOnly(tIN.deadline.tag_start_date) === today &&
      dateOnly(tIN.deadline.tag_expiration_estimated_date) === addDays(today, 45) &&
      dateOnly(tIN.deadline.tag_expiration_date) === addDays(today, 45) &&
      tIN.deadline.tag_expiration_type === "estimated" &&
      tIN.deadline.missing_tag_expiration === false &&
      String(tIN.deadline.ruleSummary).includes("45 calendar days from Date of sale or lease"),
    JSON.stringify({
      rule: tIN.deadline.tag_rule_snapshot,
      start: tIN.deadline.tag_start_event,
      startDate: tIN.deadline.tag_start_date,
      estimate: tIN.deadline.tag_expiration_estimated_date,
      expiration: tIN.deadline.tag_expiration_date,
      type: tIN.deadline.tag_expiration_type,
      summary: tIN.deadline.ruleSummary,
    }),
  );
  check(
    "10. Indiana preferred completion is purchase date + 14 calendar days",
    dateOnly(tIN.deadline.preferred_completion_date) === addDays(today, 14),
    String(tIN.deadline.preferred_completion_date),
  );
  check(
    "11. Latest safe completion is tag expiration - 7 calendar days",
    dateOnly(tIN.deadline.latest_safe_completion_date) === addDays(today, 38) &&
      tIN.deadline.usedSafetyBufferDays === 7,
    JSON.stringify({
      latestSafe: tIN.deadline.latest_safe_completion_date,
      buffer: tIN.deadline.usedSafetyBufferDays,
    }),
  );
  check(
    "Target is the earlier of preferred and latest safe; on-track record is green",
    dateOnly(tIN.deadline.target_completion_date) === addDays(today, 14) &&
      tIN.deadline.payment_window_conflict === false &&
      tIN.deadline.priority === "on_track" &&
      tIN.deadline.priorityMeta?.colorName === "Green" &&
      tIN.deadline.daysRemaining === 14,
    JSON.stringify({
      target: tIN.deadline.target_completion_date,
      priority: tIN.deadline.priority,
      meta: tIN.deadline.priorityMeta,
      days: tIN.deadline.daysRemaining,
    }),
  );

  // 3/4. Actual printed expiration is authoritative
  const actualDate = addDays(today, 50);
  const actualPatch = await patchTransfer(staffCookie, tIN.id, {
    actual_expiration_date: actualDate,
    temp_tag_number: `INTAG-ACT-${suffix}`,
  });
  must("3. Enter an actual printed expiration date through the transfer API", actualPatch.res.status === 200 && actualPatch.deadline, JSON.stringify(actualPatch.res.data).slice(0, 400));
  check(
    "4. Actual expiration overrides the estimate and is marked Actual/Verified",
    dateOnly(actualPatch.deadline.tag_expiration_date) === actualDate &&
      dateOnly(actualPatch.deadline.tag_expiration_estimated_date) === addDays(today, 45) &&
      actualPatch.deadline.tag_expiration_type === "actual" &&
      Boolean(actualPatch.deadline.tag_expiration_verified_at) &&
      actualPatch.deadline.tag_expiration_verified_by === staff.id &&
      dateOnly(actualPatch.deadline.latest_safe_completion_date) === addDays(actualDate, -7) &&
      dateOnly(actualPatch.deadline.target_completion_date) === addDays(today, 14) &&
      actualPatch.deadline.priority === "on_track",
    JSON.stringify({
      expiration: actualPatch.deadline.tag_expiration_date,
      estimate: actualPatch.deadline.tag_expiration_estimated_date,
      type: actualPatch.deadline.tag_expiration_type,
      verifiedAt: actualPatch.deadline.tag_expiration_verified_at,
      verifiedBy: actualPatch.deadline.tag_expiration_verified_by,
      latestSafe: actualPatch.deadline.latest_safe_completion_date,
      target: actualPatch.deadline.target_completion_date,
      priority: actualPatch.deadline.priority,
    }),
  );
  const tINDetail = await detail(staffCookie, tIN.id);
  const currentTag = tINDetail?.tagRecords?.find((tag) => tag.is_current);
  check(
    "Temporary tag record preserves estimate, actual expiration and tag number",
    Boolean(
      currentTag &&
        dateOnly(currentTag.actual_expiration_date) === actualDate &&
        dateOnly(currentTag.estimated_expiration_date) === addDays(today, 45) &&
        dateOnly(currentTag.effective_expiration_date) === actualDate &&
        currentTag.expiration_type === "actual" &&
        currentTag.confirmed === true,
    ),
    JSON.stringify(currentTag),
  );

  // ================================================================ 5/6/9: Ohio
  const ohIssue = today;
  const ohPurchase = addDays(today, -2);
  const tOH = await createTransfer(staffCookie, "OH", ohLocationId, "VIP Motors OH", {
    purchase_state: "OH",
    purchase_date: ohPurchase,
    temp_tag_issue_date: ohIssue,
    temp_tag_number: `OHTAG-${suffix}`,
  });
  must("5. Create an Ohio customer title transfer", tOH.res.status === 201 && Boolean(tOH.deadline), JSON.stringify(tOH.res.data).slice(0, 400));
  check(
    "6/9. Ohio uses 45 days from issuance, not from the purchase date or residence",
    tOH.deadline.purchase_state === "OH" &&
      tOH.deadline.tag_rule_id === ohRule?.id &&
      tOH.deadline.tag_rule_snapshot?.default_validity_days === 45 &&
      tOH.deadline.tag_start_event === "issuance_date" &&
      dateOnly(tOH.deadline.tag_start_date) === ohIssue &&
      dateOnly(tOH.deadline.tag_expiration_date) === addDays(ohIssue, 45) &&
      tOH.deadline.tag_expiration_type === "estimated" &&
      dateOnly(tOH.deadline.preferred_completion_date) === addDays(ohPurchase, 14) &&
      dateOnly(tOH.deadline.latest_safe_completion_date) === addDays(ohIssue, 45 - 7) &&
      dateOnly(tOH.deadline.target_completion_date) === addDays(ohPurchase, 14) &&
      tOH.deadline.priority === "on_track",
    JSON.stringify({
      purchase: tOH.deadline.purchase_date,
      issue: tOH.deadline.temp_tag_issue_date,
      startEvent: tOH.deadline.tag_start_event,
      startDate: tOH.deadline.tag_start_date,
      expiration: tOH.deadline.tag_expiration_date,
      preferred: tOH.deadline.preferred_completion_date,
      latestSafe: tOH.deadline.latest_safe_completion_date,
      target: tOH.deadline.target_completion_date,
      priority: tOH.deadline.priority,
    }),
  );

  // ================================================================ 7/8/9: Kentucky
  const kyPurchase = addDays(today, -5);
  const kyDelivery = addDays(today, -1);
  const tKY = await createTransfer(staffCookie, "KY", kyLocationId, "VIP Cincy", {
    purchase_state: "KY",
    purchase_date: kyPurchase,
    delivery_date: kyDelivery,
    temp_tag_number: `KYTAG-${suffix}`,
  });
  must("7. Create a Kentucky customer title transfer", tKY.res.status === 201 && Boolean(tKY.deadline), JSON.stringify(tKY.res.data).slice(0, 400));
  check(
    "8/9. Kentucky uses 60 days from vehicle delivery date",
    tKY.deadline.purchase_state === "KY" &&
      tKY.deadline.tag_rule_id === kyRule?.id &&
      tKY.deadline.tag_rule_snapshot?.default_validity_days === 60 &&
      tKY.deadline.tag_start_event === "delivery_date" &&
      dateOnly(tKY.deadline.tag_start_date) === kyDelivery &&
      dateOnly(tKY.deadline.tag_expiration_date) === addDays(kyDelivery, 60) &&
      tKY.deadline.tag_expiration_type === "estimated" &&
      dateOnly(tKY.deadline.preferred_completion_date) === addDays(kyPurchase, 14) &&
      dateOnly(tKY.deadline.latest_safe_completion_date) === addDays(kyDelivery, 60 - 7) &&
      dateOnly(tKY.deadline.target_completion_date) === addDays(kyPurchase, 14) &&
      tKY.deadline.priority === "on_track",
    JSON.stringify({
      startEvent: tKY.deadline.tag_start_event,
      startDate: tKY.deadline.tag_start_date,
      purchase: tKY.deadline.purchase_date,
      delivery: tKY.deadline.delivery_date,
      expiration: tKY.deadline.tag_expiration_date,
      preferred: tKY.deadline.preferred_completion_date,
      latestSafe: tKY.deadline.latest_safe_completion_date,
      target: tKY.deadline.target_completion_date,
      priority: tKY.deadline.priority,
    }),
  );

  // Separate Indiana permits do not inherit the 45-day dealer plate rule
  const tIN30 = await createTransfer(staffCookie, "IN30", inLocationId, "VIP Motors IN", {
    purchase_state: "IN",
    purchase_date: addDays(today, -1),
    tag_rule_id: in30Rule?.id,
    temp_tag_issue_date: today,
    temp_tag_number: `IN30-${suffix}`,
  });
  const tIN96 = await createTransfer(staffCookie, "IN96", inLocationId, "VIP Motors IN", {
    purchase_state: "IN",
    purchase_date: today,
    tag_rule_id: in96Rule?.id,
    temp_tag_issue_date: today,
    temp_tag_number: `IN96-${suffix}`,
  });
  check(
    "Indiana 30-day BMV permit calculates 30 days from issuance",
    tIN30.res.status === 201 &&
      tIN30.deadline.tag_rule_id === in30Rule?.id &&
      dateOnly(tIN30.deadline.tag_expiration_date) === addDays(today, 30) &&
      tIN30.deadline.tag_start_event === "issuance_date" &&
      dateOnly(tIN30.deadline.target_completion_date) === addDays(today, 13),
    JSON.stringify(tIN30.deadline),
  );
  check(
    "Indiana 96-hour permit uses 4 calendar days for date planning and never the 45-day dealer rule",
    tIN96.res.status === 201 &&
      tIN96.deadline.tag_rule_id === in96Rule?.id &&
      tIN96.deadline.tag_rule_snapshot?.counting_method === "hours" &&
      dateOnly(tIN96.deadline.tag_expiration_date) === addDays(today, 4) &&
      String(tIN96.deadline.ruleSummary).includes("96 hours (4 calendar days"),
    JSON.stringify(tIN96.deadline),
  );

  // ================================================================ 12: payment window conflict
  const conflictExpiration = addDays(today, 18);
  const tConflict = await createTransfer(staffCookie, "CONF", ohLocationId, "VIP Motors OH", {
    purchase_state: "OH",
    purchase_date: today,
    temp_tag_issue_date: today,
    actual_expiration_date: conflictExpiration,
    temp_tag_number: `OHCONF-${suffix}`,
  });
  must("12. Create OH record with short tag expiration", tConflict.res.status === 201 && Boolean(tConflict.deadline), JSON.stringify(tConflict.res.data).slice(0, 400));
  check(
    "12. Preferred later than latest safe flags PAYMENT WINDOW CONFLICT and Urgent without moving past safe date",
    dateOnly(tConflict.deadline.preferred_completion_date) === addDays(today, 14) &&
      dateOnly(tConflict.deadline.latest_safe_completion_date) === addDays(conflictExpiration, -7) &&
      dateOnly(tConflict.deadline.target_completion_date) === addDays(conflictExpiration, -7) &&
      addDays(conflictExpiration, -7) < addDays(today, 14) &&
      tConflict.deadline.payment_window_conflict === true &&
      tConflict.deadline.priority === "urgent" &&
      tConflict.deadline.priorityMeta?.colorName === "Orange" &&
      tConflict.deadline.deadlineNotes?.some((note) => note.startsWith("PAYMENT WINDOW CONFLICT")),
    JSON.stringify({
      preferred: tConflict.deadline.preferred_completion_date,
      latestSafe: tConflict.deadline.latest_safe_completion_date,
      target: tConflict.deadline.target_completion_date,
      conflict: tConflict.deadline.payment_window_conflict,
      priority: tConflict.deadline.priority,
      notes: tConflict.deadline.deadlineNotes,
    }),
  );

  // ================================================================ 13: missing tag expiration
  const missingRejected = await createTransfer(staffCookie, "MISSREJ", ohLocationId, "VIP Motors OH", {
    purchase_state: "OH",
    purchase_date: today,
    tag_confirmed: false,
  });
  check(
    "13. Uncertain tag type/starting event requires explicit confirmation",
    missingRejected.res.status === 400 && Boolean(missingRejected.res.data?.fields?.tag_confirmed),
    JSON.stringify(missingRejected.res.data),
  );
  const tMissing = await createTransfer(staffCookie, "MISS", ohLocationId, "VIP Motors OH", {
    purchase_state: "OH",
    purchase_date: today,
    tag_confirmed: true,
  });
  must("13. Missing tag expiration record can be saved with confirmation", tMissing.res.status === 201 && Boolean(tMissing.deadline), JSON.stringify(tMissing.res.data).slice(0, 400));
  check(
    "13. Missing expiration shows Missing Tag Expiration and invents no verified date or target",
    tMissing.deadline.tag_expiration_date === null &&
      tMissing.deadline.tag_expiration_type === null &&
      tMissing.deadline.tag_expiration_estimated_date === null &&
      tMissing.deadline.missing_tag_expiration === true &&
      tMissing.deadline.target_completion_date === null &&
      tMissing.deadline.latest_safe_completion_date === null &&
      tMissing.deadline.priority === "missing_tag" &&
      tMissing.deadline.priorityLabel === "Missing Tag Expiration" &&
      tMissing.deadline.priorityMeta?.colorName === "Red" &&
      tMissing.deadline.deadlineNotes?.some((note) => note.startsWith("Missing Tag Expiration")),
    JSON.stringify({
      expiration: tMissing.deadline.tag_expiration_date,
      target: tMissing.deadline.target_completion_date,
      priority: tMissing.deadline.priority,
      label: tMissing.deadline.priorityLabel,
      notes: tMissing.deadline.deadlineNotes,
    }),
  );

  // ================================================================ 14: due soon / urgent / overdue colors
  const tDueSoon = await createTransfer(staffCookie, "DUE", inLocationId, "VIP Motors IN", {
    purchase_state: "IN",
    purchase_date: addDays(today, -8),
  });
  const tUrgent = await createTransfer(staffCookie, "URG", inLocationId, "VIP Motors IN", {
    purchase_state: "IN",
    purchase_date: addDays(today, -12),
  });
  const tOverdue = await createTransfer(staffCookie, "OVER", inLocationId, "VIP Motors IN", {
    purchase_state: "IN",
    purchase_date: addDays(today, -20),
  });
  check(
    "14. Due Soon target within 7 days is yellow",
    tDueSoon.res.status === 201 &&
      dateOnly(tDueSoon.deadline.target_completion_date) === addDays(today, 6) &&
      tDueSoon.deadline.daysRemaining === 6 &&
      tDueSoon.deadline.priority === "due_soon" &&
      tDueSoon.deadline.priorityMeta?.colorName === "Yellow" &&
      tDueSoon.deadline.priorityMeta?.badgeClassName.includes("amber"),
    JSON.stringify(tDueSoon.deadline),
  );
  check(
    "14. Urgent target within 3 days is orange",
    tUrgent.res.status === 201 &&
      dateOnly(tUrgent.deadline.target_completion_date) === addDays(today, 2) &&
      tUrgent.deadline.daysRemaining === 2 &&
      tUrgent.deadline.priority === "urgent" &&
      tUrgent.deadline.priorityMeta?.colorName === "Orange" &&
      tUrgent.deadline.priorityMeta?.badgeClassName.includes("orange"),
    JSON.stringify(tUrgent.deadline),
  );
  check(
    "14. Overdue target date passed is red",
    tOverdue.res.status === 201 &&
      dateOnly(tOverdue.deadline.target_completion_date) === addDays(today, -6) &&
      tOverdue.deadline.daysRemaining === -6 &&
      tOverdue.deadline.priority === "overdue" &&
      tOverdue.deadline.priorityMeta?.colorName === "Red" &&
      tOverdue.deadline.priorityMeta?.badgeClassName.includes("red"),
    JSON.stringify(tOverdue.deadline),
  );

  // ================================================================ 15: payment tracking + waiting on customer
  const tWait = await createTransfer(staffCookie, "WAIT", inLocationId, "VIP Motors IN", {
    purchase_state: "IN",
    purchase_date: today,
  });
  const payDue = await request(staffCookie, "POST", `/api/transfers/${tWait.id}/payments`, {
    payment_status: "payment_due",
    amount_due: 500,
    amount_received: 0,
    date_received: "",
    payment_method: "",
    payment_notes: "QA payment due",
  });
  must("15. Staff records a payment update", payDue.status === 200 && payDue.data?.record, JSON.stringify(payDue.data).slice(0, 300));
  check(
    "15. Payment outstanding produces gray Waiting on Customer with exact missing item and balance",
    payDue.data.record.payment_status === "payment_due" &&
      payDue.data.record.paymentStatusLabel === "Payment Due" &&
      payDue.data.record.amount_due === 500 &&
      payDue.data.record.remainingBalance === 500 &&
      payDue.data.record.priority === "waiting_customer" &&
      payDue.data.record.priorityMeta?.colorName === "Gray" &&
      payDue.data.record.isWaitingOnCustomer === true &&
      payDue.data.record.waitingItems?.some((item) => item.includes("Payment") && item.includes("$500.00")) &&
      payDue.data.record.datePriority === "on_track" &&
      payDue.data.record.status !== "completed" &&
      dateOnly(payDue.data.record.target_completion_date) === addDays(today, 14),
    JSON.stringify(payDue.data.record),
  );
  const payPartial = await request(staffCookie, "POST", `/api/transfers/${tWait.id}/payments`, {
    payment_status: "partially_paid",
    amount_due: 500,
    amount_received: 200,
    date_received: today,
    payment_method: "cash",
    payment_notes: "QA partial payment",
  });
  check(
    "Payment partial update records received date, method, balance and history",
    payPartial.status === 200 &&
      payPartial.data.record.payment_status === "partially_paid" &&
      payPartial.data.record.amount_received === 200 &&
      payPartial.data.record.remainingBalance === 300 &&
      payPartial.data.record.payment_method === "cash" &&
      dateOnly(payPartial.data.record.date_received) === today &&
      payPartial.data.record.priority === "waiting_customer" &&
      payPartial.data.record.waitingItems?.some((item) => item.includes("$300.00")),
    JSON.stringify(payPartial.data?.record),
  );
  const payPaid = await request(staffCookie, "POST", `/api/transfers/${tWait.id}/payments`, {
    payment_status: "paid",
    amount_due: 500,
    amount_received: 500,
    date_received: today,
    payment_method: "cash",
    payment_notes: "QA paid in full",
  });
  check(
    "Paid payment clears waiting status without auto-completing the title transfer",
    payPaid.status === 200 &&
      payPaid.data.record.payment_status === "paid" &&
      payPaid.data.record.remainingBalance === 0 &&
      payPaid.data.record.isWaitingOnCustomer === false &&
      payPaid.data.record.priority === "on_track" &&
      payPaid.data.record.status === "needs_transfer" &&
      payPaid.data.record.isCompleted === false,
    JSON.stringify(payPaid.data?.record),
  );
  const waitDetail = await detail(staffCookie, tWait.id);
  check(
    "Payment records history keeps each update with user",
    waitDetail?.payments?.length === 4 &&
      waitDetail.payments.every((row) => Boolean(row.recorded_by) && Boolean(row.created_at)) &&
      waitDetail.payments.some((row) => row.payment_status === "partially_paid" && row.amount_received === 200) &&
      waitDetail.payments.some((row) => row.payment_status === "paid" && row.amount_received === 500),
    JSON.stringify(waitDetail?.payments?.map((row) => [row.payment_status, row.amount_received, row.recorded_by])),
  );
  const overduePay = await request(staffCookie, "POST", `/api/transfers/${tOverdue.id}/payments`, {
    payment_status: "payment_due",
    amount_due: 300,
    amount_received: 0,
    payment_notes: "QA overdue with payment due",
  });
  check(
    "15. Outstanding payment does not conceal overdue risk; higher red priority stays primary",
    overduePay.status === 200 &&
      overduePay.data.record.priority === "overdue" &&
      overduePay.data.record.priorityMeta?.colorName === "Red" &&
      overduePay.data.record.isWaitingOnCustomer === true &&
      overduePay.data.record.datePriority === "overdue" &&
      overduePay.data.record.waitingItems?.some((item) => item.includes("Payment")),
    JSON.stringify(overduePay.data?.record),
  );

  // ================================================================ 16: overrides + history
  const tOvr = await createTransfer(staffCookie, "OVR", inLocationId, "VIP Motors IN", {
    purchase_state: "IN",
    purchase_date: today,
  });
  const staffOverride = await request(staffCookie, "POST", `/api/transfers/${tOvr.id}/overrides`, {
    field: "target_completion_date",
    new_value: addDays(today, 20),
    reason: "QA staff should be rejected",
  });
  check("16. Regular staff cannot override deadlines", staffOverride.status === 403, JSON.stringify(staffOverride.data));
  const noReason = await request(managerCookie, "POST", `/api/transfers/${tOvr.id}/overrides`, {
    field: "target_completion_date",
    new_value: addDays(today, 20),
    reason: "",
  });
  check("16. Override requires an explanation", noReason.status === 400 && Boolean(noReason.data?.fields?.reason), JSON.stringify(noReason.data));
  const mgrOverride = await request(managerCookie, "POST", `/api/transfers/${tOvr.id}/overrides`, {
    field: "target_completion_date",
    new_value: addDays(today, 20),
    reason: "QA manager approved target change",
  });
  check(
    "16. Authorized manager override updates target and is recorded with original, new value, reason and user",
    mgrOverride.status === 200 &&
      dateOnly(mgrOverride.data.record.target_completion_date) === addDays(today, 20) &&
      mgrOverride.data.record.target_completion_overridden === true,
    JSON.stringify(mgrOverride.data?.record),
  );
  const adminBuffer = await request(adminCookie, "POST", `/api/transfers/${tOvr.id}/overrides`, {
    field: "safety_buffer_days",
    new_value: 10,
    reason: "QA safety buffer change",
  });
  const adminPurchase = await request(adminCookie, "POST", `/api/transfers/${tOvr.id}/overrides`, {
    field: "purchase_date",
    new_value: addDays(today, -2),
    reason: "QA corrected purchase date",
  });
  const adminExpiration = await request(adminCookie, "POST", `/api/transfers/${tOvr.id}/overrides`, {
    field: "tag_expiration_date",
    new_value: addDays(today, 35),
    reason: "QA verified corrected expiration",
  });
  check(
    "All four override fields are supported (purchase date, expiration, target, safety buffer)",
    adminBuffer.status === 200 &&
      adminBuffer.data.record.usedSafetyBufferDays === 10 &&
      dateOnly(adminBuffer.data.record.latest_safe_completion_date) === addDays(addDays(today, 45), -10) &&
      adminPurchase.status === 200 &&
      dateOnly(adminPurchase.data.record.purchase_date) === addDays(today, -2) &&
      dateOnly(adminPurchase.data.record.target_completion_date) === addDays(today, 20) &&
      adminExpiration.status === 200 &&
      adminExpiration.data.record.tag_expiration_overridden === true &&
      dateOnly(adminExpiration.data.record.tag_expiration_date) === addDays(today, 35) &&
      dateOnly(adminExpiration.data.record.latest_safe_completion_date) === addDays(today, 25) &&
      dateOnly(adminExpiration.data.record.target_completion_date) === addDays(today, 20),
    JSON.stringify({
      buffer: adminBuffer.data?.record?.usedSafetyBufferDays,
      latestSafeBuffer: adminBuffer.data?.record?.latest_safe_completion_date,
      purchaseRes: adminPurchase.status,
      purchase: adminPurchase.data?.record?.purchase_date,
      target: adminPurchase.data?.record?.target_completion_date,
      expiration: adminExpiration.data?.record?.tag_expiration_date,
      latestSafeExpiration: adminExpiration.data?.record?.latest_safe_completion_date,
    }),
  );
  const ovrDetail = await detail(adminCookie, tOvr.id);
  check(
    "16. Override history records original calculated value, previous/new values, reason, user and timestamp",
    ovrDetail?.overrides?.length === 4 &&
      ovrDetail.overrides.every(
        (row) =>
          Boolean(row.original_calculated_value) &&
          Boolean(row.previous_value) &&
          Boolean(row.new_value) &&
          Boolean(row.reason) &&
          Boolean(row.created_by) &&
          Boolean(row.created_by_name) &&
          Boolean(row.created_at),
      ) &&
      ovrDetail.overrides.some(
        (row) =>
          row.field === "target_completion_date" &&
          row.original_calculated_value === addDays(today, 14) &&
          row.previous_value === addDays(today, 14) &&
          row.new_value === addDays(today, 20) &&
          row.reason === "QA manager approved target change" &&
          row.created_by === manager.id,
      ) &&
      ovrDetail.activity.some((row) => row.activity_type === "deadline_overridden"),
    JSON.stringify(ovrDetail?.overrides),
  );
  check(
    "Historical deadline calculations are preserved, not overwritten",
    ovrDetail?.calculations?.length === 5 &&
      ovrDetail.calculations.filter((row) => row.is_current).length === 1 &&
      ovrDetail.calculations.some((row) => row.trigger === "create" && row.target_completion_date === addDays(today, 14)) &&
      ovrDetail.calculations.filter((row) => row.trigger === "override").length === 4 &&
      ovrDetail.calculations.filter((row) => row.trigger === "override").every((row) => row.target_completion_date === addDays(today, 20)) &&
      ovrDetail.calculations.some((row) => row.trigger === "override" && row.safety_buffer_days === 10),
    JSON.stringify(
      ovrDetail?.calculations?.map((row) => [row.trigger, row.is_current, row.target_completion_date, row.safety_buffer_days]),
    ),
  );

  // ================================================================ 17: rule change does not alter history
  const rulePayload = {
    state_code: "IL",
    state_name: "Illinois",
    tag_type: `qatag${suffix.toLowerCase()}`,
    tag_type_label: `QA temporary tag ${suffix}`,
    default_validity_days: 40,
    counting_method: "calendar_days",
    start_event: "sale_or_lease_date",
    effective_date: today,
    last_verified_date: today,
    source_url: "https://example.gov/qa-temp-tag",
    admin_notes: `QA rule ${suffix}`,
    active: true,
    is_default: true,
  };
  const staffRuleCreate = await request(staffCookie, "POST", "/api/tag-rules", rulePayload);
  const managerRuleCreate = await request(managerCookie, "POST", "/api/tag-rules", rulePayload);
  check(
    "17. Only administrators can add state temporary tag rules",
    staffRuleCreate.status === 403 && managerRuleCreate.status === 403,
    JSON.stringify([staffRuleCreate.status, managerRuleCreate.status]),
  );
  const ruleCreate = await request(adminCookie, "POST", "/api/tag-rules", rulePayload);
  must("Administrator adds a new state tag rule", ruleCreate.status === 201 && ruleCreate.data?.rule?.id, JSON.stringify(ruleCreate.data).slice(0, 300));
  const qaRule = ruleCreate.data.rule;
  seeded.ruleIds.push(qaRule.id);
  check(
    "New rule stores state, tag type, validity, starting event, effective/verified dates, source, notes, active flag",
    qaRule.state_code === "IL" &&
      qaRule.default_validity_days === 40 &&
      qaRule.start_event === "sale_or_lease_date" &&
      qaRule.effective_date === today &&
      qaRule.last_verified_date === today &&
      qaRule.source_url === rulePayload.source_url &&
      qaRule.admin_notes === rulePayload.admin_notes &&
      qaRule.active === true &&
      qaRule.version === 1,
    JSON.stringify(qaRule),
  );
  const tRuleOld = await createTransfer(staffCookie, "RULEOLD", inLocationId, "VIP Motors IN", {
    purchase_state: "IL",
    purchase_date: today,
  });
  must("Create transfer using the new state rule", tRuleOld.res.status === 201 && Boolean(tRuleOld.deadline), JSON.stringify(tRuleOld.res.data).slice(0, 400));
  check(
    "IL transfer uses the version 1 rule (40 days)",
    dateOnly(tRuleOld.deadline.tag_expiration_date) === addDays(today, 40) &&
      dateOnly(tRuleOld.deadline.target_completion_date) === addDays(today, 14) &&
      tRuleOld.deadline.tag_rule_snapshot?.version === 1 &&
      tRuleOld.deadline.tag_rule_snapshot?.default_validity_days === 40,
    JSON.stringify(tRuleOld.deadline),
  );
  const ruleUpdate = await request(adminCookie, "PATCH", `/api/tag-rules/${qaRule.id}`, {
    default_validity_days: 55,
    last_verified_date: today,
    change_reason: "QA change validity to 55 days",
  });
  const ruleDetailAfter = await getJson(adminCookie, `/api/tag-rules/${qaRule.id}`);
  check(
    "Rule edit creates a historical version",
    ruleUpdate.status === 200 &&
      ruleUpdate.data?.rule?.version === 2 &&
      ruleUpdate.data.rule.default_validity_days === 55 &&
      ruleDetailAfter.data?.versions?.length === 2 &&
      ruleDetailAfter.data.versions.some((row) => row.version === 1 && row.default_validity_days === 40) &&
      ruleDetailAfter.data.versions.some((row) => row.version === 2 && row.default_validity_days === 55 && row.change_reason === "QA change validity to 55 days"),
    JSON.stringify({ update: ruleUpdate.data, versions: ruleDetailAfter.data?.versions }),
  );
  const oldAfterRuleChange = await getJson(staffCookie, `/api/transfers/${tRuleOld.id}`);
  const oldAfterDetail = await detail(staffCookie, tRuleOld.id);
  check(
    "17. Changing a state rule does not change existing title deadlines or snapshots",
    dateOnly(oldAfterRuleChange.data.transfer.deadline.tag_expiration_date) === addDays(today, 40) &&
      dateOnly(oldAfterRuleChange.data.transfer.deadline.target_completion_date) === addDays(today, 14) &&
      oldAfterRuleChange.data.transfer.deadline.tag_rule_snapshot?.version === 1 &&
      oldAfterRuleChange.data.transfer.deadline.tag_rule_snapshot?.default_validity_days === 40 &&
      oldAfterDetail.calculations.every((row) => row.tag_rule_snapshot?.version === 1) &&
      dateOnly(oldAfterDetail.tagRecords[0].tag_rule_snapshot?.effective_date) === today,
    JSON.stringify(oldAfterRuleChange.data.transfer.deadline),
  );
  const tRuleNew = await createTransfer(staffCookie, "RULENEW", inLocationId, "VIP Motors IN", {
    purchase_state: "IL",
    purchase_date: today,
  });
  check(
    "New transfers use the updated rule version without mutating old records",
    tRuleNew.res.status === 201 &&
      dateOnly(tRuleNew.deadline.tag_expiration_date) === addDays(today, 55) &&
      tRuleNew.deadline.tag_rule_snapshot?.version === 2 &&
      tRuleNew.deadline.tag_rule_snapshot?.default_validity_days === 55,
    JSON.stringify(tRuleNew.deadline),
  );
  const ruleDeactivate = await request(adminCookie, "PATCH", `/api/tag-rules/${qaRule.id}`, {
    active: false,
    change_reason: "QA deactivate outdated rule",
  });
  const ruleDetailInactive = await getJson(adminCookie, `/api/tag-rules/${qaRule.id}`);
  check(
    "Administrator can deactivate an outdated rule and see its version history",
    ruleDeactivate.status === 200 &&
      ruleDeactivate.data?.rule?.active === false &&
      ruleDeactivate.data?.rule?.version === 3 &&
      ruleDetailInactive.data?.versions?.length === 3 &&
      ruleDetailInactive.data.versions.some((row) => row.version === 1 && row.active === true) &&
      ruleDetailInactive.data.versions.some((row) => row.version === 3 && row.active === false),
    JSON.stringify(ruleDetailInactive.data?.versions),
  );
  const oldAfterDeactivate = await getJson(staffCookie, `/api/transfers/${tRuleOld.id}`);
  check(
    "Deactivating a rule does not change existing records",
    dateOnly(oldAfterDeactivate.data.transfer.deadline.tag_expiration_date) === addDays(today, 40) &&
      oldAfterDeactivate.data.transfer.deadline.tag_rule_snapshot?.version === 1,
    JSON.stringify(oldAfterDeactivate.data.transfer.deadline),
  );

  // ================================================================ tag photo upload + completion docs
  const photoForm = new FormData();
  photoForm.append("file", new Blob([TINY_PNG], { type: "image/png" }), `qa-temp-tag-${suffix}.png`);
  const photoRes = await fetch(`${BASE_URL}/api/transfers/${tIN.id}/tag-photo`, {
    method: "POST",
    headers: { Cookie: staffCookie },
    body: photoForm,
  });
  const photoData = await photoRes.json().catch(() => ({}));
  if (photoData?.attachment?.id) seeded.attachmentIds.push(photoData.attachment.id);
  const tINWithPhoto = await getJson(staffCookie, `/api/transfers/${tIN.id}`);
  const tINPhotoDetail = await detail(staffCookie, tIN.id);
  check(
    "Temporary tag photo uploads, links to the current tag record and increments tag photo count",
    photoRes.status === 201 &&
      photoData.attachment?.category === "temp_tag" &&
      tINWithPhoto.data.transfer.deadline.tag_photo_count === 1 &&
      tINPhotoDetail.tagRecords.find((tag) => tag.is_current)?.attachment_id === photoData.attachment.id,
    JSON.stringify({ status: photoRes.status, data: photoData, count: tINWithPhoto.data?.transfer?.deadline?.tag_photo_count }),
  );
  const photoFile = await fetch(`${BASE_URL}/api/attachments/${photoData.attachment?.id}/file`, {
    headers: { Cookie: staffCookie },
  });
  check("Uploaded tag photo file is served", photoFile.status === 200 && (photoFile.headers.get("content-type") ?? "").includes("image/png"), String(photoFile.status));

  // ================================================================ 18: completion turns blue
  const tComp = await createTransfer(staffCookie, "COMP", ohLocationId, "VIP Motors OH", {
    purchase_state: "OH",
    purchase_date: addDays(today, -1),
    temp_tag_issue_date: today,
    temp_tag_number: `OHCOMP-${suffix}`,
  });
  await request(staffCookie, "POST", `/api/transfers/${tComp.id}/payments`, {
    payment_status: "paid",
    amount_due: 250,
    amount_received: 250,
    date_received: today,
    payment_method: "cash",
    payment_notes: "QA paid before completion",
  });
  const compForm = new FormData();
  compForm.append("entityType", "customer_transfer");
  compForm.append("entityId", tComp.id);
  compForm.append("category", "title_completion");
  compForm.append("file", new Blob([TINY_PNG], { type: "image/png" }), `qa-completion-doc-${suffix}.png`);
  const compUploadRes = await fetch(`${BASE_URL}/api/attachments`, {
    method: "POST",
    headers: { Cookie: staffCookie },
    body: compForm,
  });
  const compUploadData = await compUploadRes.json().catch(() => ({}));
  if (compUploadData?.attachment?.id) seeded.attachmentIds.push(compUploadData.attachment.id);
  check(
    "Title completion document uploads under Title Completion Document category",
    compUploadRes.status === 201 &&
      compUploadData.attachment?.category === "title_completion" &&
      compUploadData.attachment?.entity_type === "customer_transfer",
    JSON.stringify(compUploadData),
  );
  const compRes = await request(staffCookie, "POST", `/api/transfers/${tComp.id}/complete`, {
    completion_date: today,
    completed_by_employee_id: staff.id,
    completion_notes: "QA title completed and documents collected",
  });
  const compDetail = await detail(staffCookie, tComp.id);
  const compTransfer = await getJson(staffCookie, `/api/transfers/${tComp.id}`);
  const compTitleTx = await one("SELECT id FROM title_transactions WHERE customer_transfer_id = $1 LIMIT 1", [tComp.id]);
  const compTitleRecord = await one("SELECT title_status, title_holder FROM title_records WHERE vehicle_id = $1", [tComp.vehicle.id]);
  check(
    "18. Completed title transfer turns blue and preserves target, tag expiration and payment history",
    compRes.status === 200 &&
      compRes.data.record.priority === "completed" &&
      compRes.data.record.priorityLabel === "Completed" &&
      compRes.data.record.priorityMeta?.colorName === "Blue" &&
      compRes.data.record.priorityMeta?.badgeClassName.includes("blue") &&
      compRes.data.record.isCompleted === true &&
      compRes.data.record.completedWithRecord === true &&
      compRes.data.record.payment_status === "paid" &&
      dateOnly(compRes.data.record.target_completion_date) === dateOnly(tComp.deadline.target_completion_date) &&
      dateOnly(compRes.data.record.tag_expiration_date) === dateOnly(tComp.deadline.tag_expiration_date) &&
      compTransfer.data.transfer.status === "completed" &&
      dateOnly(compTransfer.data.transfer.date_completed) === today &&
      Boolean(compTitleTx) &&
      compTitleRecord?.title_status === "with_customer",
    JSON.stringify({
      compRes: compRes.data?.record,
      transferStatus: compTransfer.data?.transfer?.status,
      titleRecord: compTitleRecord,
    }),
  );
  check(
    "Completion captures actual date, employee, notes, documents and keeps calculation history",
    compDetail?.completion?.actual_completion_date === today &&
      compDetail.completion.completed_by_employee_id === staff.id &&
      compDetail.completion.completion_notes === "QA title completed and documents collected" &&
      compDetail.completion.created_by === staff.id &&
      compDetail.calculations.length >= 1 &&
      compDetail.calculations.some((row) => row.trigger === "create") &&
      compDetail.payments.some((row) => row.payment_status === "paid" && row.amount_received === 250) &&
      compDetail.tagRecords.length >= 1 &&
      compDetail.tagRecords[0].effective_expiration_date === dateOnly(tComp.deadline.tag_expiration_date) &&
      compDetail.activity.some((row) => row.activity_type === "completed"),
    JSON.stringify({ completion: compDetail?.completion, activity: compDetail?.activity?.map((row) => row.activity_type) }),
  );
  const compAttachments = await getJson(
    staffCookie,
    `/api/attachments?entityType=customer_transfer&entityId=${tComp.id}`,
  );
  check(
    "Completion documents remain attached to the same customer title transfer record",
    compAttachments.data?.attachments?.some(
      (attachment) => attachment.category === "title_completion" && attachment.id === compUploadData.attachment?.id,
    ),
    JSON.stringify(compAttachments.data?.attachments),
  );

  // ================================================================ 19: board, filters, dashboard, profiles, weekly summary
  const allDeadlines = await getJson(staffCookie, "/api/title-deadlines");
  const allRecords = allDeadlines.data?.records ?? [];
  const summary = allDeadlines.data?.summary;
  check(
    "Customer Title Deadlines API returns all records with summary counts",
    allDeadlines.status === 200 &&
      allRecords.length === seeded.transferIds.filter(Boolean).length &&
      summary &&
      summary.total === allRecords.length &&
      summary.completed >= 1 &&
      summary.overdue >= 1 &&
      summary.urgent >= 1 &&
      summary.dueSoon >= 1 &&
      summary.onTrack >= 1 &&
      summary.waitingOnCustomer >= 1,
    JSON.stringify({ total: allRecords.length, summary }),
  );
  const searchCustomer = await getJson(staffCookie, `/api/title-deadlines?search=${encodeURIComponent(tIN.lastName)}`);
  const searchVin = await getJson(staffCookie, `/api/title-deadlines?search=${tIN.vehicle.vin}`);
  const searchDeal = await getJson(staffCookie, `/api/title-deadlines?search=${tIN.dealNumber}`);
  check(
    "Keyword search finds records by customer, VIN and deal number",
    searchCustomer.data?.records?.some((row) => row.id === tIN.id) &&
      searchVin.data?.records?.some((row) => row.id === tIN.id) &&
      searchDeal.data?.records?.some((row) => row.id === tIN.id),
    JSON.stringify({
      customer: searchCustomer.data?.records?.map((r) => r.id),
      vin: searchVin.data?.records?.length,
      deal: searchDeal.data?.records?.length,
    }),
  );
  const overlap = searchCustomer.data?.records?.find((row) => row.id !== tIN.id);
  check(
    "Keyword search by customer name is specific to the customer",
    !overlap,
    JSON.stringify(searchCustomer.data?.records?.map((r) => r.id)),
  );
  const byState = await getJson(staffCookie, "/api/title-deadlines?state=IN");
  const byPriority = await getJson(staffCookie, "/api/title-deadlines?priority=overdue");
  const byEmployee = await getJson(staffCookie, `/api/title-deadlines?employeeId=${staff.id}`);
  const byLocation = await getJson(staffCookie, `/api/title-deadlines?dealershipLocationId=${kyLocationId}`);
  const byDate = await getJson(staffCookie, `/api/title-deadlines?dateFrom=${today}&dateTo=${today}`);
  check(
    "Board filters work for state, priority, assigned employee, dealership location and purchase date range",
    byState.data?.records?.length >= 3 &&
      byState.data.records.every((row) => row.purchase_state === "IN") &&
      byPriority.data?.records?.length >= 1 &&
      byPriority.data.records.every((row) => row.priority === "overdue" || row.priority === "missing_tag") &&
      byEmployee.data?.records?.length === allRecords.length &&
      byLocation.data?.records?.length === 1 &&
      byLocation.data.records[0].id === tKY.id &&
      byDate.data?.records?.length >= 5 &&
      byDate.data.records.every((row) => dateOnly(row.purchase_date) === today),
    JSON.stringify({
      state: byState.data?.records?.length,
      overdue: byPriority.data?.records?.map((r) => r.priority),
      employee: byEmployee.data?.records?.length,
      location: byLocation.data?.records?.map((r) => r.id),
      date: byDate.data?.records?.length,
    }),
  );
  const completedFilter = await getJson(staffCookie, "/api/title-deadlines?priority=completed");
  const waitingFilter = await getJson(staffCookie, "/api/title-deadlines?priority=waiting_customer");
  check(
    "Completed filter returns completed records; Waiting on Customer filter surfaces outstanding customer items without hiding higher-risk priority",
    completedFilter.data?.records?.some((row) => row.id === tComp.id) &&
      completedFilter.data.records.every((row) => row.priority === "completed") &&
      waitingFilter.data?.records?.length === 1 &&
      waitingFilter.data.records[0].id === tOverdue.id &&
      waitingFilter.data.records[0].isWaitingOnCustomer === true &&
      waitingFilter.data.records[0].priority === "overdue",
    JSON.stringify({
      completed: completedFilter.data?.records?.map((r) => r.id),
      waiting: waitingFilter.data?.records?.map((r) => [r.id, r.priority, r.isWaitingOnCustomer]),
    }),
  );

  // Board page + mobile-friendly markup
  const boardPage = await getPage(adminCookie, "/title-deadlines");
  check(
    "Customer Title Deadlines page renders cards, priority colors, filters and required fields",
    boardPage.status === 200 &&
      boardPage.html.includes("Customer Title Deadlines") &&
      boardPage.html.includes(tIN.lastName) &&
      boardPage.html.includes(tIN.vehicle.vin) &&
      boardPage.html.includes(tIN.dealNumber) &&
      boardPage.html.includes("Temporary tag expiration") &&
      boardPage.html.includes("Target completion") &&
      boardPage.html.includes("Days remaining") &&
      boardPage.html.includes("Assigned employee") &&
      boardPage.html.includes("PAYMENT WINDOW CONFLICT") &&
      boardPage.html.includes("Missing Tag Expiration") &&
      boardPage.html.includes("Update payment") &&
      boardPage.html.includes("<article") &&
      !boardPage.html.includes("<table") &&
      boardPage.html.includes('name="viewport"') &&
      boardPage.html.includes("width=device-width") &&
      boardPage.html.includes("Search") &&
      boardPage.html.includes("Purchase state") &&
      boardPage.html.includes("Dealership location") &&
      boardPage.html.includes("Purchase date from"),
    `status=${boardPage.status} len=${boardPage.html.length}`,
  );
  const filteredBoardPage = await getPage(adminCookie, `/title-deadlines?search=${encodeURIComponent(tIN.vehicle.vin)}`);
  check(
    "Board search filter renders the matching customer record",
    filteredBoardPage.status === 200 &&
      filteredBoardPage.html.includes(tIN.lastName) &&
      !filteredBoardPage.html.includes(tKY.lastName),
    `status=${filteredBoardPage.status}`,
  );

  // Dashboard
  const dashboardPage = await getPage(adminCookie, "/dashboard");
  const dashboardUpcoming = allRecords.filter((row) => !row.isCompleted).slice(0, 8);
  check(
    "19. Dashboard shows six deadline summary cards and upcoming deadlines with quick urgent/overdue links",
    dashboardPage.status === 200 &&
      dashboardPage.html.includes("Top 3 Upcoming or Overdue Customer Deadlines") &&
      dashboardPage.html.includes("Quick access: Urgent") &&
      dashboardPage.html.includes("Quick access: Overdue") &&
      ["On Track", "Due Soon", "Urgent", "Overdue", "Waiting on Customer", "Completed"].every((label) =>
        dashboardPage.html.includes(label),
      ) &&
      dashboardPage.html.includes(`/transfers/${tOverdue.id}#deadline`) &&
      dashboardPage.html.includes(tOverdue.vehicle.vin) &&
      dashboardPage.html.includes("Missing Tag Expiration") &&
      dashboardUpcoming.length > 0,
    `status=${dashboardPage.status} len=${dashboardPage.html.length}`,
  );
  check(
    "Dashboard counts match the deadline API summary",
    dashboardPage.html.includes(`>${summary.onTrack}<`) &&
      dashboardPage.html.includes(`>${summary.dueSoon}<`) &&
      dashboardPage.html.includes(`>${summary.urgent}<`) &&
      dashboardPage.html.includes(`>${summary.overdue}<`) &&
      dashboardPage.html.includes(`>${summary.waitingOnCustomer}<`) &&
      dashboardPage.html.includes(`>${summary.completed}<`),
    JSON.stringify(summary),
  );

  // Customer profile + vehicle detail + transfers list
  const customerPage = await getPage(adminCookie, `/customers/${tIN.customer.id}`);
  const vehiclePage = await getPage(adminCookie, `/vehicles/${tIN.vehicle.id}`);
  const transfersPage = await getPage(adminCookie, "/transfers?search=" + encodeURIComponent(tIN.lastName));
  check(
    "19. Customer profile shows the same title deadline record with priority and direct link",
    customerPage.status === 200 &&
      customerPage.html.includes("Customer Title Deadlines") &&
      customerPage.html.includes(`/transfers/${tIN.id}#deadline`) &&
      customerPage.html.includes(tIN.vehicle.vin) &&
      customerPage.html.includes("ON TRACK") &&
      customerPage.html.includes("not") &&
      customerPage.html.includes("legal deadlines"),
    `status=${customerPage.status} len=${customerPage.html.length}`,
  );
  check(
    "19. Vehicle detail shows the same title deadline record with priority and direct link",
    vehiclePage.status === 200 &&
      vehiclePage.html.includes("Customer Title Deadline") &&
      vehiclePage.html.includes(`/transfers/${tIN.id}#deadline`) &&
      vehiclePage.html.includes(tIN.lastName) &&
      vehiclePage.html.includes("ON TRACK"),
    `status=${vehiclePage.status} len=${vehiclePage.html.length}`,
  );
  check(
    "Customer Title Transfers list includes the deadline summary and link to board",
    transfersPage.status === 200 &&
      transfersPage.html.includes(tIN.lastName) &&
      transfersPage.html.includes("Customer Title Deadlines") &&
      transfersPage.html.includes(`/transfers/${tIN.id}`),
    `status=${transfersPage.status} len=${transfersPage.html.length}`,
  );

  // Weekly summary integration
  const weeklyPage = await getPage(adminCookie, `/weekly-summary?week=${weekStart}&userId=${staff.id}`);
  check(
    "19. Weekly Summary shows Customer Title Deadlines for the employee and week",
    weeklyPage.status === 200 &&
      weeklyPage.html.includes("Customer Title Deadlines") &&
      weeklyPage.html.includes(tIN.lastName) &&
      weeklyPage.html.includes(tOverdue.lastName) &&
      weeklyPage.html.includes(`/transfers/${tOverdue.id}#deadline`) &&
      weeklyPage.html.includes("not") &&
      weeklyPage.html.includes("legal"),
    `status=${weeklyPage.status} len=${weeklyPage.html.length}`,
  );

  // Transfer detail page + mobile features
  const detailPage = await getPage(adminCookie, `/transfers/${tIN.id}`);
  check(
    "Transfer detail shows deadline panel, override history, payment history, tag photo and completion controls",
    detailPage.status === 200 &&
      detailPage.html.includes("Title Deadline") &&
      detailPage.html.includes("Deadline Override") &&
      detailPage.html.includes("Payment Tracking") &&
      detailPage.html.includes("Payment History") &&
      detailPage.html.includes("Temporary Tag Photo") &&
      detailPage.html.includes("Title Completion") &&
      detailPage.html.includes("Override History") &&
      detailPage.html.includes("Deadline Calculation History") &&
      detailPage.html.includes("Deadline Activity History") &&
      detailPage.html.includes("Actual / Verified") &&
      detailPage.html.includes(tIN.deadline.ruleSummary),
    `status=${detailPage.status} len=${detailPage.html.length}`,
  );
  check(
    "20. Mobile-ready controls: card layout, prominent priority, touch targets, date inputs, camera tag photo upload",
    boardPage.html.includes("grid-cols-1") &&
      boardPage.html.includes("Update payment") &&
      boardPage.html.includes("min-h-[44px]") &&
      detailPage.html.includes('type="date"') &&
      detailPage.html.includes('capture="environment"') &&
      detailPage.html.includes('accept="image/*"') &&
      detailPage.html.includes("min-h-[44px]") &&
      detailPage.html.includes("sm:grid-cols-2") &&
      detailPage.html.includes("break-words") &&
      !detailPage.html.includes("min-w-[1200px]"),
    `board=${boardPage.html.length} detail=${detailPage.html.length}`,
  );

  // Staff can view board but does not see override form for a record
  const staffDetailPage = await getPage(staffCookie, `/transfers/${tIN.id}`);
  check(
    "Regular staff can view the record and tag photo upload but cannot see override controls",
    staffDetailPage.status === 200 &&
      staffDetailPage.html.includes("Temporary Tag Photo") &&
      !staffDetailPage.html.includes("Override deadline") &&
      !staffDetailPage.html.includes('aria-label="Override deadline"') &&
      staffDetailPage.html.includes("Deadline overrides are restricted"),
    `status=${staffDetailPage.status}`,
  );

  // Administrator tag rules page
  const rulesPage = await getPage(adminCookie, "/settings/tag-rules");
  const staffRulesPage = await getPage(staffCookie, "/settings/tag-rules");
  check(
    "Administrator tag rules screen renders rules, version history controls, add/edit/deactivate and deadline settings; staff is denied",
    rulesPage.status === 200 &&
      rulesPage.html.includes("Temporary Tag Rules") &&
      rulesPage.html.includes("Dealer-issued interim plate") &&
      rulesPage.html.includes("Purchaser temporary motor vehicle registration") &&
      rulesPage.html.includes("Dealer-issued temporary registration plate") &&
      rulesPage.html.includes("Deadline Settings") &&
      rulesPage.html.includes("View versions") &&
      rulesPage.html.includes("Edit rule") &&
      rulesPage.html.includes("Deactivate") &&
      rulesPage.html.includes("Add State / Tag Rule") &&
      rulesPage.html.includes("Official source URL") &&
      rulesPage.html.includes("Last verified date") &&
      rulesPage.html.includes("Administrator notes") &&
      (staffRulesPage.status === 307 || staffRulesPage.status === 403 || !staffRulesPage.html.includes("State Temporary Tag Rules")),
    `admin=${rulesPage.status} staff=${staffRulesPage.status} loc=${staffRulesPage.headers.get("location")}`,
  );

  // Transfer page for completed record shows blue badge
  const completedPage = await getPage(adminCookie, `/transfers/${tComp.id}`);
  check(
    "Completed transfer page shows blue Completed priority and recorded completion details",
    completedPage.status === 200 &&
      completedPage.html.includes("bg-blue-600") &&
      completedPage.html.includes("COMPLETED") &&
      completedPage.html.includes("QA title completed and documents collected") &&
      completedPage.html.includes("qa-completion-doc-"),
    `status=${completedPage.status} len=${completedPage.html.length}`,
  );

  const failed = results.filter((row) => !row.pass);
  console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) {
    console.log("FAILED CHECKS:");
    for (const row of failed) console.log(` - ${row.name}${row.detail ? ` — ${row.detail}` : ""}`);
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error("QA ABORTED:", error);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
}
