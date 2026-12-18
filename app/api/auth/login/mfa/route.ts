import { timingSafeEqual } from "node:crypto";
import { ApiError, apiHandler, checkRateLimit, clientKey, jsonError, readJson } from "@/lib/api";
import { createSession } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { query } from "@/lib/db";
import { decryptSecret, hashRecoveryCode, verifyTotp } from "@/lib/two-factor";
import { isUuid } from "@/lib/validation";

export const runtime = "nodejs";

type ChallengeRow = {
  id: string;
  user_id: string;
  used_at: string | null;
  expires_at: string;
  email: string;
  role: string;
  is_active: boolean;
  two_factor_secret: string | null;
  two_factor_last_step: string | null;
};

const MAX_MFA_FAILURES = 8;

/** auth_attempts.stage is constrained to password|mfa|recovery. */

export async function POST(request: Request) {
  return apiHandler(async () => {
    const ip = clientIp(request);
    const body = await readJson(request);
    const challengeId = typeof body.challenge === "string" ? body.challenge : "";
    const code = typeof body.code === "string" ? body.code : "";
    const recoveryCode = typeof body.recoveryCode === "string" ? body.recoveryCode : "";

    if (!isUuid(challengeId)) throw new ApiError(400, "This sign-in attempt has expired. Start again.");
    if (!code && !recoveryCode) throw new ApiError(400, "Enter your authenticator code.");

    await checkRateLimit(clientKey(request, `mfa:${challengeId}`), 10, 15 * 60 * 1000);

    const rows = await query<ChallengeRow>(
      `SELECT c.id, c.user_id, c.used_at, c.expires_at, u.email, u.role, u.is_active,
              u.two_factor_secret, u.two_factor_last_step
       FROM auth_challenges c
       JOIN users u ON u.id = c.user_id
       WHERE c.id = $1 LIMIT 1`,
      [challengeId],
    );
    const challenge = rows[0];
    if (!challenge || challenge.used_at || new Date(challenge.expires_at).getTime() < Date.now()) {
      throw new ApiError(400, "This sign-in attempt has expired. Start again.");
    }
    if (!challenge.is_active) throw new ApiError(403, "This account is deactivated.");
    if (!challenge.two_factor_secret) throw new ApiError(400, "Two-factor is not enrolled on this account.");

    // Lockout: too many recent failed second-factor attempts for this account.
    const failures = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM auth_attempts
       WHERE user_id = $1 AND stage IN ('mfa', 'recovery') AND outcome = 'failure'
         AND created_at > now() - interval '15 minutes'`,
      [challenge.user_id],
    );
    if (failures[0].count >= MAX_MFA_FAILURES) {
      await query(
        `INSERT INTO auth_attempts (email, user_id, ip, outcome, stage, reason)
         VALUES ($1, $2, $3, 'locked', 'mfa', 'too_many_failures')`,
        [challenge.email, challenge.user_id, ip],
      );
      throw new ApiError(429, "Too many incorrect codes. Try again in 15 minutes.");
    }

    let verified = false;
    const usedRecovery = !code;

    if (code) {
      const secret = decryptSecret(challenge.two_factor_secret);
      const lastStep = challenge.two_factor_last_step ? Number(challenge.two_factor_last_step) : null;
      const result = verifyTotp(secret, code, lastStep);
      if (result.ok && result.step) {
        await query("UPDATE users SET two_factor_last_step = $2 WHERE id = $1", [challenge.user_id, result.step]);
        verified = true;
      }
    } else {
      const normalizedHash = hashRecoveryCode(recoveryCode);
      const candidates = await query<{ id: string; code_hash: string }>(
        "SELECT id, code_hash FROM user_recovery_codes WHERE user_id = $1 AND used_at IS NULL",
        [challenge.user_id],
      );
      const submitted = Buffer.from(normalizedHash, "hex");
      const match = candidates.find((candidate) => {
        const stored = Buffer.from(candidate.code_hash, "hex");
        return stored.length === submitted.length && timingSafeEqual(stored, submitted);
      });
      if (match) {
        await query("UPDATE user_recovery_codes SET used_at = now() WHERE id = $1 AND used_at IS NULL", [match.id]);
        const remaining = await query<{ count: number }>(
          "SELECT COUNT(*)::int AS count FROM user_recovery_codes WHERE user_id = $1 AND used_at IS NULL",
          [challenge.user_id],
        );
        await recordAuditEvent({
          event_type: "auth.recovery_code_used",
          actorId: challenge.user_id,
          actorEmail: challenge.email,
          targetUserId: challenge.user_id,
          targetEmail: challenge.email,
          ip,
          details: { remaining: remaining[0].count },
        });
        verified = true;
      }
    }

    if (!verified) {
      await query(
        `INSERT INTO auth_attempts (email, user_id, ip, outcome, stage, reason)
         VALUES ($1, $2, $3, 'failure', $4, 'invalid_code')`,
        [challenge.email, challenge.user_id, ip, usedRecovery ? "recovery" : "mfa"],
      );
      await recordAuditEvent({
        event_type: "auth.mfa_failed",
        actorId: challenge.user_id,
        actorEmail: challenge.email,
        targetUserId: challenge.user_id,
        targetEmail: challenge.email,
        ip,
        details: { method: usedRecovery ? "recovery" : "totp" },
      });
      return jsonError(401, usedRecovery ? "That recovery code is not valid." : "That code is not valid.");
    }

    // Single-use challenge so a captured code or challenge cannot be replayed.
    const used = await query<{ id: string }>(
      "UPDATE auth_challenges SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id",
      [challenge.id],
    );
    if (!used[0]) throw new ApiError(400, "This sign-in attempt has already been used. Start again.");

    await createSession(challenge.user_id);
    await query("UPDATE users SET last_login_at = now() WHERE id = $1", [challenge.user_id]);
    await query(
      `INSERT INTO auth_attempts (email, user_id, ip, outcome, stage)
       VALUES ($1, $2, $3, 'success', $4)`,
      [challenge.email, challenge.user_id, ip, usedRecovery ? "recovery" : "mfa"],
    );
    await recordAuditEvent({
      event_type: "auth.login",
      actorId: challenge.user_id,
      actorEmail: challenge.email,
      targetUserId: challenge.user_id,
      targetEmail: challenge.email,
      ip,
      details: { twoFactor: true, method: usedRecovery ? "recovery" : "totp" },
    });

    return Response.json({ ok: true, redirectTo: "/dashboard" });
  });
}
