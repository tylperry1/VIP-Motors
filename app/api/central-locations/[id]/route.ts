import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { getCentralLocationProfile, updateCentralLocation } from "@/lib/central-locations";
import { isAdminRole } from "@/lib/roles";
import { isUuid, text } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("administration:view", "You do not have permission to view locations.");
    const { id } = await params;
    const source = text(new URL(_request.url).searchParams.get("source")) === "bmv" ? "bmv" : "location";
    if (!isUuid(id)) throw new ApiError(404, "Location not found.");
    const profile = await getCentralLocationProfile(source, id);
    if (!profile) throw new ApiError(404, "Location not found.");
    return Response.json({ ok: true, profile });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("administration:edit", "You do not have permission to manage locations.");
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Location not found.");
    const body = await readJson(request);
    const source = text(body.source) === "bmv" ? "bmv" : "location";
    if (source === "location" && !isAdminRole(user.role)) {
      throw new ApiError(403, "Only administrators can manage dealership and central locations.");
    }
    const result = await updateCentralLocation(source, id, body, user.id);
    return Response.json({ ok: true, ...result, location: result.record });
  });
}
