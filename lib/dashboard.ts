import type { SessionUser } from "./auth";
import { query } from "./db";
import { getActiveEntry } from "./timesheet";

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
  activeSince: string | null;
  hoursThisWeek: number;
  expensesThisMonth: number;
};

export async function getDashboardData(user: SessionUser): Promise<DashboardData> {
  const [countRows, recentTransactions, active, recentVehicles, recentExpenses, recentTransfers, weekRows, monthRows] =
    await Promise.all([
      query<{
        vehicles: number;
        titles_held: number;
        titles_with_dealer: number;
        titles_waiting: number;
        outstanding_transfers: number;
      }>(
        `SELECT
           (SELECT COUNT(*)::int FROM vehicles) AS vehicles,
           (SELECT COUNT(*)::int FROM title_records WHERE title_holder = 'VIP Motors') AS titles_held,
           (SELECT COUNT(*)::int FROM title_records
             WHERE title_holder = 'Another dealer' OR title_status = 'with_dealer') AS titles_with_dealer,
           (SELECT COUNT(*)::int FROM title_records WHERE title_status = 'waiting_to_receive') AS titles_waiting,
           (SELECT COUNT(*)::int FROM customer_transfers WHERE status <> 'completed') AS outstanding_transfers`,
      ),
      query<DashboardTransaction>(
        `SELECT t.id, t.transaction_type, t.transaction_date, t.vehicle_id, v.vin,
                concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
                t.previous_holder, t.new_holder, t.new_location, t.party_name, t.created_at
           FROM title_transactions t
           JOIN vehicles v ON v.id = t.vehicle_id
          ORDER BY t.transaction_date DESC, t.created_at DESC
          LIMIT 8`,
      ),
      getActiveEntry(user.id),
      query<ActivityItem>(
        `SELECT 'vehicle' AS kind, id, concat_ws(' ', year, make, model) AS title, vin AS detail, created_at,
                '/vehicles/' || id AS href
           FROM vehicles ORDER BY created_at DESC LIMIT 5`,
      ),
      query<ActivityItem>(
        `SELECT 'expense' AS kind, id, description AS title,
                '$' || to_char(amount, 'FM999,999,990.00') AS detail, created_at,
                '/expenses/' || id AS href
           FROM expenses ORDER BY created_at DESC LIMIT 5`,
      ),
      query<ActivityItem>(
        `SELECT 'transfer' AS kind, ct.id,
                COALESCE(ct.customer_name, 'Customer transfer') AS title,
                v.vin || ' · ' || ct.status AS detail, ct.created_at,
                '/transfers/' || ct.id AS href
           FROM customer_transfers ct JOIN vehicles v ON v.id = ct.vehicle_id
          ORDER BY ct.created_at DESC LIMIT 5`,
      ),
      query<{ hours: number }>(
        `WITH e AS (
           SELECT COALESCE(
                    total_hours,
                    GREATEST(0, EXTRACT(EPOCH FROM (COALESCE(clock_out, now()) - clock_in)) / 3600.0
                                - break_minutes / 60.0)
                  ) AS hours,
                  (clock_in AT TIME ZONE 'America/New_York')::date AS work_date
             FROM time_entries WHERE user_id = $1
         )
         SELECT COALESCE(SUM(hours) FILTER (
           WHERE work_date >= date_trunc('week', now() AT TIME ZONE 'America/New_York')::date
             AND work_date <= (now() AT TIME ZONE 'America/New_York')::date
         ), 0)::float AS hours FROM e`,
        [user.id],
      ),
      query<{ total: number }>(
        `SELECT COALESCE(SUM(amount), 0)::float AS total FROM expenses
          WHERE expense_date >= date_trunc('month', CURRENT_DATE)::date`,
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
    activeSince: active?.clock_in ?? null,
    hoursThisWeek: weekRows[0]?.hours ?? 0,
    expensesThisMonth: monthRows[0]?.total ?? 0,
  };
}
