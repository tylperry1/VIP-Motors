import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { EarningsSubnav } from "@/components/EarningsSubnav";
import { RateCorrectionButton } from "@/components/RateCorrectionButton";
import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import {
  formatEarningsDateTime,
  getEmployeeEarningsHistory,
  paymentStatusTone,
  rateDisplayPeriod,
} from "@/lib/earnings";
import { formatDate, formatHours, formatLongDate, formatMoney } from "@/lib/format";
import { canAccessTitleCompensation, canManageTitleCompensation, isMasterAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Compensation History" };

type SearchParams = Promise<{ userId?: string }>;

export default async function EarningsHistoryPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  if (!canAccessTitleCompensation(user.role)) redirect("/earnings");
  const isMaster = isMasterAdminRole(user.role);
  const canCorrect = canManageTitleCompensation(user.role);
  const params = await searchParams;
  const allEmployees = isMaster
    ? await query<{ id: string; name: string; is_active: boolean }>(
        `SELECT id, name, is_active
           FROM users
          WHERE is_active = true
             OR id IN (
               SELECT user_id FROM employee_compensation_rates
               UNION SELECT user_id FROM employee_payments
             )
          ORDER BY is_active DESC, lower(name) ASC`,
      )
    : await query<{ id: string; name: string; is_active: boolean }>(
        "SELECT id, name, is_active FROM users WHERE id = $1 LIMIT 1",
        [user.id],
      );
  const employees = allEmployees;
  const requested = typeof params.userId === "string" ? params.userId : "";
  const selected = isMaster
    ? employees.find((employee) => employee.id === requested) ?? employees[0] ?? null
    : employees[0] ?? null;
  const history = selected ? await getEmployeeEarningsHistory(selected.id) : { rates: [], periods: [], earliestWeek: null, latestWeek: null };

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-col gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">VIP Motors</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Compensation History</h1>
          <p className="mt-1 text-sm text-slate-500">
            Permanent effective-dated rate history and the weekly earnings periods associated with each employee.
            Finalized compensation records cannot be silently edited.
          </p>
        </div>
        <EarningsSubnav canAdmin canReview={isMaster} canMasterOverview={isMaster} />
      </div>

      {selected ? (
        <>
          <section className="card mt-5 p-4 sm:p-5" aria-label="Select employee">
            {isMaster ? (
              <form method="get" action="/earnings/history" className="flex flex-col gap-4 sm:flex-row sm:items-end">
                <div className="w-full sm:max-w-md">
                  <label htmlFor="history-employee" className="label">
                    Employee
                  </label>
                  <select id="history-employee" name="userId" defaultValue={selected.id} className="input">
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.name}
                        {employee.is_active ? "" : " (inactive)"}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="btn-secondary w-full sm:w-auto">
                  View compensation history
                </button>
              </form>
            ) : (
              <p className="text-sm font-semibold text-slate-800">{selected.name} · Your compensation records</p>
            )}
            <p className="mt-3 text-xs text-slate-500">
              Showing {selected.name}
              {history.earliestWeek
                ? ` · earnings periods from ${formatDate(history.earliestWeek)} through ${formatDate(history.latestWeek)}`
                : ""}
              {" · "}
              {history.rates.length} rate {history.rates.length === 1 ? "record" : "records"} ·{" "}
              {history.periods.length} weekly {history.periods.length === 1 ? "period" : "periods"}
            </p>
          </section>

          <section className="card mt-5 p-4 sm:p-5" aria-label="Compensation rate history">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Pay Rate History</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Every rate change or correction is a separate permanent record. Original rates stay listed even when
                  replaced by a correction.
                </p>
              </div>
              {isMaster ? (
                <Link href={`/earnings/settings?userId=${selected.id}`} className="btn-secondary">
                  Pay Rate Settings
                </Link>
              ) : null}
            </div>

            {history.rates.length === 0 ? (
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">
                No compensation rates have been configured for {selected.name} yet.
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {history.rates.map((rate) => {
                  const replaced = Boolean(rate.superseded_by_id);
                  const isOpen = !rate.effective_end_date;
                  return (
                    <article key={rate.id} className={`rounded-xl border p-4 ${replaced ? "border-slate-200 bg-slate-50" : "border-slate-200 bg-white"}`}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-base font-extrabold text-slate-900">
                              {formatMoney(rate.hourly_wage)}/hr · {formatMoney(rate.pay_per_title)}/title
                            </p>
                            {replaced ? (
                              <Badge tone="slate">Replaced by correction</Badge>
                            ) : isOpen && rate.active ? (
                              <Badge tone="green">Active</Badge>
                            ) : !isOpen ? (
                              <Badge tone="blue">Closed period</Badge>
                            ) : (
                              <Badge tone="slate">Inactive</Badge>
                            )}
                            {rate.correction_of_id ? <Badge tone="purple">Correction</Badge> : null}
                          </div>
                          <p className="mt-1 text-sm font-semibold text-slate-700">{rateDisplayPeriod(rate)}</p>
                        </div>
                        {!replaced && canCorrect ? <RateCorrectionButton rate={rate} /> : null}
                      </div>

                      <dl className="mt-3 grid grid-cols-1 gap-2 text-xs text-slate-600 sm:grid-cols-2">
                        <div>
                          <dt className="font-semibold uppercase tracking-wide text-slate-400">Created</dt>
                          <dd className="mt-0.5">
                            {rate.created_by_name || "Administrator"} · {formatEarningsDateTime(rate.created_at)}
                          </dd>
                        </div>
                        <div>
                          <dt className="font-semibold uppercase tracking-wide text-slate-400">Effective dates</dt>
                          <dd className="mt-0.5 font-mono">
                            {rate.effective_start_date} → {rate.effective_end_date ?? "open"}
                          </dd>
                        </div>
                        <div className="sm:col-span-2">
                          <dt className="font-semibold uppercase tracking-wide text-slate-400">Notes</dt>
                          <dd className="mt-0.5 whitespace-pre-wrap break-words text-slate-700">{rate.notes || "—"}</dd>
                        </div>
                        {rate.updated_by_name || rate.updated_at ? (
                          <div className="sm:col-span-2">
                            <dt className="font-semibold uppercase tracking-wide text-slate-400">Last administrative update</dt>
                            <dd className="mt-0.5">
                              {rate.updated_by_name || "Administrator"} · {formatEarningsDateTime(rate.updated_at)}
                            </dd>
                          </div>
                        ) : null}
                        {rate.corrected_at ? (
                          <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-violet-950 sm:col-span-2">
                            <p className="font-semibold">
                              Corrected by {rate.corrected_by_name || "Administrator"} · {formatEarningsDateTime(rate.corrected_at)}
                            </p>
                            <p className="mt-1 break-words">Reason: {rate.correction_reason || "—"}</p>
                          </div>
                        ) : null}
                      </dl>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card mt-5 p-4 sm:p-5" aria-label="Associated weekly earnings periods">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Associated Weekly Earnings Periods</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Monday–Sunday work weeks with hours, BMV submissions, earnings or payments for {selected.name}. Each
                week shows the exact rates used for the work performed in that week.
              </p>
            </div>

            {history.periods.length === 0 ? (
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">
                No weekly earnings periods with recorded work or payments yet.
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {history.periods.map((period) => (
                  <article key={period.week_start} className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link
                          href={`/weekly-summary?week=${period.week_start}&userId=${selected.id}`}
                          className="inline-flex min-h-[40px] items-center text-sm font-bold text-brand-700 hover:text-brand-600"
                        >
                          {formatLongDate(period.week_start)} – {formatLongDate(period.week_end)}
                        </Link>
                        <p className="text-xs text-slate-500">
                          {formatHours(period.total_hours)} hours · {period.completed_titles} BMV {period.completed_titles === 1 ? "submission" : "submissions"}
                        </p>
                      </div>
                      <Badge tone={paymentStatusTone(period.payment_status)}>{period.payment_status_label}</Badge>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Expected</p>
                        <p className="mt-0.5 font-bold text-slate-900">{formatMoney(period.total_expected)}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Received</p>
                        <p className="mt-0.5 font-bold text-slate-900">{formatMoney(period.payments_received)}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Remaining</p>
                        <p className="mt-0.5 font-bold text-slate-900">{formatMoney(period.remaining_unpaid)}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Hourly / Title</p>
                        <p className="mt-0.5 font-semibold text-slate-900">
                          {formatMoney(period.hourly_earnings)} / {formatMoney(period.title_earnings)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Rates used this week</p>
                      {period.rates_used.length === 0 ? (
                        <p className="mt-1 text-xs text-slate-500">No compensation rate applied.</p>
                      ) : (
                        <ul className="mt-1 space-y-1 text-xs text-slate-700">
                          {period.rates_used.map((usage) => (
                            <li key={usage.rate_id ?? "unmatched"} className="break-words">
                              {usage.rate_id ? (
                                <>
                                  <span className="font-semibold">
                                    {formatMoney(usage.hourly_wage)}/hr · {formatMoney(usage.pay_per_title)}/title
                                  </span>{" "}
                                  (effective {formatDate(usage.effective_start_date)} –{" "}
                                  {usage.effective_end_date ? formatDate(usage.effective_end_date) : "present"}) ·{" "}
                                  {formatHours(usage.hours)} hrs · {usage.completed_titles} BMV{" "}
                                  {usage.completed_titles === 1 ? "submission" : "submissions"}
                                </>
                              ) : (
                                <span className="font-semibold text-amber-800">
                                  No compensation rate configured ({formatHours(usage.hours)} hrs · {usage.completed_titles} BMV{" "}
                                  {usage.completed_titles === 1 ? "submission" : "submissions"})
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      ) : (
        <section className="card mt-5 p-5 text-sm text-slate-600">
          No employees are available to review. Add an active user in Administration first.
        </section>
      )}
    </div>
  );
}
