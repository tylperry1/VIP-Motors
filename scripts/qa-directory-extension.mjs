/**
 * VIP Motors — Directory Extension QA (title scanning, quick physical location updates,
 * centralized locations, permissions, mobile upload endpoint and regressions).
 *
 * Requires the built app on BASE_URL and the migrated QA DATABASE_URL.
 * All fixtures are synthetic and cleaned up at the end.
 */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const EMPLOYEE_EMAIL = process.env.QA_EMPLOYEE_EMAIL || "employee@vipmotors.test";
const STAFF_EMAIL = process.env.QA_STAFF_EMAIL || "staff@vipmotors.test";
const PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const FIXTURE = path.resolve("scripts/fixtures/title-scan-sample.png");
const STORAGE_DIR = process.env.LOCAL_FILE_STORAGE_DIR || "/tmp/vip-files";

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const results = [];
const seeded = {
  vehicleIds: [],
  locationIds: [],
  bmvIds: [],
  contactIds: [],
  dealerIds: [],
  attachmentIds: [],
  attachmentPaths: [],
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

async function login(email) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  return {
    status: response.status,
    cookie: cookies.map((cookie) => cookie.split(";")[0]).filter(Boolean).join("; "),
  };
}

async function req(cookie, method, urlPath, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    redirect: "manual",
  });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, text, data };
}

async function form(cookie, urlPath, fields, files) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields ?? {})) body.append(key, value);
  for (const file of files ?? []) {
    body.append(file.field || "file", new Blob([file.buffer], { type: file.mimeType }), file.name);
  }
  const response = await fetch(`${BASE}${urlPath}`, {
    method: "POST",
    headers: cookie ? { Cookie: cookie } : {},
    body,
    cache: "no-store",
  });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, text, data };
}

async function one(sql, params = []) {
  return (await pool.query(sql, params)).rows[0];
}
async function many(sql, params = []) {
  return (await pool.query(sql, params)).rows;
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");

    const vehicleIds = seeded.vehicleIds;
    const titleRecordIds = vehicleIds.length
      ? (await client.query("SELECT id FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds])).rows.map((row) => row.id)
      : [];
    const locationIds = seeded.locationIds;
    const bmvIds = seeded.bmvIds;

    const attachmentRows = await client.query(
      `SELECT id, storage_path FROM attachments
        WHERE entity_type = 'vehicle' AND entity_id = ANY($1::uuid[])
           OR entity_type = 'title_record' AND entity_id = ANY($2::uuid[])
           OR entity_type = 'location' AND entity_id = ANY($3::uuid[])
           OR entity_type = 'bmv_office' AND entity_id = ANY($4::uuid[])
           OR entity_type = 'contact' AND entity_id = ANY($5::uuid[])`,
      [vehicleIds, titleRecordIds, locationIds, bmvIds, seeded.contactIds],
    );
    for (const row of attachmentRows.rows) {
      seeded.attachmentIds.push(row.id);
      seeded.attachmentPaths.push(row.storage_path);
    }
    if (seeded.attachmentIds.length) {
      await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [seeded.attachmentIds]);
    }
    if (vehicleIds.length) {
      await client.query("DELETE FROM title_movements WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_processing_history WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_exception_events WHERE exception_id IN (SELECT id FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[]))", [vehicleIds]);
      await client.query("DELETE FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_transaction_events WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vehicleIds]);
    }
    if (seeded.contactIds.length) {
      await client.query("DELETE FROM contact_affiliations WHERE contact_id = ANY($1::uuid[])", [seeded.contactIds]);
      await client.query("DELETE FROM contact_activities WHERE contact_id = ANY($1::uuid[])", [seeded.contactIds]);
      await client.query("DELETE FROM contacts WHERE id = ANY($1::uuid[])", [seeded.contactIds]);
    }
    if (locationIds.length) {
      await client.query("DELETE FROM contact_affiliations WHERE organization_type = 'location' AND organization_id = ANY($1::uuid[])", [locationIds]);
    }
    if (seeded.dealerIds.length) {
      await client.query("DELETE FROM dealer_locations WHERE dealer_id = ANY($1::uuid[])", [seeded.dealerIds]);
      await client.query("DELETE FROM dealers WHERE id = ANY($1::uuid[])", [seeded.dealerIds]);
    }
    if (locationIds.length) {
      await client.query("DELETE FROM locations WHERE id = ANY($1::uuid[])", [locationIds]);
    }
    if (bmvIds.length) {
      await client.query("DELETE FROM bmv_locations WHERE id = ANY($1::uuid[])", [bmvIds]);
    }
    await client.query("COMMIT");

    for (const storagePath of seeded.attachmentPaths) {
      try {
        const fullPath = path.resolve(STORAGE_DIR, storagePath);
        if (fullPath.startsWith(path.resolve(STORAGE_DIR) + path.sep)) fs.unlinkSync(fullPath);
      } catch { /* ignore missing file */ }
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("cleanup failed", error.message);
  } finally {
    client.release();
  }
}

const suffix = `${Date.now()}`.slice(-6);
const names = {
  dealershipA: `QA Central Dealership A ${suffix}`,
  dealershipB: `QA Central Dealership B ${suffix}`,
  mailing: `QA Mailing Hub ${suffix}`,
  storage: `QA Internal Storage ${suffix}`,
  employee: `QA Employee Custody ${suffix}`,
  other: `QA Other Location ${suffix}`,
  bmvNorth: `QA BMV Branch North ${suffix}`,
  bmvSouth: `QA BMV Branch South ${suffix}`,
  contact: `QA Contact ${suffix}`,
  dealer: `QA Dealer ${suffix}`,
};
const VIN_EXISTING = "4T1BF1FK0CU000001";
const VIN_NEW = `5YJ3F7EA0MF${suffix.slice(-6)}`.slice(0, 17);
const TITLE_NUMBER = "TX-2024-88421";

let admin;
try {
  must("QA fixture image exists", fs.existsSync(FIXTURE), FIXTURE);

  // ------------------------------------------------------------ permissions and setup
  admin = await login(ADMIN_EMAIL);
  must("Admin can sign in to QA", admin.status === 200 && admin.cookie, `${admin.status}`);
  const employee = await login(EMPLOYEE_EMAIL);
  must("Employee QA account can sign in", employee.status === 200 && employee.cookie, `${employee.status}`);
  const staff = await login(STAFF_EMAIL);
  must("Staff QA account can sign in", staff.status === 200 && staff.cookie, `${staff.status}`);

  const unauthCentral = await req("", "GET", "/api/central-locations");
  check("Central Locations API rejects unauthenticated requests", [401, 403].includes(unauthCentral.status), `${unauthCentral.status}`);
  const employeeCentral = await req(employee.cookie, "GET", "/api/central-locations");
  check("Employee without directory administration permission cannot view central locations API", employeeCentral.status === 403, `${employeeCentral.status}`);
  const employeeCreate = await req(employee.cookie, "POST", "/api/central-locations", { source: "location", name: `QA Forbidden ${suffix}` });
  check("Employee cannot create central locations", employeeCreate.status === 403, `${employeeCreate.status}`);
  const staffCreate = await req(staff.cookie, "POST", "/api/central-locations", { source: "location", name: `QA Staff Forbidden ${suffix}` });
  check("Staff/manager without admin role cannot create dealership central locations", staffCreate.status === 403, `${staffCreate.status}`);

  const adminUser = await one("SELECT id, name FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  must("Admin user row exists", Boolean(adminUser?.id));

  // dealer and contact seeded directly (directory creation APIs are already covered by existing QA)
  const dealer = await one(
    "INSERT INTO dealers (name, phone, email, state, created_by) VALUES ($1, '555-010-1000', 'qa-dealer@example.test', 'TX', $2) RETURNING id, name",
    [names.dealer, adminUser.id],
  );
  seeded.dealerIds.push(dealer.id);
  const contact = await one(
    "INSERT INTO contacts (first_name, last_name, phone, email, is_active, created_by) VALUES ('Quinn', $1, '555-010-2000', 'qa-contact@example.test', true, $2) RETURNING id, contact_number",
    [`QA ${suffix}`, adminUser.id],
  );
  seeded.contactIds.push(contact.id);

  // ------------------------------------------------------------ centralized locations
  const locA = await req(admin.cookie, "POST", "/api/central-locations", {
    source: "location",
    name: names.dealershipA,
    location_type: "dealership",
    state: "TX",
    street_address: "101 QA Dealership Way",
    city: "Austin",
    zip: "78701",
    phone: "555-010-3000",
    email: "qa-dealership-a@example.test",
    office_hours: "Mon-Fri 9:00-18:00",
    mailing_instructions: "Do not mail customer titles here without a custodian.",
    notes: "Synthetic QA dealership location.",
    dealer_id: dealer.id,
    dealer_is_primary: true,
  });
  must("Admin creates central dealership location A associated with a dealer", locA.status === 201 && locA.data.location?.id, `${locA.status} ${locA.text.slice(0, 200)}`);
  const locationAId = locA.data.location.id;
  seeded.locationIds.push(locationAId);

  const locB = await req(admin.cookie, "POST", "/api/central-locations", {
    source: "location",
    name: names.dealershipB,
    location_type: "dealership",
    state: "TX",
    street_address: "202 QA Dealership Way",
    city: "Dallas",
    zip: "75201",
    dealer_id: dealer.id,
    notes: "Second location for the same dealer.",
  });
  must("A dealer can have multiple dealership locations", locB.status === 201 && locB.data.location?.id, `${locB.status} ${locB.text.slice(0, 200)}`);
  const locationBId = locB.data.location.id;
  seeded.locationIds.push(locationBId);
  const dealerLinks = await many("SELECT location_id, is_primary FROM dealer_locations WHERE dealer_id = $1 ORDER BY location_id", [dealer.id]);
  check("Both dealership locations retain separate IDs and dealer_locations links", dealerLinks.length === 2 && dealerLinks.some((row) => row.location_id === locationAId && row.is_primary) && dealerLinks.some((row) => row.location_id === locationBId && !row.is_primary), JSON.stringify(dealerLinks));

  const locMailing = await req(admin.cookie, "POST", "/api/central-locations", {
    source: "location", name: names.mailing, location_type: "mailing", state: "TX",
    street_address: "303 Mail Route", city: "Austin", zip: "78702", notes: "Mailing / in transit staging.",
  });
  const locStorage = await req(admin.cookie, "POST", "/api/central-locations", {
    source: "location", name: names.storage, location_type: "internal_storage", state: "TX",
    street_address: "404 Vault Road", city: "Austin", zip: "78703", notes: "Fireproof internal storage.",
  });
  const locEmployee = await req(admin.cookie, "POST", "/api/central-locations", {
    source: "location", name: names.employee, location_type: "employee_custodian", state: "TX",
    street_address: "505 Staff Desk", city: "Austin", zip: "78704", notes: "Employee custodian location.",
  });
  const locOther = await req(admin.cookie, "POST", "/api/central-locations", {
    source: "location", name: names.other, location_type: "other", state: "TX",
    street_address: "606 Other Lane", city: "Austin", zip: "78705", organization_type: "other", organization_name: "QA Partner Org",
  });
  for (const [label, response] of [["mailing", locMailing], ["internal storage", locStorage], ["employee/custodian", locEmployee], ["other/custom", locOther]]) {
    must(`Central ${label} location can be created`, response.status === 201 && response.data.location?.id, `${response.status} ${response.text.slice(0, 200)}`);
    seeded.locationIds.push(response.data.location.id);
  }
  const mailingId = locMailing.data.location.id;
  const storageId = locStorage.data.location.id;
  const employeeLocationId = locEmployee.data.location.id;
  const otherId = locOther.data.location.id;

  const bmvNorth = await req(admin.cookie, "POST", "/api/central-locations", {
    source: "bmv", name: names.bmvNorth, state: "TX", branch_identifier: "QA-N1",
    street_address: "700 BMV Plaza", city: "Austin", zip: "78710", phone: "555-010-7000", email: "qa-bmv-north@example.test",
    website: "https://example.test/bmv-north", office_hours: "Mon-Fri 8:00-17:00",
    mailing_address_line1: "PO Box 700", mailing_city: "Austin", mailing_state: "TX", mailing_zip: "78711",
    submission_methods: "In person, mail", mailing_instructions: "Include office copy.", appointment_info: "Appointments optional.",
    internal_processing_notes: "QA internal note only, not a legal requirement.", notes: "QA north branch.",
  });
  must("BMV branch North can be created in existing bmv_locations table", bmvNorth.status === 201 && bmvNorth.data.location?.id, `${bmvNorth.status} ${bmvNorth.text.slice(0, 200)}`);
  const bmvNorthId = bmvNorth.data.location.id;
  seeded.bmvIds.push(bmvNorthId);
  const bmvSouth = await req(admin.cookie, "POST", "/api/central-locations", {
    source: "bmv", name: names.bmvSouth, state: "TX", branch_identifier: "QA-S1",
    street_address: "800 BMV Plaza", city: "Dallas", zip: "75210", phone: "555-010-8000", email: "qa-bmv-south@example.test",
    mailing_address_line1: "PO Box 800", mailing_city: "Dallas", mailing_state: "TX", mailing_zip: "75211",
    submission_methods: "In person", appointment_info: "Walk-in only.", internal_processing_notes: "QA south branch internal note.",
  });
  must("Multiple BMV branches can exist per state in the same table", bmvSouth.status === 201 && bmvSouth.data.location?.id, `${bmvSouth.status} ${bmvSouth.text.slice(0, 200)}`);
  const bmvSouthId = bmvSouth.data.location.id;
  seeded.bmvIds.push(bmvSouthId);
  const bmvRows = await many("SELECT id, name, branch_identifier, email, mailing_address_line1, office_hours, submission_methods, appointment_info, internal_processing_notes FROM bmv_locations WHERE id = ANY($1::uuid[]) ORDER BY name", [[bmvNorthId, bmvSouthId]]);
  check("BMV branches retain branch, email, mailing, hours, submission, appointment and internal note fields", bmvRows.length === 2 && bmvRows.some((row) => row.branch_identifier === "QA-N1" && row.email === "qa-bmv-north@example.test" && row.mailing_address_line1 === "PO Box 700" && row.office_hours && row.submission_methods && row.appointment_info && row.internal_processing_notes), JSON.stringify(bmvRows));

  // edit / inactive filter
  const editLocB = await req(admin.cookie, "PATCH", `/api/central-locations/${locationBId}`, { source: "location", notes: "QA inactive overflow lot.", active: false });
  check("Central location can be edited and marked inactive", editLocB.status === 200 && editLocB.data.record?.active === false && editLocB.data.record?.notes === "QA inactive overflow lot.", `${editLocB.status} ${editLocB.text.slice(0, 200)}`);
  const editBmvSouth = await req(admin.cookie, "PATCH", `/api/central-locations/${bmvSouthId}`, {
    source: "bmv", name: names.bmvSouth, state: "TX", branch_identifier: "QA-S1",
    street_address: "800 BMV Plaza", city: "Dallas", zip: "75210", phone: "555-010-8000", email: "qa-bmv-south@example.test",
    mailing_address_line1: "PO Box 800", mailing_city: "Dallas", mailing_state: "TX", mailing_zip: "75211",
    submission_methods: "In person", appointment_info: "Walk-in only (QA updated).", internal_processing_notes: "QA south branch internal note.", active: true,
  });
  check("BMV branch can be edited without duplicating the office", editBmvSouth.status === 200 && editBmvSouth.data.record?.id === bmvSouthId && editBmvSouth.data.record?.appointment_info === "Walk-in only (QA updated).", `${editBmvSouth.status} ${editBmvSouth.text.slice(0, 200)}`);

  const listAll = await req(admin.cookie, "GET", "/api/central-locations");
  check("Central list returns unified records, summary counts and dealers", listAll.status === 200 && Array.isArray(listAll.data.records) && listAll.data.summary && Array.isArray(listAll.data.dealers), `${listAll.status} ${listAll.text.slice(0, 150)}`);
  const listedNames = (listAll.data.records ?? []).map((row) => row.name);
  check("Unified list includes central locations and BMV branches without mirroring BMV into locations", listedNames.includes(names.dealershipA) && listedNames.includes(names.bmvNorth) && listedNames.includes(names.bmvSouth) && (await one("SELECT COUNT(*)::int AS c FROM locations WHERE id = ANY($1::uuid[])", [[bmvNorthId, bmvSouthId]])).c === 0, "BMV rows must not be copied into locations");
  const summary = listAll.data.summary ?? {};
  check("Summary counts include total, dealerships, BMV, mailing, storage, employee, other and titles in transit", Number(summary.total) >= 9 && Number(summary.bmv) >= 2 && Number(summary.dealerships) >= 2 && Number(summary.mailing) >= 1 && Number(summary.internal_storage) >= 1 && Number(summary.employee_custodian) >= 1 && Number(summary.other) >= 1 && Number(summary.titlesInTransit) >= 0, JSON.stringify(summary));

  const filterSearch = await req(admin.cookie, "GET", `/api/central-locations?search=${encodeURIComponent(names.dealershipA)}`);
  check("Search filters locations by name/address", filterSearch.status === 200 && filterSearch.data.records.some((row) => row.id === locationAId) && !filterSearch.data.records.some((row) => row.name === names.bmvNorth), `${filterSearch.status}`);
  const filterType = await req(admin.cookie, "GET", `/api/central-locations?category=bmv&state=TX&organization=${encodeURIComponent("QA BMV")}`);
  check("Type, state and organization filters find both BMV branches", filterType.status === 200 && filterType.data.records.filter((row) => [bmvNorthId, bmvSouthId].includes(row.id)).length === 2 && filterType.data.records.every((row) => row.category === "bmv"), `${filterType.status} ${JSON.stringify(filterType.data.records?.map((r) => r.name))}`);
  const filterDealer = await req(admin.cookie, "GET", `/api/central-locations?dealer=${dealer.id}`);
  check("Associated dealer filter returns both dealership locations and dealer links", filterDealer.status === 200 && [locationAId, locationBId].every((id) => filterDealer.data.records.some((row) => row.id === id)), `${filterDealer.status}`);
  const filterInactive = await req(admin.cookie, "GET", "/api/central-locations?active=inactive");
  check("Active/inactive filter can isolate inactive locations", filterInactive.status === 200 && filterInactive.data.records.some((row) => row.id === locationBId) && filterInactive.data.records.every((row) => row.active === false), `${filterInactive.status}`);
  const filterActive = await req(admin.cookie, "GET", `/api/central-locations?active=active&search=${encodeURIComponent("QA ")}`);
  check("Active filter excludes inactive locations", filterActive.status === 200 && filterActive.data.records.some((row) => row.id === locationAId) && !filterActive.data.records.some((row) => row.id === locationBId), `${filterActive.status}`);

  // ------------------------------------------------------------ location contacts + documents
  const linkContact = await req(admin.cookie, "POST", `/api/directory/contacts/${contact.id}/affiliations`, {
    organization_type: "location", organization_id: locationAId, job_title: "Location manager", role_label: "Primary contact", is_primary: true,
  });
  check("A contact can be linked to a central location using contact_affiliations", [200, 201].includes(linkContact.status) && (linkContact.data.affiliation?.organization_type === "location" || linkContact.data.affiliation?.organization_id === locationAId || linkContact.data.id), `${linkContact.status} ${linkContact.text.slice(0, 200)}`);
  const contactAff = await one("SELECT id FROM contact_affiliations WHERE organization_type = 'location' AND organization_id = $1 AND contact_id = $2", [locationAId, contact.id]);
  check("Location contact affiliation persisted with organization_type='location'", Boolean(contactAff?.id));

  const fixtureBuffer = fs.readFileSync(FIXTURE);
  const locationDoc = await form(admin.cookie, "/api/attachments", {
    entityType: "location", entityId: locationAId, category: "supporting_document", documentType: "location_photo", documentNotes: "QA location photo",
  }, [{ field: "file", name: "qa-location-photo.png", mimeType: "image/png", buffer: fixtureBuffer }]);
  check("Location document uploads under existing private attachment security", locationDoc.status === 201 && locationDoc.data.attachment?.id, `${locationDoc.status} ${locationDoc.text.slice(0, 200)}`);
  if (locationDoc.data.attachment?.id) {
    seeded.attachmentIds.push(locationDoc.data.attachment.id);
    const attachmentRow = await one("SELECT storage_path, entity_type FROM attachments WHERE id = $1", [locationDoc.data.attachment.id]);
    seeded.attachmentPaths.push(attachmentRow?.storage_path);
    check("Location document is stored under the location entity prefix (not a public URL)", attachmentRow?.entity_type === "location" && attachmentRow?.storage_path?.startsWith(`vip-motors/attachments/location/${locationAId}/`), JSON.stringify(attachmentRow));
  }

  // ------------------------------------------------------------ seed existing vehicle/title for scan + quick update
  const existingVehicle = await one(
    `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, vehicle_location, dealership_location_id, vehicle_location_id)
     VALUES ($1, 2003, 'HONDA', 'ACCORD', 'in_inventory', $2, $2, $3, $3) RETURNING id`,
    [VIN_EXISTING, names.dealershipA, locationAId],
  );
  seeded.vehicleIds.push(existingVehicle.id);
  const existingTitle = await one(
    `INSERT INTO title_records
       (vehicle_id, title_status, title_state, title_number, title_holder, title_location, title_location_id, deal_number, processing_status,
        physical_location, physical_location_type, physical_location_details, physical_custodian, physical_custodian_type, physical_custodian_details,
        physical_location_verified)
     VALUES ($1, 'in_house', 'TX', $2, 'JANE DOE', $3, $4, 'QA-DEAL-1', 'ready_for_bmv',
        $3, 'dealership', $5::jsonb, 'QA Initial Custodian', 'employee', '{}'::jsonb, false)
     RETURNING id`,
    [existingVehicle.id, TITLE_NUMBER, names.dealershipA, locationAId, JSON.stringify({ dealership_id: locationAId, name: names.dealershipA })],
  );
  seeded.titleRecordIds = [existingTitle.id];
  check("Synthetic existing title record seeded for scan matching", Boolean(existingTitle.id));

  // ------------------------------------------------------------ title scanning OCR
  const ocr = await form(admin.cookie, "/api/title-scan/ocr", {}, [{ field: "files", name: "qa-title-front.png", mimeType: "image/png", buffer: fixtureBuffer }]);
  check("OCR endpoint accepts uploaded title image and returns suggested fields", ocr.status === 200 && ocr.data.fields && ocr.data.images?.length === 1, `${ocr.status} ${ocr.text.slice(0, 400)}`);
  const extracted = ocr.data.fields ?? {};
  check("OCR extracts VIN, title number, issuing state, year, make, model, owner, dealer and issue date", extracted.vin === VIN_EXISTING && extracted.title_number === TITLE_NUMBER && extracted.issuing_state === "TX" && extracted.year === 2003 && extracted.make?.toUpperCase() === "HONDA" && extracted.model?.toUpperCase() === "ACCORD" && extracted.owner_name?.toUpperCase() === "JANE DOE" && extracted.dealer_name?.toUpperCase() === "LONE STAR MOTORS" && extracted.issue_date === "2024-04-15", JSON.stringify(extracted));
  check("OCR response marks fields as suggested/unverified and includes other identifiers", Array.isArray(extracted.warnings) && extracted.other_identifiers && String(ocr.data.notice || "").toLowerCase().includes("suggested"), ocr.data.notice);

  const scanExisting = await req(admin.cookie, "POST", "/api/title-scan/match", { fields: extracted });
  check("Scan of existing title finds exact title record and exact vehicle by VIN", scanExisting.status === 200 && scanExisting.data.has_exact && scanExisting.data.exact.some((match) => match.kind === "title_record" && match.id === existingTitle.id && match.vehicle_id === existingVehicle.id) && scanExisting.data.exact.some((match) => match.kind === "vehicle" && match.id === existingVehicle.id), `${scanExisting.status} ${scanExisting.text.slice(0, 500)}`);
  const exactTitleMatch = scanExisting.data.exact?.find((match) => match.kind === "title_record");
  check("Exact match displays current status, physical location and custodian", exactTitleMatch?.title_status === "in_house" && exactTitleMatch?.processing_status === "ready_for_bmv" && exactTitleMatch?.physical_location === names.dealershipA && exactTitleMatch?.physical_custodian === "QA Initial Custodian" && exactTitleMatch?.physical_location_verified === false, JSON.stringify(exactTitleMatch));

  const scanDiffTitle = await req(admin.cookie, "POST", "/api/title-scan/match", { fields: { ...extracted, title_number: "TX-DIFFERENT-9999" } });
  const diffTitleMatch = scanDiffTitle.data.exact?.find((match) => match.kind === "title_record" && match.id === existingTitle.id);
  check("Existing VIN with a different scanned title number is an exact VIN match with a highlighted difference", scanDiffTitle.status === 200 && Boolean(diffTitleMatch) && diffTitleMatch.differences.some((difference) => difference.field === "title_number" && difference.differs && difference.stored === TITLE_NUMBER), `${scanDiffTitle.status} ${JSON.stringify(diffTitleMatch?.differences)}`);
  const unchangedTitle = await one("SELECT title_number, physical_location FROM title_records WHERE id = $1", [existingTitle.id]);
  check("Matching a scan never overwrites stored title number or physical location", unchangedTitle.title_number === TITLE_NUMBER && unchangedTitle.physical_location === names.dealershipA, JSON.stringify(unchangedTitle));

  const scanNoMatch = await req(admin.cookie, "POST", "/api/title-scan/match", { fields: { vin: VIN_NEW, title_number: "NO-MATCH-9001", issuing_state: "CA", year: 2022, make: "TESLA", model: "MODEL3", owner_name: "NEW OWNER" } });
  check("Scan with no matching VIN/title returns no_match and allows reviewed new-record flow", scanNoMatch.status === 200 && scanNoMatch.data.no_match === true && scanNoMatch.data.exact?.length === 0 && scanNoMatch.data.possible?.length === 0, `${scanNoMatch.status} ${scanNoMatch.text.slice(0, 400)}`);

  // possible match path: same year/make/model but no VIN/title
  const scanPossible = await req(admin.cookie, "POST", "/api/title-scan/match", { fields: { year: 2003, make: "HONDA", model: "ACCORD" } });
  check("Scans without VIN/title can surface possible matches by year, make and model", scanPossible.status === 200 && scanPossible.data.possible?.some((match) => match.vehicle_id === existingVehicle.id && !match.exact), `${scanPossible.status} ${scanPossible.text.slice(0, 400)}`);

  // ------------------------------------------------------------ scan attach to existing record
  const scanAttach = await form(admin.cookie, "/api/attachments", {
    entityType: "title_record", entityId: existingTitle.id, category: "supporting_document", documentType: "title_scan", documentNotes: "QA original scan attached without overwriting data.",
  }, [{ field: "file", name: "qa-title-scan.png", mimeType: "image/png", buffer: fixtureBuffer }]);
  check("Original scan attaches to an existing title record", scanAttach.status === 201 && scanAttach.data.attachment?.id, `${scanAttach.status} ${scanAttach.text.slice(0, 250)}`);
  const scanAttachmentId = scanAttach.data.attachment?.id;
  if (scanAttachmentId) {
    seeded.attachmentIds.push(scanAttachmentId);
    const row = await one("SELECT storage_path, entity_type, entity_id, original_filename FROM attachments WHERE id = $1", [scanAttachmentId]);
    seeded.attachmentPaths.push(row?.storage_path);
    check("Scan attachment uses existing private title_record document storage", row?.entity_type === "title_record" && row?.entity_id === existingTitle.id && row?.storage_path?.startsWith(`vip-motors/attachments/title_record/${existingTitle.id}/`) && row?.original_filename === "qa-title-scan.png", JSON.stringify(row));
    const fetched = await req(admin.cookie, "GET", `/api/attachments?entityType=title_record&entityId=${existingTitle.id}`);
    check("Attached scan is listed on the title record documents", fetched.status === 200 && fetched.data.attachments?.some((attachment) => attachment.id === scanAttachmentId), `${fetched.status}`);
    const employeeFile = await req(employee.cookie, "GET", `/api/attachments?entityType=title_record&entityId=${existingTitle.id}`);
    check("Employee without document permission cannot list title scan attachments", [401, 403].includes(employeeFile.status), `${employeeFile.status}`);
  }
  const employeeOcr = await form(employee.cookie, "/api/title-scan/ocr", {}, [{ field: "files", name: "employee.png", mimeType: "image/png", buffer: fixtureBuffer }]);
  check("Employee without titles:edit cannot use OCR endpoint", employeeOcr.status === 403, `${employeeOcr.status}`);

  // ------------------------------------------------------------ quick physical title location updates
  const before = await one("SELECT title_status, processing_status, title_holder, deal_number, physical_location, physical_custodian, physical_location_verified, previous_physical_location, previous_physical_custodian FROM title_records WHERE id = $1", [existingTitle.id]);
  const quickMailing = await req(admin.cookie, "POST", `/api/vehicles/${existingVehicle.id}/title-operations`, {
    action: "resolve_location", location_type: "mailing", location_details: { location_id: mailingId, name: names.mailing },
    custodian_mode: "set", custodian_name: "QA Mailing Custodian", notes: "Moved to mailing batch for QA.", attachment_id: scanAttachmentId,
  });
  check("Quick Update Physical Location succeeds for a mailing/in-transit central location", quickMailing.status === 200, `${quickMailing.status} ${quickMailing.text.slice(0, 300)}`);
  const afterMailing = await one("SELECT * FROM title_records WHERE id = $1", [existingTitle.id]);
  check("Quick update changes physical location and details", afterMailing.physical_location === names.mailing && afterMailing.physical_location_type === "mailing" && afterMailing.physical_location_details?.location_id === mailingId, JSON.stringify(afterMailing.physical_location_details));
  check("Quick update changes custodian when supplied and records user/timestamp", afterMailing.physical_custodian === "QA Mailing Custodian" && Boolean(afterMailing.physical_location_updated_at), JSON.stringify({ custodian: afterMailing.physical_custodian, updated: afterMailing.physical_location_updated_at }));
  check("Quick update preserves previous location and previous custodian", afterMailing.previous_physical_location === before.physical_location && afterMailing.previous_physical_custodian === before.physical_custodian, JSON.stringify({ prevLoc: afterMailing.previous_physical_location, prevCust: afterMailing.previous_physical_custodian }));
  check("Quick location-only update does not change processing status, title status, ownership/legal holder, or deal info", afterMailing.processing_status === before.processing_status && afterMailing.processing_status === "ready_for_bmv" && afterMailing.title_status === before.title_status && afterMailing.title_holder === before.title_holder && afterMailing.deal_number === before.deal_number, JSON.stringify({ processing: afterMailing.processing_status, status: afterMailing.title_status, holder: afterMailing.title_holder, deal: afterMailing.deal_number }));
  check("Quick update does not automatically verify the physical location", afterMailing.physical_location_verified === false && !afterMailing.physical_location_verified_at, JSON.stringify({ verified: afterMailing.physical_location_verified, at: afterMailing.physical_location_verified_at }));
  const movement1 = await many("SELECT * FROM title_movements WHERE vehicle_id = $1 ORDER BY moved_at, id", [existingVehicle.id]);
  check("Permanent location-history entry records previous/new location, custodian, user and timestamp", movement1.length === 1 && movement1[0].previous_location === before.physical_location && movement1[0].new_location === names.mailing && movement1[0].previous_custodian === before.physical_custodian && movement1[0].new_custodian === "QA Mailing Custodian" && movement1[0].released_by_user_id === adminUser.id && movement1[0].created_by_name === adminUser.name && Boolean(movement1[0].moved_at), JSON.stringify(movement1[0]));
  const history1 = await many("SELECT note FROM title_processing_history WHERE vehicle_id = $1 ORDER BY changed_at DESC", [existingVehicle.id]);
  check("Permanent processing history keeps a note for the physical location update", history1.some((row) => String(row.note).includes(names.mailing) && String(row.note).includes("Moved to mailing batch")), JSON.stringify(history1.slice(0, 2)));

  const quickBmv = await req(admin.cookie, "POST", `/api/vehicles/${existingVehicle.id}/title-operations`, {
    action: "resolve_location", location_type: "bmv", location_details: { bmv_office_id: bmvNorthId, office: names.bmvNorth },
    custodian_mode: "keep", notes: "At BMV branch North for QA.",
  });
  const afterBmv = await one("SELECT * FROM title_records WHERE id = $1", [existingTitle.id]);
  check("Quick update selects a specific BMV branch from centralized directory and keeps custodian when omitted", quickBmv.status === 200 && afterBmv.physical_location === names.bmvNorth && afterBmv.physical_location_type === "bmv" && afterBmv.physical_location_details?.bmv_office_id === bmvNorthId && afterBmv.physical_custodian === "QA Mailing Custodian", `${quickBmv.status} ${JSON.stringify(afterBmv.physical_location_details)} custodian=${afterBmv.physical_custodian}`);
  check("Second quick update preserves the previous mailing location in history", afterBmv.previous_physical_location === names.mailing, `${afterBmv.previous_physical_location}`);

  const quickStorage = await req(admin.cookie, "POST", `/api/vehicles/${existingVehicle.id}/title-operations`, {
    action: "resolve_location", location_type: "internal_storage", location_details: { location_id: storageId, name: names.storage },
    custodian_mode: "keep", notes: "Stored internally after BMV.",
  });
  const quickEmployee = await req(admin.cookie, "POST", `/api/vehicles/${existingVehicle.id}/title-operations`, {
    action: "resolve_location", location_type: "employee_custodian", location_details: { location_id: employeeLocationId, name: names.employee },
    custodian_mode: "set", custodian_name: "Jordan Staff", notes: "Assigned to employee custodian.",
  });
  const quickOther = await req(admin.cookie, "POST", `/api/vehicles/${existingVehicle.id}/title-operations`, {
    action: "resolve_location", location_type: "other", location_details: { location_id: otherId, name: names.other },
    custodian_mode: "set", custodian_name: "QA Partner Custodian", notes: "Held at partner location.",
  });
  const quickCustom = await req(admin.cookie, "POST", `/api/vehicles/${existingVehicle.id}/title-operations`, {
    action: "resolve_location", location_type: "other", location_details: { name: "QA Custom Courthouse Vault" },
    custodian_mode: "keep", notes: "At custom vault not in directory.",
  });
  check("Quick update supports central internal storage, employee/custodian and other locations, plus custom other location", [quickStorage, quickEmployee, quickOther, quickCustom].every((response) => response.status === 200), `${quickStorage.status}/${quickEmployee.status}/${quickOther.status}/${quickCustom.status}`);
  const finalTitle = await one("SELECT physical_location, physical_location_type, physical_custodian, physical_location_verified, processing_status, title_status, title_holder, deal_number FROM title_records WHERE id = $1", [existingTitle.id]);
  check("Final custom other location save keeps physical location and custodian", finalTitle.physical_location === "QA Custom Courthouse Vault" && finalTitle.physical_custodian === "QA Partner Custodian" && finalTitle.physical_location_verified === false, JSON.stringify(finalTitle));
  const movements = await many("SELECT * FROM title_movements WHERE vehicle_id = $1 ORDER BY moved_at, id", [existingVehicle.id]);
  const locationsInHistory = movements.map((row) => row.new_location);
  check("Location history is preserved across multiple moves with previous location chain", movements.length >= 6 && locationsInHistory.includes(names.mailing) && locationsInHistory.includes(names.bmvNorth) && locationsInHistory.includes(names.storage) && locationsInHistory.includes(names.employee) && locationsInHistory.includes(names.other) && locationsInHistory.includes("QA Custom Courthouse Vault") && movements.some((row) => row.previous_location === names.mailing && row.new_location === names.bmvNorth) && movements.some((row) => row.new_custodian === "QA Partner Custodian"), JSON.stringify(locationsInHistory));
  const bundle = await req(admin.cookie, "GET", `/api/vehicles/${existingVehicle.id}/title-operations`);
  check("Vehicle title operations bundle exposes permanent movement history", bundle.status === 200 && Array.isArray(bundle.data.movements) && bundle.data.movements.some((row) => row.new_location === "QA Custom Courthouse Vault"), `${bundle.status} keys=${Object.keys(bundle.data || {}).join(",")}`);
  check("Title status, processing status, owner and deal remain unchanged after all location-only moves", finalTitle.processing_status === "ready_for_bmv" && finalTitle.title_status === "in_house" && finalTitle.title_holder === "JANE DOE" && finalTitle.deal_number === "QA-DEAL-1", JSON.stringify(finalTitle));

  // custodian-only change history
  const custodianOnly = await req(admin.cookie, "POST", `/api/vehicles/${existingVehicle.id}/title-operations`, {
    action: "resolve_location", location_type: "other", location_details: { location_id: otherId, name: names.other },
    custodian_mode: "keep", notes: "Confirm same location for custodian change test.",
  });
  const beforeCustodianOnly = await one("SELECT physical_location, physical_custodian FROM title_records WHERE id = $1", [existingTitle.id]);
  const movementCountBeforeCustodianChange = (await one("SELECT COUNT(*)::int AS c FROM title_movements WHERE vehicle_id = $1", [existingVehicle.id])).c;
  const custodianChange = await req(admin.cookie, "POST", `/api/vehicles/${existingVehicle.id}/title-operations`, {
    action: "resolve_location", location_type: "other", location_details: { location_id: otherId, name: names.other },
    custodian_mode: "set", custodian_name: "QA Custodian Changed", notes: "Custodian change only.",
  });
  const afterCustodianOnly = await one("SELECT physical_location, physical_custodian, previous_physical_location, previous_physical_custodian FROM title_records WHERE id = $1", [existingTitle.id]);
  const movementCountAfterCustodian = (await one("SELECT COUNT(*)::int AS c FROM title_movements WHERE vehicle_id = $1", [existingVehicle.id])).c;
  const custodianHistoryRows = await many("SELECT note FROM title_processing_history WHERE vehicle_id = $1 ORDER BY changed_at DESC", [existingVehicle.id]);
  check("Custodian-only change is recorded in previous custodian fields and permanent history without a fake location movement", custodianOnly.status === 200 && custodianChange.status === 200 && afterCustodianOnly.physical_custodian === "QA Custodian Changed" && afterCustodianOnly.previous_physical_custodian === "QA Partner Custodian" && movementCountAfterCustodian === movementCountBeforeCustodianChange && custodianHistoryRows.some((row) => String(row.note).includes("Custodian changed from QA Partner Custodian to QA Custodian Changed")) && beforeCustodianOnly.physical_location === names.other, JSON.stringify({ beforeCustodianOnly, afterCustodianOnly, movementCountBeforeCustodianChange, movementCountAfterCustodian, note: custodianHistoryRows[0]?.note }));

  // employee cannot update physical location
  const employeeQuick = await req(employee.cookie, "POST", `/api/vehicles/${existingVehicle.id}/title-operations`, {
    action: "resolve_location", location_type: "other", location_details: { name: "Unauthorized Move" }, custodian_mode: "keep",
  });
  check("Employee without titles:edit cannot update title physical location", employeeQuick.status === 403, `${employeeQuick.status}`);

  // ------------------------------------------------------------ no-match new record flow + duplicate prevention
  const prefillPage = await req(admin.cookie, "GET", `/vehicles/new?from_scan=1&vin=${VIN_NEW}&year=2022&make=TESLA&model=MODEL3&title_number=NO-MATCH-9001&title_state=CA&owner_name=NEW%20OWNER&dealer_name=QA%20DEALER&issue_date=2025-01-15`);
  check("No-match scan can prefill existing Add Vehicle form with reviewed values and title suggestions", prefillPage.status === 200 && prefillPage.text.includes("data-scan-prefill-title-fields") && prefillPage.text.includes(VIN_NEW) && prefillPage.text.includes("NO-MATCH-9001") && prefillPage.text.includes("NEW OWNER"), `${prefillPage.status} len=${prefillPage.text.length}`);

  const createNew = await req(admin.cookie, "POST", "/api/vehicles", {
    vin: VIN_NEW, year: "2022", make: "TESLA", model: "MODEL3", status: "in_inventory",
    dealership_location: names.dealershipA, vehicle_location: names.dealershipA,
    initial_title: { title_number: "NO-MATCH-9001", title_state: "CA", owner_name: "NEW OWNER", dealer_name: "QA DEALER", issue_date: "2025-01-15" },
  });
  check("Reviewed no-match information creates a new vehicle through the existing vehicle API", createNew.status === 201 && createNew.data.vehicle?.id, `${createNew.status} ${createNew.text.slice(0, 300)}`);
  const newVehicleId = createNew.data.vehicle?.id;
  let newTitleRecord = null;
  if (newVehicleId) {
    seeded.vehicleIds.push(newVehicleId);
    seeded.titleRecordIds.push(...(await many("SELECT id FROM title_records WHERE vehicle_id = $1", [newVehicleId])).map((row) => row.id));
    newTitleRecord = await one("SELECT id, title_number, title_state, title_status, processing_status, notes FROM title_records WHERE vehicle_id = $1", [newVehicleId]);
    check("Initial title form values populate title number/state and keep OCR owner/dealer/date as unverified suggestions", newTitleRecord?.title_number === "NO-MATCH-9001" && newTitleRecord?.title_state === "CA" && newTitleRecord?.title_status === "waiting_to_receive" && String(newTitleRecord?.notes).includes("NEW OWNER") && String(newTitleRecord?.notes).includes("QA DEALER") && String(newTitleRecord?.notes).includes("unverified"), JSON.stringify(newTitleRecord));
    const duplicateAttempt = await req(admin.cookie, "POST", "/api/vehicles", {
      vin: VIN_NEW, year: "2022", make: "TESLA", model: "MODEL3", status: "in_inventory",
      dealership_location: names.dealershipA, vehicle_location: names.dealershipA,
    });
    check("Duplicate vehicle/title creation for the same VIN is prevented", duplicateAttempt.status === 409 && duplicateAttempt.data.existingVehicle?.id === newVehicleId, `${duplicateAttempt.status} ${duplicateAttempt.text.slice(0, 200)}`);
    const duplicateTitleCount = (await one("SELECT COUNT(*)::int AS c FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL", [newVehicleId])).c;
    check("No duplicate title record was created for the new vehicle", duplicateTitleCount === 1, `${duplicateTitleCount}`);
  }

  // ------------------------------------------------------------ UI entry points / mobile-friendly scan controls
  const vehiclesPage = await req(admin.cookie, "GET", "/vehicles");
  check("Vehicles & Titles page exposes prominent Scan Title action", vehiclesPage.status === 200 && vehiclesPage.text.includes("data-scan-title-button") && vehiclesPage.text.includes("Scan Title"), `${vehiclesPage.status}`);
  const titleRecordsPage = await req(admin.cookie, "GET", `/vehicles?view=title_records&search=${VIN_EXISTING}`);
  check("Title records search results include quick Update Physical Location action", titleRecordsPage.status === 200 && titleRecordsPage.text.includes(`/vehicles/${existingVehicle.id}`) && titleRecordsPage.text.includes("data-quick-location-button") && titleRecordsPage.text.includes("Update Physical Location"), `${titleRecordsPage.status}`);
  const vehiclePage = await req(admin.cookie, "GET", `/vehicles/${existingVehicle.id}`);
  check("Vehicle details page includes quick Update Physical Location action", vehiclePage.status === 200 && vehiclePage.text.includes("data-quick-location-button") && vehiclePage.text.includes("Update Physical Location"), `${vehiclePage.status}`);
  const centralPage = await req(admin.cookie, "GET", `/directory/locations?search=${encodeURIComponent(names.dealershipA)}`);
  check("Directory Locations page renders centralized locations, counts, filters and quick actions", centralPage.status === 200 && centralPage.text.includes("data-central-locations") && centralPage.text.includes(names.dealershipA) && centralPage.text.includes("data-location-count") && centralPage.text.includes("Titles at location") && centralPage.text.includes("data-scan-title-button"), `${centralPage.status} len=${centralPage.text.length}`);
  const centralBmvFilterPage = await req(admin.cookie, "GET", "/directory/locations?category=bmv&state=TX");
  check("Directory Locations page shows BMV branches under the BMV filter", centralBmvFilterPage.status === 200 && centralBmvFilterPage.text.includes(names.bmvNorth) && centralBmvFilterPage.text.includes(names.bmvSouth), `${centralBmvFilterPage.status}`);
  const locationProfile = await req(admin.cookie, "GET", `/directory/locations/${locationAId}`);
  check("Location profile shows contacts, documents and quick title location update", locationProfile.status === 200 && locationProfile.text.includes("data-directory-profile=\"location\"") && locationProfile.text.includes(`Quinn QA ${suffix}`) && locationProfile.text.includes("qa-location-photo.png") && locationProfile.text.includes("data-quick-location-button") && locationProfile.text.includes(`/vehicles/${existingVehicle.id}`), `${locationProfile.status} len=${locationProfile.text.length}`);
  const bmvProfileMove = await req(admin.cookie, "POST", `/api/vehicles/${existingVehicle.id}/title-operations`, {
    action: "resolve_location", location_type: "bmv", location_details: { bmv_office_id: bmvNorthId, office: names.bmvNorth },
    custodian_mode: "keep", notes: "Returned to BMV branch for profile quick-update QA.",
  });
  const bmvProfile = await req(admin.cookie, "GET", `/directory/bmv-offices/${bmvNorthId}`);
  check("BMV profile shows branch fields and quick title location update section", bmvProfileMove.status === 200 && bmvProfile.status === 200 && bmvProfile.text.includes("data-directory-profile=\"bmv_office\"") && bmvProfile.text.includes(names.bmvNorth) && bmvProfile.text.includes("titles-at-location") && bmvProfile.text.includes(`/vehicles/${existingVehicle.id}`) && bmvProfile.text.includes("data-quick-location-button"), `${bmvProfileMove.status}/${bmvProfile.status}`);
  const centralProfileApi = await req(admin.cookie, "GET", `/api/central-locations/${locationAId}?source=location`);
  check("Central location profile API returns preserved IDs, dealer links, contacts and documents", centralProfileApi.status === 200 && centralProfileApi.data.profile?.location?.id === locationAId && centralProfileApi.data.profile?.dealers?.some((row) => row.id === dealer.id) && centralProfileApi.data.profile?.contacts?.some((row) => row.contact_id === contact.id) && centralProfileApi.data.profile?.documents?.some((row) => row.original_filename === "qa-location-photo.png"), `${centralProfileApi.status} ${centralProfileApi.text.slice(0, 250)}`);
  const centralOptions = await req(admin.cookie, "GET", "/api/central-locations?options=1");
  check("Quick update location options include active central and BMV locations with category/source IDs", centralOptions.status === 200 && centralOptions.data.options?.some((row) => row.id === locationAId && row.category === "dealership") && centralOptions.data.options?.some((row) => row.id === bmvNorthId && row.source === "bmv") && !centralOptions.data.options?.some((row) => row.id === locationBId), `${centralOptions.status}`);

  // mobile upload flow with multiple title images
  const multiUpload = await form(admin.cookie, "/api/title-scan/ocr", {}, [
    { field: "files", name: "qa-front.png", mimeType: "image/png", buffer: fixtureBuffer },
    { field: "files", name: "qa-back.png", mimeType: "image/png", buffer: fixtureBuffer },
  ]);
  check("Multiple title images upload together for OCR (front/back flow) and image previews have server metadata", multiUpload.status === 200 && multiUpload.data.images?.length === 2 && multiUpload.data.fields?.vin === VIN_EXISTING && multiUpload.data.images.every((image) => image.name && typeof image.confidence === "number"), `${multiUpload.status} ${multiUpload.text.slice(0, 250)}`);
  const badUpload = await form(admin.cookie, "/api/title-scan/ocr", {}, [{ field: "files", name: "not-image.txt", mimeType: "text/plain", buffer: Buffer.from("not an image") }]);
  check("OCR rejects non-image uploads", badUpload.status === 400, `${badUpload.status}`);

  // existing title processing regression: normal title status update still works without touching physical location
  const preStatusPatch = await one("SELECT physical_location, physical_custodian, physical_location_type, physical_location_details, physical_location_verified FROM title_records WHERE id = $1", [existingTitle.id]);
  const titlePatch = await req(admin.cookie, "PATCH", `/api/vehicles/${existingVehicle.id}/title`, { title_number: TITLE_NUMBER, title_state: "TX", title_status: "sent_out", notes: "QA regression title status update" });
  const postStatusPatch = await one("SELECT title_status, physical_location, physical_custodian, physical_location_type, physical_location_details, physical_location_verified FROM title_records WHERE id = $1", [existingTitle.id]);
  check("Existing title details API still updates status and leaves quick-update physical custody fields intact", titlePatch.status === 200 && postStatusPatch.title_status === "sent_out" && JSON.stringify(postStatusPatch.physical_location_details) === JSON.stringify(preStatusPatch.physical_location_details) && postStatusPatch.physical_location === preStatusPatch.physical_location && postStatusPatch.physical_custodian === preStatusPatch.physical_custodian, `${titlePatch.status} ${titlePatch.text.slice(0, 200)}`);
} finally {
  await cleanup();
  await pool.end();
}

const failed = results.filter((result) => !result.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) {
  console.error("FAILED:", failed.map((result) => `${result.name} (${result.detail})`).join("\n"));
  process.exit(1);
}
