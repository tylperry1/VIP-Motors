import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import {
  getBmvTemplate,
  setBmvTemplateActive,
  updateBmvTemplate,
  validateBmvTemplateInput,
} from "@/lib/bmv-documents";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("bmv:view");
    await requireUser();
    const { id } = await params;
    const template = await getBmvTemplate(id);
    if (!template) throw new ApiError(404, "Workflow template not found.");
    return Response.json({ template });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("bmv:manage");
    const user = await requireAdmin();
    const { id } = await params;
    const body = await readJson(request);
    if (Object.keys(body).length === 1 && typeof body.active === "boolean") {
      const template = await setBmvTemplateActive(id, body.active, user);
      return Response.json({ template });
    }
    const result = validateBmvTemplateInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const template = await updateBmvTemplate(id, result.values, user);
    return Response.json({ template });
  });
}
