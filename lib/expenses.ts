import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { query, withTransaction } from "./db";
import {
  EXPENSE_CATEGORY_VALUES,
  PAYMENT_METHOD_VALUES,
  REIMBURSEMENT_STATUS_VALUES,
} from "./constants";
import { isUuid, optionalDate, validDateParam } from "./validation";
import type { DocumentRecord } from "./vehicles";

export type ExpenseVehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  customer_name: string | null;
};

export type Expense = {
  id: string;
  expense_date: string;
  description: string;
  category: string;
  amount: string;
  payment_method: string | null;
  customer_name: string | null;
  customer_id: string | null;
  deal_id: string | null;
  total_loss_case_id: string | null;
  vin_text: string | null;
  location_id: string | null;
  location_name: string | null;
  reimbursement_status: string;
  reimbursement_date: string | null;
  notes: string | null;
  source_sheet: string | null;
  source_row: number | null;
  import_batch_id: string | null;
  needs_review: boolean;
  review_note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  vehicles: ExpenseVehicle[];
  receipt_count: number;
};

export type ExpenseFilters = {
  search?: string;
  category?: string;
  locationId?: string;
  reimbursementStatus?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
};

export type ExpenseListResult = {
  expenses: Expense[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export type ExpenseValues = {
  expense_date: string;
  description: string;
  category: string;
  amount: string;
  payment_method: string | null;
  customer_name: string | null;
  customer_id: string | null;
  deal_id: string | null;
  total_loss_case_id: string | null;
  vin_text: string | null;
  location_id: string | null;
  reimbursement_status: string;
  reimbursement_date: string | null;
  notes: string | null;
  vehicle_ids: string[];
};

const SELECT = `
  SELECT e.*, l.location_name,
    COALESCE((
      SELECT json_agg(json_build_object(
        'id', v.id, 'vin', v.vin, 'year', v.year, 'make', v.make,
        'model', v.model, 'customer_name', v.customer_name
      ) ORDER BY v.created_at)
      FROM expense_vehicles ev
      JOIN vehicles v ON v.id = ev.vehicle_id
      WHERE ev.expense_id = e.id
    ), '[]'::json) AS vehicles,
    (SELECT COUNT(*)::int FROM documents d WHERE d.expense_id = e.id) AS receipt_count
  FROM expenses e
  LEFT JOIN locations l ON l.id = e.location_id
`;

function buildWhere(filters: ExpenseFilters) {
  const search = (filters.search ?? "").trim().slice(0, 100);
  const category = filters.category ?? "";
  const locationId = isUuid(filters.locationId ?? "") ? (filters.locationId as string) : "";
  const reimbursementStatus = filters.reimbursementStatus ?? "";
  const from = validDateParam(filters.from);
  const to = validDateParam(filters.to);
  const page = Number.isFinite(filters.page ?? 1) ? Math.max(Math.floor(filters.page ?? 1), 1) : 1;
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
  const params = [
    search ? `%${search}%` : "",
    category,
    locationId,
    reimbursementStatus,
    from,
    to,
  ];
  const where = `
    WHERE ($1 = '' OR (
      e.description ILIKE $1 OR COALESCE(e.notes, '') ILIKE $1 OR
      COALESCE(e.customer_name, '') ILIKE $1 OR COALESCE(e.vin_text, '') ILIKE $1 OR
      COALESCE(l.location_name, '') ILIKE $1 OR e.amount::text ILIKE $1 OR
      EXISTS (
        SELECT 1 FROM expense_vehicles ev JOIN vehicles v ON v.id = ev.vehicle_id
        WHERE ev.expense_id = e.id
          AND (
            v.vin ILIKE $1 OR regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE $1
            OR COALESCE(v.customer_name, '') ILIKE $1
          )
      )
    ))
    AND ($2 = '' OR e.category = $2)
    AND (NULLIF($3, '') IS NULL OR e.location_id = NULLIF($3, '')::uuid)
    AND ($4 = '' OR e.reimbursement_status = $4)
    AND (NULLIF($5, '') IS NULL OR e.expense_date >= NULLIF($5, '')::date)
    AND (NULLIF($6, '') IS NULL OR e.expense_date <= NULLIF($6, '')::date)
  `;
  return { params, where, page, pageSize };
}

export async function listExpenses(filters: ExpenseFilters): Promise<ExpenseListResult> {
  const { params, where, page, pageSize } = buildWhere(filters);
  const [expenses, countRows] = await Promise.all([
    query<Expense>(
      `${SELECT} ${where} ORDER BY e.expense_date DESC, e.created_at DESC LIMIT $7 OFFSET $8`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM expenses e LEFT JOIN locations l ON l.id = e.location_id ${where}`,
      params,
    ),
  ]);
  const total = countRows[0]?.total ?? 0;
  return {
    expenses,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function listExpensesForExport(filters: ExpenseFilters): Promise<Expense[]> {
  const { params, where } = buildWhere(filters);
  return query<Expense>(`${SELECT} ${where} ORDER BY e.expense_date DESC, e.created_at DESC LIMIT 50000`, params);
}

export async function getExpense(id: string): Promise<Expense | null> {
  const rows = await query<Expense>(`${SELECT} WHERE e.id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function getExpenseDocuments(expenseId: string) {
  return query<DocumentRecord>(
    `SELECT d.*, u.name AS uploaded_by_name
       FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by
      WHERE d.expense_id = $1 ORDER BY d.created_at DESC`,
    [expenseId],
  );
}

async function assertExpenseLinks(
  client: PoolClient,
  values: ExpenseValues,
  currentLocationId?: string | null,
): Promise<void> {
  if (values.location_id) {
    const location = await client.query<{ active: boolean }>(
      "SELECT active FROM locations WHERE id = $1 LIMIT 1",
      [values.location_id],
    );
    const unchanged = currentLocationId !== undefined && values.location_id === currentLocationId;
    if (!location.rows[0] || (!location.rows[0].active && !unchanged)) {
      throw new ApiError(400, "Select an active dealership location.");
    }
  }
  if (values.customer_id) {
    const customer = await client.query<{ id: string }>(
      "SELECT id FROM customers WHERE id = $1 LIMIT 1",
      [values.customer_id],
    );
    if (!customer.rows[0]) {
      throw new ApiError(400, "Selected customer not found.", { customer_id: "Selected customer not found." });
    }
  }
  if (values.deal_id) {
    const deal = await client.query<{ id: string }>("SELECT id FROM deals WHERE id = $1 LIMIT 1", [values.deal_id]);
    if (!deal.rows[0]) {
      throw new ApiError(400, "Selected deal not found.", { deal_id: "Selected deal not found." });
    }
  }
  if (values.total_loss_case_id) {
    const totalLoss = await client.query<{ id: string }>(
      "SELECT id FROM total_loss_cases WHERE id = $1 LIMIT 1",
      [values.total_loss_case_id],
    );
    if (!totalLoss.rows[0]) {
      throw new ApiError(400, "Selected total-loss case not found.", {
        total_loss_case_id: "Selected total-loss case not found.",
      });
    }
  }
  if (values.vehicle_ids.length > 0) {
    const vehicles = await client.query<{ id: string }>(
      "SELECT id FROM vehicles WHERE id = ANY($1::uuid[])",
      [values.vehicle_ids],
    );
    if (vehicles.rows.length !== values.vehicle_ids.length) {
      throw new ApiError(400, "One or more selected vehicles no longer exist.");
    }
  }
}

export async function createExpense(values: ExpenseValues, userId: string): Promise<string> {
  return withTransaction(async (client) => {
    await assertExpenseLinks(client, values);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO expenses
         (expense_date, description, category, amount, payment_method, customer_name,
          customer_id, deal_id, total_loss_case_id, vin_text, location_id,
          reimbursement_status, reimbursement_date, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING id`,
      [
        values.expense_date,
        values.description,
        values.category,
        values.amount,
        values.payment_method,
        values.customer_name,
        values.customer_id,
        values.deal_id,
        values.total_loss_case_id,
        values.vin_text,
        values.location_id,
        values.reimbursement_status,
        values.reimbursement_date,
        values.notes,
        userId,
      ],
    );
    const id = inserted.rows[0].id;
    if (values.vehicle_ids.length > 0) {
      await client.query(
        `INSERT INTO expense_vehicles (expense_id, vehicle_id)
         SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
        [id, values.vehicle_ids],
      );
    }
    return id;
  });
}

export async function updateExpense(id: string, values: ExpenseValues): Promise<void> {
  await withTransaction(async (client) => {
    const existing = await client.query<{ location_id: string | null }>(
      "SELECT location_id FROM expenses WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!existing.rows[0]) throw new ApiError(404, "Expense not found.");
    await assertExpenseLinks(client, values, existing.rows[0].location_id);
    const updated = await client.query(
      `UPDATE expenses SET
         expense_date = $2, description = $3, category = $4, amount = $5,
         payment_method = $6, customer_name = $7, customer_id = $8, deal_id = $9,
         total_loss_case_id = $10, vin_text = $11, location_id = $12,
         reimbursement_status = $13, reimbursement_date = $14, notes = $15
       WHERE id = $1
       RETURNING id`,
      [
        id,
        values.expense_date,
        values.description,
        values.category,
        values.amount,
        values.payment_method,
        values.customer_name,
        values.customer_id,
        values.deal_id,
        values.total_loss_case_id,
        values.vin_text,
        values.location_id,
        values.reimbursement_status,
        values.reimbursement_date,
        values.notes,
      ],
    );
    if (!updated.rows[0]) throw new ApiError(404, "Expense not found.");
    await client.query("DELETE FROM expense_vehicles WHERE expense_id = $1", [id]);
    if (values.vehicle_ids.length > 0) {
      await client.query(
        `INSERT INTO expense_vehicles (expense_id, vehicle_id)
         SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
        [id, values.vehicle_ids],
      );
    }
  });
}

type ExpenseValidation =
  | { ok: true; values: ExpenseValues }
  | { ok: false; errors: Record<string, string> };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown): string | null {
  const value_ = text(value);
  return value_.length > 0 ? value_ : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateExpense(body: Record<string, unknown>): ExpenseValidation {
  const errors: Record<string, string> = {};

  const expenseDate = optionalDate(body.expense_date, "expense_date", errors);
  if (!expenseDate && !errors.expense_date) errors.expense_date = "Expense date is required.";

  const description = text(body.description);
  if (!description) errors.description = "Description is required.";
  else if (description.length > 500) errors.description = "Description must be 500 characters or fewer.";

  const category = text(body.category);
  if (!EXPENSE_CATEGORY_VALUES.includes(category as (typeof EXPENSE_CATEGORY_VALUES)[number])) {
    errors.category = "Select an expense category.";
  }

  const rawAmount = text(body.amount).replace(/[$,\s]/g, "");
  const amount = Number(rawAmount);
  if (!rawAmount) errors.amount = "Amount is required.";
  else if (!Number.isFinite(amount) || amount < 0 || amount > 99_999_999) {
    errors.amount = "Enter a valid amount.";
  }

  const paymentMethod = optionalText(body.payment_method);
  if (paymentMethod && !PAYMENT_METHOD_VALUES.includes(paymentMethod as (typeof PAYMENT_METHOD_VALUES)[number])) {
    errors.payment_method = "Select a valid payment method.";
  }

  const reimbursementStatus = text(body.reimbursement_status) || "not_requested";
  if (
    !REIMBURSEMENT_STATUS_VALUES.includes(reimbursementStatus as (typeof REIMBURSEMENT_STATUS_VALUES)[number])
  ) {
    errors.reimbursement_status = "Select a valid reimbursement status.";
  }

  const reimbursementDate = optionalDate(body.reimbursement_date, "reimbursement_date", errors);

  const locationId = optionalText(body.location_id);
  if (locationId && !UUID.test(locationId)) errors.location_id = "Select a valid dealership location.";

  const customerName = optionalText(body.customer_name);
  if (customerName && customerName.length > 200) errors.customer_name = "Customer must be 200 characters or fewer.";

  const customerId = optionalText(body.customer_id);
  if (customerId && !UUID.test(customerId)) errors.customer_id = "Select a valid customer.";

  const dealId = optionalText(body.deal_id);
  if (dealId && !UUID.test(dealId)) errors.deal_id = "Select a valid deal.";

  const totalLossCaseId = optionalText(body.total_loss_case_id);
  if (totalLossCaseId && !UUID.test(totalLossCaseId)) {
    errors.total_loss_case_id = "Select a valid total-loss case.";
  }

  const vinText = optionalText(body.vin_text);
  if (vinText && vinText.length > 500) errors.vin_text = "VIN must be 500 characters or fewer.";

  const notes = optionalText(body.notes);
  if (notes && notes.length > 5000) errors.notes = "Notes must be 5000 characters or fewer.";

  const rawVehicleIds = Array.isArray(body.vehicle_ids) ? body.vehicle_ids : [];
  const allVehicleIdsValid = rawVehicleIds.every(
    (value): value is string => typeof value === "string" && UUID.test(value),
  );
  const vehicleIds = allVehicleIdsValid ? [...new Set(rawVehicleIds)] : [];
  if (!allVehicleIdsValid) {
    errors.vehicle_ids = "Select valid vehicles.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    values: {
      expense_date: expenseDate as string,
      description,
      category,
      amount: amount.toFixed(2),
      payment_method: paymentMethod,
      customer_name: customerName,
      customer_id: customerId,
      deal_id: dealId,
      total_loss_case_id: totalLossCaseId,
      vin_text: vinText,
      location_id: locationId,
      reimbursement_status: reimbursementStatus,
      reimbursement_date: reimbursementDate,
      notes,
      vehicle_ids: vehicleIds,
    },
  };
}
