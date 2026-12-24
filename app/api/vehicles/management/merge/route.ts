import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { mergeVehicles } from "@/lib/vehicle-management";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("vehicles:edit");
    const body = await readJson(request);
    const result = await mergeVehicles(user, access, {
      primaryId: body.primaryId,
      secondaryIds: body.secondaryIds,
      resolutions: body.resolutions,
      confirm: body.confirm,
      confirmText: body.confirmText,
    });
    return Response.json(result);
  });
}
