import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { query } from "@/lib/db";
import { accessLocationScope, locationScopeMatches } from "@/lib/location-filter";
import { normalizeVin } from "@/lib/validation";
import { findVehicleByVin, getVehicle } from "@/lib/vehicles";
import {
  isVehicleUuid,
  parseVehicleQrPayload,
  vehicleQrAllowedOrigins,
  vehicleQrScanPath,
} from "@/lib/vehicle-qr-format";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/;

function invalidQrError(message = "Invalid QR code. Scan a VIP Motors vehicle QR code."): ApiError {
  return new ApiError(400, message, undefined, { code: "invalid_qr" });
}

function vehicleNotFoundError(): ApiError {
  return new ApiError(404, "Vehicle Not Found", undefined, { code: "vehicle_not_found" });
}

function accessDeniedError(): ApiError {
  return new ApiError(403, "Access denied. You do not have permission to view this vehicle.", undefined, {
    code: "access_denied",
  });
}

/**
 * Read-only vehicle QR/manual lookup. Reuses the existing vehicle lookup and
 * location scope rules. Never trusts a QR payload as proof of access.
 */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("vehicles:view", "You do not have permission to scan vehicle QR codes.");
    const body = await readJson(request);
    const rawPayload = typeof body.payload === "string" ? body.payload.trim() : "";
    const rawIdentifier = typeof body.identifier === "string" ? body.identifier.trim() : "";

    let vehicleId: string | null = null;
    let transactionId: string | null = null;
    let parsedAsQr = false;

    if (rawPayload) {
      const parsed = parseVehicleQrPayload(rawPayload, vehicleQrAllowedOrigins(request));
      if (!parsed.ok) throw invalidQrError(parsed.message);
      vehicleId = parsed.vehicleId;
      transactionId = parsed.transactionId;
      parsedAsQr = true;
    } else if (rawIdentifier) {
      if (rawIdentifier.length > 2048) throw invalidQrError("Enter a VIN, vehicle ID, or VIP Motors QR link.");
      const looksLikeUrl = /^https?:\/\//i.test(rawIdentifier) || rawIdentifier.includes("/vehicles/");
      if (looksLikeUrl) {
        const parsed = parseVehicleQrPayload(rawIdentifier, vehicleQrAllowedOrigins(request));
        if (!parsed.ok) throw invalidQrError(parsed.message);
        vehicleId = parsed.vehicleId;
        transactionId = parsed.transactionId;
        parsedAsQr = true;
      } else if (isVehicleUuid(rawIdentifier)) {
        vehicleId = rawIdentifier.toLowerCase();
      } else {
        const vin = normalizeVin(rawIdentifier);
        if (!VIN_PATTERN.test(vin)) {
          throw new ApiError(400, "Enter a 17-character VIN, a valid vehicle ID, or paste a VIP Motors QR link.", undefined, {
            code: "invalid_identifier",
          });
        }
        const match = await findVehicleByVin(vin);
        if (!match) throw vehicleNotFoundError();
        vehicleId = match.id;
      }
    } else {
      throw invalidQrError();
    }

    if (!vehicleId) throw vehicleNotFoundError();

    // Reuse the existing vehicle lookup. Archived/deleted vehicles are not returned.
    const vehicle = await getVehicle(vehicleId);
    if (!vehicle) throw vehicleNotFoundError();

    // Apply the same dealership location scope as the rest of the vehicle workspace.
    const scope = accessLocationScope(access);
    if (!locationScopeMatches(scope, vehicle.dealership_location_id)) {
      throw accessDeniedError();
    }

    if (transactionId) {
      const tx = await query<{ id: string }>(
        "SELECT id FROM title_transactions WHERE id = $1 AND vehicle_id = $2 AND deleted_at IS NULL LIMIT 1",
        [transactionId, vehicle.id],
      );
      if (!tx[0]) throw invalidQrError("Invalid QR code. The title transaction does not match this vehicle.");
    }

    const href = parsedAsQr || transactionId
      ? vehicleQrScanPath(vehicle.id, transactionId)
      : `/vehicles/${vehicle.id}`;

    return Response.json({
      ok: true,
      source: parsedAsQr ? "qr" : "manual",
      href,
      vehicle: {
        id: vehicle.id,
        vin: vehicle.vin,
        year: vehicle.year,
        make: vehicle.make,
        model: vehicle.model,
        label: [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" "),
        status: vehicle.status,
        dealership_location: vehicle.dealership_location || null,
      },
      scanned_by: user.id,
    });
  }, { request, module: "vehicles_titles" });
}
