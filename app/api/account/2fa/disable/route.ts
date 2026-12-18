import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { emailDateTime, emailOrigin, employeeEmailData, sendTemplateEmail } from "@/lib/email/service";
import { query } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { getSecuritySettings, isTwoFactorRequired } from "@/lib/security-policy";
import { decryptSecret, verifyTotp } from "@/lib/two-factor";

export const runtime = "nodejs";

type Row = {
  password_hash: string;
  two_factor_secret: string | null;
  two_factor_last_step: string | null;
};

/** Turns 2FA off. Refused while policy requires a second factor for this role. */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const settings = await getSecuritySettings();
    if (isTwoFactorRequired(user.role, settings)) {
      throw new ApiError(
        403,
        "Two-factor authentication is required for your role by platform policy. A Master Admin must change the policy before it can be disabled.",
      );
    }

    const body = await readJson(request);
    const password = typeof body.password === "string" ? body.password : "";
    const code = typeof body.code === "string" ? body.code : "";

    const rows = await query<Row>(
      "SELECT password_hash, two_factor_secret, two_factor_last_step FROM users WHERE id = $1 LIMIT 1",
      [user.id],
    );
    const account = rows[0];
    if (!account) throw new ApiError(404, "Account not found.");
    if (!account.two_factor_secret) throw new ApiError(409, "Two-factor authentication is not enabled.");

    const passwordOk = await verifyPassword(password, account.password_hash);
    if (!passwordOk) throw new ApiError(401, "That password is incorrect.", { password: "That password is incorrect." });

    const lastStep = account.two_factor_last_step ? Number(account.two_factor_last_step) : null;
    const result = verifyTotp(decryptSecret(account.two_factor_secret), code, lastStep);
    if (!result.ok) throw new ApiError(401, "That code is not valid.", { code: "That code is not valid." });

    await query(
      `UPDATE users
       SET two_factor_secret = NULL, two_factor_enabled_at = NULL,
           two_factor_pending_secret = NULL, two_factor_last_step = NULL
       WHERE id = $1`,
      [user.id],
    );
    await query("DELETE FROM user_recovery_codes WHERE user_id = $1", [user.id]);

    await recordAuditEvent({
      event_type: "2fa.disabled",
      actorId: user.id,
      actorEmail: user.email,
      targetUserId: user.id,
      targetEmail: user.email,
      ip: clientIp(request),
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
          { label: "Event", value: 'two-factor authentication was turned off' },
          { label: "Detected", value: detectedAt },
        ],
        values: { alert_summary: 'two-factor authentication was turned off', detected_at: detectedAt },
      }),
    }).catch(() => null);

    return Response.json({ ok: true });
  });
}
