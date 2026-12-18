import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { correctCompensationRate } from "@/lib/earnings";
import { canManageTitleCompensation } from "@/lib/roles";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("earnings:view");
    if (!canManageTitleCompensation(access.role) && !access.master) {
      throw new ApiError(403, "Only the Master Administrator can correct compensation rates.");
    }
    const { id } = await params;
    const body = await readJson(request);
    const result = await correctCompensationRate(user, id, body);
    return Response.json(result);
  });
}
