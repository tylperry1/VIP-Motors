import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { clientIp } from "@/lib/audit";
import { createRecoveryLink, resendInvitation } from "@/lib/user-management";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function originFor(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? url.host;
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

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
      const invitation = await resendInvitation(actor, id, originFor(request), clientIp(request));
      return Response.json(invitation);
    }
    if (action === "initiate_recovery") {
      if (actor.id === id) throw new ApiError(400, "Use Account Security to change your own password.");
      const invitation = await createRecoveryLink(actor, id, originFor(request), clientIp(request));
      return Response.json(invitation);
    }
    throw new ApiError(400, "Choose a valid action.");
  });
}
