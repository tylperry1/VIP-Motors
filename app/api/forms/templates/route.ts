import { ApiError, apiHandler } from "@/lib/api";
import { canManageSmartForms, parseSmartFormUpload, requireSmartFormViewer, requireSmartFormsAdmin } from "@/lib/smart-forms-api";
import { createSmartFormTemplate, listSmartFormTemplates, smartFormCatalogMeta } from "@/lib/smart-forms";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireSmartFormViewer();
    const url = new URL(request.url);
    const wantsInactive = url.searchParams.get("includeInactive") === "1";
    if (wantsInactive && !canManageSmartForms(user, access)) {
      throw new ApiError(403, "Administrator access is required to view inactive forms.");
    }
    const templates = await listSmartFormTemplates({
      includeInactive: wantsInactive,
      state: url.searchParams.get("state"),
      category: url.searchParams.get("category"),
    });
    return Response.json({
      templates,
      can_manage: canManageSmartForms(user, access),
      ...smartFormCatalogMeta(),
    });
  }, { request, module: "documents" });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireSmartFormsAdmin();
    const { form, file } = await parseSmartFormUpload(request);
    const template = await createSmartFormTemplate({
      state_code: form.get("state_code"),
      name: form.get("name"),
      form_number: form.get("form_number"),
      category: form.get("category"),
      description: form.get("description"),
      active: form.get("active") === null ? true : String(form.get("active")) === "true" || String(form.get("active")) === "on" || String(form.get("active")) === "1",
      revision: form.get("revision"),
      effective_date: form.get("effective_date"),
      notes: form.get("notes"),
      field_mapping: form.get("field_mapping"),
      file,
    }, user);
    return Response.json({ template }, { status: 201 });
  }, { request, module: "documents" });
}
