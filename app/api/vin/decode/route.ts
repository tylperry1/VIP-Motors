import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { decodeVin, VinDecodeError } from "@/lib/vin-decode";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    await checkRateLimit(clientKey(request, "vin-decode"), 60, 60 * 1000);

    const body = await readJson(request);
    const vin = typeof body.vin === "string" ? body.vin : "";
    try {
      const { result, cached } = await decodeVin(vin);
      return Response.json(cached ? { result, cached: true } : { result });
    } catch (error) {
      if (error instanceof VinDecodeError) throw new ApiError(error.status, error.message);
      throw error;
    }
  });
}
