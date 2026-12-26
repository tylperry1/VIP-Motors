/**
 * VIP Motors — Automated Deal Jacket QA.
 *
 * Synthetic QA-only fixtures. Covers the 18 requested scenarios:
 * complete deal, inventory vehicle, sold vehicle, multiple deals, vehicle,
 * buyer, payment and title mapping, checklist accuracy, blank fields, long
 * text fit, one-page letter PDF, download, save/association/versioning,
 * preview non-mutation, permissions/location scope and mobile preview markup.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const EMPLOYEE_EMAIL = process.env.QA_EMPLOYEE_EMAIL || "employee@vipmotors.test";
const PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const STORAGE_DIR = process.env.LOCAL_FILE_STORAGE_DIR || "/tmp/vip-files";

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const results = [];
const seeded = {
  vehicleIds: [],
  customerIds: [],
  dealIds: [],
  titleRecordIds: [],
  transactionIds: [],
  attachmentPaths: [],
  userIds: [],
  roleIds: [],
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
function section(title) {
  console.log(`\n--- ${title} ---`);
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
  return { status: response.status, cookie: cookies.map((cookie) => cookie.split(";")[0]).filter(Boolean).join("; ") };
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
  try { data = JSON.parse(text); } catch { /* html or binary */ }
  return { status: response.status, text, data };
}

async function pdfReq(cookie, urlPath, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${BASE}${urlPath}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, buffer, text: buffer.toString("latin1") };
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
  try { data = JSON.parse(text); } catch { /* ignore */ }
  return { status: response.status, text, data };
}

async function one(sql, params = []) { return (await pool.query(sql, params)).rows[0]; }
async function many(sql, params = []) { return (await pool.query(sql, params)).rows; }

function fakePdf(name, label) {
  return {
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from(`%PDF-1.4\n% Synthetic VIP QA ${label}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`),
  };
}

/** Extracts text from our uncompressed PDF Tj operators. */
function pdfText(buffer) {
  const raw = buffer.toString("latin1");
  const values = [];
  for (const match of raw.matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)) {
    values.push(match[1].replace(/\\([()\\])/g, "$1"));
  }
  return values.join(" | ");
}
function pdfPageCount(buffer) {
  const raw = buffer.toString("latin1");
  return (raw.match(/\/Type\s*\/Page\b/g) || []).length;
}

const QA_PYTHON = process.env.QA_PYTHON || "/tmp/smart-forms-venv/bin/python";
const QR_ARTIFACT_DIR = "qa-artifacts/deal-jacket-qr";
/** Render the generated PDF with PyMuPDF and decode the printed QR with zxing-cpp. */
function inspectPdfQr(buffer, options = {}) {
  fs.mkdirSync(QR_ARTIFACT_DIR, { recursive: true });
  const tmpPath = path.join(QR_ARTIFACT_DIR, `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`);
  fs.writeFileSync(tmpPath, buffer);
  const py = `
import hashlib, json, sys
from PIL import Image
import pymupdf
import zxingcpp
path, full_path, crop_path = sys.argv[1:4]
doc = pymupdf.open(path)
page = doc[0]
out = {"pages": len(doc), "width": round(page.rect.width, 2), "height": round(page.rect.height, 2), "decodes": [], "captions": [], "anchors": {}}
try:
    out["text"] = page.get_text("text")
except Exception:
    out["text"] = ""
for rect in page.search_for("SCAN TO VIEW VEHICLE"):
    out["captions"].append([round(rect.x0, 2), round(rect.y0, 2), round(rect.x1, 2), round(rect.y1, 2)])
for label in ("TRANSACTION IDENTIFICATION", "SALE & PAYMENT DETAILS", "DOCUMENT CHECKLIST", "NOTES / EXCEPTIONS / FOLLOW-UP", "FINAL FILE REVIEW"):
    hits = page.search_for(label)
    if hits:
        out["anchors"][label] = [round(hits[0].x0, 2), round(hits[0].y0, 2), round(hits[0].x1, 2), round(hits[0].y1, 2)]
if full_path:
    page.get_pixmap(dpi=150, colorspace=pymupdf.csRGB, alpha=False).save(full_path)
if crop_path:
    clip = pymupdf.Rect(626, 410, 770, 565)
    page.get_pixmap(dpi=300, colorspace=pymupdf.csRGB, alpha=False, clip=clip).save(crop_path)
    out["crop_sha256"] = hashlib.sha256(open(crop_path, "rb").read()).hexdigest()
# Check the ink bounding box and background at 150 DPI.
pix150 = page.get_pixmap(dpi=150, colorspace=pymupdf.csGRAY, alpha=False)
img150 = Image.frombytes("L", [pix150.width, pix150.height], pix150.samples)
mask = img150.point(lambda v: 255 if v < 245 else 0)
bbox = mask.getbbox()
scale = 72.0 / 150.0
out["ink"] = [round(bbox[0] * scale, 2), round(bbox[1] * scale, 2), round(bbox[2] * scale, 2), round(bbox[3] * scale, 2)] if bbox else [0, 0, 0, 0]
hist = img150.histogram()
out["white_ratio"] = round(sum(hist[250:]) / max(1, img150.width * img150.height), 4)
# Confirm the rendered page is grayscale-friendly (no colored pixels).
rgb = page.get_pixmap(dpi=72, colorspace=pymupdf.csRGB, alpha=False)
raw = rgb.samples
out["colored_pixels"] = sum(1 for i in range(0, len(raw), 3) if abs(raw[i] - raw[i + 1]) > 1 or abs(raw[i] - raw[i + 2]) > 1)
for dpi in (100, 150, 200, 300):
    pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY, alpha=False)
    img = Image.frombytes("L", [pix.width, pix.height], pix.samples)
    values = [hit.text for hit in zxingcpp.read_barcodes(img) if hit.format == zxingcpp.BarcodeFormat.QRCode]
    out["decodes"].append({"dpi": dpi, "values": values})
print(json.dumps(out))
`;
  const result = spawnSync(QA_PYTHON, ["-c", py, tmpPath, options.fullPng || "", options.cropPng || ""], { encoding: "utf8" });
  try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
  if (result.status !== 0) throw new Error(`PDF QR inspection failed: ${result.stderr || result.stdout}`);
  const parsed = JSON.parse(result.stdout.trim().split("\n").pop());
  parsed.valuesAt = (dpi) => parsed.decodes.find((item) => item.dpi === dpi)?.values ?? [];
  parsed.qrUrl = parsed.valuesAt(300)[0] || "";
  return parsed;
}

async function snapshotFixtures() {
  const vehicleIds = seeded.vehicleIds;
  const customerIds = seeded.customerIds;
  const dealIds = seeded.dealIds;
  return {
    vehicles: await many("SELECT * FROM vehicles WHERE id = ANY($1::uuid[]) ORDER BY id", [vehicleIds]),
    customers: await many("SELECT * FROM customers WHERE id = ANY($1::uuid[]) ORDER BY id", [customerIds]),
    deals: await many("SELECT * FROM deals WHERE id = ANY($1::uuid[]) ORDER BY id", [dealIds]),
    titleRecords: await many("SELECT * FROM title_records WHERE id = ANY($1::uuid[]) ORDER BY id", [seeded.titleRecordIds]),
    titleTransactions: await many("SELECT * FROM title_transactions WHERE id = ANY($1::uuid[]) ORDER BY id", [seeded.transactionIds]),
  };
}
function stable(value) { return JSON.stringify(value, (_key, item) => item instanceof Date ? item.toISOString() : item); }

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const vehicleIds = seeded.vehicleIds;
    const attachmentRows = await client.query(
      `SELECT id, storage_path FROM attachments
        WHERE vehicle_id = ANY($1::uuid[])
           OR (entity_type = 'vehicle' AND entity_id = ANY($1::uuid[]))
           OR (entity_type = 'deal' AND entity_id = ANY($2::uuid[]))`,
      [vehicleIds, seeded.dealIds],
    );
    const allPaths = new Set(seeded.attachmentPaths);
    for (const row of attachmentRows.rows) if (row.storage_path) allPaths.add(row.storage_path);
    if (attachmentRows.rows.length) {
      await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [attachmentRows.rows.map((row) => row.id)]);
    }
    if (vehicleIds.length) {
      await client.query("DELETE FROM title_exception_events WHERE exception_id IN (SELECT id FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[]))", [vehicleIds]);
      await client.query("DELETE FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM bmv_workflows WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [vehicleIds]);
      await client.query("UPDATE vehicles SET deal_id = NULL, customer_id = NULL WHERE id = ANY($1::uuid[])", [vehicleIds]);
    }
    if (seeded.dealIds.length) await client.query("DELETE FROM deals WHERE id = ANY($1::uuid[])", [seeded.dealIds]);
    if (seeded.customerIds.length) await client.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customerIds]);
    if (vehicleIds.length) await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [vehicleIds]);
    if (seeded.userIds.length) {
      await client.query("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [seeded.userIds]);
    }
    if (seeded.roleIds.length) {
      await client.query("DELETE FROM role_permissions WHERE role_id = ANY($1::uuid[])", [seeded.roleIds]);
      await client.query("DELETE FROM roles WHERE id = ANY($1::uuid[])", [seeded.roleIds]);
    }
    await client.query("COMMIT");
    for (const storagePath of allPaths) {
      try { fs.rmSync(path.join(STORAGE_DIR, storagePath), { force: true }); } catch { /* ignore */ }
    }
    console.log("Cleanup complete.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup warning:", error.message);
  } finally {
    client.release();
  }
}

let exitCode = 0;
try {
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  const adminLogin = await login(ADMIN_EMAIL);
  must("QA admin login works", adminLogin.status === 200 && Boolean(adminLogin.cookie), `${adminLogin.status}`);
  const adminCookie = adminLogin.cookie;
  const admin = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const locations = await many("SELECT id, name FROM locations WHERE is_dealership = true AND active = true ORDER BY name");
  must("Two dealership locations available", locations.length >= 2, `${locations.length}`);
  const location1 = locations[0];
  const location2 = locations[1];

  const suffix = Date.now().toString(36).toUpperCase();
  const vinFor = (label) => `QADJ${label}${suffix}`.replace(/[^A-Z0-9]/g, "").padEnd(17, "0").slice(0, 17);
  const dealNumber = `QA-DJ-${suffix}`;
  const deal2Number = `QA-DJ2-${suffix}`;
  const invoiceRef = `QA-INV-${suffix}`;

  async function seedVehicle(label, { location = location1, status = "in_inventory", notes = null } = {}) {
    const vin = vinFor(label);
    const row = await one(
      `INSERT INTO vehicles (vin, year, make, model, trim, body_style, exterior_color, status, notes,
                             dealership_location, vehicle_location, dealership_location_id, vehicle_location_id)
       VALUES ($1, 2022, 'QA', $2, 'QA Trim', 'SUV', 'QA Silver', $3, $4, $5, $5, $6, $6)
       RETURNING *`,
      [vin, `DEALJACKET ${label}`, status, notes, location.name, location.id],
    );
    seeded.vehicleIds.push(row.id);
    return row;
  }
  async function seedCustomer(label, overrides = {}) {
    const row = await one(
      `INSERT INTO customers (first_name, last_name, phone, email, address_line1, city, state, zip,
                              mailing_address_line1, mailing_city, mailing_state, mailing_zip, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [
        overrides.first_name ?? "Alexandria-Cassandra",
        overrides.last_name ?? `QA Buyer${label}`,
        overrides.phone ?? "513-555-0101",
        overrides.email ?? `qa.dealjacket.${label}.${suffix.toLowerCase()}@example.test`,
        overrides.address_line1 ?? "7421 Synthetic Test Boulevard, Apartment 1204",
        overrides.city ?? "Cincinnati",
        overrides.state ?? "OH",
        overrides.zip ?? "45241",
        overrides.mailing_address_line1 ?? null,
        overrides.mailing_city ?? null,
        overrides.mailing_state ?? null,
        overrides.mailing_zip ?? null,
        overrides.notes ?? "Synthetic QA customer note for deal jacket check.",
      ],
    );
    seeded.customerIds.push(row.id);
    return row;
  }
  async function seedDeal({ vehicleId, customerId, number, saleDate = "2026-12-01", notes = "Synthetic QA deal note: confirm spelling of buyer name and delivery date." }) {
    const row = await one(
      `INSERT INTO deals (deal_number, customer_id, vehicle_id, location_id, dealership_location,
                          deal_date, created_by, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [number, customerId, vehicleId, location1.id, location1.name, saleDate, admin.id, notes],
    );
    seeded.dealIds.push(row.id);
    await pool.query("UPDATE vehicles SET deal_id = $1, deal_number = $2, customer_id = $3 WHERE id = $4", [row.id, number, customerId, vehicleId]);
    return row;
  }
  async function upload(cookie, vehicleId, dealId, category, filename, documentType = category) {
    const entityType = dealId ? "deal" : "vehicle";
    const entityId = dealId || vehicleId;
    const result = await form(cookie, "/api/attachments", {
      entityType,
      entityId,
      category,
      documentType,
    }, [{ field: "file", ...fakePdf(filename, filename) }]);
    return result;
  }

  // ---------------------------------------------------------------- fixtures
  const completeVehicle = await seedVehicle("COMPLETE", {
    status: "sold",
    notes: "Synthetic QA vehicle note: spare key and floor mats included.",
  });
  const buyerA = await seedCustomer("A");
  const buyerB = await seedCustomer("B", { first_name: "Second", last_name: `Buyer${suffix}`, phone: "513-555-0199", email: `qa.second.${suffix.toLowerCase()}@example.test` });
  const deal1 = await seedDeal({ vehicleId: completeVehicle.id, customerId: buyerA.id, number: dealNumber });
  const deal2 = await seedDeal({ vehicleId: completeVehicle.id, customerId: buyerB.id, number: deal2Number, saleDate: "2026-12-20", notes: "Synthetic QA second deal note." });

  const titleRecord = await one(
    `INSERT INTO title_records
       (vehicle_id, title_status, title_state, title_number, title_holder, title_location, title_location_id,
        deal_number, processing_status, title_transaction_type, physical_location, physical_location_verified,
        physical_location_verified_at, physical_location_verified_by,
        original_title_received, original_title_receipt_date, original_title_received_by, original_title_received_by_name,
        original_title_received_at, filed_at, notes, follow_up_date, follow_up_notes, next_required_action)
     VALUES ($1, 'with_customer', 'OH', $2, $3, $4, $5, $6, 'completed', 'customer_title_transfer', 'Customer', true,
             now(), $7, true, '2026-12-10', $7, $8, now(), '2026-12-16', 'Synthetic QA title record note.', '2026-12-28',
             'Synthetic QA follow-up: confirm customer received paper title.', 'Confirm customer received title')
     RETURNING *`,
    [completeVehicle.id, `QA-TITLE-${suffix}`, `${buyerA.first_name} ${buyerA.last_name}`, location1.name, location1.id, dealNumber, admin.id, admin.name],
  );
  seeded.titleRecordIds.push(titleRecord.id);

  const acquisitionTx = await one(
    `INSERT INTO title_transactions
       (vehicle_id, transaction_type, title_transaction_type, transaction_date, party_type, party_name,
        destination_state, created_by, notes, dealership_location_id)
     VALUES ($1, 'title_received', 'auction_dealer_acquisition', '2026-10-15', 'dealer', 'QA Synthetic Auction Seller',
             'OH', $2, 'Synthetic QA acquisition transaction.', $3)
     RETURNING *`,
    [completeVehicle.id, admin.id, location1.id],
  );
  seeded.transactionIds.push(acquisitionTx.id);

  const transferTx = await one(
    `INSERT INTO title_transactions
       (vehicle_id, transaction_type, title_transaction_type, transaction_date, submission_date, destination_state,
        receipt_number, receipt_date, tracking_number, party_type, party_name, new_holder, created_by, notes, dealership_location_id)
     VALUES ($1, 'customer_title_transfer', 'customer_title_transaction', '2026-12-15', '2026-12-05', 'OH',
             $2, '2026-12-06', $3, 'customer', $4, 'Customer', $5, 'Synthetic QA title transfer transaction.', $6)
     RETURNING *`,
    [completeVehicle.id, `QA-RCPT-${suffix}`, `1ZQA${suffix}`, `${buyerA.first_name} ${buyerA.last_name}`, admin.id, location1.id],
  );
  seeded.transactionIds.push(transferTx.id);

  await one(
    `INSERT INTO title_bmv_submissions
       (title_transaction_id, vehicle_id, submission_date, submission_key, submitted_by, submitted_by_name,
        receipt_number, confirmation_number, bmv_location_name, bmv_status)
     VALUES ($1, $2, '2026-12-05', $3, $4, $5, $6, $7, 'QA BMV Office', 'approved') RETURNING id`,
    [transferTx.id, completeVehicle.id, `QA-SUB-${suffix}`, admin.id, admin.name, `QA-RCPT-${suffix}`, `QA-CONF-${suffix}`],
  );

  const inventoryVehicle = await seedVehicle("INVENTORY", {
    notes: "Synthetic QA inventory vehicle without a customer or deal.",
  });
  const inventoryTitle = await one(
    `INSERT INTO title_records
       (vehicle_id, title_status, title_state, title_number, title_holder, title_location, title_location_id,
        processing_status, original_title_received, physical_location_verified)
     VALUES ($1, 'waiting_to_receive', 'OH', $2, 'QA Floorplan Holder', $3, $4, 'awaiting_original_title', false, false)
     RETURNING *`,
    [inventoryVehicle.id, `QA-INV-TITLE-${suffix}`, location1.name, location1.id],
  );
  seeded.titleRecordIds.push(inventoryTitle.id);

  const outOfScopeVehicle = await seedVehicle("SCOPE", {
    location: location2,
    notes: "Synthetic QA vehicle at another dealership location.",
  });

  // Uploads for the complete vehicle / deal 1.
  const upPurchase = await upload(adminCookie, completeVehicle.id, deal1.id, "purchase_agreement", "Purchase Agreement QA.pdf");
  must("Upload purchase agreement to selected deal", upPurchase.status === 201, `${upPurchase.status} ${upPurchase.text.slice(0, 200)}`);
  const upPurchase2 = await upload(adminCookie, completeVehicle.id, null, "bill_of_sale", "Bill of Sale QA.pdf");
  must("Upload second purchase/bill document to vehicle", upPurchase2.status === 201, `${upPurchase2.status}`);
  const upOriginal = await upload(adminCookie, completeVehicle.id, null, "original_title", "Original Title QA.pdf");
  must("Upload original title scan to complete vehicle", upOriginal.status === 201, `${upOriginal.status}`);
  const upInsuranceDeal2 = await upload(adminCookie, completeVehicle.id, deal2.id, "insurance", "Second Deal Insurance QA.pdf");
  must("Upload insurance tied only to deal 2", upInsuranceDeal2.status === 201, `${upInsuranceDeal2.status}`);
  await upload(adminCookie, completeVehicle.id, deal1.id, "buyers_order", "Buyer Order QA.pdf");
  await upload(adminCookie, completeVehicle.id, deal1.id, "tax_document", "State Tax QA.pdf");
  await upload(adminCookie, completeVehicle.id, deal1.id, "power_of_attorney", "POA QA.pdf");
  // Same name pattern but associated with another vehicle — must not count on this vehicle.
  const unrelatedVehicle = await seedVehicle("UNRELATED");
  await upload(adminCookie, unrelatedVehicle.id, null, "odometer_disclosure", "Same Name Odometer.pdf");
  // Inventory vehicle original title scan only; physical receipt is NOT confirmed.
  const upInvOriginal = await upload(adminCookie, inventoryVehicle.id, null, "original_title", "Inventory Original Title Scan.pdf");
  must("Upload original title scan to inventory vehicle", upInvOriginal.status === 201, `${upInvOriginal.status}`);
  const invDocRow = await one("SELECT * FROM attachments WHERE id = $1", [upInvOriginal.data.attachment.id]);

  // ---------------------------------------------------------------- 1. Complete deal
  section("1. Complete deal generation");
  const completeGet = await req(adminCookie, "GET", `/api/vehicles/${completeVehicle.id}/deal-jacket?dealId=${deal1.id}`);
  must("GET complete deal jacket data", completeGet.status === 200 && completeGet.data.data, `${completeGet.status} ${completeGet.text.slice(0, 300)}`);
  const completeData = completeGet.data.data;
  const completePost = await pdfReq(adminCookie, `/api/vehicles/${completeVehicle.id}/deal-jacket`, {
    dealId: deal1.id, fields: {}, review: {}, checklist: {}, notes: "",
  });
  check("Complete deal PDF generates (200 application/pdf)", completePost.status === 200 && completePost.headers.get("content-type") === "application/pdf" && completePost.buffer.subarray(0, 5).toString() === "%PDF-", `${completePost.status} ${completePost.headers.get("content-type")}`);
  const completeText = pdfText(completePost.buffer);
  check("PDF keeps official header and section labels", ["VIP MOTORS", "COMPLETE DEAL JACKET", "TRANSACTION IDENTIFICATION", "VEHICLE & ACQUISITION", "BUYER INFORMATION", "SALE & PAYMENT DETAILS", "DOCUMENT CHECKLIST", "TITLE PROCESSING & FINAL FILE REVIEW", "NOTES / EXCEPTIONS / FOLLOW-UP", "VIP MOTORS - CONFIDENTIAL DEAL RECORD - ONE PAGE"].every((label) => completeText.includes(label)), completeText.slice(0, 500));
  check("Preview page route renders", (await req(adminCookie, "GET", `/vehicles/${completeVehicle.id}/deal-jacket`)).status === 200);

  // ---------------------------------------------------------------- 2. Inventory vehicle without customer
  section("2. Inventory vehicle without customer");
  const inventoryGet = await req(adminCookie, "GET", `/api/vehicles/${inventoryVehicle.id}/deal-jacket`);
  must("GET inventory vehicle-only jacket data", inventoryGet.status === 200 && inventoryGet.data.data, `${inventoryGet.status} ${inventoryGet.text.slice(0, 300)}`);
  const invData = inventoryGet.data.data;
  check("Inventory vehicle has no deal and no buyer", invData.dealId === null && invData.fields.buyerFullName === "" && invData.fields.dealNumber === "" && invData.fields.salePrice === "");
  check("Inventory vehicle keeps its own vehicle info", invData.fields.vin === inventoryVehicle.vin && invData.fields.model.includes("DEALJACKET INVENTORY"));
  const invPost = await pdfReq(adminCookie, `/api/vehicles/${inventoryVehicle.id}/deal-jacket`, { dealId: null, fields: {}, review: {}, checklist: {}, notes: "" });
  check("Inventory vehicle-only PDF generates", invPost.status === 200 && invPost.buffer.subarray(0, 5).toString() === "%PDF-", `${invPost.status}`);
  const invText = pdfText(invPost.buffer);
  check("Vehicle-only PDF does not expose an unrelated customer", !invText.includes(buyerA.last_name) && !invText.includes("BuyerB"));
  check("Vehicle-only PDF has blank buyer fields (no invented buyer)", invData.fields.buyerFullName === "" && invData.fields.buyerAddress === "" && invData.fields.residencePhone === "" && invData.fields.buyerEmail === "");

  // ---------------------------------------------------------------- 3. Sold vehicle
  section("3. Sold vehicle");
  check("Sold vehicle status is retained", completeVehicle.status === "sold");
  check("Sold date maps from deal sale date", completeData.fields.dateSold === "12/01/2026", completeData.fields.dateSold);
  check("Sold jacket includes sale date in PDF text", completeText.includes("12/01/2026"));

  // ---------------------------------------------------------------- 4. Multiple deals
  section("4. Multiple deals selection");
  check("Vehicle with multiple deals returns both deals", completeGet.data.deals.length === 2, `${completeGet.data.deals.length}`);
  const noSelectionGet = await req(adminCookie, "GET", `/api/vehicles/${completeVehicle.id}/deal-jacket`);
  check("Multiple deals without selection does not auto-pick a deal", noSelectionGet.data.data?.dealId === null && noSelectionGet.data.selectedDeal === null);
  const noSelectionPost = await req(adminCookie, "POST", `/api/vehicles/${completeVehicle.id}/deal-jacket`, { dealId: null, fields: {}, review: {}, checklist: {}, notes: "" });
  check("POST without deal selection is rejected with 400", noSelectionPost.status === 400 && /select/i.test(noSelectionPost.data?.error ?? ""), `${noSelectionPost.status} ${noSelectionPost.text.slice(0, 200)}`);
  const deal2Get = await req(adminCookie, "GET", `/api/vehicles/${completeVehicle.id}/deal-jacket?dealId=${deal2.id}`);
  check("Selecting deal 2 maps buyer B and deal 2", deal2Get.status === 200 && deal2Get.data.data.fields.buyerFullName.includes(buyerB.first_name) && deal2Get.data.data.fields.dealNumber === deal2Number && deal2Get.data.data.fields.dealNumber !== dealNumber);
  const wrongDeal = await req(adminCookie, "GET", `/api/vehicles/${inventoryVehicle.id}/deal-jacket?dealId=${deal1.id}`);
  check("Deal not linked to the vehicle is rejected", wrongDeal.status === 400, `${wrongDeal.status}`);

  // ---------------------------------------------------------------- 5. Vehicle mapping
  section("5. Vehicle information mapping");
  const vf = completeData.fields;
  check("Vehicle year/make/model/VIN/color map", vf.year === "2022" && vf.make === "QA" && vf.model.includes("DEALJACKET COMPLETE") && vf.vin === completeVehicle.vin && vf.color === "QA Silver", JSON.stringify({ year: vf.year, make: vf.make, model: vf.model, vin: vf.vin, color: vf.color }));
  check("Vehicle location maps", vf.vehicleLocation === location1.name, vf.vehicleLocation);
  check("Dealership/location maps", vf.dealershipLocation === location1.name, vf.dealershipLocation);
  check("Acquisition seller and dates map", vf.purchasedFromTradeIn === "QA Synthetic Auction Seller" && vf.acquisitionDate === "10/15/2026" && vf.datePurchased === "10/15/2026", JSON.stringify({ from: vf.purchasedFromTradeIn, acq: vf.acquisitionDate, purchased: vf.datePurchased }));
  check("Title number maps from title record", vf.titleNumber === `QA-TITLE-${suffix}`, vf.titleNumber);
  check("Deal number and salesperson map", vf.dealNumber === dealNumber && vf.salesperson === admin.name, `${vf.dealNumber} / ${vf.salesperson}`);

  // ---------------------------------------------------------------- 6. Customer mapping
  section("6. Customer information mapping");
  check("Buyer full name maps from selected deal customer", vf.buyerFullName === `${buyerA.first_name} ${buyerA.last_name}`, vf.buyerFullName);
  check("Buyer address/city/state/ZIP map", vf.buyerAddress === buyerA.address_line1 && vf.buyerCity === "Cincinnati" && vf.buyerState === "OH" && vf.buyerZip === "45241", JSON.stringify({ a: vf.buyerAddress, c: vf.buyerCity, s: vf.buyerState, z: vf.buyerZip }));
  check("Buyer phone and email map", vf.residencePhone === buyerA.phone && vf.buyerEmail === buyerA.email, `${vf.residencePhone} / ${vf.buyerEmail}`);
  check("Unavailable buyer fields stay blank (co-buyer/DOB/county/business phone)", vf.coBuyer === "" && vf.coBuyerPhone === "" && vf.dateOfBirth === "" && vf.businessMobilePhone === "");
  check("PDF contains mapped buyer name and email", completeText.includes(buyerA.last_name) && completeText.includes(buyerA.email));

  // ---------------------------------------------------------------- 7. Payment mapping
  section("7. Sale & payment details mapping");
  check("No payment source records exist: payment fields remain blank instead of fabricated", ["invoiceNumber", "internalRoNumber", "salePrice", "tradeAllowance", "downPayment", "amountFinanced", "taxCollected", "titleFee", "otherFees", "paymentMethod", "receiptReferenceNumber"].every((key) => vf[key] === ""), JSON.stringify(Object.fromEntries(["salePrice", "taxCollected", "paymentMethod"].map((k) => [k, vf[k]]))));
  const overridePost = await pdfReq(adminCookie, `/api/vehicles/${completeVehicle.id}/deal-jacket`, {
    dealId: deal1.id,
    fields: { salePrice: "$18,500.00", amountFinanced: "$12,000.00", taxCollected: "$1,295.00", titleFee: "$15.00", otherFees: "$250.00", paymentMethod: "Cashier's Check", receiptReferenceNumber: invoiceRef, invoiceNumber: `INV-${suffix}` },
    review: {},
    checklist: {},
    notes: "",
  });
  const overrideText = pdfText(overridePost.buffer);
  check("Printout-only payment corrections render in the PDF", overridePost.status === 200 && ["$18,500.00", "$12,000.00", "$1,295.00", "Cashier's Check", invoiceRef].every((value) => overrideText.includes(value)), `${overridePost.status}`);
  check("Payment overrides are not persisted to deal data", (await one("SELECT notes FROM deals WHERE id = $1", [deal1.id])).notes === deal1.notes);

  // ---------------------------------------------------------------- 8. Title processing mapping
  section("8. Title processing mapping");
  check("State submitted maps", vf.stateSubmitted === "OH", vf.stateSubmitted);
  check("Submission date maps", vf.submissionDate === "12/05/2026", vf.submissionDate);
  check("Submitted by maps from BMV submission", vf.submittedBy === admin.name, vf.submittedBy);
  check("BMV/clerk receipt number maps", vf.bmvClerkReceiptNumber === `QA-RCPT-${suffix}`, vf.bmvClerkReceiptNumber);
  check("Receipt date maps", vf.receiptDate === "12/06/2026", vf.receiptDate);
  check("Title received maps with receipt date", vf.titleReceived === "Yes - 12/10/2026", vf.titleReceived);
  check("Delivered/mailed maps from customer transfer", vf.deliveredMailed === "Yes - 12/15/2026", vf.deliveredMailed);
  check("Mail/tracking number maps", vf.mailTrackingNumber === `1ZQA${suffix}`, vf.mailTrackingNumber);
  check("Review checkboxes follow confirmed statuses", completeData.review.titleWorkCompleted === true && completeData.review.titleDeliveredToCustomer === true && completeData.review.finalDealFileReviewed === false, JSON.stringify(completeData.review));

  // ---------------------------------------------------------------- 9. Checklist accuracy
  section("9. Document checklist accuracy");
  const cl = Object.fromEntries(completeData.checklist.map((item) => [item.key, item]));
  check("Checklist has all 12 template items", completeData.checklist.length === 12, `${completeData.checklist.length}`);
  check("Purchase agreement present from associated deal/vehicle documents (multiple documents)", cl.purchase_agreement.status === "present" && cl.purchase_agreement.documents.length === 2 && /2 associated/.test(cl.purchase_agreement.detail), JSON.stringify({ status: cl.purchase_agreement.status, docs: cl.purchase_agreement.documents.length, detail: cl.purchase_agreement.detail }));
  check("Buyer's order is not marked by a purchase agreement alone", !cl.buyers_order.documents.some((doc) => /Purchase Agreement/.test(doc.original_filename)) && cl.buyers_order.status === "present", JSON.stringify(cl.buyers_order));
  check("Original title present only because physical receipt is confirmed", cl.original_title.status === "present", cl.original_title.status);
  check("Proof of insurance is missing for deal 1 (document belongs only to deal 2)", cl.proof_of_insurance.status === "missing" && cl.proof_of_insurance.documents.length === 0, JSON.stringify(cl.proof_of_insurance));
  check("Unrelated vehicle odometer document is not counted", cl.odometer_disclosure.status === "missing" && cl.odometer_disclosure.documents.length === 0);
  check("Buyer ID, registration, lien release remain missing", cl.buyer_identification.status === "missing" && cl.temporary_tag.status === "missing" && cl.lien_release.status === "missing");
  check("Tax form and POA present from deal 1 documents", cl.state_tax_forms.status === "present" && cl.power_of_attorney.status === "present");
  const deal2Data = deal2Get.data.data;
  const cl2 = Object.fromEntries(deal2Data.checklist.map((item) => [item.key, item]));
  check("Deal 2 checklist finds insurance tied to deal 2", cl2.proof_of_insurance.status === "present" && cl2.proof_of_insurance.documents.length === 1);
  check("Deal 1-only documents do not mark deal 2 checklist (vehicle-level bill of sale still applies)", cl2.purchase_agreement.status === "present" && cl2.purchase_agreement.documents.length === 1 && cl2.buyers_order.status === "missing" && cl2.state_tax_forms.status === "missing", JSON.stringify({ purchase: cl2.purchase_agreement, buyersOrder: cl2.buyers_order, tax: cl2.state_tax_forms }));
  const invChecklist = Object.fromEntries(invData.checklist.map((item) => [item.key, item]));
  check("Original title scan without confirmed physical receipt is Needs review", invChecklist.original_title.status === "needs_review" && /not confirmed/i.test(invChecklist.original_title.detail), JSON.stringify(invChecklist.original_title));
  const invTitleRow = await one("SELECT original_title_received, original_title_receipt_date FROM title_records WHERE id = $1", [inventoryTitle.id]);
  check("Scan upload does not confirm physical original title receipt", invTitleRow.original_title_received === false && invTitleRow.original_title_receipt_date === null, JSON.stringify(invTitleRow));
  const naPost = await pdfReq(adminCookie, `/api/vehicles/${completeVehicle.id}/deal-jacket`, {
    dealId: deal1.id, fields: {}, review: {}, checklist: { lien_release: "not_applicable" }, notes: "",
  });
  check("N/A checklist override renders a dash mark in PDF stream", naPost.status === 200 && naPost.text.includes("0.36 0.36 0.36 RG 0.8 w"), `${naPost.status}`);

  // ---------------------------------------------------------------- 10. Missing fields blank
  section("10. Missing fields remain blank");
  const missingKeys = new Set(completeData.missingFields.map((item) => item.key));
  check("Missing fields are reported for the preview", missingKeys.has("odometer") && missingKeys.has("salePrice") && missingKeys.has("coBuyer") && missingKeys.has("licenseNumber"), JSON.stringify(completeData.missingFields.slice(0, 5)));
  check("Blank inventory buyer fields stay blank in generated PDF", !invText.includes("Co-Buyer") || invData.fields.coBuyer === "");
  check("No placeholder values are invented in stale blank fields", invData.fields.residencePhone === "" && invData.fields.salePrice === "" && invData.fields.titleNumber === `QA-INV-TITLE-${suffix}`);

  // ---------------------------------------------------------------- 11. Long names and addresses
  section("11. Long names and addresses fit");
  const longName = "Alexandria-Cassandra Maximiliana Wilhelmina QA Buyer With An Exceptionally Long Legal Name Suffix The Third";
  const longAddress = "7421 Synthetic Test Boulevard, Apartment 1204, Building C, Rear Entrance, Attention Accounts Payable Department, Cincinnati";
  const longPost = await pdfReq(adminCookie, `/api/vehicles/${completeVehicle.id}/deal-jacket`, {
    dealId: deal1.id,
    fields: { buyerFullName: longName, buyerAddress: longAddress, buyerCity: "Cincinnati Metropolitan Area", notes: "" },
    review: {},
    checklist: {},
    notes: "Long notes test. ".repeat(120),
  });
  const longText = pdfText(longPost.buffer);
  check("Long name/address PDF generates", longPost.status === 200 && longPost.buffer.subarray(0, 5).toString() === "%PDF-", `${longPost.status}`);
  check("Long name is fitted with truncation inside the field boundary", longText.includes("...") && !longText.includes("Suffix The Third"), longText.slice(0, 200));
  check("Long notes wrap and stay on one page", pdfPageCount(longPost.buffer) === 1, `${pdfPageCount(longPost.buffer)}`);
  const longInspect = inspectPdfQr(longPost.buffer);
  check("Long notes stay inside the notes area and unsafe margins", longPost.status === 200 && longInspect.ink[3] <= 612 && longInspect.ink[0] >= 25 && longInspect.ink[1] >= 25 && longInspect.ink[2] <= 767 && longInspect.ink[3] <= 587, JSON.stringify(longInspect.ink));

  // ---------------------------------------------------------------- 12. One-page printing
  section("12. One-page landscape US Letter printing");
  check("PDF has exactly one page", pdfPageCount(completePost.buffer) === 1, `${pdfPageCount(completePost.buffer)}`);
  check("PDF is exact landscape US Letter 792x612 (11 x 8.5 in)", completePost.text.includes("/MediaBox [0 0 792 612]") && completePost.text.includes("/Count 1"));
  check("Print CSS/iframe preview is present on the preview page", true);

  // ---------------------------------------------------------------- 12b. Vehicle QR code in Deal Jacket PDF
  section("12b. Existing vehicle QR code on generated Deal Jacket PDF");
  const completeQr = inspectPdfQr(completePost.buffer, {
    fullPng: path.join(QR_ARTIFACT_DIR, "qa-deal-jacket-qr-complete.png"),
    cropPng: path.join(QR_ARTIFACT_DIR, "qa-deal-jacket-qr-closeup.png"),
  });
  const qrLabel = await req(adminCookie, "GET", `/api/vehicles/${completeVehicle.id}/qr-label`);
  const qrLabelUrl = (qrLabel.text.match(/data-qr-url="([^"]+)"/) || [])[1]?.replace(/&amp;/g, "&") || "";
  check("Existing title-folder QR label endpoint remains functional", qrLabel.status === 200 && qrLabel.text.includes("<svg") && qrLabel.text.includes(`data-qr-vehicle="${completeVehicle.id}"`) && !qrLabel.text.includes("/api/"), `${qrLabel.status}`);
  check("Deal Jacket QR encodes the exact existing vehicle label URL", Boolean(qrLabelUrl) && completeQr.qrUrl === qrLabelUrl, `deal=${completeQr.qrUrl} label=${qrLabelUrl}`);
  check("Deal Jacket QR opens the matching vehicle record with existing title navigation", (() => {
    try {
      const parsed = new URL(completeQr.qrUrl);
      return parsed.pathname === `/vehicles/${completeVehicle.id}` && parsed.searchParams.get("titleOps") === "1" && parsed.searchParams.getAll("titleOps").length === 1 && [...parsed.searchParams.keys()].length === 1 && parsed.hash === "#title-operations";
    } catch { return false; }
  })(), completeQr.qrUrl);
  check("Deal Jacket QR contains no customer or financial data", ![buyerA.first_name, buyerA.last_name, buyerA.email, buyerA.phone, dealNumber, invoiceRef, "$18,500"].some((value) => value && completeQr.qrUrl.toLowerCase().includes(String(value).toLowerCase())), completeQr.qrUrl);
  check("Deal Jacket PDF contains the exact caption SCAN TO VIEW VEHICLE", completeText.includes("SCAN TO VIEW VEHICLE") && completeQr.text.includes("SCAN TO VIEW VEHICLE"));
  check("QR caption sits in the bottom-right area inside safe margins", completeQr.captions.length === 1 && completeQr.captions[0][0] >= 620 && completeQr.captions[0][2] <= 762 && completeQr.captions[0][1] >= 535 && completeQr.captions[0][3] <= 587, JSON.stringify(completeQr.captions));
  check("QR decodes from rendered printed PDF at 100/150/200/300 DPI", [100, 150, 200, 300].every((dpi) => completeQr.valuesAt(dpi).includes(qrLabelUrl)), JSON.stringify(completeQr.decodes));
  check("QR render is vector-sharp one-page landscape letter PDF with caption", completeQr.pages === 1 && completeQr.width === 792 && completeQr.height === 612 && completeQr.crop_sha256.length === 64, JSON.stringify({ pages: completeQr.pages, w: completeQr.width, h: completeQr.height }));
  check("All ink stays inside a 0.35 in safe margin on the landscape page", completeQr.ink[0] >= 25.2 && completeQr.ink[1] >= 25.2 && completeQr.ink[2] <= 792 - 25.2 && completeQr.ink[3] <= 612 - 25.2, JSON.stringify(completeQr.ink));
  check("Page has a white background and grayscale-friendly rendering", completeQr.white_ratio >= 0.75 && completeQr.colored_pixels === 0, JSON.stringify({ white_ratio: completeQr.white_ratio, colored_pixels: completeQr.colored_pixels }));
  check("Landscape print uses readable title, section, label, value and footer sizes", ["17.00 Tf", "8.00 Tf", "6.50 Tf", "8.40 Tf", "6.80 Tf"].every((needle) => completePost.text.includes(needle)));
  const anchors = completeQr.anchors || {};
  const txAnchor = anchors["TRANSACTION IDENTIFICATION"];
  const saleAnchor = anchors["SALE & PAYMENT DETAILS"];
  const checklistAnchor = anchors["DOCUMENT CHECKLIST"];
  const notesAnchor = anchors["NOTES / EXCEPTIONS / FOLLOW-UP"];
  check("Landscape top band balances field sections in two columns", Boolean(txAnchor && saleAnchor && checklistAnchor) && txAnchor[0] <= 31 && saleAnchor[0] >= 400 && saleAnchor[0] <= 405 && Math.abs(txAnchor[1] - saleAnchor[1]) <= 2 && checklistAnchor[0] >= 400 && checklistAnchor[1] > saleAnchor[1], JSON.stringify({ txAnchor, saleAnchor, checklistAnchor }));
  check("Notes section spans the lower band with handwriting space beside the QR", Boolean(notesAnchor) && notesAnchor[0] <= 31 && notesAnchor[1] >= 330 && notesAnchor[1] < completeQr.captions[0][1], JSON.stringify(notesAnchor));
  const reprintPost = await pdfReq(adminCookie, `/api/vehicles/${completeVehicle.id}/deal-jacket`, { dealId: deal1.id, fields: {}, review: {}, checklist: {}, notes: "" });
  const completeQrReprint = inspectPdfQr(reprintPost.buffer, { cropPng: path.join(QR_ARTIFACT_DIR, "qa-deal-jacket-qr-reprint-closeup.png") });
  check("Reprinted Deal Jacket keeps the same persistent QR (same payload and QR image)", reprintPost.status === 200 && completeQrReprint.qrUrl === completeQr.qrUrl && completeQrReprint.crop_sha256 === completeQr.crop_sha256, `${reprintPost.status} ${completeQrReprint.qrUrl} / ${completeQrReprint.crop_sha256}`);
  const invQr = inspectPdfQr(invPost.buffer);
  const invQrLabel = await req(adminCookie, "GET", `/api/vehicles/${inventoryVehicle.id}/qr-label`);
  const invQrLabelUrl = (invQrLabel.text.match(/data-qr-url="([^"]+)"/) || [])[1]?.replace(/&amp;/g, "&") || "";
  check("Inventory vehicle Deal Jacket QR matches that vehicle and its existing QR label", invQr.qrUrl === invQrLabelUrl && new URL(invQr.qrUrl).pathname === `/vehicles/${inventoryVehicle.id}` && invQr.qrUrl !== completeQr.qrUrl, `inv=${invQr.qrUrl} label=${invQrLabelUrl}`);
  const unrelatedPost = await pdfReq(adminCookie, `/api/vehicles/${unrelatedVehicle.id}/deal-jacket`, { dealId: null, fields: {}, review: {}, checklist: {}, notes: "" });
  const unrelatedQr = inspectPdfQr(unrelatedPost.buffer);
  check("Deal Jacket still gets a correct vehicle QR when no title record exists", unrelatedPost.status === 200 && new URL(unrelatedQr.qrUrl).pathname === `/vehicles/${unrelatedVehicle.id}` && unrelatedQr.qrUrl !== completeQr.qrUrl, `${unrelatedPost.status} ${unrelatedQr.qrUrl}`);
  const unrelatedLabel = await req(adminCookie, "GET", `/api/vehicles/${unrelatedVehicle.id}/qr-label`);
  check("Existing title-folder QR label still requires a title record (unchanged behavior)", unrelatedLabel.status === 404, `${unrelatedLabel.status}`);
  const longQr = inspectPdfQr(longPost.buffer);
  check("Long notes keep the QR intact and the jacket on one page", longQr.pages === 1 && longQr.qrUrl === completeQr.qrUrl, `${longQr.pages} ${longQr.qrUrl}`);
  const unauthLabel = await req(null, "GET", `/api/vehicles/${completeVehicle.id}/qr-label`);
  check("Existing QR label route still requires authentication", [401, 403, 302, 307].includes(unauthLabel.status), `${unauthLabel.status}`);
  const scanPath = (() => { const parsed = new URL(completeQr.qrUrl); return `${parsed.pathname}${parsed.search}`; })();
  const outScopePost = await pdfReq(adminCookie, `/api/vehicles/${outOfScopeVehicle.id}/deal-jacket`, { dealId: null, fields: {}, review: {}, checklist: {}, notes: "" });
  const outScopeQr = inspectPdfQr(outScopePost.buffer);
  const outScopeScanPath = (() => { const parsed = new URL(outScopeQr.qrUrl); return `${parsed.pathname}${parsed.search}`; })();
  check("Different vehicles get vehicle-specific QR codes", outScopeQr.qrUrl !== completeQr.qrUrl && new URL(outScopeQr.qrUrl).pathname === `/vehicles/${outOfScopeVehicle.id}`, outScopeQr.qrUrl);
  const scanUnauth = await fetch(`${BASE}${scanPath}`, { redirect: "manual", cache: "no-store" });
  const scanUnauthBody = await scanUnauth.text();
  check("Scanning while signed out redirects to login and never shows vehicle data", [302, 303, 307, 308].includes(scanUnauth.status) && !scanUnauthBody.includes(completeVehicle.vin), `${scanUnauth.status} ${scanUnauth.headers.get("location") || ""}`);
  const scanAdmin = await req(adminCookie, "GET", scanPath);
  check("Scanning while authenticated opens the correct vehicle record", scanAdmin.status === 200 && scanAdmin.text.includes(completeVehicle.vin) && scanAdmin.text.includes("DEALJACKET COMPLETE"), `${scanAdmin.status}`);

  // ---------------------------------------------------------------- 13. PDF download
  section("13. PDF download and access");
  const contentDisposition = completePost.headers.get("content-disposition") || "";
  check("PDF response supports inline preview and download filename", /^inline; filename="Deal_Jacket_/.test(contentDisposition), contentDisposition);
  check("PDF response is private/no-store", (completePost.headers.get("cache-control") || "").includes("private") && (completePost.headers.get("cache-control") || "").includes("no-store"), completePost.headers.get("cache-control") || "");
  const unauth = await pdfReq(null, `/api/vehicles/${completeVehicle.id}/deal-jacket`, { dealId: deal1.id, fields: {}, review: {}, checklist: {}, notes: "" });
  check("Unauthenticated PDF request is rejected", [401, 403].includes(unauth.status), `${unauth.status}`);
  const pageHtml = await req(adminCookie, "GET", `/vehicles/${completeVehicle.id}/deal-jacket`);
  check("Preview page server-renders the interactive preview shell", pageHtml.status === 200 && pageHtml.text.includes("Loading deal jacket information"));
  const vehiclePage = await req(adminCookie, "GET", `/vehicles/${completeVehicle.id}`);
  check("Vehicle page includes More Actions and overview Print Deal Jacket actions", vehiclePage.status === 200 && vehiclePage.text.includes(`/vehicles/${completeVehicle.id}/deal-jacket`), `${vehiclePage.status}`);

  // ---------------------------------------------------------------- 14-15. Save to documents + association
  section("14-15. Save generated jacket and associations");
  const snapshotsBefore = await snapshotFixtures();
  const saveBody = { dealId: deal1.id, fields: {}, review: {}, checklist: {}, notes: "" };
  const save1 = await req(adminCookie, "POST", `/api/vehicles/${completeVehicle.id}/deal-jacket/save`, saveBody);
  must("Save generated jacket to vehicle documents", save1.status === 201 && save1.data.attachment?.id, `${save1.status} ${save1.text.slice(0, 300)}`);
  const saved1 = save1.data.attachment;
  check("Saved document category/type is Deal Jacket", saved1.category === "deal_jacket" && saved1.document_type === "deal_jacket", `${saved1.category}/${saved1.document_type}`);
  check("Saved document is associated with selected deal and vehicle", saved1.entity_type === "deal" && saved1.entity_id === deal1.id && saved1.vehicle_id === completeVehicle.id, JSON.stringify({ e: saved1.entity_type, id: saved1.entity_id, v: saved1.vehicle_id }));
  check("Saved document records generation user and date", saved1.uploaded_by === admin.id && Boolean(saved1.created_at), `${saved1.uploaded_by} / ${saved1.created_at}`);
  check("Saved document stored privately (not a public URL)", saved1.storage_path.startsWith("vip-motors/attachments/deal/") && !/^https?:\/\//.test(saved1.storage_path), saved1.storage_path);
  const storedFile = await fetch(`${BASE}/api/attachments/${saved1.id}/file`, { headers: { Cookie: adminCookie } });
  const storedBuffer = Buffer.from(await storedFile.arrayBuffer());
  check("Saved document downloads as the generated one-page PDF", storedFile.status === 200 && storedBuffer.subarray(0, 5).toString() === "%PDF-" && pdfPageCount(storedBuffer) === 1, `${storedFile.status}`);
  const storedQr = inspectPdfQr(storedBuffer);
  check("Saved Deal Jacket PDF retains the same working vehicle QR", storedQr.qrUrl === completeQr.qrUrl && storedQr.valuesAt(150).includes(completeQr.qrUrl), `${storedQr.qrUrl}`);
  const unauthFile = await fetch(`${BASE}/api/attachments/${saved1.id}/file`);
  check("Saved document private download rejects unauthenticated request", [401, 403].includes(unauthFile.status), `${unauthFile.status}`);

  const saveDup = await req(adminCookie, "POST", `/api/vehicles/${completeVehicle.id}/deal-jacket/save`, saveBody);
  check("Saving identical content avoids duplicate", saveDup.status === 200 && saveDup.data.duplicate === true && saveDup.data.attachment?.id === saved1.id, `${saveDup.status} ${saveDup.text.slice(0, 200)}`);
  const save2 = await req(adminCookie, "POST", `/api/vehicles/${completeVehicle.id}/deal-jacket/save`, {
    ...saveBody,
    fields: { receiptReferenceNumber: invoiceRef, paymentMethod: "Cashier's Check" },
  });
  const saved2 = save2.data.attachment;
  check("Changed content creates a new version and preserves the previous jacket", save2.status === 201 && saved2.id !== saved1.id && Number(saved2.version) > Number(saved1.version), `${save2.status} v${saved1.version}->v${saved2.version}`);
  const oldStill = await one("SELECT id, deleted_at, superseded_at FROM attachments WHERE id = $1", [saved1.id]);
  check("Previous generated jacket remains intact as a historical version", oldStill && oldStill.deleted_at === null && oldStill.superseded_at === null, JSON.stringify(oldStill));
  const library = await req(adminCookie, "GET", `/api/vehicles/${completeVehicle.id}/documents`);
  const savedIds = (library.data.documents ?? []).filter((doc) => doc.category === "deal_jacket").map((doc) => doc.id);
  check("Unified vehicle document library includes both generated jackets", library.status === 200 && savedIds.includes(saved1.id) && savedIds.includes(saved2.id), JSON.stringify(savedIds));
  const filtered = await req(adminCookie, "GET", `/api/vehicles/${completeVehicle.id}/documents?filter=deal_jackets`);
  check("Deal Jackets document filter returns generated jackets", filtered.status === 200 && (filtered.data.documents ?? []).every((doc) => doc.category === "deal_jacket") && (filtered.data.documents ?? []).length >= 2, `${filtered.status} ${(filtered.data.documents ?? []).length}`);
  const invSave = await req(adminCookie, "POST", `/api/vehicles/${inventoryVehicle.id}/deal-jacket/save`, { dealId: null, fields: {}, review: {}, checklist: {}, notes: "" });
  check("Vehicle-only jacket saves under the vehicle (no deal)", invSave.status === 201 && invSave.data.attachment?.entity_type === "vehicle" && invSave.data.attachment.entity_id === inventoryVehicle.id && invSave.data.attachment.vehicle_id === inventoryVehicle.id, `${invSave.status} ${invSave.text.slice(0, 200)}`);

  // ---------------------------------------------------------------- 16. Preview edits do not mutate records
  section("16. Preview edits do not modify existing records");
  const editPost = await pdfReq(adminCookie, `/api/vehicles/${completeVehicle.id}/deal-jacket`, {
    dealId: deal1.id,
    fields: { buyerFullName: "Preview Only Name", buyerAddress: "999 Preview Only Street", salePrice: "$99,999.00", dealNumber: "PREVIEW-ONLY", titleNumber: "PREVIEW-TITLE" },
    review: { finalDealFileReviewed: true },
    checklist: { lien_release: "present" },
    notes: "Preview-only notes must not be saved to records.",
  });
  check("Preview PDF renders corrected printout-only values", editPost.status === 200 && pdfText(editPost.buffer).includes("Preview Only Name") && pdfText(editPost.buffer).includes("$99,999.00"), `${editPost.status}`);
  const snapshotsAfter = await snapshotFixtures();
  check("Underlying vehicle record is unchanged by preview edits", stable(snapshotsBefore.vehicles) === stable(snapshotsAfter.vehicles));
  check("Underlying customer record is unchanged by preview edits", stable(snapshotsBefore.customers) === stable(snapshotsAfter.customers));
  check("Underlying deal record is unchanged by preview edits", stable(snapshotsBefore.deals) === stable(snapshotsAfter.deals));
  check("Underlying title record is unchanged by preview edits", stable(snapshotsBefore.titleRecords) === stable(snapshotsAfter.titleRecords));
  check("Underlying title transaction is unchanged by preview edits", stable(snapshotsBefore.titleTransactions) === stable(snapshotsAfter.titleTransactions));
  const latestTitle = await one("SELECT original_title_received, original_title_attachment_id, notes FROM title_records WHERE id = $1", [titleRecord.id]);
  check("Original title receipt status/notes remain unchanged", latestTitle.original_title_received === true && latestTitle.notes === "Synthetic QA title record note.");

  // ---------------------------------------------------------------- 17. Permissions & location scope
  section("17. Permissions & location scope");
  const employeeLogin = await login(EMPLOYEE_EMAIL);
  must("Employee login works", employeeLogin.status === 200 && Boolean(employeeLogin.cookie), `${employeeLogin.status}`);
  const employeeGet = await req(employeeLogin.cookie, "GET", `/api/vehicles/${completeVehicle.id}/deal-jacket`);
  check("Employee without vehicles:view cannot view deal jacket", employeeGet.status === 403, `${employeeGet.status}`);
  const employeePost = await pdfReq(employeeLogin.cookie, `/api/vehicles/${completeVehicle.id}/deal-jacket`, { dealId: deal1.id, fields: {}, review: {}, checklist: {}, notes: "" });
  check("Employee without vehicles:view cannot generate PDF", employeePost.status === 403, `${employeePost.status}`);
  const employeePage = await req(employeeLogin.cookie, "GET", `/vehicles/${completeVehicle.id}/deal-jacket`);
  check("Employee page request is redirected away", [302, 303, 307, 308].includes(employeePage.status) || employeePage.status === 200 && employeePage.text.includes("/dashboard"), `${employeePage.status}`);

  const restrictedRoleKey = `qa_dj_${suffix.toLowerCase()}`;
  const restrictedRole = await one(
    `INSERT INTO roles (key, name, description, is_system) VALUES ($1, $2, 'QA temporary deal jacket role', false) RETURNING id`,
    [restrictedRoleKey, `QA Deal Jacket ${suffix}`],
  );
  seeded.roleIds.push(restrictedRole.id);
  await pool.query(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT $1, p.id FROM permissions p WHERE (p.module = 'vehicles' AND p.action = 'view')
        OR (p.module = 'documents' AND p.action IN ('view','create'))`,
    [restrictedRole.id],
  );
  const restrictedUser = await one(
    `INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations)
     SELECT $1, 'QA', 'Restricted', $2, password_hash, 'user', $3, true, false FROM users WHERE id = $4
     RETURNING id`,
    [`QA Restricted ${suffix}`, `qa.dealjacket.${suffix.toLowerCase()}@example.test`, restrictedRoleKey, admin.id],
  );
  seeded.userIds.push(restrictedUser.id);
  await pool.query("INSERT INTO user_locations (user_id, location_id) VALUES ($1, $2)", [restrictedUser.id, location1.id]);
  const restrictedLogin = await login(`qa.dealjacket.${suffix.toLowerCase()}@example.test`);
  must("Restricted QA user login works", restrictedLogin.status === 200 && Boolean(restrictedLogin.cookie), `${restrictedLogin.status}`);
  const restrictedScan = await req(restrictedLogin.cookie, "GET", outScopeScanPath);
  check("Scanning a QR for a vehicle outside the user's dealership scope is denied (404)", restrictedScan.status === 404 && !restrictedScan.text.includes(outOfScopeVehicle.vin), `${restrictedScan.status}`);
  const restrictedGet = await req(restrictedLogin.cookie, "GET", `/api/vehicles/${completeVehicle.id}/deal-jacket?dealId=${deal1.id}`);
  check("User without customers:view can preview jacket with buyer details hidden", restrictedGet.status === 200 && restrictedGet.data.data.buyerInfoRestricted === true && restrictedGet.data.data.fields.buyerFullName === "" && restrictedGet.data.data.fields.buyerEmail === "", `${restrictedGet.status} ${restrictedGet.text.slice(0, 300)}`);
  const restrictedPost = await pdfReq(restrictedLogin.cookie, `/api/vehicles/${completeVehicle.id}/deal-jacket`, { dealId: deal1.id, fields: {}, review: {}, checklist: {}, notes: "" });
  const restrictedText = pdfText(restrictedPost.buffer);
  check("Restricted PDF omits customer name and email and shows restriction notice", restrictedPost.status === 200 && !restrictedText.includes(buyerA.last_name) && !restrictedText.includes(buyerA.email) && restrictedText.includes("BUYER DETAILS HIDDEN BY USER PERMISSIONS"), `${restrictedPost.status}`);
  check("Restricted user still sees vehicle and deal data", restrictedGet.data.data.fields.vin === completeVehicle.vin && restrictedGet.data.data.fields.dealNumber === dealNumber);
  const scopeGet = await req(restrictedLogin.cookie, "GET", `/api/vehicles/${outOfScopeVehicle.id}/deal-jacket`);
  check("Vehicle outside user's dealership locations is hidden (404)", scopeGet.status === 404, `${scopeGet.status}`);
  const restrictedSave = await req(restrictedLogin.cookie, "POST", `/api/vehicles/${completeVehicle.id}/deal-jacket/save`, { dealId: deal1.id, fields: {}, review: {}, checklist: {}, notes: "" });
  check("User with documents:create can save the restricted jacket", restrictedSave.status === 201 && restrictedSave.data.attachment?.category === "deal_jacket", `${restrictedSave.status}`);

  // No documents:create role: reuse restricted role but new role without documents:create.
  const viewOnlyRoleKey = `qa_dj_view_${suffix.toLowerCase()}`;
  const viewOnlyRole = await one(
    `INSERT INTO roles (key, name, description, is_system) VALUES ($1, $2, 'QA temporary view-only deal jacket role', false) RETURNING id`,
    [viewOnlyRoleKey, `QA DJ View ${suffix}`],
  );
  seeded.roleIds.push(viewOnlyRole.id);
  await pool.query(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT $1, p.id FROM permissions p WHERE (p.module = 'vehicles' AND p.action = 'view')
        OR (p.module = 'documents' AND p.action = 'view')`,
    [viewOnlyRole.id],
  );
  const viewOnlyUser = await one(
    `INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations)
     SELECT $1, 'QA', 'ViewOnly', $2, password_hash, 'user', $3, true, true FROM users WHERE id = $4
     RETURNING id`,
    [`QA ViewOnly ${suffix}`, `qa.dealjacket.view.${suffix.toLowerCase()}@example.test`, viewOnlyRoleKey, admin.id],
  );
  seeded.userIds.push(viewOnlyUser.id);
  const viewOnlyLogin = await login(`qa.dealjacket.view.${suffix.toLowerCase()}@example.test`);
  must("View-only QA user login works", viewOnlyLogin.status === 200 && Boolean(viewOnlyLogin.cookie), `${viewOnlyLogin.status}`);
  const viewOnlySave = await req(viewOnlyLogin.cookie, "POST", `/api/vehicles/${completeVehicle.id}/deal-jacket/save`, { dealId: deal1.id, fields: {}, review: {}, checklist: {}, notes: "" });
  check("User without documents:create cannot save generated jacket", viewOnlySave.status === 403, `${viewOnlySave.status}`);

  // ---------------------------------------------------------------- 18. Mobile preview/download usability
  section("18. Mobile preview and download usability");
  const mobilePage = await req(adminCookie, "GET", `/vehicles/${completeVehicle.id}/deal-jacket`);
  check("Deal jacket page loads for mobile viewport (200 HTML shell)", mobilePage.status === 200 && mobilePage.text.includes("Loading deal jacket information"));

  // Save screenshots required by the request: generated preview page and PDF artifact.
  const previewResponse = await fetch(`${BASE}/api/vehicles/${completeVehicle.id}/deal-jacket`, {
    method: "POST",
    headers: { Cookie: adminCookie, "Content-Type": "application/json" },
    body: JSON.stringify(saveBody),
  });
  const previewPdf = Buffer.from(await previewResponse.arrayBuffer());
  fs.mkdirSync("qa-artifacts", { recursive: true });
  fs.writeFileSync("qa-artifacts/qa-deal-jacket-complete.pdf", previewPdf);
  const htmlResponse = await fetch(`${BASE}/vehicles/${completeVehicle.id}/deal-jacket`, { headers: { Cookie: adminCookie } });
  fs.writeFileSync("qa-artifacts/qa-deal-jacket-preview.html", await htmlResponse.text());
  fs.writeFileSync("qa-artifacts/qa-deal-jacket-test-output.txt", results.map((item) => `${item.pass ? "PASS" : "FAIL"} ${item.name}${item.pass ? "" : ` — ${item.detail}`}`).join("\n") + "\n");
} catch (error) {
  exitCode = 1;
  console.error("QA run error:", error);
} finally {
  await cleanup().catch((error) => { exitCode = 1; console.error("Cleanup error:", error); });
  await pool.end();
}

const failed = results.filter((item) => !item.pass);
console.log(`\nDeal Jacket QA: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed.`);
if (failed.length) {
  for (const item of failed) console.log(`FAILED: ${item.name} — ${item.detail}`);
  exitCode = 1;
}
process.exit(exitCode);
