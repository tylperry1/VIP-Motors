import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { recordAuditEvent, clientIp } from "@/lib/audit";
import { importBulkVin } from "@/lib/bulk-vin-import";
import { query } from "@/lib/db";
import { assertLocationAllowed } from "@/lib/record-scope";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function inputFromBody(body: Record<string, unknown>): string {
  if (typeof body.input === "string") return body.input;
  if (Array.isArray(body.vins)) return body.vins.filter((value) => typeof value === "string").join("\n");
  return "";
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccess("vehicles:create", "You do not have permission to import vehicles.");
    await checkRateLimit(clientKey(request, `bulk-vin-import:${user.id}`), 30, 15 * 60 * 1000);

    const body = await readJson(request);
    const input = inputFromBody(body);
    if (!input.trim()) throw new ApiError(400, "Paste or upload at least one VIN to import.");

    const rawLocationId = typeof body.location_id === "string" ? body.location_id.trim() : "";
    if (!isUuid(rawLocationId)) {
      throw new ApiError(400, "Select a dealership location for the imported vehicles.");
    }
    await assertLocationAllowed(rawLocationId, { id: user.id, role: user.role });
    const locations = await query<{ id: string; name: string }>(
      "SELECT id, name FROM locations WHERE id = $1 AND active = true AND is_dealership = true LIMIT 1",
      [rawLocationId],
    );
    const location = locations[0];
    if (!location) {
      throw new ApiError(400, "Select an active dealership location for the imported vehicles.");
    }

    const result = await importBulkVin(input, {
      locationId: location.id,
      locationName: location.name,
      userId: user.id,
    });

    await recordAuditEvent({
      event_type: "vehicles.bulk_vin_import",
      actorId: user.id,
      actorEmail: user.email,
      details: {
        locationId: location.id,
        locationName: location.name,
        ...result.summary,
        importedVins: result.importedVehicles.map((vehicle) => vehicle.vin),
      },
      ip: clientIp(request),
    });

    return Response.json(result);
  });
}
