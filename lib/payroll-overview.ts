import { query } from "./db";
import type { Expense } from "./expenses";
import { listExpenses } from "./expenses";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { isUuid } from "./validation";

export type PayrollOverviewPendingExpense = {
  id: string;
  expense_date: string;
  description: string;
  business_purpose: string | null;
  amount: number;
  status: string;
  submitted_at: string | null;
  employee_id: string | null;
  employee_name: string | null;
  dealership_location: string | null;
};

export type PayrollOverviewExtras = {
  expenses: {
    items: Expense[];
    total: number;
    totalAmount: number;
    totalPages: number;
    page: number;
    pageSize: number;
  };
  statusTotals: Array<{ status: string; count: number; total: number }>;
  pendingExpenses: PayrollOverviewPendingExpense[];
  pendingCount: number;
  pendingTotal: number;
  outstandingApproved: number;
  outstandingApprovedCount: number;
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

export async function getMasterPayrollOverviewExtras(filters: {
  weekStart: string;
  weekEnd: string;
  employeeId?: string | null;
  expenseStatus?: string | null;
  locationScope: LocationScope;
}): Promise<PayrollOverviewExtras> {
  const employeeId = isUuid(filters.employeeId ?? "") ? filters.employeeId : null;
  const status = filters.expenseStatus ?? "";
  const baseParams: unknown[] = [filters.weekStart, filters.weekEnd, employeeId];
  const baseWhere = [
    "e.deleted_at IS NULL",
    "e.employee_id IS NOT NULL",
    "e.expense_date BETWEEN $1::date AND $2::date",
    "($3::uuid IS NULL OR e.employee_id = $3::uuid)",
  ];
  const scope = locationScopeClause("e.dealership_location_id", filters.locationScope, baseParams.length + 1);
  baseParams.push(...scope.params);
  baseWhere.push(scope.sql);
  const outstandingParams: unknown[] = [employeeId];
  const outstandingScope = locationScopeClause("e.dealership_location_id", filters.locationScope, 2);
  outstandingParams.push(...outstandingScope.params);

  const [statusRows, pendingRows, outstandingRows, expensesResult] = await Promise.all([
    query<{ status: string; count: number; total: number }>(
      `SELECT e.status, COUNT(*)::int AS count, COALESCE(SUM(e.amount), 0)::float AS total
         FROM expenses e
        WHERE ${baseWhere.join(" AND ")}
        GROUP BY e.status`,
      baseParams,
    ),
    query<{
      id: string;
      expense_date: unknown;
      description: string;
      business_purpose: string | null;
      amount: number;
      status: string;
      submitted_at: unknown;
      employee_id: string | null;
      employee_name: string | null;
      dealership_location: string | null;
      total_count: number;
      total_amount: number;
    }>(
      `SELECT e.id, e.expense_date, e.description, e.business_purpose, e.amount::float AS amount,
              e.status, e.submitted_at, e.employee_id, u.name AS employee_name, l.name AS dealership_location,
              COUNT(*) OVER()::int AS total_count, COALESCE(SUM(e.amount) OVER(), 0)::float AS total_amount
         FROM expenses e
         LEFT JOIN users u ON u.id = e.employee_id
         LEFT JOIN locations l ON l.id = e.dealership_location_id
        WHERE ${baseWhere.join(" AND ")}
          AND e.status IN ('submitted', 'pending_approval')
        ORDER BY e.submitted_at ASC NULLS FIRST, e.expense_date ASC
        LIMIT 100`,
      baseParams,
    ),
    query<{ outstanding: number; count: number }>(
      `SELECT COALESCE(SUM(GREATEST(e.amount - COALESCE(paid.total, 0), 0)), 0)::float AS outstanding,
              COUNT(*) FILTER (WHERE e.amount - COALESCE(paid.total, 0) > 0.009)::int AS count
         FROM expenses e
         LEFT JOIN LATERAL (
           SELECT SUM(a.amount) AS total
             FROM expense_reimbursement_allocations a
             JOIN expense_reimbursements r ON r.id = a.reimbursement_id
            WHERE a.expense_id = e.id AND a.voided_at IS NULL AND r.voided_at IS NULL
         ) paid ON true
        WHERE e.deleted_at IS NULL AND e.employee_id IS NOT NULL AND e.status = 'approved'
          AND ($1::uuid IS NULL OR e.employee_id = $1::uuid)
          AND ${outstandingScope.sql}`,
      outstandingParams,
    ),
    listExpenses({
      from: filters.weekStart,
      to: filters.weekEnd,
      employeeId: employeeId ?? undefined,
      status,
      employeeOnly: true,
      locationScope: filters.locationScope,
      page: 1,
      pageSize: 100,
    }),
  ]);

  const outstandingApproved = Number(outstandingRows[0]?.outstanding ?? 0);
  const outstandingApprovedCount = Number(outstandingRows[0]?.count ?? 0);

  const statusTotals = statusRows.map((row) => ({
    status: row.status,
    count: Number(row.count ?? 0),
    total: Number(row.total ?? 0),
  }));

  return {
    expenses: {
      items: expensesResult.expenses,
      total: expensesResult.total,
      totalAmount: expensesResult.totalAmount,
      totalPages: expensesResult.totalPages,
      page: expensesResult.page,
      pageSize: expensesResult.pageSize,
    },
    statusTotals,
    pendingCount: Number(pendingRows[0]?.total_count ?? 0),
    pendingTotal: Math.round(Number(pendingRows[0]?.total_amount ?? 0) * 100) / 100,
    pendingExpenses: pendingRows.map((row) => ({
      id: row.id,
      expense_date: toDateOnly(row.expense_date),
      description: row.description,
      business_purpose: row.business_purpose,
      amount: Number(row.amount ?? 0),
      status: row.status,
      submitted_at: toIso(row.submitted_at),
      employee_id: row.employee_id,
      employee_name: row.employee_name,
      dealership_location: row.dealership_location,
    })),
    outstandingApproved: Math.round(outstandingApproved * 100) / 100,
    outstandingApprovedCount,
  };
}
