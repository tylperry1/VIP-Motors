import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { matchTitleScan, sanitizeScanFields } from "@/lib/title-scan";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireAccess("titles:edit", "You do not have permission to match scanned titles.");
    const body = await readJson(request);
    const input = body.fields && typeof body.fields === "object" ? body.fields : body;
    const scanned = sanitizeScanFields(input);
    if (!scanned.vin && !scanned.title_number && !(scanned.year && (scanned.make || scanned.model))) {
      throw new ApiError(400, "Enter a VIN, title number or vehicle year/make/model to search for matches.");
    }
    const result = await matchTitleScan(scanned, accessLocationScope(access));
    return Response.json({ ok: true, ...result });
  });
}
