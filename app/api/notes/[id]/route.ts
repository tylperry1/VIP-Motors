import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteRecordNote } from "@/lib/record-notes";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Note not found.");
    const deleted = await deleteRecordNote(id);
    if (!deleted) throw new ApiError(404, "Note not found.");
    return Response.json({ ok: true });
  });
}
