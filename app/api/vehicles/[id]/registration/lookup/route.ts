import { ApiError, apiHandler, checkRateLimit, clientKey } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import {
  findConflicts,
  latestEvent,
  listEvents,
  listLookupsForVehicle,
  markProviderStatus,
  providerStatuses,
  recordLookup,
  saveEvents,
} from "@/lib/registration/data";
import { providersForState } from "@/lib/registration/providers";
import { getVehicle } from "@/lib/vehicles";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

/**
 * Refreshes registration records for a vehicle.
 *
 * Every configured provider is asked once. A provider that has no credentials
 * is reported as "not_configured" — it is never treated as a successful or
 * empty lookup, and no placeholder record is created. The response is 200 even
 * when nothing is configured, because that is a normal, honest state.
 */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    checkRateLimit(clientKey(request, "registration-lookup"), 30, 60_000);

    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");

    const vehicle = await getVehicle(id);
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");

    const body = (await request.json().catch(() => ({}))) as { plate_number?: unknown };
    const plateNumber =
      typeof body.plate_number === "string" && body.plate_number.trim()
        ? body.plate_number.trim().slice(0, 20).toUpperCase()
        : null;

    const enabledRows = await query<{ code: string }>(
      "SELECT code FROM registration_providers WHERE is_enabled = true",
    );
    const enabled = new Set(enabledRows.map((row) => row.code));

    const adapters = providersForState(vehicle.state).filter((adapter) => enabled.has(adapter.code));

    const results: {
      code: string;
      label: string;
      outcome: string;
      message: string;
      recordsFound: number;
      titleHistory: boolean;
    }[] = [];
    let added = 0;

    for (const adapter of adapters) {
      const outcome = await adapter.lookup({
        vin: vehicle.vin,
        plateNumber,
        stateCode: vehicle.state,
      });

      let inserted = 0;
      if (outcome.outcome === "success" && outcome.events.length > 0) {
        const saved = await saveEvents(id, adapter.code, outcome.events, user.id);
        inserted = saved.length;
        added += inserted;
      }

      await recordLookup({
        vehicleId: id,
        vin: vehicle.vin,
        plateNumber,
        providerCode: adapter.code,
        outcome: outcome.outcome,
        httpStatus: outcome.httpStatus ?? null,
        durationMs: outcome.durationMs ?? null,
        message: outcome.message,
        recordsFound: outcome.events.length,
        requestedBy: user.id,
      });

      await markProviderStatus(
        adapter.code,
        outcome.outcome === "not_configured" ? "not_configured" : outcome.outcome === "error" ? "error" : "configured",
        outcome.message,
      );

      results.push({
        code: adapter.code,
        label: adapter.label,
        outcome: outcome.outcome,
        message: outcome.message,
        recordsFound: outcome.events.length,
        titleHistory: adapter.titleHistory,
      });
    }

    if (results.length === 0) {
      results.push({
        code: "none",
        label: "No providers",
        outcome: "not_configured",
        message:
          "Every registration provider is disabled or unconfigured. No lookup was attempted and no record was created.",
        recordsFound: 0,
        titleHistory: false,
      });
    }

    const [events, providers, lookups] = await Promise.all([
      listEvents(id),
      providerStatuses(),
      listLookupsForVehicle(id, 10),
    ]);

    const configured = results.filter((result) => result.outcome !== "not_configured").length;
    const summary =
      configured === 0
        ? "No provider is configured for this environment, so no registration data was retrieved. Add provider credentials to enable lookups, or enter a record manually."
        : results.some((result) => result.outcome === "success")
          ? `${added} new record${added === 1 ? "" : "s"} stored from this lookup.`
          : "Providers responded but returned no new registration records.";

    return Response.json(
      {
        results,
        added,
        summary,
        events,
        latest: await latestEvent(events),
        conflicts: findConflicts(events),
        providers,
        lookups,
        meta: {
          totalEvents: events.length,
          states: [...new Set(events.map((event) => event.state_code))].sort(),
          configuredProviders: providers.filter((provider) => provider.configured).length,
        },
      },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  });
}
