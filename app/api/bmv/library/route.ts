import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  createBmvLibraryForm,
  listBmvLibraryForms,
  validateBmvLibraryFormInput,
} from "@/lib/bmv-documents";
import {
  parseBmvBoolean,
  parseBmvTemplateIds,
  readBmvFormData,
} from "@/lib/bmv-upload";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("bmv:view");
    await requireUser();
    const url = new URL(request.url);
    const forms = await listBmvLibraryForms({
      state: url.searchParams.get("state") ?? "",
      documentType: url.searchParams.get("documentType") ?? "",
      workflowType: url.searchParams.get("workflowType") ?? "",
      search: url.searchParams.get("search") ?? "",
      includeArchived: ["1", "true"].includes(url.searchParams.get("includeArchived") ?? ""),
    });
    return Response.json({ forms });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("bmv:manage");
    const user = await requireUser();
    const { form, file } = await readBmvFormData(request);
    const result = validateBmvLibraryFormInput({
      name: form.get("name"),
      state_code: form.get("state_code"),
      document_type: form.get("document_type"),
      workflow_type: form.get("workflow_type"),
      description: form.get("description"),
      notes: form.get("notes"),
      active: parseBmvBoolean(form.get("active"), true),
      template_ids: parseBmvTemplateIds(form),
    });
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const libraryForm = await createBmvLibraryForm(result.values, file, user);
    return Response.json({ form: libraryForm }, { status: 201 });
  });
}
