import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { archiveVehicles } from "@/lib/vehicle-management";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("vehicles:edit");
    const body = await readJson(request);
    const result = await archiveVehicles(user, body.ids ?? (body.id ? [body.id] : []), access, {
      reason: typeof body.reason === "string" ? body.reason : null,
      confirm: body.confirm,
    });
    return Response.json(result);
  });
}
