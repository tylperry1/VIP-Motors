/**
 * Bulk VIN Import QA.
 * Covers duplicate-in-list detection, existing VIN detection, trimming/case
 * normalization, review-before-import, summary counts, exact skipped VINs and
 * reasons, location assignment, database uniqueness, concurrent import safety
 * and no-overwrite behavior. Cleans up its own fixtures.
 */
import pg from "pg";
import bcrypt from "bcryptjs";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "qa@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const VIN_A = "1HGCM82633A004352";
const VIN_B = "2T1BURHE0JC123456";
const VIN_CONCURRENT = "1G1JC524417123456";
const VIN_EXISTING = "WBADT43452G296123";
const VIN_UNDECODABLE = "00000000000000000";
const VINS = [VIN_A, VIN_B, VIN_CONCURRENT, VIN_EXISTING];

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
async function one(sql, params = []) {
  const rows = (await pool.query(sql, params)).rows;
  return rows[0];
}
function normalizeVin(value) {
  return value.trim().toUpperCase().replace(/[\s-]/g, "");
}
async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  const cookie = setCookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  return { status: response.status, data, cookie };
}
async function request(cookie, method, route, body) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE_URL}${route}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) return { status: response.status, data: await response.json().catch(() => null) };
  return { status: response.status, data: await response.text() };
}
const get = (cookie, route) => request(cookie, "GET", route);
const post = (cookie, route, body) => request(cookie, "POST", route, body);

const seeded = { vehicleIds: [], tempUserId: null, locationId: null, auditStartedAt: new Date().toISOString() };

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    const ids = seeded.vehicleIds.filter(Boolean);
    if (ids.length) {
      const imported = await client.query("SELECT id FROM vehicles WHERE upper(btrim(vin)) = ANY($1::text[])", [VINS]);
      const allIds = [...new Set([...ids, ...imported.rows.map((row) => row.id)])];
      if (allIds.length) {
        const tx = await client.query("SELECT id FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [allIds]);
        const txIds = tx.rows.map((row) => row.id);
        if (txIds.length) {
          await client.query("DELETE FROM attachments WHERE entity_type = 'title_transaction' AND entity_id = ANY($1::uuid[])", [txIds]);
          await client.query("DELETE FROM title_transactions WHERE id = ANY($1::uuid[])", [txIds]);
        }
        const records = await client.query("SELECT id FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [allIds]);
        const recordIds = records.rows.map((row) => row.id);
        if (recordIds.length) {
          await client.query("DELETE FROM attachments WHERE entity_type = 'title_record' AND entity_id = ANY($1::uuid[])", [recordIds]);
          await client.query("DELETE FROM title_records WHERE id = ANY($1::uuid[])", [recordIds]);
        } else {
          await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [allIds]);
        }
        await client.query("DELETE FROM attachments WHERE entity_type = 'vehicle' AND entity_id = ANY($1::uuid[])", [allIds]);
        await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [allIds]);
      }
    }
    await client.query(
      "DELETE FROM audit_log WHERE event_type = 'vehicles.bulk_vin_import' AND created_at >= $1::timestamptz",
      [seeded.auditStartedAt],
    );
    if (seeded.tempUserId) {
      await client.query("DELETE FROM user_locations WHERE user_id = $1", [seeded.tempUserId]);
      await client.query("DELETE FROM password_reset_tokens WHERE user_id = $1", [seeded.tempUserId]);
      await client.query("DELETE FROM user_recovery_codes WHERE user_id = $1", [seeded.tempUserId]);
      await client.query("DELETE FROM auth_challenges WHERE user_id = $1", [seeded.tempUserId]);
      await client.query("DELETE FROM auth_attempts WHERE user_id = $1", [seeded.tempUserId]);
      await client.query("DELETE FROM users WHERE id = $1", [seeded.tempUserId]);
    }
    await client.query("COMMIT");
    console.log("Cleanup complete.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup warning:", error.message);
  } finally {
    client.release();
  }
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
}

function summaryOf(data) {
  return data?.summary ?? {};
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  must("Admin login works", adminLogin.status === 200 && Boolean(adminLogin.cookie), `${adminLogin.status}`);
  const adminCookie = adminLogin.cookie;
  const admin = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  const location =
    (await one("SELECT id, name FROM locations WHERE name = 'VIP Motors IN' AND active = true AND is_dealership = true LIMIT 1")) ||
    (await one("SELECT id, name FROM locations WHERE active = true AND is_dealership = true ORDER BY name ASC LIMIT 1"));
  must("An active dealership location exists", Boolean(location?.id));
  seeded.locationId = location.id;

  const leftovers = await pool.query("SELECT id FROM vehicles WHERE upper(btrim(vin)) = ANY($1::text[])", [VINS]);
  must("Test VINs are not already present", leftovers.rows.length === 0, JSON.stringify(leftovers.rows));
  const indexes = await pool.query(
    "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'vehicles' AND indexname IN ('vehicles_vin_unique', 'vehicles_vin_active_unique')",
  );
  check(
    "Database has a case-insensitive unique VIN index",
    indexes.rows.length >= 1 &&
      indexes.rows.some((row) => /unique/i.test(row.indexdef) && /upper\(vin\)/i.test(row.indexdef)),
    JSON.stringify(indexes.rows),
  );

  // Existing vehicle fixture that must never be changed.
  const existingCreate = await post(adminCookie, "/api/vehicles", {
    vin: VIN_EXISTING,
    year: "2002",
    make: "BMW",
    model: "525i Existing",
    trim: "Original Trim",
    exterior_color: "Blue",
    dealership_location: location.name,
    vehicle_location: location.name,
    status: "in_inventory",
    notes: "Existing vehicle must not be modified by bulk import",
  });
  must("Create existing vehicle fixture", existingCreate.status === 201 && Boolean(existingCreate.data?.vehicle?.id), `${existingCreate.status} ${JSON.stringify(existingCreate.data)}`);
  seeded.vehicleIds.push(existingCreate.data.vehicle.id);
  const existingBefore = await one("SELECT * FROM vehicles WHERE id = $1", [existingCreate.data.vehicle.id]);
  const existingTitleBefore = await one("SELECT * FROM title_records WHERE vehicle_id = $1", [existingCreate.data.vehicle.id]);

  // ------------------------------------------------------------ page + permissions
  const page = await get(adminCookie, "/vehicles/import");
  check(
    "Bulk VIN Import page renders for an authorized user",
    page.status === 200 && String(page.data).includes("Bulk VIN Import") && String(page.data).includes("Check &amp; decode VINs") && String(page.data).includes("Upload list") && String(page.data).includes('type="file"'),
    `status ${page.status}`,
  );
  const vehiclesPage = await get(adminCookie, "/vehicles");
  check("Vehicles page links to Bulk VIN Import", vehiclesPage.status === 200 && String(vehiclesPage.data).includes('href="/vehicles/import"'), `status ${vehiclesPage.status}`);

  const tempEmail = `bulk.vin.${Date.now().toString(36)}@vipmotors.test`;
  const tempPassword = "BulkVin!23456";
  const tempHash = await bcrypt.hash(tempPassword, 12);
  const tempUser = await one(
    `INSERT INTO users (name, first_name, last_name, email, password_hash, role, role_key, is_active, all_locations)
     VALUES ('Bulk VIN QA Employee', 'Bulk', 'QA', $1, $2, 'user', 'employee', true, false) RETURNING id`,
    [tempEmail, tempHash],
  );
  seeded.tempUserId = tempUser.id;
  await pool.query("INSERT INTO user_locations (user_id, location_id, assigned_by, assigned_by_name) VALUES ($1,$2,$3,$4)", [tempUser.id, location.id, admin.id, admin.name]);
  const tempLogin = await login(tempEmail, tempPassword);
  must("Restricted employee signs in", tempLogin.status === 200 && Boolean(tempLogin.cookie), `${tempLogin.status}`);
  const tempPage = await get(tempLogin.cookie, "/vehicles/import");
  check("Employee without vehicles:create is redirected from Bulk VIN Import", [302, 303, 307, 308].includes(tempPage.status), `status ${tempPage.status}`);
  const tempPreview = await post(tempLogin.cookie, "/api/vehicles/bulk-import/preview", { input: VIN_A });
  check("Employee without vehicles:create is denied by the preview API (403)", tempPreview.status === 403, `status ${tempPreview.status}`);
  const tempImport = await post(tempLogin.cookie, "/api/vehicles/bulk-import", { input: VIN_A, location_id: location.id });
  check("Employee without vehicles:create is denied by the import API (403)", tempImport.status === 403, `status ${tempImport.status}`);

  // ------------------------------------------------------------ preview / review
  const inputLines = [
    `  ${VIN_A.toLowerCase()}  `,
    VIN_A,
    ` ${VIN_B.toLowerCase()} `,
    `\t${VIN_B}\t`,
    ` ${VIN_EXISTING.toLowerCase()} `,
    "not-a-vin",
    "1HGCM82633A00435I",
    VIN_UNDECODABLE,
  ];
  const input = inputLines.join("\n");

  const preview = await post(adminCookie, "/api/vehicles/bulk-import/preview", { input });
  must("Preview succeeds", preview.status === 200 && Array.isArray(preview.data?.rows), `${preview.status} ${JSON.stringify(preview.data).slice(0, 240)}`);
  const previewSummary = summaryOf(preview.data);
  check(
    "Preview summary counts total, decoded, existing, duplicate, invalid and undecodable VINs",
    previewSummary.totalSubmitted === 8 &&
      previewSummary.decoded === 2 &&
      previewSummary.imported === 0 &&
      previewSummary.skippedExisting === 1 &&
      previewSummary.skippedDuplicate === 2 &&
      previewSummary.invalid === 2 &&
      previewSummary.decodeFailed === 1 &&
      previewSummary.failed === 0,
    JSON.stringify(previewSummary),
  );
  const previewRows = preview.data.rows;
  const rowA = previewRows.find((row) => row.input === VIN_A.toLowerCase() || row.vin === VIN_A);
  check("Preview normalizes lowercase/whitespace VIN and returns decoded details for review", previewRows[0]?.vin === VIN_A && previewRows[0]?.status === "ready" && previewRows[0]?.year === 2003 && /honda/i.test(previewRows[0]?.make ?? "") && /accord/i.test(previewRows[0]?.model ?? ""), JSON.stringify(previewRows[0]));
  check("Preview returns decoded second unique VIN", previewRows[2]?.vin === VIN_B && previewRows[2]?.status === "ready" && previewRows[2]?.year === 2018 && /toyota/i.test(previewRows[2]?.make ?? "") && /corolla/i.test(previewRows[2]?.model ?? ""), JSON.stringify(previewRows[2]));
  check("Preview marks in-list duplicates with exact reason", previewRows[1]?.status === "duplicate_in_list" && /Duplicate VIN in the import list/i.test(previewRows[1]?.reason ?? "") && previewRows[3]?.status === "duplicate_in_list" && /Duplicate VIN in the import list/i.test(previewRows[3]?.reason ?? "") && rowA?.status === "ready", JSON.stringify([rowA, previewRows[1], previewRows[3]]));
  check("Preview marks existing VIN as skipped without modification", previewRows[4]?.status === "already_exists" && previewRows[4]?.vin === VIN_EXISTING && /Already exists/i.test(previewRows[4]?.reason ?? ""), JSON.stringify(previewRows[4]));
  check("Preview marks invalid VINs with reasons", previewRows[5]?.status === "invalid" && previewRows[6]?.status === "invalid" && Boolean(previewRows[5]?.reason) && Boolean(previewRows[6]?.reason), JSON.stringify([previewRows[5], previewRows[6]]));
  check("Preview marks undecodable VIN separately from failed imports", previewRows[7]?.status === "decode_failed" && /could not decode|did not return/i.test(previewRows[7]?.reason ?? ""), JSON.stringify(previewRows[7]));
  check("Preview writes no vehicles", (await pool.query("SELECT 1 FROM vehicles WHERE upper(btrim(vin)) = ANY($1::text[])", [[VIN_A, VIN_B]])).rows.length === 0);
  check("Preview does not modify existing vehicle", JSON.stringify(await one("SELECT * FROM vehicles WHERE id = $1", [existingBefore.id])) === JSON.stringify(existingBefore));

  // CSV with a VIN column also parses.
  const csvPreview = await post(adminCookie, "/api/vehicles/bulk-import/preview", { input: `VIN,Year,Make\n${VIN_A},2020,Test\n` });
  check(
    "CSV list with a VIN column parses one VIN per row and decodes it for review",
    csvPreview.status === 200 &&
      summaryOf(csvPreview.data).totalSubmitted === 1 &&
      summaryOf(csvPreview.data).decoded === 1 &&
      summaryOf(csvPreview.data).invalid === 0 &&
      summaryOf(csvPreview.data).imported === 0 &&
      csvPreview.data?.rows?.[0]?.vin === VIN_A &&
      csvPreview.data?.rows?.[0]?.status === "ready",
    JSON.stringify(csvPreview.data?.summary),
  );

  // ------------------------------------------------------------ import
  const importResponse = await post(adminCookie, "/api/vehicles/bulk-import", { input, location_id: location.id });
  must("Import succeeds", importResponse.status === 200 && Array.isArray(importResponse.data?.rows), `${importResponse.status} ${JSON.stringify(importResponse.data).slice(0, 240)}`);
  const importSummary = summaryOf(importResponse.data);
  check(
    "Import summary reports 8 submitted, 2 decoded, 2 imported, 1 existing, 2 duplicates, 2 invalid, 1 undecodable, 0 failed",
    importSummary.totalSubmitted === 8 &&
      importSummary.decoded === 2 &&
      importSummary.imported === 2 &&
      importSummary.skippedExisting === 1 &&
      importSummary.skippedDuplicate === 2 &&
      importSummary.invalid === 2 &&
      importSummary.decodeFailed === 1 &&
      importSummary.failed === 0,
    JSON.stringify(importSummary),
  );
  check("Import returns the exact imported VINs only", Array.isArray(importResponse.data.importedVehicles) && importResponse.data.importedVehicles.length === 2 && importResponse.data.importedVehicles.map((v) => v.vin).sort().join(",") === [VIN_A, VIN_B].sort().join(","), JSON.stringify(importResponse.data.importedVehicles));
  for (const vehicle of importResponse.data.importedVehicles ?? []) seeded.vehicleIds.push(vehicle.id);

  const importedA = await one("SELECT * FROM vehicles WHERE upper(vin) = $1", [VIN_A]);
  const importedB = await one("SELECT * FROM vehicles WHERE upper(vin) = $1", [VIN_B]);
  check(
    "Imported vehicles store normalized uppercase VINs, decoded details and selected location",
    importedA?.vin === VIN_A &&
      importedB?.vin === VIN_B &&
      importedA?.year === 2003 &&
      /HONDA/i.test(importedA?.make ?? "") &&
      importedB?.year === 2018 &&
      /TOYOTA/i.test(importedB?.make ?? "") &&
      importedA?.dealership_location === location.name &&
      importedA?.vehicle_location === location.name &&
      importedA?.dealership_location_id === location.id &&
      importedA?.vehicle_location_id === location.id &&
      importedA?.status === "in_inventory" &&
      importedA?.created_by === admin.id &&
      importedA?.deleted_at === null,
    JSON.stringify({ importedA, importedB }),
  );
  const titleA = await one("SELECT * FROM title_records WHERE vehicle_id = $1", [importedA?.id]);
  const titleB = await one("SELECT * FROM title_records WHERE vehicle_id = $1", [importedB?.id]);
  check(
    "Imported vehicles get one title record in waiting_to_receive at the selected location",
    titleA?.title_status === "waiting_to_receive" &&
      titleB?.title_status === "waiting_to_receive" &&
      titleA?.title_location === location.name &&
      titleA?.title_location_id === location.id &&
      titleA?.deleted_at === null,
    JSON.stringify({ titleA, titleB }),
  );
  check("Each imported VIN has exactly one vehicle row and one title record", (await one("SELECT COUNT(*)::int AS count FROM vehicles WHERE upper(vin) = ANY($1::text[])", [[VIN_A, VIN_B]])).count === 2 && (await one("SELECT COUNT(*)::int AS count FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [[importedA.id, importedB.id]])).count === 2);
  check("Duplicate list entries did not create extra vehicles", (await one("SELECT COUNT(*)::int AS count FROM vehicles WHERE upper(vin) = $1", [VIN_A])).count === 1 && (await one("SELECT COUNT(*)::int AS count FROM vehicles WHERE upper(vin) = $1", [VIN_B])).count === 1);
  check("Invalid/undecodable VINs created no vehicle", (await pool.query("SELECT 1 FROM vehicles WHERE vin IN ('not-a-vin','1HGCM82633A00435I',$1)", [VIN_UNDECODABLE])).rows.length === 0);
  check("Existing vehicle was not overwritten or modified", JSON.stringify(await one("SELECT * FROM vehicles WHERE id = $1", [existingBefore.id])) === JSON.stringify(existingBefore));
  check("Existing title record was not modified", JSON.stringify(await one("SELECT * FROM title_records WHERE vehicle_id = $1", [existingBefore.id])) === JSON.stringify(existingTitleBefore));

  // Re-import the same list: everything already imported is now skipped existing; no duplicates.
  const reimport = await post(adminCookie, "/api/vehicles/bulk-import", { input, location_id: location.id });
  must("Re-import succeeds", reimport.status === 200, `${reimport.status}`);
  const reSummary = summaryOf(reimport.data);
  check(
    "Re-import skips all existing VINs and creates nothing new",
    reSummary.totalSubmitted === 8 &&
      reSummary.imported === 0 &&
      reSummary.skippedExisting === 3 &&
      reSummary.skippedDuplicate === 2 &&
      reSummary.invalid === 2 &&
      reSummary.decodeFailed === 1 &&
      reSummary.failed === 0,
    JSON.stringify(reSummary),
  );
  check("Re-import leaves exactly one row per imported VIN", (await one("SELECT COUNT(*)::int AS count FROM vehicles WHERE upper(vin) = ANY($1::text[])", [[VIN_A, VIN_B]])).count === 2 && (await one("SELECT COUNT(*)::int AS count FROM vehicles WHERE id = $1", [importedA.id])).count === 1);

  // ------------------------------------------------------------ concurrent import protection
  const concurrentInput = `${VIN_CONCURRENT.toLowerCase()}\n`;
  const [firstConcurrent, secondConcurrent] = await Promise.all([
    post(adminCookie, "/api/vehicles/bulk-import", { input: concurrentInput, location_id: location.id }),
    post(adminCookie, "/api/vehicles/bulk-import", { input: concurrentInput, location_id: location.id }),
  ]);
  const concurrentSummary = [summaryOf(firstConcurrent.data), summaryOf(secondConcurrent.data)];
  const totalImported = concurrentSummary.reduce((sum, item) => sum + (item.imported ?? 0), 0);
  const totalExisting = concurrentSummary.reduce((sum, item) => sum + (item.skippedExisting ?? 0), 0);
  check(
    "Two simultaneous imports of the same VIN produce exactly one vehicle and no server errors",
    firstConcurrent.status === 200 &&
      secondConcurrent.status === 200 &&
      totalImported === 1 &&
      totalExisting === 1 &&
      (await one("SELECT COUNT(*)::int AS count FROM vehicles WHERE upper(vin) = $1", [VIN_CONCURRENT])).count === 1 &&
      (await one("SELECT COUNT(*)::int AS count FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id WHERE upper(v.vin) = $1", [VIN_CONCURRENT])).count === 1,
    `statuses=${firstConcurrent.status}/${secondConcurrent.status} summaries=${JSON.stringify(concurrentSummary)}`,
  );
  const concurrentRow = await one("SELECT id FROM vehicles WHERE upper(vin) = $1", [VIN_CONCURRENT]);
  if (concurrentRow?.id) seeded.vehicleIds.push(concurrentRow.id);
  check("Concurrent conflict is reported as skipped existing, not a failed import", concurrentSummary.every((item) => (item.failed ?? 0) === 0) && concurrentSummary.some((item) => (item.skippedExisting ?? 0) === 1), JSON.stringify(concurrentSummary));

  // Direct database guard: a duplicate insert fails even without app code.
  const client = await pool.connect();
  let uniqueViolation = false;
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO vehicles (vin, year, make, model, dealership_location, vehicle_location, status)
       VALUES ($1, 2020, 'Direct', 'Duplicate', $2, $2, 'in_inventory')`,
      [VIN_A.toLowerCase(), location.name],
    );
  } catch (error) {
    uniqueViolation = error.code === "23505";
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
  check("Database rejects a direct duplicate VIN insert regardless of case", uniqueViolation);

  // Audit event and UI summary checks.
  const audit = await one(
    "SELECT details FROM audit_log WHERE event_type = 'vehicles.bulk_vin_import' AND created_at >= $1::timestamptz ORDER BY created_at ASC LIMIT 1",
    [seeded.auditStartedAt],
  );
  check("Bulk import writes an audit event with counts", audit && Number(audit.details?.imported) === 2 && Number(audit.details?.skippedExisting) === 1, JSON.stringify(audit?.details));
  check("Bulk VIN import page has mobile-friendly layout markup", String(page.data).includes("min-h-[52px]") || String(page.data).includes("min-h-[44px]"), "touch target classes missing");

  console.log(`\n${results.filter((result) => result.pass).length}/${results.length} checks passed.`);
  const failures = results.filter((result) => !result.pass);
  if (failures.length > 0) {
    console.error("Failures:", failures.map((failure) => `${failure.name}: ${failure.detail}`).join("\n"));
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error("QA run failed:", error);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
}
