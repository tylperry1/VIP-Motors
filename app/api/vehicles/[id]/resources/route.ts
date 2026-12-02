import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  pinResource,
  pinnedResources,
  suggestResourcesForVehicle,
  unpinResource,
} from "@/lib/resources";
import { getVehicle } from "@/lib/vehicles";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

async function requireVehicle(id: string) {
  if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
  const vehicle = await getVehicle(id);
  if (!vehicle) throw new ApiError(404, "Vehicle not found.");
  return vehicle;
}

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    const vehicle = await requireVehicle(id);

    const [pinned, suggestions] = await Promise.all([
      pinnedResources(vehicle.id),
      suggestResourcesForVehicle(vehicle),
    ]);
    return Response.json({ pinned, suggestions });
  });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const vehicle = await requireVehicle(id);

    const body = await readJson(request);
    const resourceId = typeof body.resourceId === "string" ? body.resourceId : "";
    if (!isUuid(resourceId)) throw new ApiError(400, "Select a resource to attach.");

    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
    await pinResource(vehicle.id, resourceId, user.id, note || null);

    const pinned = await pinnedResources(vehicle.id);
    return Response.json({ pinned }, { status: 201 });
  });
}

export async function DELETE(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    const vehicle = await requireVehicle(id);

    const resourceId = new URL(request.url).searchParams.get("resourceId") ?? "";
    if (!isUuid(resourceId)) throw new ApiError(400, "Select a resource to remove.");

    await unpinResource(vehicle.id, resourceId);
    return Response.json({ ok: true });
  });
}
