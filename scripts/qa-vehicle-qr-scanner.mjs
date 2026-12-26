/**
 * VIP Motors — In-app QR scanner QA (QA database only).
 *
 * Seeds synthetic fixtures, verifies the read-only resolver API contract and
 * writes browser-test fixtures. Run with --cleanup to remove the seeded rows.
 * No production database, migration or deployment is touched.
 */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import bcrypt from "bcryptjs";
import QRCode from "qrcode";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const FIXTURE_FILE = process.env.QA_QR_FIXTURE_FILE || "/tmp/qr-scanner-fixtures.json";
const ARTIFACT_DIR = "qa-artifacts/qr-scanner";
const pool = new pg.Pool({ connectionString: DATABASE_URL });
const results = [];

function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
}

async function login(email, password) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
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
  const headers = { Accept: "application/json" };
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
  return { status: response.status, text, data, headers: response.headers };
}

async function cleanup() {
  if (!fs.existsSync(FIXTURE_FILE)) {
    console.log("No QR scanner fixtures to clean up.");
    return;
  }
  const fixtures = JSON.parse(fs.readFileSync(FIXTURE_FILE, "utf8"));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    if (fixtures.transactions?.length) {
      await client.query("DELETE FROM title_transactions WHERE id = ANY($1::uuid[])", [fixtures.transactions]);
    }
    if (fixtures.titleRecords?.length) {
      await client.query("DELETE FROM title_records WHERE id = ANY($1::uuid[])", [fixtures.titleRecords]);
    }
    if (fixtures.vehicles?.length) {
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [fixtures.vehicles]);
    }
    if (fixtures.users?.length) {
      await client.query("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [fixtures.users]);
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [fixtures.users]);
    }
    if (fixtures.locations?.length) {
      await client.query("DELETE FROM locations WHERE id = ANY($1::uuid[])", [fixtures.locations]);
    }
    await client.query("COMMIT");
    fs.rmSync(FIXTURE_FILE, { force: true });
    console.log("QR scanner fixtures cleaned up.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  if (process.argv.includes("--cleanup")) {
    await cleanup();
    return;
  }

  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  const suffix = Date.now().toString(36);
  const password = "QrQaPassw0rd!234";
  const seeded = { locations: [], vehicles: [], titleRecords: [], transactions: [], users: [] };

  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  check("QA admin login works", adminLogin.status === 200 && Boolean(adminLogin.cookie), `${adminLogin.status}`);
  const adminCookie = adminLogin.cookie;

  const locA = (await pool.query("INSERT INTO locations (name, is_dealership, active) VALUES ($1,true,true) RETURNING id", [`QRQA A ${suffix}`])).rows[0];
  const locB = (await pool.query("INSERT INTO locations (name, is_dealership, active) VALUES ($1,true,true) RETURNING id", [`QRQA B ${suffix}`])).rows[0];
  seeded.locations.push(locA.id, locB.id);

  const vinSuffix = suffix.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, "X");
  const makeVin = (tail) => (`NA${vinSuffix}${tail}` + "00000000000000").toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, "").slice(0, 17);
  const vinA = makeVin("A");
  const vinB = makeVin("B");
  const unknownVin = makeVin("Z");
  const vehA = (await pool.query(
    `INSERT INTO vehicles (vin, year, make, model, trim, exterior_color, status, deal_number,
                           dealership_location, vehicle_location, dealership_location_id)
     VALUES ($1, 2023, 'QRQA', 'Alpha', 'QA Trim', 'Silver', 'in_inventory', $2, $3, $3, $4)
     RETURNING *`,
    [vinA, `QR-DEAL-${suffix}`, `QRQA A ${suffix}`, locA.id],
  )).rows[0];
  const vehB = (await pool.query(
    `INSERT INTO vehicles (vin, year, make, model, trim, exterior_color, status, dealership_location, vehicle_location, dealership_location_id)
     VALUES ($1, 2024, 'QRQA', 'Beta', 'QA Trim', 'Blue', 'in_inventory', $2, $2, $3)
     RETURNING *`,
    [vinB, `QRQA B ${suffix}`, locB.id],
  )).rows[0];
  seeded.vehicles.push(vehA.id, vehB.id);

  const titleA = (await pool.query(
    `INSERT INTO title_records (vehicle_id, title_status, title_state, title_number, title_holder, title_location, title_location_id,
                                processing_status, original_title_received, physical_location_verified)
     VALUES ($1, 'with_customer', 'OH', $2, 'QRQA Holder', $3, $4, 'awaiting_original_title', false, false)
     RETURNING id`,
    [vehA.id, `QRQA-TITLE-${suffix}`, `QRQA A ${suffix}`, locA.id],
  )).rows[0];
  seeded.titleRecords.push(titleA.id);
  const txA = (await pool.query(
    "INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, receipt_number, dealership_location_id) VALUES ($1,'title_received',CURRENT_DATE,$2,$3) RETURNING id",
    [vehA.id, `QRQA-RCPT-${suffix}`, locA.id],
  )).rows[0];
  const txB = (await pool.query(
    "INSERT INTO title_transactions (vehicle_id, transaction_type, transaction_date, receipt_number, dealership_location_id) VALUES ($1,'title_received',CURRENT_DATE,$2,$3) RETURNING id",
    [vehB.id, `QRQA-RCPT-B-${suffix}`, locB.id],
  )).rows[0];
  seeded.transactions.push(txA.id, txB.id);

  const hash = await bcrypt.hash(password, 10);
  const tpEmail = `qrqa-tp-${suffix}@vipmotors.test`;
  const empEmail = `qrqa-emp-${suffix}@vipmotors.test`;
  const tp = (await pool.query(
    "INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations) VALUES ('QR QA TP','QR','TP',$1,$2,'title_processor','title_processor',true,false) RETURNING id",
    [tpEmail, hash],
  )).rows[0];
  const emp = (await pool.query(
    "INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations) VALUES ('QR QA Employee','QR','Employee',$1,$2,'user','employee',true,false) RETURNING id",
    [empEmail, hash],
  )).rows[0];
  seeded.users.push(tp.id, emp.id);
  await pool.query("INSERT INTO user_locations (user_id, location_id, assigned_by_name) VALUES ($1,$2,'QA')", [tp.id, locA.id]);

  const tpLogin = await login(tpEmail, password);
  const empLogin = await login(empEmail, password);
  check("Restricted Title Processor and Employee can sign in", tpLogin.status === 200 && empLogin.status === 200, `${tpLogin.status}/${empLogin.status}`);

  const productionOrigin = "https://viptitles.vercel.app";
  const legacyQrA = `${productionOrigin}/vehicles/${vehA.id}?titleOps=1#title-operations`;
  const txQrA = `${productionOrigin}/vehicles/${vehA.id}?titleOps=1&transactionId=${txA.id}#title-operations`;
  const badTxQr = `${productionOrigin}/vehicles/${vehA.id}?titleOps=1&transactionId=${txB.id}#title-operations`;
  const legacyQrB = `${productionOrigin}/vehicles/${vehB.id}?titleOps=1#title-operations`;
  const missingId = "11111111-2222-4333-8444-555555555555";

  // --- Authentication and permission boundaries ---
  const unauth = await req(null, "POST", "/api/vehicle-qr/resolve", { payload: legacyQrA });
  check("Resolver requires authentication", unauth.status === 401, `${unauth.status}`);

  const employee = await req(empLogin.cookie, "POST", "/api/vehicle-qr/resolve", { payload: legacyQrA });
  check("Employee without vehicles:view cannot resolve a vehicle QR", employee.status === 403 && employee.data?.code !== "invalid_qr", `${employee.status} ${JSON.stringify(employee.data)}`);

  // --- Existing printed QR compatibility ---
  const label = await req(adminCookie, "GET", `/api/vehicles/${vehA.id}/qr-label`);
  const labelUrlMatch = label.text.match(/data-qr-url="([^"]+)"/);
  const labelUrl = labelUrlMatch ? labelUrlMatch[1].replace(/&amp;/g, "&") : "";
  check("Existing title-folder QR label is generated for the vehicle", label.status === 200 && Boolean(labelUrl), `${label.status} ${labelUrl}`);
  check(
    "Existing QR URL format is unchanged (/vehicles/{uuid}?titleOps=1#title-operations)",
    labelUrl === `${process.env.APP_URL || BASE}${`/vehicles/${vehA.id}?titleOps=1#title-operations`}` || labelUrl.endsWith(`/vehicles/${vehA.id}?titleOps=1#title-operations`),
    labelUrl,
  );
  const labelResolve = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { payload: labelUrl });
  check("Existing QR label URL resolves to the correct vehicle", labelResolve.status === 200 && labelResolve.data?.vehicle?.id === vehA.id && labelResolve.data?.href === `/vehicles/${vehA.id}?titleOps=1#title-operations`, `${labelResolve.status} ${labelResolve.text.slice(0, 160)}`);

  const productionQr = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { payload: legacyQrA });
  check("Previously printed production QR URL resolves correctly", productionQr.status === 200 && productionQr.data?.vehicle?.id === vehA.id && productionQr.data?.href === `/vehicles/${vehA.id}?titleOps=1#title-operations`, `${productionQr.status} ${productionQr.text.slice(0, 160)}`);
  check(
    "Resolver response contains no customer, financial or document data",
    productionQr.status === 200 &&
      !JSON.stringify(productionQr.data).includes("QR-DEAL") &&
      !JSON.stringify(productionQr.data).toLowerCase().includes("customer_phone") &&
      !JSON.stringify(productionQr.data).toLowerCase().includes("customer_name"),
    JSON.stringify(productionQr.data).slice(0, 240),
  );

  const txQr = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { payload: txQrA });
  check("QR with valid title transaction keeps the existing transaction link", txQr.status === 200 && txQr.data?.href === `/vehicles/${vehA.id}?titleOps=1&transactionId=${txA.id}#title-operations`, `${txQr.status} ${txQr.text.slice(0, 160)}`);
  const wrongTx = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { payload: badTxQr });
  check("QR with a transaction from another vehicle is rejected as invalid", wrongTx.status === 400 && wrongTx.data?.code === "invalid_qr", `${wrongTx.status} ${JSON.stringify(wrongTx.data)}`);

  // --- Invalid payloads and untrusted URLs ---
  const invalidPayloads = [
    ["random text", "not-a-qr-code"],
    ["foreign origin", `https://evil.example/vehicles/${vehA.id}?titleOps=1#title-operations`],
    ["lookalike host", `https://viptitles.vercel.app.evil.example/vehicles/${vehA.id}?titleOps=1#title-operations`],
    ["wrong path", `https://viptitles.vercel.app/vehicle/${vehA.id}?titleOps=1#title-operations`],
    ["extra query parameter", `https://viptitles.vercel.app/vehicles/${vehA.id}?titleOps=1&admin=1#title-operations`],
    ["missing titleOps", `https://viptitles.vercel.app/vehicles/${vehA.id}#title-operations`],
    ["wrong titleOps", `https://viptitles.vercel.app/vehicles/${vehA.id}?titleOps=0#title-operations`],
    ["invalid transaction id", `https://viptitles.vercel.app/vehicles/${vehA.id}?titleOps=1&transactionId=abc#title-operations`],
    ["wrong hash", `https://viptitles.vercel.app/vehicles/${vehA.id}?titleOps=1#other`],
    ["partial UUID", `https://viptitles.vercel.app/vehicles/${vehA.id.slice(0, 8)}?titleOps=1#title-operations`],
    ["UUID suffix", `https://viptitles.vercel.app/vehicles/${vehA.id}extra?titleOps=1#title-operations`],
    ["embedded credentials", `https://user:pass@viptitles.vercel.app/vehicles/${vehA.id}?titleOps=1#title-operations`],
    ["non-http scheme", `javascript:alert(1)/vehicles/${vehA.id}?titleOps=1#title-operations`],
  ];
  for (const [labelName, payload] of invalidPayloads) {
    const response = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { payload });
    check(`Invalid QR payload rejected: ${labelName}`, response.status === 400 && response.data?.code === "invalid_qr", `${response.status} ${JSON.stringify(response.data)}`);
  }

  // --- Missing vehicle and manual lookup ---
  const missingQr = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { payload: `https://viptitles.vercel.app/vehicles/${missingId}?titleOps=1#title-operations` });
  check("Unknown vehicle UUID returns Vehicle Not Found", missingQr.status === 404 && missingQr.data?.code === "vehicle_not_found" && missingQr.data?.error === "Vehicle Not Found", `${missingQr.status} ${JSON.stringify(missingQr.data)}`);

  const manualVin = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { identifier: ` ${vinA.slice(0, 3)}-${vinA.slice(3)} ` });
  check("Manual lookup by VIN (with formatting) resolves the vehicle", manualVin.status === 200 && manualVin.data?.vehicle?.id === vehA.id && manualVin.data?.href === `/vehicles/${vehA.id}`, `${manualVin.status} ${manualVin.text.slice(0, 160)}`);
  const manualLowerVin = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { identifier: vinA.toLowerCase() });
  check("Manual lookup by lowercase VIN resolves the vehicle", manualLowerVin.status === 200 && manualLowerVin.data?.vehicle?.id === vehA.id, `${manualLowerVin.status}`);
  const manualId = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { identifier: vehA.id });
  check("Manual lookup by vehicle UUID resolves the vehicle", manualId.status === 200 && manualId.data?.vehicle?.id === vehA.id && manualId.data?.href === `/vehicles/${vehA.id}`, `${manualId.status}`);
  const manualUrl = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { identifier: legacyQrA });
  check("Manual pasted VIP Motors QR link resolves the vehicle", manualUrl.status === 200 && manualUrl.data?.vehicle?.id === vehA.id && manualUrl.data?.href === `/vehicles/${vehA.id}?titleOps=1#title-operations`, `${manualUrl.status}`);
  const manualInvalid = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { identifier: "not-a-vin" });
  check("Manual lookup rejects invalid identifiers", manualInvalid.status === 400 && manualInvalid.data?.code === "invalid_identifier", `${manualInvalid.status} ${JSON.stringify(manualInvalid.data)}`);
  const manualMissing = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", { identifier: unknownVin });
  check("Manual lookup unknown VIN returns Vehicle Not Found", manualMissing.status === 404 && manualMissing.data?.code === "vehicle_not_found", `${manualMissing.status} ${JSON.stringify(manualMissing.data)}`);
  const empty = await req(adminCookie, "POST", "/api/vehicle-qr/resolve", {});
  check("Empty resolver request is rejected as invalid", empty.status === 400, `${empty.status}`);

  // --- Location scope permissions ---
  const tpAllowed = await req(tpLogin.cookie, "POST", "/api/vehicle-qr/resolve", { payload: legacyQrA });
  check("Scoped employee can open a vehicle at their assigned location", tpAllowed.status === 200 && tpAllowed.data?.vehicle?.id === vehA.id, `${tpAllowed.status} ${tpAllowed.text.slice(0, 160)}`);
  const tpDenied = await req(tpLogin.cookie, "POST", "/api/vehicle-qr/resolve", { payload: legacyQrB });
  check("Scoped employee gets access denied for another location's QR", tpDenied.status === 403 && tpDenied.data?.code === "access_denied", `${tpDenied.status} ${JSON.stringify(tpDenied.data)}`);
  const tpDeniedVin = await req(tpLogin.cookie, "POST", "/api/vehicle-qr/resolve", { identifier: vinB });
  check("Scoped employee gets access denied for another location's VIN", tpDeniedVin.status === 403 && tpDeniedVin.data?.code === "access_denied", `${tpDeniedVin.status} ${JSON.stringify(tpDeniedVin.data)}`);
  const tpMissing = await req(tpLogin.cookie, "POST", "/api/vehicle-qr/resolve", { payload: `https://viptitles.vercel.app/vehicles/${missingId}?titleOps=1#title-operations` });
  check("Scoped employee gets Vehicle Not Found for an unknown vehicle", tpMissing.status === 404 && tpMissing.data?.code === "vehicle_not_found", `${tpMissing.status}`);

  // --- Browser fixtures ---
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  await QRCode.toFile(path.join(ARTIFACT_DIR, "vehicle-a-qr.png"), legacyQrA, { width: 720, margin: 4, errorCorrectionLevel: "M" });
  await QRCode.toFile(path.join(ARTIFACT_DIR, "vehicle-b-qr.png"), legacyQrB, { width: 720, margin: 4, errorCorrectionLevel: "M" });
  await QRCode.toFile(path.join(ARTIFACT_DIR, "invalid-qr.png"), "https://evil.example/not-a-vehicle?x=1", { width: 720, margin: 4, errorCorrectionLevel: "M" });
  await QRCode.toFile(path.join(ARTIFACT_DIR, "missing-vehicle-qr.png"), `https://viptitles.vercel.app/vehicles/${missingId}?titleOps=1#title-operations`, { width: 720, margin: 4, errorCorrectionLevel: "M" });
  fs.writeFileSync(
    FIXTURE_FILE,
    JSON.stringify(
      {
        suffix,
        seeded,
        vehicles: { a: { id: vehA.id, vin: vinA, label: "2023 QRQA Alpha" }, b: { id: vehB.id, vin: vinB, label: "2024 QRQA Beta" } },
        locationA: { id: locA.id, name: `QRQA A ${suffix}` },
        locationB: { id: locB.id, name: `QRQA B ${suffix}` },
        transactions: { a: txA.id, b: txB.id },
        qr: {
          legacyA: legacyQrA,
          legacyB: legacyQrB,
          txA: txQrA,
          labelA: labelUrl,
          invalid: "https://evil.example/not-a-vehicle?x=1",
          missing: `https://viptitles.vercel.app/vehicles/${missingId}?titleOps=1#title-operations`,
        },
        users: { adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD, tpEmail, tpPassword: password, empEmail, empPassword: password },
        artifacts: {
          vehicleA: path.join(ARTIFACT_DIR, "vehicle-a-qr.png"),
          vehicleB: path.join(ARTIFACT_DIR, "vehicle-b-qr.png"),
          invalid: path.join(ARTIFACT_DIR, "invalid-qr.png"),
          missing: path.join(ARTIFACT_DIR, "missing-vehicle-qr.png"),
        },
      },
      null,
      2,
    ),
  );
}

let exitCode = 0;
try {
  await main();
  const failed = results.filter((result) => !result.pass);
  console.log(`\n${results.length - failed.length}/${results.length} QR scanner API checks passed.`);
  if (failed.length > 0) exitCode = 1;
} catch (error) {
  console.error("QA script error:", error);
  exitCode = 1;
} finally {
  if (exitCode !== 0) {
    await cleanup().catch((error) => console.error("Cleanup warning:", error.message));
  }
  await pool.end();
}
process.exit(exitCode);
