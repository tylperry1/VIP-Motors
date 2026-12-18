import type { SessionUser } from "./auth";
import { query } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { getActiveEntry, type TimeEntry } from "./timesheet";

export type DashboardTransaction = {
  id: string;
  transaction_type: string;
  transaction_date: string;
  vehicle_id: string;
  vin: string;
  vehicle_label: string;
  previous_holder: string | null;
  new_holder: string | null;
  new_location: string | null;
  party_name: string | null;
  created_at: string;
};

export type ActivityItem = {
  kind: "transaction" | "vehicle" | "expense" | "transfer";
  id: string;
  title: string;
  detail: string;
  created_at: string;
  href: string;
};

export type DashboardData = {
  counts: {
    vehicles: number;
    titlesHeld: number;
    titlesWithDealer: number;
    titlesWaiting: number;
    outstandingTransfers: number;
  };
  recentTransactions: DashboardTransaction[];
  activity: ActivityItem[];
  activeEntry: TimeEntry | null;
  hoursThisWeek: number;
  expensesThisMonth: number;
  expenseSummary: {
    openExpenses: number;
    pendingApprovals: number;
    outstandingReimbursements: number;
  };
};

export async function getDashboardData(
  user: SessionUser,
  locationScope: LocationScope = { mode: "all" },
): Promise<DashboardData> {
  const countsScope = locationScopeClause("v.dealership_location_id", locationScope, 1);
  const transactionScope = locationScopeClause(
    "COALESCE(t.dealership_location_id, v.dealership_location_id)",
    locationScope,
    1,
  );
  const vehicleScope = locationScopeClause("v.dealership_location_id", locationScope, 1);
  const expenseScope = locationScopeClause(
    "COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)",
    locationScope,
    1,
  );
  const transferScope = locationScopeClause(
    "COALESCE(ct.dealership_location_id, v.dealership_location_id)",
    locationScope,
    1,
  );
  const weekScope = locationScopeClause("e.location_id", locationScope, 2);
  const monthScope = locationScopeClause(
    "COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)",
    locationScope,
    1,
  );

  const [countRows, recentTransactions, active, recentVehicles, recentExpenses, recentTransfers, weekRows, monthRows, expenseStatusRows] =
    await Promise.all([
      query<{
        vehicles: number;
        titles_held: number;
        titles_with_dealer: number;
        titles_waiting: number;
        outstanding_transfers: number;
      }>(
        `SELECT
           (SELECT COUNT(*)::int FROM vehicles v
             WHERE v.deleted_at IS NULL AND ${countsScope.sql}) AS vehicles,
           (SELECT COUNT(*)::int FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id
             WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL AND tr.title_holder = 'VIP Motors'
               AND ${countsScope.sql}) AS titles_held,
           (SELECT COUNT(*)::int FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id
             WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL
               AND (tr.title_holder = 'Another dealer' OR tr.title_status = 'with_dealer')
               AND ${countsScope.sql}) AS titles_with_dealer,
           (SELECT COUNT(*)::int FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id
             WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL AND tr.title_status = 'waiting_to_receive'
               AND ${countsScope.sql}) AS titles_waiting,
           (SELECT COUNT(*)::int FROM customer_transfers ct JOIN vehicles v ON v.id = ct.vehicle_id
             WHERE ct.deleted_at IS NULL AND v.deleted_at IS NULL AND ct.status <> 'completed'
               AND ${transferScope.sql}) AS outstanding_transfers`,
        countsScope.params,
      ),
      query<DashboardTransaction>(
        `SELECT t.id, t.transaction_type, t.transaction_date, t.vehicle_id, v.vin,
                concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
                t.previous_holder, t.new_holder, t.new_location, t.party_name, t.created_at
           FROM title_transactions t
           JOIN vehicles v ON v.id = t.vehicle_id
          WHERE t.deleted_at IS NULL AND v.deleted_at IS NULL AND ${transactionScope.sql}
          ORDER BY t.transaction_date DESC, t.created_at DESC
          LIMIT 8`,
        transactionScope.params,
      ),
      getActiveEntry(user.id),
      query<ActivityItem>(
        `SELECT 'vehicle' AS kind, v.id, concat_ws(' ', v.year, v.make, v.model) AS title, v.vin AS detail, v.created_at,
                '/vehicles/' || v.id AS href
           FROM vehicles v WHERE v.deleted_at IS NULL AND ${vehicleScope.sql}
          ORDER BY v.created_at DESC LIMIT 5`,
        vehicleScope.params,
      ),
      query<ActivityItem>(
        `SELECT 'expense' AS kind, e.id, e.description AS title,
                '$' || to_char(e.amount, 'FM999,999,990.00') AS detail, e.created_at,
                '/expenses/' || e.id AS href
           FROM expenses e
           LEFT JOIN vehicles v ON v.id = e.vehicle_id
           LEFT JOIN customers c ON c.id = COALESCE(e.customer_id, v.customer_id)
          WHERE e.deleted_at IS NULL AND ${expenseScope.sql}
          ORDER BY e.created_at DESC LIMIT 5`,
        expenseScope.params,
      ),
      query<ActivityItem>(
        `SELECT 'transfer' AS kind, ct.id,
                COALESCE(ct.customer_name, 'Customer transfer') AS title,
                v.vin || ' · ' || ct.status AS detail, ct.created_at,
                '/transfers/' || ct.id AS href
           FROM customer_transfers ct JOIN vehicles v ON v.id = ct.vehicle_id
          WHERE ct.deleted_at IS NULL AND v.deleted_at IS NULL AND ${transferScope.sql}
          ORDER BY ct.created_at DESC LIMIT 5`,
        transferScope.params,
      ),
      query<{ hours: number }>(
        `WITH e AS (
           SELECT COALESCE(
                    total_hours,
                    GREATEST(0, EXTRACT(EPOCH FROM (COALESCE(clock_out, now()) - clock_in)) / 3600.0
                                - break_minutes / 60.0)
                  ) AS hours,
                  (clock_in AT TIME ZONE 'America/New_York')::date AS work_date
             FROM time_entries e WHERE user_id = $1 AND deleted_at IS NULL AND ${weekScope.sql}
         )
         SELECT COALESCE(SUM(hours) FILTER (
           WHERE work_date >= date_trunc('week', now() AT TIME ZONE 'America/New_York')::date
             AND work_date <= (now() AT TIME ZONE 'America/New_York')::date
         ), 0)::float AS hours FROM e`,
        [user.id, ...weekScope.params],
      ),
      query<{ total: number }>(
        `SELECT COALESCE(SUM(e.amount), 0)::float AS total
           FROM expenses e
           LEFT JOIN vehicles v ON v.id = e.vehicle_id
           LEFT JOIN customers c ON c.id = COALESCE(e.customer_id, v.customer_id)
          WHERE e.deleted_at IS NULL
            AND e.expense_date >= date_trunc('month', CURRENT_DATE)::date
            AND ${monthScope.sql}`,
        monthScope.params,
      ),
      query<{ open_expenses: number; pending_approvals: number; outstanding_reimbursements: number }>(
        `SELECT
           COUNT(*) FILTER (WHERE COALESCE(to_jsonb(e)->>'reimbursement_status', 'not_requested') IN ('not_requested', 'pending'))::int AS open_expenses,
           COUNT(*) FILTER (WHERE to_jsonb(e)->>'reimbursement_status' = 'pending')::int AS pending_approvals,
           COALESCE(SUM(e.amount) FILTER (WHERE COALESCE(to_jsonb(e)->>'reimbursement_status', 'not_requested') IN ('not_requested', 'pending')), 0)::float AS outstanding_reimbursements
           FROM expenses e
           LEFT JOIN vehicles v ON v.id = e.vehicle_id
           LEFT JOIN customers c ON c.id = COALESCE(e.customer_id, v.customer_id)
          WHERE e.deleted_at IS NULL AND ${monthScope.sql}`,
        monthScope.params,
      ),
    ]);

  const transactionActivity: ActivityItem[] = recentTransactions.slice(0, 5).map((entry) => ({
    kind: "transaction",
    id: entry.id,
    title: entry.vehicle_label || entry.vin,
    detail:
      `${entry.previous_holder ?? "—"} → ${entry.new_holder ?? "—"}` +
      (entry.new_location ? ` · ${entry.new_location}` : ""),
    created_at: entry.created_at,
    href: `/vehicles/${entry.vehicle_id}`,
  }));

  const activity = [...transactionActivity, ...recentVehicles, ...recentExpenses, ...recentTransfers]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 10);

  const counts = countRows[0] ?? {
    vehicles: 0,
    titles_held: 0,
    titles_with_dealer: 0,
    titles_waiting: 0,
    outstanding_transfers: 0,
  };

  return {
    counts: {
      vehicles: counts.vehicles,
      titlesHeld: counts.titles_held,
      titlesWithDealer: counts.titles_with_dealer,
      titlesWaiting: counts.titles_waiting,
      outstandingTransfers: counts.outstanding_transfers,
    },
    recentTransactions,
    activity,
    activeEntry: active,
    hoursThisWeek: weekRows[0]?.hours ?? 0,
    expensesThisMonth: monthRows[0]?.total ?? 0,
    expenseSummary: {
      openExpenses: Number(expenseStatusRows[0]?.open_expenses ?? 0),
      pendingApprovals: Number(expenseStatusRows[0]?.pending_approvals ?? 0),
      outstandingReimbursements: Number(expenseStatusRows[0]?.outstanding_reimbursements ?? 0),
    },
  };
}
