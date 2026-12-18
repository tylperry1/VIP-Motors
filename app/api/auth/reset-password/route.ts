import { createHash } from "node:crypto";
import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { query } from "@/lib/db";
import { hashPassword, validatePasswordStrength } from "@/lib/password";

type TokenRow = {
  id: string;
  user_id: string;
};

export const runtime = "nodejs";

export async function POST(request: Request) {
  return apiHandler(async () => {
    await checkRateLimit(clientKey(request, "reset-password"), 10, 15 * 60 * 1000);

    const body = await readJson(request);
    const token = typeof body.token === "string" ? body.token : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!/^[a-f0-9]{64}$/.test(token)) {
      throw new ApiError(400, "This reset link is invalid. Ask an administrator for a new one.");
    }

    const passwordProblem = validatePasswordStrength(password);
    if (passwordProblem) throw new ApiError(400, passwordProblem, { password: passwordProblem });

    const tokenHash = createHash("sha256").update(token).digest("hex");
    const rows = await query<TokenRow>(
      `SELECT t.id, t.user_id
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

    await query(
      "UPDATE users SET password_hash = $2, session_version = session_version + 1, must_accept_invite = false WHERE id = $1",
      [record.user_id, passwordHash],
    );
    await query("UPDATE password_reset_tokens SET used_at = now() WHERE id = $1", [record.id]);
    await query(
      "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
      [record.user_id],
    );
    await recordAuditEvent({
      event_type: "auth.password_reset",
      actorId: record.user_id,
      targetUserId: record.user_id,
      ip: clientIp(request),
      details: { sessionsRevoked: true },
    });

    return Response.json({ ok: true });
  });
}
