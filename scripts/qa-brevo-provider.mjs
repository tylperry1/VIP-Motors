/**
 * Safe QA for dashboard-managed Brevo provider configuration.
 *
 * Run ONLY against a local/QA test database and a running app configured with:
 *   BREVO_API_BASE_URL=http://127.0.0.1:${QA_MOCK_BREVO_PORT:-18081}
 *   no EMAIL_PROVIDER=console and no real BREVO_API_KEY
 *
 * The script starts a local mock Brevo API server. It never contacts Brevo and
 * never sends real email. It creates isolated fixtures and restores the
 * provider row, audit rows, deliveries and users at the end.
 *
 * Requires:
 *   BASE_URL, DATABASE_URL, QA_ADMIN_EMAIL, QA_ADMIN_PASSWORD
 */
import { randomBytes } from "node:crypto";
import http from "node:http";
import pg from "pg";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3000";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const TEST_DOMAIN = process.env.QA_TEST_EMAIL_DOMAIN || "example.test";
const MOCK_PORT = Number(process.env.QA_MOCK_BREVO_PORT || 18081);
const DATABASE_URL = process.env.DATABASE_URL;
const startedAt = new Date().toISOString();

if (!DATABASE_URL) {
  console.error("DATABASE_URL is required. Point it at a test database.");
  process.exit(1);
}

const dbName = (() => {
  try {
    return decodeURIComponent(new URL(DATABASE_URL).pathname.replace(/^\//, ""));
  } catch {
    return DATABASE_URL;
  }
})();
const allowNonTestDb = process.env.QA_ALLOW_NON_TEST_DB === "1";
if (process.env.NODE_ENV === "production" && !allowNonTestDb) {
  console.error("Refusing to run QA with NODE_ENV=production.");
  process.exit(1);
}
if (!/test|qa/i.test(dbName) && !allowNonTestDb) {
  console.error(`Refusing to run against database "${dbName}". Use a test/QA database or set QA_ALLOW_NON_TEST_DB=1.`);
  process.exit(1);
}

const KEY_A = "xkeysib-qa-valid-key-aaaa1111";
const KEY_B = "xkeysib-qa-valid-key-bbbb2222";
const KEY_C = "xkeysib-qa-valid-key-cccc3333";
const KEY_INVALID = "xkeysib-qa-invalid-key-zzzz9999";
const VALID_KEYS = new Set([KEY_A, KEY_B, KEY_C]);
const SENDER_EMAIL = "tysales26@gmail.com";
const SENDER_NAME = "VIP Motors";

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const results = [];
const seeded = { userIds: [], deliveryIds: [], addresses: [] };
let providerSnapshot = null;
const mockState = {
  rejectNextSend: false,
  rejectAuth: false,
  networkFailure: false,
  accountOverride: null,
  accountCalls: 0,
  lastAccountKey: null,
  lastAccountMethod: null,
  lastAccountPath: null,
  lastSendPayload: null,
  sendCount: 0,
};

const mockServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (mockState.networkFailure) {
    req.socket.destroy();
    return;
  }
  const apiKey = String(req.headers["api-key"] || "");
  const url = new URL(req.url || "/", `http://127.0.0.1:${MOCK_PORT}`);
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (!VALID_KEYS.has(apiKey) || mockState.rejectAuth) {
    send(401, { message: "Key not found", code: "unauthorized" });
    return;
  }
  if (req.method === "GET" && url.pathname === "/v3/account") {
    mockState.accountCalls += 1;
    mockState.lastAccountKey = apiKey;
    mockState.lastAccountMethod = req.method;
    mockState.lastAccountPath = url.pathname;
    if (mockState.accountOverride) {
      send(mockState.accountOverride.status, mockState.accountOverride.body);
      return;
    }
    send(200, { email: ADMIN_EMAIL, companyName: "VIP Motors QA" });
    return;
  }
  if (req.method === "GET" && url.pathname === "/v3/senders") {
    send(200, {
      senders: [
        { id: 1, name: SENDER_NAME, email: SENDER_EMAIL, active: true },
        { id: 2, name: "Inactive Sender", email: "inactive@vipmotors.test", active: false },
      ],
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/v3/smtp/email") {
    let payload = {};
    try {
      payload = JSON.parse(raw || "{}");
    } catch {
      payload = {};
    }
    mockState.lastSendPayload = payload;
    if (mockState.rejectNextSend) {
      mockState.rejectNextSend = false;
      send(400, { message: "Invalid sender", code: "invalid_parameter" });
      return;
    }
    mockState.sendCount += 1;
    send(201, { messageId: `mock-brevo-${mockState.sendCount}` });
    return;
  }
  send(404, { message: "Not found" });
});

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

async function rows(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows;
}

function extractCookie(response) {
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  return cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
}

async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Login failed: ${JSON.stringify(data)}`);
  const cookie = extractCookie(response);
  if (!cookie) throw new Error("Login returned no session cookie.");
  return cookie;
}

async function request(cookie, method, route, body) {
  const headers = { ...(cookie ? { Cookie: cookie } : {}) };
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

function tokenFromUrl(url) {
  try {
    return new URL(url).searchParams.get("token") || "";
  } catch {
    return "";
  }
}

async function getProviderRow() {
  return one(
    `SELECT provider, encrypted_api_key, sender_name, sender_email, reply_to_email, is_active,
            configuration_version, last_connection_status, last_connection_checked_at,
            last_connection_http_status, last_connection_diagnostic,
            last_successful_connection_at, last_successful_test_email_at, disconnected_at,
            updated_by_name, updated_at
       FROM email_provider_config WHERE provider = 'brevo' LIMIT 1`,
  );
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query("DELETE FROM audit_log WHERE created_at >= $1::timestamptz", [startedAt]);
    if (seeded.deliveryIds.length) {
      await client.query("DELETE FROM email_webhook_events WHERE provider_message_id IN (SELECT provider_message_id FROM email_deliveries WHERE id = ANY($1::uuid[]))", [seeded.deliveryIds]);
      await client.query("DELETE FROM email_deliveries WHERE id = ANY($1::uuid[])", [seeded.deliveryIds]);
    }
    if (seeded.addresses.length || seeded.userIds.length) {
      await client.query(
        `DELETE FROM email_deliveries
          WHERE created_at >= $1::timestamptz
            AND (to_email = ANY($2::text[]) OR user_id = ANY($3::uuid[]))`,
        [startedAt, seeded.addresses, seeded.userIds],
      );
    }
    if (seeded.userIds.length) {
      await client.query("DELETE FROM notification_preferences WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM password_reset_tokens WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM password_reset_events WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [seeded.userIds]);
    }
    await client.query("DELETE FROM email_provider_config WHERE provider = 'brevo'");
    if (providerSnapshot) {
      await client.query(
        `INSERT INTO email_provider_config
           (provider, encrypted_api_key, sender_name, sender_email, reply_to_email, is_active,
            configuration_version, last_connection_status, last_connection_checked_at,
            last_connection_http_status, last_connection_diagnostic,
            last_successful_connection_at, last_successful_test_email_at, disconnected_at,
            updated_by, updated_by_name, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (provider) DO UPDATE SET
           encrypted_api_key = EXCLUDED.encrypted_api_key,
           sender_name = EXCLUDED.sender_name,
           sender_email = EXCLUDED.sender_email,
           reply_to_email = EXCLUDED.reply_to_email,
           is_active = EXCLUDED.is_active,
           configuration_version = EXCLUDED.configuration_version,
           last_connection_status = EXCLUDED.last_connection_status,
           last_connection_checked_at = EXCLUDED.last_connection_checked_at,
           last_connection_http_status = EXCLUDED.last_connection_http_status,
           last_connection_diagnostic = EXCLUDED.last_connection_diagnostic,
           last_successful_connection_at = EXCLUDED.last_successful_connection_at,
           last_successful_test_email_at = EXCLUDED.last_successful_test_email_at,
           disconnected_at = EXCLUDED.disconnected_at,
           updated_by = EXCLUDED.updated_by,
           updated_by_name = EXCLUDED.updated_by_name,
           created_at = EXCLUDED.created_at,
           updated_at = EXCLUDED.updated_at`,
        [
          providerSnapshot.provider,
          providerSnapshot.encrypted_api_key,
          providerSnapshot.sender_name,
          providerSnapshot.sender_email,
          providerSnapshot.reply_to_email,
          providerSnapshot.is_active,
          providerSnapshot.configuration_version,
          providerSnapshot.last_connection_status,
          providerSnapshot.last_connection_checked_at,
          providerSnapshot.last_connection_http_status ?? null,
          providerSnapshot.last_connection_diagnostic ?? null,
          providerSnapshot.last_successful_connection_at,
          providerSnapshot.last_successful_test_email_at,
          providerSnapshot.disconnected_at,
          providerSnapshot.updated_by,
          providerSnapshot.updated_by_name,
          providerSnapshot.created_at,
          providerSnapshot.updated_at,
        ],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup warning:", error.message);
  } finally {
    client.release();
  }
}

async function createFixtureUser(role, label, suffix) {
  const email = `qa.brevo.${label}.${suffix.toLowerCase()}@${TEST_DOMAIN}`;
  seeded.addresses.push(email);
  const create = await post(adminCookie, "/api/admin/users", {
    first_name: "QA",
    last_name: `Brevo ${label}`,
    email,
    role,
    send_invitation: true,
  });
  must(
    `Fixture ${role} account is created`,
    create.status === 201 && Boolean(create.data?.user?.id) && Boolean(tokenFromUrl(create.data?.invitationUrl)),
    `${create.status} ${JSON.stringify(create.data).slice(0, 220)}`,
  );
  const userId = create.data.user.id;
  seeded.userIds.push(userId);
  const token = tokenFromUrl(create.data.invitationUrl);
  const accept = await post(null, "/api/auth/reset-password", { token, password: "QaPassw0rd!234" });
  must(`Fixture ${role} password is set`, accept.status === 200 && accept.data?.ok === true, `${accept.status}`);
  const cookie = await login(email, "QaPassw0rd!234");
  return { id: userId, email, cookie };
}

let adminCookie = "";

async function main() {
  await new Promise((resolve) => mockServer.listen(MOCK_PORT, "127.0.0.1", resolve));
  adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const admin = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  must("Master Admin exists", Boolean(admin?.id));

  providerSnapshot = await one("SELECT * FROM email_provider_config WHERE provider = 'brevo' LIMIT 1");
  await pool.query("DELETE FROM email_provider_config WHERE provider = 'brevo'");

  const suffix = Date.now().toString(36).toUpperCase();
  const employee = await createFixtureUser("employee", "employee", suffix);
  const otherAdmin = await createFixtureUser("admin", "admin", suffix);
  const testRecipient = `qa.brevo.recipient.${suffix.toLowerCase()}@${TEST_DOMAIN}`;
  seeded.addresses.push(testRecipient, ADMIN_EMAIL);

  // ---------------------------------------------------------------- access control
  const unauthProvider = await get(null, "/api/admin/email/provider");
  check("Signed-out visitor cannot view provider configuration", unauthProvider.status === 401, `${unauthProvider.status}`);
  const employeeProvider = await get(employee.cookie, "/api/admin/email/provider");
  check("Ordinary employee cannot view provider configuration", employeeProvider.status === 403, `${employeeProvider.status}`);
  const employeeSave = await post(employee.cookie, "/api/admin/email/provider", { action: "save", api_key: KEY_A });
  check("Ordinary employee cannot save provider configuration", employeeSave.status === 403, `${employeeSave.status}`);
  const adminProvider = await get(otherAdmin.cookie, "/api/admin/email/provider");
  check("Non-master administrator cannot view provider configuration", adminProvider.status === 403, `${adminProvider.status}`);
  const adminSave = await post(otherAdmin.cookie, "/api/admin/email/provider", { action: "disconnect" });
  check("Non-master administrator cannot change provider configuration", adminSave.status === 403, `${adminSave.status}`);

  // ---------------------------------------------------------------- initial state
  const initial = await get(adminCookie, "/api/admin/email/provider");
  must("Master Admin can load provider configuration", initial.status === 200 && initial.data?.provider?.provider === "brevo", `${initial.status} ${JSON.stringify(initial.data).slice(0, 200)}`);
  check("Fresh configuration is not configured and not active", initial.data.provider.configured === false && initial.data.provider.active === false && initial.data.provider.apiKeyMasked === null);
  check("Fresh configuration is missing a key", initial.data.provider.status?.code === "configuration_missing");

  const smtpSave = await post(adminCookie, "/api/admin/email/provider", {
    action: "save",
    provider: "brevo",
    sender_name: SENDER_NAME,
    sender_email: SENDER_EMAIL,
    reply_to_email: SENDER_EMAIL,
    api_key: "xsmtpsib-qa-smtp-key-1234",
  });
  check(
    "Brevo SMTP key is rejected with a clear safe message",
    smtpSave.status === 400 && /SMTP key/i.test(String(smtpSave.data?.error ?? "")) && !String(smtpSave.data?.error ?? "").includes("xsmtpsib-qa-smtp-key-1234"),
    `${smtpSave.status} ${JSON.stringify(smtpSave.data).slice(0, 200)}`,
  );
  check("Brevo SMTP key is rejected before calling Brevo", mockState.accountCalls === 0 && (await getProviderRow()) === undefined);

  // ---------------------------------------------------------------- invalid key is rejected before activation
  const invalidInitial = await post(adminCookie, "/api/admin/email/provider", {
    action: "save",
    provider: "brevo",
    sender_name: SENDER_NAME,
    sender_email: SENDER_EMAIL,
    reply_to_email: SENDER_EMAIL,
    api_key: KEY_INVALID,
  });
  check("Invalid API key is rejected on save", invalidInitial.status === 400 && String(invalidInitial.data?.error ?? "").includes("Invalid API Key"), `${invalidInitial.status} ${JSON.stringify(invalidInitial.data).slice(0, 200)}`);
  check(
    "Invalid key error includes HTTP 401 and sanitized Brevo code without the key",
    String(invalidInitial.data?.error ?? "").includes("HTTP 401") &&
      String(invalidInitial.data?.error ?? "").includes("Key not found") &&
      !JSON.stringify(invalidInitial.data).includes(KEY_INVALID),
    JSON.stringify(invalidInitial.data).slice(0, 240),
  );
  check("Rejected first-time key does not create an active record", (await getProviderRow()) === undefined);

  mockState.accountOverride = { status: 401, body: { message: "Unauthorized IP address", code: "unauthorized" } };
  const ipSave = await post(adminCookie, "/api/admin/email/provider", {
    action: "save",
    provider: "brevo",
    sender_name: SENDER_NAME,
    sender_email: SENDER_EMAIL,
    reply_to_email: SENDER_EMAIL,
    api_key: KEY_B,
  });
  mockState.accountOverride = null;
  check(
    "Save reports Brevo IP restriction instead of Invalid API Key",
    ipSave.status === 400 &&
      String(ipSave.data?.error ?? "").includes("IP address") &&
      String(ipSave.data?.error ?? "").includes("HTTP 401") &&
      !String(ipSave.data?.error ?? "").includes("Invalid API Key") &&
      !JSON.stringify(ipSave.data).includes(KEY_B),
    `${ipSave.status} ${JSON.stringify(ipSave.data).slice(0, 240)}`,
  );

  mockState.accountOverride = {
    status: 403,
    body: { message: "Access denied for resource \"account\". The API key does not include the required permission.", code: "permission_denied" },
  };
  const permissionSave = await post(adminCookie, "/api/admin/email/provider", {
    action: "save",
    provider: "brevo",
    sender_name: SENDER_NAME,
    sender_email: SENDER_EMAIL,
    reply_to_email: SENDER_EMAIL,
    api_key: KEY_B,
  });
  mockState.accountOverride = null;
  check(
    "Save reports HTTP 403 permission denial separately",
    permissionSave.status === 400 &&
      String(permissionSave.data?.error ?? "").includes("HTTP 403") &&
      String(permissionSave.data?.error ?? "").toLowerCase().includes("permission") &&
      !String(permissionSave.data?.error ?? "").includes("Invalid API Key") &&
      !JSON.stringify(permissionSave.data).includes(KEY_B),
    `${permissionSave.status} ${JSON.stringify(permissionSave.data).slice(0, 240)}`,
  );
  check("Rejected IP and permission keys do not create an active record", (await getProviderRow()) === undefined);

  // ---------------------------------------------------------------- save encrypted key
  const save = await post(adminCookie, "/api/admin/email/provider", {
    action: "save",
    provider: "brevo",
    sender_name: SENDER_NAME,
    sender_email: SENDER_EMAIL,
    reply_to_email: SENDER_EMAIL,
    api_key: ` \n${KEY_A.slice(0, 12)}\r\n${KEY_A.slice(12)} \t `,
  });
  must(
    "Master Admin can save the Brevo API key and sender settings",
    save.status === 200 && save.data?.provider?.configured === true && save.data?.provider?.active === true,
    `${save.status} ${JSON.stringify(save.data).slice(0, 240)}`,
  );
  const rowA = await getProviderRow();
  must("Provider configuration row exists after save", Boolean(rowA?.encrypted_api_key));
  check("Stored credential is AES-256-GCM ciphertext, not plaintext", !String(rowA.encrypted_api_key).includes(KEY_A) && /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(String(rowA.encrypted_api_key)));
  check("Saved key is masked with its last four characters", save.data.provider.apiKeyMasked === "••••••••••••1111", save.data.provider.apiKeyMasked);
  check("Save response never returns the raw key or ciphertext", !JSON.stringify(save.data).includes(KEY_A) && !JSON.stringify(save.data).includes(rowA.encrypted_api_key));
  check("Configuration records who updated it and a version", rowA.configuration_version === 1 && rowA.updated_by_name === admin.name);
  check(
    "Account check uses GET /v3/account and sends the normalized api-key header",
    mockState.lastAccountMethod === "GET" && mockState.lastAccountPath === "/v3/account" && mockState.lastAccountKey === KEY_A,
    `${mockState.lastAccountMethod} ${mockState.lastAccountPath}`,
  );

  const reloaded = await get(adminCookie, "/api/admin/email/provider");
  check(
    "Provider GET response never exposes the key or ciphertext",
    reloaded.status === 200 &&
      !JSON.stringify(reloaded.data).includes(KEY_A) &&
      !JSON.stringify(reloaded.data).includes(rowA.encrypted_api_key) &&
      !("encrypted_api_key" in (reloaded.data?.provider ?? {})) &&
      reloaded.data.provider.apiKeyMasked === "••••••••••••1111",
    JSON.stringify(reloaded.data).slice(0, 200),
  );
  const masterPage = await get(adminCookie, "/settings/admin/email");
  check(
    "Master Admin Email & Communications page renders the Brevo configuration section",
    masterPage.status === 200 &&
      String(masterPage.data).includes("BREVO API CONFIGURATION") &&
      String(masterPage.data).includes("Email &amp; Communications") &&
      !String(masterPage.data).includes(KEY_A) &&
      !String(masterPage.data).includes(rowA.encrypted_api_key),
    `${masterPage.status}`,
  );
  const adminPage = await get(otherAdmin.cookie, "/settings/admin/email");
  check(
    "Non-master administrator page does not render Brevo configuration",
    adminPage.status === 200 && !String(adminPage.data).includes("BREVO API CONFIGURATION"),
    `${adminPage.status}`,
  );

  // ---------------------------------------------------------------- connection test + sender issue
  const connection = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  check(
    "Test Connection reports Connected for a valid key and active sender",
    connection.status === 200 && connection.data?.result?.code === "connected" && connection.data?.result?.label === "Connected" && connection.data?.provider?.status?.code === "connected",
    `${connection.status} ${JSON.stringify(connection.data).slice(0, 240)}`,
  );
  const connectedRow = await getProviderRow();
  check("Successful connection timestamp is stored", Boolean(connectedRow.last_successful_connection_at) && connectedRow.last_connection_status === "connected");
  check("Connection test does not change configuration version", connectedRow.configuration_version === 1);

  // Replacing with an invalid key must keep the previous working configuration.
  const invalidReplace = await post(adminCookie, "/api/admin/email/provider", {
    action: "save",
    provider: "brevo",
    sender_name: "Should Not Save",
    sender_email: "should-not-save@example.test",
    reply_to_email: "should-not-save@example.test",
    api_key: KEY_INVALID,
  });
  const rowAfterInvalid = await getProviderRow();
  check("Replacement key validation failure is rejected", invalidReplace.status === 400, `${invalidReplace.status}`);
  check(
    "Previous working configuration is preserved after invalid replacement",
    rowAfterInvalid.encrypted_api_key === rowA.encrypted_api_key &&
      rowAfterInvalid.sender_email === SENDER_EMAIL &&
      rowAfterInvalid.sender_name === SENDER_NAME &&
      rowAfterInvalid.is_active === true &&
      rowAfterInvalid.configuration_version === 1,
  );
  const stillConnected = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  check("Old working key still connects after rejected replacement", stillConnected.data?.result?.code === "connected", JSON.stringify(stillConnected.data).slice(0, 160));

  mockState.rejectAuth = true;
  const invalidConnection = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  mockState.rejectAuth = false;
  check(
    "Test Connection reports Invalid API Key when Brevo rejects the stored key",
    invalidConnection.status === 200 &&
      invalidConnection.data?.result?.code === "invalid_api_key" &&
      invalidConnection.data?.result?.label === "Invalid API Key" &&
      invalidConnection.data?.provider?.status?.code === "invalid_api_key",
    `${invalidConnection.status} ${JSON.stringify(invalidConnection.data).slice(0, 200)}`,
  );
  const recoveredConnection = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  check("Test Connection recovers after Brevo accepts the stored key again", recoveredConnection.data?.result?.code === "connected", JSON.stringify(recoveredConnection.data).slice(0, 160));

  mockState.accountOverride = { status: 401, body: { message: "Unauthorized IP address", code: "unauthorized" } };
  const ipConnection = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  mockState.accountOverride = null;
  check(
    "Test Connection reports IP restriction separately from invalid key",
    ipConnection.status === 200 &&
      ipConnection.data?.result?.code === "connection_failed" &&
      String(ipConnection.data?.result?.message ?? "").includes("IP address") &&
      String(ipConnection.data?.result?.message ?? "").includes("HTTP 401") &&
      ipConnection.data?.provider?.lastConnectionHttpStatus === 401 &&
      String(ipConnection.data?.provider?.lastConnectionDiagnostic ?? "").includes("IP address"),
    `${ipConnection.status} ${JSON.stringify(ipConnection.data).slice(0, 260)}`,
  );
  const ipRow = await getProviderRow();
  check("IP restriction diagnostic is stored safely", ipRow.last_connection_http_status === 401 && String(ipRow.last_connection_diagnostic ?? "").includes("IP address") && !String(ipRow.last_connection_diagnostic ?? "").includes(KEY_A));
  const ipPage = await get(adminCookie, "/settings/admin/email");
  check(
    "Master Admin page displays the safe connection diagnostic",
    ipPage.status === 200 &&
      String(ipPage.data).includes("Last Brevo HTTP Status") &&
      String(ipPage.data).includes("Last connection diagnostic") &&
      String(ipPage.data).includes("IP address") &&
      !String(ipPage.data).includes(KEY_A) &&
      !String(ipPage.data).includes(rowA.encrypted_api_key),
    `${ipPage.status}`,
  );

  mockState.accountOverride = {
    status: 403,
    body: { message: "Access denied for resource \"account\". The API key does not include the required permission.", code: "permission_denied" },
  };
  const permissionConnection = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  mockState.accountOverride = null;
  check(
    "Test Connection reports permission denial with HTTP 403",
    permissionConnection.status === 200 &&
      permissionConnection.data?.result?.code === "connection_failed" &&
      String(permissionConnection.data?.result?.message ?? "").includes("permission") &&
      String(permissionConnection.data?.result?.message ?? "").includes("HTTP 403") &&
      permissionConnection.data?.provider?.lastConnectionHttpStatus === 403 &&
      String(permissionConnection.data?.provider?.lastConnectionDiagnostic ?? "").includes("permission"),
    `${permissionConnection.status} ${JSON.stringify(permissionConnection.data).slice(0, 260)}`,
  );

  mockState.networkFailure = true;
  const networkConnection = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  mockState.networkFailure = false;
  check(
    "Test Connection reports network failure separately",
    networkConnection.status === 200 &&
      networkConnection.data?.result?.code === "connection_failed" &&
      String(networkConnection.data?.result?.message ?? "").includes("Could not reach Brevo") &&
      networkConnection.data?.provider?.lastConnectionHttpStatus === null &&
      String(networkConnection.data?.provider?.lastConnectionDiagnostic ?? "").includes("Could not reach Brevo"),
    `${networkConnection.status} ${JSON.stringify(networkConnection.data).slice(0, 260)}`,
  );

  const preTamperRow = await getProviderRow();
  await pool.query("UPDATE email_provider_config SET encrypted_api_key = 'v1.invalid.invalid.invalid' WHERE provider = 'brevo'");
  const encryptionConnection = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  await pool.query(
    `UPDATE email_provider_config
        SET encrypted_api_key = $1, last_connection_status = $2, last_connection_http_status = $3, last_connection_diagnostic = $4
      WHERE provider = 'brevo'`,
    [preTamperRow.encrypted_api_key, preTamperRow.last_connection_status, preTamperRow.last_connection_http_status, preTamperRow.last_connection_diagnostic],
  );
  check(
    "Test Connection reports internal decryption failure without HTTP status",
    encryptionConnection.status === 200 &&
      encryptionConnection.data?.result?.code === "configuration_missing" &&
      String(encryptionConnection.data?.result?.message ?? "").includes("cannot be decrypted") &&
      encryptionConnection.data?.provider?.lastConnectionHttpStatus === null &&
      String(encryptionConnection.data?.provider?.lastConnectionDiagnostic ?? "").includes("cannot be decrypted") &&
      !JSON.stringify(encryptionConnection.data).includes("v1.invalid.invalid"),
    `${encryptionConnection.status} ${JSON.stringify(encryptionConnection.data).slice(0, 260)}`,
  );
  const encryptionRecovery = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  check("Provider recovers after the stored credential is readable again", encryptionRecovery.data?.result?.code === "connected", JSON.stringify(encryptionRecovery.data).slice(0, 160));

  const senderIssueSave = await post(adminCookie, "/api/admin/email/provider", {
    action: "save",
    provider: "brevo",
    sender_name: SENDER_NAME,
    sender_email: "missing-sender@vipmotors.test",
    reply_to_email: SENDER_EMAIL,
  });
  check("Sender settings can be saved without replacing the key", senderIssueSave.status === 200 && senderIssueSave.data?.provider?.configured === true);
  const senderIssue = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  check(
    "Test Connection reports Sender Configuration Issue for an inactive or missing sender",
    senderIssue.status === 200 && senderIssue.data?.result?.code === "sender_configuration_issue" && senderIssue.data?.result?.label === "Sender Configuration Issue",
    `${senderIssue.status} ${JSON.stringify(senderIssue.data).slice(0, 200)}`,
  );
  const restoreSender = await post(adminCookie, "/api/admin/email/provider", {
    action: "save",
    provider: "brevo",
    sender_name: SENDER_NAME,
    sender_email: SENDER_EMAIL,
    reply_to_email: SENDER_EMAIL,
  });
  must("Sender configuration can be restored", restoreSender.status === 200 && restoreSender.data?.provider?.senderEmail === SENDER_EMAIL, `${restoreSender.status}`);
  const restoreConnection = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  must("Restored sender connects successfully", restoreConnection.data?.result?.code === "connected", JSON.stringify(restoreConnection.data).slice(0, 160));

  // ---------------------------------------------------------------- test email accepted and rejected
  mockState.lastSendPayload = null;
  const testEmail = await post(adminCookie, "/api/admin/email/provider", { action: "test_email", to: testRecipient });
  must(
    "Test email is accepted by Brevo and reported as sent",
    testEmail.status === 201 && testEmail.data?.result?.status === "sent" && Boolean(testEmail.data?.result?.deliveryId),
    `${testEmail.status} ${JSON.stringify(testEmail.data).slice(0, 240)}`,
  );
  const deliveryId = testEmail.data.result.deliveryId;
  seeded.deliveryIds.push(deliveryId);
  const delivery = await one("SELECT id, status, provider, provider_message_id, sent_at, delivered_at, payload, failure_reason FROM email_deliveries WHERE id = $1", [deliveryId]);
  check(
    "Test email delivery log records provider acceptance as sent",
    delivery?.status === "sent" && delivery?.provider === "brevo" && Boolean(delivery?.provider_message_id) && Boolean(delivery?.sent_at) && delivery?.delivered_at === null,
    JSON.stringify(delivery).slice(0, 220),
  );
  check("Test email uses the branded provider test template", String(mockState.lastSendPayload?.subject ?? "").includes("email configuration test") && String(mockState.lastSendPayload?.htmlContent ?? "").includes("VIP MOTORS"));
  check(
    "Test email payload uses configured sender and omits reply-to equal to sender",
    mockState.lastSendPayload?.sender?.name === SENDER_NAME &&
      mockState.lastSendPayload?.sender?.email === SENDER_EMAIL &&
      !("replyTo" in (mockState.lastSendPayload ?? {})),
    JSON.stringify(mockState.lastSendPayload?.sender ?? {}),
  );
  const afterTestEmail = await getProviderRow();
  check("Last successful test email timestamp is stored", Boolean(afterTestEmail.last_successful_test_email_at) && testEmail.data.provider.lastSuccessfulTestEmailAt);
  check("Provider status shows last successful email", Boolean(testEmail.data.provider.lastSuccessfulEmailAt));
  check("Test email response never returns the API key or ciphertext", !JSON.stringify(testEmail.data).includes(KEY_A) && !JSON.stringify(testEmail.data).includes(afterTestEmail.encrypted_api_key));

  const lastTestBeforeFailure = (await getProviderRow()).last_successful_test_email_at;
  mockState.rejectNextSend = true;
  const failedTest = await post(adminCookie, "/api/admin/email/provider", { action: "test_email", to: testRecipient });
  check("Rejected test email is not reported as successful", failedTest.status === 502 && String(failedTest.data?.error ?? "").includes("did not accept"), `${failedTest.status} ${JSON.stringify(failedTest.data).slice(0, 200)}`);
  const failedDelivery = await one(
    "SELECT id, status, provider_message_id, failure_reason FROM email_deliveries WHERE to_email = $1 ORDER BY created_at DESC LIMIT 1",
    [testRecipient],
  );
  if (failedDelivery?.id) seeded.deliveryIds.push(failedDelivery.id);
  check("Rejected test email is recorded as failed without raw provider errors", failedDelivery?.id && !failedDelivery.provider_message_id && failedDelivery.status === "failed" && !String(failedDelivery.failure_reason ?? "").includes("Invalid sender"));
  const lastTestAfterFailure = (await getProviderRow()).last_successful_test_email_at;
  check(
    "Failed test email does not update last successful test email",
    new Date(lastTestAfterFailure).getTime() === new Date(lastTestBeforeFailure).getTime(),
    `${lastTestBeforeFailure} -> ${lastTestAfterFailure}`,
  );

  // ---------------------------------------------------------------- existing templates and logs
  const emailAdmin = await get(adminCookie, "/api/admin/email");
  const templates = emailAdmin.data?.templates ?? [];
  check("Email administration still loads templates and logs", emailAdmin.status === 200 && templates.some((template) => template.type === "password_reset") && templates.some((template) => template.type === "provider_test_email"));
  check("Delivery logs still include the test email without payload", (emailAdmin.data?.deliveries ?? []).some((item) => item.id === deliveryId) && (emailAdmin.data?.deliveries ?? []).every((item) => !("payload" in item)));

  // ---------------------------------------------------------------- update API key safely
  const versionBeforeKeyUpdate = (await getProviderRow()).configuration_version;
  const invalidKeyUpdate = await post(adminCookie, "/api/admin/email/provider", {
    action: "update_key",
    provider: "brevo",
    sender_name: SENDER_NAME,
    sender_email: SENDER_EMAIL,
    reply_to_email: SENDER_EMAIL,
    api_key: KEY_INVALID,
  });
  check("Update API Key rejects an invalid key", invalidKeyUpdate.status === 400, `${invalidKeyUpdate.status}`);
  const rowAfterInvalidUpdate = await getProviderRow();
  check("Invalid key update preserves ciphertext, version and active state", rowAfterInvalidUpdate.encrypted_api_key === rowA.encrypted_api_key && rowAfterInvalidUpdate.configuration_version === versionBeforeKeyUpdate && rowAfterInvalidUpdate.is_active === true);

  const keyUpdate = await post(adminCookie, "/api/admin/email/provider", {
    action: "update_key",
    provider: "brevo",
    sender_name: SENDER_NAME,
    sender_email: SENDER_EMAIL,
    reply_to_email: SENDER_EMAIL,
    api_key: KEY_B,
  });
  must("Update API Key validates and saves a new key", keyUpdate.status === 200 && keyUpdate.data?.provider?.configured === true && keyUpdate.data?.provider?.active === true, `${keyUpdate.status} ${JSON.stringify(keyUpdate.data).slice(0, 240)}`);
  const rowB = await getProviderRow();
  check("Updated key uses a new ciphertext", rowB.encrypted_api_key !== rowA.encrypted_api_key && rowB.encrypted_api_key !== KEY_B && !String(rowB.encrypted_api_key).includes(KEY_B));
  check("Updated key mask reflects the new last four characters", keyUpdate.data.provider.apiKeyMasked === "••••••••••••2222", keyUpdate.data.provider.apiKeyMasked);
  check("Configuration version increments after key update", rowB.configuration_version === versionBeforeKeyUpdate + 1);
  check("Update response never returns the new key or ciphertext", !JSON.stringify(keyUpdate.data).includes(KEY_B) && !JSON.stringify(keyUpdate.data).includes(rowB.encrypted_api_key));
  const connectionB = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  check("New API key connects successfully", connectionB.data?.result?.code === "connected", JSON.stringify(connectionB.data).slice(0, 160));

  // ---------------------------------------------------------------- disconnect, preserve and stop delivery
  const templatesBeforeDisconnect = await one("SELECT COUNT(*)::int AS count FROM email_templates");
  const deliveriesBeforeDisconnect = await one("SELECT COUNT(*)::int AS count FROM email_deliveries");
  const disconnect = await post(adminCookie, "/api/admin/email/provider", { action: "disconnect" });
  check(
    "Disconnect Provider marks Brevo disconnected",
    disconnect.status === 200 && disconnect.data?.provider?.active === false && disconnect.data?.provider?.status?.code === "disconnected",
    `${disconnect.status} ${JSON.stringify(disconnect.data).slice(0, 200)}`,
  );
  const rowDisconnected = await getProviderRow();
  check("Disconnect preserves the encrypted credential and increments version", rowDisconnected.is_active === false && rowDisconnected.encrypted_api_key === rowB.encrypted_api_key && rowDisconnected.configuration_version === rowB.configuration_version + 1 && Boolean(rowDisconnected.disconnected_at));
  check("Disconnect preserves templates and delivery history", (await one("SELECT COUNT(*)::int AS count FROM email_templates")).count === templatesBeforeDisconnect.count && (await one("SELECT COUNT(*)::int AS count FROM email_deliveries")).count === deliveriesBeforeDisconnect.count && (await one("SELECT COUNT(*)::int AS count FROM email_deliveries WHERE id = $1", [deliveryId])).count === 1);
  const disconnectedTest = await post(adminCookie, "/api/admin/email/provider", { action: "test_email", to: testRecipient });
  check("Disconnected provider refuses provider test email", disconnectedTest.status === 409, `${disconnectedTest.status}`);
  const disconnectedConnection = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  check("Test Connection reports Disconnected while provider is off", disconnectedConnection.data?.result?.code === "disconnected", JSON.stringify(disconnectedConnection.data).slice(0, 160));
  const queuedGeneric = await post(adminCookie, "/api/admin/email/test", { to: ADMIN_EMAIL });
  const queuedRow = await one(
    "SELECT id, status, provider FROM email_deliveries WHERE to_email = $1 AND created_at >= $2::timestamptz ORDER BY created_at DESC LIMIT 1",
    [ADMIN_EMAIL, startedAt],
  );
  if (queuedRow?.id) seeded.deliveryIds.push(queuedRow.id);
  check(
    "Disconnected provider stops new email delivery and keeps the message queued",
    queuedGeneric.status === 201 && queuedGeneric.data?.result?.status === "queued" && queuedRow?.status === "queued" && queuedRow?.provider === null,
    `${queuedGeneric.status} ${JSON.stringify(queuedGeneric.data).slice(0, 200)}`,
  );
  const overviewDisconnected = await get(adminCookie, "/api/admin/email");
  check("Email overview reports the disconnected provider", overviewDisconnected.data?.overview?.config?.provider === "brevo" && overviewDisconnected.data?.overview?.config?.providerDisconnected === true && overviewDisconnected.data?.overview?.providerStatus?.label === "Disconnected");

  // ---------------------------------------------------------------- reconnect
  const reconnect = await post(adminCookie, "/api/admin/email/provider", {
    action: "update_key",
    provider: "brevo",
    sender_name: SENDER_NAME,
    sender_email: SENDER_EMAIL,
    reply_to_email: SENDER_EMAIL,
    api_key: KEY_C,
  });
  check("Update API Key reconnects a disconnected provider", reconnect.status === 200 && reconnect.data?.provider?.active === true && reconnect.data?.provider?.configured === true && reconnect.data?.provider?.apiKeyMasked === "••••••••••••3333", `${reconnect.status}`);
  const reconnectTest = await post(adminCookie, "/api/admin/email/provider", { action: "test_connection" });
  check("Reconnected provider passes Test Connection", reconnectTest.data?.result?.code === "connected", JSON.stringify(reconnectTest.data).slice(0, 160));

  // ---------------------------------------------------------------- secrets never leak
  const finalProvider = await get(adminCookie, "/api/admin/email/provider");
  const finalEmails = await get(adminCookie, "/api/admin/email");
  const health = await get(adminCookie, "/api/admin/system-health");
  const ciphertexts = [rowA.encrypted_api_key, rowB.encrypted_api_key, reconnect.data.provider ? (await getProviderRow()).encrypted_api_key : null].filter(Boolean);
  const leakedValues = [KEY_A, KEY_B, KEY_C, KEY_INVALID, ...ciphertexts];
  const aggregated = JSON.stringify([finalProvider.data, finalEmails.data, health.data]);
  check(
    "Provider, email and health responses never expose keys or ciphertext",
    leakedValues.every((value) => !aggregated.includes(value)),
  );

  // ---------------------------------------------------------------- audit trail
  const auditRows = await rows(
    "SELECT event_type, actor_id, details, created_at FROM audit_log WHERE event_type LIKE 'email_provider.%' AND created_at >= $1::timestamptz ORDER BY created_at",
    [startedAt],
  );
  check(
    "Configuration changes are audited with actor and time",
    auditRows.some((event) => event.event_type === "email_provider.api_key_updated" && event.actor_id === admin.id && Boolean(event.created_at)) &&
      auditRows.some((event) => event.event_type === "email_provider.disconnected" && event.actor_id === admin.id) &&
      auditRows.some((event) => event.event_type === "email_provider.test_email_sent" && event.actor_id === admin.id),
    JSON.stringify(auditRows.map((event) => event.event_type)),
  );
  const auditRaw = JSON.stringify(auditRows);
  check("Audit log never contains API keys or ciphertext", leakedValues.every((value) => !auditRaw.includes(value)));

  // ---------------------------------------------------------------- cleanup + baseline
  await cleanup();
  const restoredRow = await getProviderRow();
  const snapshotMatches = providerSnapshot
    ? restoredRow && restoredRow.encrypted_api_key === providerSnapshot.encrypted_api_key && restoredRow.configuration_version === providerSnapshot.configuration_version
    : restoredRow === undefined;
  check("Test provider configuration is restored after cleanup", snapshotMatches);
  check("No test provider audit rows remain after cleanup", (await one("SELECT COUNT(*)::int AS count FROM audit_log WHERE event_type LIKE 'email_provider.%' AND created_at >= $1::timestamptz", [startedAt])).count === 0);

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
    console.error("QA Brevo provider failed:", error.message);
    await cleanup().catch(() => undefined);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => undefined);
    if (mockServer.listening) await new Promise((resolve) => mockServer.close(resolve));
  });
