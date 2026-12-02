import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createManualEvent, getEvent, listEvents } from "@/lib/registration/data";
import { validateManualEvent } from "@/lib/registration/validate";
import { getVehicle } from "@/lib/vehicles";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    return Response.json({ events: await listEvents(id) });
  });
}

/** Staff-entered records are always stored as unverified manual entries. */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");

    const vehicle = await getVehicle(id);
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");

    const body = await readJson(request);
    const values = validateManualEvent(body);
    const created = await createManualEvent(id, values, user.id);
    if (!created) throw new ApiError(500, "The record could not be saved.");

    const withNames = await getEvent(created.id);
    return Response.json({ event: withNames ?? created }, { status: 201 });
  });
}
