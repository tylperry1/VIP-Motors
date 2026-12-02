import { ApiError, apiHandler } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { query } from "@/lib/db";
import { requireActorReauth } from "@/lib/security-reauth";
import { isUuid } from "@/lib/validation";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const actor = await requireMasterAdmin();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "User not found.");

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 5) throw new ApiError(400, "Record a short reason for revoking these codes.");

    await requireActorReauth(actor.id, body);

    const target = await query<{ email: string }>("SELECT email FROM users WHERE id = $1 LIMIT 1", [id]);
    if (!target[0]) throw new ApiError(404, "User not found.");

    const revoked = await query<{ count: number }>(
      `WITH updated AS (
         UPDATE user_recovery_codes SET used_at = now()
         WHERE user_id = $1 AND used_at IS NULL
         RETURNING 1
       )
       SELECT COUNT(*)::int AS count FROM updated`,
      [id],
    );

    await recordAuditEvent({
      event_type: "security.recovery_codes_revoked",
      actorId: actor.id,
      actorEmail: actor.email,
      targetUserId: id,
      targetEmail: target[0].email,
      ip: clientIp(request),
      details: { reason, revoked: revoked[0]?.count ?? 0 },
    });

    return Response.json({ ok: true, revoked: revoked[0]?.count ?? 0 });
  });
}
