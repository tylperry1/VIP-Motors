import { Badge } from "./Badge";
import { PaymentHistoryList } from "./PaymentHistoryList";
import { RecordPaymentButton } from "./RecordPaymentButton";
import { TitleCompletionActions } from "./TitleCompletionActions";
import { formatDate, formatDateTime, formatHours, formatLongDate, formatMoney } from "@/lib/format";
import {
  paymentStatusTone,
  type WeeklyEarningsData,
} from "@/lib/earnings";

export type EarningsPaymentContext = {
  canManagePayments: boolean;
  canCorrectTitles: boolean;
  canAllocateTitleEarnings?: boolean;
  userId: string;
  employees: Array<{ id: string; name: string }>;
  today: string;
};

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-extrabold text-slate-900 sm:text-2xl">{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function EarningsPanel({
  earnings,
  paymentContext,
  canViewTitleCompensation = false,
}: {
  earnings: WeeklyEarningsData | null | undefined;
  paymentContext?: EarningsPaymentContext | null;
  canViewTitleCompensation?: boolean;
}) {
  if (!earnings) {
    return (
      <section className="card p-4 sm:p-5" aria-label="Weekly earnings summary">
        <h2 className="text-base font-semibold text-slate-900">Earnings &amp; Pay</h2>
        <p className="mt-2 text-sm text-slate-500">
          Earnings were not captured in this earlier historical snapshot.
        </p>
      </section>
    );
  }

  const hasMultipleRates = earnings.has_multiple_rates;
  const showTitleComp = canViewTitleCompensation;
  const activePayments = earnings.payments.filter((payment) => !payment.voided_at);
  return (
    <section className="card p-4 sm:p-5" aria-label="Weekly earnings summary">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">Earnings &amp; Pay</h2>
            <Badge tone={paymentStatusTone(earnings.payment_status)}>{earnings.payment_status_label}</Badge>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Monday–Sunday · {formatLongDate(earnings.week_start)} – {formatLongDate(earnings.week_end)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {showTitleComp
              ? "Counted completed shifts and unique qualifying BMV submissions, using the compensation rate effective on each work or submission date."
              : "Counted completed shifts using the hourly compensation rate effective on each work date."}
          </p>
        </div>
        {paymentContext?.canManagePayments ? (
          <div className="w-full shrink-0 sm:w-auto">
            <RecordPaymentButton
              employees={paymentContext.employees}
              defaultUserId={paymentContext.userId}
              defaultWeekStart={earnings.week_start}
              today={paymentContext.today}
              canAllocateTitleEarnings={Boolean(paymentContext.canAllocateTitleEarnings ?? showTitleComp)}
            />
          </div>
        ) : null}
      </div>

      {earnings.warnings.length > 0 ? (
        <ul className="mt-4 space-y-2">
          {earnings.warnings.map((warning) => (
            <li key={warning} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {warning}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4" aria-label="Earnings summary cards">
        <StatCard label="Total hours worked" value={formatHours(earnings.total_hours)} hint="Counted completed shifts" />
        <StatCard
          label="Hourly wage"
          value={hasMultipleRates ? "Multiple rates" : `${formatMoney(earnings.hourly_wage)}/hr`}
          hint={hasMultipleRates ? "Weighted average; see rates used" : "Rate effective for this week's work"}
        />
        <StatCard label="Hourly earnings" value={formatMoney(earnings.hourly_earnings)} hint="Approved hours × hourly wage" />
        {showTitleComp ? (
          <>
            <StatCard label="BMV submissions" value={String(earnings.completed_titles)} hint="Unique qualifying submissions" />
            <StatCard
              label="Pay per title"
              value={hasMultipleRates ? "Multiple rates" : `${formatMoney(earnings.pay_per_title)}/title`}
              hint={hasMultipleRates ? "Weighted average; see rates used" : "Rate effective for submissions"}
            />
            <StatCard label="Title processing earnings" value={formatMoney(earnings.title_earnings)} hint="BMV submissions × per-title rate" />
          </>
        ) : null}
        <StatCard
          label="Total expected earnings"
          value={formatMoney(earnings.total_expected)}
          hint={showTitleComp ? "Hourly + title earnings" : "Hourly earnings"}
        />
        <StatCard label="Payments received" value={formatMoney(earnings.payments_received)} hint={`${activePayments.length} active payment${activePayments.length === 1 ? "" : "s"}`} />
        <StatCard
          label="Remaining unpaid earnings"
          value={formatMoney(earnings.remaining_unpaid)}
          hint={earnings.remaining_unpaid < 0 ? "Overpaid for this work week" : earnings.payment_status_label}
        />
      </div>

      <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4" aria-label="Hours and hourly earnings by dealership location">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Hours &amp; Hourly Earnings by Dealership Location</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Each shift keeps the dealership location saved at clock-in. The hourly rate is based on the work date and
              does not change when the employee works at a different dealership.
            </p>
          </div>
          <span className="text-xs text-slate-500">
            Total hourly earnings: <strong className="font-semibold text-slate-800">{formatMoney(earnings.hourly_earnings)}</strong>
          </span>
        </div>
        {(earnings.location_breakdown ?? []).length === 0 ? (
          <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-500">
            No counted hours with a dealership location for this week.
          </p>
        ) : (
          <>
          <div className="mt-3 space-y-2 sm:hidden">
            {(earnings.location_breakdown ?? []).map((row) => (
              <article key={row.location_id ?? "unassigned"} className="rounded-lg border border-slate-200 p-3 text-xs">
                <p className="break-words font-semibold text-slate-900">{row.location_name}</p>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
                  <dt className="text-slate-500">Hours</dt>
                  <dd className="text-right font-medium text-slate-800">{formatHours(row.hours)}</dd>
                  <dt className="text-slate-500">Hourly rate applied</dt>
                  <dd className="text-right font-medium text-slate-800">
                    {row.has_multiple_rates ? `${formatMoney(row.hourly_wage)}/hr weighted` : `${formatMoney(row.hourly_wage)}/hr`}
                  </dd>
                  <dt className="text-slate-500">Hourly earnings</dt>
                  <dd className="text-right font-semibold text-slate-900">{formatMoney(row.hourly_earnings)}</dd>
                </dl>
              </article>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900">
              <span>All locations · {formatHours(earnings.total_hours)}</span>
              <span>{formatMoney(earnings.hourly_earnings)}</span>
            </div>
          </div>
          <div className="mt-3 hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-2 font-semibold">Dealership location</th>
                  <th className="py-2 pr-2 text-right font-semibold">Hours</th>
                  <th className="py-2 pr-2 text-right font-semibold">Hourly rate applied</th>
                  <th className="py-2 text-right font-semibold">Hourly earnings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(earnings.location_breakdown ?? []).map((row) => (
                  <tr key={row.location_id ?? "unassigned"}>
                    <td className="py-2.5 pr-2 font-medium text-slate-900">{row.location_name}</td>
                    <td className="py-2.5 pr-2 text-right text-slate-700">{formatHours(row.hours)}</td>
                    <td className="py-2.5 pr-2 text-right text-slate-700">
                      {row.has_multiple_rates
                        ? `${formatMoney(row.hourly_wage)}/hr weighted`
                        : `${formatMoney(row.hourly_wage)}/hr`}
                    </td>
                    <td className="py-2.5 text-right font-semibold text-slate-900">{formatMoney(row.hourly_earnings)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold text-slate-900">
                  <td className="py-2.5 pr-2">All locations</td>
                  <td className="py-2.5 pr-2 text-right">{formatHours(earnings.total_hours)}</td>
                  <td className="py-2.5 pr-2 text-right">—</td>
                  <td className="py-2.5 text-right">{formatMoney(earnings.hourly_earnings)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          </>
        )}
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-slate-900">Earnings Summary</h3>
          <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-2 font-semibold">Category</th>
                <th className="py-2 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <td className="py-2.5 text-slate-700">Hourly Earnings</td>
                <td className="py-2.5 text-right font-semibold text-slate-900">{formatMoney(earnings.hourly_earnings)}</td>
              </tr>
              {showTitleComp ? (
                <tr>
                  <td className="py-2.5 text-slate-700">Title Earnings</td>
                  <td className="py-2.5 text-right font-semibold text-slate-900">{formatMoney(earnings.title_earnings)}</td>
                </tr>
              ) : null}
              <tr className="bg-slate-50 font-semibold">
                <td className="py-2.5 pl-2 text-slate-900">Total Expected</td>
                <td className="py-2.5 pr-2 text-right text-slate-900">{formatMoney(earnings.total_expected)}</td>
              </tr>
              <tr>
                <td className="py-2.5 text-slate-700">Payments Received</td>
                <td className="py-2.5 text-right font-semibold text-slate-900">{formatMoney(earnings.payments_received)}</td>
              </tr>
              <tr className="font-semibold">
                <td className="py-2.5 text-slate-900">Remaining Balance</td>
                <td className="py-2.5 text-right text-slate-900">{formatMoney(earnings.remaining_unpaid)}</td>
              </tr>
            </tbody>
          </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-slate-900">
            {showTitleComp ? "Compensation Rates Used" : "Hourly Rates Used"}
          </h3>
          {earnings.rates_used.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No compensation rate applied to this week.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {earnings.rates_used.map((rate) => (
                <div key={rate.rate_id ?? "unmatched"} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                  {rate.rate_id ? (
                    <>
                      <p className="font-semibold text-slate-900">
                        {formatMoney(rate.hourly_wage)}/hr
                        {showTitleComp ? ` · ${formatMoney(rate.pay_per_title)}/title` : ""}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Effective {formatDate(rate.effective_start_date)} –{" "}
                        {rate.effective_end_date ? formatDate(rate.effective_end_date) : "present"}
                        {rate.work_start_date
                          ? ` · Applied ${formatDate(rate.work_start_date)}${
                              rate.work_end_date && rate.work_end_date !== rate.work_start_date
                                ? ` – ${formatDate(rate.work_end_date)}`
                                : ""
                            }`
                          : ""}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        {formatHours(rate.hours)} hours → {formatMoney(rate.hourly_earnings)} hourly
                        {showTitleComp ? (
                          <>
                            {" · "}
                            {rate.completed_titles} {rate.completed_titles === 1 ? "title" : "titles"} →{" "}
                            {formatMoney(rate.title_earnings)}
                          </>
                        ) : null}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-semibold text-amber-800">No compensation rate configured</p>
                      <p className="mt-1 text-xs text-slate-600">
                        {formatHours(rate.hours)} hours
                        {showTitleComp
                          ? ` · ${rate.completed_titles} ${rate.completed_titles === 1 ? "title" : "titles"} not rated`
                          : ""}
                      </p>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
          {hasMultipleRates ? (
            <p className="mt-2 text-xs text-slate-500">
              More than one rate applied in this week. Earnings were calculated separately for each rate period.
            </p>
          ) : null}
        </div>
      </div>

      {showTitleComp ? (
      <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Qualifying BMV Submissions</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Each qualifying submission counts once. The submitting employee receives the per-title pay on the
              submission date.
            </p>
          </div>
          <span className="text-xs font-semibold text-slate-500">
            {earnings.completed_titles} counted{earnings.excluded_titles.length > 0 ? ` · ${earnings.excluded_titles.length} excluded` : ""}
          </span>
        </div>
        {earnings.titles.length === 0 ? (
          <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-500">
            No qualifying BMV submissions are attributed to this employee for these dates.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {earnings.titles.map((title) => (
              <article key={title.id} className="rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">{title.vehicle_label || "Vehicle"}</p>
                    <p className="mt-0.5 break-all font-mono text-xs text-slate-600">{title.vin}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Submitted {formatDateTime(title.submission_date)} ({title.submission_date})
                      {title.submitted_by_name ? ` by ${title.submitted_by_name}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="text-right">
                      <p className="text-sm font-bold text-slate-900">{formatMoney(title.earnings)}</p>
                      <p className="text-[11px] text-slate-500">
                        {title.pay_per_title === null ? "No rate configured" : `${formatMoney(title.pay_per_title)} per submission`}
                      </p>
                    </div>
                    {paymentContext?.canCorrectTitles ? (
                      <TitleCompletionActions submissionId={title.submission_id} action="exclude" label="Exclude" />
                    ) : null}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {earnings.excluded_titles.length > 0 ? (
          <div className="mt-4 border-t border-slate-100 pt-3">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Excluded BMV submissions</h4>
            <div className="mt-2 space-y-2">
              {earnings.excluded_titles.map((title) => (
                <article key={title.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-800">{title.vehicle_label || "Vehicle"}</p>
                      <p className="mt-0.5 break-all font-mono text-xs text-slate-600">{title.vin}</p>
                      <p className="mt-1 text-xs text-slate-600">
                        Submitted {formatDateTime(title.submission_date)} ({title.submission_date})
                        {title.submitted_by_name ? ` by ${title.submitted_by_name}` : ""} · Excluded{" "}
                        {title.excluded_by_name ? `by ${title.excluded_by_name}` : ""}
                      </p>
                      <p className="mt-1 break-words text-xs text-red-700">Reason: {title.exclusion_reason || "—"}</p>
                    </div>
                    {paymentContext?.canCorrectTitles ? (
                      <TitleCompletionActions submissionId={title.submission_id} action="restore" label="Restore" />
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      ) : null}

      <div className="mt-5" aria-label="Payment history and reconciliation">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Payment History &amp; Reconciliation</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Expected {formatMoney(earnings.total_expected)} · Received {formatMoney(earnings.payments_received)} ·
              Remaining {formatMoney(earnings.remaining_unpaid)}
            </p>
          </div>
          <Badge tone={paymentStatusTone(earnings.payment_status)}>{earnings.payment_status_label}</Badge>
        </div>
        <div className="mt-3">
          <PaymentHistoryList
            payments={earnings.payments}
            canManage={Boolean(paymentContext?.canManagePayments)}
            showEmployee={false}
            showWeek={false}
            emptyMessage="No payments recorded for this work week."
          />
        </div>
      </div>
    </section>
  );
}
