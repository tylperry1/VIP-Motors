import { query } from "./db";
import type { Expense } from "./expenses";
import type { Vehicle } from "./vehicles";

export type DashboardCounts = {
  activeTitles: number;
  readyToProcess: number;
  waitingOnBmv: number;
  issues: number;
  completedTitles: number;
  titlesOut: number;
  attentionTitles: number;
  outstandingReimbursements: number;
  outstandingAmount: number;
  monthExpenses: number;
};

export async function getDashboardCounts(): Promise<DashboardCounts> {
  const [vehicleCounts, titlesOutCounts, expenseCounts] = await Promise.all([
    query<{
      active: number;
      ready: number;
      waiting_bmv: number;
      issues: number;
      completed: number;
      attention: number;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status NOT IN ('completed', 'title_issued'))::int AS active,
         COUNT(*) FILTER (WHERE status = 'ready_to_process')::int AS ready,
         COUNT(*) FILTER (WHERE status IN ('waiting_on_bmv', 'submitted_bmv'))::int AS waiting_bmv,
         COUNT(*) FILTER (WHERE status IN ('issue', 'issue_rejection'))::int AS issues,
         COUNT(*) FILTER (WHERE status IN ('completed', 'title_issued'))::int AS completed,
         COUNT(*) FILTER (
           WHERE status IN ('issue', 'issue_rejection', 'not_completed', 'waiting_on_documents')
              OR (complete_by IS NOT NULL AND complete_by < CURRENT_DATE AND status NOT IN ('completed', 'title_issued'))
              OR needs_review = true
         )::int AS attention
       FROM vehicles`,
    ),
    query<{ active: number }>(
      `SELECT COUNT(DISTINCT v.id)::int AS active
         FROM vehicles v
         LEFT JOIN title_submissions s ON s.vehicle_id = v.id
        WHERE s.status <> 'completed' OR (s.id IS NULL AND v.status = 'title_out')`,
    ),
    query<{ outstanding: number; outstanding_amount: string; month_total: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE reimbursement_status = 'pending')::int AS outstanding,
         COALESCE(SUM(amount) FILTER (WHERE reimbursement_status = 'pending'), 0)::text AS outstanding_amount,
         COALESCE(SUM(amount) FILTER (
           WHERE expense_date >= date_trunc('month', CURRENT_DATE)
             AND expense_date < date_trunc('month', CURRENT_DATE) + interval '1 month'
         ), 0)::text AS month_total
       FROM expenses`,
    ),
  ]);

  const vehicles = vehicleCounts[0];
  const expenses = expenseCounts[0];
  return {
    activeTitles: vehicles?.active ?? 0,
    readyToProcess: vehicles?.ready ?? 0,
    waitingOnBmv: vehicles?.waiting_bmv ?? 0,
    issues: vehicles?.issues ?? 0,
    completedTitles: vehicles?.completed ?? 0,
    titlesOut: titlesOutCounts[0]?.active ?? 0,
    attentionTitles: vehicles?.attention ?? 0,
    outstandingReimbursements: expenses?.outstanding ?? 0,
    outstandingAmount: Number(expenses?.outstanding_amount ?? 0),
    monthExpenses: Number(expenses?.month_total ?? 0),
  };
}

export async function getRecentlyUpdatedTitles(): Promise<
  Pick<Vehicle, "id" | "vin" | "year" | "make" | "model" | "customer_name" | "status" | "updated_at" | "location_name">[]
> {
  return query(
    `SELECT v.id, v.vin, v.year, v.make, v.model, v.customer_name, v.status, v.updated_at, l.location_name
       FROM vehicles v JOIN locations l ON l.id = v.location_id
      ORDER BY v.updated_at DESC
      LIMIT 6`,
  );
}

export async function getTitlesNeedingAttention(): Promise<
  Pick<
    Vehicle,
    "id" | "vin" | "year" | "make" | "model" | "customer_name" | "status" | "complete_by" | "needs_review" | "review_note"
  >[]
> {
  return query(
    `SELECT id, vin, year, make, model, customer_name, status, complete_by, needs_review, review_note
       FROM vehicles
      WHERE status IN ('issue', 'issue_rejection', 'not_completed', 'waiting_on_documents')
         OR (complete_by IS NOT NULL AND complete_by < CURRENT_DATE AND status NOT IN ('completed', 'title_issued'))
         OR needs_review = true
      ORDER BY (complete_by IS NULL), complete_by ASC, updated_at DESC
      LIMIT 8`,
  );
}

export async function getRecentExpenses(): Promise<Expense[]> {
  return query<Expense>(
    `SELECT e.*, l.location_name,
       COALESCE((
         SELECT json_agg(json_build_object(
           'id', v.id, 'vin', v.vin, 'year', v.year, 'make', v.make,
           'model', v.model, 'customer_name', v.customer_name
         ))
         FROM expense_vehicles ev JOIN vehicles v ON v.id = ev.vehicle_id
         WHERE ev.expense_id = e.id
       ), '[]'::json) AS vehicles,
       (SELECT COUNT(*)::int FROM documents d WHERE d.expense_id = e.id) AS receipt_count
     FROM expenses e LEFT JOIN locations l ON l.id = e.location_id
     ORDER BY e.expense_date DESC, e.created_at DESC
     LIMIT 5`,
  );
}

export async function getOutstandingReimbursements(): Promise<Expense[]> {
  return query<Expense>(
    `SELECT e.*, l.location_name,
       COALESCE((
         SELECT json_agg(json_build_object(
           'id', v.id, 'vin', v.vin, 'year', v.year, 'make', v.make,
           'model', v.model, 'customer_name', v.customer_name
         ))
         FROM expense_vehicles ev JOIN vehicles v ON v.id = ev.vehicle_id
         WHERE ev.expense_id = e.id
       ), '[]'::json) AS vehicles,
       (SELECT COUNT(*)::int FROM documents d WHERE d.expense_id = e.id) AS receipt_count
     FROM expenses e LEFT JOIN locations l ON l.id = e.location_id
     WHERE e.reimbursement_status = 'pending'
     ORDER BY e.expense_date ASC
     LIMIT 6`,
  );
}
