import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  setBmvLocationActive,
  updateBmvLocation,
  validateBmvLocationInput,
} from "@/lib/bmv-locations";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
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
