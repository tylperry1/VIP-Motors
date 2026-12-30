import type { PoolClient } from "pg";
import { EXPENSE_REIMBURSEMENT_METHODS } from "./constants";
import { ApiError } from "./api";
import { query, withTransaction } from "./db";
import { notifyExpenseReviewRequired } from "./email-notifications";
import type { Expense } from "./expenses";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { isUuid, optionalText } from "./validation";

export type ExpenseWorkflowActor = {
  id: string;
  name: string;
  email?: string | null;
  role: string;
};

export type ExpenseWorkflowAudit = {
  id: string;
  expense_id: string;
  action: string;
  note: string | null;
  changed_by: string | null;
  changed_by_name: string | null;
  changed_at: string;
};

export type ExpenseReimbursementAllocation = {
  id: string;
  reimbursement_id: string;
  expense_id: string;
  amount: number;
  expense_date: string;
  description: string;
  business_purpose: string | null;
  category: string;
  expense_amount: number;
  expense_status: string;
  voided_at: string | null;
};

export type ExpenseReimbursement = {
  id: string;
  reimbursement_number: string;
  user_id: string;
  user_name: string | null;
  user_email: string | null;
  amount: number;
  date_paid: string;
  payment_method: string;
  reference_number: string | null;
  notes: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  allocations: ExpenseReimbursementAllocation[];
};

export type OpenApprovedExpense = {
  id: string;
  expense_date: string;
  description: string;
  business_purpose: string | null;
  category: string;
  amount: number;
  reimbursed_amount: number;
  outstanding_amount: number;
  status: string;
  dealership_location_id: string | null;
  dealership_location: string | null;
};

export type ExpenseReimbursementInput = {
  userId: string;
  amount: number | string;
  datePaid: string;
  paymentMethod: string;
  referenceNumber?: string | null;
  notes?: string | null;
  allocations: Array<{ expenseId: string; amount: number | string }>;
};

type ExpenseLockRow = {
  id: string;
  amount: string;
  employee_id: string | null;
  status: string;
  description: string;
  expense_date: string;
  business_purpose: string | null;
  category: string;
  dealership_location_id: string | null;
  deleted_at: string | null;
};

function toIso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toDateOnly(value: unknown): string {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function toMoney(value: number | string, label: string): number {
  const num = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(num) || num <= 0) {
    throw new ApiError(400, `${label} must be an amount greater than zero.`);
  }
  return Math.round(num * 100) / 100;
}

function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function rethrowDbError(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (
    message.includes("exceeds the unpaid expense amount") ||
    message.includes("exceeds the reimbursement amount") ||
    message.includes("Only approved expenses") ||
    message.includes("does not belong") ||
    message.includes("does not match")
  ) {
    throw new ApiError(409, message);
  }
  if (message.includes("expense_reimbursement_allocations_unique") || message.includes("duplicate key")) {
    throw new ApiError(409, "This expense is already included on that reimbursement.");
  }
  throw error;
}

async function insertWorkflowAudit(
  client: PoolClient,
  expenseId: string,
  action: string,
  note: string | null,
  actor: ExpenseWorkflowActor,
  previousValues: unknown,
  newValues: unknown,
): Promise<void> {
  await client.query(
    `INSERT INTO expense_workflow_audits
       (expense_id, action, note, changed_by, changed_by_name, previous_values, new_values)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
    [
      expenseId,
      action,
      note,
      actor.id,
      actor.name,
      previousValues == null ? null : JSON.stringify(previousValues),
      newValues == null ? null : JSON.stringify(newValues),
    ],
  );
}

export async function submitExpense(actor: ExpenseWorkflowActor, expenseId: string): Promise<void> {
  if (!isUuid(expenseId)) throw new ApiError(404, "Expense not found.");
  await withTransaction(async (client) => {
    const rows = await client.query<ExpenseLockRow>(
      "SELECT * FROM expenses WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [expenseId],
    );
    const expense = rows.rows[0];
    if (!expense) throw new ApiError(404, "Expense not found.");
    if (expense.employee_id !== actor.id) {
      throw new ApiError(403, "You can only submit your own expense.");
    }
    if (expense.status !== "draft") {
      throw new ApiError(409, "Only draft expenses can be submitted.");
    }
    if (!expense.business_purpose || !expense.business_purpose.trim()) {
      throw new ApiError(409, "Add a business purpose before submitting this expense.");
    }
    if (!expense.dealership_location_id) {
      throw new ApiError(409, "Select the associated dealership before submitting this expense.");
    }
    await client.query(
      `UPDATE expenses
          SET status = 'submitted', submitted_at = now(), reviewed_at = NULL,
              reviewed_by = NULL, reviewed_by_name = NULL, rejection_reason = NULL
        WHERE id = $1`,
      [expenseId],
    );
    await insertWorkflowAudit(client, expenseId, "submitted", null, actor, { status: expense.status }, { status: "submitted" });
  });
  await notifyExpenseReviewRequired(expenseId, actor.id).catch(() => undefined);
}

export async function reviewExpense(
  actor: ExpenseWorkflowActor,
  expenseId: string,
  action: "mark_pending" | "approve" | "reject",
  note?: string | null,
): Promise<void> {
  if (!isUuid(expenseId)) throw new ApiError(404, "Expense not found.");
  if (!["mark_pending", "approve", "reject"].includes(action)) {
    throw new ApiError(400, "Invalid workflow action.");
  }
  const cleanNote = optionalText(note);
  if (action === "reject" && !cleanNote) {
    throw new ApiError(400, "A rejection reason is required.");
  }
  await withTransaction(async (client) => {
    const rows = await client.query<ExpenseLockRow>(
      "SELECT * FROM expenses WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [expenseId],
    );
    const expense = rows.rows[0];
    if (!expense) throw new ApiError(404, "Expense not found.");
    if (!expense.employee_id) {
      throw new ApiError(400, "This expense is not an employee submission.");
    }
    if (!["submitted", "pending_approval"].includes(expense.status)) {
      throw new ApiError(409, "Only submitted or pending expenses can be reviewed.");
    }
    if (action === "mark_pending") {
      await client.query(
        `UPDATE expenses
            SET status = 'pending_approval', reviewed_at = now(), reviewed_by = $2,
                reviewed_by_name = $3, rejection_reason = NULL
          WHERE id = $1`,
        [expenseId, actor.id, actor.name],
      );
      await insertWorkflowAudit(
        client,
        expenseId,
        "pending_approval",
        cleanNote,
        actor,
        { status: expense.status },
        { status: "pending_approval" },
      );
      return;
    }
    if (action === "approve") {
      await client.query(
        `UPDATE expenses
            SET status = 'approved', reviewed_at = now(), reviewed_by = $2,
                reviewed_by_name = $3, rejection_reason = NULL
          WHERE id = $1`,
        [expenseId, actor.id, actor.name],
      );
      await insertWorkflowAudit(
        client,
        expenseId,
        "approved",
        cleanNote,
        actor,
        { status: expense.status },
        { status: "approved" },
      );
      return;
    }
    await client.query(
      `UPDATE expenses
          SET status = 'rejected', reviewed_at = now(), reviewed_by = $2,
              reviewed_by_name = $3, rejection_reason = $4
        WHERE id = $1`,
      [expenseId, actor.id, actor.name, cleanNote],
    );
    await insertWorkflowAudit(
      client,
      expenseId,
      "rejected",
      cleanNote,
      actor,
      { status: expense.status },
      { status: "rejected", rejection_reason: cleanNote },
    );
  });
}

const REIMBURSEMENT_SELECT = `
  SELECT r.id, r.reimbursement_number, r.user_id, u.name AS user_name, u.email AS user_email,
         r.amount::float AS amount, r.date_paid, r.payment_method, r.reference_number, r.notes,
         r.created_by, r.created_by_name, r.created_at, r.voided_at, r.voided_by, r.void_reason
    FROM expense_reimbursements r
    LEFT JOIN users u ON u.id = r.user_id
`;

type ReimbursementRow = {
  id: string;
  reimbursement_number: string;
  user_id: string;
  user_name: string | null;
  user_email: string | null;
  amount: number;
  date_paid: unknown;
  payment_method: string;
  reference_number: string | null;
  notes: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: unknown;
  voided_at: unknown;
  voided_by: string | null;
  void_reason: string | null;
};

type AllocationRow = {
  id: string;
  reimbursement_id: string;
  expense_id: string;
  amount: number;
  expense_date: unknown;
  description: string;
  business_purpose: string | null;
  category: string;
  expense_amount: number;
  expense_status: string;
  voided_at: unknown;
};

function normalizeAllocation(row: AllocationRow): ExpenseReimbursementAllocation {
  return {
    id: row.id,
    reimbursement_id: row.reimbursement_id,
    expense_id: row.expense_id,
    amount: Number(row.amount ?? 0),
    expense_date: toDateOnly(row.expense_date),
    description: row.description,
    business_purpose: row.business_purpose,
    category: row.category,
    expense_amount: Number(row.expense_amount ?? 0),
    expense_status: row.expense_status,
    voided_at: toIso(row.voided_at),
  };
}

async function hydrateReimbursements(rows: ReimbursementRow[], allocationFilter?: { expenseId?: string }): Promise<ExpenseReimbursement[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const params: unknown[] = [ids];
  let filterSql = "";
  if (allocationFilter?.expenseId) {
    params.push(allocationFilter.expenseId);
    filterSql = " AND a.expense_id = $2::uuid";
  }
  const allocationRows = await query<AllocationRow>(
    `SELECT a.id, a.reimbursement_id, a.expense_id, a.amount::float AS amount,
            e.expense_date, e.description, e.business_purpose, e.category,
            e.amount::float AS expense_amount, e.status AS expense_status, a.voided_at
       FROM expense_reimbursement_allocations a
       JOIN expenses e ON e.id = a.expense_id
      WHERE a.reimbursement_id = ANY($1::uuid[]) ${filterSql}
      ORDER BY e.expense_date ASC, e.description ASC`,
    params,
  );
  const byReimbursement = new Map<string, ExpenseReimbursementAllocation[]>();
  for (const row of allocationRows) {
    const normalized = normalizeAllocation(row);
    const list = byReimbursement.get(row.reimbursement_id) ?? [];
    list.push(normalized);
    byReimbursement.set(row.reimbursement_id, list);
  }
  return rows.map((row) => ({
    id: row.id,
    reimbursement_number: row.reimbursement_number,
    user_id: row.user_id,
    user_name: row.user_name,
    user_email: row.user_email,
    amount: Number(row.amount ?? 0),
    date_paid: toDateOnly(row.date_paid),
    payment_method: row.payment_method,
    reference_number: row.reference_number,
    notes: row.notes,
    created_by: row.created_by,
    created_by_name: row.created_by_name,
    created_at: toIso(row.created_at) ?? "",
    voided_at: toIso(row.voided_at),
    voided_by: row.voided_by,
    void_reason: row.void_reason,
    allocations: byReimbursement.get(row.id) ?? [],
  }));
}

export async function recordExpenseReimbursement(
  actor: ExpenseWorkflowActor,
  input: ExpenseReimbursementInput,
): Promise<ExpenseReimbursement> {
  const userId = input.userId;
  if (!isUuid(userId)) throw new ApiError(400, "Select the employee for this reimbursement.");
  const amount = toMoney(input.amount, "Reimbursement amount");
  const datePaid = toDateOnly(input.datePaid);
  if (!isDateOnly(datePaid)) throw new ApiError(400, "Enter a valid payment date.");
  if (!EXPENSE_REIMBURSEMENT_METHODS.values.includes(input.paymentMethod)) {
    throw new ApiError(400, "Select a valid reimbursement payment method.");
  }
  const referenceNumber = optionalText(input.referenceNumber);
  const notes = optionalText(input.notes);
  if (referenceNumber && referenceNumber.length > 120) {
    throw new ApiError(400, "Reference number must be 120 characters or fewer.");
  }
  if (notes && notes.length > 2000) {
    throw new ApiError(400, "Notes must be 2000 characters or fewer.");
  }
  if (!Array.isArray(input.allocations) || input.allocations.length === 0) {
    throw new ApiError(400, "Allocate the reimbursement to at least one approved expense.");
  }
  const seen = new Set<string>();
  const allocations: Array<{ expenseId: string; amount: number }> = [];
  for (const item of input.allocations) {
    const expenseId = item?.expenseId;
    if (!isUuid(expenseId)) throw new ApiError(400, "Select valid approved expenses.");
    if (seen.has(expenseId)) throw new ApiError(400, "An expense can only appear once on a reimbursement.");
    seen.add(expenseId);
    allocations.push({ expenseId, amount: toMoney(item.amount, "Expense allocation") });
  }
  const allocationTotal = Math.round(allocations.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
  if (Math.abs(allocationTotal - amount) > 0.009) {
    throw new ApiError(400, "The allocation total must match the reimbursement amount.");
  }

  const employeeRows = await query<{ id: string; name: string }>(
    "SELECT id, name FROM users WHERE id = $1::uuid LIMIT 1",
    [userId],
  );
  if (!employeeRows[0]) throw new ApiError(404, "Employee not found.");

  let reimbursementId = "";
  try {
    reimbursementId = await withTransaction(async (client) => {
      if (referenceNumber) {
        const duplicate = await client.query<{ id: string; reimbursement_number: string }>(
          `SELECT id, reimbursement_number FROM expense_reimbursements
            WHERE user_id = $1::uuid AND reference_number = $2 AND voided_at IS NULL
            LIMIT 1`,
          [userId, referenceNumber],
        );
        if (duplicate.rows[0]) {
          throw new ApiError(
            409,
            `Reimbursement reference ${referenceNumber} was already recorded as ${duplicate.rows[0].reimbursement_number}.`,
          );
        }
      }
      const expenseIds = allocations.map((item) => item.expenseId);
      const expenseRows = await client.query<ExpenseLockRow>(
        `SELECT id, amount, employee_id, status, description, expense_date, business_purpose,
                category, dealership_location_id, deleted_at
           FROM expenses
          WHERE id = ANY($1::uuid[])
          ORDER BY id
          FOR UPDATE`,
        [expenseIds],
      );
      const expenseById = new Map(expenseRows.rows.map((row) => [row.id, row]));
      for (const item of allocations) {
        const expense = expenseById.get(item.expenseId);
        if (!expense || expense.deleted_at) throw new ApiError(404, "One of the selected expenses was not found.");
        if (expense.employee_id !== userId) {
          throw new ApiError(400, "Every expense on a reimbursement must belong to the selected employee.");
        }
        if (!["approved", "reimbursed"].includes(expense.status)) {
          throw new ApiError(409, "Only approved expenses can be reimbursed.");
        }
        const paidRows = await client.query<{ paid: number }>(
          `SELECT COALESCE(SUM(a.amount), 0)::float AS paid
             FROM expense_reimbursement_allocations a
             JOIN expense_reimbursements r ON r.id = a.reimbursement_id
            WHERE a.expense_id = $1::uuid AND a.voided_at IS NULL AND r.voided_at IS NULL`,
          [expense.id],
        );
        const paid = Number(paidRows.rows[0]?.paid ?? 0);
        const remaining = Math.round((Number(expense.amount) - paid) * 100) / 100;
        if (remaining <= 0) {
          throw new ApiError(409, "This expense has already been fully reimbursed.");
        }
        if (item.amount > remaining + 0.009) {
          throw new ApiError(
            409,
            `Reimbursement for "${expense.description}" exceeds the remaining unpaid amount of $${remaining.toFixed(2)}.`,
          );
        }
      }
      const inserted = await client.query<{ id: string; reimbursement_number: string }>(
        `INSERT INTO expense_reimbursements
           (user_id, amount, date_paid, payment_method, reference_number, notes, created_by, created_by_name)
         VALUES ($1::uuid, $2, $3::date, $4, $5, $6, $7::uuid, $8)
         RETURNING id, reimbursement_number`,
        [userId, amount.toFixed(2), datePaid, input.paymentMethod, referenceNumber, notes, actor.id, actor.name],
      );
      const reimbursement = inserted.rows[0];
      for (const item of allocations) {
        await client.query(
          `INSERT INTO expense_reimbursement_allocations
             (reimbursement_id, expense_id, user_id, amount, created_by, created_by_name)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6)`,
          [reimbursement.id, item.expenseId, userId, item.amount.toFixed(2), actor.id, actor.name],
        );
        const expense = expenseById.get(item.expenseId)!;
        const totalPaidRows = await client.query<{ paid: number }>(
          `SELECT COALESCE(SUM(a.amount), 0)::float AS paid
             FROM expense_reimbursement_allocations a
             JOIN expense_reimbursements r ON r.id = a.reimbursement_id
            WHERE a.expense_id = $1::uuid AND a.voided_at IS NULL AND r.voided_at IS NULL`,
          [item.expenseId],
        );
        const totalPaid = Number(totalPaidRows.rows[0]?.paid ?? 0);
        if (totalPaid >= Number(expense.amount) - 0.009) {
          await client.query("UPDATE expenses SET status = 'reimbursed' WHERE id = $1::uuid", [item.expenseId]);
          await insertWorkflowAudit(
            client,
            item.expenseId,
            "reimbursed",
            `Reimbursement ${reimbursement.reimbursement_number}`,
            actor,
            { status: expense.status },
            { status: "reimbursed", reimbursement_id: reimbursement.id },
          );
        }
      }
      await client.query(
        `INSERT INTO expense_reimbursement_audits
           (reimbursement_id, action, reason, changed_by, changed_by_name, new_values)
         VALUES ($1::uuid, 'created', $2, $3::uuid, $4, $5::jsonb)`,
        [
          reimbursement.id,
          notes,
          actor.id,
          actor.name,
          JSON.stringify({
            amount,
            date_paid: datePaid,
            payment_method: input.paymentMethod,
            reference_number: referenceNumber,
            allocations,
          }),
        ],
      );
      return reimbursement.id;
    });
  } catch (error) {
    rethrowDbError(error);
  }
  const rows = await query<ReimbursementRow>(`${REIMBURSEMENT_SELECT} WHERE r.id = $1::uuid`, [reimbursementId]);
  const hydrated = await hydrateReimbursements(rows);
  if (!hydrated[0]) throw new ApiError(404, "Reimbursement not found.");
  return hydrated[0];
}

export async function voidExpenseReimbursement(
  actor: ExpenseWorkflowActor,
  reimbursementId: string,
  reason?: string | null,
): Promise<void> {
  if (!isUuid(reimbursementId)) throw new ApiError(404, "Reimbursement not found.");
  const cleanReason = optionalText(reason);
  await withTransaction(async (client) => {
    const rows = await client.query<{ id: string; reimbursement_number: string; user_id: string; voided_at: Date | null }>(
      "SELECT id, reimbursement_number, user_id, voided_at FROM expense_reimbursements WHERE id = $1::uuid FOR UPDATE",
      [reimbursementId],
    );
    const reimbursement = rows.rows[0];
    if (!reimbursement) throw new ApiError(404, "Reimbursement not found.");
    if (reimbursement.voided_at) throw new ApiError(409, "This reimbursement was already voided.");
    const allocationRows = await client.query<{ expense_id: string; amount: string }>(
      `SELECT a.expense_id, a.amount
         FROM expense_reimbursement_allocations a
        WHERE a.reimbursement_id = $1::uuid AND a.voided_at IS NULL`,
      [reimbursementId],
    );
    await client.query(
      `UPDATE expense_reimbursements
          SET voided_at = now(), voided_by = $2::uuid, void_reason = $3,
              updated_by = $2::uuid, updated_by_name = $4
        WHERE id = $1::uuid`,
      [reimbursementId, actor.id, cleanReason, actor.name],
    );
    await client.query(
      `UPDATE expense_reimbursement_allocations
          SET voided_at = now(), voided_by = $2::uuid, void_reason = $3
        WHERE reimbursement_id = $1::uuid AND voided_at IS NULL`,
      [reimbursementId, actor.id, cleanReason],
    );
    for (const allocation of allocationRows.rows) {
      const expenseRows = await client.query<{ status: string; amount: string }>(
        "SELECT status, amount FROM expenses WHERE id = $1::uuid FOR UPDATE",
        [allocation.expense_id],
      );
      const expense = expenseRows.rows[0];
      if (!expense) continue;
      const paidRows = await client.query<{ paid: number }>(
        `SELECT COALESCE(SUM(a.amount), 0)::float AS paid
           FROM expense_reimbursement_allocations a
           JOIN expense_reimbursements r ON r.id = a.reimbursement_id
          WHERE a.expense_id = $1::uuid AND a.voided_at IS NULL AND r.voided_at IS NULL`,
        [allocation.expense_id],
      );
      const paid = Number(paidRows.rows[0]?.paid ?? 0);
      const nextStatus = paid >= Number(expense.amount) - 0.009 ? "reimbursed" : "approved";
      if (nextStatus !== expense.status) {
        await client.query("UPDATE expenses SET status = $2 WHERE id = $1::uuid", [allocation.expense_id, nextStatus]);
        await insertWorkflowAudit(
          client,
          allocation.expense_id,
          "reopened",
          `Voided reimbursement ${reimbursement.reimbursement_number}${cleanReason ? `: ${cleanReason}` : ""}`,
          actor,
          { status: expense.status },
          { status: nextStatus },
        );
      }
    }
    await client.query(
      `INSERT INTO expense_reimbursement_audits
         (reimbursement_id, action, reason, changed_by, changed_by_name)
       VALUES ($1::uuid, 'voided', $2, $3::uuid, $4)`,
      [reimbursementId, cleanReason, actor.id, actor.name],
    );
  });
}

export async function listExpenseReimbursements(filters: {
  userId?: string | null;
  expenseId?: string | null;
  from?: string | null;
  to?: string | null;
  includeVoided?: boolean;
  locationScope?: LocationScope;
  limit?: number;
} = {}): Promise<ExpenseReimbursement[]> {
  const params: unknown[] = [];
  const where: string[] = [];
  const userId = isUuid(filters.userId ?? "") ? filters.userId : "";
  if (userId) {
    params.push(userId);
    where.push(`r.user_id = $${params.length}::uuid`);
  }
  if (filters.from) {
    params.push(filters.from);
    where.push(`r.date_paid >= $${params.length}::date`);
  }
  if (filters.to) {
    params.push(filters.to);
    where.push(`r.date_paid <= $${params.length}::date`);
  }
  if (isUuid(filters.expenseId ?? "")) {
    params.push(filters.expenseId);
    where.push(
      `EXISTS (SELECT 1 FROM expense_reimbursement_allocations a WHERE a.reimbursement_id = r.id AND a.expense_id = $${params.length}::uuid)`,
    );
  }
  if (!filters.includeVoided) where.push("r.voided_at IS NULL");
  if (filters.locationScope && filters.locationScope.mode !== "all") {
    const start = params.length + 1;
    const scope = locationScopeClause("e.dealership_location_id", filters.locationScope, start);
    params.push(...scope.params);
    where.push(
      `EXISTS (SELECT 1 FROM expense_reimbursement_allocations a JOIN expenses e ON e.id = a.expense_id
                WHERE a.reimbursement_id = r.id AND e.deleted_at IS NULL AND ${scope.sql})
       AND NOT EXISTS (SELECT 1 FROM expense_reimbursement_allocations a JOIN expenses e ON e.id = a.expense_id
                WHERE a.reimbursement_id = r.id AND a.voided_at IS NULL
                  AND (e.deleted_at IS NOT NULL OR NOT (${scope.sql})) )`,
    );
  }
  const limit = Math.min(Math.max(filters.limit ?? 200, 1), 500);
  params.push(limit);
  const rows = await query<ReimbursementRow>(
    `${REIMBURSEMENT_SELECT}
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY r.date_paid DESC, r.created_at DESC
     LIMIT $${params.length}`,
    params,
  );
  return hydrateReimbursements(rows, filters.expenseId ? { expenseId: filters.expenseId } : undefined);
}

export async function getExpenseReimbursementById(reimbursementId: string): Promise<ExpenseReimbursement | null> {
  if (!isUuid(reimbursementId)) return null;
  const rows = await query<ReimbursementRow>(`${REIMBURSEMENT_SELECT} WHERE r.id = $1::uuid`, [reimbursementId]);
  const hydrated = await hydrateReimbursements(rows);
  return hydrated[0] ?? null;
}

export async function getExpenseReimbursementsForExpense(expenseId: string): Promise<ExpenseReimbursement[]> {
  if (!isUuid(expenseId)) return [];
  const rows = await query<ReimbursementRow>(
    `${REIMBURSEMENT_SELECT}
      WHERE EXISTS (SELECT 1 FROM expense_reimbursement_allocations a WHERE a.reimbursement_id = r.id AND a.expense_id = $1::uuid)
      ORDER BY r.date_paid DESC, r.created_at DESC`,
    [expenseId],
  );
  return hydrateReimbursements(rows, { expenseId });
}

export async function getExpenseWorkflowAudits(expenseId: string): Promise<ExpenseWorkflowAudit[]> {
  if (!isUuid(expenseId)) return [];
  const rows = await query<{
    id: string;
    expense_id: string;
    action: string;
    note: string | null;
    changed_by: string | null;
    changed_by_name: string | null;
    changed_at: unknown;
  }>(
    `SELECT id, expense_id, action, note, changed_by, changed_by_name, changed_at
       FROM expense_workflow_audits
      WHERE expense_id = $1::uuid
      ORDER BY changed_at DESC`,
    [expenseId],
  );
  return rows.map((row) => ({ ...row, changed_at: toIso(row.changed_at) ?? "" }));
}

export async function listOpenApprovedExpenses(
  userId: string,
  options: { expenseId?: string | null; locationScope?: LocationScope; limit?: number } = {},
): Promise<OpenApprovedExpense[]> {
  if (!isUuid(userId)) return [];
  const params: unknown[] = [userId];
  const where = [
    "e.deleted_at IS NULL",
    "e.employee_id = $1::uuid",
    "e.status IN ('approved', 'reimbursed')",
  ];
  if (isUuid(options.expenseId ?? "")) {
    params.push(options.expenseId);
    where.push(`e.id = $${params.length}::uuid`);
  }
  if (options.locationScope && options.locationScope.mode !== "all") {
    const scope = locationScopeClause("e.dealership_location_id", options.locationScope, params.length + 1);
    params.push(...scope.params);
    where.push(scope.sql);
  }
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 300);
  params.push(limit);
  const rows = await query<{
    id: string;
    expense_date: unknown;
    description: string;
    business_purpose: string | null;
    category: string;
    amount: number;
    reimbursed_amount: number;
    outstanding_amount: number;
    status: string;
    dealership_location_id: string | null;
    dealership_location: string | null;
  }>(
    `SELECT e.id, e.expense_date, e.description, e.business_purpose, e.category,
            e.amount::float AS amount,
            COALESCE(paid.total, 0)::float AS reimbursed_amount,
            GREATEST(e.amount - COALESCE(paid.total, 0), 0)::float AS outstanding_amount,
            e.status, e.dealership_location_id, l.name AS dealership_location
       FROM expenses e
       LEFT JOIN locations l ON l.id = e.dealership_location_id
       LEFT JOIN LATERAL (
         SELECT SUM(a.amount) AS total
           FROM expense_reimbursement_allocations a
           JOIN expense_reimbursements r ON r.id = a.reimbursement_id
          WHERE a.expense_id = e.id AND a.voided_at IS NULL AND r.voided_at IS NULL
       ) paid ON true
      WHERE ${where.join(" AND ")}
        AND e.amount - COALESCE(paid.total, 0) > 0.009
      ORDER BY e.expense_date ASC, e.created_at ASC
      LIMIT $${params.length}`,
    params,
  );
  return rows.map((row) => ({
    ...row,
    expense_date: toDateOnly(row.expense_date),
    amount: Number(row.amount ?? 0),
    reimbursed_amount: Number(row.reimbursed_amount ?? 0),
    outstanding_amount: Number(row.outstanding_amount ?? 0),
  }));
}

export async function getWeeklyReimbursementsPaid(
  userId: string,
  weekStart: string,
  weekEnd: string,
  locationScope?: LocationScope,
): Promise<{ paid: number; count: number }> {
  if (!isUuid(userId)) return { paid: 0, count: 0 };
  const params: unknown[] = [userId, weekStart, weekEnd];
  let scopeSql = "";
  if (locationScope && locationScope.mode !== "all") {
    const scope = locationScopeClause("e.dealership_location_id", locationScope, 4);
    params.push(...scope.params);
    scopeSql = `AND ${scope.sql}`;
  }
  const rows = await query<{ paid: number; payment_count: number }>(
    `SELECT COALESCE(SUM(a.amount), 0)::float AS paid, COUNT(DISTINCT r.id)::int AS payment_count
       FROM expense_reimbursement_allocations a
       JOIN expense_reimbursements r ON r.id = a.reimbursement_id
       JOIN expenses e ON e.id = a.expense_id
      WHERE r.user_id = $1::uuid
        AND r.voided_at IS NULL AND a.voided_at IS NULL AND e.deleted_at IS NULL
        AND r.date_paid >= $2::date AND r.date_paid <= $3::date
        ${scopeSql}`,
    params,
  );
  return { paid: Number(rows[0]?.paid ?? 0), count: Number(rows[0]?.payment_count ?? 0) };
}

export async function getExpenseOutstandingForEmployee(
  userId: string,
  locationScope?: LocationScope,
): Promise<{ approvedOutstanding: number; approvedCount: number; pendingCount: number }> {
  if (!isUuid(userId)) return { approvedOutstanding: 0, approvedCount: 0, pendingCount: 0 };
  const params: unknown[] = [userId];
  let scopeSql = "";
  if (locationScope && locationScope.mode !== "all") {
    const scope = locationScopeClause("e.dealership_location_id", locationScope, 2);
    params.push(...scope.params);
    scopeSql = `AND ${scope.sql}`;
  }
  const rows = await query<{ approved_outstanding: number; approved_count: number; pending_count: number }>(
    `SELECT
       COALESCE(SUM(GREATEST(e.amount - COALESCE(paid.total, 0), 0)) FILTER (WHERE e.status = 'approved'), 0)::float AS approved_outstanding,
       COUNT(*) FILTER (WHERE e.status = 'approved' AND e.amount - COALESCE(paid.total, 0) > 0.009)::int AS approved_count,
       COUNT(*) FILTER (WHERE e.status IN ('submitted', 'pending_approval'))::int AS pending_count
     FROM expenses e
     LEFT JOIN LATERAL (
       SELECT SUM(a.amount) AS total
         FROM expense_reimbursement_allocations a
         JOIN expense_reimbursements r ON r.id = a.reimbursement_id
        WHERE a.expense_id = e.id AND a.voided_at IS NULL AND r.voided_at IS NULL
     ) paid ON true
     WHERE e.deleted_at IS NULL AND e.employee_id = $1::uuid ${scopeSql}`,
    params,
  );
  return {
    approvedOutstanding: Number(rows[0]?.approved_outstanding ?? 0),
    approvedCount: Number(rows[0]?.approved_count ?? 0),
    pendingCount: Number(rows[0]?.pending_count ?? 0),
  };
}

export type { Expense };
