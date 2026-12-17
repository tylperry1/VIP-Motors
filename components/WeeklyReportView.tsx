import Link from "next/link";
import { Badge } from "./Badge";
import { ReceiptLinks } from "./ReceiptPreviewList";
import { WeeklyTimesheetEditor } from "./WeeklyTimesheetEditor";
import { TITLE_STATUSES, TITLE_TRANSACTION_TYPES } from "@/lib/constants";
import { formatDate, formatHours, formatMoney } from "@/lib/format";
import type { WeeklyReportData } from "@/lib/weekly-summary";

function SummaryCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

function CountChip({ label, value }: { label: string; value: number }) {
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
}: {
  report: WeeklyReportData;
  editable: boolean;
  canEditTimesheet: boolean;
  targetUserId: string;
}) {
  const counts = report.titles.counts;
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

      <section className="card p-4 sm:p-5" aria-label="Title processing report">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Title Processing Report</h2>
            <p className="mt-1 text-xs text-slate-500">
              Title activity dated in this week. Completed titles count unique vehicles, so multiple activities on the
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
            report.titles.activities.map((activity) => (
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
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Current status</dt>
                    <dd className="mt-0.5">
                      <Badge tone={TITLE_STATUSES.tone(activity.current_status)}>
                        {activity.current_status_label}
                      </Badge>
                    </dd>
                  </div>
                </dl>
              </article>
            ))
          )}
        </div>

        <div className="mt-4 hidden overflow-x-auto lg:block">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2.5 font-semibold">Date</th>
                <th className="px-3 py-2.5 font-semibold">VIN</th>
                <th className="px-3 py-2.5 font-semibold">Year/Make/Model</th>
                <th className="px-3 py-2.5 font-semibold">Deal</th>
                <th className="px-3 py-2.5 font-semibold">Activity Type</th>
                <th className="px-3 py-2.5 font-semibold">Customer / Dealer</th>
                <th className="px-3 py-2.5 font-semibold">Current Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.titles.activities.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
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
                <th className="px-3 py-2.5 font-semibold">Payment method</th>
                <th className="px-3 py-2.5 font-semibold">Related VIN</th>
                <th className="px-3 py-2.5 font-semibold">Receipt availability</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.expenses.items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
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
                <td className="px-3 py-2.5" colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  );
}
