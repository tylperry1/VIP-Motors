import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { normalizeVin } from "@/lib/validation";

export const dynamic = "force-dynamic";

type DecodedVehicle = {
  vin: string;
  year: string;
  make: string;
  model: string;
  decoded: boolean;
  message: string;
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

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    checkRateLimit(clientKey(request, "vin-decode"), 60, 60 * 1000);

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
    const decoded = Boolean(year || make || model);

    const result: DecodedVehicle = {
      vin,
      year: /^\d{4}$/.test(year) ? year : "",
      make,
      model,
      decoded,
      message: decoded
        ? `Decoded ${[year, make, model].filter(Boolean).join(" ")} from NHTSA.`
        : "NHTSA could not decode this VIN. Enter the details manually.",
    };

    if (cache.size >= CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(vin, result);

    return Response.json({ result });
  });
}
