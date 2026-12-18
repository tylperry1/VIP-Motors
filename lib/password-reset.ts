import { createHash, randomBytes } from "node:crypto";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { query, withTransaction } from "./db";
import { queueEmail } from "./email";
import { hashPassword, validatePasswordStrength } from "./password";
import { text } from "./validation";

type ResetEventType = "requested" | "unknown_email" | "rate_limited" | "completed" | "failed" | "expired" | "email_failed" | "email_queued";

export async function logPasswordResetEvent(
  eventType: ResetEventType,
  input: { userId?: string | null; deliveryId?: string | null; reason?: string | null } = {},
): Promise<void> {
  await query(
    "INSERT INTO password_reset_events (event_type, user_id, email_delivery_id, reason_category) VALUES ($1,$2,$3,$4)",
    [eventType, input.userId ?? null, input.deliveryId ?? null, input.reason ? input.reason.slice(0, 80) : null],
  ).catch(() => undefined);
}

/**
 * Starts the self-service reset flow. Always resolves the same way so callers
 * cannot tell whether an email address belongs to an active account. Only a
 * SHA-256 hash of the single-use token is stored. The raw token appears only
 * in the queued email payload and is never logged.
 */
export async function requestPasswordReset(rawEmail: string, origin: string, ip?: string | null): Promise<void> {
  const email = text(rawEmail).toLowerCase().slice(0, 320);
  const users = await query<{ id: string; name: string; email: string }>(
    "SELECT id, name, email FROM users WHERE lower(email) = $1 AND is_active = true LIMIT 1",
    [email],
  );
  const user = users[0];
  if (!user) {
    await logPasswordResetEvent("unknown_email");
    return;
  }

  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  await withTransaction(async (client) => {
    // A new request supersedes earlier unused links for this account.
    await client.query("UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [user.id]);
    await client.query(
      "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_by) VALUES ($1,$2,$3,NULL)",
      [user.id, tokenHash, expiresAt.toISOString()],
    );
  });
  await logPasswordResetEvent("requested", { userId: user.id });
  await recordAuditEvent({
    event_type: "auth.password_reset_requested",
    actorId: user.id,
    actorEmail: user.email,
    targetUserId: user.id,
    ip,
    details: { expiresAt: expiresAt.toISOString() },
  });

  // Delivery is best effort after the token transaction commits. A provider
  // failure never invalidates the account or rolls back the request.
  const queued = await queueEmail({
    type: "password_reset",
    to: user.email,
    toName: user.name,
    userId: user.id,
    variables: {
      name: user.name || "there",
      action_url: `${origin}/reset-password?token=${token}`,
      expires_in: "60 minutes",
    },
    idempotencyKey: `password-reset:${user.id}:${tokenHash.slice(0, 24)}`,
    critical: true,
    attemptNow: true,
  }).catch(() => ({ id: null, status: "failed", duplicate: false }));

  if (queued.id) {
    await logPasswordResetEvent(queued.status === "failed" ? "email_failed" : "email_queued", {
      userId: user.id,
      deliveryId: queued.id,
      reason: queued.status,
    });
  } else {
    await logPasswordResetEvent("email_failed", { userId: user.id, reason: "queue_failed" });
  }
}

export type CompleteResetResult = { ok: true; userId: string };

/**
 * Completes a password reset from a single-use token. Locks the token row so
 * two concurrent submissions cannot both succeed, invalidates all outstanding
 * tokens, increments session_version to revoke sessions, and queues the
 * password-changed security notice after commit.
 */
export async function completePasswordReset(
  token: string,
  password: string,
  meta: { ip?: string | null } = {},
): Promise<CompleteResetResult> {
  if (!/^[a-f0-9]{64}$/.test(token)) {
    await logPasswordResetEvent("failed", { reason: "malformed_token" });
    throw new ApiError(400, "This reset link is invalid or has expired. Request a new link.");
  }
  const passwordProblem = validatePasswordStrength(password);
  if (passwordProblem) {
    throw new ApiError(400, passwordProblem, { password: passwordProblem });
  }
  if (password.toLowerCase().includes(token.toLowerCase())) {
    throw new ApiError(400, "Password must not contain the reset token.", { password: "Choose a different password." });
  }
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const passwordHash = await hashPassword(password);

  let userId = "";
  let userName = "";
  let userEmail = "";
  try {
    userId = await withTransaction(async (client) => {
      const tokenResult = await client.query<{
        id: string;
        user_id: string;
        expires_at: Date;
        used_at: Date | null;
        name: string;
        email: string;
        is_active: boolean;
      }>(
        `SELECT t.id, t.user_id, t.expires_at, t.used_at, u.name, u.email, u.is_active
           FROM password_reset_tokens t
           JOIN users u ON u.id = t.user_id
          WHERE t.token_hash = $1
          FOR UPDATE OF t`,
        [tokenHash],
      );
      const record = tokenResult.rows[0];
      if (!record || record.used_at) {
        throw new ApiError(400, "This reset link is invalid or has expired. Request a new link.");
      }
      if (new Date(record.expires_at).getTime() <= Date.now()) {
        const expiredError = new ApiError(400, "This reset link is invalid or has expired. Request a new link.");
        (expiredError as ApiError & { expiredUserId?: string }).expiredUserId = record.user_id;
        throw expiredError;
      }
      if (!record.is_active) {
        throw new ApiError(400, "This reset link is invalid or has expired. Request a new link.");
      }
      userName = record.name;
      userEmail = record.email;

      await client.query(
        "UPDATE users SET password_hash = $2, session_version = session_version + 1, must_accept_invite = false WHERE id = $1",
        [record.user_id, passwordHash],
      );
      await client.query("UPDATE password_reset_tokens SET used_at = now() WHERE id = $1", [record.id]);
      await client.query("UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [record.user_id]);
      const current = await client.query<{ session_version: number }>("SELECT session_version FROM users WHERE id = $1", [record.user_id]);
      await client.query(
        "INSERT INTO audit_log (event_type, actor_id, actor_email, target_user_id, details, ip) VALUES ('auth.password_reset', $1, $2, $1, $3::jsonb, $4)",
        [record.user_id, record.email, JSON.stringify({ sessionsRevoked: true, sessionVersion: current.rows[0]?.session_version ?? null }), meta.ip ?? null],
      );
      return record.user_id;
    });
  } catch (error) {
    if (error instanceof ApiError) {
      const expiredUserId = (error as ApiError & { expiredUserId?: string }).expiredUserId;
      if (expiredUserId) {
        await query("UPDATE password_reset_tokens SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at <= now()", [tokenHash]).catch(() => undefined);
        await logPasswordResetEvent("expired", { userId: expiredUserId });
      } else {
        await logPasswordResetEvent("failed", { reason: error.status === 400 ? "invalid_or_used_token" : "validation" });
      }
    }
    throw error;
  }

  await logPasswordResetEvent("completed", { userId });
  // Delivered after commit; failure here must never undo the password change.
  const queued = await queueEmail({
    type: "password_changed",
    to: userEmail,
    toName: userName,
    userId,
    variables: {
      name: userName || "there",
      changed_at: new Date().toLocaleString("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "America/Indiana/Indianapolis" }),
    },
    idempotencyKey: `password-changed:${tokenHash.slice(0, 24)}`,
    critical: true,
    attemptNow: true,
  }).catch(() => ({ id: null, status: "failed", duplicate: false }));
  if (queued.id) {
    await logPasswordResetEvent(queued.status === "failed" ? "email_failed" : "email_queued", {
      userId,
      deliveryId: queued.id,
      reason: queued.status,
    });
  }
  return { ok: true, userId };
}

export async function countPasswordResetEvents24h() {
  const rows = await query<Record<string, number>>(
    `SELECT
       COUNT(*) FILTER (WHERE event_type = 'requested')::int AS requested,
       COUNT(*) FILTER (WHERE event_type = 'unknown_email')::int AS unknown_email,
       COUNT(*) FILTER (WHERE event_type = 'completed')::int AS completed,
       COUNT(*) FILTER (WHERE event_type = 'failed')::int AS failed,
       COUNT(*) FILTER (WHERE event_type = 'expired')::int AS expired,
       COUNT(*) FILTER (WHERE event_type = 'rate_limited')::int AS rate_limited,
       COUNT(*) FILTER (WHERE event_type = 'email_failed')::int AS email_failed
     FROM password_reset_events WHERE created_at >= now() - interval '24 hours'`,
  );
  return rows[0] ?? {};
}

