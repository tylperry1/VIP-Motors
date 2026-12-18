import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { clientIp } from "@/lib/audit";
import { createRecoveryLink, resendInvitation, revokeInvitationLinks } from "@/lib/user-management";
import { appOrigin } from "@/lib/app-origin";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Actions:
 *  - activate / deactivate
 *  - resend_invitation   -> new single-use invitation link
 *  - initiate_recovery   -> single-use password recovery link (60 minutes)
 *  - assign_role         -> { role }
 *  - assign_locations    -> { location_ids, all_locations }
 */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const actor = await requireAdmin();
    const { id } = await params;
    const body = await readJson(request);
    const action = typeof body.action === "string" ? body.action : "";
    const { updateManagedUser, setUserLocations } = await import("@/lib/user-management");
    if (action === "activate") {
      const user = await updateManagedUser(actor, id, { is_active: true }, clientIp(request));
      return Response.json({ user });
    }
    if (action === "deactivate") {
      const user = await updateManagedUser(actor, id, { is_active: false }, clientIp(request));
      return Response.json({ user });
    }
    if (action === "assign_role") {
      const user = await updateManagedUser(actor, id, { role: body.role }, clientIp(request));
      return Response.json({ user });
    }
    if (action === "assign_locations") {
      const user = await setUserLocations(actor, id, body.location_ids, body.all_locations, clientIp(request));
      return Response.json({ user });
    }
    if (action === "resend_invitation") {
      if (actor.id === id) throw new ApiError(400, "You cannot resend your own invitation.");
      await checkRateLimit(clientKey(request, `users:resend:${actor.id}:${id}`), 10, 15 * 60 * 1000);
      const invitation = await resendInvitation(actor, id, appOrigin(request), clientIp(request));
      return Response.json(invitation);
    }
    if (action === "initiate_recovery") {
      if (actor.id === id) throw new ApiError(400, "Use Account Security to change your own password.");
      await checkRateLimit(clientKey(request, `users:recovery:${actor.id}:${id}`), 10, 15 * 60 * 1000);
      const invitation = await createRecoveryLink(actor, id, appOrigin(request), clientIp(request));
      return Response.json(invitation);
    }
    if (action === "revoke_invitation") {
      await checkRateLimit(clientKey(request, `users:revoke:${actor.id}:${id}`), 10, 15 * 60 * 1000);
      const result = await revokeInvitationLinks(actor, id, clientIp(request));
      return Response.json({ ok: true, revoked: result.revoked, revokedCount: result.revokedCount });
    }
    throw new ApiError(400, "Choose a valid action.");
  });
}
