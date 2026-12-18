import { createHash, randomBytes } from "node:crypto";
import { ApiError, apiHandler } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { query, withTransaction } from "@/lib/db";
import { queueEmail } from "@/lib/email";
import { canManageRole, type UserRole } from "@/lib/roles";
import { isUuid } from "@/lib/validation";
import { appOrigin } from "@/lib/app-origin";

type Params = { params: Promise<{ id: string }> };

export const runtime = "nodejs";

/** Admin-triggered single-use password reset link. The email is queued after commit. */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const admin = await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "User not found.");

    const rows = await query<{ id: string; name: string; email: string; role: UserRole; is_active: boolean }>(
      "SELECT id, name, email, role, is_active FROM users WHERE id = $1 LIMIT 1",
      [id],
    );
    const user = rows[0];
    if (!user) throw new ApiError(404, "User not found.");
    if (!user.is_active) throw new ApiError(400, "This user is deactivated.");

    // Administrators cannot reset accounts they are not allowed to manage
    // (other administrators and Master Admins). They may reset their own link.
    if (user.id !== admin.id && !canManageRole(admin.role, user.role)) {
      throw new ApiError(403, "You cannot generate a password reset link for this account.");
    }

    const token = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await withTransaction(async (client) => {
      await client.query("UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [user.id]);
      await client.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_by)
         VALUES ($1, $2, $3, $4)`,
        [user.id, tokenHash, expiresAt.toISOString(), admin.id],
      );
    });

    await recordAuditEvent({
      event_type: "user.password_reset_link_created",
      actorId: admin.id,
      actorEmail: admin.email,
      targetUserId: user.id,
      targetEmail: user.email,
      ip: clientIp(request),
      details: { expiresAt: expiresAt.toISOString() },
    });

    const origin = appOrigin(request);
    const url = `${origin}/reset-password?token=${token}`;
    const queued = await queueEmail({
      type: "password_reset",
      to: user.email,
      toName: user.name,
      userId: user.id,
      variables: { name: user.name || "there", action_url: url, expires_in: "60 minutes" },
      idempotencyKey: `password-reset:${user.id}:${tokenHash.slice(0, 24)}`,
      critical: true,
      attemptNow: true,
    }).catch(() => ({ id: null, status: "failed", duplicate: false }));

    return Response.json({ url, expiresAt: expiresAt.toISOString(), emailStatus: queued.status, emailId: queued.id });
  });
}
