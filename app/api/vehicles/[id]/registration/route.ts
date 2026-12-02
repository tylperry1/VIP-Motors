import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  findConflicts,
  latestEvent,
  listEvents,
  listLookupsForVehicle,
  providerStatuses,
} from "@/lib/registration/data";
import { getVehicle } from "@/lib/vehicles";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");

    const vehicle = await getVehicle(id);
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");

    const url = new URL(request.url);
    const state = (url.searchParams.get("state") ?? "").toUpperCase();
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";

    const [allEvents, filtered, providers, lookups] = await Promise.all([
      listEvents(id),
      listEvents(id, { state, from, to }),
      providerStatuses(),
      listLookupsForVehicle(id, 10),
    ]);

    // Conflicts are computed across the full history so a filter cannot hide one.
    const conflicts = findConflicts(allEvents);

    return Response.json(
      {
        events: filtered,
        latest: await latestEvent(filtered),
        conflicts,
        providers,
        lookups,
        vehicle: { id: vehicle.id, vin: vehicle.vin, state: vehicle.state },
        meta: {
          totalEvents: allEvents.length,
          states: [...new Set(allEvents.map((event) => event.state_code))].sort(),
          configuredProviders: providers.filter((provider) => provider.configured).length,
        },
      },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  });
}
