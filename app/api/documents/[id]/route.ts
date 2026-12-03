import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteStoredDocument } from "@/lib/blob";
import { query } from "@/lib/db";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Document not found.");

    const rows = await query<{ id: string; storage_path: string }>(
      "SELECT id, storage_path FROM documents WHERE id = $1 LIMIT 1",
      [id],
    );
    const document = rows[0];
    if (!document) throw new ApiError(404, "Document not found.");

    try {
      await deleteStoredDocument(document.storage_path);
    } catch (error) {
      console.error("[documents] blob delete failed", document.storage_path, error);
      throw new ApiError(502, "Could not delete the stored file. The document record was not removed; retry to finish.");
    }

    await query("DELETE FROM documents WHERE id = $1", [id]);
    return Response.json({ ok: true });
  });
}
