import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { createChargeOff, listChargeOffs } from "@/lib/charge-offs";
import { accessLocationScope } from "@/lib/location-filter";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireAccess("customers:view", "You do not have permission to view customer accounts.");
    const url = new URL(request.url);
    const chargeOffs = await listChargeOffs({
      customerId: url.searchParams.get("customerId"),
      vehicleId: url.searchParams.get("vehicleId"),
      locationScope: accessLocationScope(access),
    });
    return Response.json({ charge_offs: chargeOffs });
  }, { request, module: "customers" });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("customers:edit", "You do not have permission to record a charge-off.");
    const body = (await readJson(request)) as Record<string, unknown>;
    if (!body || typeof body !== "object") throw new ApiError(400, "Expected a JSON body.");
    const chargeOff = await createChargeOff(body, user, access);
    return Response.json({ charge_off: chargeOff }, { status: 201 });
  }, { request, module: "customers" });
}
