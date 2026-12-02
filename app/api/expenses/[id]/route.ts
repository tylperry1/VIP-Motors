import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { deleteStoredDocument } from "@/lib/blob";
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
    for (const document of documents) {
      try {
        await deleteStoredDocument(document.storage_path);
      } catch (error) {
        console.error("[expenses] failed to delete blob", document.storage_path, error);
        throw new ApiError(502, "Could not remove the receipt from storage. Nothing was deleted.");
      }
    }

    await query("DELETE FROM expenses WHERE id = $1", [id]);
    return Response.json({ ok: true });
  });
}
