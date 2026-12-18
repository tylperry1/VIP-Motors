import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import {
  canSuperviseExpenses,
  deleteExpense,
  getExpense,
  getExpenseAccess,
  updateExpense,
  validateExpenseInput,
  type ExpenseAccessActor,
} from "@/lib/expenses";
import { getExpenseWorkflowAudits, submitExpense } from "@/lib/expense-workflow";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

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
    const workflowAudits = expense.employee_id ? await getExpenseWorkflowAudits(expense.id) : [];
    return Response.json({ expense, access: info, workflow_audits: workflowAudits });
  });
}

export async function PATCH(request: Request, { params }: Params) {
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
    if (!info.canEdit) {
      if (info.isOwner && expense.status !== "draft") {
        throw new ApiError(403, "Submitted expenses can no longer be edited.");
      }
      throw new ApiError(403, "You do not have permission to edit this expense.");
    }
    const body = (await readJson(request)) as Record<string, unknown>;
    const result = validateExpenseInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const values = { ...result.values };
    if (!canSuperviseExpenses(actor)) {
      // Employee edits must keep the submission's business purpose and dealership.
      if (!values.business_purpose) {
        throw new ApiError(400, "Business purpose is required.", {
          business_purpose: "Describe the business purpose of this expense.",
        });
      }
      if (!values.dealership_location_id) {
        throw new ApiError(400, "Select the associated dealership.", {
          dealership_location_id: "Select the associated dealership.",
        });
      }
      if (!access.allLocations && !access.locationIds.includes(values.dealership_location_id)) {
        throw new ApiError(403, "You can only submit expenses for dealerships assigned to you.");
      }
    }
    await updateExpense(id, values, user.id);
    const action = typeof body.submission_action === "string" ? body.submission_action : "";
    if (action === "submit" && info.isOwner && expense.status === "draft") {
      await submitExpense({ id: user.id, name: user.name, email: user.email, role: user.role }, id);
    }
    return Response.json({ ok: true });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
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
    if (!info.canDelete) {
      if (info.isOwner) throw new ApiError(403, "Only draft or submitted expenses can be deleted by employees.");
      throw new ApiError(403, "You do not have permission to delete this expense.");
    }
    await deleteExpense(id, user, { allowOwner: info.isOwner && !canSuperviseExpenses(actor) });
    return Response.json({ ok: true });
  });
}
