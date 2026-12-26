import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireSmartFormsAdmin } from "@/lib/smart-forms-api";
import { getSmartFormTemplate, updateSmartFormTemplate } from "@/lib/smart-forms";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireSmartFormsAdmin();
    const { id } = await params;
    const template = await getSmartFormTemplate(id);
    if (!template) throw new ApiError(404, "Form template not found.");
    return Response.json({ template });
  }, { module: "documents" });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireSmartFormsAdmin();
    const { id } = await params;
    const body = await readJson(request);
    const allowed = ["state_code", "name", "form_number", "category", "description", "active"];
    const input = Object.fromEntries(Object.entries(body).filter(([key]) => allowed.includes(key)));
    const template = await updateSmartFormTemplate(id, input, user);
    return Response.json({ template });
  }, { request, module: "documents" });
}
