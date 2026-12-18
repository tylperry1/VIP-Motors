import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import type { SessionUser } from "./auth";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "./constants";
import { logCustomerActivity } from "./customer-activity";
import { query, withTransaction } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { canSupervise } from "./roles";
import { businessDateIso } from "./timezone";
import { isUuid, optionalDate, optionalText, text } from "./validation";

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
  customer_id: string | null;
  linked_customer_id: string | null;
  customer_name: string | null;
  dealership_location_id: string | null;
  dealership_location: string | null;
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
  customer_id: string | null;
  vin_text: string | null;
  dealer_id: string | null;
  notes: string | null;
};

export type ExpenseView = "all" | "vehicle" | "general";

export type ExpenseFilters = {
  from?: string;
  to?: string;
  category?: string;
  search?: string;
  vehicleId?: string;
  view?: string;
  paymentMethod?: string;
  location?: string;
  locationScope?: LocationScope;
  vin?: string;
  customerId?: string;
  /** Restricts results to expenses created by this user (My Expenses). */
  mineUserId?: string;
  page?: number;
  pageSize?: number;
};

const SELECT = `
  SELECT e.*,
         v.vin AS vehicle_vin,
         CASE WHEN v.id IS NULL THEN NULL ELSE concat_ws(' ', v.year, v.make, v.model) END AS vehicle_label,
         COALESCE(e.customer_id, v.customer_id) AS linked_customer_id,
         NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
         COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id) AS dealership_location_id,
         COALESCE(l.name, v.dealership_location, c.dealership_location) AS dealership_location,
         d.name AS dealer_name,
         (SELECT COUNT(*)::int FROM attachments a
           WHERE a.entity_type = 'expense' AND a.entity_id = e.id AND a.deleted_at IS NULL) AS receipt_count
    FROM expenses e
    LEFT JOIN vehicles v ON v.id = e.vehicle_id
    LEFT JOIN dealers d ON d.id = e.dealer_id
    LEFT JOIN customers c ON c.id = COALESCE(e.customer_id, v.customer_id)
    LEFT JOIN locations l ON l.id = COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)
`;

function buildWhere(filters: ExpenseFilters) {
  const from = filters.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from) ? filters.from : "";
  const to = filters.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to) ? filters.to : "";
  const category = filters.category && EXPENSE_CATEGORIES.values.includes(filters.category) ? filters.category : "";
  const search = (filters.search ?? "").trim().slice(0, 100);
  const vehicleId = isUuid(filters.vehicleId ?? "") ? filters.vehicleId : "";
  const view: ExpenseView | "" =
    filters.view === "vehicle" || filters.view === "general" ? filters.view : "";
  const paymentMethod =
    filters.paymentMethod && PAYMENT_METHODS.values.includes(filters.paymentMethod) ? filters.paymentMethod : "";
  const location = (filters.location ?? "").trim().slice(0, 120);
  const vin = (filters.vin ?? "").trim().slice(0, 60);
  const customerId = isUuid(filters.customerId ?? "") ? filters.customerId : "";
  const mineUserId = isUuid(filters.mineUserId ?? "") ? filters.mineUserId : "";
  const page = Number.isFinite(filters.page ?? 1) ? Math.max(Math.floor(filters.page ?? 1), 1) : 1;
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
  const params: unknown[] = [
    from,
    to,
    category,
    search ? `%${search}%` : "",
    vehicleId,
    view,
    paymentMethod,
    location ? `%${location}%` : "",
    vin ? `%${vin}%` : "",
    customerId,
    mineUserId,
  ];
  let scopeClause = "";
  if (filters.locationScope) {
    const scope = locationScopeClause(
      "COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)",
      filters.locationScope,
      params.length + 1,
    );
    params.push(...scope.params);
    scopeClause = `AND ${scope.sql}`;
  }
  const where = `
    WHERE e.deleted_at IS NULL
      AND ($1 = '' OR e.expense_date >= $1::date)
      AND ($2 = '' OR e.expense_date <= $2::date)
      AND ($3 = '' OR e.category = $3)
      AND ($4 = ''
        OR e.description ILIKE $4
        OR COALESCE(e.vin_text, '') ILIKE $4
        OR COALESCE(e.notes, '') ILIKE $4
        OR e.amount::text ILIKE $4
        OR COALESCE(v.vin, '') ILIKE $4
        OR CONCAT(v.year, ' ', v.make, ' ', v.model) ILIKE $4
        OR COALESCE(v.id::text, '') ILIKE $4
        OR COALESCE(d.name, '') ILIKE $4
        OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $4
        OR COALESCE(l.name, v.dealership_location, c.dealership_location, '') ILIKE $4)
      AND (NULLIF($5, '') IS NULL OR e.vehicle_id = NULLIF($5, '')::uuid)
      AND ($6 = '' OR ($6 = 'vehicle' AND e.vehicle_id IS NOT NULL) OR ($6 = 'general' AND e.vehicle_id IS NULL))
      AND ($7 = '' OR e.payment_method = $7)
      AND ($8 = '' OR COALESCE(l.name, v.dealership_location, c.dealership_location, '') ILIKE $8)
      AND ($9 = '' OR COALESCE(v.vin, e.vin_text, '') ILIKE $9)
      AND ($10 = '' OR COALESCE(e.customer_id, v.customer_id) = NULLIF($10, '')::uuid)
      AND ($11 = '' OR e.created_by = NULLIF($11, '')::uuid)
      ${scopeClause}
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
  const limitIndex = params.length + 1;
  const offsetIndex = params.length + 2;
  const [rows, countRows] = await Promise.all([
    query<Expense>(
      `${SELECT} ${where} ORDER BY e.expense_date DESC, e.created_at DESC LIMIT $${limitIndex} OFFSET $${offsetIndex}`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    query<{ total: number; total_amount: number }>(
      `SELECT COUNT(*)::int AS total, COALESCE(SUM(e.amount), 0)::float AS total_amount
         FROM expenses e
         LEFT JOIN vehicles v ON v.id = e.vehicle_id
         LEFT JOIN dealers d ON d.id = e.dealer_id
         LEFT JOIN customers c ON c.id = COALESCE(e.customer_id, v.customer_id)
         LEFT JOIN locations l ON l.id = COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)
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

export async function getExpenseTotals(
  locationScope: LocationScope = { mode: "all" },
): Promise<{ monthTotal: number; ytdTotal: number }> {
  const scope = locationScopeClause(
    "COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)",
    locationScope,
    1,
  );
  const rows = await query<{ month_total: number; ytd_total: number }>(
    `SELECT
       COALESCE(SUM(e.amount) FILTER (WHERE e.expense_date >= date_trunc('month', CURRENT_DATE)::date), 0)::float AS month_total,
       COALESCE(SUM(e.amount) FILTER (WHERE e.expense_date >= date_trunc('year', CURRENT_DATE)::date), 0)::float AS ytd_total
     FROM expenses e
     LEFT JOIN vehicles v ON v.id = e.vehicle_id
     LEFT JOIN customers c ON c.id = COALESCE(e.customer_id, v.customer_id)
     WHERE e.deleted_at IS NULL AND ${scope.sql}`,
    scope.params,
  );
  return { monthTotal: rows[0]?.month_total ?? 0, ytdTotal: rows[0]?.ytd_total ?? 0 };
}

export async function getExpense(id: string): Promise<Expense | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Expense>(`${SELECT} WHERE e.id = $1 AND e.deleted_at IS NULL LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function listExpensesForVehicle(vehicleId: string): Promise<Expense[]> {
  if (!isUuid(vehicleId)) return [];
  return query<Expense>(
    `${SELECT} WHERE e.deleted_at IS NULL AND e.vehicle_id = $1 ORDER BY e.expense_date DESC, e.created_at DESC`,
    [vehicleId],
  );
}

export async function listExpenseFilterOptions(locationScope: LocationScope = { mode: "all" }): Promise<{
  vehicles: { id: string; label: string; vin: string }[];
  locations: string[];
  customers: { id: string; name: string; customer_number: string }[];
}> {
  const vehicleScope = locationScopeClause("dealership_location_id", locationScope, 1);
  const customerScope = locationScopeClause("dealership_location_id", locationScope, 1);
  const [vehicles, locations, customers] = await Promise.all([
    query<{ id: string; label: string; vin: string }>(
      `SELECT id, concat_ws(' ', year, make, model) AS label, vin FROM vehicles
        WHERE deleted_at IS NULL AND ${vehicleScope.sql} ORDER BY created_at DESC LIMIT 1000`,
      vehicleScope.params,
    ),
    query<{ name: string }>(
      `SELECT DISTINCT name FROM (
         SELECT btrim(dealership_location) AS name FROM vehicles WHERE deleted_at IS NULL AND btrim(dealership_location) <> ''
         UNION
         SELECT name FROM locations WHERE active = true
       ) s ORDER BY name`,
    ),
    query<{ id: string; name: string; customer_number: string }>(
      `SELECT id, NULLIF(trim(concat_ws(' ', first_name, last_name)), '') AS name, customer_number
         FROM customers WHERE archived_at IS NULL AND ${customerScope.sql}
        ORDER BY lower(concat_ws(' ', first_name, last_name)) LIMIT 1000`,
      customerScope.params,
    ),
  ]);
  return { vehicles, locations: locations.map((row) => row.name), customers };
}

export function validateExpenseInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: ExpenseValues;
} {
  const errors: Record<string, string> = {};

  const today = businessDateIso();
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

  const customer_id = optionalText(body.customer_id);
  if (customer_id && !isUuid(customer_id)) errors.customer_id = "Select a valid customer.";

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
      customer_id,
      vin_text,
      dealer_id,
      notes,
    },
  };
}

async function assertLinks(
  values: ExpenseValues,
): Promise<{ vin: string | null; vehicleCustomerId: string | null; vehicleDealershipLocationId: string | null }> {
  if (values.vehicle_id) {
    const rows = await query<{ vin: string; customer_id: string | null; dealership_location_id: string | null }>(
      "SELECT vin, customer_id, dealership_location_id FROM vehicles WHERE id = $1 LIMIT 1",
      [values.vehicle_id],
    );
    if (!rows[0]) throw new ApiError(400, "Selected vehicle not found.", { vehicle_id: "Vehicle not found." });
    return {
      vin: rows[0].vin,
      vehicleCustomerId: rows[0].customer_id,
      vehicleDealershipLocationId: rows[0].dealership_location_id,
    };
  }
  return { vin: null, vehicleCustomerId: null, vehicleDealershipLocationId: null };
}

async function resolveExpenseDealershipLocation(
  vehicleId: string | null,
  customerId: string | null,
  vehicleDealershipLocationId?: string | null,
): Promise<string | null> {
  if (vehicleDealershipLocationId) return vehicleDealershipLocationId;
  if (vehicleId) {
    const rows = await query<{ dealership_location_id: string | null }>(
      "SELECT dealership_location_id FROM vehicles WHERE id = $1 LIMIT 1",
      [vehicleId],
    );
    if (rows[0]?.dealership_location_id) return rows[0].dealership_location_id;
  }
  if (customerId) {
    const rows = await query<{ dealership_location_id: string | null }>(
      "SELECT dealership_location_id FROM customers WHERE id = $1 LIMIT 1",
      [customerId],
    );
    return rows[0]?.dealership_location_id ?? null;
  }
  return null;
}

async function assertCustomer(customerId: string | null): Promise<void> {
  if (!customerId) return;
  const rows = await query<{ id: string }>("SELECT id FROM customers WHERE id = $1 LIMIT 1", [customerId]);
  if (!rows[0]) throw new ApiError(400, "Selected customer not found.", { customer_id: "Customer not found." });
}

async function assertDealer(dealerId: string | null): Promise<void> {
  if (!dealerId) return;
  const rows = await query<{ id: string }>("SELECT id FROM dealers WHERE id = $1 LIMIT 1", [dealerId]);
  if (!rows[0]) throw new ApiError(400, "Selected dealer not found.", { dealer_id: "Dealer not found." });
}

export async function createExpense(values: ExpenseValues, userId: string): Promise<string> {
  const { vin: vehicleVin, vehicleCustomerId, vehicleDealershipLocationId } = await assertLinks(values);
  await assertDealer(values.dealer_id);
  await assertCustomer(values.customer_id);
  const customerId = values.customer_id ?? vehicleCustomerId;
  const dealershipLocationId = await resolveExpenseDealershipLocation(
    values.vehicle_id,
    customerId,
    vehicleDealershipLocationId,
  );
  // A linked vehicle's VIN always comes from the vehicle record, never from
  // stale free text typed into the form.
  const vinText = values.vehicle_id ? vehicleVin : values.vin_text;
  const rows = await query<{ id: string }>(
    `INSERT INTO expenses
       (expense_date, description, category, amount, payment_method, vehicle_id, customer_id,
        vin_text, dealer_id, notes, created_by, dealership_location_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING id`,
    [
      values.expense_date,
      values.description,
      values.category,
      values.amount,
      values.payment_method,
      values.vehicle_id,
      customerId,
      vinText,
      values.dealer_id,
      values.notes,
      userId,
      dealershipLocationId,
    ],
  );
  const id = rows[0].id;
  if (customerId) {
    await logCustomerActivity({
      customerId,
      actorId: userId,
      activityType: "expense.created",
      description: `Expense recorded: ${values.description} ($${values.amount}).`,
      metadata: { expenseId: id, vehicleId: values.vehicle_id },
    });
  }
  return id;
}

export async function updateExpense(id: string, values: ExpenseValues, userId: string | null = null): Promise<void> {
  if (!isUuid(id)) throw new ApiError(404, "Expense not found.");
  const existingRows = await query<{
    vehicle_id: string | null;
    customer_id: string | null;
    dealership_location_id: string | null;
  }>(
    "SELECT vehicle_id, customer_id, dealership_location_id FROM expenses WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
    [id],
  );
  const existing = existingRows[0];
  if (!existing) throw new ApiError(404, "Expense not found.");
  const { vin: vehicleVin, vehicleCustomerId, vehicleDealershipLocationId } = await assertLinks(values);
  await assertDealer(values.dealer_id);
  await assertCustomer(values.customer_id);
  const customerId = values.customer_id ?? vehicleCustomerId;
  const linksChanged =
    (existing.vehicle_id ?? null) !== (values.vehicle_id ?? null) ||
    (existing.customer_id ?? null) !== (customerId ?? null);
  const dealershipLocationId = linksChanged
    ? await resolveExpenseDealershipLocation(values.vehicle_id, customerId, vehicleDealershipLocationId)
    : existing.dealership_location_id;
  const vinText = values.vehicle_id ? vehicleVin : values.vin_text;
  const rows = await query<{ id: string }>(
    `UPDATE expenses
        SET expense_date = $2, description = $3, category = $4, amount = $5,
            payment_method = $6, vehicle_id = $7, customer_id = $8, vin_text = $9,
            dealer_id = $10, notes = $11, dealership_location_id = $12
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
      customerId,
      vinText,
      values.dealer_id,
      values.notes,
      dealershipLocationId,
    ],
  );
  if (!rows[0]) throw new ApiError(404, "Expense not found.");
  if (customerId) {
    await logCustomerActivity({
      customerId,
      actorId: userId,
      activityType: "expense.updated",
      description: `Expense updated: ${values.description} ($${values.amount}).`,
      metadata: { expenseId: id, vehicleId: values.vehicle_id },
    });
  }
}

export async function deleteExpense(id: string, actor: SessionUser): Promise<void> {
  if (!canSupervise(actor.role)) {
    throw new ApiError(403, "Only managers and administrators can delete expenses.");
  }
  if (!isUuid(id)) throw new ApiError(404, "Expense not found.");

  const result = await withTransaction(async (client) => {
    const existing = await client.query<Expense>(
      "SELECT * FROM expenses WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [id],
    );
    if (!existing.rows[0]) throw new ApiError(404, "Expense not found.");
    const attachments = await client.query<{ id: string; storage_path: string; original_filename: string }>(
      "SELECT id, storage_path, original_filename FROM attachments WHERE entity_type = 'expense' AND entity_id = $1",
      [id],
    );
    // Soft-delete the expense and keep every receipt row and stored file so
    // audit records and submitted weekly report snapshots never lose receipts.
    await client.query(
      "UPDATE expenses SET deleted_at = now(), deleted_by = $2 WHERE id = $1",
      [id, actor.id],
    );
    return { expense: existing.rows[0], attachments: attachments.rows };
  });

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
      receiptsPreserved: true,
    },
  });
}
