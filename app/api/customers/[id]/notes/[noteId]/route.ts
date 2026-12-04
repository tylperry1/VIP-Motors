import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteCustomerNote, getCustomer } from "@/lib/customers";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string; noteId: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id, noteId } = await params;
    if (!isUuid(id) || !isUuid(noteId)) throw new ApiError(404, "Note not found.");
    const customer = await getCustomer(id);
    if (!customer) throw new ApiError(404, "Customer not found.");
    const deleted = await deleteCustomerNote(id, noteId);
    if (!deleted) throw new ApiError(404, "Note not found.");
    return Response.json({ ok: true });
  });
}
