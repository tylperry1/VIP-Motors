import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { emailDateTime, emailOrigin, employeeEmailData, sendTemplateEmail } from "@/lib/email/service";
import { query, withTransaction } from "@/lib/db";
import { decryptSecret, encryptSecret, generateRecoveryCodes, hashRecoveryCode, verifyTotp } from "@/lib/two-factor";

export const runtime = "nodejs";

type Row = { two_factor_pending_secret: string | null; two_factor_enabled_at: string | null };

/**
 * Verifies the first authenticator code and only then activates 2FA, returning
 * the recovery codes once. Nothing is enabled before this succeeds.
 */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const code = typeof body.code === "string" ? body.code : "";
    if (!code.trim()) throw new ApiError(400, "Enter the 6-digit code from your authenticator app.");

    const rows = await query<Row>(
      "SELECT two_factor_pending_secret, two_factor_enabled_at FROM users WHERE id = $1 LIMIT 1",
      [user.id],
    );
    const account = rows[0];
    if (!account) throw new ApiError(404, "Account not found.");
    if (account.two_factor_enabled_at) throw new ApiError(409, "Two-factor authentication is already enabled.");
    if (!account.two_factor_pending_secret) throw new ApiError(400, "Start the setup again to get a new code.");

    const secret = decryptSecret(account.two_factor_pending_secret);
    const result = verifyTotp(secret, code, null);
    if (!result.ok) {
      throw new ApiError(400, "That code could not be verified. Check your authenticator and try again.", {
        code: "That code could not be verified.",
      });
    }

    const recoveryCodes = generateRecoveryCodes(10);

    await withTransaction(async (client) => {
      await client.query(
        // Enrolment deliberately does not consume a login step: verifying the
        // setup code must not make the user's first sign-in fail.
        `UPDATE users
         SET two_factor_secret = $2,
             two_factor_enabled_at = now(),
             two_factor_pending_secret = NULL,
             two_factor_last_step = NULL
         WHERE id = $1`,
        [user.id, encryptSecret(secret)],
      );
      await client.query("DELETE FROM user_recovery_codes WHERE user_id = $1", [user.id]);
      for (const recoveryCode of recoveryCodes) {
        await client.query("INSERT INTO user_recovery_codes (user_id, code_hash) VALUES ($1, $2)", [
          user.id,
          hashRecoveryCode(recoveryCode),
        ]);
      }
    });

    await recordAuditEvent({
      event_type: "2fa.enrolled",
      actorId: user.id,
      actorEmail: user.email,
      targetUserId: user.id,
      targetEmail: user.email,
      ip: clientIp(request),
      details: { recoveryCodes: recoveryCodes.length },
    });
    const detectedAt = emailDateTime(new Date().toISOString());
    await sendTemplateEmail({
      key: "security_alert",
      to: { email: user.email, name: user.name },
      origin: emailOrigin(),
      actorId: user.id,
      userId: user.id,
      data: employeeEmailData({
        recipientName: user.name,
        actionUrl: `${emailOrigin()}/settings/account`,
        details: [
          { label: "Event", value: 'two-factor authentication was enabled' },
          { label: "Detected", value: detectedAt },
        ],
        values: { alert_summary: 'two-factor authentication was enabled', detected_at: detectedAt },
      }),
    }).catch(() => null);

    const response = Response.json({
      ok: true,
      recoveryCodes,
      message: "Two-factor authentication is now active.",
    });
    response.headers.append(
      "Set-Cookie",
      `vip_mfa_enrollment=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${
        process.env.NODE_ENV === "production" ? "; Secure" : ""
      }`,
    );
    return response;
  });
}
