import { createHash, randomBytes } from "node:crypto";
import { ApiError, apiHandler } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { query } from "@/lib/db";
import { canManageRole, type UserRole } from "@/lib/roles";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export const runtime = "nodejs";

function originFor(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? url.host;
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const admin = await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "User not found.");

    const rows = await query<{ id: string; email: string; role: UserRole; is_active: boolean }>(
      "SELECT id, email, role, is_active FROM users WHERE id = $1 LIMIT 1",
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

    await query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_by)
       VALUES ($1, $2, $3, $4)`,
      [user.id, tokenHash, expiresAt.toISOString(), admin.id],
    );

    await recordAuditEvent({
      event_type: "user.password_reset_link_created",
      actorId: admin.id,
      actorEmail: admin.email,
      targetUserId: user.id,
      targetEmail: user.email,
      ip: clientIp(request),
      details: { expiresAt: expiresAt.toISOString() },
    });

    return Response.json({ url: `${originFor(request)}/reset-password?token=${token}`, expiresAt: expiresAt.toISOString() });
  });
}
