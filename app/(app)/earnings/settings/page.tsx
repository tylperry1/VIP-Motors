import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { EarningsSubnav } from "@/components/EarningsSubnav";
import { PayRateForm } from "@/components/PayRateForm";
import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import {
  currentRateForDate,
  formatEarningsDateTime,
  listCompensationRates,
  rateDisplayPeriod,
  type CompensationRate,
} from "@/lib/earnings";
import { formatDate, formatMoney, todayIso } from "@/lib/format";
import { canAccessTitleCompensation, canManageTitleCompensation, isMasterAdminRole } from "@/lib/roles";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pay Rate Settings" };

type SearchParams = Promise<{ userId?: string }>;

export default async function EarningsSettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  if (!canAccessTitleCompensation(user.role)) redirect("/earnings");
  const isMaster = isMasterAdminRole(user.role);
  const canEdit = canManageTitleCompensation(user.role);
  const params = await searchParams;
  const today = todayIso();

  const employees = isMaster
    ? await query<{ id: string; name: string; email: string; is_active: boolean }>(
        `SELECT id, name, email, is_active
           FROM users
          WHERE is_active = true
             OR id IN (SELECT user_id FROM employee_compensation_rates)
          ORDER BY is_active DESC, lower(name) ASC`,
      )
    : await query<{ id: string; name: string; email: string; is_active: boolean }>(
        "SELECT id, name, email, is_active FROM users WHERE id = $1 LIMIT 1",
        [user.id],
      );
  const requested = typeof params.userId === "string" ? params.userId : "";
  const selected = isMaster
    ? employees.find((employee) => employee.id === requested) ?? employees[0] ?? null
    : employees[0] ?? null;
  const rates = selected ? await listCompensationRates({ userId: selected.id, includeSuperseded: true }) : [];
  const unsuperseded = rates.filter((rate) => !rate.superseded_by_id);
  const latestRate: CompensationRate | null = unsuperseded[0] ?? null;
  const currentToday = selected ? currentRateForDate(unsuperseded, today) : null;
  const openRates = unsuperseded.filter((rate) => !rate.effective_end_date);

  return (
    <div className="mx-auto max-w-5xl">
      <div className="flex flex-col gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">VIP Motors</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Earnings &amp; Pay Settings</h1>
          <p className="mt-1 text-sm text-slate-500">
            {canEdit
              ? "Configure effective-dated hourly and per-title compensation. Rates are restricted to the Master Administrator, and previous rates are never overwritten."
              : "View your effective-dated hourly and per-title compensation. Only the Master Administrator can change title pay rates."}
          </p>
        </div>
        <EarningsSubnav canAdmin canReview={isMaster} canMasterOverview={isMaster} />
      </div>

      {selected ? (
        <>
          <section className="card mt-5 p-4 sm:p-5" aria-label="Select employee">
            {isMaster ? (
              <form method="get" action="/earnings/settings" className="flex flex-col gap-4 sm:flex-row sm:items-end">
                <div className="w-full sm:max-w-md">
                  <label htmlFor="settings-employee" className="label">
                    Employee
                  </label>
                  <select id="settings-employee" name="userId" defaultValue={selected.id} className="input">
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.name}
                        {employee.is_active ? "" : " (inactive)"}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="btn-secondary w-full sm:w-auto">
                  View employee rates
                </button>
              </form>
            ) : (
              <p className="text-sm font-semibold text-slate-800">{selected.name} · Your compensation records</p>
            )}
          </section>

          <section className="card mt-5 p-4 sm:p-5" aria-label="Current compensation">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Current Compensation · {selected.name}</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {currentToday
                    ? `Rate effective on ${formatDate(today)}: ${formatMoney(currentToday.hourly_wage)}/hr and ${formatMoney(currentToday.pay_per_title)} per BMV submission.`
                    : "No compensation rate is effective on today's date."}
                </p>
              </div>
              <Link href={`/earnings/history?userId=${selected.id}`} className="btn-secondary">
                Full Compensation History
              </Link>
            </div>

            {openRates.length === 0 ? (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                No active or scheduled compensation rate is configured for {selected.name}. Add the first rate below.
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                {openRates.map((rate) => (
                  <article key={rate.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-lg font-extrabold text-slate-900">{formatMoney(rate.hourly_wage)}/hr</p>
                        <p className="text-sm font-semibold text-slate-700">{formatMoney(rate.pay_per_title)} per BMV submission</p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone={rate.active ? "green" : "slate"}>{rate.active ? "Active" : "Inactive"}</Badge>
                        {rate.corrected_at ? <Badge tone="purple">Corrected</Badge> : null}
                      </div>
                    </div>
                    <dl className="mt-3 space-y-1.5 text-xs text-slate-600">
                      <div className="flex justify-between gap-3">
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Effective period</dt>
                        <dd className="text-right font-medium text-slate-800">{rateDisplayPeriod(rate)}</dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Created</dt>
                        <dd className="text-right">{rate.created_by_name || "Administrator"} · {formatEarningsDateTime(rate.created_at)}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Notes</dt>
                        <dd className="mt-0.5 whitespace-pre-wrap break-words text-slate-700">{rate.notes || "—"}</dd>
                      </div>
                      {rate.corrected_at ? (
                        <div className="rounded-lg border border-violet-200 bg-violet-50 p-2 text-violet-900">
                          <p className="font-semibold">Corrected by {rate.corrected_by_name || "Administrator"} · {formatEarningsDateTime(rate.corrected_at)}</p>
                          <p className="mt-0.5 break-words">Reason: {rate.correction_reason || "—"}</p>
                        </div>
                      ) : null}
                    </dl>
                  </article>
                ))}
              </div>
            )}
          </section>

          {canEdit ? (
            <section className="card mt-5 p-4 sm:p-5" aria-label="Set new compensation rate">
              <h2 className="text-base font-semibold text-slate-900">Set New Rate for {selected.name}</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Add a new effective-dated rate. If a previous rate was entered incorrectly, use Correct Rate in Compensation
                History instead so the correction is audited.
              </p>
              <div className="mt-4">
                <PayRateForm userId={selected.id} employeeName={selected.name} latestRate={latestRate} today={today} />
              </div>
            </section>
          ) : (
            <section className="card mt-5 p-4 text-sm text-slate-600 sm:p-5" aria-label="Rate editing restricted">
              <h2 className="text-base font-semibold text-slate-900">Rate changes are restricted</h2>
              <p className="mt-1">
                Only the Master Administrator can add or correct title compensation rates. Contact the Master Administrator
                if a rate needs to be changed.
              </p>
            </section>
          )}

          {canEdit ? (
          <section className="card mt-5 p-4 text-xs text-slate-600 sm:p-5" aria-label="Rate correction guidance">
            <h2 className="text-sm font-semibold text-slate-900">Corrections &amp; historical protection</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li>Every rate change closes the previous effective period and inserts a new record. Old rates stay in the database permanently.</li>
              <li>Weekly earnings always use the hourly or per-title rate effective on each work or BMV submission date.</li>
              <li>Submitted weekly reports keep their stored snapshot and rates. A rate correction flags affected submitted reports for review instead of silently changing them.</li>
              <li>Unsubmitted weekly summaries recalculate automatically after a rate correction.</li>
              <li>Per-title earning exclusions and restores are handled by the Master Administrator in the Earnings section of the Weekly Summary.</li>
            </ul>
          </section>
          ) : null}
        </>
      ) : (
        <section className="card mt-5 p-5 text-sm text-slate-600">
          No employees are available to configure. Add an active user in Administration first.
        </section>
      )}
    </div>
  );
}
