import { apiHandler, readJson } from "@/lib/api";
import { requireAccessAny } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { recordTitleBrand } from "@/lib/insurance";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccessAny(["titles:edit", "titles:create"]);
    const { id } = await params;
    const body = await readJson(request);
    const result = await recordTitleBrand(id, body, user, accessLocationScope(access));
    return Response.json({ transaction: result }, { status: 201 });
  }, { request, module: "insurance" });
}
