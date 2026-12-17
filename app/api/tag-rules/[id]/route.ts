import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import { getTagRuleDetail, updateTagRule } from "@/lib/title-deadlines";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    const detail = await getTagRuleDetail(id);
    if (!detail) throw new ApiError(404, "Temporary tag rule not found.");
    return Response.json(detail);
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("administration:edit");
    const user = await requireAdmin();
    const { id } = await params;
    const body = await readJson(request);
    const rule = await updateTagRule(id, body, user.id);
    const detail = await getTagRuleDetail(id);
    return Response.json({ rule, versions: detail?.versions ?? [] });
  });
}
