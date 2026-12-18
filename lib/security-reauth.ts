import { timingSafeEqual } from "node:crypto";
import { ApiError } from "./api";
import { query } from "./db";
import { verifyPassword } from "./password";
import { decryptSecret, hashRecoveryCode, verifyTotp } from "./two-factor";

type ActorRow = {
  password_hash: string;
  two_factor_secret: string | null;
  two_factor_last_step: string | null;
};

/**
 * Re-authenticates the administrator performing a sensitive security change.
 * Password is always required; when the administrator has 2FA enabled, a live
 * TOTP code (or one of their unused recovery codes) is required as well.
 */
export async function requireActorReauth(
  actorId: string,
  input: { password?: unknown; code?: unknown; recoveryCode?: unknown },
): Promise<void> {
  const password = typeof input.password === "string" ? input.password : "";
  const code = typeof input.code === "string" ? input.code.trim() : "";
  const recoveryCode = typeof input.recoveryCode === "string" ? input.recoveryCode : "";

  if (!password) throw new ApiError(400, "Confirm your password to continue.");

  const rows = await query<ActorRow>(
    "SELECT password_hash, two_factor_secret, two_factor_last_step FROM users WHERE id = $1 LIMIT 1",
    [actorId],
  );
  const actor = rows[0];
  if (!actor) throw new ApiError(401, "You must be signed in.");
  if (!(await verifyPassword(password, actor.password_hash))) {
    throw new ApiError(403, "Your password is not correct.");
  }

  if (!actor.two_factor_secret) return;

  if (code) {
    const secret = decryptSecret(actor.two_factor_secret);
    const lastStep = actor.two_factor_last_step ? Number(actor.two_factor_last_step) : null;
    const result = verifyTotp(secret, code, lastStep);
    if (!result.ok || !result.step) throw new ApiError(403, "That authenticator code is not valid.");
    await query("UPDATE users SET two_factor_last_step = $2 WHERE id = $1", [actorId, result.step]);
    return;
  }

  if (recoveryCode) {
    const hash = hashRecoveryCode(recoveryCode);
    const codes = await query<{ id: string; code_hash: string }>(
      "SELECT id, code_hash FROM user_recovery_codes WHERE user_id = $1 AND used_at IS NULL",
      [actorId],
    );
    const submitted = Buffer.from(hash, "hex");
    const match = codes.find((entry) => {
      const stored = Buffer.from(entry.code_hash, "hex");
      return stored.length === submitted.length && timingSafeEqual(stored, submitted);
    });
    if (!match) throw new ApiError(403, "That recovery code is not valid.");
    await query("UPDATE user_recovery_codes SET used_at = now() WHERE id = $1", [match.id]);
    return;
  }

  throw new ApiError(400, "Enter your authenticator code to continue.");
}
