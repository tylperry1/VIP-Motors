/**
 * End-to-end QA for the unified contact database and location-aware time clock.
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

const suffix = Date.now().toString(36);
const digits = String(Date.now()).slice(-4);
const results = [];
const cleanup = {
  contactIds: [],
  customerIds: [],
  dealerIds: [],
  vehicleIds: [],
  titleRecordIds: [],
  transactionIds: [],
  transferIds: [],
  timeEntryIds: [],
  rateId: null,
  locationRename: null,
  staffId: null,
};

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
  const response = await fetch(`${BASE_URL}${path}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const type = response.headers.get("content-type") ?? "";
  const data = type.includes("application/json") ? await response.json().catch(() => null) : await response.text();
  return { status: response.status, ok: response.ok, data };
}

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

function mondayOf(dateIso) {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

async function main() {
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const manager = await login(MANAGER_EMAIL, MANAGER_PASSWORD);
  const staff = await login(STAFF_EMAIL, STAFF_PASSWORD);
  const staffUser = await one("SELECT id FROM users WHERE email = $1", [STAFF_EMAIL]);
  cleanup.staffId = staffUser.id;

  const locIn = await one("SELECT id, name FROM locations WHERE lower(name) = 'vip motors in'");
  const locOh = await one("SELECT id, name FROM locations WHERE lower(name) = 'vip motors oh'");
  const locCincy = await one("SELECT id, name FROM locations WHERE lower(name) = 'vip cincy'");
  const locBmv = await one("SELECT id, name FROM locations WHERE lower(name) = 'bmv'");
  check("Shared dealership directory has IN, OH, Cincy and BMV entries", Boolean(locIn && locOh && locCincy && locBmv));

  /* ------------------------------------------------ contacts */
  const contactCountBefore = Number((await one("SELECT count(*)::int AS n FROM contacts")).n);

  // 1. Create a customer.
  const customerBody = {
    first_name: "QAContact",
    last_name: `Cust${suffix}`,
    phone: `513-555-${digits}`,
    email: `qa-cust-${suffix}@example.test`,
    dealership_location: locIn.name,
  };
  const createCustomer = await request(admin, "POST", "/api/customers", customerBody);
  const customer = createCustomer.data?.customer;
  check("QA-1 Create a customer via API", createCustomer.status === 201 && Boolean(customer?.id), `${createCustomer.status} ${JSON.stringify(createCustomer.data)}`);
  if (customer?.id) cleanup.customerIds.push(customer.id);
  if (customer) cleanup.contactIds.push(customer.contact_id);
  const custContact = await one(
    `SELECT ct.id, ct.contact_number,
            (SELECT array_agg(role::text ORDER BY role) FROM contact_roles WHERE contact_id = ct.id) AS roles
       FROM contacts ct WHERE ct.id = $1`,
    [customer?.contact_id ?? null],
  );
  check("Customer is linked to a contact with the customer role", Boolean(custContact && custContact.roles?.includes("customer")) && customer?.contact_id === custContact.id);
  const custPage = await request(admin, "GET", `/customers/${customer?.id}`);
  check("Customer profile page renders", custPage.status === 200 && String(custPage.data).includes("Contact Record"));

  // 2. Create a dealer.
  const dealerBody = {
    name: `QA Dealer ${suffix}`,
    contact_name: "Qa Person",
    phone: `513-556-${digits}`,
    email: `qa-dealer-${suffix}@example.test`,
    state: "OH",
    license_number: `LIC-${suffix}`,
    license_state: "OH",
  };
  const createDealer = await request(admin, "POST", "/api/dealers", dealerBody);
  const dealer = createDealer.data?.dealer;
  check("QA-2 Create a dealer via API", createDealer.status === 201 && Boolean(dealer?.id), `${createDealer.status} ${JSON.stringify(createDealer.data)}`);
  if (dealer?.id) cleanup.dealerIds.push(dealer.id);
  if (dealer?.contact_id) cleanup.contactIds.push(dealer.contact_id);
  const dealerContact = await one(
    `SELECT ct.id, (SELECT array_agg(role::text ORDER BY role) FROM contact_roles WHERE contact_id = ct.id) AS roles
       FROM contacts ct WHERE ct.id = $1`,
    [dealer?.contact_id ?? null],
  );
  check("Dealer is linked to a contact with the dealer role", Boolean(dealerContact && dealerContact.roles?.includes("dealer")));

  // 3. Add a second role to an existing contact (customer -> both).
  const roleAdd = await request(admin, "POST", `/api/contacts/${customer?.contact_id}/roles`, { role: "dealer" });
  check("QA-3 Add dealer role to existing customer contact", [200, 201].includes(roleAdd.status) && Boolean(roleAdd.data?.dealerId), `${roleAdd.status} ${JSON.stringify(roleAdd.data)}`);
  if (roleAdd.data?.dealerId) cleanup.dealerIds.push(roleAdd.data.dealerId);
  const bothContact = await one(
    `SELECT (SELECT array_agg(role::text ORDER BY role) FROM contact_roles WHERE contact_id = $1) AS roles,
            (SELECT id FROM customers WHERE contact_id = $1) AS customer_id,
            (SELECT id FROM dealers WHERE contact_id = $1) AS dealer_id
       FROM contacts WHERE id = $1`,
    [customer?.contact_id],
  );
  check(
    "Role change keeps one contact with both roles and preserves the original customer",
    bothContact?.customer_id === customer?.id && Boolean(bothContact?.dealer_id) && bothContact?.roles?.includes("customer") && bothContact?.roles?.includes("dealer"),
  );
  const promoDealerId = roleAdd.data?.dealerId ?? bothContact?.dealer_id;
  const promoDealerPage = await request(admin, "GET", `/dealers/${promoDealerId}`);
  check(
    "Promoted dealer profile shows business info and both roles",
    promoDealerPage.status === 200 && String(promoDealerPage.data).includes(customerBody.last_name) && String(promoDealerPage.data).includes("Customer"),
  );

  // 4. Search for an existing contact before creating another.
  const dupCheck = await request(
    admin,
    "GET",
    `/api/contacts/check-duplicates?${new URLSearchParams({ first_name: customerBody.first_name, last_name: customerBody.last_name, phone: customerBody.phone, email: customerBody.email })}`,
  );
  const dupMatch = (dupCheck.data?.duplicates ?? []).find((match) => match.contact_id === customer.contact_id);
  check(
    "QA-4 Duplicate search finds the existing contact by name, phone and email",
    Boolean(dupMatch && dupMatch.reasons.length >= 3),
    JSON.stringify(dupCheck.data),
  );
  const dupCustomerAttempt = await request(admin, "POST", "/api/customers", customerBody);
  check("Duplicate customer creation is blocked with possible matches", dupCustomerAttempt.status === 409 && (dupCustomerAttempt.data?.duplicates ?? []).length > 0, `${dupCustomerAttempt.status}`);
  const contactCountMid = Number((await one("SELECT count(*)::int AS n FROM contacts")).n);
  const reuseExisting = await request(admin, "POST", "/api/customers", { existing_contact_id: customer.contact_id });
  const contactCountAfterReuse = Number((await one("SELECT count(*)::int AS n FROM contacts")).n);
  check(
    "Use existing contact returns the same customer and creates no contact copy",
    reuseExisting.ok && reuseExisting.data?.customer?.id === customer.id && contactCountAfterReuse === contactCountMid,
    `${reuseExisting.status} ${JSON.stringify(reuseExisting.data)}`,
  );
  // Promote an existing dealer-only contact to customer instead of creating a duplicate.
  const reuseDealerAsCustomer = await request(admin, "POST", "/api/customers", { existing_contact_id: dealer.contact_id });
  if (reuseDealerAsCustomer.data?.customer?.id) cleanup.customerIds.push(reuseDealerAsCustomer.data.customer.id);
  const dealerContactAfter = await one(
    `SELECT (SELECT array_agg(role::text ORDER BY role) FROM contact_roles WHERE contact_id = $1) AS roles,
            (SELECT count(*)::int FROM contacts WHERE id = $1) AS n
       FROM contacts WHERE id = $1`,
    [dealer.contact_id],
  );
  check(
    "Existing dealer contact can gain Customer role without another contact record",
    reuseDealerAsCustomer.ok && dealerContactAfter?.roles?.includes("customer") && dealerContactAfter?.roles?.includes("dealer") && dealerContactAfter?.n === 1,
    `${reuseDealerAsCustomer.status} ${JSON.stringify(reuseDealerAsCustomer.data)}`,
  );
  const allContacts = await request(admin, "GET", `/api/contacts?search=${encodeURIComponent(customerBody.last_name)}`);
  check("Central Contacts search finds contacts by name", allContacts.ok && (allContacts.data?.contacts ?? []).some((c) => c.id === customer.contact_id));
  const contactsPage = await request(admin, "GET", "/contacts");
  check("Central Contacts screen renders", contactsPage.status === 200 && String(contactsPage.data).includes("Possible Duplicate Review"));

  // 5. Select a dealer in Title Management (dealer handoff).
  const vin = `QAT${suffix.toUpperCase()}`.slice(0, 17).padEnd(17, "0");
  const vehicle = await one(
    `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, dealership_location_id, created_by)
     VALUES ($1, 2020, 'QA', $2, 'in_inventory', $3, $4, $5) RETURNING id`,
    [vin, `Model${suffix}`, locIn.name, locIn.id, staffUser.id],
  );
  cleanup.vehicleIds.push(vehicle.id);
  const titleRecord = await one(
    "INSERT INTO title_records (vehicle_id, title_status, title_location, title_location_id) VALUES ($1, 'in_house', $2, $3) RETURNING id",
    [vehicle.id, locIn.name, locIn.id],
  );
  cleanup.titleRecordIds.push(titleRecord.id);
  const handoff = await request(admin, "POST", `/api/vehicles/${vehicle.id}/transactions`, {
    transaction_type: "dealer_handoff",
    transaction_date: todayIso(),
    party_type: "dealer",
    party_name: dealerBody.name,
    dealer_id: dealer.id,
    new_holder: "Another dealer",
    new_location: "Another dealer",
    notes: "QA dealer handoff",
  });
  check("QA-5 Dealer selected for title handoff", handoff.status === 201 && Boolean(handoff.data?.transaction?.id), `${handoff.status} ${JSON.stringify(handoff.data)}`);
  if (handoff.data?.transaction?.id) cleanup.transactionIds.push(handoff.data.transaction.id);
  const handoffRow = await one("SELECT dealer_id, party_type FROM title_transactions WHERE id = $1", [handoff.data?.transaction?.id ?? null]);
  check("Title handoff activity is linked to the dealer profile", handoffRow?.dealer_id === dealer.id && handoffRow?.party_type === "dealer");
  const dealerProfileAfter = await request(admin, "GET", `/dealers/${dealer.id}`);
  check(
    "Dealer profile shows linked vehicles and title handoffs",
    dealerProfileAfter.status === 200 && String(dealerProfileAfter.data).includes(vin) && String(dealerProfileAfter.data).includes("Title Handoffs") && String(dealerProfileAfter.data).includes(dealerBody.license_number),
  );

  // 6. Select a customer in a title transfer.
  const transfer = await request(admin, "POST", "/api/transfers", {
    vehicle_id: vehicle.id,
    customer_id: customer.id,
    date_requested: todayIso(),
    status: "needs_transfer",
    notes: "QA customer transfer",
    dealership_location_id: locIn.id,
    purchase_state: "IN",
    purchase_date: todayIso(),
    tag_confirmed: true,
  });
  check("QA-6 Customer selected for a title transfer", transfer.status === 201 && Boolean(transfer.data?.transfer?.id), `${transfer.status} ${JSON.stringify(transfer.data)}`);
  if (transfer.data?.transfer?.id) cleanup.transferIds.push(transfer.data.transfer.id);
  const custTimeline = await one("SELECT customer_id FROM customer_transfers WHERE id = $1", [transfer.data?.transfer?.id ?? null]);
  check("Customer title transfer stays linked to the customer profile", custTimeline?.customer_id === customer.id);

  // 7. Profiles display correct relationships.
  const custProfileAfter = await request(admin, "GET", `/customers/${customer.id}`);
  check(
    "Customer profile shows contact roles, vehicles and customer title transfers",
    custProfileAfter.status === 200 &&
      String(custProfileAfter.data).includes("Open Dealer Profile") &&
      String(custProfileAfter.data).includes(vin) &&
      String(custProfileAfter.data).includes("Customer Title Transfers"),
  );

  // 8. No duplicate contact records.
  const duplicateEmailRows = await one(
    "SELECT count(*)::int AS n FROM contacts WHERE merged_into_contact_id IS NULL AND lower(COALESCE(email, '')) = lower($1)",
    [customerBody.email],
  );
  const duplicateBusinessRows = await one(
    "SELECT count(*)::int AS n FROM contacts WHERE merged_into_contact_id IS NULL AND lower(btrim(COALESCE(business_name, ''))) = lower($1)",
    [dealerBody.name],
  );
  check(
    "QA-8 No duplicate contact records are created",
    Number(duplicateEmailRows.n) === 1 && Number(duplicateBusinessRows.n) === 1,
    `email=${duplicateEmailRows.n} business=${duplicateBusinessRows.n}`,
  );
  const contactCountNow = Number((await one("SELECT count(*)::int AS n FROM contacts")).n);
  check("Contact count increased only for genuinely new contacts", contactCountNow === contactCountBefore + 2, `${contactCountBefore} -> ${contactCountNow}`);

  // 9. Merge verified duplicates: preserves history and relationships.
  const dupCustomerBody = { ...customerBody, phone: `514-555-${digits}`, email: `qa-dup-${suffix}@example.test` };
  const dupCustomerRes = await request(admin, "POST", "/api/customers", { ...dupCustomerBody, confirmDuplicate: true });
  const dupCustomer = dupCustomerRes.data?.customer;
  check("Second customer with similar name can be created with confirmation", dupCustomerRes.status === 201 && Boolean(dupCustomer?.id));
  if (dupCustomer?.id) cleanup.customerIds.push(dupCustomer.id);
  if (dupCustomer?.contact_id) cleanup.contactIds.push(dupCustomer.contact_id);
  const dupVehicle = await one(
    `INSERT INTO vehicles (vin, year, make, model, customer_id, status, dealership_location, dealership_location_id)
     VALUES ($1, 2019, 'QA', $2, $3, 'in_inventory', $4, $5) RETURNING id`,
    [`QAD${suffix.toUpperCase()}`.slice(0, 17).padEnd(17, "0"), `Dup${suffix}`, dupCustomer.id, locIn.name, locIn.id],
  );
  cleanup.vehicleIds.push(dupVehicle.id);
  const dupNote = await one(
    "INSERT INTO customer_activities (customer_id, activity_type, description) VALUES ($1, 'qa.note', $2) RETURNING id",
    [dupCustomer.id, `QA activity ${suffix}`],
  );
  const dupTransfer = await one(
    `INSERT INTO customer_transfers (vehicle_id, customer_id, customer_name, date_requested, status)
     VALUES ($1, $2, $3, CURRENT_DATE, 'needs_transfer') RETURNING id`,
    [dupVehicle.id, dupCustomer.id, `QAContact Cust${suffix}`],
  );
  cleanup.transferIds.push(dupTransfer.id);
  const managerMerge = await request(manager, "POST", `/api/contacts/${customer.contact_id}/merge`, {
    source_contact_id: dupCustomer.contact_id,
  });
  check("Non-admin cannot merge contacts", managerMerge.status === 403, `${managerMerge.status}`);
  const merge = await request(admin, "POST", `/api/contacts/${customer.contact_id}/merge`, {
    source_contact_id: dupCustomer.contact_id,
    reason: "QA duplicate verification",
  });
  check("Administrator can merge verified duplicate contacts", merge.ok && merge.data?.contact?.id === customer.contact_id, `${merge.status} ${JSON.stringify(merge.data)}`);
  const movedVehicle = await one("SELECT customer_id FROM vehicles WHERE id = $1", [dupVehicle.id]);
  const movedNote = await one("SELECT customer_id FROM customer_activities WHERE id = $1", [dupNote.id]);
  const movedTransfer = await one("SELECT customer_id FROM customer_transfers WHERE id = $1", [dupTransfer.id]);
  const sourceContactRow = await one("SELECT merged_into_contact_id, is_active FROM contacts WHERE id = $1", [dupCustomer.contact_id]);
  const sourceCustomerRow = await one("SELECT archived_at FROM customers WHERE id = $1", [dupCustomer.id]);
  const mergeActivity = await one(
    "SELECT count(*)::int AS n FROM contact_activities WHERE contact_id = $1 AND activity_type = 'contact.merged'",
    [customer.contact_id],
  );
  check(
    "QA-9 Merge preserves vehicles, customer transfers, notes and audit history",
    movedVehicle?.customer_id === customer.id &&
      movedNote?.customer_id === customer.id &&
      movedTransfer?.customer_id === customer.id &&
      sourceContactRow?.merged_into_contact_id === customer.contact_id &&
      Boolean(sourceCustomerRow?.archived_at) &&
      Number(mergeActivity?.n) >= 1,
    JSON.stringify({ movedVehicle, movedNote, movedTransfer, sourceContactRow, sourceCustomerRow }),
  );
  const searchAfterMerge = await request(admin, "GET", `/api/contacts?search=${encodeURIComponent(dupCustomerBody.email)}`);
  check("Merged duplicate contact is removed from active Contacts search", !(searchAfterMerge.data?.contacts ?? []).some((c) => c.id === dupCustomer.contact_id));

  /* ------------------------------------------------ time clock */
  // Ensure staff has an hourly rate for earnings-by-location verification.
  let rate = await one(
    "SELECT id, hourly_wage FROM employee_compensation_rates WHERE user_id = $1 AND active = true ORDER BY effective_start_date DESC LIMIT 1",
    [staffUser.id],
  );
  if (!rate) {
    rate = await one(
      `INSERT INTO employee_compensation_rates (user_id, hourly_wage, pay_per_title, effective_start_date, active, notes)
       VALUES ($1, 20, 10, '2020-01-01', true, 'QA temp rate') RETURNING id, hourly_wage`,
      [staffUser.id],
    );
    cleanup.rateId = rate.id;
  }

  // Clear any active QA staff shift first.
  const activeBefore = await one("SELECT id FROM time_entries WHERE user_id = $1 AND clock_out IS NULL AND deleted_at IS NULL", [staffUser.id]);
  if (activeBefore) {
    await request(staff, "POST", "/api/timesheet/clock", { action: "out" });
  }

  // 1. Clock in requires a dealership location; BMV location is rejected.
  const noLoc = await request(staff, "POST", "/api/timesheet/clock", { action: "in" });
  check("Clock in without a location is rejected", noLoc.status === 400, `${noLoc.status}`);
  const bmvClock = await request(staff, "POST", "/api/timesheet/clock", { action: "in", location_id: locBmv.id });
  check("BMV directory entry cannot be used for time tracking", bmvClock.status === 400, `${bmvClock.status} ${JSON.stringify(bmvClock.data)}`);
  const clockInIn = await request(staff, "POST", "/api/timesheet/clock", { action: "in", location_id: locIn.id });
  const inEntry = clockInIn.data?.entry;
  if (inEntry?.id) cleanup.timeEntryIds.push(inEntry.id);
  check(
    "TC-1 Clock in at VIP Motors IN saves the location",
    clockInIn.ok && inEntry?.location_id === locIn.id && inEntry?.location_name === "VIP Motors IN",
    `${clockInIn.status} ${JSON.stringify(clockInIn.data)}`,
  );
  const activeDb = await one("SELECT location_id, location_name_snapshot FROM time_entries WHERE id = $1", [inEntry?.id ?? null]);
  check("Clock-in location is persisted with a name snapshot", activeDb?.location_id === locIn.id && activeDb?.location_name_snapshot === "VIP Motors IN");
  // Prevent a second active shift.
  const secondActive = await request(staff, "POST", "/api/timesheet/clock", { action: "in", location_id: locOh.id });
  check("Second active shift for the same employee is blocked", secondActive.status === 409, `${secondActive.status}`);

  // 2. Clock out keeps location and calculates total hours.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const clockOutIn = await request(staff, "POST", "/api/timesheet/clock", { action: "out", break_minutes: 0 });
  check(
    "TC-2 Clock out keeps the original VIP Motors IN location and saves hours",
    clockOutIn.ok && clockOutIn.data?.entry?.location_id === locIn.id && clockOutIn.data?.entry?.location_name === "VIP Motors IN" && clockOutIn.data?.entry?.clock_out && clockOutIn.data?.entry?.total_hours !== null,
    `${clockOutIn.status} ${JSON.stringify(clockOutIn.data)}`,
  );

  // 3. Clock in at VIP Motors OH as a separate shift.
  const clockInOh = await request(staff, "POST", "/api/timesheet/clock", { action: "in", location_id: locOh.id });
  const ohEntry = clockInOh.data?.entry;
  if (ohEntry?.id) cleanup.timeEntryIds.push(ohEntry.id);
  check("TC-3 Clock in at VIP Motors OH creates a separate shift", clockInOh.ok && ohEntry?.id !== inEntry?.id && ohEntry?.location_id === locOh.id);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const clockOutOh = await request(staff, "POST", "/api/timesheet/clock", { action: "out", break_minutes: 0 });
  check("TC-4 Two shifts are recorded separately with their own locations", clockOutOh.ok && ohEntry?.id !== inEntry?.id);

  // Manual entries for clear weekly hours/earnings checks.
  const today = todayIso();
  const monday = mondayOf(today);
  const manualMissingLoc = await request(staff, "POST", "/api/timesheet", {
    clock_in: `${today}T08:00`,
    clock_out: `${today}T10:00`,
    break_minutes: 0,
    notes: "QA manual missing location",
  });
  check("Manual entry requires a dealership location", manualMissingLoc.status === 400, `${manualMissingLoc.status}`);
  const manualMissingNotes = await request(staff, "POST", "/api/timesheet", {
    clock_in: `${today}T08:00`,
    clock_out: `${today}T10:00`,
    break_minutes: 0,
    location_id: locIn.id,
  });
  check("Manual entry requires notes explaining the correction", manualMissingNotes.status === 400, `${manualMissingNotes.status}`);
  const manualIn = await request(staff, "POST", "/api/timesheet", {
    clock_in: `${today}T08:00`,
    clock_out: `${today}T10:00`,
    break_minutes: 0,
    location_id: locIn.id,
    notes: "QA manual IN shift",
  });
  const manualInId = manualIn.data?.entry?.id;
  if (manualInId) cleanup.timeEntryIds.push(manualInId);
  check("TC-7 Manual entry with location and notes is saved", manualIn.status === 201 && Boolean(manualInId), `${manualIn.status} ${JSON.stringify(manualIn.data)}`);
  const manualOh = await request(staff, "POST", "/api/timesheet", {
    clock_in: `${today}T10:30`,
    clock_out: `${today}T13:30`,
    break_minutes: 0,
    location_id: locOh.id,
    notes: "QA manual OH shift",
  });
  const manualOhId = manualOh.data?.entry?.id;
  if (manualOhId) cleanup.timeEntryIds.push(manualOhId);
  check("Second manual shift at OH is saved separately", manualOh.status === 201 && Boolean(manualOhId));

  // Manual correction with audit trail.
  const correctNoReason = await request(staff, "PATCH", `/api/timesheet/entries/${manualInId}`, {
    clock_in: `${today}T08:00`,
    clock_out: `${today}T10:00`,
    break_minutes: 0,
    notes: "QA manual IN shift",
    location_id: locIn.id,
  });
  check("Correction without a reason is rejected", correctNoReason.status === 400, `${correctNoReason.status}`);
  const correction = await request(staff, "PATCH", `/api/timesheet/entries/${manualInId}`, {
    clock_in: `${today}T08:00`,
    clock_out: `${today}T10:15`,
    break_minutes: 15,
    notes: "QA corrected IN shift",
    location_id: locIn.id,
    reason: "QA correction test",
  });
  const auditRow = await one(
    "SELECT changed_by, reason, action FROM time_entry_audits WHERE time_entry_id = $1 AND action = 'correction' ORDER BY changed_at DESC LIMIT 1",
    [manualInId],
  );
  check(
    "TC-7 Manual correction saves hours, who changed it, when, and keeps location",
    correction.ok && correction.data?.entry?.total_hours === 2 && correction.data?.entry?.location_id === locIn.id && auditRow?.changed_by === staffUser.id && auditRow?.reason === "QA correction test",
    `${correction.status} ${JSON.stringify(correction.data)} audit=${JSON.stringify(auditRow)}`,
  );

  // 5 & 6. Weekly summary by location and hourly earnings by location.
  // Hourly earnings count approved time entries only.
  for (const entryId of cleanup.timeEntryIds) {
    if (!entryId) continue;
    await request(admin, "PATCH", `/api/timesheet/entries/${entryId}`, { action: "approve" });
  }
  const weekly = await request(staff, "GET", `/api/weekly-summary?week=${monday}&userId=${staffUser.id}`);
  const report = weekly.data?.report;
  const breakdown = report?.timesheet?.by_location ?? [];
  const inBreakdown = breakdown.find((row) => row.location_id === locIn.id);
  const ohBreakdown = breakdown.find((row) => row.location_id === locOh.id);
  const sumLocationHours = breakdown.reduce((sum, row) => sum + row.hours, 0);
  check(
    "TC-5 Weekly summary has a location breakdown with IN, OH and matching total hours",
    weekly.ok &&
      Boolean(inBreakdown && ohBreakdown) &&
      inBreakdown.hours >= 2 &&
      ohBreakdown.hours >= 3 &&
      Math.abs(sumLocationHours - report.timesheet.total_hours) < 0.011,
    JSON.stringify({ inBreakdown, ohBreakdown, total: report?.timesheet?.total_hours, sum: sumLocationHours }),
  );
  const countedEntries = (report?.timesheet?.entries ?? []).filter((entry) => entry.counted);
  const inExpected = countedEntries.filter((entry) => entry.location_id === locIn.id).reduce((sum, entry) => sum + (entry.hours ?? 0), 0);
  const ohExpected = countedEntries.filter((entry) => entry.location_id === locOh.id).reduce((sum, entry) => sum + (entry.hours ?? 0), 0);
  check(
    "Location breakdown does not double count shifts",
    inBreakdown && ohBreakdown && Math.abs(inBreakdown.hours - inExpected) < 0.011 && Math.abs(ohBreakdown.hours - ohExpected) < 0.011,
    `${JSON.stringify({ inBreakdown: inBreakdown?.hours, inExpected, ohBreakdown: ohBreakdown?.hours, ohExpected })}`,
  );
  const earningsLocations = report?.earnings?.location_breakdown ?? [];
  const inEarn = earningsLocations.find((row) => row.location_id === locIn.id);
  const ohEarn = earningsLocations.find((row) => row.location_id === locOh.id);
  const expectedWage = Number(rate.hourly_wage);
  check(
    "TC-6 Hourly earnings by location use the employee's rate and total matches hourly earnings",
    Boolean(inEarn && ohEarn) &&
      Math.abs(inEarn.hourly_wage - expectedWage) < 0.011 &&
      Math.abs(ohEarn.hourly_wage - expectedWage) < 0.011 &&
      Math.abs(inEarn.hourly_earnings - inEarn.hours * expectedWage) < 0.05 &&
      Math.abs(ohEarn.hourly_earnings - ohEarn.hours * expectedWage) < 0.05 &&
      Math.abs(earningsLocations.reduce((sum, row) => sum + row.hourly_earnings, 0) - report.earnings.hourly_earnings) < 0.05,
    JSON.stringify({ inEarn, ohEarn, totalHourly: report?.earnings?.hourly_earnings, rate: expectedWage }),
  );
  const weeklyPage = await request(staff, "GET", `/weekly-summary?week=${monday}&userId=${staffUser.id}`);
  const weeklyHtml = String(weeklyPage.data);
  check(
    "Weekly summary page displays location breakdown and earnings by location",
    weeklyPage.status === 200 &&
      weeklyHtml.includes("Hours by Dealership Location") &&
      weeklyHtml.includes("Hours &amp; Hourly Earnings by Dealership Location") &&
      weeklyHtml.includes("VIP Motors IN") &&
      weeklyHtml.includes("VIP Motors OH"),
  );

  // 9. Editing the location name and default location does not rewrite history.
  const oldInName = locIn.name;
  cleanup.locationRename = { id: locIn.id, name: oldInName };
  const rename = await request(admin, "PATCH", `/api/locations/${locIn.id}`, { name: `${oldInName} QA ${suffix}` });
  const snapshotAfterRename = await one("SELECT location_name_snapshot FROM time_entries WHERE id = $1", [manualInId]);
  const tsAfterRename = await request(staff, "GET", `/api/timesheet?from=${today}&to=${today}&userId=${staffUser.id}`);
  const renamedEntry = (tsAfterRename.data?.entries ?? []).find((entry) => entry.id === manualInId);
  check(
    "TC-9 Editing the dealership directory does not rewrite historical time entries",
    rename.ok && snapshotAfterRename?.location_name_snapshot === oldInName && renamedEntry?.location_name === oldInName,
    `${rename.status} snapshot=${snapshotAfterRename?.location_name_snapshot} shown=${renamedEntry?.location_name}`,
  );
  await request(admin, "PATCH", `/api/locations/${locIn.id}`, { name: oldInName });
  cleanup.locationRename = null;
  await pool.query("UPDATE users SET default_location_id = $1 WHERE id = $2", [locOh.id, staffUser.id]);
  const snapshotAfterDefault = await one("SELECT location_id, location_name_snapshot FROM time_entries WHERE id = $1", [manualInId]);
  check(
    "Changing an employee's default location does not rewrite historical time entries",
    snapshotAfterDefault?.location_id === locIn.id && snapshotAfterDefault?.location_name_snapshot === oldInName,
  );
  await pool.query("UPDATE users SET default_location_id = NULL WHERE id = $1", [staffUser.id]);

  // 8. Mobile clock UI checks (searchable selector, required location, large buttons).
  const dash = await request(staff, "GET", "/dashboard");
  const dashHtml = String(dash.data);
  check(
    "Dashboard clock widget has required location selector and Clock In button",
    dash.status === 200 &&
      dashHtml.includes("Dealership location (required)") &&
      /Clock (In|Out)/.test(dashHtml) &&
      dashHtml.includes("Search dealership locations") === false,
  );
  const tsPage = await request(staff, "GET", "/timesheet");
  const tsHtml = String(tsPage.data);
  check(
    "Timesheet page shows dealership location selector and mobile clock widget",
    tsPage.status === 200 &&
      tsHtml.includes("Dealership location (required)") &&
      /Clock (In|Out)/.test(tsHtml) &&
      tsHtml.includes("quick-clock-location"),
  );
}

let failed = false;
try {
  await main();
} catch (error) {
  failed = true;
  console.error("QA crashed:", error);
  check("QA suite completed without crashing", false, String(error));
} finally {
  try {
    if (cleanup.rateId) await pool.query("DELETE FROM employee_compensation_rates WHERE id = $1", [cleanup.rateId]);
    for (const id of cleanup.timeEntryIds.filter(Boolean)) {
      await pool.query("DELETE FROM time_entry_audits WHERE time_entry_id = $1", [id]);
      await pool.query("DELETE FROM time_entries WHERE id = $1", [id]);
    }
    for (const id of cleanup.transactionIds.filter(Boolean)) {
      await pool.query("DELETE FROM attachments WHERE entity_type = 'title_transaction' AND entity_id = $1", [id]);
      await pool.query("DELETE FROM title_transactions WHERE id = $1", [id]);
    }
    for (const id of cleanup.transferIds.filter(Boolean)) {
      await pool.query("DELETE FROM attachments WHERE entity_type = 'customer_transfer' AND entity_id = $1", [id]);
      await pool.query("DELETE FROM customer_transfers WHERE id = $1", [id]);
    }
    for (const id of cleanup.vehicleIds.filter(Boolean)) {
      await pool.query("DELETE FROM title_records WHERE vehicle_id = $1", [id]);
      await pool.query("DELETE FROM customer_vehicles WHERE vehicle_id = $1", [id]);
      await pool.query("DELETE FROM deals WHERE vehicle_id = $1", [id]);
      await pool.query("DELETE FROM vehicles WHERE id = $1", [id]);
    }
    for (const id of cleanup.customerIds.filter(Boolean)) {
      await pool.query("DELETE FROM customer_activities WHERE customer_id = $1", [id]);
      await pool.query("DELETE FROM customer_vehicles WHERE customer_id = $1", [id]);
      await pool.query("DELETE FROM expenses WHERE customer_id = $1", [id]);
      await pool.query("DELETE FROM customers WHERE id = $1", [id]);
    }
    for (const id of cleanup.dealerIds.filter(Boolean)) {
      await pool.query("DELETE FROM expenses WHERE dealer_id = $1", [id]);
      await pool.query("DELETE FROM title_transactions WHERE dealer_id = $1", [id]);
      await pool.query("DELETE FROM dealers WHERE id = $1", [id]);
    }
    for (const id of cleanup.contactIds.filter(Boolean)) {
      await pool.query("DELETE FROM contacts WHERE id = $1", [id]);
    }
    if (cleanup.locationRename) {
      await pool.query("UPDATE locations SET name = $2 WHERE id = $1", [cleanup.locationRename.id, cleanup.locationRename.name]);
    }
    if (cleanup.staffId) {
      await pool.query("UPDATE users SET default_location_id = NULL WHERE id = $1", [cleanup.staffId]);
    }
  } catch (error) {
    console.error("Cleanup warning:", error);
  }
  await pool.end();
  const passed = results.filter((entry) => entry.pass).length;
  console.log(`\n${passed}/${results.length} checks passed.`);
  if (failed || passed !== results.length) process.exitCode = 1;
}
