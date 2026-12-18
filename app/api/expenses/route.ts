import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { resolveLocationFilter } from "@/lib/location-filter";
import { createExpense, getExpenseTotals, listExpenses, validateExpenseInput } from "@/lib/expenses";
import { accessHasAny, loadAccessContext, requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("expenses:view");
    const url = new URL(request.url);
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const canSeeAll = accessHasAny(access, [
      "expenses:approve",
      "expenses:edit",
      "expenses:delete",
      "expenses:manage",
      "expenses:export",
    ]);
    const mine = !canSeeAll || url.searchParams.get("mine") === "1";
    const result = await listExpenses({
      from: url.searchParams.get("from") ?? "",
      to: url.searchParams.get("to") ?? "",
      category: url.searchParams.get("category") ?? "",
      search: url.searchParams.get("search") ?? "",
      vehicleId: url.searchParams.get("vehicleId") ?? "",
      view: url.searchParams.get("view") ?? "",
      paymentMethod: url.searchParams.get("payment_method") ?? url.searchParams.get("paymentMethod") ?? "",
      location: url.searchParams.get("location") ?? "",
      locationScope: scope,
      vin: url.searchParams.get("vin") ?? "",
      customerId: url.searchParams.get("customerId") ?? "",
      mineUserId: mine ? user.id : "",
      page: Number(url.searchParams.get("page") ?? "1") || 1,
    });
    const totals = await getExpenseTotals(scope);
    return Response.json({ ...result, totals });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("expenses:create");
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateExpenseInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const id = await createExpense(result.values, user.id);
    return Response.json({ expense: { id } }, { status: 201 });
  });
}
