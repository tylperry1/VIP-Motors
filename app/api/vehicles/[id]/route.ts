import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getVehicle, updateVehicle, validateVehicleInput } from "@/lib/vehicles";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    const vehicle = await getVehicle(id);
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");
    return Response.json({ vehicle });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request);
    const result = validateVehicleInput(body);
    if (!result.ok) {
      throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    }
    await updateVehicle(id, result.values, user.id);
    return Response.json({ ok: true });
  });
}
