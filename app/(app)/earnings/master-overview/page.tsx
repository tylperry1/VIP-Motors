import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/Badge";
import { EarningsSubnav } from "@/components/EarningsSubnav";
import { PaymentHistoryList } from "@/components/PaymentHistoryList";
import { RecordReimbursementButton } from "@/components/RecordReimbursementButton";
import { loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_REIMBURSEMENT_METHODS,
  EXPENSE_STATUSES,
} from "@/lib/constants";
import { query } from "@/lib/db";
import { getEarningsDashboard } from "@/lib/earnings";
import { listExpenseReimbursements } from "@/lib/expense-workflow";
import { formatDate, formatHours, formatLongDate, formatMoney, todayIso } from "@/lib/format";
import { accessLocationScope, intersectLocationScopes, type LocationScope } from "@/lib/location-filter";
import { listLocations } from "@/lib/locations";
import { getMasterPayrollOverviewExtras } from "@/lib/payroll-overview";
import { canViewTitleCompensationFor } from "@/lib/roles";
import { isUuid, optionalText, validDateString } from "@/lib/validation";
import { normalizeWeekStart, weekEndFor } from "@/lib/weeks";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Master Payroll & Expense Overview" };

type SearchParams = Promise<{
  employeeId?: string;
  dealershipId?: string;
  week?: string;
  expenseStatus?: string;
  compensationType?: string;
}>;

const COMPENSATION_TYPES = [
  { value: "all", label: "All compensation types" },
  { value: "hourly", label: "Employee earnings (all wages)" },
  { value: "title", label: "Title compensation detail" },
  { value: "expenses", label: "Employee expenses" },
  { value: "reimbursements", label: "Expense reimbursements" },
] as const;

function SummaryCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900">{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

export default async function MasterPayrollOverviewPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  if (user.role !== "master_admin") redirect("/earnings");
  const access = await loadAccessContext(user);
  const params = await searchParams;
  const today = todayIso();

  const employeeId =
    typeof params.employeeId === "string" && isUuid(params.employeeId) ? params.employeeId : "";
  const dealershipId =
    typeof params.dealershipId === "string" && isUuid(params.dealershipId) ? params.dealershipId : "";
  const weekStart = normalizeWeekStart(optionalText(params.week) && validDateString(optionalText(params.week) ?? "") ? optionalText(params.week) : null);
  const weekEnd = weekEndFor(weekStart);
  const expenseStatus =
    typeof params.expenseStatus === "string" && EXPENSE_STATUSES.values.includes(params.expenseStatus)
      ? params.expenseStatus
      : "";
  const compensationType = COMPENSATION_TYPES.some((item) => item.value === params.compensationType)
    ? (params.compensationType as string)
    : "all";
  const showEarnings = ["all", "hourly", "title"].includes(compensationType);
  const showTitle = ["all", "title"].includes(compensationType);
  const showExpenses = ["all", "expenses"].includes(compensationType);
  const showReimbursements = ["all", "reimbursements"].includes(compensationType);

  const accessScope = accessLocationScope(access);
  const selectedScope: LocationScope = dealershipId
    ? intersectLocationScopes(accessScope, { mode: "filter", ids: [dealershipId], includeUnassigned: false })
    : accessScope;

  const allLocations = await listLocations();
  const locations = allLocations.filter(
    (location) =>
      location.active &&
      location.is_dealership &&
      (accessScope.mode === "all" || (accessScope.mode === "filter" && accessScope.ids.includes(location.id))),
  );

  const dashboard = await getEarningsDashboard({
    viewerId: user.id,
    viewerRole: access.role,
    userId: employeeId || null,
    from: weekStart,
    to: weekEnd,
    canViewAll: true,
    locationScope: selectedScope,
    dealershipId: dealershipId || null,
  });
  const canViewTitleComp = canViewTitleCompensationFor(access.role, user.id, employeeId || null) && dashboard.canViewTitleCompensation;

  const [extras, reimbursements] = await Promise.all([
    getMasterPayrollOverviewExtras({
      weekStart,
      weekEnd,
      employeeId: employeeId || null,
      expenseStatus,
      locationScope: selectedScope,
    }),
    listExpenseReimbursements({
      userId: employeeId || undefined,
      from: weekStart,
      to: weekEnd,
      includeVoided: true,
      locationScope: selectedScope,
    }),
  ]);

  const activeReimbursements = reimbursements.filter((item) => !item.voided_at);
  const reimbursementsPaidTotal = Math.round(activeReimbursements.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
  const expensesTotal = Math.round(Number(extras.expenses.totalAmount) * 100) / 100;
  const pendingTotal = extras.pendingTotal;
  const earningsRows = dashboard.weekly.flatMap((week) =>
    week.employees.map((employee) => ({
      week_start: week.week_start,
      week_end: week.week_end,
      user_id: employee.user_id,
      user_name: employee.user_name,
      hours: employee.hours,
      expected: employee.expected,
      received: employee.received,
      remaining: employee.remaining,
      status: employee.status,
      status_label: employee.status_label,
    })),
  );
  const totalExpected = Math.round(earningsRows.reduce((sum, row) => sum + row.expected, 0) * 100) / 100;
  const totalReceived = Math.round(earningsRows.reduce((sum, row) => sum + row.received, 0) * 100) / 100;
  const totalRemaining = Math.round(Math.max(totalExpected - totalReceived, 0) * 100) / 100;
  const employeeOptions = dashboard.scope.users;

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3">
        <PageHeader
          eyebrow="VIP Motors"
          title="Master Payroll &amp; Expense Overview"
          description="Consolidated employee weekly earnings, expenses, approvals, reimbursements, title-processing compensation, and payroll payment history. Dealership access boundaries are preserved."
          actions={
            <Link href="/earnings" className="btn-secondary">
              ← Earnings Overview
            </Link>
          }
        />
        <EarningsSubnav canAdmin canReview canMasterOverview />
      </div>

      <section className="card mt-5 p-4 sm:p-5" aria-label="Master overview filters">
        <form
          method="get"
          action="/earnings/master-overview"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end"
        >
          <div>
            <label htmlFor="overview-employee" className="label">
              Employee
            </label>
            <select id="overview-employee" name="employeeId" defaultValue={employeeId} className="input">
              <option value="">All employees</option>
              {employeeOptions.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="overview-dealership" className="label">
              Dealership
            </label>
            <select id="overview-dealership" name="dealershipId" defaultValue={dealershipId} className="input">
              <option value="">All allowed dealerships</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="overview-week" className="label">
              Payroll week beginning (Monday)
            </label>
            <input id="overview-week" type="date" name="week" defaultValue={weekStart} className="input" />
          </div>
          <div>
            <label htmlFor="overview-expense-status" className="label">
              Expense status
            </label>
            <select id="overview-expense-status" name="expenseStatus" defaultValue={expenseStatus} className="input">
              <option value="">All statuses</option>
              {EXPENSE_STATUSES.items.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="overview-comp-type" className="label">
              Compensation type
            </label>
            <select id="overview-comp-type" name="compensationType" defaultValue={compensationType} className="input">
              {COMPENSATION_TYPES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-2 lg:col-span-5">
            <button type="submit" className="btn-primary">
              Apply Filters
            </button>
            <Link href="/earnings/master-overview" className="btn-secondary">
              Reset
            </Link>
            <span className="self-center text-xs text-slate-500">
              Payroll week {formatLongDate(weekStart)} – {formatLongDate(weekEnd)}
              {dealershipId ? " · filtered dealership" : ""}
              {employeeId ? " · filtered employee" : ""}
            </span>
          </div>
        </form>
      </section>

      <section className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Master overview totals">
        <SummaryCard
          label="Employee Weekly Earnings"
          value={formatMoney(totalExpected)}
          hint={`${formatMoney(totalReceived)} paid · ${formatMoney(totalRemaining)} outstanding wages`}
        />
        <SummaryCard
          label="Employee Expenses (selected week)"
          value={formatMoney(extras.expenses.totalAmount)}
          hint={`${extras.expenses.total} expense${extras.expenses.total === 1 ? "" : "s"} matching filters`}
        />
        <SummaryCard
          label="Pending Expense Approvals"
          value={String(extras.pendingCount)}
          hint={`${formatMoney(pendingTotal)} awaiting review`}
        />
        <SummaryCard
          label="Reimbursements Paid (selected week)"
          value={formatMoney(reimbursementsPaidTotal)}
          hint={`${activeReimbursements.length} payment${activeReimbursements.length === 1 ? "" : "s"} · separate from wages`}
        />
        <SummaryCard
          label="Approved Reimbursements Outstanding"
          value={formatMoney(extras.outstandingApproved)}
          hint={`${extras.outstandingApprovedCount} approved expense${extras.outstandingApprovedCount === 1 ? "" : "s"} open`}
        />
        {showTitle ? (
          <SummaryCard
            label="Title-Processing Compensation"
            value={formatMoney(dashboard.period.per_title_earnings)}
            hint={`${dashboard.period.titles} qualifying submission${dashboard.period.titles === 1 ? "" : "s"} · master-only`}
          />
        ) : null}
        <SummaryCard
          label="Payroll Payments Recorded"
          value={String(dashboard.payments.length)}
          hint={`${formatMoney(totalReceived)} allocated in the selected week`}
        />
        <SummaryCard
          label="Total Hours Worked"
          value={formatHours(dashboard.period.hours)}
          hint="Counted completed shifts"
        />
      </section>

      {showEarnings ? (
        <section className="card mt-5 overflow-hidden" aria-label="Employee weekly earnings">
          <div className="flex flex-wrap items-start justify-between gap-2 p-4 sm:p-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Employee Weekly Earnings</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Weekly earnings, payments received, and outstanding wage balances for the selected payroll week.
              </p>
            </div>
            <Badge tone="blue">Wages only — excludes reimbursements</Badge>
          </div>
          {earningsRows.length === 0 ? (
            <p className="border-t border-slate-100 p-4 text-sm text-slate-500 sm:p-5">
              No employee earnings recorded for this payroll week.
            </p>
          ) : (
            <>
            <div className="space-y-2 border-t border-slate-100 p-4 lg:hidden">
              {earningsRows.map((row) => (
                <article key={`${row.week_start}-${row.user_id}`} className="rounded-lg border border-slate-200 p-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-semibold text-slate-900">{row.user_name}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">{formatDate(row.week_start)} – {formatDate(row.week_end)}</p>
                    </div>
                    <Badge tone={row.status === "paid" ? "green" : row.status === "partially_paid" ? "yellow" : "red"}>{row.status_label}</Badge>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
                    <dt className="text-slate-500">Hours</dt>
                    <dd className="text-right font-medium text-slate-800">{formatHours(row.hours)}</dd>
                    <dt className="text-slate-500">Gross earnings</dt>
                    <dd className="text-right font-medium text-slate-800">{formatMoney(row.expected)}</dd>
                    <dt className="text-slate-500">Payments received</dt>
                    <dd className="text-right font-medium text-slate-800">{formatMoney(row.received)}</dd>
                    <dt className="text-slate-500">Outstanding wages</dt>
                    <dd className="text-right font-semibold text-slate-900">{formatMoney(row.remaining)}</dd>
                  </dl>
                  <Link href={`/weekly-summary?week=${row.week_start}&userId=${row.user_id}`} className="btn-secondary btn-sm mt-3 w-full">
                    Weekly summary
                  </Link>
                </article>
              ))}
            </div>
            <div className="hidden overflow-x-auto border-t border-slate-100 lg:block">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-2.5 font-semibold">Employee</th>
                    <th className="px-4 py-2.5 font-semibold">Payroll week</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Hours</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Gross earnings</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Payments received</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Outstanding wages</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 font-semibold" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {earningsRows.map((row) => (
                    <tr key={`${row.week_start}-${row.user_id}`}>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{row.user_name}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                        {formatDate(row.week_start)} – {formatDate(row.week_end)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-600">{formatHours(row.hours)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-slate-900">{formatMoney(row.expected)}</td>
                      <td className="px-4 py-2.5 text-right text-slate-700">{formatMoney(row.received)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-slate-900">{formatMoney(row.remaining)}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone={row.status === "paid" ? "green" : row.status === "partially_paid" ? "yellow" : "red"}>
                          {row.status_label}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Link
                          href={`/weekly-summary?week=${row.week_start}&userId=${row.user_id}`}
                          className="font-semibold text-brand-700 hover:text-brand-600"
                        >
                          Weekly summary
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </section>
      ) : null}

      {showTitle && canViewTitleComp ? (
        <section className="card mt-5 p-4 sm:p-5" aria-label="Title-processing compensation">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Title-Processing Compensation</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Per-title earnings for qualifying BMV submissions in the selected payroll week. Visible only to authorized
              roles.
            </p>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Qualifying submissions</p>
              <p className="mt-1 text-xl font-extrabold text-slate-900">{dashboard.period.titles}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Per-title earnings</p>
              <p className="mt-1 text-xl font-extrabold text-slate-900">
                {formatMoney(dashboard.period.per_title_earnings)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title pay in period</p>
              <p className="mt-1 text-xl font-extrabold text-slate-900">
                {formatMoney(Math.max(dashboard.period.per_title_earnings, 0))}
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {showExpenses ? (
        <>
          <section className="card mt-5 p-4 sm:p-5" aria-label="Pending expense approvals">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Pending Expense Approvals</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Submitted and pending employee expenses for the selected payroll week awaiting review.
                </p>
              </div>
              <Link href="/expenses?status=submitted" className="btn-secondary btn-sm">
                Open Expenses
              </Link>
            </div>
            {extras.pendingExpenses.length === 0 ? (
              <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-500">
                No pending expense approvals for the selected filters.
              </p>
            ) : (
              <>
              <div className="mt-3 space-y-2 lg:hidden">
                {extras.pendingExpenses.map((expense) => (
                  <article key={expense.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-slate-900">{expense.employee_name || "Employee"}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">{formatDate(expense.expense_date)} · {expense.dealership_location || "—"}</p>
                      </div>
                      <Badge tone={EXPENSE_STATUSES.tone(expense.status)}>{EXPENSE_STATUSES.label(expense.status)}</Badge>
                    </div>
                    <p className="mt-2 break-words font-medium text-slate-900">{expense.description}</p>
                    {expense.business_purpose ? <p className="mt-0.5 break-words text-slate-500">{expense.business_purpose}</p> : null}
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">{formatMoney(expense.amount)}</span>
                      <Link href={`/expenses/${expense.id}`} className="btn-secondary btn-sm">Review</Link>
                    </div>
                  </article>
                ))}
              </div>
              <div className="mt-3 hidden overflow-x-auto lg:block">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-2 font-semibold">Employee</th>
                      <th className="px-3 py-2 font-semibold">Expense date</th>
                      <th className="px-3 py-2 font-semibold">Description / purpose</th>
                      <th className="px-3 py-2 font-semibold">Dealership</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 text-right font-semibold">Amount</th>
                      <th className="px-3 py-2 font-semibold" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {extras.pendingExpenses.map((expense) => (
                      <tr key={expense.id}>
                        <td className="px-3 py-2 font-semibold text-slate-900">{expense.employee_name || "Employee"}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-slate-600">{formatDate(expense.expense_date)}</td>
                        <td className="px-3 py-2">
                          <span className="font-medium text-slate-900">{expense.description}</span>
                          {expense.business_purpose ? (
                            <span className="block text-xs text-slate-500">{expense.business_purpose}</span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{expense.dealership_location || "—"}</td>
                        <td className="px-3 py-2">
                          <Badge tone={EXPENSE_STATUSES.tone(expense.status)}>{EXPENSE_STATUSES.label(expense.status)}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-900">
                          {formatMoney(expense.amount)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Link href={`/expenses/${expense.id}`} className="font-semibold text-brand-700 hover:text-brand-600">
                            Review
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>

          <section className="card mt-5 overflow-hidden" aria-label="Employee expenses">
            <div className="flex flex-wrap items-start justify-between gap-2 p-4 sm:p-5">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Employee Expenses</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Employee-submitted expenses for the selected payroll week, employee, dealership and status filter.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {extras.statusTotals.map((item) => (
                  <Badge key={item.status} tone={EXPENSE_STATUSES.tone(item.status)}>
                    {EXPENSE_STATUSES.label(item.status)}: {item.count} · {formatMoney(item.total)}
                  </Badge>
                ))}
              </div>
            </div>
            {extras.expenses.items.length === 0 ? (
              <p className="border-t border-slate-100 p-4 text-sm text-slate-500 sm:p-5">
                No employee expenses match these filters.
              </p>
            ) : (
              <>
              <div className="space-y-2 border-t border-slate-100 p-4 lg:hidden">
                {extras.expenses.items.map((expense) => (
                  <article key={expense.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-slate-900">{expense.employee_name || "Employee"}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">{formatDate(expense.expense_date)} · {expense.dealership_location || "—"}</p>
                      </div>
                      <Badge tone={EXPENSE_STATUSES.tone(expense.status)}>{EXPENSE_STATUSES.label(expense.status)}</Badge>
                    </div>
                    <p className="mt-2 break-words font-medium text-slate-900">{expense.description}</p>
                    {expense.business_purpose ? <p className="mt-0.5 break-words text-slate-500">{expense.business_purpose}</p> : null}
                    <p className="mt-1 text-[11px] text-slate-500">{EXPENSE_CATEGORIES.label(expense.category)}</p>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
                      <dt className="text-slate-500">Amount</dt>
                      <dd className="text-right font-semibold text-slate-900">{formatMoney(Number(expense.amount))}</dd>
                      <dt className="text-slate-500">Reimbursed</dt>
                      <dd className="text-right text-slate-700">{formatMoney(expense.reimbursed_amount)}</dd>
                      <dt className="text-slate-500">Outstanding</dt>
                      <dd className="text-right font-semibold text-slate-900">{formatMoney(expense.outstanding_amount)}</dd>
                    </dl>
                    <Link href={`/expenses/${expense.id}`} className="btn-secondary btn-sm mt-3 w-full">Open</Link>
                  </article>
                ))}
              </div>
              <div className="hidden overflow-x-auto border-t border-slate-100 lg:block">
                <table className="w-full min-w-[980px] text-left text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2.5 font-semibold">Employee</th>
                      <th className="px-4 py-2.5 font-semibold">Expense date</th>
                      <th className="px-4 py-2.5 font-semibold">Description</th>
                      <th className="px-4 py-2.5 font-semibold">Category</th>
                      <th className="px-4 py-2.5 font-semibold">Dealership</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Reimbursed</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Outstanding</th>
                      <th className="px-4 py-2.5 font-semibold" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {extras.expenses.items.map((expense) => (
                      <tr key={expense.id}>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{expense.employee_name || "Employee"}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">{formatDate(expense.expense_date)}</td>
                        <td className="px-4 py-2.5">
                          <span className="font-medium text-slate-900">{expense.description}</span>
                          {expense.business_purpose ? (
                            <span className="block text-xs text-slate-500">{expense.business_purpose}</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{EXPENSE_CATEGORIES.label(expense.category)}</td>
                        <td className="px-4 py-2.5 text-slate-600">{expense.dealership_location || "—"}</td>
                        <td className="px-4 py-2.5">
                          <Badge tone={EXPENSE_STATUSES.tone(expense.status)}>{EXPENSE_STATUSES.label(expense.status)}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold text-slate-900">
                          {formatMoney(Number(expense.amount))}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right text-slate-700">
                          {formatMoney(expense.reimbursed_amount)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold text-slate-900">
                          {formatMoney(expense.outstanding_amount)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <Link href={`/expenses/${expense.id}`} className="font-semibold text-brand-700 hover:text-brand-600">
                            Open
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>
        </>
      ) : null}

      {showReimbursements ? (
        <section className="card mt-5 p-4 sm:p-5" aria-label="Approved and outstanding reimbursements">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Approved and Outstanding Reimbursements</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Reimbursement payments recorded during the selected week and approved expenses still awaiting
                reimbursement. Separate from wages and payroll snapshots.
              </p>
            </div>
            <RecordReimbursementButton
              employees={employeeOptions}
              defaultUserId={employeeId || undefined}
              today={today}
            />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Reimbursements paid</p>
              <p className="mt-1 text-xl font-extrabold text-slate-900">{formatMoney(reimbursementsPaidTotal)}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">{activeReimbursements.length} active payments in week</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Approved outstanding</p>
              <p className="mt-1 text-xl font-extrabold text-slate-900">{formatMoney(extras.outstandingApproved)}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {extras.outstandingApprovedCount} approved expense{extras.outstandingApprovedCount === 1 ? "" : "s"} across all weeks
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Expenses matching filters</p>
              <p className="mt-1 text-xl font-extrabold text-slate-900">{formatMoney(expensesTotal)}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">Total of this page&apos;s filtered expense rows</p>
            </div>
          </div>
          {reimbursements.length === 0 ? (
            <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-500">
              No reimbursement payments recorded in this payroll week for these filters.
            </p>
          ) : (
            <>
            <div className="mt-4 space-y-2 lg:hidden">
              {reimbursements.map((reimbursement) => (
                <article key={reimbursement.id} className={`rounded-lg border border-slate-200 p-3 text-xs ${reimbursement.voided_at ? "bg-slate-50 text-slate-400" : ""}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900">{reimbursement.reimbursement_number}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">{formatDate(reimbursement.date_paid)} · {reimbursement.user_name || "Employee"}</p>
                    </div>
                    <span className="text-sm font-semibold text-slate-900">{formatMoney(reimbursement.amount)}</span>
                  </div>
                  <p className="mt-1 text-slate-600">{EXPENSE_REIMBURSEMENT_METHODS.label(reimbursement.payment_method)}</p>
                  {reimbursement.allocations.map((allocation) => (
                    <p key={allocation.id} className="mt-1 break-words">
                      <Link href={`/expenses/${allocation.expense_id}`} className="font-medium text-brand-700 hover:underline">{allocation.description}</Link>{" "}· {formatMoney(allocation.amount)}
                    </p>
                  ))}
                  {reimbursement.voided_at ? (
                    <p className="mt-1 break-words font-semibold text-red-600">Voided{reimbursement.void_reason ? `: ${reimbursement.void_reason}` : ""}</p>
                  ) : null}
                  {reimbursement.reference_number ? <p className="mt-1 break-words text-slate-600">{reimbursement.reference_number}</p> : null}
                  {reimbursement.notes ? <p className="mt-1 break-words text-slate-500">{reimbursement.notes}</p> : null}
                </article>
              ))}
            </div>
            <div className="mt-4 hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2 font-semibold">Reimbursement #</th>
                    <th className="px-3 py-2 font-semibold">Payment date</th>
                    <th className="px-3 py-2 font-semibold">Employee</th>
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
                      <td className="px-3 py-2 text-slate-700">{reimbursement.user_name || "Employee"}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {EXPENSE_REIMBURSEMENT_METHODS.label(reimbursement.payment_method)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-900">
                        {formatMoney(reimbursement.amount)}
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-600">
                        {reimbursement.allocations.map((allocation) => (
                          <span key={allocation.id} className="block">
                            <Link href={`/expenses/${allocation.expense_id}`} className="font-medium text-brand-700 hover:underline">
                              {allocation.description}
                            </Link>{" "}
                            · {formatMoney(allocation.amount)}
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
            </>
          )}
        </section>
      ) : null}

      {showReimbursements || showEarnings ? (
        <section className="card mt-5 p-4 sm:p-5" aria-label="Payroll payment history">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Payroll Payment History</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Wage payments recorded for the selected payroll week and employees. Expense reimbursements are separate.
            </p>
          </div>
          <div className="mt-4">
            <PaymentHistoryList
              payments={dashboard.payments}
              canManage
              showEmployee
              showWeek
              emptyMessage="No payroll payments recorded for the selected work weeks."
            />
          </div>
        </section>
      ) : null}
    </div>
  );
}
