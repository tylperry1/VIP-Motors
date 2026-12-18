import { createHash } from "node:crypto";
import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { query, withTransaction } from "@/lib/db";
import { hashPassword, validatePasswordStrength } from "@/lib/password";
import { appOrigin } from "@/lib/app-origin";
import { emailDateTime, employeeEmailData, sendTemplateEmail } from "@/lib/email/service";

type TokenRow = {
  id: string;
  user_id: string;
  name: string;
  email: string;
  must_accept_invite: boolean;
};

export const runtime = "nodejs";

export async function POST(request: Request) {
  return apiHandler(async () => {
    await checkRateLimit(clientKey(request, "reset-password"), 10, 15 * 60 * 1000);
    const body = await readJson(request);
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!/^[a-f0-9]{64}$/.test(token)) {
      throw new ApiError(400, "This reset link is invalid or has expired. Request a new link.");
    }

    const passwordProblem = validatePasswordStrength(password);
    if (passwordProblem) throw new ApiError(400, passwordProblem, { password: passwordProblem });
    if (password.toLowerCase().includes(token.toLowerCase())) {
      throw new ApiError(400, "Password must not contain the reset token.", { password: "Choose a different password." });
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");
    const rows = await query<TokenRow>(
      `SELECT t.id, t.user_id, u.name, u.email, u.must_accept_invite
       FROM password_reset_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1
         AND t.used_at IS NULL
         AND t.expires_at > now()
         AND u.is_active = true
       LIMIT 1`,
      [tokenHash],
    );
    const record = rows[0];
    if (!record) throw new ApiError(400, "This reset link is invalid or has expired.");

    const passwordHash = await hashPassword(password);

    await withTransaction(async (client) => {
      const locked = await client.query<{ id: string; expires_at: string; used_at: string | null }>(
        "SELECT id, expires_at, used_at FROM password_reset_tokens WHERE id = $1 FOR UPDATE",
        [record.id],
      );
      const current = locked.rows[0];
      if (!current || current.used_at || new Date(current.expires_at).getTime() <= Date.now()) {
        throw new ApiError(400, "This reset link is invalid or has expired.");
      }
      const consumed = await client.query<{ id: string }>(
        "UPDATE password_reset_tokens SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id",
        [record.id],
      );
      if (!consumed.rows[0]) throw new ApiError(400, "This reset link is invalid or has expired.");
      await client.query(
        `UPDATE users
            SET password_hash = $2, session_version = session_version + 1, must_accept_invite = false,
                invitation_accepted_at = COALESCE(invitation_accepted_at, now()),
                activated_at = COALESCE(activated_at, now())
          WHERE id = $1`,
        [record.user_id, passwordHash],
      );
      await client.query(
        "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
        [record.user_id],
      );
    });
    await recordAuditEvent({
      event_type: "auth.password_reset",
      actorId: record.user_id,
      targetUserId: record.user_id,
      ip: clientIp(request),
      details: { sessionsRevoked: true, invitationAccepted: Boolean(record.must_accept_invite) },
    });

    const origin = appOrigin(request);
    const changedAt = emailDateTime(new Date().toISOString());
    const wasInvitation = Boolean(record.must_accept_invite);
    await sendTemplateEmail({
      key: wasInvitation ? "account_activated" : "password_changed",
      to: { email: record.email, name: record.name },
      origin,
      actorId: record.user_id,
      userId: record.user_id,
      data: employeeEmailData({
        recipientName: record.name,
        actionUrl: `${origin}/login`,
        details: wasInvitation ? [{ label: "Activation date", value: changedAt }] : undefined,
        values: wasInvitation ? { activated_at: changedAt } : { changed_at: changedAt },
      }),
    }).catch(() => null);

    return Response.json({ ok: true });
  });
}
