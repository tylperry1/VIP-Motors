import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { deleteCustomerNote, updateCustomerNote } from "@/lib/customer-notes";
import { assertRecordLocation } from "@/lib/record-scope";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; noteId: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:edit", "You do not have permission to edit customers.");
    const { id, noteId } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    if (!isUuid(noteId)) throw new ApiError(404, "Note not found.");
    await assertRecordLocation(id, "customer");
    const body = await readJson(request);
    const note = await updateCustomerNote(id, noteId, body.body, user);
    return Response.json({ note });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:edit", "You do not have permission to edit customers.");
    const { id, noteId } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    if (!isUuid(noteId)) throw new ApiError(404, "Note not found.");
    await assertRecordLocation(id, "customer");
    await deleteCustomerNote(id, noteId, user);
    return Response.json({ ok: true });
  });
}
