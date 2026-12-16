import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import type { SessionUser } from "./auth";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "./constants";
import { query, withTransaction } from "./db";
import { canSupervise } from "./roles";
import { isUuid, optionalDate, optionalText, text } from "./validation";
import { deleteStoredDocuments } from "./blob";

export type Expense = {
  id: string;
  expense_date: string;
  description: string;
  category: string;
  amount: string;
  payment_method: string | null;
  vehicle_id: string | null;
  vehicle_vin: string | null;
  vehicle_label: string | null;
  vin_text: string | null;
  dealer_id: string | null;
  dealer_name: string | null;
  title_transaction_id: string | null;
  notes: string | null;
  receipt_count: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ExpenseValues = {
  expense_date: string;
  description: string;
  category: string;
  amount: string;
  payment_method: string | null;
  vehicle_id: string | null;
  vin_text: string | null;
  dealer_id: string | null;
  notes: string | null;
};

export type ExpenseFilters = {
  from?: string;
  to?: string;
  category?: string;
  search?: string;
  vehicleId?: string;
  page?: number;
  pageSize?: number;
};

const SELECT = `
  SELECT e.*,
         v.vin AS vehicle_vin,
         CASE WHEN v.id IS NULL THEN NULL ELSE concat_ws(' ', v.year, v.make, v.model) END AS vehicle_label,
         d.name AS dealer_name,
         (SELECT COUNT(*)::int FROM attachments a
           WHERE a.entity_type = 'expense' AND a.entity_id = e.id) AS receipt_count
    FROM expenses e
    LEFT JOIN vehicles v ON v.id = e.vehicle_id
    LEFT JOIN dealers d ON d.id = e.dealer_id
`;

function buildWhere(filters: ExpenseFilters) {
  const from = filters.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from) ? filters.from : "";
  const to = filters.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to) ? filters.to : "";
  const category = filters.category && EXPENSE_CATEGORIES.values.includes(filters.category) ? filters.category : "";
  const search = (filters.search ?? "").trim().slice(0, 100);
  const vehicleId = isUuid(filters.vehicleId ?? "") ? filters.vehicleId : "";
  const page = Number.isFinite(filters.page ?? 1) ? Math.max(Math.floor(filters.page ?? 1), 1) : 1;
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
  const params = [from, to, category, search ? `%${search}%` : "", vehicleId];
  const where = `
    WHERE ($1 = '' OR e.expense_date >= $1::date)
      AND ($2 = '' OR e.expense_date <= $2::date)
      AND ($3 = '' OR e.category = $3)
      AND ($4 = ''
        OR e.description ILIKE $4
        OR COALESCE(e.vin_text, '') ILIKE $4
        OR COALESCE(e.notes, '') ILIKE $4
        OR e.amount::text ILIKE $4
        OR COALESCE(v.vin, '') ILIKE $4
        OR CONCAT(v.year, ' ', v.make, ' ', v.model) ILIKE $4
        OR COALESCE(d.name, '') ILIKE $4)
      AND (NULLIF($5, '') IS NULL OR e.vehicle_id = NULLIF($5, '')::uuid)
  `;
  return { params, where, page, pageSize };
}

export async function listExpenses(filters: ExpenseFilters): Promise<{
  expenses: Expense[];
  total: number;
  totalAmount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const { params, where, page, pageSize } = buildWhere(filters);
  const [rows, countRows] = await Promise.all([
    query<Expense>(
      `${SELECT} ${where} ORDER BY e.expense_date DESC, e.created_at DESC LIMIT $6 OFFSET $7`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    query<{ total: number; total_amount: number }>(
      `SELECT COUNT(*)::int AS total, COALESCE(SUM(e.amount), 0)::float AS total_amount
         FROM expenses e
         LEFT JOIN vehicles v ON v.id = e.vehicle_id
         LEFT JOIN dealers d ON d.id = e.dealer_id
         ${where}`,
      params,
    ),
  ]);
  const total = countRows[0]?.total ?? 0;
  return {
    expenses: rows,
    total,
    totalAmount: countRows[0]?.total_amount ?? 0,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function listExpensesForExport(filters: ExpenseFilters): Promise<Expense[]> {
  const { params, where } = buildWhere(filters);
  return query<Expense>(`${SELECT} ${where} ORDER BY e.expense_date DESC, e.created_at DESC LIMIT 50000`, params);
}

export async function getExpenseTotals(): Promise<{ monthTotal: number; ytdTotal: number }> {
  const rows = await query<{ month_total: number; ytd_total: number }>(
    `SELECT
       COALESCE(SUM(amount) FILTER (WHERE expense_date >= date_trunc('month', CURRENT_DATE)::date), 0)::float AS month_total,
       COALESCE(SUM(amount) FILTER (WHERE expense_date >= date_trunc('year', CURRENT_DATE)::date), 0)::float AS ytd_total
     FROM expenses`,
  );
  return { monthTotal: rows[0]?.month_total ?? 0, ytdTotal: rows[0]?.ytd_total ?? 0 };
}

export async function getExpense(id: string): Promise<Expense | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Expense>(`${SELECT} WHERE e.id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export function validateExpenseInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: ExpenseValues;
} {
  const errors: Record<string, string> = {};

  const today = new Date().toISOString().slice(0, 10);
  const expense_date = optionalDate(body.expense_date, "expense_date", errors) ?? today;

  const description = text(body.description);
  if (!description) errors.description = "Description is required.";
  else if (description.length > 500) errors.description = "Description must be 500 characters or fewer.";

  const category = text(body.category);
  if (!EXPENSE_CATEGORIES.values.includes(category)) errors.category = "Select an expense category.";

  const rawAmount = text(body.amount).replace(/[$,\s]/g, "");
  const amountNumber = Number(rawAmount);
  if (!rawAmount) errors.amount = "Amount is required.";
  else if (!Number.isFinite(amountNumber) || amountNumber < 0 || amountNumber > 99_999_999) {
    errors.amount = "Enter a valid amount.";
  }

  const payment_method = optionalText(body.payment_method);
  if (payment_method && !PAYMENT_METHODS.values.includes(payment_method)) {
    errors.payment_method = "Select a valid payment method.";
  }

  const vehicle_id = optionalText(body.vehicle_id);
  if (vehicle_id && !isUuid(vehicle_id)) errors.vehicle_id = "Select a valid vehicle.";

  const vin_text = optionalText(body.vin_text);
  if (vin_text && vin_text.length > 60) errors.vin_text = "VIN must be 60 characters or fewer.";

  const dealer_id = optionalText(body.dealer_id);
  if (dealer_id && !isUuid(dealer_id)) errors.dealer_id = "Select a valid dealer.";

  const notes = optionalText(body.notes);
  if (notes && notes.length > 5000) errors.notes = "Notes must be 5000 characters or fewer.";

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      expense_date,
      description,
      category,
      amount: Number.isFinite(amountNumber) ? amountNumber.toFixed(2) : "0.00",
      payment_method,
      vehicle_id,
      vin_text,
      dealer_id,
      notes,
    },
  };
}

async function assertLinks(values: ExpenseValues): Promise<string | null> {
  if (values.vehicle_id) {
    const rows = await query<{ vin: string }>("SELECT vin FROM vehicles WHERE id = $1 LIMIT 1", [values.vehicle_id]);
    if (!rows[0]) throw new ApiError(400, "Selected vehicle not found.", { vehicle_id: "Vehicle not found." });
    return rows[0].vin;
  }
  return null;
}

async function assertDealer(dealerId: string | null): Promise<void> {
  if (!dealerId) return;
  const rows = await query<{ id: string }>("SELECT id FROM dealers WHERE id = $1 LIMIT 1", [dealerId]);
  if (!rows[0]) throw new ApiError(400, "Selected dealer not found.", { dealer_id: "Dealer not found." });
}

export async function createExpense(values: ExpenseValues, userId: string): Promise<string> {
  const vehicleVin = await assertLinks(values);
  await assertDealer(values.dealer_id);
  const vinText = values.vin_text ?? vehicleVin;
  const rows = await query<{ id: string }>(
    `INSERT INTO expenses
       (expense_date, description, category, amount, payment_method, vehicle_id, vin_text,
        dealer_id, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING id`,
    [
      values.expense_date,
      values.description,
      values.category,
      values.amount,
      values.payment_method,
      values.vehicle_id,
      vinText,
      values.dealer_id,
      values.notes,
      userId,
    ],
  );
  return rows[0].id;
}

export async function updateExpense(id: string, values: ExpenseValues): Promise<void> {
  if (!isUuid(id)) throw new ApiError(404, "Expense not found.");
  const vehicleVin = await assertLinks(values);
  await assertDealer(values.dealer_id);
  const vinText = values.vin_text ?? vehicleVin;
  const rows = await query<{ id: string }>(
    `UPDATE expenses
        SET expense_date = $2, description = $3, category = $4, amount = $5,
            payment_method = $6, vehicle_id = $7, vin_text = $8, dealer_id = $9, notes = $10
      WHERE id = $1
      RETURNING id`,
    [
      id,
      values.expense_date,
      values.description,
      values.category,
      values.amount,
      values.payment_method,
      values.vehicle_id,
      vinText,
      values.dealer_id,
      values.notes,
    ],
  );
  if (!rows[0]) throw new ApiError(404, "Expense not found.");
}

export async function deleteExpense(id: string, actor: SessionUser): Promise<void> {
  if (!canSupervise(actor.role)) {
    throw new ApiError(403, "Only managers and administrators can delete expenses.");
  }
  if (!isUuid(id)) throw new ApiError(404, "Expense not found.");

  const result = await withTransaction(async (client) => {
    const existing = await client.query<Expense>("SELECT * FROM expenses WHERE id = $1 FOR UPDATE", [id]);
    if (!existing.rows[0]) throw new ApiError(404, "Expense not found.");
    const attachments = await client.query<{ id: string; storage_path: string; original_filename: string }>(
      "SELECT id, storage_path, original_filename FROM attachments WHERE entity_type = 'expense' AND entity_id = $1",
      [id],
    );
    await client.query("DELETE FROM attachments WHERE entity_type = 'expense' AND entity_id = $1", [id]);
    await client.query("DELETE FROM expenses WHERE id = $1", [id]);
    return { expense: existing.rows[0], attachments: attachments.rows };
  });

  await deleteStoredDocuments(result.attachments.map((file) => file.storage_path)).catch(() => undefined);

  await recordAuditEvent({
    event_type: "expense.deleted",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: actor.id,
    details: {
      expenseId: id,
      description: result.expense.description,
      amount: result.expense.amount,
      expenseDate: result.expense.expense_date,
      receipts: result.attachments.map((file) => file.original_filename),
    },
  });
}
