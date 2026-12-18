import { ApiError, apiHandler, checkRateLimit, clientKey } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { createRecoveryLink } from "@/lib/user-management";
import { isUuid } from "@/lib/validation";
import { appOrigin } from "@/lib/app-origin";

type Params = { params: Promise<{ id: string }> };

export const runtime = "nodejs";

/** Generates a single-use recovery link. Earlier unused links are revoked. */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const admin = await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "User not found.");
    await checkRateLimit(clientKey(request, `users:reset-link:${admin.id}:${id}`), 10, 15 * 60 * 1000);
    const link = await createRecoveryLink(admin, id, appOrigin(request), clientIp(request));
    await recordAuditEvent({
      event_type: "user.password_reset_link_created",
      actorId: admin.id,
      actorEmail: admin.email,
      targetUserId: id,
      ip: clientIp(request),
      details: { expiresAt: link.expiresAt },
    });
    return Response.json({ url: link.url, expiresAt: link.expiresAt });
  });
}
