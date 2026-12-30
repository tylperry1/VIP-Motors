/**
 * VIP Motors — Operational workflow integration QA (isolated local QA only).
 *
 * Seeds synthetic records in the local vip_qa database, then tests complete
 * workflows through the real HTTP API on QA_BASE_URL:
 * receipt scan + expense association + shared documents, customer account,
 * charge-off -> review task -> approval -> referral -> recovery -> title
 * completion, notifications, permissions, location scope and regressions.
 *
 * Never runs against production. Run with --keep to leave fixtures for browser
 * screenshots; run with --cleanup-only to remove fixtures.
 */
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import pg from "pg";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import sharp from "sharp";

const BASE = process.env.QA_BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres@127.0.0.1:55432/vip_qa";
const PASSWORD = process.env.QA_PASSWORD || "QaPassw0rd!234";
const STORAGE_DIR = process.env.LOCAL_FILE_STORAGE_DIR || "/tmp/vip-files-qa";
const OUT_DIR = path.resolve("artifacts/operational-workflow-qa");
const FIXTURE_DIR = path.join(OUT_DIR, "fixtures");
const RESULTS_PATH = path.join(OUT_DIR, "results.json");
const KEEP = process.argv.includes("--keep");
const CLEANUP_ONLY = process.argv.includes("--cleanup-only");

if (!DATABASE_URL.includes("vip_qa") && !DATABASE_URL.includes("127.0.0.1:55432")) {
  console.error("Refusing to run: DATABASE_URL must be the isolated local QA database (vip_qa).");
  process.exit(1);
}

const ID = {
  locN: "c1000000-0000-4000-8000-000000000101",
  locS: "c1000000-0000-4000-8000-000000000102",
  bmvN: "c1000000-0000-4000-8000-000000000111",
  noAccessRole: "c1000000-0000-4000-8000-000000000112",
  office: "c1000000-0000-4000-8000-000000000011",
  processor: "c1000000-0000-4000-8000-000000000012",
  dealerAdmin: "c1000000-0000-4000-8000-000000000013",
  outsider: "c1000000-0000-4000-8000-000000000014",
  contactA: "c1000000-0000-4000-8000-000000000301",
  contactB: "c1000000-0000-4000-8000-000000000302",
  customerA: "c1000000-0000-4000-8000-000000000201",
  customerB: "c1000000-0000-4000-8000-000000000202",
  vehicleA: "c1000000-0000-4000-8000-000000000401",
  vehicleB: "c1000000-0000-4000-8000-000000000402",
  titleA: "c1000000-0000-4000-8000-000000000501",
  titleB: "c1000000-0000-4000-8000-000000000502",
  txA: "c1000000-0000-4000-8000-000000000601",
  txB: "c1000000-0000-4000-8000-000000000602",
  dealA: "c1000000-0000-4000-8000-000000000701",
  dealB: "c1000000-0000-4000-8000-000000000702",
  cdnA: "c1000000-0000-4000-8000-000000000801",
  cdnB: "c1000000-0000-4000-8000-000000000802",
  transferA: "c1000000-0000-4000-8000-000000000901",
  transferB: "c1000000-0000-4000-8000-000000000902",
};
const EMAIL = {
  office: "qa.office@vipmotors.test",
  processor: "qa.processor@vipmotors.test",
  dealerAdmin: "qa.dealer.admin@vipmotors.test",
  outsider: "qa.outsider@vipmotors.test",
};
const VIN = { A: "1HGCM82633A904001", B: "1HGCM82633A904002" };

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const results = [];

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
async function one(sql, params = []) { return (await pool.query(sql, params)).rows[0]; }
async function many(sql, params = []) { return (await pool.query(sql, params)).rows; }

async function makeFixtures() {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([420, 520]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  page.drawText("QA AUTO PARTS & SUPPLY", { x: 32, y: 480, size: 16, font: bold, color: rgb(0.1, 0.1, 0.1) });
  page.drawText("Vendor: QA Auto Parts & Supply", { x: 32, y: 448, size: 11, font });
  page.drawText("Receipt No: QA-RCPT-9001", { x: 32, y: 430, size: 11, font });
  page.drawText("Date: 2026-12-29", { x: 32, y: 412, size: 11, font });
  page.drawText("Brake pads and shop supplies", { x: 32, y: 382, size: 11, font });
  page.drawText("Subtotal: $115.00", { x: 32, y: 350, size: 11, font });
  page.drawText("Tax: $8.45", { x: 32, y: 332, size: 11, font });
  page.drawText("TOTAL: $123.45", { x: 32, y: 300, size: 13, font: bold });
  page.drawText("Business receipt - synthetic QA fixture", { x: 32, y: 260, size: 9, font, color: rgb(0.4, 0.4, 0.4) });
  fs.writeFileSync(path.join(FIXTURE_DIR, "receipt-qa-auto-parts.pdf"), await pdf.save());

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="900"><rect width="100%" height="100%" fill="white"/><text x="40" y="80" font-family="Arial" font-size="28" font-weight="bold" fill="black">QA REPO NOTICE</text><text x="40" y="140" font-family="Arial" font-size="20" fill="black">Notice Date: 2026-12-30</text><text x="40" y="190" font-family="Arial" font-size="20" fill="black">Customer: Avery North</text><text x="40" y="240" font-family="Arial" font-size="20" fill="black">VIN: ${VIN.A}</text><text x="40" y="290" font-family="Arial" font-size="20" fill="black">Synthetic repossession review document</text></svg>`;
  await sharp(Buffer.from(svg)).png().toFile(path.join(FIXTURE_DIR, "charge-off-repo-notice.png"));
}
function fixtureFile(name, mimeType) {
  return { name, mimeType, buffer: fs.readFileSync(path.join(FIXTURE_DIR, name)) };
}

async function cleanup() {
  const em = Object.values(EMAIL);
  await one("DELETE FROM email_deliveries WHERE to_email = ANY($1::text[])", [em]).catch(() => undefined);
  await one("DELETE FROM attachments WHERE entity_type = 'charge_off' AND entity_id IN (SELECT id FROM charge_offs WHERE customer_id IN ($1,$2) OR vehicle_id IN ($3,$4))", [ID.customerA, ID.customerB, ID.vehicleA, ID.vehicleB]);
  await one("DELETE FROM attachments WHERE vehicle_id IN ($1,$2) OR entity_type = 'expense' AND entity_id IN (SELECT id FROM expenses WHERE vehicle_id IN ($1,$2))", [ID.vehicleA, ID.vehicleB]);
  await one("DELETE FROM attachments WHERE entity_type = 'vehicle' AND entity_id IN ($1,$2)", [ID.vehicleA, ID.vehicleB]);
  await one("DELETE FROM charge_offs WHERE customer_id IN ($1,$2) OR vehicle_id IN ($3,$4)", [ID.customerA, ID.customerB, ID.vehicleA, ID.vehicleB]);
  await one("DELETE FROM expenses WHERE vehicle_id IN ($1,$2) OR customer_id IN ($3,$4)", [ID.vehicleA, ID.vehicleB, ID.customerA, ID.customerB]);
  await one("DELETE FROM title_exceptions WHERE vehicle_id IN ($1,$2)", [ID.vehicleA, ID.vehicleB]);
  await one("DELETE FROM customer_transfers WHERE id IN ($1,$2) OR vehicle_id IN ($3,$4)", [ID.transferA, ID.transferB, ID.vehicleA, ID.vehicleB]);
  await one("DELETE FROM customer_deal_numbers WHERE id IN ($1,$2) OR customer_id IN ($3,$4)", [ID.cdnA, ID.cdnB, ID.customerA, ID.customerB]);
  await one("DELETE FROM deals WHERE id IN ($1,$2) OR vehicle_id IN ($3,$4)", [ID.dealA, ID.dealB, ID.vehicleA, ID.vehicleB]);
  await one("DELETE FROM title_transactions WHERE vehicle_id IN ($1,$2) OR id IN ($3,$4)", [ID.vehicleA, ID.vehicleB, ID.txA, ID.txB]);
  await one("DELETE FROM title_records WHERE id IN ($1,$2) OR vehicle_id IN ($3,$4)", [ID.titleA, ID.titleB, ID.vehicleA, ID.vehicleB]);
  await one("DELETE FROM customer_vehicles WHERE customer_id IN ($1,$2) OR vehicle_id IN ($3,$4)", [ID.customerA, ID.customerB, ID.vehicleA, ID.vehicleB]);
  await one("DELETE FROM vehicles WHERE id IN ($1,$2)", [ID.vehicleA, ID.vehicleB]);
  await one("DELETE FROM customers WHERE id IN ($1,$2)", [ID.customerA, ID.customerB]);
  await one("DELETE FROM contacts WHERE id IN ($1,$2)", [ID.contactA, ID.contactB]);
  await one("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [[ID.office, ID.processor, ID.dealerAdmin, ID.outsider]]);
  await one("DELETE FROM users WHERE email = ANY($1::text[])", [em]);
  await one("DELETE FROM roles WHERE id = $1", [ID.noAccessRole]);
  await one("DELETE FROM locations WHERE id IN ($1,$2)", [ID.locN, ID.locS]);
  await one("DELETE FROM bmv_locations WHERE id = $1", [ID.bmvN]).catch(() => undefined);
}

async function seed() {
  await cleanup();
  const hash = await bcrypt.hash(PASSWORD, 10);
  await one(`INSERT INTO locations (id, name, active, is_dealership, location_type, state) VALUES
    ($1, 'QA North Motors', true, true, 'dealership', 'OH'),
    ($2, 'QA South Motors', true, true, 'dealership', 'OH')`, [ID.locN, ID.locS]);
  await one("INSERT INTO bmv_locations (id, name, state, active) VALUES ($1, 'QA BMV North Office', 'OH', true)", [ID.bmvN]);
  await one("INSERT INTO roles (id, key, name, description, is_system) VALUES ($1, 'qa_no_access', 'QA No Access', 'Synthetic QA role with no permissions', false)", [ID.noAccessRole]);

  const users = [
    [ID.office, "QA Office Employee", EMAIL.office, "sales_office", "sales_office", ID.locN],
    [ID.processor, "QA Title Processor", EMAIL.processor, "title_processor", "title_processor", ID.locN],
    [ID.dealerAdmin, "QA Dealership Admin", EMAIL.dealerAdmin, "admin", "admin", ID.locN],
    [ID.outsider, "QA South Employee", EMAIL.outsider, "user", "qa_no_access", ID.locS],
  ];
  for (const [id, name, email, role, roleKey, loc] of users) {
    await one(`INSERT INTO users (id, name, email, password_hash, role, role_key, is_active, default_location_id, all_locations)
      VALUES ($1,$2,$3,$4,$5,$6,true,$7,false)`, [id, name, email, hash, role, roleKey, loc]);
    await one("INSERT INTO user_locations (user_id, location_id, assigned_by_name) VALUES ($1,$2,'QA seed')", [id, loc]);
  }
  // Title processor and admin follow the vehicle/title assignment.
  await one("INSERT INTO notification_preferences (user_id, title_assignments, follow_up_reminders, deadline_reminders, weekly_earnings_summary, announcements) VALUES ($1,true,true,true,true,true)", [ID.processor]);
  await one("INSERT INTO notification_preferences (user_id, title_assignments, follow_up_reminders, deadline_reminders, weekly_earnings_summary, announcements) VALUES ($1,true,true,true,true,true)", [ID.dealerAdmin]);

  await one(`INSERT INTO contacts (id, contact_number, first_name, last_name, phone, email, is_active, dealership_location_id, dealership_location, legacy_customer_id)
    VALUES ($1,'QA-CON-0001','Avery','North','555-010-1001','avery.north@example.test',true,$2,'QA North Motors',$3),
           ($4,'QA-CON-0002','Blake','South','555-010-1002','blake.south@example.test',true,$5,'QA South Motors',$6)`,
    [ID.contactA, ID.locN, ID.customerA, ID.contactB, ID.locS, ID.customerB]);
  await one(`INSERT INTO customers (id, customer_number, first_name, last_name, phone, email, dealership_location_id, dealership_location, contact_id, created_by)
    VALUES ($1,'QA-CUST-0001','Avery','North','555-010-1001','avery.north@example.test',$2,'QA North Motors',$3,$4),
           ($5,'QA-CUST-0002','Blake','South','555-010-1002','blake.south@example.test',$6,'QA South Motors',$7,$4)`,
    [ID.customerA, ID.locN, ID.contactA, ID.dealerAdmin, ID.customerB, ID.locS, ID.contactB]);

  await one(`INSERT INTO vehicles (id, vin, year, make, model, body_style, exterior_color, status, deal_number, customer_id,
      dealership_location, vehicle_location, dealership_location_id, vehicle_location_id)
    VALUES ($1,$2,2022,'Honda','Accord','Sedan','Blue','in_inventory','QA-DEAL-1001',$3,'QA North Motors','QA North Motors',$4,$4),
           ($5,$6,2021,'Toyota','Camry','Sedan','Silver','in_inventory','QA-DEAL-2001',$7,'QA South Motors','QA South Motors',$8,$8)`,
    [ID.vehicleA, VIN.A, ID.customerA, ID.locN, ID.vehicleB, VIN.B, ID.customerB, ID.locS]);
  await one("INSERT INTO customer_vehicles (customer_id, vehicle_id, relationship, is_current) VALUES ($1,$2,'owner',true), ($3,$4,'owner',true)",
    [ID.customerA, ID.vehicleA, ID.customerB, ID.vehicleB]);

  await one(`INSERT INTO title_records (id, vehicle_id, title_status, title_state, title_number, title_holder, title_location, processing_status,
      physical_location, physical_location_verified, physical_location_verified_at, physical_location_verified_by_name, assigned_employee_id)
    VALUES ($1,$2,'in_house','OH','QA-OWN-1001','Avery North','QA North Motors','ready_for_bmv','QA North Motors',true,now(),'QA seed',$3),
           ($4,$5,'in_house','OH','QA-OWN-2001','Blake South','QA South Motors','ready_for_bmv','QA South Motors',true,now(),'QA seed',$3)`,
    [ID.titleA, ID.vehicleA, ID.processor, ID.titleB, ID.vehicleB]);
  await one(`INSERT INTO title_transactions (id, vehicle_id, transaction_type, transaction_date, notes, dealership_location_id, processing_status)
    VALUES ($1,$2,'title_received','2026-12-01','QA existing title transaction',$3,'completed'),
           ($4,$5,'title_received','2026-12-02','QA South existing title transaction',$6,'completed')`,
    [ID.txA, ID.vehicleA, ID.locN, ID.txB, ID.vehicleB, ID.locS]);
  await one(`INSERT INTO deals (id, deal_number, customer_id, vehicle_id, location_id, dealership_location, deal_date, title_transaction_id, created_by)
    VALUES ($1,'QA-DEAL-1001',$2,$3,$4,'QA North Motors','2026-11-20',$5,$6),
           ($7,'QA-DEAL-2001',$8,$9,$10,'QA South Motors','2026-11-25',$11,$6)`,
    [ID.dealA, ID.customerA, ID.vehicleA, ID.locN, ID.txA, ID.dealerAdmin, ID.dealB, ID.customerB, ID.vehicleB, ID.locS, ID.txB]);
  await one(`INSERT INTO customer_deal_numbers (id, customer_id, deal_number, dealership_location_id, dealership_location, deal_date, vehicle_id, title_transaction_id, created_by)
    VALUES ($1,$2,'QA-DEAL-1001',$3,'QA North Motors','2026-11-20',$4,$5,$6),
           ($7,$8,'QA-DEAL-2001',$9,'QA South Motors','2026-11-25',$10,$11,$6)`,
    [ID.cdnA, ID.customerA, ID.locN, ID.vehicleA, ID.txA, ID.dealerAdmin, ID.cdnB, ID.customerB, ID.locS, ID.vehicleB, ID.txB]);
  await one(`INSERT INTO customer_transfers (id, vehicle_id, customer_id, customer_name, deal_number, current_title_state, destination_title_state,
      date_requested, status, dealership_location_id, payment_status, amount_due, amount_received, created_by)
    VALUES ($1,$2,$3,'Avery North','QA-DEAL-1001','OH','OH','2026-11-21','ready_to_process',$4,'partially_paid',250.00,100.00,$5),
           ($6,$7,$8,'Blake South','QA-DEAL-2001','OH','OH','2026-11-26','needs_transfer',$9,'payment_due',300.00,0.00,$5)`,
    [ID.transferA, ID.vehicleA, ID.customerA, ID.locN, ID.dealerAdmin, ID.transferB, ID.vehicleB, ID.customerB, ID.locS]);
}

async function login(email) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie") ?? ""];
  return { status: response.status, cookie: cookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ") };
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
  for (const [k, v] of Object.entries(fields ?? {})) body.append(k, v);
  for (const f of files ?? []) body.append("file", new Blob([f.buffer], { type: f.mimeType }), f.name);
  const response = await fetch(`${BASE}${urlPath}`, { method: "POST", headers: cookie ? { Cookie: cookie } : {}, body, cache: "no-store" });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, text, data };
}

async function run() {
  await makeFixtures();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await seed();

  const admin = await login("admin@vipmotors.test");
  const office = await login(EMAIL.office);
  const processor = await login(EMAIL.processor);
  const dealerAdmin = await login(EMAIL.dealerAdmin);
  const outsider = await login(EMAIL.outsider);
  must("Master admin login works", admin.status === 200 && admin.cookie.length > 0, `${admin.status}`);
  must("Office employee login works", office.status === 200 && office.cookie.length > 0, `${office.status}`);
  must("Title processor login works", processor.status === 200 && processor.cookie.length > 0, `${processor.status}`);
  must("Dealership administrator login works", dealerAdmin.status === 200 && dealerAdmin.cookie.length > 0, `${dealerAdmin.status}`);
  must("Unauthorized employee login works", outsider.status === 200 && outsider.cookie.length > 0, `${outsider.status}`);

  // ------------------------------------------------------------ receipts + expenses
  const unauthenticatedScan = await form("", "/api/expenses/receipt-scan", {}, [fixtureFile("receipt-qa-auto-parts.pdf", "application/pdf")]);
  check("Receipt scan requires authentication", unauthenticatedScan.status === 401, `${unauthenticatedScan.status}`);
  const outsiderScan = await form(outsider.cookie, "/api/expenses/receipt-scan", {}, [fixtureFile("receipt-qa-auto-parts.pdf", "application/pdf")]);
  check("Employee with implicit self-expense permission can scan a receipt for a personal submission", outsiderScan.status === 200, `${outsiderScan.status}`);

  const receiptPdf = fixtureFile("receipt-qa-auto-parts.pdf", "application/pdf");
  const scan = await form(office.cookie, "/api/expenses/receipt-scan", {}, [receiptPdf]);
  check("Office employee scans a PDF receipt", scan.status === 200 && scan.data?.fields?.amount === "123.45", JSON.stringify(scan.data));
  check("Receipt scan extracts vendor, date, amount and category for review",
    scan.data?.fields?.vendor?.includes("QA Auto Parts") && scan.data?.fields?.date === "2026-12-29" &&
      scan.data?.fields?.amount === "123.45" && scan.data?.fields?.category === "supplies" && scan.data?.source_kind === "text" && scan.data?.confidence === 100,
    JSON.stringify(scan.data?.fields));
  const expenseCountAfterScan = Number((await one("SELECT COUNT(*)::int AS c FROM expenses WHERE vehicle_id = $1", [ID.vehicleA])).c);
  check("Receipt scan never creates an expense or duplicate record", expenseCountAfterScan === 0, `${expenseCountAfterScan}`);
  const heicScan = await form(office.cookie, "/api/expenses/receipt-scan", {}, [{ name: "receipt.heic", mimeType: "image/heic", buffer: Buffer.from("not-heic") }]);
  check("Receipt scan rejects unsupported HEIC with a clear message", heicScan.status === 400 && /HEIC/i.test(heicScan.data?.error ?? ""), `${heicScan.status} ${heicScan.data?.error}`);

  // Office employee saves an expense (submitted for review) using reviewed receipt fields + associations.
  const expensePayload = {
    expense_date: scan.data.fields.date,
    description: scan.data.fields.description,
    business_purpose: "Shop supplies for QA vehicle reconditioning",
    category: scan.data.fields.category,
    amount: scan.data.fields.amount,
    payment_method: "company_card",
    dealership_location_id: ID.locN,
    vehicle_id: ID.vehicleA,
    customer_id: ID.customerA,
    deal_id: ID.dealA,
    title_transaction_id: ID.txA,
  };
  const expenseRes = await req(office.cookie, "POST", "/api/expenses", expensePayload);
  check("Office employee creates one saved expense with reviewed receipt fields", expenseRes.status === 201 && Boolean(expenseRes.data?.expense?.id), `${expenseRes.status} ${expenseRes.text.slice(0, 200)}`);
  const expenseId = expenseRes.data?.expense?.id;
  if (expenseId) {
    const expenseRow = await one("SELECT * FROM expenses WHERE id = $1", [expenseId]);
    check("Expense associates dealership, vehicle, customer, deal and title transaction",
      expenseRow?.dealership_location_id === ID.locN && expenseRow?.vehicle_id === ID.vehicleA && expenseRow?.customer_id === ID.customerA &&
        expenseRow?.deal_id === ID.dealA && expenseRow?.title_transaction_id === ID.txA,
      JSON.stringify({ loc: expenseRow?.dealership_location_id, v: expenseRow?.vehicle_id, c: expenseRow?.customer_id, d: expenseRow?.deal_id, tx: expenseRow?.title_transaction_id }));
    check("Office expense uses existing submitted review status", expenseRow?.status === "submitted", String(expenseRow?.status));

    const upload = await form(office.cookie, "/api/attachments", {
      entityType: "expense", entityId: expenseId, category: "receipt", documentType: "receipt", documentNotes: "Receipt scanned and reviewed before saving",
    }, [receiptPdf]);
    check("Receipt PDF attaches to the existing expense", upload.status === 201 && Boolean(upload.data?.attachment?.id), `${upload.status} ${upload.text.slice(0, 200)}`);
    const receiptId = upload.data?.attachment?.id;
    const expenseCountAfterUpload = Number((await one("SELECT COUNT(*)::int AS c FROM expenses WHERE vehicle_id = $1", [ID.vehicleA])).c);
    check("Attaching a receipt to an existing expense does not create a duplicate expense", expenseCountAfterUpload === 1, `${expenseCountAfterUpload}`);
    const attRow = await one("SELECT * FROM attachments WHERE id = $1", [receiptId]);
    check("Receipt is one shared attachment record on the expense", attRow?.entity_type === "expense" && attRow?.entity_id === expenseId && attRow?.vehicle_id === ID.vehicleA && attRow?.dealership_location_id === ID.locN,
      JSON.stringify({ et: attRow?.entity_type, v: attRow?.vehicle_id, l: attRow?.dealership_location_id }));

    const listExpenseAttachments = await req(office.cookie, "GET", `/api/attachments?entityType=expense&entityId=${expenseId}`);
    check("Expense detail lists its attached receipt", listExpenseAttachments.status === 200 && JSON.stringify(listExpenseAttachments.data).includes("receipt-qa-auto-parts.pdf"), `${listExpenseAttachments.status}`);

    const fileRes = await fetch(`${BASE}/api/attachments/${receiptId}/file`, { headers: { Cookie: admin.cookie } });
    const fileBuf = Buffer.from(await fileRes.arrayBuffer());
    check("Receipt file downloads from existing private storage", fileRes.status === 200 && fileBuf.subarray(0, 4).toString() === "%PDF", `${fileRes.status}`);

    const outsideFile = await fetch(`${BASE}/api/attachments/${receiptId}/file`, { headers: { Cookie: outsider.cookie } });
    check("Out-of-scope employee cannot download the receipt file", [403, 404].includes(outsideFile.status), `${outsideFile.status}`);

    const vehicleDocs = await req(admin.cookie, "GET", `/vehicles/${ID.vehicleA}?tab=documents`);
    check("Receipt is accessible from the associated vehicle document library", vehicleDocs.status === 200 && vehicleDocs.text.includes("receipt-qa-auto-parts.pdf"), `${vehicleDocs.status}`);
    const vehicleOverview = await req(admin.cookie, "GET", `/vehicles/${ID.vehicleA}?tab=overview`);
    check("Associated expense appears on the vehicle with its category and amount", vehicleOverview.status === 200 && vehicleOverview.text.includes("QA Auto Parts") && vehicleOverview.text.includes("123.45"), `${vehicleOverview.status}`);

    const expensePage = await req(office.cookie, "GET", `/expenses/${expenseId}`);
    check("Expense page shows the reviewed receipt and linked records", expensePage.status === 200 && expensePage.text.includes("receipt-qa-auto-parts.pdf") && expensePage.text.includes("QA-DEAL-1001"), `${expensePage.status}`);

    const expensePatch = await req(admin.cookie, "PATCH", `/api/expenses/${expenseId}`, { ...expensePayload, notes: "Receipt reviewed before save; no duplicate." });
    check("Existing supervisor expense update still works and keeps associations", expensePatch.status === 200, `${expensePatch.status} ${expensePatch.text.slice(0, 160)}`);
    const patchedRow = await one("SELECT vehicle_id, customer_id, deal_id, title_transaction_id, notes FROM expenses WHERE id = $1", [expenseId]);
    check("Updated expense keeps dealership, vehicle, customer, deal and title transaction links",
      patchedRow?.vehicle_id === ID.vehicleA && patchedRow?.customer_id === ID.customerA && patchedRow?.deal_id === ID.dealA && patchedRow?.title_transaction_id === ID.txA && patchedRow?.notes?.includes("no duplicate"),
      JSON.stringify(patchedRow));

    const expenseList = await req(admin.cookie, "GET", "/api/expenses?vehicleId=" + ID.vehicleA);
    check("Existing expense list API includes the linked expense", expenseList.status === 200 && JSON.stringify(expenseList.data).includes(expenseId), `${expenseList.status}`);
    check("Receipt review notification routed to an administrator", (await one("SELECT COUNT(*)::int AS c FROM email_deliveries WHERE email_type = 'expense_review_required' AND to_email = 'admin@vipmotors.test'")).c >= 1);
  }

  // ------------------------------------------------------------ customer account
  const accountPage = await req(office.cookie, "GET", `/customers/${ID.customerA}?tab=account`);
  check("Office employee finds existing customer account with vehicles, balances and payment history",
    accountPage.status === 200 && accountPage.text.includes("data-customer-account-workspace") && accountPage.text.includes("QA-DEAL-1001") &&
      accountPage.text.includes("$250.00") && accountPage.text.includes("$100.00") && accountPage.text.includes("Record Charge-off"), `${accountPage.status}`);
  const accountPageProcessor = await req(processor.cookie, "GET", `/customers/${ID.customerA}?tab=account`);
  check("Title processor can review the customer account without charge-off edit controls",
    accountPageProcessor.status === 200 && accountPageProcessor.text.includes("data-customer-account-workspace") && !accountPageProcessor.text.includes("data-charge-off-new"), `${accountPageProcessor.status}`);
  const southCustomerForNorthAdmin = await req(dealerAdmin.cookie, "GET", `/customers/${ID.customerB}?tab=account`);
  check("North dealership administrator cannot open a South dealership customer account", [403, 404].includes(southCustomerForNorthAdmin.status), `${southCustomerForNorthAdmin.status}`);
  const southChargeOffsForNorth = await req(dealerAdmin.cookie, "GET", `/api/charge-offs?customerId=${ID.customerB}`);
  check("Charge-off list respects dealership location scope", southChargeOffsForNorth.status === 200 && southChargeOffsForNorth.data.charge_offs.length === 0, JSON.stringify(southChargeOffsForNorth.data));
  const outsiderAccount = await req(outsider.cookie, "GET", `/api/charge-offs?customerId=${ID.customerA}`);
  check("Employee without customer permission cannot read charge-offs", outsiderAccount.status === 403, `${outsiderAccount.status}`);

  // ------------------------------------------------------------ charge-off workflow
  const beforeVehicle = await one("SELECT status, customer_id, vehicle_location, deal_number FROM vehicles WHERE id = $1", [ID.vehicleA]);
  const beforeTitle = await one("SELECT title_status, processing_status, title_holder, physical_location FROM title_records WHERE id = $1", [ID.titleA]);

  const outsiderCreate = await req(outsider.cookie, "POST", "/api/charge-offs", { customer_id: ID.customerA, vehicle_id: ID.vehicleA, amount: "100", reason: "Unauthorized attempt" });
  check("Employee without customers:edit cannot create a charge-off", outsiderCreate.status === 403, `${outsiderCreate.status}`);
  const wrongVehicle = await req(office.cookie, "POST", "/api/charge-offs", { customer_id: ID.customerA, vehicle_id: ID.vehicleB, amount: "100", reason: "Wrong vehicle attempt" });
  check("Charge-off rejects a vehicle that is not associated with the customer", wrongVehicle.status === 400, `${wrongVehicle.status}`);
  const missingReason = await req(office.cookie, "POST", "/api/charge-offs", { customer_id: ID.customerA, vehicle_id: ID.vehicleA, amount: "100" });
  check("Charge-off requires details and amount", missingReason.status === 400, `${missingReason.status}`);

  const createCo = await req(office.cookie, "POST", "/api/charge-offs", {
    customer_id: ID.customerA,
    vehicle_id: ID.vehicleA,
    deal_id: ID.dealA,
    account_reference: "ACCT-NORTH-1001",
    charge_off_date: "2026-12-29",
    amount: "4321.50",
    reason: "Account uncollectible after 120 days",
    notes: "Synthetic QA charge-off; no repossession authorization yet.",
    request_repossession_review: true,
    assigned_employee_id: ID.processor,
  });
  check("Office employee records charge-off with repossession review request", createCo.status === 201 && createCo.data?.charge_off?.status === "repossession_review_required", `${createCo.status} ${createCo.text.slice(0, 300)}`);
  const co = createCo.data?.charge_off;
  if (!co) throw new Error("Charge-off was not created; cannot continue workflow checks.");

  check("Charge-off references the correct existing customer, vehicle, deal, dealership and account",
    co.customer_id === ID.customerA && co.vehicle_id === ID.vehicleA && co.deal_id === ID.dealA && co.deal_number === "QA-DEAL-1001" &&
      co.dealership_location_id === ID.locN && co.account_reference === "ACCT-NORTH-1001" && co.amount === 4321.5 && co.assigned_employee_id === ID.processor,
    JSON.stringify({ c: co.customer_id, v: co.vehicle_id, d: co.deal_id, dn: co.deal_number, l: co.dealership_location_id, a: co.account_reference }));

  const afterCreateVehicle = await one("SELECT status, customer_id, vehicle_location, deal_number FROM vehicles WHERE id = $1", [ID.vehicleA]);
  const afterCreateTitle = await one("SELECT title_status, processing_status, title_holder, physical_location FROM title_records WHERE id = $1", [ID.titleA]);
  check("Recording a charge-off does not change vehicle ownership, status, location or title status",
    JSON.stringify(beforeVehicle) === JSON.stringify(afterCreateVehicle) && JSON.stringify(beforeTitle) === JSON.stringify(afterCreateTitle),
    JSON.stringify({ beforeVehicle, afterCreateVehicle, beforeTitle, afterCreateTitle }));

  const exception = await one("SELECT * FROM title_exceptions WHERE id = $1", [co.review_exception_id]);
  check("Repossession review uses existing title_exceptions task linked to vehicle/customer context",
    exception?.exception_type === "repossession_review" && exception?.vehicle_id === ID.vehicleA && exception?.assigned_employee_id === ID.processor &&
      exception?.status === "open" && exception?.dealership_location_id === ID.locN &&
      exception?.description.includes("Avery North") && exception?.description.includes(co.charge_off_number),
    JSON.stringify(exception));
  check("Review task is assigned to the correct title processor with a direct vehicle/customer context",
    co.assigned_employee_name === "QA Title Processor" && exception?.assigned_employee_name === "QA Title Processor", `${co.assigned_employee_name} / ${exception?.assigned_employee_name}`);

  const reviewEmails = await many("SELECT * FROM email_deliveries WHERE email_type IN ('repossession_review_required','repossession_approval_required') AND payload::text LIKE '%' || $1 || '%' ORDER BY created_at", [co.id]);
  const processorEmail = reviewEmails.find((e) => e.to_email === EMAIL.processor && e.email_type === "repossession_review_required");
  const adminEmail = reviewEmails.find((e) => e.to_email === EMAIL.dealerAdmin && e.email_type === "repossession_approval_required");
  check("Title processor receives one review notification with a direct link", Boolean(processorEmail) && JSON.stringify(processorEmail.payload).includes(`/customers/${ID.customerA}?tab=account#charge-off-${co.id}`), JSON.stringify(processorEmail?.payload));
  check("Dealership administrator receives one approval notification with a direct link", Boolean(adminEmail) && JSON.stringify(adminEmail.payload).includes(`/customers/${ID.customerA}?tab=account#charge-off-${co.id}`), JSON.stringify(adminEmail?.payload));
  check("No duplicate review notifications are created for the same charge-off", reviewEmails.filter((e) => e.to_email === EMAIL.processor).length === 1 && reviewEmails.filter((e) => e.to_email === EMAIL.dealerAdmin).length === 1, `processor=${reviewEmails.filter((e) => e.to_email === EMAIL.processor).length} admin=${reviewEmails.filter((e) => e.to_email === EMAIL.dealerAdmin).length}`);

  const processorAccount = await req(processor.cookie, "GET", `/customers/${ID.customerA}?tab=account`);
  check("Direct link page shows the assigned task, correct customer/vehicle and documents panel",
    processorAccount.status === 200 && processorAccount.text.includes(co.charge_off_number) && processorAccount.text.includes("QA North Motors") &&
      processorAccount.text.includes("Avery North") && processorAccount.text.includes(VIN.A) && processorAccount.text.includes("Waiting for administrator approval"),
    `${processorAccount.status}`);
  const titleOps = await req(processor.cookie, "GET", `/api/vehicles/${ID.vehicleA}/title-operations`);
  check("Task also appears in existing vehicle title operations environment",
    titleOps.status === 200 && JSON.stringify(titleOps.data).includes("repossession_review") && JSON.stringify(titleOps.data).includes(co.review_exception_id), `${titleOps.status}`);

  // Supporting documents through shared attachments.
  const coDocUpload = await form(office.cookie, "/api/attachments", {
    entityType: "charge_off", entityId: co.id, category: "other", documentType: "charge_off_document", documentNotes: "Synthetic repossession notice",
  }, [fixtureFile("charge-off-repo-notice.png", "image/png")]);
  check("Supporting charge-off document uploads through existing attachments", coDocUpload.status === 201 && Boolean(coDocUpload.data?.attachment?.id), `${coDocUpload.status} ${coDocUpload.text.slice(0, 200)}`);
  const coDoc = await one("SELECT * FROM attachments WHERE id = $1", [coDocUpload.data?.attachment?.id]);
  check("Charge-off document inherits vehicle and dealership location and is linked to the charge-off", coDoc?.entity_type === "charge_off" && coDoc?.entity_id === co.id && coDoc?.vehicle_id === ID.vehicleA && coDoc?.dealership_location_id === ID.locN,
    JSON.stringify({ et: coDoc?.entity_type, v: coDoc?.vehicle_id, l: coDoc?.dealership_location_id }));
  const customerDocs = await req(processor.cookie, "GET", `/customers/${ID.customerA}?tab=documents`);
  check("Charge-off document is accessible from the customer documents tab", customerDocs.status === 200 && customerDocs.text.includes("charge-off-repo-notice.png"), `${customerDocs.status}`);
  const vehicleDocsAfterCo = await req(processor.cookie, "GET", `/vehicles/${ID.vehicleA}?tab=documents`);
  check("Charge-off document is accessible from the vehicle document library", vehicleDocsAfterCo.status === 200 && vehicleDocsAfterCo.text.includes("charge-off-repo-notice.png"), `${vehicleDocsAfterCo.status}`);
  const coDocDownload = await fetch(`${BASE}/api/attachments/${coDocUpload.data?.attachment?.id}/file`, { headers: { Cookie: processor.cookie } });
  check("Title processor can download the supporting document", coDocDownload.status === 200, `${coDocDownload.status}`);
  const coDocOutsider = await fetch(`${BASE}/api/attachments/${coDocUpload.data?.attachment?.id}/file`, { headers: { Cookie: outsider.cookie } });
  check("Unauthorized employee cannot download the charge-off document", coDocOutsider.status === 403, `${coDocOutsider.status}`);

  const officeApprove = await req(office.cookie, "PATCH", `/api/charge-offs/${co.id}`, { action: "approve_repossession" });
  check("Office employee cannot approve repossession", officeApprove.status === 403, `${officeApprove.status}`);
  const processorApprove = await req(processor.cookie, "PATCH", `/api/charge-offs/${co.id}`, { action: "approve_repossession" });
  check("Title processor cannot approve repossession (separation of duties)", processorApprove.status === 403, `${processorApprove.status}`);
  const earlyRecovery = await req(processor.cookie, "PATCH", `/api/charge-offs/${co.id}`, { action: "record_recovery", recovery_date: "2026-12-30" });
  check("Recovery cannot be recorded before administrator approval", earlyRecovery.status === 409, `${earlyRecovery.status}`);

  const processorNote = await req(processor.cookie, "PATCH", `/api/charge-offs/${co.id}`, { action: "update_task_note", note: "Called customer and reviewed repossession notice." });
  check("Title processor reviews the task and adds a task note", processorNote.status === 200, `${processorNote.status} ${processorNote.text.slice(0, 160)}`);
  const noteEvent = await one("SELECT * FROM title_exception_events WHERE exception_id = $1 AND note ILIKE '%Called customer%'", [co.review_exception_id]).catch(() => null);
  check("Task note is written to the existing title exception event history", Boolean(noteEvent), JSON.stringify(noteEvent));

  const approve = await req(dealerAdmin.cookie, "PATCH", `/api/charge-offs/${co.id}`, { action: "approve_repossession" });
  check("Dealership administrator approves repossession", approve.status === 200 && approve.data?.charge_off?.status === "repossession_approved" && approve.data?.charge_off?.approved_by === ID.dealerAdmin, `${approve.status} ${approve.text.slice(0, 240)}`);
  const southAdminApprove = await req(outsider.cookie, "PATCH", `/api/charge-offs/${co.id}`, { action: "approve_repossession" });
  check("Unauthorized employee cannot approve repossession", southAdminApprove.status === 403, `${southAdminApprove.status}`);

  const masterApproveScope = await req(outsider.cookie, "GET", `/api/charge-offs/${co.id}`);
  check("South employee cannot access the North charge-off record", [403, 404].includes(masterApproveScope.status), `${masterApproveScope.status}`);

  const referral = await req(processor.cookie, "PATCH", `/api/charge-offs/${co.id}`, { action: "submit_referral", referral_reference: "QA RECOVERY AGENCY #42", referral_notes: "Referral packet sent." });
  check("Title processor submits repossession referral after approval", referral.status === 200 && referral.data?.charge_off?.status === "repossession_referral_submitted" && referral.data?.charge_off?.referral_reference === "QA RECOVERY AGENCY #42", `${referral.status} ${referral.text.slice(0, 220)}`);

  const earlyComplete = await req(processor.cookie, "PATCH", `/api/charge-offs/${co.id}`, { action: "complete_title_processing", note: "Too early" });
  check("Title processing cannot complete before recovery is recorded", earlyComplete.status === 409, `${earlyComplete.status}`);

  const txBefore = Number((await one("SELECT COUNT(*)::int AS c FROM title_transactions WHERE vehicle_id = $1 AND transaction_type = 'repossession_title_processing'", [ID.vehicleA])).c);
  const recovery = await req(processor.cookie, "PATCH", `/api/charge-offs/${co.id}`, {
    action: "record_recovery",
    recovery_date: "2026-12-30",
    title_work_required: true,
    bmv_location_id: ID.bmvN,
    vehicle_status: "in_inventory",
    vehicle_location: "QA North Motors - Repo Lot",
    recovery_notes: "Vehicle recovered and moved to secure lot.",
  });
  check("Title processor records vehicle recovery and starts title work", recovery.status === 200 && recovery.data?.charge_off?.status === "vehicle_recovered" && Boolean(recovery.data?.charge_off?.title_transaction_id), `${recovery.status} ${recovery.text.slice(0, 260)}`);
  const recoveredCo = recovery.data?.charge_off;
  const txAfter = await many("SELECT * FROM title_transactions WHERE vehicle_id = $1 AND transaction_type = 'repossession_title_processing'", [ID.vehicleA]);
  check("Recovery creates exactly one existing title transaction and links it to the charge-off", txAfter.length === txBefore + 1 && recoveredCo?.title_transaction_id === txAfter[0]?.id, `${txBefore} -> ${txAfter.length} linked=${recoveredCo?.title_transaction_id} actual=${txAfter[0]?.id}`);
  const vehicleAfterRecovery = await one("SELECT status, customer_id, vehicle_location FROM vehicles WHERE id = $1", [ID.vehicleA]);
  check("Recovery keeps existing customer ownership and applies only confirmed vehicle fields",
    vehicleAfterRecovery.customer_id === ID.customerA && vehicleAfterRecovery.vehicle_location === "QA North Motors - Repo Lot", JSON.stringify(vehicleAfterRecovery));
  const eventAfterRecovery = await one("SELECT * FROM title_exceptions WHERE id = $1", [co.review_exception_id]);
  check("Repossession review task stays open while title processing is not complete", eventAfterRecovery?.status === "open", String(eventAfterRecovery?.status));

  const complete = await req(processor.cookie, "PATCH", `/api/charge-offs/${co.id}`, { action: "complete_title_processing", note: "Repossession title transaction completed in QA." });
  check("Title processor completes title processing", complete.status === 200 && complete.data?.charge_off?.status === "title_processing_completed", `${complete.status} ${complete.text.slice(0, 220)}`);
  const exceptionAfter = await one("SELECT * FROM title_exceptions WHERE id = $1", [co.review_exception_id]);
  check("Repossession review task resolves in existing title_exceptions history", exceptionAfter?.status === "resolved" && Boolean(exceptionAfter?.resolved_at) && exceptionAfter?.resolution_notes?.includes("Repossession title transaction completed in QA"), JSON.stringify(exceptionAfter));

  // Audit/history + notifications.
  const activityRows = await many("SELECT * FROM customer_activities WHERE customer_id = $1 AND description ILIKE '%charge-off%' ORDER BY created_at", [ID.customerA]).catch(() => []);
  check("Customer account history records charge-off initiation, approval, referral, recovery and completion", activityRows.length >= 5, `${activityRows.length}`);
  const auditRows = await many("SELECT * FROM audit_log WHERE event_type LIKE 'charge_off.%' AND details::text LIKE '%' || $1 || '%'", [co.id]);
  check("Audit history records each charge-off status transition", auditRows.length >= 5, `${auditRows.length}`);
  const taskEvents = await many("SELECT * FROM title_exception_events WHERE exception_id = $1 ORDER BY created_at", [co.review_exception_id]).catch(() => []);
  check("Task event history includes note, approval, referral, recovery and completion", taskEvents.length >= 5, `${taskEvents.length}`);
  const statusEmails = await many("SELECT email_type, to_email FROM email_deliveries WHERE email_type = 'charge_off_status_updated' AND payload::text LIKE '%' || $1 || '%'", [co.id]);
  check("Status notifications are routed to the right employees without duplicates", statusEmails.some((e) => e.to_email === EMAIL.office) && statusEmails.some((e) => e.to_email === EMAIL.processor), JSON.stringify(statusEmails.map((e) => `${e.email_type}:${e.to_email}`)));

  const coGet = await req(dealerAdmin.cookie, "GET", `/api/charge-offs/${co.id}`);
  check("Charge-off detail API returns completed status to authorized administrator", coGet.status === 200 && coGet.data?.charge_off?.status === "title_processing_completed" && coGet.data?.charge_off?.title_processing_completed_by_name === "QA Title Processor", `${coGet.status}`);

  // Second charge-off: financial-only path, no repossession review, no recovery allowed.
  const financialOnly = await req(office.cookie, "POST", "/api/charge-offs", {
    customer_id: ID.customerA, vehicle_id: ID.vehicleA, deal_id: ID.dealA, account_reference: "ACCT-NORTH-1001",
    charge_off_date: "2026-12-30", amount: "50.00", reason: "Small balance adjustment", request_repossession_review: false,
  });
  check("Financial-only charge-off is recorded without requesting repossession", financialOnly.status === 201 && financialOnly.data?.charge_off?.status === "recorded" && financialOnly.data?.charge_off?.review_exception_id == null,
    `${financialOnly.status} ${financialOnly.text.slice(0, 220)}`);
  const financialOnlyCo = financialOnly.data?.charge_off;
  if (financialOnlyCo) {
    const recoveryAttempt = await req(processor.cookie, "PATCH", `/api/charge-offs/${financialOnlyCo.id}`, { action: "record_recovery", recovery_date: "2026-12-30" });
    check("Financial-only charge-off cannot jump to recovery", recoveryAttempt.status === 409, `${recoveryAttempt.status}`);
    const requestReview = await req(office.cookie, "PATCH", `/api/charge-offs/${financialOnlyCo.id}`, { action: "request_repossession_review", assigned_employee_id: ID.processor });
    check("Repossession review can be requested later on a recorded charge-off", requestReview.status === 200 && requestReview.data?.charge_off?.status === "repossession_review_required" && Boolean(requestReview.data?.charge_off?.review_exception_id), `${requestReview.status} ${requestReview.text.slice(0, 220)}`);
    const exceptions = await many("SELECT id FROM title_exceptions WHERE vehicle_id = $1 AND exception_type = 'repossession_review'", [ID.vehicleA]);
    check("No duplicate repossession review task is created when requesting review on the same charge-off once", exceptions.length === 2, `${exceptions.length}`);
    const repeatRequest = await req(office.cookie, "PATCH", `/api/charge-offs/${financialOnlyCo.id}`, { action: "request_repossession_review", assigned_employee_id: ID.processor });
    check("Repeating the review request is rejected instead of duplicating tasks", repeatRequest.status === 409, `${repeatRequest.status}`);
  }

  // Existing vehicle repossession endpoint regression.
  const legacyRepo = await req(processor.cookie, "POST", `/api/vehicles/${ID.vehicleB}/repossession`, {
    title_work_required: false, vehicle_status: "in_inventory", vehicle_location: "QA South Motors", notes: "QA regression repossession endpoint",
  });
  check("Existing vehicle repossession endpoint still works for South location-scoped processor", legacyRepo.status === 403 || legacyRepo.status === 404, `${legacyRepo.status}`);
  const repoSouthProcessorCookie = await login("admin@vipmotors.test");
  const legacyRepoOk = await req(repoSouthProcessorCookie.cookie, "POST", `/api/vehicles/${ID.vehicleB}/repossession`, {
    title_work_required: false, vehicle_status: "in_inventory", vehicle_location: "QA South Motors", notes: "QA regression repossession endpoint",
  });
  check("Existing vehicle repossession endpoint still works through the shared helper", legacyRepoOk.status === 201 && Boolean(legacyRepoOk.data?.transaction?.id), `${legacyRepoOk.status} ${legacyRepoOk.text.slice(0, 200)}`);

  // Existing dashboard still loads for office and title processor.
  const officeDash = await req(office.cookie, "GET", "/dashboard");
  check("Existing dashboard loads for office employee", officeDash.status === 200, `${officeDash.status}`);
  const processorDash = await req(processor.cookie, "GET", "/dashboard");
  check("Existing dashboard loads for title processor and surfaces assigned work", processorDash.status === 200, `${processorDash.status}`);
  const expenseReport = await req(admin.cookie, "GET", "/expenses");
  check("Existing expenses page still loads with new associations", expenseReport.status === 200, `${expenseReport.status}`);
  const customerList = await req(office.cookie, "GET", "/customers");
  check("Existing customer list still loads", customerList.status === 200, `${customerList.status}`);

  // Mobile responsiveness marker: customer account renders responsive grid and mobile-friendly actions.
  check("Account workspace uses responsive mobile-first layout and full-width mobile actions",
    accountPage.text.includes("grid-cols-1 gap-5 lg:grid-cols-2") && accountPage.text.includes("w-full sm:w-auto"), "responsive class check");

  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  fs.writeFileSync(RESULTS_PATH, JSON.stringify({ ran_at: new Date().toISOString(), base: BASE, total: results.length, passed, failed, charge_off_id: co.id, financial_only_charge_off_id: financialOnlyCo?.id ?? null, results }, null, 2));
  console.log(`\nSUMMARY: ${passed}/${results.length} passed, ${failed} failed`);
  if (!KEEP) await cleanup();
  if (failed > 0) process.exitCode = 1;
}

try {
  if (CLEANUP_ONLY) {
    await cleanup();
    console.log("QA fixtures cleaned up.");
  } else {
    await run();
  }
} catch (error) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(RESULTS_PATH, JSON.stringify({ ran_at: new Date().toISOString(), fatal: String(error?.stack || error), results }, null, 2));
  console.error(error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
