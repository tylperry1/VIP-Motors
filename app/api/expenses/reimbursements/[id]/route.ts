import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import {
  getExpense,
  getExpenseAccess,
  type ExpenseAccessActor,
} from "@/lib/expenses";
import {
  getExpenseReimbursementById,
  getExpenseReimbursementsForExpense,
  voidExpenseReimbursement,
} from "@/lib/expense-workflow";
import { isUuid, optionalText } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("expenses:approve");
    if (!access.master && !["master_admin", "admin"].includes(user.role)) {
      throw new ApiError(403, "Only authorized administrators can void expense reimbursements.");
    }
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Reimbursement not found.");
    const body = (await readJson(request)) as Record<string, unknown>;
    const action = optionalText(body.action) ?? "void";
    if (action !== "void") throw new ApiError(400, "Invalid reimbursement action.");

    const reimbursement = await getExpenseReimbursementById(id);
    if (!reimbursement) throw new ApiError(404, "Reimbursement not found.");

    if (!access.master && user.role !== "master_admin") {
      const actor: ExpenseAccessActor = {
        id: user.id,
        role: user.role,
        permissions: access.permissions,
        master: access.master,
        allLocations: access.allLocations,
        locationIds: access.locationIds,
      };
      for (const allocation of reimbursement.allocations) {
        const expense = await getExpense(allocation.expense_id, { includeDeleted: true });
        if (!expense || !expense.employee_id) {
          throw new ApiError(404, "Reimbursement not found.");
        }
        const info = getExpenseAccess(expense, actor);
        if (!info.isEmployeeExpense || !info.canView) {
          throw new ApiError(404, "Reimbursement not found.");
        }
      }
    }

    await voidExpenseReimbursement(
      { id: user.id, name: user.name, email: user.email, role: user.role },
      id,
      optionalText(body.reason ?? body.void_reason),
    );
    return Response.json({ ok: true });
  });
}

// Reimbursement history by expense. Enforces ownership or supervisor location access.
export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("expenses:view");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Expense not found.");
    const expense = await getExpense(id);
    if (!expense) throw new ApiError(404, "Expense not found.");
    const actor: ExpenseAccessActor = {
      id: user.id,
      role: user.role,
      permissions: access.permissions,
      master: access.master,
      allLocations: access.allLocations,
      locationIds: access.locationIds,
    };
    const info = getExpenseAccess(expense, actor);
    if (!info.canView) throw new ApiError(404, "Expense not found.");
    const reimbursements = await getExpenseReimbursementsForExpense(id);
    return Response.json({ reimbursements });
  });
}
