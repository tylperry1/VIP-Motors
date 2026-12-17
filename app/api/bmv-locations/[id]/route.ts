import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  getBmvLocationUsage,
  setBmvLocationActive,
  updateBmvLocation,
  validateBmvLocationInput,
} from "@/lib/bmv-locations";
import { isAdminRole } from "@/lib/roles";
import { isUuid } from "@/lib/validation";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    if (!isAdminRole(user.role)) {
      throw new ApiError(403, "Administrator access is required to review BMV location usage.");
    }
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "BMV location not found.");
    const usage = await getBmvLocationUsage(id);
    if (!usage) throw new ApiError(404, "BMV location not found.");
    return Response.json(usage);
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("administration:edit");
    const user = await requireUser();
    if (!isAdminRole(user.role)) {
      throw new ApiError(403, "Administrator access is required to edit BMV locations.");
    }
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "BMV location not found.");
    const body = await readJson(request);

    if (!("name" in body) && typeof body.active === "boolean") {
      const location = await setBmvLocationActive(id, body.active);
      return Response.json({ location });
    }

    const result = validateBmvLocationInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const location = await updateBmvLocation(id, result.values);
    return Response.json({ location });
  });
}
