import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { linkExistingVehicleToCustomer } from "@/lib/customer-vehicles";
import { query } from "@/lib/db";
import { assertLocationAllowed, assertRecordLocation } from "@/lib/record-scope";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:edit", "You do not have permission to associate vehicles.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    await assertRecordLocation(id, "customer");
    const body = await readJson(request);
    const vehicleId = typeof body.vehicle_id === "string" ? body.vehicle_id.trim() : "";
    if (!isUuid(vehicleId)) {
      throw new ApiError(400, "Select a vehicle to associate.", { vehicle_id: "Select a vehicle." });
    }
    await assertRecordLocation(vehicleId, "vehicle");
    const rows = await query<{ id: string; dealership_location_id: string | null }>(
      "SELECT id, dealership_location_id FROM vehicles WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
      [vehicleId],
    );
    if (!rows[0]) throw new ApiError(404, "Vehicle not found.");
    await assertLocationAllowed(rows[0].dealership_location_id, user);
    const result = await linkExistingVehicleToCustomer(id, vehicleId, user);
    return Response.json(result);
  });
}
