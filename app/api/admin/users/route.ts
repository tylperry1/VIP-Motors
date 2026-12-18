import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { clientIp } from "@/lib/audit";
import { createManagedUser, listManagedUsers } from "@/lib/user-management";
import { appOrigin } from "@/lib/app-origin";

export const dynamic = "force-dynamic";

/** Users & Permissions center: employee list and role definitions. */
export async function GET() {
  return apiHandler(async () => {
    await requireAdmin();
    const { users, roles } = await listManagedUsers();
    return Response.json({ users, roles });
  });
}

/**
 * Adds a dealership employee. No password is accepted: the new account gets a
 * single-use invitation link so the employee sets their own credentials.
 */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const actor = await requireAdmin();
    const body = await readJson(request);
    if (body.password) {
      throw new ApiError(400, "Passwords cannot be set by administrators. Use the invitation flow.");
    }
    if (!actor) throw new ApiError(401, "You must be signed in.");
    await checkRateLimit(clientKey(request, `users:create:${actor.id}`), 30, 15 * 60 * 1000);
    const result = await createManagedUser(actor, body, appOrigin(request), clientIp(request));
    return Response.json(result, { status: 201 });
  });
}
