import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/validation";
import { recordVehicleSale, validateVehicleSale } from "@/lib/vehicle-sales";
import { getVehicleOwnershipHistory } from "@/lib/vehicles";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");

    const body = await readJson(request);
    const result = validateVehicleSale(body);
    if (!result.ok) {
      return Response.json(
        { error: "Please correct the highlighted fields.", fields: result.errors },
        { status: 400 },
      );
    }

    const outcome = await recordVehicleSale(id, result.values);
    if (!outcome.ok && outcome.reason === "vehicle") {
      throw new ApiError(404, "Vehicle not found.");
    }
    if (!outcome.ok) {
      return Response.json(
        {
          error: "Please correct the highlighted fields.",
          fields: { customer_id: "Selected customer not found." },
        },
        { status: 400 },
      );
    }

    return Response.json({ owners: await getVehicleOwnershipHistory(id) }, { status: 201 });
  });
}
