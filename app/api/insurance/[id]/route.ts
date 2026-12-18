import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccessAny } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { getInsuranceDetail, updateInsuranceDetail } from "@/lib/insurance";
import { isUuid } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { access } = await requireAccessAny(["titles:view", "vehicles:view"]);
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Insurance transaction not found.");
    const transaction = await getInsuranceDetail(id, accessLocationScope(access));
    if (!transaction) throw new ApiError(404, "Insurance transaction not found.");
    return Response.json({ transaction });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccessAny(["titles:edit", "titles:create"]);
    const { id } = await params;
    const body = await readJson(request);
    const transaction = await updateInsuranceDetail(id, body, user, accessLocationScope(access));
    return Response.json({ transaction });
  }, { request, module: "insurance" });
}
