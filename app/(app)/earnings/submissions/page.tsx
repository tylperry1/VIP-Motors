import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { EarningsSubnav } from "@/components/EarningsSubnav";
import { ReconcilePanel } from "@/components/ReconcilePanel";
import { SubmissionReattributeButton } from "@/components/SubmissionReattributeButton";
import { TitleCompletionActions } from "@/components/TitleCompletionActions";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/auth";
import { accessHas, canViewTitleCompensation, loadAccessContext } from "@/lib/access";
import { query } from "@/lib/db";
import { listSubmissionEarnings } from "@/lib/earnings";
import { formatDate, formatDateTime, formatLongDate, formatMoney } from "@/lib/format";
import { accessLocationScope } from "@/lib/location-filter";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV Submission Review" };

type SearchParams = Promise<{
  userId?: string;
  from?: string;
  to?: string;
  status?: string;
}>;

const AUDIT_LABELS: Record<string, string> = {
  earned: "Earnings created",
  reversed: "Excluded from earnings",
  restored: "Restored to earnings",
  reattributed: "Reattributed to another employee",
  corrected: "Submission corrected",
};

export default async function EarningsSubmissionsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePagePermission("earnings:view_all");
  const access = await loadAccessContext(user);
  if (!canViewTitleCompensation(access)) redirect("/earnings");
  const params = await searchParams;
  const canManage = accessHas(access, "earnings:manage");
  const canReattribute = accessHas(access, "earnings:edit");
  const canOpenRateSettings = accessHas(access, "compensation:view") || accessHas(access, "compensation:edit");

  const userId = typeof params.userId === "string" && isUuid(params.userId) ? params.userId : null;
  const from = typeof params.from === "string" ? params.from : null;
  const to = typeof params.to === "string" ? params.to : null;
  const status = typeof params.status === "string" && ["earned", "pending", "reversed"].includes(params.status)
    ? params.status
    : null;

  const [submissions, employees] = await Promise.all([
    listSubmissionEarnings({ userId, from, to, status, locationScope: accessLocationScope(access), limit: 300 }),
    query<{ id: string; name: string; is_active: boolean }>(
      `SELECT id, name, is_active
         FROM users
        WHERE is_active = true
           OR id IN (SELECT submitted_by FROM title_bmv_submissions WHERE submitted_by IS NOT NULL)
           OR id IN (SELECT user_id FROM employee_title_earnings)
        ORDER BY is_active DESC, lower(name) ASC`,
    ),
  ]);

  const employeeOptions = employees.map((employee) => ({
    id: employee.id,
    name: employee.is_active ? employee.name : `${employee.name} (inactive)`,
  }));

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-col gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">VIP Motors</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">BMV Submission Review</h1>
          <p className="mt-1 text-sm text-slate-500">
            Review every recorded BMV submission and its per-title earnings record. Exclude or restore a submission,
            reattribute it to another employee, and reconcile historical submissions. Every change is audited.
          </p>
        </div>
        <EarningsSubnav canAdmin={canOpenRateSettings || canManage} canReview />
      </div>

      <section className="card mt-5 p-4 sm:p-5" aria-label="Submission review filters">
        <form method="get" action="/earnings/submissions" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
          <div>
            <label htmlFor="review-employee" className="label">
              Employee
            </label>
            <select id="review-employee" name="userId" defaultValue={userId ?? ""} className="input">
              <option value="">All Employees</option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                  {employee.is_active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="review-from" className="label">
              From date
            </label>
            <input id="review-from" type="date" name="from" defaultValue={from ?? ""} className="input" />
          </div>
          <div>
            <label htmlFor="review-to" className="label">
              To date
            </label>
            <input id="review-to" type="date" name="to" defaultValue={to ?? ""} className="input" />
          </div>
          <div>
            <label htmlFor="review-status" className="label">
              Status
            </label>
            <select id="review-status" name="status" defaultValue={status ?? ""} className="input">
              <option value="">All statuses</option>
              <option value="earned">Earned (active)</option>
              <option value="pending">No earnings record</option>
              <option value="reversed">Excluded (reversed)</option>
            </select>
          </div>
          <div className="flex flex-col gap-2 min-[420px]:flex-row">
            <button type="submit" className="btn-primary w-full min-[420px]:w-auto">
              Apply Filters
            </button>
            <Link href="/earnings/submissions" className="btn-secondary w-full min-[420px]:w-auto">
              Reset
            </Link>
          </div>
        </form>
        <p className="mt-2 text-xs text-slate-500">
          Showing {submissions.length} BMV {submissions.length === 1 ? "submission" : "submissions"}
          {submissions.length >= 300 ? " (limited to the newest 300; narrow the filters to see more)" : ""}.
        </p>
      </section>

      {canManage ? (
        <div className="mt-5">
          <ReconcilePanel />
        </div>
      ) : null}

      <section className="mt-5 space-y-3" aria-label="BMV submissions">
        {submissions.length === 0 ? (
          <div className="card p-5 text-sm text-slate-500">No BMV submissions match these filters.</div>
        ) : (
          submissions.map((submission) => {
            const isReversed = submission.status === "reversed" || submission.earnings_status === "reversed";
            return (
              <article key={submission.submission_id} className="card p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/vehicles/${submission.vehicle_id}`}
                        className="text-sm font-bold text-slate-900 hover:text-brand-700"
                      >
                        {submission.vehicle_label || "Vehicle"}
                      </Link>
                      <span className="break-all font-mono text-xs text-slate-500">VIN {submission.vin}</span>
                      <Badge tone={isReversed ? "red" : submission.earnings_status === "active" ? "green" : "yellow"}>
                        {isReversed
                          ? "Excluded"
                          : submission.earnings_status === "active"
                            ? "Earning active"
                            : "No earnings record"}
                      </Badge>
                      {submission.source === "reconciled" ? <Badge tone="blue">Reconciled</Badge> : null}
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      Submitted {formatDate(submission.submission_date)} ({formatLongDate(submission.week_start)} –{" "}
                      {formatLongDate(submission.week_end)}) ·{" "}
                      <span className="font-semibold text-slate-800">{submission.submitted_by_name || "No employee"}</span>
                      {submission.dealership_location_name ? ` · ${submission.dealership_location_name}` : ""}
                      {submission.bmv_location_name ? ` · ${submission.bmv_location_name}` : ""}
                      {submission.deal_number ? ` · Deal ${submission.deal_number}` : ""}
                      {submission.customer_name ? ` · ${submission.customer_name}` : ""}
                    </p>
                    <p className="mt-1 text-xs text-slate-600">
                      Pay per title: {submission.pay_per_title === null ? "—" : `${formatMoney(submission.pay_per_title)}`}{" "}
                      · Earnings amount: {submission.amount === null ? "—" : formatMoney(submission.amount)}
                    </p>
                    {submission.reversal_reason ? (
                      <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                        Reversal reason: {submission.reversal_reason}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-start gap-2">
                    {canReattribute && !isReversed ? (
                      <SubmissionReattributeButton
                        submissionId={submission.submission_id}
                        vehicleLabel={submission.vehicle_label || submission.vin}
                        currentEmployeeName={submission.submitted_by_name}
                        employees={employeeOptions}
                      />
                    ) : null}
                    {canManage ? (
                      isReversed ? (
                        <TitleCompletionActions submissionId={submission.submission_id} action="restore" label="Restore" />
                      ) : (
                        <TitleCompletionActions submissionId={submission.submission_id} action="exclude" label="Exclude" />
                      )
                    ) : null}
                  </div>
                </div>

                {submission.audits.length > 0 ? (
                  <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <summary className="cursor-pointer text-xs font-semibold text-slate-700">
                      Audit history ({submission.audits.length})
                    </summary>
                    <ul className="mt-2 space-y-2 text-xs text-slate-600">
                      {submission.audits.map((audit) => (
                        <li key={audit.id} className="border-l-2 border-slate-300 pl-2">
                          <span className="font-semibold text-slate-800">
                            {AUDIT_LABELS[audit.action] || audit.action}
                          </span>{" "}
                          · {audit.changed_by_name || "System"} · {formatDateTime(audit.changed_at)}
                          {audit.reason ? <span className="block break-words">Reason: {audit.reason}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
