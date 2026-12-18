import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { DownloadIcon } from "@/components/Icons";
import { EarningsSubnav } from "@/components/EarningsSubnav";
import { EarningsReconciliationPanel } from "@/components/EarningsReconciliationPanel";
import { PaymentHistoryList } from "@/components/PaymentHistoryList";
import { RecordPaymentButton } from "@/components/RecordPaymentButton";
import { RecordReimbursementButton } from "@/components/RecordReimbursementButton";
import { requirePageUser } from "@/lib/auth";
import { accessHas, canViewAllEarnings, loadAccessContext } from "@/lib/access";
import { canApproveExpenses, type ExpenseAccessActor } from "@/lib/expenses";
import { listExpenseReimbursements, listOpenApprovedExpenses } from "@/lib/expense-workflow";
import {
  formatEarningsDateTime,
  getEarningsDashboard,
  paymentStatusTone,
  rateDisplayPeriod,
} from "@/lib/earnings";
import { formatDate, formatHours, formatLongDate, formatMoney, todayIso } from "@/lib/format";
import { EXPENSE_REIMBURSEMENT_METHODS, TITLE_TRANSACTION_CATEGORIES } from "@/lib/constants";
import { accessLocationScope } from "@/lib/location-filter";
import { listLocations } from "@/lib/locations";
import { canAccessTitleCompensation, isMasterAdminRole } from "@/lib/roles";

import { isUuid } from "@/lib/validation";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Earnings & Pay" };

type SearchParams = Promise<{
  userId?: string;
  from?: string;
  to?: string;
  transactionType?: string;
  dealershipId?: string;
  paymentStatus?: string;
  locations?: string | string[];
}>;

function DashboardCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="card flex min-h-[120px] min-w-0 flex-col p-4">
      <p className="break-words text-[11px] font-semibold uppercase leading-tight tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-extrabold leading-tight tracking-tight text-slate-900">{value}</p>
      {hint ? <p className="mt-1 text-xs leading-snug text-slate-500">{hint}</p> : null}
    </div>
  );
}

export default async function EarningsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const params = await searchParams;
  // Other employees' earnings open only with the explicit view-all permission.
  const supervise = canViewAllEarnings(access, "earnings");
  const canRecordPayments = accessHas(access, "payments:create");
  const actor: ExpenseAccessActor = {
    id: user.id,
    role: user.role,
    permissions: access.permissions,
    master: access.master,
    allLocations: access.allLocations,
    locationIds: access.locationIds,
  };
  const canApproveReimbursements = canApproveExpenses(actor);
  const canOpenRateSettings = canAccessTitleCompensation(user.role);
  const isMaster = isMasterAdminRole(user.role);
  const canReconcile = canAccessTitleCompensation(user.role) && accessHas(access, "earnings:manage");
  const requestedUserId =
    supervise && typeof params.userId === "string" && isUuid(params.userId) ? params.userId : null;
  const from = typeof params.from === "string" ? params.from : null;
  const to = typeof params.to === "string" ? params.to : null;
  const transactionType = typeof params.transactionType === "string" ? params.transactionType : null;
  const dealershipId = typeof params.dealershipId === "string" ? params.dealershipId : null;
  const paymentStatus = typeof params.paymentStatus === "string" ? params.paymentStatus : null;
  const today = todayIso();
  const locationScope = accessLocationScope(access);
  const locations = (await listLocations()).filter(
    (location) =>
      location.active &&
      location.is_dealership &&
      (locationScope.mode === "all" || (locationScope.mode === "filter" && locationScope.ids.includes(location.id))),
  );

  const dashboard = await getEarningsDashboard({
    viewerId: user.id,
    viewerRole: user.role,
    userId: requestedUserId,
    from,
    to,
    canViewAll: supervise,
    locationScope,
    transactionType,
    dealershipId,
    paymentStatus,
  });
  const canViewTitleComp = dashboard.canViewTitleCompensation;
  const weekScopeUser = dashboard.scope.userId ?? (supervise ? null : user.id);
  const weekPayrollRow = canViewTitleComp
    ? (
        await query<{ titles: number; included: string }>(
          `SELECT COUNT(*)::int AS titles,
                  COALESCE(SUM(CASE WHEN EXISTS (
                    SELECT 1 FROM weekly_report_revisions rev
                    JOIN weekly_earnings_snapshots snap ON snap.revision_id = rev.id,
                         jsonb_array_elements(COALESCE(snap.calculation_details->'titles', '[]'::jsonb)) t
                     WHERE rev.user_id = e.user_id AND rev.status = 'submitted'
                       AND e.submission_date BETWEEN rev.week_start AND rev.week_end
                       AND t->>'earnings_id' = e.id::text
                  ) THEN e.amount + COALESCE(e.adjustment_total, 0) ELSE 0 END), 0) AS included
             FROM employee_title_earnings e
            WHERE e.status = 'active' AND e.submission_date BETWEEN $1 AND $2
              AND ($3::uuid IS NULL OR e.user_id = $3::uuid)`,
          [dashboard.scope.currentWeekStart, dashboard.scope.currentWeekEnd, weekScopeUser],
        )
      )[0]
    : null;
  const reimbursementOwnerId = canApproveReimbursements
    ? supervise
      ? dashboard.scope.userId
      : requestedUserId
    : user.id;
  const [reimbursements, openApprovedExpenses, reimbursementEmployees] = await Promise.all([
    listExpenseReimbursements({
      userId: reimbursementOwnerId ?? undefined,
      from: dashboard.scope.weekStart,
      to: dashboard.scope.weekEnd,
      includeVoided: true,
      locationScope: canApproveReimbursements ? locationScope : undefined,
    }),
    reimbursementOwnerId
      ? listOpenApprovedExpenses(reimbursementOwnerId, { locationScope })
      : Promise.resolve([]),
    canApproveReimbursements
      ? query<{ id: string; name: string }>("SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name) ASC")
      : Promise.resolve([]),
  ]);
  const reimbursementsPaidTotal = Math.round(
    reimbursements.filter((item) => !item.voided_at).reduce((sum, item) => sum + item.amount, 0) * 100,
  ) / 100;
  const openReimbursementTotal = Math.round(
    openApprovedExpenses.reduce((sum, item) => sum + item.outstanding_amount, 0) * 100,
  ) / 100;
  const selectedEmployee = dashboard.scope.userId
    ? dashboard.scope.users.find((employee) => employee.id === dashboard.scope.userId) ?? null
    : null;
  const periodLabel = selectedEmployee ? selectedEmployee.name : supervise ? "All Employees" : user.name;
  const filterResetHref = "/earnings";
  const exportParams = new URLSearchParams();
  exportParams.set("from", dashboard.scope.from);
  exportParams.set("to", dashboard.scope.to);
  if (dashboard.scope.userId) exportParams.set("userId", dashboard.scope.userId);
  if (dashboard.filters.transactionType) exportParams.set("transactionType", dashboard.filters.transactionType);
  if (dashboard.filters.dealershipId) exportParams.set("dealershipId", dashboard.filters.dealershipId);
  if (dashboard.filters.paymentStatus) exportParams.set("paymentStatus", dashboard.filters.paymentStatus);
  const exportBase = `/api/earnings/export?${exportParams.toString()}`;
  const filterHrefForWeek = (weekStart: string, userId: string) =>
    `/weekly-summary?week=${weekStart}&userId=${userId}`;

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">VIP Motors</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Earnings &amp; Pay</h1>
            <p className="mt-1 text-sm text-slate-500">
              {canViewTitleComp
                ? "Expected earnings from approved timesheet hours and recorded BMV submissions, payments actually received, and outstanding balances. Monday–Sunday work weeks."
                : "Hourly earnings from approved timesheet hours, payments actually received, and outstanding wage balances. Monday–Sunday work weeks."}
            </p>
          </div>
          <div className="action-group w-full lg:w-auto lg:shrink-0 lg:justify-end">
            <div className="grid w-full grid-cols-2 gap-2 min-[420px]:flex min-[420px]:w-auto min-[420px]:flex-wrap">
              <a
                href={`${exportBase}&format=xlsx`}
                className="btn-secondary w-full justify-center min-[420px]:w-auto"
              >
                <DownloadIcon /> Export Excel
              </a>
              <a
                href={`${exportBase}&format=pdf`}
                className="btn-secondary w-full justify-center min-[420px]:w-auto"
              >
                <DownloadIcon /> Export PDF
              </a>
            </div>
            {supervise && canRecordPayments ? (
              <RecordPaymentButton
                employees={dashboard.scope.users}
                defaultUserId={dashboard.scope.userId ?? undefined}
                defaultWeekStart={dashboard.scope.currentWeekStart}
                today={today}
                canAllocateTitleEarnings={canViewTitleComp}
                className="w-full min-[420px]:w-auto"
              />
            ) : null}
            {canApproveReimbursements ? (
              <RecordReimbursementButton
                employees={reimbursementEmployees}
                defaultUserId={reimbursementOwnerId ?? dashboard.scope.userId ?? undefined}
                today={today}
                className="w-full min-[420px]:w-auto"
              />
            ) : null}
          </div>
        </div>
        <EarningsSubnav canAdmin={canOpenRateSettings} canReview={isMaster} canMasterOverview={isMaster} />
        {!canViewTitleComp ? (
          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600" data-title-compensation-restricted="1">
            Hourly earnings are shown for your account. Title-processing compensation is restricted to Master Admin and
            Title Processors.
          </p>
        ) : null}
      </div>

      {canReconcile ? <EarningsReconciliationPanel /> : null}

      <section className="card mt-5 p-4 sm:p-5" aria-label="Earnings filters">
        <form
          method="get"
          action="/earnings"
          className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${supervise ? "lg:grid-cols-4" : "lg:grid-cols-2"} lg:grid-cols-4 lg:items-end`}
        >
          {supervise ? (
            <div>
              <label htmlFor="dashboard-employee" className="label">
                Employee
              </label>
              <select id="dashboard-employee" name="userId" defaultValue={dashboard.scope.userId ?? ""} className="input">
                <option value="">All Employees</option>
                {dashboard.scope.users.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {canViewTitleComp ? (
            <div>
              <label htmlFor="dashboard-type" className="label">
                Transaction type
              </label>
              <select id="dashboard-type" name="transactionType" defaultValue={dashboard.filters.transactionType} className="input">
                <option value="">All transaction types</option>
                {TITLE_TRANSACTION_CATEGORIES.items.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div>
            <label htmlFor="dashboard-dealership" className="label">
              Dealership
            </label>
            <select id="dashboard-dealership" name="dealershipId" defaultValue={dashboard.filters.dealershipId} className="input">
              <option value="">All dealerships</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="dashboard-payment-status" className="label">
              Payment status
            </label>
            <select id="dashboard-payment-status" name="paymentStatus" defaultValue={dashboard.filters.paymentStatus} className="input">
              <option value="">All payment statuses</option>
              <option value="unpaid">Unpaid</option>
              <option value="partially_paid">Partially Paid</option>
              <option value="paid">Paid</option>
              <option value="overpaid">Overpaid</option>
            </select>
          </div>
          <div>
            <label htmlFor="dashboard-from" className="label">
              From date
            </label>
            <input id="dashboard-from" type="date" name="from" defaultValue={dashboard.scope.weekStart} className="input" />
          </div>
          <div>
            <label htmlFor="dashboard-to" className="label">
              To date
            </label>
            <input id="dashboard-to" type="date" name="to" defaultValue={dashboard.scope.weekEnd} className="input" />
          </div>
          <div className="flex flex-col gap-2 min-[420px]:flex-row">
            <button type="submit" className="btn-primary w-full min-[420px]:w-auto">
              Apply Filters
            </button>
            <Link href={filterResetHref} className="btn-secondary w-full min-[420px]:w-auto">
              Reset
            </Link>
          </div>
        </form>
        <p className="mt-2 text-xs text-slate-500">
          Date range filters apply to full Monday–Sunday work weeks. Current week, month-to-date, year-to-date and
          current outstanding balance cards always reflect today.{" "}
          {supervise
            ? "Choose an employee or All Employees, or filter your own work weeks above."
            : "Showing your own earnings only. Use the date range to review earlier work weeks and payments."}{" "}
          The global location filter is not applied to employee-level earnings or payments.
        </p>
      </section>

      <section className="mt-5 grid auto-rows-fr grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3 xl:grid-cols-4" aria-label="Earnings dashboard cards">
        {canViewTitleComp ? (
          <>
            <DashboardCard
              label="Titles Submitted This Week"
              value={String(weekPayrollRow?.titles ?? 0)}
              hint="Qualifying BMV submissions this Monday–Sunday week"
            />
            <DashboardCard
              label="Included in Payroll"
              value={formatMoney(Number(weekPayrollRow?.included ?? 0))}
              hint="This week's earnings captured in submitted weekly payroll snapshots"
            />
          </>
        ) : null}
        <DashboardCard
          label="Paid This Week"
          value={formatMoney(dashboard.cards.currentWeekReceived)}
          hint="Payments allocated to this work week"
        />
        <DashboardCard
          label="Current Week Expected"
          value={formatMoney(dashboard.cards.currentWeekExpected)}
          hint={`${formatLongDate(dashboard.scope.currentWeekStart)} – ${formatLongDate(dashboard.scope.currentWeekEnd)}`}
        />
        <DashboardCard
          label="Current Week Payments Received"
          value={formatMoney(dashboard.cards.currentWeekReceived)}
          hint="Payments allocated to the current work week"
        />
        <DashboardCard
          label="Current Outstanding Balance"
          value={formatMoney(dashboard.cards.currentOutstandingBalance)}
          hint="Unpaid expected earnings across all work weeks"
        />
        <DashboardCard
          label="Month-to-Date Earnings"
          value={formatMoney(dashboard.cards.monthToDateEarnings)}
          hint={`Expected earnings through ${formatDate(today)}`}
        />
        <DashboardCard
          label="Year-to-Date Earnings"
          value={formatMoney(dashboard.cards.yearToDateEarnings)}
          hint={`Expected earnings in ${today.slice(0, 4)} through ${formatDate(today)}`}
        />
        <DashboardCard
          label="Outstanding Earnings"
          value={formatMoney(dashboard.cards.outstandingEarnings)}
          hint="Unpaid expected earnings across all work weeks"
        />
        <DashboardCard
          label="Payments Received"
          value={formatMoney(dashboard.cards.paymentsReceived)}
          hint="Payments allocated in the selected period"
        />
        <DashboardCard
          label="Total Hours Worked"
          value={formatHours(dashboard.cards.totalHoursWorked)}
          hint={`Counted completed shifts · ${formatDate(dashboard.scope.weekStart)} – ${formatDate(dashboard.scope.weekEnd)}`}
        />
        {canViewTitleComp ? (
          <>
            <DashboardCard
              label="Total Titles Processed"
              value={String(dashboard.cards.totalTitlesProcessed)}
              hint={`Qualifying submissions · ${formatDate(dashboard.scope.weekStart)} – ${formatDate(dashboard.scope.weekEnd)}`}
            />
            <DashboardCard
              label="Customer Title Submissions"
              value={String(dashboard.cards.totalCustomerSubmissions)}
              hint="Customer title transactions"
            />
            <DashboardCard
              label="Auction / Dealer Title Submissions"
              value={String(dashboard.cards.totalAuctionSubmissions)}
              hint="Inventory acquisitions (no sale required)"
            />
            <DashboardCard
              label="Other Qualifying Submissions"
              value={String(
                dashboard.cards.totalDealerSubmissions +
                  dashboard.cards.totalDuplicateSubmissions +
                  dashboard.cards.totalOtherSubmissions,
              )}
              hint="Dealer-to-dealer, duplicate, other"
            />
            <DashboardCard
              label="Total Qualifying Submissions"
              value={String(dashboard.cards.totalQualifyingSubmissions)}
              hint="All earned BMV submissions in the selected period"
            />
            <DashboardCard
              label="Total Per-Title Earnings"
              value={formatMoney(dashboard.cards.totalPerTitleEarnings)}
              hint="Snapshotted rate × qualifying submissions"
            />
          </>
        ) : null}
      </section>

      <section className="card mt-5 p-4 sm:p-5" aria-label="Filtered earnings period summary">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Period Summary · {periodLabel}</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {formatLongDate(dashboard.scope.weekStart)} – {formatLongDate(dashboard.scope.weekEnd)}
              {dashboard.scope.userId ? "" : " · combined across all selected employees"}
            </p>
          </div>
          <Badge tone={paymentStatusTone(dashboard.period.status)}>{dashboard.period.status_label}</Badge>
        </div>
        <div className="mt-4 grid auto-rows-fr grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Expected Earnings</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(dashboard.period.expected)}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Total Received</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(dashboard.period.received)}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Remaining Balance</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(dashboard.period.remaining)}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payment Status</p>
            <p className="mt-1 text-sm font-bold text-slate-900">{dashboard.period.status_label}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Hours Worked</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatHours(dashboard.period.hours)}</p>
          </div>
          {canViewTitleComp ? (
            <>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Titles Processed</p>
                <p className="mt-1 text-lg font-extrabold text-slate-900">{dashboard.period.titles}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer</p>
                <p className="mt-1 text-lg font-extrabold text-slate-900">{dashboard.period.customer_submissions}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Auction / Dealer</p>
                <p className="mt-1 text-lg font-extrabold text-slate-900">{dashboard.period.auction_submissions}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Other Qualifying</p>
                <p className="mt-1 text-lg font-extrabold text-slate-900">
                  {dashboard.period.dealer_transfer_submissions + dashboard.period.duplicate_submissions + dashboard.period.other_submissions}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Per-Title Earnings</p>
                <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(dashboard.period.per_title_earnings)}</p>
              </div>
            </>
          ) : null}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payments Received</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(dashboard.period.payments_received)}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Outstanding</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(dashboard.period.outstanding_earnings)}</p>
          </div>
        </div>
      </section>

      <section className="card mt-5 p-4 sm:p-5" aria-label="Weekly earnings breakdown">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Weekly Breakdown</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Weeks with recorded hours, BMV submissions, expected earnings or payments in the selected date range.
          </p>
        </div>
        {dashboard.weekly.length === 0 ? (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-500">
            No weekly earnings, hours, BMV submissions or payments are recorded for this date range.
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {dashboard.weekly.map((week) => (
              <article key={week.week_start} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {formatLongDate(week.week_start)} – {formatLongDate(week.week_end)}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {formatHours(week.hours)} hours
                      {canViewTitleComp ? (
                        <>
                          {" · "}
                          {week.titles} qualifying {week.titles === 1 ? "submission" : "submissions"} ·{" "}
                          {week.customer_submissions} customer · {week.auction_submissions} auction/dealer ·{" "}
                          {week.dealer_transfer_submissions + week.duplicate_submissions + week.other_submissions} other
                          {week.adjusted_titles > 0 ? ` · ${week.adjusted_titles} adjusted` : ""}
                        </>
                      ) : null}
                    </p>
                  </div>
                  <Badge tone={paymentStatusTone(week.status)}>{week.status_label}</Badge>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
                  <div className="rounded-lg bg-slate-50 px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Expected</p>
                    <p className="mt-0.5 font-bold text-slate-900">{formatMoney(week.expected)}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Received</p>
                    <p className="mt-0.5 font-bold text-slate-900">{formatMoney(week.received)}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Remaining</p>
                    <p className="mt-0.5 font-bold text-slate-900">{formatMoney(week.remaining)}</p>
                  </div>
                </div>
                {week.employees.length > 0 ? (
                  <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-100">
                    {week.employees.map((employee) => (
                      <li key={employee.user_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                        <span className="min-w-0">
                          <span className="font-semibold text-slate-800">{employee.user_name}</span>
                          <span className="block text-slate-500">
                            Expected {formatMoney(employee.expected)} · Received {formatMoney(employee.received)} · Remaining{" "}
                            {formatMoney(employee.remaining)} · {employee.status_label ?? ""}
                          </span>
                        </span>
                        <Link
                          href={filterHrefForWeek(week.week_start, employee.user_id)}
                          className="inline-flex min-h-[40px] items-center font-semibold text-brand-700 hover:text-brand-600"
                        >
                          Open weekly summary
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>

      {dashboard.currentRate ? (
        <section className="card mt-5 p-4 sm:p-5" aria-label="Current compensation rate">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Current Rate{selectedEmployee || !supervise ? ` · ${periodLabel}` : ""}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Effective today, {formatDate(today)}. Historical weeks always use the rate effective on their work
                dates.
              </p>
            </div>
            {canOpenRateSettings && dashboard.scope.userId ? (
              <Link href={`/earnings/settings?userId=${dashboard.scope.userId}`} className="btn-secondary">
                Pay Rate Settings
              </Link>
            ) : null}
          </div>
          <div className={`mt-3 grid grid-cols-1 gap-3 ${canViewTitleComp ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Hourly Wage</p>
              <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(dashboard.currentRate.hourly_wage)}/hr</p>
            </div>
            {canViewTitleComp ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Pay Per Title</p>
                <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(dashboard.currentRate.pay_per_title)}/title</p>
              </div>
            ) : null}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Effective Period</p>
              <p className="mt-1 text-sm font-bold text-slate-900">{rateDisplayPeriod(dashboard.currentRate)}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Added {formatEarningsDateTime(dashboard.currentRate.created_at)}
                {dashboard.currentRate.created_by_name ? ` by ${dashboard.currentRate.created_by_name}` : ""}
              </p>
            </div>
          </div>
        </section>
      ) : dashboard.scope.userId ? (
        <section className="card mt-5 p-4 text-sm text-slate-600 sm:p-5" aria-label="Current compensation rate">
          <h2 className="text-base font-semibold text-slate-900">Current Rate · {periodLabel}</h2>
          <p className="mt-1">
            No compensation rate is effective today for {periodLabel}. The Master Administrator can configure
            {canViewTitleComp ? " hourly and per-title rates" : " hourly rates"} in Earnings &amp; Pay Settings.
          </p>
        </section>
      ) : null}

      <section id="payments" className="card mt-5 scroll-mt-24 p-4 sm:p-5" aria-label="Payment history and reconciliation">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Payment History &amp; Reconciliation</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {periodLabel} · payments allocated to work weeks {formatDate(dashboard.scope.weekStart)} –{" "}
              {formatDate(dashboard.scope.weekEnd)}. Expected {formatMoney(dashboard.period.expected)} · Received{" "}
              {formatMoney(dashboard.period.received)} · Remaining {formatMoney(dashboard.period.remaining)}.
            </p>
          </div>
          <Badge tone={paymentStatusTone(dashboard.period.status)}>{dashboard.period.status_label}</Badge>
        </div>
        <div className="mt-4">
          <PaymentHistoryList
            payments={dashboard.payments}
            canManage={supervise}
            showEmployee={supervise}
            showWeek
            emptyMessage="No payments recorded for the selected work weeks."
          />
        </div>
      </section>

      <section id="expense-reimbursements" className="card mt-5 scroll-mt-24 p-4 sm:p-5" aria-label="Expense reimbursements">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Expense Reimbursements</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Approved employee expenses and reimbursement payments are tracked separately from wages, payroll taxes and
              payroll snapshots. Partial and multiple reimbursements are supported.
            </p>
          </div>
          {canApproveReimbursements ? (
            <RecordReimbursementButton
              employees={reimbursementEmployees}
              defaultUserId={reimbursementOwnerId ?? dashboard.scope.userId ?? undefined}
              today={today}
            />
          ) : null}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Outstanding approved expenses</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(openReimbursementTotal)}</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {reimbursementOwnerId
                ? `${openApprovedExpenses.length} approved expense${openApprovedExpenses.length === 1 ? "" : "s"} awaiting reimbursement`
                : "Select an employee in Master Overview or during reimbursement recording to view open expenses."}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Reimbursements paid in period</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(reimbursementsPaidTotal)}</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {formatDate(dashboard.scope.weekStart)} – {formatDate(dashboard.scope.weekEnd)} · separate from wage payments
            </p>
          </div>
        </div>

        {openApprovedExpenses.length > 0 ? (
          <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-semibold text-slate-900">Approved expenses awaiting reimbursement</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2 font-semibold">Expense date</th>
                    <th className="px-3 py-2 font-semibold">Description</th>
                    <th className="px-3 py-2 font-semibold">Dealership</th>
                    <th className="px-3 py-2 text-right font-semibold">Amount</th>
                    <th className="px-3 py-2 text-right font-semibold">Reimbursed</th>
                    <th className="px-3 py-2 text-right font-semibold">Outstanding</th>
                    <th className="px-3 py-2 font-semibold" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {openApprovedExpenses.map((expense) => (
                    <tr key={expense.id}>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{formatDate(expense.expense_date)}</td>
                      <td className="px-3 py-2 text-slate-800">
                        <span className="font-medium">{expense.description}</span>
                        {expense.business_purpose ? (
                          <span className="block text-xs text-slate-500">{expense.business_purpose}</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{expense.dealership_location || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right text-slate-700">{formatMoney(expense.amount)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right text-slate-700">{formatMoney(expense.reimbursed_amount)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-900">{formatMoney(expense.outstanding_amount)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <Link href={`/expenses/${expense.id}`} className="font-semibold text-brand-700 hover:text-brand-600">
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        <div className="mt-4">
          <h3 className="text-sm font-semibold text-slate-900">Reimbursement History</h3>
          {reimbursements.length === 0 ? (
            <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-500">
              No reimbursement payments recorded in this period.
            </p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2 font-semibold">Reimbursement #</th>
                    <th className="px-3 py-2 font-semibold">Payment date</th>
                    {canApproveReimbursements ? <th className="px-3 py-2 font-semibold">Employee</th> : null}
                    <th className="px-3 py-2 font-semibold">Method</th>
                    <th className="px-3 py-2 text-right font-semibold">Amount</th>
                    <th className="px-3 py-2 font-semibold">Applied to expenses</th>
                    <th className="px-3 py-2 font-semibold">Reference / notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reimbursements.map((reimbursement) => (
                    <tr key={reimbursement.id} className={reimbursement.voided_at ? "bg-slate-50 text-slate-400" : ""}>
                      <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-900">
                        {reimbursement.reimbursement_number}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{formatDate(reimbursement.date_paid)}</td>
                      {canApproveReimbursements ? (
                        <td className="px-3 py-2 text-slate-700">{reimbursement.user_name || "Employee"}</td>
                      ) : null}
                      <td className="px-3 py-2 text-slate-600">
                        {EXPENSE_REIMBURSEMENT_METHODS.label(reimbursement.payment_method)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-900">
                        {formatMoney(reimbursement.amount)}
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-600">
                        {reimbursement.allocations.map((allocation) => (
                          <span key={allocation.id} className="block">
                            {allocation.description} · {formatMoney(allocation.amount)}
                          </span>
                        ))}
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-500">
                        {reimbursement.voided_at ? (
                          <span className="font-semibold text-red-600">
                            Voided{reimbursement.void_reason ? `: ${reimbursement.void_reason}` : ""}
                          </span>
                        ) : null}
                        {reimbursement.reference_number ? <span className="block">{reimbursement.reference_number}</span> : null}
                        {reimbursement.notes ? <span className="block">{reimbursement.notes}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
