import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { deleteTemplateOverride, renderPreview, saveTemplateOverride } from "@/lib/email";
import { emailTemplateDefinition } from "@/lib/email-templates";

export const runtime = "nodejs";

type Params = { params: Promise<{ type: string }> };

/** Global template administration requires an explicit manage grant (or Master Admin). */
export async function PUT(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("administration:manage", "Only Master Admin or explicitly authorized administrators can manage global email templates.");
    const { type } = await params;
    if (!emailTemplateDefinition(type)) return Response.json({ error: "Unknown template." }, { status: 404 });
    const body = await readJson(request);
    const override = await saveTemplateOverride(type, body, user);
    const preview = await renderPreview(type);
    return Response.json({ template: override, preview });
  }, { request, module: "email" });
}

export async function DELETE(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("administration:manage", "Only Master Admin or explicitly authorized administrators can manage global email templates.");
    const { type } = await params;
    if (!emailTemplateDefinition(type)) return Response.json({ error: "Unknown template." }, { status: 404 });
    await deleteTemplateOverride(type);
    return Response.json({ ok: true });
  }, { request, module: "email" });
}
