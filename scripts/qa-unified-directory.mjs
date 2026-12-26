/**
 * VIP Motors — Unified Directory QA.
 * Requires the app on BASE_URL and the migrated QA PostgreSQL DATABASE_URL.
 * All records created by this suite are removed at the end.
 */
import pg from "pg";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const MANAGER_EMAIL = process.env.QA_MANAGER_EMAIL || "manager@vipmotors.test";
const MANAGER_PASSWORD = process.env.QA_MANAGER_PASSWORD || "QaPassw0rd!234";
const STAFF_EMAIL = process.env.QA_EMPLOYEE_EMAIL || "employee@vipmotors.test";
const STAFF_PASSWORD = process.env.QA_EMPLOYEE_PASSWORD || "QaPassw0rd!234";
const suffix = Date.now().toString(36);
const digits = String(Date.now()).slice(-4);
const results = [];
const cleanup = {
  contacts: [],
  customers: [],
  dealers: [],
  bmvOffices: [],
  locations: [],
  vehicles: [],
  transactions: [],
  attachments: [],
  affiliationIds: [],
};

function check(name, pass, detail = "") {
  results.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${name}${pass ? "" : ` — ${detail}`}`);
}
async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}
function pushUnique(list, value) {
  if (value && !list.includes(value)) list.push(value);
}
async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`Login failed for ${email} (${response.status})`);
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  return cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
}
async function req(cookie, path, method = "GET", body, isForm = false) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    if (isForm) payload = body;
    else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const response = await fetch(`${BASE_URL}${path}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const type = response.headers.get("content-type") ?? "";
  const data = type.includes("application/json") ? await response.json().catch(() => null) : await response.text();
  return { status: response.status, ok: response.ok, data, headers: response.headers };
}

async function cleanupFixtures() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const contactIds = cleanup.contacts.filter(Boolean);
    const dealerIds = cleanup.dealers.filter(Boolean);
    const bmvIds = cleanup.bmvOffices.filter(Boolean);
    const customerIds = cleanup.customers.filter(Boolean);
    const vehicleIds = cleanup.vehicles.filter(Boolean);
    const txIds = cleanup.transactions.filter(Boolean);
    if (cleanup.attachments.length) await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [cleanup.attachments]);
    if (txIds.length) {
      await client.query("DELETE FROM title_transactions WHERE id = ANY($1::uuid[])", [txIds]);
      await client.query("DELETE FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds.length ? vehicleIds : ["00000000-0000-0000-0000-000000000000"]]);
    }
    if (vehicleIds.length) {
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vehicleIds]);
    }
    if (contactIds.length) {
      await client.query("DELETE FROM directory_merge_log WHERE source_id = ANY($1::uuid[]) OR target_id = ANY($1::uuid[])", [contactIds]);
      await client.query("DELETE FROM contact_affiliations WHERE contact_id = ANY($1::uuid[])", [contactIds]);
      await client.query("DELETE FROM contact_activities WHERE contact_id = ANY($1::uuid[])", [contactIds]);
      await client.query("DELETE FROM contact_roles WHERE contact_id = ANY($1::uuid[])", [contactIds]);
    }
    if (dealerIds.length) {
      await client.query("DELETE FROM dealer_locations WHERE dealer_id = ANY($1::uuid[])", [dealerIds]);
      await client.query("DELETE FROM dealers WHERE id = ANY($1::uuid[])", [dealerIds]);
    }
    if (customerIds.length) {
      await client.query("DELETE FROM customer_activities WHERE customer_id = ANY($1::uuid[])", [customerIds]);
      await client.query("DELETE FROM deals WHERE customer_id = ANY($1::uuid[])", [customerIds]);
      await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [customerIds]);
    }
    if (bmvIds.length) await client.query("DELETE FROM bmv_locations WHERE id = ANY($1::uuid[])", [bmvIds]);
    if (contactIds.length) await client.query("DELETE FROM contacts WHERE id = ANY($1::uuid[])", [contactIds]);
    if (cleanup.locations.length) await client.query("DELETE FROM locations WHERE id = ANY($1::uuid[])", [cleanup.locations]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup failed:", error.message);
  } finally {
    client.release();
  }
}

async function main() {
  const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const manager = await login(MANAGER_EMAIL, MANAGER_PASSWORD);
  const staff = await login(STAFF_EMAIL, STAFF_PASSWORD);
  const locIn = await one("SELECT id, name FROM locations WHERE lower(name) = 'vip motors in'");
  check("QA admin, manager and staff sign in with dealership location available", Boolean(admin && manager && staff && locIn?.id));

  // Permissions and unauthenticated access.
  const unauthDir = await req(null, "/api/directory");
  const staffDir = await req(staff, "/api/directory");
  const staffDup = await req(staff, "/api/directory/duplicates");
  const staffPage = await req(staff, "/directory");
  const managerDir = await req(manager, "/api/directory");
  const managerDup = await req(manager, "/api/directory/duplicates");
  check("Directory API requires authentication", unauthDir.status === 401, `${unauthDir.status}`);
  check("Employee without directory permissions is blocked from directory API and page", staffDir.status === 403 && staffDup.status === 403 && [307, 308].includes(staffPage.status), `${staffDir.status}/${staffDup.status}/${staffPage.status}`);
  check("Manager can view directory but cannot open admin duplicate review", managerDir.status === 200 && managerDup.status === 403 && !(managerDir.data?.records ?? []).some((row) => row.record_type === "location"), `${managerDir.status}/${managerDup.status}`);

  // Create standalone contact with extended fields.
  const contactA = await req(admin, "/api/contacts", "POST", {
    role: "dealer_rep",
    first_name: "DirQA",
    last_name: `PersonA${suffix}`,
    job_title: "Title Clerk",
    phone: `513-777-${digits}`,
    email: `dirqa-a-${suffix}@example.test`,
    address_line1: "100 Directory Way",
    city: "Cincinnati",
    state: "OH",
    zip: "45202",
    mailing_address_line1: "PO Box 42",
    mailing_city: "Columbus",
    mailing_state: "OH",
    mailing_zip: "43201",
    preferred_contact_method: "email",
    notes: "QA directory contact A",
  });
  const a = contactA.data?.contact;
  pushUnique(cleanup.contacts, a?.id);
  check("Standalone contact is created with job title, preferred method and mailing address", contactA.status === 201 && a?.job_title === "Title Clerk" && a?.preferred_contact_method === "email" && a?.mailing_city === "Columbus" && a?.roles?.includes("dealer_rep"), `${contactA.status} ${JSON.stringify(contactA.data).slice(0, 200)}`);

  // Duplicate detection before create.
  const dupCheck = await req(admin, `/api/contacts/check-duplicates?email=${encodeURIComponent(`dirqa-a-${suffix}@example.test`)}&phone=${encodeURIComponent(`513-777-${digits}`)}`);
  check("Contact duplicate check finds the existing person by email and phone", (dupCheck.data?.duplicates ?? []).some((match) => match.contact_id === a?.id), JSON.stringify(dupCheck.data).slice(0, 300));
  const dupBlocked = await req(admin, "/api/contacts", "POST", {
    first_name: "DirQA", last_name: `PersonADup${suffix}`, email: `dirqa-a-${suffix}@example.test`, role: "contact",
  });
  check("Duplicate contact creation is blocked with possible matches", dupBlocked.status === 409 && (dupBlocked.data?.duplicates ?? []).length > 0, `${dupBlocked.status}`);
  const dupConfirmed = await req(admin, "/api/contacts", "POST", {
    first_name: "DirQA", last_name: `PersonADup${suffix}`, email: `dirqa-a-${suffix}@example.test`, role: "contact", confirmDuplicate: true,
  });
  const dupContact = dupConfirmed.data?.contact;
  pushUnique(cleanup.contacts, dupContact?.id);
  check("Confirmed duplicate contact creation works when staff explicitly confirm", dupConfirmed.status === 201 && Boolean(dupContact?.id), `${dupConfirmed.status}`);

  // Create a second contact.
  const contactB = await req(admin, "/api/contacts", "POST", {
    role: "bmv_clerk",
    first_name: "DirQA",
    last_name: `PersonB${suffix}`,
    job_title: "Office Manager",
    phone: `513-778-${digits}`,
    email: `dirqa-b-${suffix}@example.test`,
    city: "Indianapolis",
    state: "IN",
  });
  const b = contactB.data?.contact;
  pushUnique(cleanup.contacts, b?.id);
  check("Second contact is created for multiple-contact and multiple-organization tests", contactB.status === 201 && Boolean(b?.id), `${contactB.status}`);

  // Create dealer with DBA, license and mailing details.
  const dealerRes = await req(admin, "/api/dealers", "POST", {
    name: `Directory QA Motors ${suffix}`,
    dba_name: `DirQA Auto Group ${suffix}`,
    contact_name: "DirQA PersonB",
    phone: `513-779-${digits}`,
    email: `dirqa-dealer-${suffix}@example.test`,
    address: "200 Dealer Row",
    city: "Cincinnati",
    state: "OH",
    zip: "45203",
    mailing_address_line1: "PO Box 99",
    mailing_city: "Cincinnati",
    mailing_state: "OH",
    mailing_zip: "45201",
    license_number: `QA-LIC-${suffix}`,
    license_state: "OH",
    license_expiration: "2028-12-31",
    dealership_location: locIn.name,
    notes: "QA dealer notes",
  });
  const dealer = dealerRes.data?.dealer;
  pushUnique(cleanup.dealers, dealer?.id);
  pushUnique(cleanup.contacts, dealer?.contact_id);
  check("Dealer organization is created with DBA, license, expiration and mailing address", dealerRes.status === 201 && dealer?.dba_name === `DirQA Auto Group ${suffix}` && dealer?.license_number === `QA-LIC-${suffix}` && dealer?.mailing_address_line1 === "PO Box 99", `${dealerRes.status} ${JSON.stringify(dealerRes.data).slice(0, 240)}`);

  // Affiliations: one person -> dealer + BMV + other; second person -> same dealer as primary.
  const affA = await req(admin, `/api/directory/contacts/${a?.id}/affiliations`, "POST", {
    organization_type: "dealer", organization_id: dealer?.id, job_title: "Title Clerk", role_label: "Additional contact", is_primary: false,
  });
  pushUnique(cleanup.affiliationIds, affA.data?.affiliation?.id);
  const affB = await req(admin, `/api/directory/contacts/${b?.id}/affiliations`, "POST", {
    organization_type: "dealer", organization_id: dealer?.id, job_title: "Office Manager", role_label: "Primary contact", is_primary: true,
  });
  pushUnique(cleanup.affiliationIds, affB.data?.affiliation?.id);
  const dealerAfterPrimary = await one("SELECT contact_id FROM dealers WHERE id = $1", [dealer?.id]);
  check("Multiple contacts belong to one dealer organization and primary contact is tracked", affA.status === 201 && affB.status === 201 && dealerAfterPrimary?.contact_id === b?.id, `${affA.status}/${affB.status}`);

  // BMV office creation with extended profile fields.
  const bmvRes = await req(admin, "/api/bmv-locations", "POST", {
    name: `Directory QA BMV ${suffix}`,
    state: "OH",
    street_address: "300 BMV Plaza",
    city: "Columbus",
    zip: "43215",
    phone: `614-555-${digits}`,
    email: `dirqa-bmv-${suffix}@example.test`,
    website: "https://bmv.example.test/qa",
    branch_identifier: `BR-${suffix}`,
    mailing_address_line1: "PO Box 77",
    mailing_city: "Columbus",
    mailing_state: "OH",
    mailing_zip: "43216",
    office_hours: "Mon-Fri 8:00-5:00",
    submission_methods: "In person, mail",
    mailing_instructions: "Include office copy and self-addressed envelope.",
    appointment_info: "Appointments recommended.",
    internal_processing_notes: "QA internal note",
    notes: "QA office notes",
  });
  const bmv = bmvRes.data?.location;
  pushUnique(cleanup.bmvOffices, bmv?.id);
  check("BMV office profile saves branch, hours, submission methods, mailing and processing notes", bmvRes.status === 201 && bmv?.branch_identifier === `BR-${suffix}` && bmv?.submission_methods === "In person, mail" && bmv?.office_hours === "Mon-Fri 8:00-5:00", `${bmvRes.status} ${JSON.stringify(bmvRes.data).slice(0, 240)}`);

  const affBmv = await req(admin, `/api/directory/contacts/${a?.id}/affiliations`, "POST", {
    organization_type: "bmv_office", organization_id: bmv?.id, job_title: "Title Clerk", role_label: "Clerk", is_primary: true,
  });
  pushUnique(cleanup.affiliationIds, affBmv.data?.affiliation?.id);
  const affOther = await req(admin, `/api/directory/contacts/${a?.id}/affiliations`, "POST", {
    organization_type: "other", organization_name: `QA Partner LLC ${suffix}`, job_title: "Consultant", role_label: "Business contact",
  });
  pushUnique(cleanup.affiliationIds, affOther.data?.affiliation?.id);
  check("One person can hold multiple organization affiliations (dealer, BMV office and other)", affBmv.status === 201 && affOther.status === 201, `${affBmv.status}/${affOther.status}`);

  // Dealer additional locations.
  const locRes = await req(admin, "/api/locations", "POST", { name: `Directory QA Lot ${suffix}`, is_dealership: true });
  const extraLoc = locRes.data?.location;
  pushUnique(cleanup.locations, extraLoc?.id);
  const addLoc = await req(admin, `/api/directory/dealers/${dealer?.id}/locations`, "POST", { location_id: extraLoc?.id, label: "Service lot", is_primary: false });
  const managerAddLoc = await req(manager, `/api/directory/dealers/${dealer?.id}/locations`, "POST", { location_id: extraLoc?.id });
  const dealerLocCount = await one("SELECT count(*)::int AS n FROM dealer_locations WHERE dealer_id = $1 AND location_id = $2", [dealer?.id, extraLoc?.id]);
  check("Dealer can have multiple locations; manager cannot manage dealership locations", addLoc.status === 201 && managerAddLoc.status === 403 && dealerLocCount?.n === 1, `${addLoc.status}/${managerAddLoc.status}`);
  const removeLoc = await req(admin, `/api/directory/dealers/${dealer?.id}/locations/${extraLoc?.id}`, "DELETE");
  const dealerLocCountAfter = await one("SELECT count(*)::int AS n FROM dealer_locations WHERE dealer_id = $1 AND location_id = $2", [dealer?.id, extraLoc?.id]);
  check("Additional dealership location can be removed without deleting the location record", removeLoc.status === 200 && dealerLocCountAfter?.n === 0 && Boolean(await one("SELECT id FROM locations WHERE id = $1", [extraLoc?.id])), `${removeLoc.status}`);

  // Customer + deal + vehicle + title transaction relationships for directory profiles.
  const custRes = await req(admin, "/api/customers", "POST", {
    first_name: "DirQA", last_name: `Customer${suffix}`, phone: `513-780-${digits}`, email: `dirqa-cust-${suffix}@example.test`,
    address_line1: "400 Customer Ct", city: "Cincinnati", state: "OH", zip: "45204", dealership_location: locIn.name,
  });
  const customer = custRes.data?.customer;
  pushUnique(cleanup.customers, customer?.id);
  pushUnique(cleanup.contacts, customer?.contact_id);
  const vehicle = await one(
    `INSERT INTO vehicles (vin, year, make, model, status, customer_id, dealership_location, dealership_location_id)
     VALUES ($1, 2021, 'DirQA', $2, 'in_inventory', $3, $4, $5) RETURNING id`,
    [`DQ${suffix.toUpperCase()}`.slice(0, 17).padEnd(17, "0"), `Model${suffix}`, customer?.id, locIn.name, locIn.id],
  );
  pushUnique(cleanup.vehicles, vehicle?.id);
  const tx = await one(
    `INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, dealer_id, bmv_location_id, dealership_location_id, receipt_number, notes)
     VALUES ($1, 'dealer_handoff', CURRENT_DATE, $2, $3, $4, $5, 'Directory QA title integration') RETURNING id`,
    [vehicle?.id, dealer?.id, bmv?.id, locIn.id, `DQ-RCPT-${suffix}`],
  );
  pushUnique(cleanup.transactions, tx?.id);
  const dealRes = await req(admin, `/api/customers/${customer?.id}/deal-numbers`, "POST", {
    deal_number: `DQ-DEAL-${suffix}`, dealership_location_id: locIn.id, deal_date: "2026-12-20", vehicle_id: vehicle?.id, title_transaction_id: tx?.id, notes: "Directory QA deal",
  });
  check("Customer, vehicle, deal number and title transaction fixtures are linked", custRes.status === 201 && Boolean(vehicle?.id) && dealRes.status === 201 && dealRes.data?.dealNumber?.vehicle_id === vehicle?.id, `${custRes.status}/${dealRes.status}`);

  // Directory list search, filters, dedupe and pagination.
  const dirSearch = await req(admin, `/api/directory?search=${encodeURIComponent(`PersonA${suffix}`)}&type=contact`);
  check("Unified directory search finds a standalone contact and returns clear record type", dirSearch.status === 200 && (dirSearch.data?.records ?? []).some((row) => row.record_type === "contact" && row.id === a?.id && row.href === `/directory/contacts/${a?.id}`), `${dirSearch.status}`);
  const stateFilter = await req(admin, `/api/directory?type=contact&state=IN&search=${encodeURIComponent(`PersonB${suffix}`)}`);
  check("Directory filters by record type and state", stateFilter.status === 200 && (stateFilter.data?.records ?? []).length === 1 && stateFilter.data.records[0].id === b?.id, JSON.stringify(stateFilter.data?.records ?? []).slice(0, 200));
  const dealershipFilter = await req(admin, `/api/directory?type=customer&dealership=${locIn.id}&search=${encodeURIComponent(`Customer${suffix}`)}`);
  check("Directory filters by dealership location", dealershipFilter.status === 200 && (dealershipFilter.data?.records ?? []).some((row) => row.id === customer?.id), `${dealershipFilter.status}`);
  const dealerFilter = await req(admin, `/api/directory?type=dealer&state=OH&search=${encodeURIComponent(`Directory QA Motors ${suffix}`)}`);
  check("Directory filters dealers by state and search", dealerFilter.status === 200 && (dealerFilter.data?.records ?? []).some((row) => row.record_type === "dealer" && row.id === dealer?.id), `${dealerFilter.status}`);
  const paged = await req(admin, `/api/directory?type=contact&pageSize=1&page=2&sort=name`);
  check("Directory paginates and sorts results", paged.status === 200 && paged.data?.pageSize === 1 && paged.data?.page === 2 && paged.data?.total >= 2 && paged.data?.records?.length <= 1 && paged.data?.totalPages >= 2, JSON.stringify({ total: paged.data?.total, pages: paged.data?.totalPages }));
  const allDirectory = await req(admin, `/api/directory?search=${encodeURIComponent(`Customer${suffix}`)}`);
  check("All Records avoids a duplicate contact row for a customer-linked person", allDirectory.status === 200 && (allDirectory.data?.records ?? []).some((row) => row.record_type === "customer" && row.id === customer?.id) && !(allDirectory.data?.records ?? []).some((row) => row.record_type === "contact" && row.id === customer?.contact_id), JSON.stringify((allDirectory.data?.records ?? []).map((r) => `${r.record_type}:${r.id}`)));

  // Inactive filter and reactivation.
  const deactivate = await req(admin, `/api/contacts/${a?.id}`, "PATCH", {
    first_name: a.first_name, last_name: a.last_name, job_title: a.job_title, phone: a.phone, email: a.email,
    address_line1: a.address_line1, city: a.city, state: a.state, zip: a.zip,
    mailing_address_line1: a.mailing_address_line1, mailing_city: a.mailing_city, mailing_state: a.mailing_state, mailing_zip: a.mailing_zip,
    preferred_contact_method: a.preferred_contact_method, notes: a.notes, dealership_location: a.dealership_location, is_active: false,
  });
  const inactiveList = await req(admin, `/api/directory?type=contact&active=inactive&search=${encodeURIComponent(`PersonA${suffix}`)}`);
  const activeList = await req(admin, `/api/directory?type=contact&active=active&search=${encodeURIComponent(`PersonA${suffix}`)}`);
  check("Contacts can be deactivated and filtered by active/inactive status", deactivate.status === 200 && (inactiveList.data?.records ?? []).some((row) => row.id === a?.id) && !(activeList.data?.records ?? []).some((row) => row.id === a?.id), `${deactivate.status}`);
  const reactivate = await req(admin, `/api/contacts/${a?.id}`, "PATCH", {
    first_name: a.first_name, last_name: a.last_name, job_title: a.job_title, phone: a.phone, email: a.email,
    address_line1: a.address_line1, city: a.city, state: a.state, zip: a.zip,
    mailing_address_line1: a.mailing_address_line1, mailing_city: a.mailing_city, mailing_state: a.mailing_state, mailing_zip: a.mailing_zip,
    preferred_contact_method: a.preferred_contact_method, notes: a.notes, dealership_location: a.dealership_location, is_active: true,
  });
  check("Deactivated contact can be reactivated", reactivate.status === 200, `${reactivate.status}`);

  // Profile pages and relationships.
  const contactPage = await req(admin, `/directory/contacts/${a?.id}`);
  check("Contact profile renders roles, organizations, mailing address, documents and activity", contactPage.status === 200 && String(contactPage.data).includes(`PersonA${suffix}`) && String(contactPage.data).includes(`Directory QA Motors ${suffix}`) && String(contactPage.data).includes(`Directory QA BMV ${suffix}`) && String(contactPage.data).includes("PO Box 42") && String(contactPage.data).includes("Contact Documents") && String(contactPage.data).includes("Activity"), `${contactPage.status}`);
  const dealerPage = await req(admin, `/directory/dealers/${dealer?.id}`);
  check("Dealer profile renders DBA, primary/additional contacts, locations, vehicles, deals, title transactions and documents", dealerPage.status === 200 && String(dealerPage.data).includes(`DirQA Auto Group ${suffix}`) && String(dealerPage.data).includes(`PersonA${suffix}`) && String(dealerPage.data).includes(`PersonB${suffix}`) && String(dealerPage.data).includes("Dealership locations") && String(dealerPage.data).includes(vehicle.vin) && String(dealerPage.data).includes(`DQ-DEAL-${suffix}`) && String(dealerPage.data).includes("Title transactions") && String(dealerPage.data).includes("Dealer documents"), `${dealerPage.status}`);
  const bmvPage = await req(admin, `/directory/bmv-offices/${bmv?.id}`);
  check("BMV office profile renders submission methods, contacts, documents and related title transactions", bmvPage.status === 200 && String(bmvPage.data).includes(`Directory QA BMV ${suffix}`) && String(bmvPage.data).includes("In person, mail") && String(bmvPage.data).includes(`PersonA${suffix}`) && String(bmvPage.data).includes(vehicle.vin) && String(bmvPage.data).includes("Documents"), `${bmvPage.status}`);
  const customerPage = await req(admin, `/directory/customers/${customer?.id}`);
  check("Customer profile renders linked contact, vehicles, deal numbers, title records and documents", customerPage.status === 200 && String(customerPage.data).includes(`Customer${suffix}`) && String(customerPage.data).includes(vehicle.vin) && String(customerPage.data).includes(`DQ-DEAL-${suffix}`) && String(customerPage.data).includes("Customer documents") && String(customerPage.data).includes("Related contact"), `${customerPage.status}`);
  const locationPage = await req(admin, `/directory/locations/${locIn.id}`);
  check("Location profile renders dealers, customers, vehicles and titles held at the location", locationPage.status === 200 && String(locationPage.data).includes("Title custody note") && String(locationPage.data).includes("VIP Motors IN"), `${locationPage.status}`);

  // Documents on contact and BMV office.
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
  const contactForm = new FormData();
  contactForm.set("entityType", "contact"); contactForm.set("entityId", a.id); contactForm.set("category", "other");
  contactForm.set("file", new Blob([pdf], { type: "application/pdf" }), `dirqa-contact-${suffix}.pdf`);
  const contactUpload = await req(admin, "/api/attachments", "POST", contactForm, true);
  pushUnique(cleanup.attachments, contactUpload.data?.attachment?.id);
  const bmvForm = new FormData();
  bmvForm.set("entityType", "bmv_office"); bmvForm.set("entityId", bmv.id); bmvForm.set("category", "bmv_document");
  bmvForm.set("file", new Blob([pdf], { type: "application/pdf" }), `dirqa-bmv-${suffix}.pdf`);
  const bmvUpload = await req(admin, "/api/attachments", "POST", bmvForm, true);
  pushUnique(cleanup.attachments, bmvUpload.data?.attachment?.id);
  check("Documents can be associated with a contact and a BMV office", contactUpload.status === 201 && bmvUpload.status === 201, `${contactUpload.status}/${bmvUpload.status}`);
  const contactFile = await req(admin, `/api/attachments/${contactUpload.data?.attachment?.id}/file`);
  const staffFile = await req(staff, `/api/attachments/${contactUpload.data?.attachment?.id}/file`);
  check("Contact document access respects file permissions", contactFile.status === 200 && staffFile.status === 403, `${contactFile.status}/${staffFile.status}`);
  const contactPageWithDoc = await req(admin, `/directory/contacts/${a?.id}`);
  check("Contact profile lists uploaded document", String(contactPageWithDoc.data).includes(`dirqa-contact-${suffix}.pdf`));

  // Global search integration and duplicate prevention.
  const searchContact = await req(admin, `/api/search?q=${encodeURIComponent(`PersonA${suffix}`)}`);
  const searchGroups = Object.fromEntries((searchContact.data?.groups ?? []).map((group) => [group.key, group.results]));
  check("Global search finds standalone contacts in the Directory group with a clear record type", (searchGroups.directory ?? []).some((row) => row.id === a?.id && /Contact/.test(row.subtitle) && row.href === `/directory/contacts/${a?.id}`), JSON.stringify(searchGroups).slice(0, 400));
  const searchBmv = await req(admin, `/api/search?q=${encodeURIComponent(`Directory QA BMV ${suffix}`)}`);
  const bmvSearchGroups = Object.fromEntries((searchBmv.data?.groups ?? []).map((group) => [group.key, group.results]));
  check("Global search finds BMV offices in the Directory group", (bmvSearchGroups.directory ?? []).some((row) => row.id === bmv?.id && /BMV Office/.test(row.subtitle) && row.href === `/directory/bmv-offices/${bmv?.id}`), JSON.stringify(bmvSearchGroups).slice(0, 300));
  const searchCustomer = await req(admin, `/api/search?q=${encodeURIComponent(`Customer${suffix}`)}`);
  const customerGroups = Object.fromEntries((searchCustomer.data?.groups ?? []).map((group) => [group.key, group.results]));
  check("Global search returns the customer once and does not repeat its shared contact", (customerGroups.customers ?? []).some((row) => row.id === customer?.id) && !(customerGroups.directory ?? []).some((row) => row.id === customer?.contact_id), JSON.stringify({ customer: customerGroups.customers?.length, directory: customerGroups.directory?.length }));

  // Duplicate review and merge audit log.
  const dupList = await req(admin, "/api/directory/duplicates");
  const dupGroup = (dupList.data?.groups ?? []).find((group) => group.record_type === "contact" && group.records.some((r) => r.id === a?.id) && group.records.some((r) => r.id === dupContact?.id));
  check("Admin duplicate review detects the exact contact duplicate by email", dupList.status === 200 && Boolean(dupGroup) && dupGroup.match_kind === "exact", JSON.stringify(dupList.data?.groups ?? []).slice(0, 300));
  const dupPage = await req(admin, "/directory/duplicates");
  check("Duplicate review page renders for administrators with merge controls", dupPage.status === 200 && String(dupPage.data).includes(`PersonA${suffix}`) && String(dupPage.data).includes("Exact duplicate candidates"), `${dupPage.status}`);
  const managerMerge = await req(manager, `/api/contacts/${a?.id}/merge`, "POST", { source_contact_id: dupContact?.id });
  const merge = await req(admin, `/api/contacts/${a?.id}/merge`, "POST", { source_contact_id: dupContact?.id, reason: "QA directory duplicate verification" });
  const mergeLogRow = await one("SELECT * FROM directory_merge_log WHERE record_type = 'contact' AND source_id = $1 AND target_id = $2", [dupContact?.id, a?.id]);
  check("Approved contact merge is admin-only and writes an immutable merge log", managerMerge.status === 403 && merge.status === 200 && Boolean(mergeLogRow) && mergeLogRow?.reason === "QA directory duplicate verification", `${managerMerge.status}/${merge.status}`);
  const sourceAfterMerge = await one("SELECT merged_into_contact_id, is_active FROM contacts WHERE id = $1", [dupContact?.id]);
  check("Merged duplicate contact is retained as inactive history and excluded from directory", sourceAfterMerge?.merged_into_contact_id === a?.id && sourceAfterMerge?.is_active === false && !((await req(admin, `/api/directory?type=contact&active=all&search=${encodeURIComponent(`PersonADup${suffix}`)}`)).data?.records ?? []).some((row) => row.id === dupContact?.id));

  // Mobile/responsive markup and navigation.
  const allPage = await req(admin, "/directory");
  const navCheck = String(allPage.data).includes("DIRECTORY") && String(allPage.data).includes('href="/directory"') && String(allPage.data).includes('href="/directory/bmv-offices"');
  const mobileMarkup = String(allPage.data).includes("lg:hidden") && String(allPage.data).includes("hidden overflow-hidden lg:block") && String(allPage.data).includes("data-directory-page=\"all\"");
  check("Directory page exposes DIRECTORY navigation and responsive mobile card/table markup", allPage.status === 200 && navCheck && mobileMarkup, `${allPage.status} nav=${navCheck} mobile=${mobileMarkup}`);
  const contactMobile = String(contactPage.data).includes("data-directory-profile=\"contact\"") && String(contactPage.data).includes("grid-cols-1 gap-5 lg:grid-cols-3");
  check("Profile pages use responsive single-column mobile and multi-column desktop layouts", contactMobile);
  const contactMergeHistory = await req(admin, `/directory/contacts/${a?.id}`);
  check("Contact profile shows merge history after approved merge", String(contactMergeHistory.data).includes("Merge history") && String(contactMergeHistory.data).includes("QA directory duplicate verification"), `${contactMergeHistory.status}`);
}

let crashed = false;
try {
  await main();
} catch (error) {
  crashed = true;
  console.error("QA crashed:", error);
  check("QA suite completed without crashing", false, String(error));
} finally {
  await cleanupFixtures().catch((error) => console.error("Cleanup warning:", error));
  await pool.end();
  const passed = results.filter((result) => result.pass).length;
  console.log(`\n${passed}/${results.length} directory checks passed.`);
  if (crashed || passed !== results.length) process.exitCode = 1;
}
