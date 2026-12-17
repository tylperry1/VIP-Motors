import { apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { clientIp } from "@/lib/audit";
import { createRole, listRoles } from "@/lib/user-management";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireAdmin();
    const roles = await listRoles();
    return Response.json({ roles });
  });
}

/** Creates a custom role with a custom permission combination. */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const actor = await requireAdmin();
    const body = await readJson(request);
    const result = await createRole(actor, body, clientIp(request));
    return Response.json({ role: result.role }, { status: 201 });
  });
}
