import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createExpense, getExpenseTotals, listExpenses, validateExpenseInput } from "@/lib/expenses";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const result = await listExpenses({
      from: url.searchParams.get("from") ?? "",
      to: url.searchParams.get("to") ?? "",
      category: url.searchParams.get("category") ?? "",
      search: url.searchParams.get("search") ?? "",
      vehicleId: url.searchParams.get("vehicleId") ?? "",
      page: Number(url.searchParams.get("page") ?? "1") || 1,
    });
    const totals = await getExpenseTotals();
    return Response.json({ ...result, totals });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateExpenseInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const id = await createExpense(result.values, user.id);
    return Response.json({ expense: { id } }, { status: 201 });
  });
}
