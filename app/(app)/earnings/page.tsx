import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { DownloadIcon } from "@/components/Icons";
import { EarningsSubnav } from "@/components/EarningsSubnav";
import { PaymentHistoryList } from "@/components/PaymentHistoryList";
import { RecordPaymentButton } from "@/components/RecordPaymentButton";
import { requirePageUser } from "@/lib/auth";
import { accessHas, canViewAllEarnings, loadAccessContext } from "@/lib/access";
import {
  formatEarningsDateTime,
  getEarningsDashboard,
  paymentStatusTone,
  rateDisplayPeriod,
} from "@/lib/earnings";
import { formatDate, formatHours, formatLongDate, formatMoney, todayIso } from "@/lib/format";

import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Earnings & Pay" };

type SearchParams = Promise<{
  userId?: string;
  from?: string;
  to?: string;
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
    <div className="card p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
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
  const canOpenRateSettings = accessHas(access, "compensation:view") || accessHas(access, "compensation:edit");
  const requestedUserId =
    supervise && typeof params.userId === "string" && isUuid(params.userId) ? params.userId : null;
  const from = typeof params.from === "string" ? params.from : null;
  const to = typeof params.to === "string" ? params.to : null;
  const today = todayIso();

  const dashboard = await getEarningsDashboard({
    viewerId: user.id,
    viewerRole: user.role,
    userId: requestedUserId,
    from,
    to,
    canViewAll: supervise,
  });
  const selectedEmployee = dashboard.scope.userId
    ? dashboard.scope.users.find((employee) => employee.id === dashboard.scope.userId) ?? null
    : null;
  const periodLabel = selectedEmployee ? selectedEmployee.name : supervise ? "All Employees" : user.name;
  const filterResetHref = "/earnings";
  const exportParams = new URLSearchParams();
  exportParams.set("from", dashboard.scope.from);
  exportParams.set("to", dashboard.scope.to);
  if (dashboard.scope.userId) exportParams.set("userId", dashboard.scope.userId);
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
              Expected earnings from approved timesheet hours and recorded BMV submissions, payments actually received,
              and outstanding balances. Monday–Sunday work weeks.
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
                className="w-full min-[420px]:w-auto"
              />
            ) : null}
          </div>
        </div>
        <EarningsSubnav canAdmin={canOpenRateSettings || supervise} />
      </div>

      <section className="card mt-5 p-4 sm:p-5" aria-label="Earnings filters">
        <form
          method="get"
          action="/earnings"
          className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${supervise ? "lg:grid-cols-4" : "lg:grid-cols-3"} lg:items-end`}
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

      <section className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4" aria-label="Earnings dashboard cards">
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
          label="Total Titles Processed"
          value={String(dashboard.cards.totalTitlesProcessed)}
          hint={`Qualifying titles · ${formatDate(dashboard.scope.weekStart)} – ${formatDate(dashboard.scope.weekEnd)}`}
        />
        <DashboardCard
          label="Total Hours Worked"
          value={formatHours(dashboard.cards.totalHoursWorked)}
          hint={`Counted completed shifts · ${formatDate(dashboard.scope.weekStart)} – ${formatDate(dashboard.scope.weekEnd)}`}
        />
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
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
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
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Titles Processed</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{dashboard.period.titles}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Hours Worked</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatHours(dashboard.period.hours)}</p>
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
                      {formatHours(week.hours)} hours · {week.titles} completed {week.titles === 1 ? "title" : "titles"}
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
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Hourly Wage</p>
              <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(dashboard.currentRate.hourly_wage)}/hr</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Pay Per Title</p>
              <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(dashboard.currentRate.pay_per_title)}/title</p>
            </div>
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
            No compensation rate is effective today for {periodLabel}. An administrator can configure hourly and
            per-title rates in Earnings &amp; Pay Settings.
          </p>
        </section>
      ) : null}

      <section className="card mt-5 p-4 sm:p-5" aria-label="Payment history and reconciliation">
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
    </div>
  );
}
