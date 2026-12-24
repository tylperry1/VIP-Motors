import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { getVehicle, updateVehicle, validateVehicleInput } from "@/lib/vehicles";
import { requireAccess } from "@/lib/access";
import { assertLocationAllowed, requireVehicleInScope } from "@/lib/record-scope";

export const dynamic = "force-dynamic";

async function findLocationIdByName(name: string | null): Promise<string | null> {
  const value = (name ?? "").trim();
  if (!value) return null;
  const rows = await query<{ id: string }>(
    "SELECT id FROM locations WHERE lower(name) = lower($1) LIMIT 1",
    [value],
  );
  return rows[0]?.id ?? null;
}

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
    const { user, access } = await requireAccess("vehicles:edit");
    const { id } = await params;
    await requireVehicleInScope(id, user.id);
    const body = await readJson(request);
    const bodyLocation = typeof body.dealership_location_id === "string" ? body.dealership_location_id : "";
    if (bodyLocation) await assertLocationAllowed(bodyLocation, { id: user.id, role: user.role });
    const result = validateVehicleInput(body);
    if (!result.ok) {
      throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    }
    if (!access.allLocations) {
      const locationId = await findLocationIdByName(result.values.dealership_location);
      if (!locationId || !access.locationIds.includes(locationId)) {
        throw new ApiError(403, "You can only use dealership locations assigned to you.", {
          dealership_location: "Select a dealership location assigned to you.",
        });
      }
    }
    await updateVehicle(id, result.values, user.id, {
      confirmDealChange: body.confirm_deal_change === true || body.confirm_deal_change === "true",
    });
    return Response.json({ ok: true });
  });
}
