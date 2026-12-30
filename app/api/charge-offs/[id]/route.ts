import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccessAny } from "@/lib/access";
import { getChargeOff, updateChargeOff } from "@/lib/charge-offs";
import { accessLocationScope } from "@/lib/location-filter";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { access } = await requireAccessAny(["customers:view", "titles:view"]);
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Charge-off not found.");
    const chargeOff = await getChargeOff(id, accessLocationScope(access));
    if (!chargeOff) throw new ApiError(404, "Charge-off not found.");
    return Response.json({ charge_off: chargeOff });
  }, { request, module: "customers" });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccessAny(["customers:view", "titles:view"]);
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Charge-off not found.");
    const existing = await getChargeOff(id, accessLocationScope(access));
    if (!existing) throw new ApiError(404, "Charge-off not found.");
    const body = (await readJson(request)) as Record<string, unknown>;
    if (!body || typeof body !== "object") throw new ApiError(400, "Expected a JSON body.");
    const chargeOff = await updateChargeOff(existing, body, user, access);
    return Response.json({ charge_off: chargeOff });
  }, { request, module: "customers" });
}
