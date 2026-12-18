import { ApiError, apiHandler, checkRateLimit, clientKey, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { previewBulkVinImport } from "@/lib/bulk-vin-import";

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
    await checkRateLimit(clientKey(request, `bulk-vin-preview:${user.id}`), 60, 60 * 1000);
    const body = await readJson(request);
    const input = inputFromBody(body);
    if (!input.trim()) throw new ApiError(400, "Paste or upload at least one VIN to import.");
    const preview = await previewBulkVinImport(input);
    return Response.json(preview);
  });
}
