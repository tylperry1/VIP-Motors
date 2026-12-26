import { apiHandler } from "@/lib/api";
import { parseSmartFormUpload, requireSmartFormsAdmin } from "@/lib/smart-forms-api";
import { addSmartFormTemplateVersion } from "@/lib/smart-forms";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireSmartFormsAdmin();
    const { id } = await params;
    const { form, file } = await parseSmartFormUpload(request);
    const template = await addSmartFormTemplateVersion(id, {
      revision: form.get("revision"),
      effective_date: form.get("effective_date"),
      notes: form.get("notes"),
      field_mapping: form.get("field_mapping"),
      file,
    }, user);
    return Response.json({ template }, { status: 201 });
  }, { request, module: "documents" });
}
