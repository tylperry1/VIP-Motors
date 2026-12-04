import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { deleteStoredDocuments } from "@/lib/blob";
import { getExpense, updateExpense, validateExpense } from "@/lib/expenses";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Expense not found.");
    const expense = await getExpense(id);
    if (!expense) throw new ApiError(404, "Expense not found.");
    return Response.json({ expense });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Expense not found.");
    const existing = await getExpense(id);
    if (!existing) throw new ApiError(404, "Expense not found.");

    const body = await readJson(request);
    const result = validateExpense(body);
    if (!result.ok) {
      return Response.json({ error: "Please correct the highlighted fields.", fields: result.errors }, { status: 400 });
    }
    await updateExpense(id, result.values);
    return Response.json({ expense: await getExpense(id) });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Expense not found.");
    const existing = await getExpense(id);
    if (!existing) throw new ApiError(404, "Expense not found.");

    const documents = await query<{ storage_path: string }>(
      "SELECT storage_path FROM documents WHERE expense_id = $1",
      [id],
    );
    const failed = await deleteStoredDocuments(documents.map((document) => document.storage_path));
    if (failed.length > 0) {
      console.error("[expenses] failed to delete blobs", failed);
      throw new ApiError(
        502,
        `${failed.length} of ${documents.length} receipt files could not be removed from storage. The expense was not deleted; retry to finish.`,
      );
    }

    await query("DELETE FROM record_notes WHERE record_type = 'expense' AND record_id = $1", [id]);
    await query("DELETE FROM expenses WHERE id = $1", [id]);
    return Response.json({ ok: true });
  });
}
