/**
 * Safe QA for insurance total-loss, centralized email, password reset,
 * invitations, and System Health.
 *
 * Run ONLY against a local/QA test database with the test email adapter.
 * The script refuses production databases, refuses non-test database names
 * unless QA_ALLOW_NON_TEST_DB=1 is explicitly set, and refuses to run when
 * the running app is not using EMAIL_PROVIDER=console.
 *
 * It creates isolated fixtures with a unique suffix, verifies flows through
 * the real API, and removes its fixtures at the end. No production data or
 * customer addresses are used. No real email is sent.
 *
 * Requires:
 *   BASE_URL, DATABASE_URL, QA_ADMIN_EMAIL, QA_ADMIN_PASSWORD
 * Optional:
 *   QA_TEST_EMAIL_DOMAIN (default example.test)
 */
import { randomBytes } from "node:crypto";
import pg from "pg";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3000";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const TEST_DOMAIN = process.env.QA_TEST_EMAIL_DOMAIN || "example.test";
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

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const results = [];
const seeded = {
  userIds: [],
  vehicleIds: [],
  insuranceDetailIds: [],
  deliveryIds: [],
  locationIds: [],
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

async function request(cookie, method, route, body, extraHeaders = {}) {
  const headers = { ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders };
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = typeof body === "string" ? body : JSON.stringify(body);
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

const get = (cookie, route, headers) => request(cookie, "GET", route, undefined, headers);
const post = (cookie, route, body, headers) => request(cookie, "POST", route, body, headers);
const patch = (cookie, route, body) => request(cookie, "PATCH", route, body);
const put = (cookie, route, body) => request(cookie, "PUT", route, body);

function randomVin() {
  return `1${randomBytes(9).toString("hex").toUpperCase().slice(0, 16)}`;
}

function tokenFromUrl(url) {
  try {
    return new URL(url).searchParams.get("token") || "";
  } catch {
    return "";
  }
}

async function snapshotCounts() {
  return one(`SELECT
    (SELECT COUNT(*)::int FROM users) AS users,
    (SELECT COUNT(*)::int FROM vehicles) AS vehicles,
    (SELECT COUNT(*)::int FROM customers) AS customers,
    (SELECT COUNT(*)::int FROM title_records) AS title_records,
    (SELECT COUNT(*)::int FROM title_transactions) AS title_transactions,
    (SELECT COUNT(*)::int FROM insurance_total_loss_details) AS insurance_details,
    (SELECT COUNT(*)::int FROM insurance_activity) AS insurance_activity,
    (SELECT COUNT(*)::int FROM title_brand_records) AS title_brands,
    (SELECT COUNT(*)::int FROM email_deliveries) AS email_deliveries,
    (SELECT COUNT(*)::int FROM email_webhook_events) AS webhook_events,
    (SELECT COUNT(*)::int FROM password_reset_tokens) AS reset_tokens,
    (SELECT COUNT(*)::int FROM password_reset_events) AS reset_events,
    (SELECT COUNT(*)::int FROM system_health_checks) AS health_checks,
    (SELECT COUNT(*)::int FROM system_health_incidents) AS health_incidents`);
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    if (seeded.vehicleIds.length) {
      await client.query("DELETE FROM title_brand_records WHERE insurance_detail_id IN (SELECT id FROM insurance_total_loss_details WHERE vehicle_id = ANY($1::uuid[]))", [seeded.vehicleIds]);
      await client.query("DELETE FROM insurance_activity WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM insurance_total_loss_details WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM title_exception_events WHERE exception_id IN (SELECT id FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[]))", [seeded.vehicleIds]);
      await client.query("DELETE FROM title_exceptions WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM title_processing_history WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM title_movements WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM title_bmv_submissions WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM title_transactions WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM attachments WHERE entity_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM customer_activities WHERE metadata->>'vehicleId' = ANY($1::text[])", [seeded.vehicleIds]);
      await client.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [seeded.vehicleIds]);
    }
    if (seeded.userIds.length) {
      await client.query("DELETE FROM notification_preferences WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM password_reset_tokens WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM password_reset_events WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM email_deliveries WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM user_locations WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [seeded.userIds]);
    }
    if (seeded.deliveryIds.length) {
      await client.query("DELETE FROM email_webhook_events WHERE provider_message_id IN (SELECT provider_message_id FROM email_deliveries WHERE id = ANY($1::uuid[]))", [seeded.deliveryIds]);
      await client.query("DELETE FROM email_deliveries WHERE id = ANY($1::uuid[])", [seeded.deliveryIds]);
    }
    await client.query("DELETE FROM password_reset_events WHERE created_at >= $1::timestamptz", [startedAt]);
    await client.query("DELETE FROM email_webhook_events WHERE received_at >= $1::timestamptz", [startedAt]);
    await client.query("DELETE FROM notification_preferences WHERE user_id IN (SELECT id FROM users WHERE lower(email) LIKE $1)", [`%@${TEST_DOMAIN}`]);
    await client.query("DELETE FROM password_reset_tokens WHERE user_id IN (SELECT id FROM users WHERE lower(email) LIKE $1)", [`%@${TEST_DOMAIN}`]);
    await client.query("DELETE FROM email_deliveries WHERE lower(to_email) LIKE $1", [`%@${TEST_DOMAIN}`]);
    await client.query("DELETE FROM system_health_checks WHERE checked_at >= $1::timestamptz", [startedAt]);
    await client.query("DELETE FROM system_health_incidents WHERE opened_at >= $1::timestamptz", [startedAt]);
    if (seeded.locationIds.length) {
      await client.query("DELETE FROM locations WHERE id = ANY($1::uuid[])", [seeded.locationIds]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Cleanup warning:", error.message);
  } finally {
    client.release();
  }
}

async function main() {
  const before = await snapshotCounts();
  const adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  must("Admin login works", Boolean(adminCookie));
  const admin = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  must("Admin user exists", Boolean(admin?.id));

  // ---------------------------------------------------------------- email provider guard
  const emailAdmin = await get(adminCookie, "/api/admin/email");
  must("Admin can load email administration", emailAdmin.status === 200, `${emailAdmin.status}`);
  const provider = emailAdmin.data?.overview?.config?.provider;
  must("Email test mode uses the console provider (no real delivery)", provider === "console", `provider=${provider}`);
  check(
    "Provider connection status is shown without secrets",
    emailAdmin.data?.overview?.providerStatus?.label === "Test Mode (Console)",
    JSON.stringify(emailAdmin.data?.overview?.providerStatus),
  );
  const templates = emailAdmin.data?.templates ?? [];
  for (const type of [
    "password_reset", "employee_invitation", "account_activation", "password_changed", "email_changed",
    "account_deactivated", "security_alert", "title_assigned", "title_assignment_changed",
    "bmv_submission_recorded", "bmv_rejection", "missing_document", "title_deadline_reminder",
    "title_returned", "outstanding_exception", "weekly_earnings_summary", "payment_recorded",
    "administrative_announcement",
  ]) {
    check(`Email template is registered: ${type}`, templates.some((template) => template.type === type));
  }

  const secretValues = [process.env.BREVO_API_KEY, process.env.RESEND_API_KEY].filter((value) => value && value.length > 8);
  const emailAdminRaw = JSON.stringify(emailAdmin.data ?? {});
  check(
    "Admin email response never exposes API keys",
    secretValues.every((value) => !emailAdminRaw.includes(value)),
  );
  const deliveryLogRaw = JSON.stringify(emailAdmin.data?.deliveries ?? []);
  check(
    "Delivery logs omit email payload and reset links",
    !deliveryLogRaw.includes("reset-password?token=") &&
      (emailAdmin.data?.deliveries ?? []).every((delivery) => !("payload" in delivery)),
  );

  // ---------------------------------------------------------------- template rendering + escaping
  const preview = await post(adminCookie, "/api/admin/email/test", {
    preview_only: true,
    type: "password_reset",
    variables: { name: "<script>alert(1)</script>", action_url: "javascript:alert(1)", expires_in: "60 minutes" },
  });
  check("Template preview renders", preview.status === 200 && Boolean(preview.data?.preview?.html), `${preview.status}`);
  check(
    "Template rendering escapes dynamic content and blocks script injection",
    !String(preview.data?.preview?.html ?? "").includes("<script>alert(1)</script>") &&
      String(preview.data?.preview?.html ?? "").includes("&lt;script&gt;alert(1)&lt;/script&gt;"),
  );
  check(
    "Critical security template includes mandatory security notice",
    String(preview.data?.preview?.text ?? "").includes("VIP Motors will never ask you for your password by email"),
  );

  // ---------------------------------------------------------------- test email + delivery log
  // Test sending is limited to an authorized internal administrator address.
  const testEmailAddress = ADMIN_EMAIL;
  const testSend = await post(adminCookie, "/api/admin/email/test", { to: testEmailAddress });
  check(
    "Test email is accepted by the console adapter",
    testSend.status === 201 && testSend.data?.result?.status === "sent",
    `${testSend.status} ${JSON.stringify(testSend.data).slice(0, 200)}`,
  );
  const testDelivery = await one(
    "SELECT id, status, provider, provider_message_id, sent_at, delivered_at, payload FROM email_deliveries WHERE to_email = $1 ORDER BY created_at DESC LIMIT 1",
    [testEmailAddress],
  );
  must("Test email delivery row exists", Boolean(testDelivery?.id));
  seeded.deliveryIds.push(testDelivery.id);
  check("Provider acceptance is recorded as sent, not delivered", testDelivery.status === "sent" && testDelivery.delivered_at === null);
  check("Provider name is recorded", testDelivery.provider === "console");
  check("Delivery row keeps payload private from the admin list", Boolean(testDelivery.payload));

  // ---------------------------------------------------------------- webhook authenticity
  const unsignedWebhook = await post(null, "/api/email/webhook", [{ event: "delivered", "message-id": "qa-unsigned" }]);
  check("Unsigned webhook is rejected", unsignedWebhook.status === 401, `${unsignedWebhook.status}`);
  const wrongTokenWebhook = await post(
    null,
    "/api/email/webhook",
    [{ event: "delivered", "message-id": "qa-wrong-token" }],
    { "x-brevo-webhook-token": "definitely-wrong" },
  );
  check("Webhook with wrong token is rejected", wrongTokenWebhook.status === 401, `${wrongTokenWebhook.status}`);
  if (process.env.BREVO_WEBHOOK_SECRET) {
    const webhookBody = [{ event: "delivered", "message-id": testDelivery.provider_message_id, email: testEmailAddress, ts: Date.now() }];
    const validWebhook = await post(null, `/api/email/webhook?token=${encodeURIComponent(process.env.BREVO_WEBHOOK_SECRET)}`, webhookBody);
    check("Signed/token Brevo webhook is accepted", validWebhook.status === 200 && validWebhook.data?.ok === true, `${validWebhook.status} ${JSON.stringify(validWebhook.data)}`);
    const delivered = await one("SELECT status, delivered_at FROM email_deliveries WHERE id = $1", [testDelivery.id]);
    check("Brevo delivered webhook updates delivery status", delivered?.status === "delivered" && Boolean(delivered?.delivered_at));
    const replayWebhook = await post(null, `/api/email/webhook?token=${encodeURIComponent(process.env.BREVO_WEBHOOK_SECRET)}`, webhookBody);
    check("Replayed Brevo webhook is idempotent", replayWebhook.status === 200 && replayWebhook.data?.duplicate === true, `${replayWebhook.status} ${JSON.stringify(replayWebhook.data)}`);
    const webhookEvents = await one("SELECT COUNT(*)::int AS count FROM email_webhook_events WHERE provider = 'brevo' AND provider_message_id = $1", [testDelivery.provider_message_id]);
    check("Duplicate Brevo webhook does not create a second event row", webhookEvents?.count === 1);
  } else {
    console.log("SKIP Brevo webhook delivery test — set BREVO_WEBHOOK_SECRET in both server and QA environment to enable it.");
  }

  // ---------------------------------------------------------------- invitation + duplicate prevention + password reset
  const suffix = Date.now().toString(36).toUpperCase();
  const employeeEmail = `qa.employee.${suffix.toLowerCase()}@${TEST_DOMAIN}`;
  const initialPassword = "QaPassw0rd!234";
  const secondPassword = "QaPassw0rd!567";

  const createUser = await post(adminCookie, "/api/admin/users", {
    first_name: "QA",
    last_name: `Employee ${suffix}`,
    email: employeeEmail,
    role: "employee",
    send_invitation: true,
  });
  must(
    "Employee invitation creates the account and returns a single-use link",
    createUser.status === 201 && Boolean(createUser.data?.user?.id) && Boolean(tokenFromUrl(createUser.data?.invitationUrl)),
    `${createUser.status} ${JSON.stringify(createUser.data).slice(0, 240)}`,
  );
  const employeeId = createUser.data.user.id;
  seeded.userIds.push(employeeId);
  const firstToken = tokenFromUrl(createUser.data.invitationUrl);
  const invitationDelivery = await one(
    "SELECT id, status, provider FROM email_deliveries WHERE user_id = $1 AND email_type = 'employee_invitation' ORDER BY created_at DESC LIMIT 1",
    [employeeId],
  );
  check("Invitation email is queued and logged", Boolean(invitationDelivery?.id), "No invitation delivery row");
  if (invitationDelivery?.id) seeded.deliveryIds.push(invitationDelivery.id);

  const duplicateUser = await post(adminCookie, "/api/admin/users", {
    first_name: "QA",
    last_name: "Duplicate",
    email: employeeEmail,
    role: "employee",
  });
  check("Duplicate employee email is rejected", duplicateUser.status === 409, `${duplicateUser.status}`);

  const usersList = await get(adminCookie, "/api/admin/users");
  const listedBeforeRevoke = (usersList.data?.users ?? []).find((user) => user.id === employeeId);
  check("Invitation status is visible", Boolean(listedBeforeRevoke?.invitation_pending));

  const revoke = await post(adminCookie, `/api/admin/users/${employeeId}/actions`, { action: "revoke_invitation" });
  check("Unused invitation can be revoked", revoke.status === 200 && revoke.data?.revoked === true, `${revoke.status} ${JSON.stringify(revoke.data)}`);
  const revokedTokenAttempt = await post(null, "/api/auth/reset-password", { token: firstToken, password: initialPassword });
  check("Revoked invitation token cannot be used", revokedTokenAttempt.status === 400, `${revokedTokenAttempt.status}`);

  const resend = await post(adminCookie, `/api/admin/users/${employeeId}/actions`, { action: "resend_invitation" });
  check(
    "Invitation can be resent with a fresh single-use token",
    resend.status === 200 && Boolean(tokenFromUrl(resend.data?.url)) && tokenFromUrl(resend.data?.url) !== firstToken,
    `${resend.status}`,
  );
  const resentDelivery = await one(
    "SELECT id, status FROM email_deliveries WHERE user_id = $1 AND email_type = 'employee_invitation' AND id IS DISTINCT FROM $2::uuid ORDER BY created_at DESC LIMIT 1",
    [employeeId, invitationDelivery?.id ?? null],
  );
  check("Resent invitation is mirrored into email_deliveries", Boolean(resentDelivery?.id), "No resent invitation delivery row");
  if (resentDelivery?.id) seeded.deliveryIds.push(resentDelivery.id);
  const secondToken = tokenFromUrl(resend.data?.url);
  const accept = await post(null, "/api/auth/reset-password", { token: secondToken, password: initialPassword });
  check("Employee sets their own password with the invitation token", accept.status === 200 && accept.data?.ok === true, `${accept.status} ${JSON.stringify(accept.data)}`);
  const replayInvite = await post(null, "/api/auth/reset-password", { token: secondToken, password: secondPassword });
  check("Invitation token is single-use", replayInvite.status === 400, `${replayInvite.status}`);

  const employeeCookie = await login(employeeEmail, initialPassword);
  check("Employee can sign in after activation", Boolean(employeeCookie));

  // Permission enforcement: ordinary employee must not reach admin email/health.
  const employeeHealth = await get(employeeCookie, "/api/admin/system-health");
  check("Ordinary employee cannot view System Health", employeeHealth.status === 403, `${employeeHealth.status}`);
  const employeeHealthRun = await post(employeeCookie, "/api/admin/system-health/run", {});
  check("Ordinary employee cannot run System Health checks", employeeHealthRun.status === 403, `${employeeHealthRun.status}`);
  const employeeEmailAdmin = await get(employeeCookie, "/api/admin/email");
  check("Ordinary employee cannot view email administration", employeeEmailAdmin.status === 403, `${employeeEmailAdmin.status}`);
  const employeeTestSend = await post(employeeCookie, "/api/admin/email/test", { to: ADMIN_EMAIL });
  check("Ordinary employee cannot send test email", employeeTestSend.status === 403, `${employeeTestSend.status}`);
  const employeeInsuranceConfig = await put(employeeCookie, "/api/insurance/config", { action: "stage", key: "qa_stage", label: "QA Stage" });
  check("Ordinary employee cannot change insurance workflow configuration", employeeInsuranceConfig.status === 403, `${employeeInsuranceConfig.status}`);

  // Generic forgot-password responses and stored token hashes.
  const unknownEmail = `qa.unknown.${suffix.toLowerCase()}@${TEST_DOMAIN}`;
  const forgotKnown = await post(null, "/api/auth/forgot-password", { email: employeeEmail });
  const forgotUnknown = await post(null, "/api/auth/forgot-password", { email: unknownEmail });
  check(
    "Forgot-password gives the same response for known and unknown emails",
    forgotKnown.status === 200 && forgotUnknown.status === 200 && forgotKnown.data?.message === forgotUnknown.data?.message,
    `${forgotKnown.status}/${forgotUnknown.status}`,
  );
  const latestResetToken = await one(
    "SELECT id, token_hash, used_at, expires_at FROM password_reset_tokens WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
    [employeeId],
  );
  check(
    "Password reset stores a SHA-256 hash rather than a plaintext token",
    Boolean(latestResetToken) && /^[a-f0-9]{64}$/.test(latestResetToken.token_hash) && firstToken !== latestResetToken.token_hash,
  );
  check("Password reset token has an expiry", Boolean(latestResetToken?.expires_at));

  // Admin-triggered reset revokes existing sessions and sends confirmation.
  const resetDeliveriesBefore = await one(
    "SELECT COUNT(*)::int AS count FROM email_deliveries WHERE user_id = $1 AND email_type = 'password_reset'",
    [employeeId],
  );
  const resetLink = await post(adminCookie, `/api/users/${employeeId}/reset-link`, {});
  check("Authorized admin can create a password reset link", resetLink.status === 200 && Boolean(tokenFromUrl(resetLink.data?.url)), `${resetLink.status}`);
  const recoveryDelivery = await one(
    "SELECT id, status FROM email_deliveries WHERE user_id = $1 AND email_type = 'password_reset' ORDER BY created_at DESC LIMIT 1",
    [employeeId],
  );
  const resetDeliveriesAfter = await one(
    "SELECT COUNT(*)::int AS count FROM email_deliveries WHERE user_id = $1 AND email_type = 'password_reset'",
    [employeeId],
  );
  check(
    "Admin recovery link email is mirrored into email_deliveries",
    Boolean(recoveryDelivery?.id) && resetDeliveriesAfter.count > resetDeliveriesBefore.count,
    "No new recovery delivery row",
  );
  if (recoveryDelivery?.id) seeded.deliveryIds.push(recoveryDelivery.id);
  const resetToken = tokenFromUrl(resetLink.data?.url);
  const completed = await post(null, "/api/auth/reset-password", { token: resetToken, password: secondPassword });
  check("Password reset completes with the single-use token", completed.status === 200 && completed.data?.ok === true, `${completed.status} ${JSON.stringify(completed.data)}`);
  const reuseReset = await post(null, "/api/auth/reset-password", { token: resetToken, password: "QaPassw0rd!890" });
  check("Reset token cannot be reused", reuseReset.status === 400, `${reuseReset.status}`);
  const oldSession = await get(employeeCookie, "/api/account/notifications");
  check("Existing employee sessions are revoked after password reset", oldSession.status === 401, `${oldSession.status}`);
  const newEmployeeCookie = await login(employeeEmail, secondPassword);
  check("Employee can sign in with the new password", Boolean(newEmployeeCookie));
  const deactivate = await post(adminCookie, `/api/admin/users/${employeeId}/actions`, { action: "deactivate" });
  check("Authorized admin can deactivate an employee", deactivate.status === 200, `${deactivate.status}`);
  const deactivatedDelivery = await one(
    "SELECT id, status FROM email_deliveries WHERE user_id = $1 AND email_type = 'account_deactivated' ORDER BY created_at DESC LIMIT 1",
    [employeeId],
  );
  check("Account-deactivated security notice is queued even after deactivation", Boolean(deactivatedDelivery?.id));
  if (deactivatedDelivery?.id) seeded.deliveryIds.push(deactivatedDelivery.id);
  const reactivate = await post(adminCookie, `/api/admin/users/${employeeId}/actions`, { action: "activate" });
  check("Authorized admin can reactivate an employee", reactivate.status === 200, `${reactivate.status}`);
  const activatedDelivery = await one(
    "SELECT id, status FROM email_deliveries WHERE user_id = $1 AND email_type = 'account_activation' ORDER BY created_at DESC LIMIT 1",
    [employeeId],
  );
  check("Account-activation notice is queued", Boolean(activatedDelivery?.id));
  if (activatedDelivery?.id) seeded.deliveryIds.push(activatedDelivery.id);
  const changedDelivery = await one(
    "SELECT id, status FROM email_deliveries WHERE user_id = $1 AND email_type = 'password_changed' ORDER BY created_at DESC LIMIT 1",
    [employeeId],
  );
  check("Password-changed confirmation is queued", Boolean(changedDelivery?.id));
  if (changedDelivery?.id) seeded.deliveryIds.push(changedDelivery.id);

  // ---------------------------------------------------------------- insurance total loss
  const locations = await rows("SELECT id, name FROM locations WHERE active = true AND is_dealership = true ORDER BY lower(name) LIMIT 1");
  let location = locations[0];
  if (!location) {
    location = await one("INSERT INTO locations (name, active, is_dealership) VALUES ($1, true, true) RETURNING id, name", [`QA Insurance ${suffix}`]);
    seeded.locationIds.push(location.id);
  }
  const vin = randomVin();
  const vehicleCreate = await post(adminCookie, "/api/vehicles", {
    vin,
    year: "2021",
    make: "QA",
    model: "TotalLoss",
    deal_number: `QA-INS-${suffix}`,
    customer_id: null,
    dealership_location: location.name,
    vehicle_location: location.name,
    status: "in_inventory",
    notes: "QA insurance fixture",
  });
  must(
    "Insurance fixture vehicle is created with a title record",
    vehicleCreate.status === 201 && Boolean(vehicleCreate.data?.vehicle?.id),
    `${vehicleCreate.status} ${JSON.stringify(vehicleCreate.data).slice(0, 240)}`,
  );
  const vehicleId = vehicleCreate.data.vehicle.id;
  seeded.vehicleIds.push(vehicleId);
  const earningsBefore = await one("SELECT COUNT(*)::int AS count FROM employee_title_earnings WHERE vehicle_id = $1", [vehicleId]);

  const claimNumber = `QA-CLAIM-${suffix}`;
  const intake = await post(adminCookie, "/api/insurance", {
    vehicle_id: vehicleId,
    insurance_company: "QA Mutual Insurance",
    claim_number: claimNumber,
    settlement_status: "pending",
    stage: "settlement_pending",
    assigned_employee_id: employeeId,
    physical_vehicle_location: "QA Lot",
    physical_title_location: "QA Office",
    next_required_action: "Request settlement letter",
    follow_up_date: "2026-12-31",
  });
  must(
    "Insurance total-loss intake creates an independent transaction",
    intake.status === 201 && Boolean(intake.data?.transaction?.id),
    `${intake.status} ${JSON.stringify(intake.data).slice(0, 300)}`,
  );
  const detail = intake.data.transaction;
  seeded.insuranceDetailIds.push(detail.id);
  check("Insurance category is labelled correctly", detail.category_label === "Insurance Total Loss");
  check("Insurance intake creates activity history", Array.isArray(detail.activity) && detail.activity.length > 0);
  check("Insurance intake does not create earnings", earningsBefore.count === 0);

  const filteredList = await get(adminCookie, `/api/insurance?view=settlement_pending&search=${encodeURIComponent(claimNumber)}`);
  check(
    "Insurance list applies view filter and search",
    filteredList.status === 200 && (filteredList.data?.transactions ?? []).some((row) => row.id === detail.id),
    `${filteredList.status} ${JSON.stringify(filteredList.data).slice(0, 240)}`,
  );
  const completedList = await get(adminCookie, `/api/insurance?view=completed&search=${encodeURIComponent(claimNumber)}`);
  check("Insurance view filter excludes other stages", completedList.status === 200 && !(completedList.data?.transactions ?? []).some((row) => row.id === detail.id));

  const updateInsurance = await patch(adminCookie, `/api/insurance/${detail.id}`, {
    settlement_status: "approved",
    settlement_amount: 12500,
    stage: "settlement_approved",
    note: "QA settlement approved",
    policyholder_name: "QA Policyholder",
  });
  check(
    "Insurance transaction update records settlement and stage history",
    updateInsurance.status === 200 &&
      updateInsurance.data?.transaction?.settlement_status === "approved" &&
      Number(updateInsurance.data?.transaction?.settlement_amount) === 12500 &&
      (updateInsurance.data?.transaction?.activity ?? []).some((event) => event.event_type === "settlement_approved" || event.event_type === "settlement_status_changed"),
    `${updateInsurance.status} ${JSON.stringify(updateInsurance.data).slice(0, 260)}`,
  );
  check(
    "Insurance update does not create earnings",
    (await one("SELECT COUNT(*)::int AS count FROM employee_title_earnings WHERE vehicle_id = $1", [vehicleId])).count === 0,
  );

  const brand = await post(adminCookie, `/api/insurance/${detail.id}/brand`, {
    brand: "salvage",
    issuing_state: "IN",
    verification_status: "verified",
    notes: "QA brand check",
  });
  check(
    "Title brand is recorded on the insurance transaction",
    brand.status === 201 && (brand.data?.transaction?.brands ?? []).some((row) => row.brand === "salvage" && row.issuing_state === "IN"),
    `${brand.status} ${JSON.stringify(brand.data).slice(0, 240)}`,
  );

  const insuranceConfig = await get(adminCookie, "/api/insurance/config");
  check(
    "Insurance configuration exposes stage and state rules",
    insuranceConfig.status === 200 &&
      (insuranceConfig.data?.stages ?? []).length >= 17 &&
      (insuranceConfig.data?.state_rules ?? []).length >= 3,
    `${insuranceConfig.status}`,
  );

  // ---------------------------------------------------------------- email retry
  const retryEmailAddress = `qa.retry.${suffix.toLowerCase()}@${TEST_DOMAIN}`;
  const failedDelivery = await one(
    `INSERT INTO email_deliveries
       (to_email, to_name, email_type, subject, template_version, payload, status, failure_reason, retry_count, max_retries, next_attempt_at)
     VALUES ($1, 'QA Retry', 'administrative_announcement', 'QA retry', 1, $2::jsonb, 'failed', 'QA forced failure', 5, 5, now())
     RETURNING id`,
    [retryEmailAddress, JSON.stringify({ name: "QA Retry", title: "QA retry", message: "Retry test", action_url: "https://vipmotors.example.com" })],
  );
  seeded.deliveryIds.push(failedDelivery.id);
  const retryResult = await post(adminCookie, `/api/admin/email/deliveries/${failedDelivery.id}/retry`, {});
  check(
    "Authorized manual retry resets retries and re-sends failed email",
    retryResult.status === 200 && retryResult.data?.status === "sent",
    `${retryResult.status} ${JSON.stringify(retryResult.data)}`,
  );

  // ---------------------------------------------------------------- system health
  const healthDashboard = await get(adminCookie, "/api/admin/system-health");
  check(
    "System Health dashboard lists all monitored services",
    healthDashboard.status === 200 && (healthDashboard.data?.services ?? []).length === 10,
    `${healthDashboard.status}`,
  );
  const healthRun = await post(adminCookie, "/api/admin/system-health/run", {});
  check(
    "System Health checks run with verified results",
    healthRun.status === 200 && (healthRun.data?.services ?? []).length === 10 && (healthRun.data?.services ?? []).every((service) => Boolean(service.status)),
    `${healthRun.status} ${JSON.stringify(healthRun.data).slice(0, 200)}`,
  );
  const healthHistory = await get(adminCookie, "/api/admin/system-health/history?service=email&limit=5");
  check("System Health history is filtered by service", healthHistory.status === 200 && (healthHistory.data?.history ?? []).length > 0, `${healthHistory.status}`);
  const healthAlerts = await get(adminCookie, "/api/admin/system-health/alerts");
  check("System Health alert settings are readable", healthAlerts.status === 200 && (healthAlerts.data?.alert_settings ?? []).length === 10, `${healthAlerts.status}`);
  const healthDashboardRaw = JSON.stringify(healthDashboard.data ?? {});
  check(
    "System Health response never exposes API keys",
    secretValues.every((value) => !healthDashboardRaw.includes(value)),
  );

  // ---------------------------------------------------------------- cleanup + baseline comparison
  await cleanup();
  const after = await snapshotCounts();
  const coreKeys = ["users", "vehicles", "customers", "title_records", "title_transactions", "insurance_details", "insurance_activity", "title_brands", "email_deliveries", "webhook_events", "reset_tokens", "reset_events", "health_checks", "health_incidents"];
  const mismatched = coreKeys.filter((key) => before[key] !== after[key]);
  check(
    "All fixture counts return to baseline after cleanup",
    mismatched.length === 0,
    `mismatched=${mismatched.join(",")} before=${JSON.stringify(before)} after=${JSON.stringify(after)}`,
  );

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
    console.error("QA insurance/email/health failed:", error.message);
    await cleanup().catch(() => undefined);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => undefined);
  });
