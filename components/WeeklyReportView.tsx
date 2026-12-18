import Link from "next/link";
import { Badge } from "./Badge";
import { DeadlinePriorityBadge } from "./DeadlinePriorityBadge";
import { EarningsPanel, type EarningsPaymentContext } from "./EarningsPanel";
import { ReceiptLinks } from "./ReceiptPreviewList";
import { WeeklyTimesheetEditor } from "./WeeklyTimesheetEditor";
import { EXPENSE_STATUSES, TITLE_STATUSES, TITLE_TRANSACTION_TYPES, stateLabel } from "@/lib/constants";
import { bmvLocationLabel, bmvSnapshotToLocation } from "@/lib/bmv-location-format";
import { formatDate, formatHours, formatMoney, formatTime } from "@/lib/format";
import type { WeeklyReportData } from "@/lib/weekly-summary";
import { expirationTypeLabel, formatDaysRemaining, type DeadlinePriority } from "@/lib/title-deadline-calc";

function SummaryCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

function CountChip({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-0.5 text-lg font-bold text-slate-900">{value}</p>
    </div>
  );
}

export function WeeklyReportView({
  report,
  editable,
  canEditTimesheet,
  targetUserId,
  paymentContext = null,
  canViewTitleCompensation = false,
}: {
  report: WeeklyReportData;
  editable: boolean;
  canEditTimesheet: boolean;
  targetUserId: string;
  paymentContext?: EarningsPaymentContext | null;
  canViewTitleCompensation?: boolean;
}) {
  const counts = report.titles.counts;
  const workSummary = report.work_summary ?? {
    week_start: report.week.start,
    week_end: report.week.end,
    total_hours: report.timesheet.total_hours,
    regular_hours: report.timesheet.total_hours,
    overtime_hours: 0,
    overtime_supported: false,
  };
  const expenseBreakdown = report.expenses.status_breakdown;
  const expenseReimbursements = report.expenses.reimbursements;
  const sanitizedTitleEarnings = canViewTitleCompensation ? report.earnings?.title_earnings ?? 0 : 0;
  const weeklyTotals = report.weekly_totals ?? {
    gross_employee_earnings: report.earnings?.total_expected ?? 0,
    hourly_earnings: report.earnings?.hourly_earnings ?? 0,
    other_earnings: 0,
    title_processing_earnings: sanitizedTitleEarnings,
    approved_expense_reimbursements: expenseBreakdown?.approved_total ?? 0,
    payments_received: report.earnings?.payments_received ?? 0,
    reimbursements_paid: expenseReimbursements?.paid ?? 0,
    outstanding_wages: report.earnings?.remaining_unpaid ?? 0,
    outstanding_reimbursements: expenseReimbursements?.outstanding_approved ?? 0,
  };
  return (
    <div className="space-y-6">
      <section className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4" aria-label="Weekly summary cards">
        <SummaryCard
          label="Titles Processed"
          value={String(report.titles.processed)}
          hint="Unique vehicles marked completed"
        />
        <SummaryCard
          label="Total Hours"
          value={formatHours(report.timesheet.total_hours)}
          hint="Completed shifts only"
        />
        <SummaryCard label="Total Expenses" value={formatMoney(report.expenses.total)} hint={`${report.expenses.count} expense records`} />
        <SummaryCard label="Days Worked" value={String(report.timesheet.days_worked)} hint="Monday through Sunday" />
      </section>

      <section className="card p-4 sm:p-5" aria-label="Work summary">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Work Summary</h2>
            <p className="mt-1 text-xs text-slate-500">
              Week beginning {formatDate(workSummary.week_start)} and ending {formatDate(workSummary.week_end)}.
            </p>
          </div>
          <span className="text-xs text-slate-500">Monday–Sunday work week</span>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <CountChip label="Total hours" value={formatHours(workSummary.total_hours)} />
          <CountChip label="Regular hours" value={formatHours(workSummary.regular_hours)} />
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Overtime</p>
            <p className="mt-0.5 text-sm font-bold text-slate-900">
              {workSummary.overtime_supported ? formatHours(workSummary.overtime_hours) : "Not calculated"}
            </p>
            {!workSummary.overtime_supported ? (
              <p className="mt-0.5 text-[10px] text-slate-500">Overtime is not supported by the current payroll system.</p>
            ) : null}
          </div>
          <CountChip label="Days worked" value={report.timesheet.days_worked} />
        </div>
      </section>

      <section className="card p-4 sm:p-5" aria-label="Customer title deadlines">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Customer Title Deadlines</h2>
            <p className="mt-1 text-xs text-slate-500">
              Customer title transfer deadlines for this employee and week. Internal dealership target dates — not legal
              deadlines.
            </p>
          </div>
          <span className="text-xs text-slate-500">{(report.titleDeadlines ?? []).length} title deadline records</span>
        </div>
        {(report.titleDeadlines ?? []).length === 0 ? (
          <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">
            No customer title deadline records for this week.
          </p>
        ) : (
          <div className="mt-3 space-y-3 lg:hidden">
            {(report.titleDeadlines ?? []).map((deadline) => (
              <article key={deadline.transfer_id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-slate-900">
                      {deadline.customer_name || "Customer"} · {deadline.vehicle_label}
                    </p>
                    <p className="mt-0.5 break-all font-mono text-xs text-slate-500">{deadline.vin}</p>
                  </div>
                  <DeadlinePriorityBadge priority={deadline.priority as DeadlinePriority} size="sm" />
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">State</dt>
                    <dd className="mt-0.5 text-slate-700">{deadline.purchase_state ? stateLabel(deadline.purchase_state) : "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Target completion</dt>
                    <dd className="mt-0.5 font-semibold text-slate-800">
                      {deadline.target_completion_date ? formatDate(deadline.target_completion_date) : "Missing Tag Expiration"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Tag expiration</dt>
                    <dd className="mt-0.5 text-slate-700">
                      {deadline.tag_expiration_date ? formatDate(deadline.tag_expiration_date) : "Missing"} (
                      {expirationTypeLabel(deadline.tag_expiration_type)})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Days remaining</dt>
                    <dd className="mt-0.5 text-slate-700">{formatDaysRemaining(deadline.days_remaining)}</dd>
                  </div>
                </dl>
                {editable ? (
                  <Link href={`/transfers/${deadline.transfer_id}#deadline`} className="btn-secondary mt-3 w-full text-center">
                    Open full title record
                  </Link>
                ) : null}
              </article>
            ))}
          </div>
        )}
        {(report.titleDeadlines ?? []).length > 0 ? (
          <div className="mt-3 hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2.5 font-semibold">Customer</th>
                  <th className="px-3 py-2.5 font-semibold">Vehicle</th>
                  <th className="px-3 py-2.5 font-semibold">VIN</th>
                  <th className="px-3 py-2.5 font-semibold">State</th>
                  <th className="px-3 py-2.5 font-semibold">Target completion</th>
                  <th className="px-3 py-2.5 font-semibold">Tag expiration</th>
                  <th className="px-3 py-2.5 font-semibold">Days remaining</th>
                  <th className="px-3 py-2.5 font-semibold">Priority</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(report.titleDeadlines ?? []).map((deadline) => (
                  <tr key={deadline.transfer_id}>
                    <td className="px-3 py-2.5 font-medium text-slate-900">
                      {editable ? (
                        <Link href={`/transfers/${deadline.transfer_id}#deadline`} className="hover:text-brand-700">
                          {deadline.customer_name || "Customer"}
                        </Link>
                      ) : (
                        deadline.customer_name || "Customer"
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{deadline.vehicle_label}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-slate-700">{deadline.vin}</td>
                    <td className="px-3 py-2.5 text-slate-600">
                      {deadline.purchase_state ? stateLabel(deadline.purchase_state) : "—"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                      {deadline.target_completion_date ? formatDate(deadline.target_completion_date) : "Missing Tag Expiration"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                      {deadline.tag_expiration_date ? formatDate(deadline.tag_expiration_date) : "Missing"} (
                      {expirationTypeLabel(deadline.tag_expiration_type)})
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                      {formatDaysRemaining(deadline.days_remaining)}
                    </td>
                    <td className="px-3 py-2.5">
                      <DeadlinePriorityBadge priority={deadline.priority as DeadlinePriority} size="sm" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <div aria-label="Weekly earnings report">
        <EarningsPanel
          earnings={report.earnings}
          paymentContext={
            paymentContext && canViewTitleCompensation
              ? paymentContext
              : paymentContext
                ? { ...paymentContext, canCorrectTitles: false, canAllocateTitleEarnings: false }
                : null
          }
          canViewTitleCompensation={canViewTitleCompensation}
        />
      </div>

      <section className="card p-4 sm:p-5" aria-label="Weekly totals">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Weekly Totals</h2>
          <p className="mt-1 text-xs text-slate-500">
            Employee wages and expense reimbursements are shown separately. Reimbursements are never merged into gross
            earnings or tax reporting.
          </p>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <h3 className="text-sm font-semibold text-slate-900">Employee Wages</h3>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-600">Gross employee earnings</dt>
                <dd className="font-semibold text-slate-900">{formatMoney(weeklyTotals.gross_employee_earnings)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 pl-3 text-xs">
                <dt className="text-slate-500">Hourly earnings</dt>
                <dd className="text-slate-700">{formatMoney(weeklyTotals.hourly_earnings)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 pl-3 text-xs">
                <dt className="text-slate-500">Other authorized earnings</dt>
                <dd className="text-slate-700">{formatMoney(weeklyTotals.other_earnings)}</dd>
              </div>
              {canViewTitleCompensation ? (
                <div className="flex items-center justify-between gap-3 pl-3 text-xs">
                  <dt className="text-slate-500">Title-processing earnings (authorized)</dt>
                  <dd className="text-slate-700">{formatMoney(weeklyTotals.title_processing_earnings)}</dd>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-600">Payments received (wages)</dt>
                <dd className="font-semibold text-slate-900">{formatMoney(weeklyTotals.payments_received)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-600">Outstanding wages</dt>
                <dd className="font-semibold text-slate-900">{formatMoney(weeklyTotals.outstanding_wages)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[11px] text-slate-500">
              Wages only. Expense reimbursements are excluded from these figures.
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-semibold text-slate-900">Expense Reimbursements</h3>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-600">Approved expense reimbursements</dt>
                <dd className="font-semibold text-slate-900">{formatMoney(weeklyTotals.approved_expense_reimbursements)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-600">Reimbursements paid</dt>
                <dd className="font-semibold text-slate-900">{formatMoney(weeklyTotals.reimbursements_paid)}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-600">Outstanding approved reimbursements</dt>
                <dd className="font-semibold text-slate-900">{formatMoney(weeklyTotals.outstanding_reimbursements)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[11px] text-slate-500">
              Reimbursements are separate from wages, payroll taxes and historical payroll snapshots.
            </p>
          </div>
        </div>
      </section>

      <section className="card p-4 sm:p-5" aria-label="Title processing report">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Title Processing Report</h2>
            <p className="mt-1 text-xs text-slate-500">
              Title activity dated in this week. BMV submissions count unique vehicles, so multiple activities on the
              same vehicle count once.
            </p>
          </div>
          <span className="text-xs text-slate-500">{report.titles.activities.length} title activities</span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          <CountChip label="Titles completed (unique)" value={counts.completed} />
          <CountChip label="Titles received" value={counts.titles_received} />
          <CountChip label="Dealer handoffs" value={counts.dealer_handoffs} />
          <CountChip label="BMV submissions" value={counts.bmv_submissions} />
          <CountChip label="BMV returns" value={counts.bmv_returns} />
          <CountChip label="Customer transfers" value={counts.customer_transfers} />
          <CountChip label="Other title activities" value={counts.other} />
        </div>

        <div className="mt-4 space-y-3 lg:hidden">
          {report.titles.activities.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-500">
              No title activity recorded for this week.
            </div>
          ) : (
            report.titles.activities.map((activity) => {
              const bmvOffice = bmvSnapshotToLocation(activity);
              return (
              <article key={activity.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">{activity.vehicle_label}</p>
                    <p className="mt-0.5 break-all font-mono text-xs text-slate-600">
                      {editable ? (
                        <Link href={`/vehicles/${activity.vehicle_id}`} className="inline-flex min-h-[44px] items-center font-semibold text-brand-700">
                          {activity.vin}
                        </Link>
                      ) : (
                        activity.vin
                      )}
                    </p>
                  </div>
                  <Badge tone={TITLE_TRANSACTION_TYPES.tone(activity.transaction_type)}>
                    {activity.activity_label}
                  </Badge>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Date</dt>
                    <dd className="mt-0.5 text-slate-700">{formatDate(activity.transaction_date)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Deal</dt>
                    <dd className="mt-0.5 break-words text-slate-700">{activity.deal_number || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer / Dealer</dt>
                    <dd className="mt-0.5 break-words text-slate-700">{activity.party_name || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">BMV office</dt>
                    <dd className="mt-0.5 break-words text-slate-700">
                      {bmvOffice ? bmvLocationLabel(bmvOffice) : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Current status</dt>
                    <dd className="mt-0.5">
                      <Badge tone={TITLE_STATUSES.tone(activity.current_status)}>
                        {activity.current_status_label}
                      </Badge>
                    </dd>
                  </div>
                </dl>
              </article>
              );
            })
          )}
        </div>

        <div className="mt-4 hidden overflow-x-auto lg:block">
          <table className="w-full min-w-[1120px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2.5 font-semibold">Date</th>
                <th className="px-3 py-2.5 font-semibold">VIN</th>
                <th className="px-3 py-2.5 font-semibold">Year/Make/Model</th>
                <th className="px-3 py-2.5 font-semibold">Deal</th>
                <th className="px-3 py-2.5 font-semibold">Activity Type</th>
                <th className="px-3 py-2.5 font-semibold">BMV Office</th>
                <th className="px-3 py-2.5 font-semibold">Customer / Dealer</th>
                <th className="px-3 py-2.5 font-semibold">Current Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.titles.activities.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                    No title activity recorded for this week.
                  </td>
                </tr>
              ) : (
                report.titles.activities.map((activity) => (
                  <tr key={activity.id}>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                      {formatDate(activity.transaction_date)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-slate-700">
                      {editable ? (
                        <Link href={`/vehicles/${activity.vehicle_id}`} className="inline-flex min-h-[44px] items-center font-semibold text-brand-700">
                          {activity.vin}
                        </Link>
                      ) : (
                        activity.vin
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-900">{activity.vehicle_label}</td>
                    <td className="px-3 py-2.5 text-slate-600">{activity.deal_number || "—"}</td>
                    <td className="px-3 py-2.5">
                      <Badge tone={TITLE_TRANSACTION_TYPES.tone(activity.transaction_type)}>
                        {activity.activity_label}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {(() => {
                        const bmvOffice = bmvSnapshotToLocation(activity);
                        return bmvOffice ? bmvLocationLabel(bmvOffice) : "—";
                      })()}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{activity.party_name || "—"}</td>
                    <td className="px-3 py-2.5">
                      <Badge tone={TITLE_STATUSES.tone(activity.current_status)}>
                        {activity.current_status_label}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card p-4 sm:p-5" aria-label="Weekly hours by dealership location">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Hours by Dealership Location</h2>
            <p className="mt-1 text-xs text-slate-500">
              Counted hours grouped by the dealership location saved on each shift. Each completed shift counts once,
              so the location totals always add up to the weekly total.
            </p>
          </div>
          <span className="text-xs text-slate-500">
            All locations total: <strong className="font-semibold text-slate-800">{formatHours(report.timesheet.total_hours)}</strong>
          </span>
        </div>
        {(() => {
          const byLocation =
            report.timesheet.by_location ??
            (() => {
              const map = new Map<string, { location_id: string | null; location_name: string; hours: number; shifts: number; entries: typeof report.timesheet.entries }>();
              for (const entry of report.timesheet.entries) {
                const key = entry.location_id ?? "unassigned";
                const found = map.get(key);
                if (found) {
                  found.entries.push(entry);
                  if (entry.counted) {
                    found.hours += entry.hours ?? 0;
                    found.shifts += 1;
                  }
                } else {
                  map.set(key, {
                    location_id: entry.location_id ?? null,
                    location_name: entry.location_name || "Unassigned",
                    hours: entry.counted ? entry.hours ?? 0 : 0,
                    shifts: entry.counted ? 1 : 0,
                    entries: [entry],
                  });
                }
              }
              return Array.from(map.values()).sort((a, b) => a.location_name.localeCompare(b.location_name));
            })();
          if (byLocation.length === 0) {
            return (
              <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">
                No time entries recorded for this week.
              </p>
            );
          }
          return (
            <div className="mt-4 space-y-3">
              {byLocation.map((group) => (
                <article key={group.location_id ?? "unassigned"} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">{group.location_name}</h3>
                    <p className="text-sm font-semibold text-slate-800">
                      {formatHours(group.hours)} hrs · {group.shifts} shift{group.shifts === 1 ? "" : "s"}
                    </p>
                  </div>
                  <ul className="mt-2 divide-y divide-slate-100">
                    {group.entries.map((entry) => (
                      <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                        <span className="text-slate-700">
                          {formatDate(entry.work_date)} · {formatTime(entry.clock_in)} –{" "}
                          {entry.clock_out ? formatTime(entry.clock_out) : "open"}
                        </span>
                        <span className="text-xs font-semibold text-slate-600">
                          {entry.is_duplicate
                            ? "Duplicate — not counted"
                            : entry.is_incomplete
                              ? "Incomplete — not counted"
                              : `${formatHours(entry.hours ?? 0)} hrs`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-900">
                <span>Total hours across all locations</span>
                <span>{formatHours(report.timesheet.total_hours)} hrs</span>
              </div>
            </div>
          );
        })()}
      </section>

      <section className="card p-4 sm:p-5" aria-label="Weekly timesheet report">
        <WeeklyTimesheetEditor
          days={report.timesheet.days}
          weekStart={report.week.start}
          weekEnd={report.week.end}
          targetUserId={targetUserId}
          canEdit={editable && canEditTimesheet}
        />
      </section>

      <section className="card p-4 sm:p-5" aria-label="Weekly expense report">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Weekly Expense Report</h2>
            <p className="mt-1 text-xs text-slate-500">
              Expenses posted Monday through Sunday by expense date. Each expense is counted once, whether or not it is
              linked to a vehicle.
            </p>
          </div>
          <span className="text-xs text-slate-500">{report.expenses.count} expenses</span>
        </div>
        {expenseBreakdown ? (
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" aria-label="Weekly expense status breakdown">
            <CountChip label="Submitted this week" value={expenseBreakdown.submitted_count} />
            <CountChip label="Approved" value={expenseBreakdown.approved_count} />
            <CountChip label="Pending" value={expenseBreakdown.pending_count} />
            <CountChip label="Rejected" value={expenseBreakdown.rejected_count} />
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Reimbursements paid</p>
              <p className="mt-0.5 text-lg font-bold text-slate-900">{formatMoney(expenseReimbursements?.paid ?? 0)}</p>
              <p className="text-[10px] text-slate-500">{(expenseReimbursements?.paid_count ?? 0)} payments</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Outstanding approved</p>
              <p className="mt-0.5 text-lg font-bold text-slate-900">{formatMoney(expenseReimbursements?.outstanding_approved ?? 0)}</p>
              <p className="text-[10px] text-slate-500">{(expenseReimbursements?.outstanding_count ?? 0)} open</p>
            </div>
          </div>
        ) : null}
        <div className="mt-4 space-y-3 lg:hidden">
          {report.expenses.items.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-500">
              No expenses recorded for this week.
            </div>
          ) : (
            report.expenses.items.map((expense) => (
              <article key={expense.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {editable ? (
                      <Link
                        href={`/expenses/${expense.id}`}
                        className="inline-flex min-h-[44px] items-center text-sm font-semibold text-slate-900 hover:text-brand-700"
                      >
                        {expense.description}
                      </Link>
                    ) : (
                      <span className="text-sm font-semibold text-slate-900">{expense.description}</span>
                    )}
                    <p className="mt-1 text-xs text-slate-500">
                      {formatDate(expense.expense_date)} · {expense.category_label} · {expense.payment_method_label}
                    </p>
                    {expense.status ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <Badge tone={EXPENSE_STATUSES.tone(expense.status)}>{EXPENSE_STATUSES.label(expense.status)}</Badge>
                        {expense.business_purpose ? (
                          <span className="text-xs text-slate-500">Purpose: {expense.business_purpose}</span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <p className="shrink-0 text-base font-extrabold text-slate-900">{formatMoney(expense.amount)}</p>
                </div>
                {expense.vin ? (
                  <div className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <p className="break-all font-mono text-slate-700">{expense.vin}</p>
                    {expense.vehicle_label ? <p>{expense.vehicle_label}</p> : null}
                    {expense.deal_number ? <p>Deal {expense.deal_number}</p> : null}
                    {expense.customer_name ? <p>{expense.customer_name}</p> : null}
                  </div>
                ) : null}
                <div className="mt-3">
                  <ReceiptLinks receipts={expense.receipts} />
                </div>
              </article>
            ))
          )}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-900">
            <span>Weekly expense total ({report.expenses.count} records)</span>
            <span>{formatMoney(report.expenses.total)}</span>
          </div>
        </div>

        <div className="mt-4 hidden overflow-x-auto lg:block">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2.5 font-semibold">Expense date</th>
                <th className="px-3 py-2.5 font-semibold">Description</th>
                <th className="px-3 py-2.5 font-semibold">Category</th>
                <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 font-semibold">Payment method</th>
                <th className="px-3 py-2.5 font-semibold">Related VIN</th>
                <th className="px-3 py-2.5 font-semibold">Receipt availability</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.expenses.items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                    No expenses recorded for this week.
                  </td>
                </tr>
              ) : (
                report.expenses.items.map((expense) => (
                  <tr key={expense.id}>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                      {formatDate(expense.expense_date)}
                    </td>
                    <td className="px-3 py-2.5">
                      {editable ? (
                        <Link href={`/expenses/${expense.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                          {expense.description}
                        </Link>
                      ) : (
                        <span className="font-medium text-slate-900">{expense.description}</span>
                      )}
                      {expense.vehicle_id ? (
                        <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-500">
                          Vehicle
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{expense.category_label}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-slate-900">
                      {formatMoney(expense.amount)}
                    </td>
                    <td className="px-3 py-2.5">
                      {expense.status ? (
                        <Badge tone={EXPENSE_STATUSES.tone(expense.status)}>{EXPENSE_STATUSES.label(expense.status)}</Badge>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{expense.payment_method_label}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                      {expense.vin ? (
                        <span>
                          <span className="font-mono text-xs">{expense.vin}</span>
                          {expense.vehicle_label ? (
                            <span className="block text-xs text-slate-500">{expense.vehicle_label}</span>
                          ) : null}
                          {expense.deal_number ? (
                            <span className="block text-xs text-slate-500">Deal {expense.deal_number}</span>
                          ) : null}
                          {expense.customer_name ? (
                            <span className="block text-xs text-slate-500">{expense.customer_name}</span>
                          ) : null}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <ReceiptLinks receipts={expense.receipts} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold text-slate-900">
                <td className="px-3 py-2.5" colSpan={3}>
                  Weekly expense total ({report.expenses.count} records)
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right">{formatMoney(report.expenses.total)}</td>
                <td className="px-3 py-2.5" colSpan={4} />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  );
}
