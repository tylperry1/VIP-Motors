import { apiHandler, checkRateLimit, clientKey, jsonError, readJson, resetRateLimit } from "@/lib/api";
import { createSession } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { query } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { isEnrollmentOverdue, isTwoFactorRequired, getSecuritySettings } from "@/lib/security-policy";
import type { UserRole } from "@/lib/roles";

export const runtime = "nodejs";

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  is_active: boolean;
  role: UserRole;
  two_factor_enabled_at: string | null;
};

export async function POST(request: Request) {
  return apiHandler(async () => {
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!email || !password) {
      return jsonError(400, "Enter your email and password.");
    }

    const key = clientKey(request, `login:${email}`);
    await checkRateLimit(key, 10, 15 * 60 * 1000);

    const rows = await query<UserRow>(
      "SELECT id, email, password_hash, is_active, role, two_factor_enabled_at FROM users WHERE lower(email) = $1 LIMIT 1",
      [email],
    );
    const user = rows[0];

    // Always run a hash comparison so timing does not reveal whether the account exists.
    const placeholder = "$2a$12$0000000000000000000000000000000000000000000000000000";
    const passwordOk = await verifyPassword(password, user?.password_hash ?? placeholder);

    if (!user || !passwordOk || !user.is_active) {
      await query(
        `INSERT INTO auth_attempts (email, user_id, ip, outcome, stage, reason)
         VALUES ($1, $2, $3, 'failure', 'password', 'invalid_credentials')`,
        [email, user?.id ?? null, clientIp(request)],
      );
      await recordAuditEvent({
        event_type: "auth.password_failed",
        actorEmail: email,
        targetUserId: user?.id ?? null,
        targetEmail: email,
        ip: clientIp(request),
      });
      return jsonError(401, "Invalid email or password.");
    }

    // The password was correct, so clear the attempt counter; the second factor
    // has its own limiter and database-backed lockout.
    await resetRateLimit(key);

    // Second factor: hand back a single-use challenge instead of a session.
    if (user.two_factor_enabled_at) {
      await resetRateLimit(key);
      const challenge = await query<{ id: string }>(
        `INSERT INTO auth_challenges (user_id, purpose, expires_at)
         VALUES ($1, 'login_mfa', now() + interval '10 minutes')
         RETURNING id`,
        [user.id],
      );
      return Response.json({
        mfaRequired: true,
        challenge: challenge[0].id,
        expiresInSeconds: 600,
      });
    }

    await createSession(user.id);
    await query("UPDATE users SET last_login_at = now() WHERE id = $1", [user.id]);
    await query(
      `INSERT INTO auth_attempts (email, user_id, ip, outcome, stage)
       VALUES ($1, $2, $3, 'success', 'password')`,
      [email, user.id, clientIp(request)],
    );
    await recordAuditEvent({
      event_type: "auth.login",
      actorId: user.id,
      actorEmail: email,
      targetUserId: user.id,
      targetEmail: email,
      ip: clientIp(request),
      details: { twoFactor: false },
    });

    const settings = await getSecuritySettings();
    const mustEnroll = isTwoFactorRequired(user.role, settings);
    const response = Response.json({
      ok: true,
      mustEnroll,
      enrollmentOverdue: mustEnroll && isEnrollmentOverdue(user.role, settings),
      redirectTo: mustEnroll ? "/account/security?enforced=1" : "/dashboard",
    });
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    response.headers.append(
      "Set-Cookie",
      mustEnroll
        ? `vip_mfa_enrollment=required; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${secure}`
        : `vip_mfa_enrollment=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
    );
    return response;
  });
}
