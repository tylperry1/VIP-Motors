/**
 * Focused release-readiness security and authorization QA.
 * Requires the app on BASE_URL and a migrated QA PostgreSQL DATABASE_URL.
 * All temporary users, vehicles, attachments and reset tokens are removed at
 * the end. Append-only audit rows remain in the QA database by design.
 */
import pg from "pg";
import { createHmac } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { SignJWT } from "jose";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD;
const STAFF_EMAIL = process.env.QA_STAFF_EMAIL;
const STAFF_PASSWORD = process.env.QA_STAFF_PASSWORD;
const MANAGER_EMAIL = process.env.QA_MANAGER_EMAIL || "manager@vipmotors.test";
const MANAGER_PASSWORD = process.env.QA_MANAGER_PASSWORD || STAFF_PASSWORD;
const AUTH_SECRET = process.env.AUTH_SECRET || "";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
const seeded = {
  userIds: [],
  vehicleId: null,
  attachmentIds: [],
  storagePaths: [],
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

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Decode(input) {
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of input.replace(/=+$/, "").toUpperCase().replace(/[^A-Z2-7]/g, "")) {
    const index = BASE32.indexOf(char);
    if (index === -1) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function totpCode(secret) {
  const step = Math.floor(Date.now() / 1000 / 30);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

function sessionCookieFrom(setCookies) {
  return (setCookies ?? [])
    .filter((entry) => entry.startsWith("vip_session="))
    .map((entry) => entry.split(";")[0])
    .join("; ");
}

async function request(cookie, method, pathName, body, isForm = false) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    if (isForm) payload = body;
    else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const response = await fetch(`${BASE_URL}${pathName}`, {
    method,
    headers,
    body: payload,
    redirect: "manual",
    cache: "no-store",
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  const setCookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
  return { status: response.status, data, text, headers: response.headers, setCookies };
}

async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  const setCookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
  const cookie = setCookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  return { status: response.status, data, cookie, setCookies };
}

async function acceptInvite(url, password) {
  const token = url ? new URL(url).searchParams.get("token") : "";
  return request("", "POST", "/api/auth/reset-password", { token: token ?? "", password });
}

async function cleanup() {
  try {
    if (seeded.attachmentIds.length) {
      await pool.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [seeded.attachmentIds]);
    }
    if (seeded.vehicleId) {
      await pool.query("DELETE FROM vehicles WHERE id = $1", [seeded.vehicleId]);
    }
    if (seeded.userIds.length) {
      await pool.query("DELETE FROM password_reset_tokens WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await pool.query("DELETE FROM user_recovery_codes WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await pool.query("DELETE FROM auth_challenges WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await pool.query("DELETE FROM auth_attempts WHERE user_id = ANY($1::uuid[])", [seeded.userIds]);
      await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [seeded.userIds]);
    }
    const localDir = process.env.LOCAL_FILE_STORAGE_DIR || "/tmp/vip-local-blob-669dab";
    for (const storagePath of seeded.storagePaths) {
      const filePath = path.join(localDir, storagePath);
      if (existsSync(filePath)) rmSync(filePath, { force: true });
    }
  } catch (error) {
    console.error("Cleanup warning:", error.message);
  } finally {
    await pool.end();
  }
}

async function main() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !STAFF_EMAIL || !STAFF_PASSWORD) {
    throw new Error("Set QA_ADMIN_EMAIL, QA_ADMIN_PASSWORD, QA_STAFF_EMAIL and QA_STAFF_PASSWORD.");
  }

  // Reset durable rate-limit windows so repeated QA runs from the same host
  // are not throttled by earlier runs' login, invite and reset attempts.
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const staffLogin = await login(STAFF_EMAIL, STAFF_PASSWORD);
  const managerLogin = await login(MANAGER_EMAIL, MANAGER_PASSWORD);
  must("Master Admin, manager and staff QA logins work", adminLogin.status === 200 && staffLogin.status === 200 && managerLogin.status === 200);
  const adminCookie = adminLogin.cookie;
  const staffCookie = staffLogin.cookie;
  const managerCookie = managerLogin.cookie;

  const admin = await one("SELECT id, email, role FROM users WHERE email = $1", [ADMIN_EMAIL]);
  const staff = await one("SELECT id, email, role FROM users WHERE email = $1", [STAFF_EMAIL]);
  must("QA users exist", Boolean(admin?.id && staff?.id));

  // Cookie flags on the issued session.
  const sessionCookie = staffLogin.setCookies.find((entry) => entry.startsWith("vip_session=")) ?? "";
  check("Session cookie is HttpOnly", /HttpOnly/i.test(sessionCookie), sessionCookie);
  check("Session cookie is SameSite=Lax", /SameSite=lax/i.test(sessionCookie), sessionCookie);
  check("Session cookie is Secure on the production server", /;\s*Secure/i.test(sessionCookie), sessionCookie);
  check("Session cookie has a bounded lifetime (8 hours)", /Max-Age=28800/i.test(sessionCookie), sessionCookie);

  // Unauthenticated access controls.
  const unauthOptions = [
    ["earnings API", "GET", "/api/earnings"],
    ["timesheet API", "GET", "/api/timesheet"],
    ["users create API", "POST", "/api/users"],
    ["attachment file API", "GET", "/api/attachments/00000000-0000-4000-8000-000000000000/file"],
    ["VIN decode API", "POST", "/api/vin/decode"],
  ];
  for (const [label, method, pathName] of unauthOptions) {
    const response = await request("", method, pathName, method === "POST" ? {} : undefined);
    check(`Unauthenticated ${label} is rejected (401)`, response.status === 401, `status ${response.status}`);
  }
  const unauthPage = await request("", "GET", "/settings/admin");
  check("Unauthenticated admin page redirects to login", [302, 303, 307].includes(unauthPage.status), `status ${unauthPage.status}`);
  const staffAdminPage = await request(staffCookie, "GET", "/settings/admin");
  check("Staff admin page redirects away", [302, 303, 307].includes(staffAdminPage.status), `status ${staffAdminPage.status}`);

  // Session cookie tampering and invalid tokens.
  const tampered = `${staffCookie.slice(0, -4)}AAAA`;
  const tamperedResponse = await request(tampered, "GET", "/api/timesheet");
  check("Tampered session cookie is rejected", tamperedResponse.status === 401, `status ${tamperedResponse.status}`);

  if (AUTH_SECRET) {
    const key = new TextEncoder().encode(AUTH_SECRET);
    const expired = await new SignJWT({ sub: admin.id, ver: 0 })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(key);
    const expiredResponse = await request(`vip_session=${expired}`, "GET", "/api/timesheet");
    check("Expired JWT session is rejected", expiredResponse.status === 401, `status ${expiredResponse.status}`);

    const noVersion = await new SignJWT({ sub: admin.id })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setExpirationTime("1h")
      .sign(key);
    const noVersionResponse = await request(`vip_session=${noVersion}`, "GET", "/api/timesheet");
    check("Legacy JWT without session version is rejected", noVersionResponse.status === 401, `status ${noVersionResponse.status}`);

    const wrongVersion = await new SignJWT({ sub: admin.id, ver: 999999 })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setExpirationTime("1h")
      .sign(key);
    const wrongVersionResponse = await request(`vip_session=${wrongVersion}`, "GET", "/api/timesheet");
    check("JWT with a stale session version is rejected", wrongVersionResponse.status === 401, `status ${wrongVersionResponse.status}`);
  }

  // Login errors are generic and injection attempts fail.
  const badLogin = await login(STAFF_EMAIL, "DefinitelyWrongPass1!");
  const unknownLogin = await login(`not-a-user-${Date.now()}@vipmotors.test`, "DefinitelyWrongPass1!");
  check("Wrong password login is rejected (401)", badLogin.status === 401, `status ${badLogin.status}`);
  check(
    "Unknown account and wrong password return the same generic message",
    unknownLogin.status === 401 && badLogin.status === 401 && unknownLogin.data?.error === badLogin.data?.error,
    `${JSON.stringify(badLogin.data)} vs ${JSON.stringify(unknownLogin.data)}`,
  );
  const injectionLogin = await login("' OR '1'='1@vipmotors.test", "x");
  check("SQL injection style login input is rejected", injectionLogin.status === 401, `status ${injectionLogin.status}`);

  // Create temporary administrator and employee accounts for authorization and reset testing.
  const suffix = Date.now().toString(36);
  const tempPassword = "QaPassw0rd!234";
  const tempAdminEmail = `qa.audit.admin.${suffix}@vipmotors.test`;
  const tempUserEmail = `qa.audit.user.${suffix}@vipmotors.test`;
  const tempAdminCreate = await request(adminCookie, "POST", "/api/admin/users", {
    first_name: "QA", last_name: "Audit Admin",
    email: tempAdminEmail,
    role: "admin",
  });
  must("Master Admin creates temporary administrator", tempAdminCreate.status === 201 && Boolean(tempAdminCreate.data?.user?.id), `${tempAdminCreate.status} ${tempAdminCreate.text}`);
  seeded.userIds.push(tempAdminCreate.data.user.id);
  const tempAdminInvite = await acceptInvite(tempAdminCreate.data.invitationUrl, tempPassword);
  must("Temporary administrator sets password through invitation", tempAdminInvite.status === 200, `${tempAdminInvite.status} ${tempAdminInvite.text}`);

  const tempAdminLogin = await login(tempAdminEmail, tempPassword);
  must("Temporary administrator can sign in", tempAdminLogin.status === 200);
  const tempAdminId = tempAdminCreate.data.user.id;
  const tempAdminCookie = tempAdminLogin.cookie;

  const tempUserCreate = await request(tempAdminCookie, "POST", "/api/admin/users", {
    first_name: "QA", last_name: "Audit User",
    email: tempUserEmail,
    role: "employee",
  });
  must("Administrator creates temporary staff user", tempUserCreate.status === 201 && Boolean(tempUserCreate.data?.user?.id), `${tempUserCreate.status} ${tempUserCreate.text}`);
  seeded.userIds.push(tempUserCreate.data.user.id);
  const tempUserId = tempUserCreate.data.user.id;
  const tempUserInvite = await acceptInvite(tempUserCreate.data.invitationUrl, tempPassword);
  must("Temporary staff user sets password through invitation", tempUserInvite.status === 200, `${tempUserInvite.status} ${tempUserInvite.text}`);

  const tempUserLogin = await login(tempUserEmail, tempPassword);
  must("Temporary staff user can sign in", tempUserLogin.status === 200);
  const tempUserCookieBefore = tempUserLogin.cookie;

  // Role administration boundaries.
  const staffCreateUser = await request(staffCookie, "POST", "/api/admin/users", {
    first_name: "Forbidden", last_name: "Staff", email: `forbidden.${suffix}@vipmotors.test`, role: "employee",
  });
  check("Staff cannot create users (403)", staffCreateUser.status === 403, `status ${staffCreateUser.status}`);
  const managerCreateUser = await request(managerCookie, "POST", "/api/admin/users", {
    first_name: "Forbidden", last_name: "Manager", email: `forbidden.mgr.${suffix}@vipmotors.test`, role: "employee",
  });
  check("Manager cannot create users (403)", managerCreateUser.status === 403, `status ${managerCreateUser.status}`);
  const adminCreateAdmin = await request(tempAdminCookie, "POST", "/api/admin/users", {
    first_name: "Forbidden", last_name: "Admin", email: `forbidden.admin.${suffix}@vipmotors.test`, role: "admin",
  });
  check("Administrator cannot create another administrator (403)", adminCreateAdmin.status === 403, `status ${adminCreateAdmin.status}`);
  const adminCreateMaster = await request(tempAdminCookie, "POST", "/api/admin/users", {
    first_name: "Forbidden", last_name: "Master", email: `forbidden.master.${suffix}@vipmotors.test`, role: "master_admin",
  });
  check("Administrator cannot create a Master Admin (403)", adminCreateMaster.status === 403, `status ${adminCreateMaster.status}`);

  // Password reset link privilege escalation regression (AUD-001).
  const adminResetMaster = await request(tempAdminCookie, "POST", `/api/users/${admin.id}/reset-link`);
  check("Administrator cannot generate a reset link for a Master Admin (403)", adminResetMaster.status === 403, `${adminResetMaster.status} ${adminResetMaster.text}`);
  const adminResetOtherAdmin = await request(tempAdminCookie, "POST", `/api/users/${tempAdminId}/reset-link`);
  check("Administrator can generate their own reset link (200)", adminResetOtherAdmin.status === 200 && Boolean(adminResetOtherAdmin.data?.url), `${adminResetOtherAdmin.status} ${adminResetOtherAdmin.text}`);
  const staffResetUser = await request(staffCookie, "POST", `/api/users/${tempUserId}/reset-link`);
  check("Staff cannot generate any reset link (403)", staffResetUser.status === 403, `status ${staffResetUser.status}`);
  const adminUserPage = await request(tempAdminCookie, "GET", "/settings/admin");
  check(
    "User administration page marks unmanageable accounts as Master Admin only",
    adminUserPage.status === 200 && adminUserPage.text.includes("Master Admin only"),
    `status ${adminUserPage.status}`,
  );

  // Password reset invalidates existing sessions and is single use (AUD-002).
  const adminResetUser = await request(tempAdminCookie, "POST", `/api/users/${tempUserId}/reset-link`);
  check("Administrator can generate a reset link for staff (200)", adminResetUser.status === 200 && Boolean(adminResetUser.data?.url), `${adminResetUser.status} ${adminResetUser.text}`);
  const resetUrl = adminResetUser.data?.url ?? "";
  const resetToken = resetUrl ? new URL(resetUrl).searchParams.get("token") ?? "" : "";
  check("Reset link contains a 64-character token", /^[a-f0-9]{64}$/.test(resetToken), resetUrl);

  const oldSessionBeforeReset = await request(tempUserCookieBefore, "GET", "/api/timesheet");
  check("Temporary user session works before password reset", oldSessionBeforeReset.status === 200, `status ${oldSessionBeforeReset.status}`);

  const resetResponse = await request("", "POST", "/api/auth/reset-password", {
    token: resetToken,
    password: "NewQaPassw0rd!456",
  });
  check("Password reset with a valid single-use token succeeds (200)", resetResponse.status === 200, `${resetResponse.status} ${resetResponse.text}`);
  const resetReuse = await request("", "POST", "/api/auth/reset-password", {
    token: resetToken,
    password: "AnotherQaPassw0rd!789",
  });
  check("Password reset token cannot be reused (400)", resetReuse.status === 400, `status ${resetReuse.status}`);
  const oldSessionAfterReset = await request(tempUserCookieBefore, "GET", "/api/timesheet");
  check("Password reset revokes the existing session cookie immediately (401)", oldSessionAfterReset.status === 401, `status ${oldSessionAfterReset.status}`);
  const oldPasswordLogin = await login(tempUserEmail, tempPassword);
  check("Old password no longer signs in (401)", oldPasswordLogin.status === 401, `status ${oldPasswordLogin.status}`);
  const newPasswordLogin = await login(tempUserEmail, "NewQaPassw0rd!456");
  check("New password signs in (200)", newPasswordLogin.status === 200 && Boolean(newPasswordLogin.cookie), `status ${newPasswordLogin.status}`);

  // Logout revokes the signed-in cookie server-side (AUD-003).
  const logoutResponse = await request(newPasswordLogin.cookie, "POST", "/api/auth/logout");
  check("Logout succeeds", logoutResponse.status === 200, `status ${logoutResponse.status}`);
  const afterLogout = await request(newPasswordLogin.cookie, "GET", "/api/timesheet");
  check("Old session cookie is rejected after logout (401)", afterLogout.status === 401, `status ${afterLogout.status}`);

  // Deactivated account: sessions and new logins are rejected.
  const finalLogin = await login(tempUserEmail, "NewQaPassw0rd!456");
  must("Temporary user signs in again before deactivation test", finalLogin.status === 200);
  await pool.query("UPDATE users SET is_active = false WHERE id = $1", [tempUserId]);
  const inactiveSession = await request(finalLogin.cookie, "GET", "/api/timesheet");
  check("Deactivated user's existing session is rejected (401)", inactiveSession.status === 401, `status ${inactiveSession.status}`);
  const inactiveLogin = await login(tempUserEmail, "NewQaPassw0rd!456");
  check("Deactivated user cannot sign in (401)", inactiveLogin.status === 401, `status ${inactiveLogin.status}`);

  // Authorization boundaries on protected APIs.
  const fakeId = "00000000-0000-4000-8000-000000000000";
  const authChecks = [
    ["Staff cannot read another user's timesheet", staffCookie, "GET", `/api/timesheet?userId=${admin.id}`, undefined, 403],
    ["Staff cannot read another user's earnings dashboard", staffCookie, "GET", `/api/earnings?userId=${admin.id}`, undefined, 403],
    ["Staff cannot read another user's payment history", staffCookie, "GET", `/api/earnings/payments?userId=${admin.id}`, undefined, 403],
    ["Staff cannot read another employee's compensation rate history", staffCookie, "GET", `/api/earnings/rates?userId=${admin.id}`, undefined, 403],
    ["Staff cannot set compensation rates", staffCookie, "POST", "/api/earnings/rates", { userId: staff.id }, 403],
    ["Staff cannot record employee payments", staffCookie, "POST", "/api/earnings/payments", { userId: staff.id }, 403],
    ["Staff cannot correct employee payments", staffCookie, "PATCH", `/api/earnings/payments/${fakeId}`, { reason: "QA" }, 403],
    ["Staff cannot add a time entry for another user", staffCookie, "POST", "/api/timesheet", { user_id: admin.id, clock_in: "2026-12-15T09:00:00Z", clock_out: "2026-12-15T17:00:00Z" }, 403],
    ["Staff cannot override title deadlines", staffCookie, "POST", `/api/transfers/${fakeId}/overrides`, {}, 403],
    ["Staff cannot merge contacts", staffCookie, "POST", `/api/contacts/${fakeId}/merge`, {}, 403],
    ["Staff cannot bulk-archive title activities", staffCookie, "POST", "/api/bulk-actions/archive", { recordType: "title_activity", ids: [fakeId] }, 403],
    ["Staff cannot bulk-delete records", staffCookie, "POST", "/api/bulk-actions/delete", { recordType: "customer", ids: [fakeId], confirm: true }, 403],
    ["Staff cannot restore records from Recently Deleted", staffCookie, "POST", "/api/bulk-actions/restore", { recordType: "customer", ids: [fakeId] }, 403],
    ["Staff cannot create dealership locations", staffCookie, "POST", "/api/locations", { name: "Forbidden" }, 403],
    ["Staff cannot create tag rules", staffCookie, "POST", "/api/tag-rules", { name: "Forbidden" }, 403],
    ["Staff cannot view admin security overview", staffCookie, "GET", "/api/admin/security/overview", undefined, 403],
    ["Staff cannot view the security audit log", staffCookie, "GET", "/api/admin/security/audit", undefined, 403],
    ["Staff cannot reset another user's two-factor authentication", staffCookie, "POST", `/api/admin/security/users/${admin.id}/reset`, { reason: "QA test" }, 403],
    ["Manager cannot view admin security overview", managerCookie, "GET", "/api/admin/security/overview", undefined, 403],
  ];
  for (const [label, cookie, method, pathName, body, expected] of authChecks) {
    const response = await request(cookie, method, pathName, body);
    check(`${label} (${expected})`, response.status === expected, `${response.status} ${response.text.slice(0, 180)}`);
  }

  // Two-factor enrolment and VIN validation basics.
  const wrongTwoFactorPassword = await request(staffCookie, "POST", "/api/account/2fa/start", { password: "WrongPassword9!" });
  check("Two-factor enrolment requires the correct password (401)", wrongTwoFactorPassword.status === 401, `status ${wrongTwoFactorPassword.status}`);
  const invalidVin = await request(staffCookie, "POST", "/api/vin/decode", { vin: "123" });
  check("Malformed VIN is rejected before any decoder call (400)", invalidVin.status === 400, `status ${invalidVin.status}`);

  // Full two-factor enrolment and sign-in flow on a temporary account.
  const tempMfaEmail = `qa.audit.mfa.${suffix}@vipmotors.test`;
  const tempMfaCreate = await request(adminCookie, "POST", "/api/admin/users", {
    first_name: "QA", last_name: "Audit MFA",
    email: tempMfaEmail,
    role: "employee",
  });
  must("Master Admin creates temporary MFA user", tempMfaCreate.status === 201 && Boolean(tempMfaCreate.data?.user?.id));
  seeded.userIds.push(tempMfaCreate.data.user.id);
  const tempMfaInvite = await acceptInvite(tempMfaCreate.data.invitationUrl, tempPassword);
  must("Temporary MFA user sets password through invitation", tempMfaInvite.status === 200, `${tempMfaInvite.status} ${tempMfaInvite.text}`);
  const mfaLoginBefore = await login(tempMfaEmail, tempPassword);
  must("Temporary MFA user signs in before enrolment", mfaLoginBefore.status === 200);
  const twoFactorStart = await request(mfaLoginBefore.cookie, "POST", "/api/account/2fa/start", { password: tempPassword });
  const twoFactorSecret = twoFactorStart.data?.secret ?? "";
  check(
    "Two-factor setup starts with a secret and QR code",
    twoFactorStart.status === 200 && /^[A-Z2-7]{20,}$/.test(twoFactorSecret) && String(twoFactorStart.data?.qrSvg ?? "").includes("<svg"),
    `${twoFactorStart.status} ${twoFactorStart.text.slice(0, 180)}`,
  );
  const twoFactorConfirm = await request(mfaLoginBefore.cookie, "POST", "/api/account/2fa/confirm", { code: totpCode(twoFactorSecret) });
  const recoveryCodes = Array.isArray(twoFactorConfirm.data?.recoveryCodes) ? twoFactorConfirm.data.recoveryCodes : [];
  check(
    "Two-factor setup confirms a valid code and returns ten recovery codes",
    twoFactorConfirm.status === 200 && recoveryCodes.length === 10,
    `${twoFactorConfirm.status} ${twoFactorConfirm.text.slice(0, 180)}`,
  );
  const mfaPasswordStep = await login(tempMfaEmail, tempPassword);
  const mfaChallenge = mfaPasswordStep.data?.challenge ?? "";
  check(
    "2FA account gets a single-use sign-in challenge instead of a session cookie",
    mfaPasswordStep.status === 200 && mfaPasswordStep.data?.mfaRequired === true && Boolean(mfaChallenge) && !mfaPasswordStep.cookie,
    `${mfaPasswordStep.status} ${JSON.stringify(mfaPasswordStep.data)} cookie=${mfaPasswordStep.cookie}`,
  );
  const mfaWrongCode = await request("", "POST", "/api/auth/login/mfa", { challenge: mfaChallenge, code: "000000" });
  check("Wrong authenticator code is rejected (401)", mfaWrongCode.status === 401, `status ${mfaWrongCode.status}`);
  const mfaCorrectCode = await request("", "POST", "/api/auth/login/mfa", { challenge: mfaChallenge, code: totpCode(twoFactorSecret) });
  const mfaSessionCookie = sessionCookieFrom(mfaCorrectCode.setCookies);
  const mfaSessionCheck = mfaSessionCookie ? await request(mfaSessionCookie, "GET", "/api/timesheet") : { status: 0 };
  check(
    "Valid authenticator code completes sign-in and issues a working session",
    mfaCorrectCode.status === 200 && Boolean(mfaSessionCookie) && mfaSessionCheck.status === 200,
    `${mfaCorrectCode.status} ${mfaCorrectCode.text.slice(0, 180)}`,
  );
  const mfaChallengeReplay = await request("", "POST", "/api/auth/login/mfa", { challenge: mfaChallenge, code: totpCode(twoFactorSecret) });
  check("Used MFA challenge cannot be replayed (400)", mfaChallengeReplay.status === 400, `status ${mfaChallengeReplay.status}`);
  const recoveryPasswordStep = await login(tempMfaEmail, tempPassword);
  const recoveryChallenge = recoveryPasswordStep.data?.challenge ?? "";
  const recoveryFirst = recoveryCodes[0] ?? "";
  const recoveryLogin = await request("", "POST", "/api/auth/login/mfa", { challenge: recoveryChallenge, recoveryCode: recoveryFirst });
  check(
    "Recovery code completes sign-in when the authenticator is unavailable",
    recoveryLogin.status === 200 && Boolean(sessionCookieFrom(recoveryLogin.setCookies)),
    `${recoveryLogin.status} ${recoveryLogin.text.slice(0, 180)}`,
  );
  const recoveryPasswordStep2 = await login(tempMfaEmail, tempPassword);
  const recoveryReplay = await request("", "POST", "/api/auth/login/mfa", { challenge: recoveryPasswordStep2.data?.challenge ?? "", recoveryCode: recoveryFirst });
  check("Recovery code cannot be reused (401)", recoveryReplay.status === 401, `status ${recoveryReplay.status}`);

  // File access, upload validation, private headers and delete permission behavior.
  const vin = `QAUD${suffix.toUpperCase().replace(/[IOQ]/g, "X")}`.padEnd(17, "X").slice(0, 17);
  const vehicle = await one(
    `INSERT INTO vehicles (vin, year, make, model, status, dealership_location, vehicle_location)
     VALUES ($1, 2020, 'Audit', 'QA', 'in_inventory', 'VIP Motors IN', 'VIP Motors IN') RETURNING id`,
    [vin],
  );
  seeded.vehicleId = vehicle.id;

  const badForm = new FormData();
  badForm.append("entityType", "vehicle");
  badForm.append("entityId", vehicle.id);
  badForm.append("category", "other");
  badForm.append("file", new Blob(["<script>alert(1)</script>"], { type: "text/html" }), "evil.html");
  const badUpload = await request(staffCookie, "POST", "/api/attachments", badForm, true);
  check("HTML upload is rejected (400)", badUpload.status === 400, `${badUpload.status} ${badUpload.text}`);

  const paymentForm = new FormData();
  paymentForm.append("entityType", "payment");
  paymentForm.append("entityId", fakeId);
  paymentForm.append("category", "receipt");
  paymentForm.append("file", new Blob(["%PDF-1.4\n"], { type: "application/pdf" }), "payment.pdf");
  const paymentUpload = await request(staffCookie, "POST", "/api/attachments", paymentForm, true);
  check("Staff cannot upload payment proof (403)", paymentUpload.status === 403, `status ${paymentUpload.status}`);

  const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
  const goodForm = new FormData();
  goodForm.append("entityType", "vehicle");
  goodForm.append("entityId", vehicle.id);
  goodForm.append("category", "other");
  goodForm.append("file", new Blob([pdfBytes], { type: "application/pdf" }), "qa-audit.pdf");
  const goodUpload = await request(staffCookie, "POST", "/api/attachments", goodForm, true);
  check("Allowed PDF upload succeeds (201)", goodUpload.status === 201 && Boolean(goodUpload.data?.attachment?.id), `${goodUpload.status} ${goodUpload.text.slice(0, 200)}`);
  const attachmentId = goodUpload.data?.attachment?.id;
  if (attachmentId) seeded.attachmentIds.push(attachmentId);
  const attachmentRow = attachmentId ? await one("SELECT storage_path FROM attachments WHERE id = $1", [attachmentId]) : null;
  if (attachmentRow?.storage_path) seeded.storagePaths.push(attachmentRow.storage_path);

  const unauthFile = await fetch(`${BASE_URL}/api/attachments/${attachmentId}/file`);
  check("Unauthenticated file download is rejected (401)", unauthFile.status === 401, `status ${unauthFile.status}`);
  const adminFile = await fetch(`${BASE_URL}/api/attachments/${attachmentId}/file`, { headers: { Cookie: adminCookie } });
  const adminFileBytes = Buffer.from(await adminFile.arrayBuffer());
  check("Authenticated file download returns the stored PDF", adminFile.status === 200 && adminFileBytes.equals(pdfBytes), `status ${adminFile.status}`);
  check("File response has nosniff and private no-store headers", adminFile.headers.get("x-content-type-options") === "nosniff" && /no-store/i.test(adminFile.headers.get("cache-control") ?? "") && /private/i.test(adminFile.headers.get("cache-control") ?? ""), JSON.stringify(Object.fromEntries(adminFile.headers)));
  check("File response uses the PDF MIME type and safe filename", adminFile.headers.get("content-type") === "application/pdf" && (adminFile.headers.get("content-disposition") ?? "").includes("qa-audit.pdf"), `${adminFile.headers.get("content-type")} ${adminFile.headers.get("content-disposition")}`);

  // AUD-006 resolution: attachment access follows the parent record's location
  // scope, and deletion requires uploader ownership or administrative rights.
  const managerFile = await fetch(`${BASE_URL}/api/attachments/${attachmentId}/file`, { headers: { Cookie: managerCookie } });
  check("Manager with location access can download a vehicle attachment in scope", managerFile.status === 200, `status ${managerFile.status}`);
  const managerDelete = await request(managerCookie, "DELETE", `/api/attachments/${attachmentId}`);
  check("Manager without documents:delete cannot delete a staff attachment (403)", managerDelete.status === 403, `status ${managerDelete.status}`);
  const adminDelete = await request(adminCookie, "DELETE", `/api/attachments/${attachmentId}`);
  check("Administrator can delete a staff attachment after authorization checks (200)", adminDelete.status === 200, `status ${adminDelete.status}`);
  const fileAfterDelete = await fetch(`${BASE_URL}/api/attachments/${attachmentId}/file`, { headers: { Cookie: adminCookie } });
  check("Deleted attachment is no longer downloadable (404)", fileAfterDelete.status === 404, `status ${fileAfterDelete.status}`);

  // Application security headers.
  const loginPage = await fetch(`${BASE_URL}/login`);
  const csp = loginPage.headers.get("content-security-policy") ?? "";
  check(
    "Security headers include CSP, framing, nosniff, referrer and HSTS controls",
    csp.includes("default-src 'self'") &&
      csp.includes("frame-ancestors 'self'") &&
      csp.includes("object-src 'none'") &&
      loginPage.headers.get("x-frame-options") === "SAMEORIGIN" &&
      loginPage.headers.get("x-content-type-options") === "nosniff" &&
      loginPage.headers.get("referrer-policy") === "same-origin" &&
      Boolean(loginPage.headers.get("strict-transport-security")),
    JSON.stringify(Object.fromEntries(loginPage.headers)),
  );
  check("Server does not advertise X-Powered-By", !loginPage.headers.get("x-powered-by"), `x-powered-by=${loginPage.headers.get("x-powered-by")}`);

  // Audit trail: reset events recorded and append-only protection enforced.
  const auditEvents = await pool.query(
    "SELECT event_type, target_user_id FROM audit_log WHERE target_user_id = $1 AND event_type IN ('user.password_reset_link_created', 'auth.password_reset')",
    [tempUserId],
  );
  check(
    "Password reset link generation and password reset are logged to the audit trail",
    auditEvents.rows.some((row) => row.event_type === "user.password_reset_link_created") &&
      auditEvents.rows.some((row) => row.event_type === "auth.password_reset"),
    JSON.stringify(auditEvents.rows),
  );
  const sampleAudit = await one("SELECT id FROM audit_log ORDER BY created_at DESC LIMIT 1");
  const client = await pool.connect();
  let updateBlocked = false;
  let deleteBlocked = false;
  try {
    await client.query("BEGIN");
    try {
      await client.query("UPDATE audit_log SET ip = ip WHERE id = $1", [sampleAudit.id]);
    } catch {
      updateBlocked = true;
    }
    try {
      await client.query("DELETE FROM audit_log WHERE id = $1", [sampleAudit.id]);
    } catch {
      deleteBlocked = true;
    }
    await client.query("ROLLBACK");
  } finally {
    client.release();
  }
  check("Audit log rows cannot be updated or deleted at the database level", updateBlocked && deleteBlocked, `updateBlocked=${updateBlocked} deleteBlocked=${deleteBlocked}`);
}

try {
  await main();
} catch (error) {
  check("QA run completed without aborting", false, error.message);
} finally {
  await cleanup();
}

const passed = results.filter((entry) => entry.pass).length;
const failed = results.length - passed;
console.log(`\nSecurity QA: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log("Failed checks:");
  for (const entry of results.filter((item) => !item.pass)) console.log(`- ${entry.name}: ${entry.detail}`);
  process.exit(1);
}
