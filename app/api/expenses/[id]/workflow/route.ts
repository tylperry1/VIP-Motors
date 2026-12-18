import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import {
  canApproveExpenses,
  getExpense,
  getExpenseAccess,
  type ExpenseAccessActor,
} from "@/lib/expenses";
import { reviewExpense, submitExpense } from "@/lib/expense-workflow";
import { isUuid, optionalText } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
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
    const body = (await readJson(request)) as Record<string, unknown>;
    const action = optionalText(body.action);
    const workflowActor = { id: user.id, name: user.name, email: user.email, role: user.role };

    if (action === "submit") {
      if (!expense.employee_id || expense.employee_id !== user.id) {
        throw new ApiError(404, "Expense not found.");
      }
      await submitExpense(workflowActor, id);
      return Response.json({ ok: true, status: "submitted" });
    }

    if (!["mark_pending", "approve", "reject"].includes(action ?? "")) {
      throw new ApiError(400, "Invalid workflow action.");
    }
    if (!canApproveExpenses(actor)) {
      throw new ApiError(403, "Only authorized administrators can review employee expenses.");
    }
    const info = getExpenseAccess(expense, actor);
    if (!info.isEmployeeExpense || !info.canView) throw new ApiError(404, "Expense not found.");
    if (!info.canApprove) {
      throw new ApiError(409, "Only submitted or pending expenses can be reviewed.");
    }
    const note = optionalText(body.reason ?? body.note);
    await reviewExpense(workflowActor, id, action as "mark_pending" | "approve" | "reject", note);
    const status = action === "approve" ? "approved" : action === "reject" ? "rejected" : "pending_approval";
    return Response.json({ ok: true, status });
  });
}
