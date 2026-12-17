import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getVehicle, updateVehicle, validateVehicleInput } from "@/lib/vehicles";
import { requireAccess } from "@/lib/access";
import { assertLocationAllowed, requireVehicleInScope } from "@/lib/record-scope";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("vehicles:view");
    const { id } = await params;
    await requireVehicleInScope(id, user.id);
    const vehicle = await getVehicle(id);
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");
    return Response.json({ vehicle });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("vehicles:edit");
    const { id } = await params;
    await requireVehicleInScope(id, user.id);
    const body = await readJson(request);
    const bodyLocation = typeof body.dealership_location_id === "string" ? body.dealership_location_id : "";
    if (bodyLocation) await assertLocationAllowed(bodyLocation, { id: user.id, role: user.role });
    const result = validateVehicleInput(body);
    if (!result.ok) {
      throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    }
    await updateVehicle(id, result.values, user.id);
    return Response.json({ ok: true });
  });
}
