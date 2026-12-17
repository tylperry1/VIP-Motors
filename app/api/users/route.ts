import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { clientIp } from "@/lib/audit";
import { createManagedUser } from "@/lib/user-management";

export const dynamic = "force-dynamic";

function originFor(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? url.host;
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

/**
 * Creates a dealership employee through the existing invitation flow.
 * Administrators never choose or see a password; the employee sets their own.
 */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const actor = await requireAdmin();
    checkRateLimit(clientKey(request, `users:create:${actor.id}`), 30, 15 * 60 * 1000);
    const body = await readJson(request);
    if (body.password !== undefined && body.password !== "") {
      // An administrator-supplied password is not accepted. The invitation flow
      // is the only way a new account gets credentials.
      throw new ApiError(400, "Administrators cannot set passwords. Create the user and share the invitation link.");
    }
    const result = await createManagedUser(actor, body, originFor(request), clientIp(request));
    return Response.json(
      { id: result.user.id, user: result.user, invitationUrl: result.invitationUrl, invitationExpiresAt: result.invitationExpiresAt },
      { status: 201 },
    );
  });
}
