import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { compareVehicles } from "@/lib/vehicle-management";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireAccess("vehicles:view");
    const body = await readJson(request);
    const vehicles = await compareVehicles(body.ids, access);
    return Response.json({ vehicles });
  });
}
