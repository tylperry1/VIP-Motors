import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { normalizeVin } from "@/lib/validation";

export const dynamic = "force-dynamic";

type DecodedVehicle = {
  vin: string;
  year: string;
  make: string;
  model: string;
  trim: string;
  bodyStyle: string;
  decoded: boolean;
  message: string;
  details: { label: string; value: string }[];
};

/**
 * Decoded results are cached per server instance. Combined with the form's
 * own de-duplication this keeps calls to the free NHTSA API to a minimum.
 */
const CACHE_LIMIT = 250;
const cache = new Map<string, DecodedVehicle>();

const STANDARD_VIN = /^[A-HJ-NPR-Z0-9]{17}$/;

function pick(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

const DETAIL_FIELDS: { key: string; label: string }[] = [
  { key: "VehicleType", label: "Vehicle type" },
  { key: "DriveType", label: "Drive type" },
  { key: "FuelTypePrimary", label: "Fuel type" },
  { key: "DisplacementL", label: "Engine size (L)" },
  { key: "EngineCylinders", label: "Cylinders" },
  { key: "Doors", label: "Doors" },
  { key: "Series", label: "Series" },
  { key: "Manufacturer", label: "Manufacturer" },
  { key: "PlantCountry", label: "Plant country" },
];

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    await checkRateLimit(clientKey(request, "vin-decode"), 60, 60 * 1000);

    const body = await readJson(request);
    const vin = normalizeVin(typeof body.vin === "string" ? body.vin : "");
    if (!STANDARD_VIN.test(vin)) {
      throw new ApiError(400, "Enter a complete 17-character VIN to decode.");
    }

    const cached = cache.get(vin);
    if (cached) return Response.json({ result: cached, cached: true });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response: Response;
    try {
      response = await fetch(
        `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${encodeURIComponent(vin)}?format=json`,
        { signal: controller.signal, cache: "no-store", headers: { Accept: "application/json" } },
      );
    } catch {
      throw new ApiError(504, "The VIN decoder did not respond. Enter the vehicle details manually.");
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      throw new ApiError(502, "The VIN decoder is unavailable right now. Enter the vehicle details manually.");
    }

    const payload = (await response.json().catch(() => null)) as
      | { Results?: Record<string, unknown>[] }
      | null;
    const row = payload?.Results?.[0] ?? {};

    const year = pick(row.ModelYear, 4);
    const make = pick(row.Make, 80);
    const model = pick(row.Model, 80);
    const trim = pick(row.Trim, 80);
    const bodyStyle = pick(row.BodyClass, 80);
    const decoded = Boolean(year || make || model);

    const details = DETAIL_FIELDS.map((field) => ({
      label: field.label,
      value: pick(row[field.key], 100),
    })).filter((entry) => entry.value.length > 0);

    const result: DecodedVehicle = {
      vin,
      year: /^\d{4}$/.test(year) ? year : "",
      make,
      model,
      trim,
      bodyStyle,
      decoded,
      message: decoded
        ? `Decoded ${[year, make, model].filter(Boolean).join(" ")} from NHTSA.`
        : "NHTSA could not decode this VIN. Enter the details manually.",
      details,
    };

    if (cache.size >= CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(vin, result);

    return Response.json({ result });
  });
}
