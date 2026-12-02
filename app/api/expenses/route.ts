import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createExpense, listExpenses, validateExpense } from "@/lib/expenses";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const result = await listExpenses({
      search: url.searchParams.get("search") ?? "",
      category: url.searchParams.get("category") ?? "",
      locationId: url.searchParams.get("location") ?? "",
      reimbursementStatus: url.searchParams.get("reimbursement") ?? "",
      from: url.searchParams.get("from") ?? "",
      to: url.searchParams.get("to") ?? "",
      page: Number(url.searchParams.get("page") ?? "1") || 1,
      pageSize: Number(url.searchParams.get("pageSize") ?? "") || undefined,
    });
    return Response.json(result);
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateExpense(body);
    if (!result.ok) {
      return Response.json({ error: "Please correct the highlighted fields.", fields: result.errors }, { status: 400 });
    }
    const id = await createExpense(result.values, user.id);
    return Response.json({ expense: { id } }, { status: 201 });
  });
}
