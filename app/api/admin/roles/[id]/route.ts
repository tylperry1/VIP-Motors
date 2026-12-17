import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { clientIp } from "@/lib/audit";
import { updateRole } from "@/lib/user-management";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("users:view", "You do not have permission to view roles.");
    const { id } = await params;
    const roles = await (await import("@/lib/user-management")).listRoles();
    return Response.json({ role: roles.find((role) => role.id === id || role.key === id) ?? null });
  });
}

/** Renames a role or replaces its permission combination (Master Administrator only). */
export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user: actor } = await requireAccess("users:manage", "Only a Master Administrator can change role permissions.");
    const { id } = await params;
    const body = await readJson(request);
    const role = await updateRole(actor, id, body, clientIp(request));
    return Response.json({ role });
  });
}
