import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteExpense, getExpense, updateExpense, validateExpenseInput } from "@/lib/expenses";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("expenses:view");
    await requireUser();
    const { id } = await params;
    const { assertRecordLocation } = await import("@/lib/record-scope");
    await assertRecordLocation(id, "expense", user);
    const expense = await getExpense(id);
    if (!expense) throw new ApiError(404, "Expense not found.");
    return Response.json({ expense });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("expenses:edit");
    const user = await requireUser();
    const { id } = await params;
    const { assertRecordLocation } = await import("@/lib/record-scope");
    await assertRecordLocation(id, "expense");
    const body = await readJson(request);
    const result = validateExpenseInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    await updateExpense(id, result.values, user.id);
    return Response.json({ ok: true });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("expenses:delete");
    const user = await requireUser();
    const { id } = await params;
    const { assertRecordLocation } = await import("@/lib/record-scope");
    await assertRecordLocation(id, "expense");
    await deleteExpense(id, user);
    return Response.json({ ok: true });
  });
}
