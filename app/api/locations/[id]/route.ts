import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { updateLocation, validateLocationPatchInput } from "@/lib/locations";
import { isAdminRole } from "@/lib/roles";
import { isUuid } from "@/lib/validation";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("administration:edit");
    const user = await requireUser();
    if (!isAdminRole(user.role)) throw new ApiError(403, "Only administrators can manage dealership locations.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Location not found.");
    const body = await readJson(request);
    const result = validateLocationPatchInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const location = await updateLocation(id, result.values, user.id);
    return Response.json({ location });
  });
}
