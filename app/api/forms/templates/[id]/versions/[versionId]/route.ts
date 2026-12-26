import { apiHandler, readJson } from "@/lib/api";
import { requireSmartFormsAdmin } from "@/lib/smart-forms-api";
import { updateSmartFormTemplateVersionMapping } from "@/lib/smart-forms";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; versionId: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireSmartFormsAdmin();
    const { id, versionId } = await params;
    const body = await readJson(request);
    const mapping = body.field_mapping !== undefined ? body.field_mapping : body.mapping !== undefined ? body.mapping : body;
    const template = await updateSmartFormTemplateVersionMapping(id, versionId, mapping, user);
    return Response.json({ template });
  }, { request, module: "documents" });
}
