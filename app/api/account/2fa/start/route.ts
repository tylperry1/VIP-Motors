import QRCode from "qrcode";
import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { query } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { encryptSecret, generateTotpSecret, otpauthUrl } from "@/lib/two-factor";

export const runtime = "nodejs";

type Row = { password_hash: string; email: string; two_factor_enabled_at: string | null };

/**
 * Begins enrolment. The password is re-checked first (sensitive security
 * change), and the pending secret stays encrypted until a code is verified.
 */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const password = typeof body.password === "string" ? body.password : "";
    if (!password) throw new ApiError(400, "Enter your password to continue.", { password: "Password is required." });

    const rows = await query<Row>(
      "SELECT password_hash, email, two_factor_enabled_at FROM users WHERE id = $1 LIMIT 1",
      [user.id],
    );
    const account = rows[0];
    if (!account) throw new ApiError(404, "Account not found.");
    if (account.two_factor_enabled_at) throw new ApiError(409, "Two-factor authentication is already enabled.");

    const valid = await verifyPassword(password, account.password_hash);
    if (!valid) throw new ApiError(401, "That password is incorrect.", { password: "That password is incorrect." });

    const secret = generateTotpSecret();
    await query("UPDATE users SET two_factor_pending_secret = $2 WHERE id = $1", [
      user.id,
      encryptSecret(secret),
    ]);

    const url = otpauthUrl(secret, account.email);
    const qrSvg = await QRCode.toString(url, { type: "svg", margin: 1, width: 220 });

    await recordAuditEvent({
      event_type: "2fa.enrollment_started",
      actorId: user.id,
      actorEmail: user.email,
      targetUserId: user.id,
      targetEmail: user.email,
      ip: clientIp(request),
    });

    // The secret is only ever shown to the account owner, during enrolment.
    return Response.json({ otpauthUrl: url, qrSvg, secret, issuer: "VIP Motors", account: account.email });
  });
}
