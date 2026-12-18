import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import {
  canSuperviseExpenses,
  getExpense,
  getExpenseAccess,
  type ExpenseAccessActor,
} from "@/lib/expenses";
import {
  listExpenseReimbursements,
  listOpenApprovedExpenses,
  recordExpenseReimbursement,
} from "@/lib/expense-workflow";
import { accessLocationScope } from "@/lib/location-filter";
import { isUuid, optionalText } from "@/lib/validation";

export const dynamic = "force-dynamic";

function buildActor(user: { id: string; role: string }, access: Awaited<ReturnType<typeof requireAccess>>["access"]): ExpenseAccessActor {
  return {
    id: user.id,
    role: user.role,
    permissions: access.permissions,
    master: access.master,
    allLocations: access.allLocations,
    locationIds: access.locationIds,
  };
}

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("expenses:view");
    const actor = buildActor(user, access);
    const supervisor = canSuperviseExpenses(actor);
    const url = new URL(request.url);
    const requestedUser = url.searchParams.get("userId") ?? url.searchParams.get("user_id") ?? "";
    const userId = supervisor ? (isUuid(requestedUser) ? requestedUser : null) : user.id;
    const from = url.searchParams.get("from") || null;
    const to = url.searchParams.get("to") || null;
    const expenseId = url.searchParams.get("expenseId") || null;
    const locationScope = accessLocationScope(access);
    const includeVoided = url.searchParams.get("includeVoided") === "1";
    const reimbursements = await listExpenseReimbursements({
      userId: userId ?? undefined,
      expenseId,
      from,
      to,
      includeVoided,
      locationScope,
    });
    let openExpenses: Awaited<ReturnType<typeof listOpenApprovedExpenses>> = [];
    if (url.searchParams.get("includeOpen") === "1") {
      const openUserId = userId ?? (!supervisor ? user.id : null);
      if (openUserId) {
        openExpenses = await listOpenApprovedExpenses(openUserId, {
          locationScope,
          expenseId,
        });
      }
    }
    return Response.json({
      reimbursements,
      open_expenses: openExpenses,
      scope: { userId: userId ?? null, supervisor },
    });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("expenses:approve");
    const actor = buildActor(user, access);
    if (!actor.master && !["master_admin", "admin"].includes(user.role)) {
      throw new ApiError(403, "Only authorized administrators can record expense reimbursements.");
    }
    const body = (await readJson(request)) as Record<string, unknown>;
    const userId = optionalText(body.userId ?? body.user_id) ?? "";
    const allocationsRaw = Array.isArray(body.allocations) ? body.allocations : [];
    if (allocationsRaw.length === 0 && optionalText(body.expenseId ?? body.expense_id)) {
      allocationsRaw.push({ expenseId: optionalText(body.expenseId ?? body.expense_id), amount: body.amount });
    }
    // Location-scoped administrators may only reimburse expenses in their dealerships.
    if (!access.allLocations) {
      for (const item of allocationsRaw) {
        const entry = item as { expenseId?: string; expense_id?: string };
        const expenseId = isUuid(optionalText(entry.expenseId ?? entry.expense_id) ?? "")
          ? optionalText(entry.expenseId ?? entry.expense_id)
          : null;
        if (!isUuid(expenseId ?? "")) continue;
        const expense = await getExpense(expenseId!);
        if (!expense) continue;
        const info = getExpenseAccess(expense, actor);
        if (!expense.employee_id || !info.canView) {
          throw new ApiError(404, "Expense not found.");
        }
      }
    }
    const reimbursement = await recordExpenseReimbursement(
      { id: user.id, name: user.name, email: user.email, role: user.role },
      {
        userId,
        amount: body.amount as number | string,
        datePaid: optionalText(body.datePaid ?? body.date_paid) ?? "",
        paymentMethod: optionalText(body.paymentMethod ?? body.payment_method) ?? "",
        referenceNumber: optionalText(body.referenceNumber ?? body.reference_number),
        notes: optionalText(body.notes),
        allocations: allocationsRaw.map((item) => {
          const entry = item as { expenseId?: string; expense_id?: string; amount?: number | string };
          return {
            expenseId: optionalText(entry.expenseId ?? entry.expense_id) ?? "",
            amount: entry.amount as number | string,
          };
        }),
      },
    );
    return Response.json({ reimbursement }, { status: 201 });
  });
}
