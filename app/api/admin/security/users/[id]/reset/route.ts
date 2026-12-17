import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { query } from "@/lib/db";
import { requireActorReauth } from "@/lib/security-reauth";
import { isUuid } from "@/lib/validation";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const actor = await requireMasterAdmin();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "User not found.");
    if (id === actor.id) {
      throw new ApiError(400, "Reset your own two-factor enrolment from Account Security.");
    }

    const body = await readJson(request);
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 5) throw new ApiError(400, "Record a short reason for this reset.");

    await requireActorReauth(actor.id, body);

    const target = await query<{ id: string; email: string; two_factor_enabled_at: string | null }>(
      "SELECT id, email, two_factor_enabled_at FROM users WHERE id = $1 LIMIT 1",
      [id],
    );
    if (!target[0]) throw new ApiError(404, "User not found.");

    await query(
      `UPDATE users
       SET two_factor_secret = NULL, two_factor_pending_secret = NULL,
           two_factor_enabled_at = NULL, two_factor_last_step = NULL,
           session_version = session_version + 1
       WHERE id = $1`,
      [id],
    );
    await query("DELETE FROM user_recovery_codes WHERE user_id = $1", [id]);
    await query(
      "UPDATE auth_challenges SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
      [id],
    );

    await recordAuditEvent({
      event_type: "security.2fa_reset",
      actorId: actor.id,
      actorEmail: actor.email,
      targetUserId: id,
      targetEmail: target[0].email,
      ip: clientIp(request),
      details: { reason, wasEnrolled: Boolean(target[0].two_factor_enabled_at) },
    });

    return Response.json({ ok: true });
  });
}
