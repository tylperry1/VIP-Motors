import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  archiveBmvLibraryForm,
  getBmvLibraryForm,
  updateBmvLibraryForm,
  validateBmvLibraryFormInput,
} from "@/lib/bmv-documents";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("bmv:view");
    await requireUser();
    const { id } = await params;
    const form = await getBmvLibraryForm(id);
    if (!form) throw new ApiError(404, "Library form not found.");
    return Response.json({ form });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("bmv:manage");
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request);
    const result = validateBmvLibraryFormInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const form = await updateBmvLibraryForm(id, result.values, user);
    return Response.json({ form });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("bmv:manage", "Only administrators can archive shared BMV library forms.");
    const user = await requireUser();
    const { id } = await params;
    await archiveBmvLibraryForm(id, true, user);
    return Response.json({ ok: true });
  });
}
