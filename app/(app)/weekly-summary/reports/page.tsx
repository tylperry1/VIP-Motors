import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { BmvLocationFilter } from "@/components/BmvLocationFilter";
import { RecordLocationFilter } from "@/components/RecordLocationFilter";
import { requirePageUser } from "@/lib/auth";
import { listBmvLocations } from "@/lib/bmv-locations";
import { query } from "@/lib/db";
import { formatDateTime, formatHours, formatMoney } from "@/lib/format";
import { resolveLocationFilter } from "@/lib/location-filter";
import { canSupervise } from "@/lib/roles";
import { isUuid } from "@/lib/validation";
import { WEEKLY_STATUS_TONE, listSubmittedRevisions } from "@/lib/weekly-summary";
import { getTitleOperationsPerformance } from "@/lib/title-operations-workflows";
import { TITLE_PROCESSING_STATUSES, TITLE_TRANSACTION_CATEGORIES } from "@/lib/constants";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Weekly Report History" };

type SearchParams = Promise<{
  userId?: string;
  bmvLocationId?: string;
  reportEmployeeId?: string;
  reportDealershipId?: string;
  reportType?: string;
  reportState?: string;
  reportStatus?: string;
  reportFrom?: string;
  reportTo?: string;
  locations?: string | string[];
}>;

export default async function WeeklyReportHistoryPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const [location, bmvLocations] = await Promise.all([
    resolveLocationFilter(params.locations),
    listBmvLocations({ includeInactive: true }),
  ]);
  const bmvLocationId = params.bmvLocationId && isUuid(params.bmvLocationId) ? params.bmvLocationId : "";
  const bmvOffice = bmvLocations.find((office) => office.id === bmvLocationId) ?? null;
  const supervise = canSupervise(user.role);
  const employees = supervise
    ? await query<{ id: string; name: string }>(
        "SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name)",
      )
    : [{ id: user.id, name: user.name }];
  const requestedUserId = typeof params.userId === "string" ? params.userId : "";
  const filterUserId =
    supervise && requestedUserId && isUuid(requestedUserId) ? requestedUserId : undefined;
  const baseLocationQuery = location.pageTokens.map((token) => `locations=${encodeURIComponent(token)}`).join("&");
  const bmvQuery = bmvLocationId ? `bmvLocationId=${encodeURIComponent(bmvLocationId)}` : "";
  const locationQuery = [baseLocationQuery, bmvQuery].filter(Boolean).join("&");
  const locationSuffix = locationQuery ? `&${locationQuery}` : "";
  const performance = await getTitleOperationsPerformance(
    {
      employeeId: supervise && typeof params.reportEmployeeId === "string" && isUuid(params.reportEmployeeId) ? params.reportEmployeeId : !supervise ? user.id : undefined,
      dealershipId: typeof params.reportDealershipId === "string" && isUuid(params.reportDealershipId) ? params.reportDealershipId : undefined,
      transactionType: typeof params.reportType === "string" ? params.reportType : undefined,
      state: typeof params.reportState === "string" ? params.reportState : undefined,
      processingStatus: typeof params.reportStatus === "string" ? params.reportStatus : undefined,
      from: typeof params.reportFrom === "string" ? params.reportFrom : undefined,
      to: typeof params.reportTo === "string" ? params.reportTo : undefined,
    },
    location.scope,
  ).catch(() => null);
  const distinctStates = await query<{ state: string }>(
    "SELECT DISTINCT title_state AS state FROM title_records WHERE title_state IS NOT NULL AND deleted_at IS NULL ORDER BY title_state",
  );
  const revisions = await listSubmittedRevisions({
    viewerId: user.id,
    canViewAll: supervise,
    userId: filterUserId,
    locationScope: location.scope,
    bmvLocationId: bmvLocationId || null,
  });

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="VIP Motors"
        title="Weekly Report History"
        description={`Permanent submitted snapshots. Downloads use the stored totals and details and never recalculate. Showing ${location.label}${bmvOffice ? ` · BMV office: ${bmvOffice.name}` : ""}.`}
        actions={
          <Link href="/weekly-summary" className="btn-secondary">
            ← Back to Weekly Summary
          </Link>
        }
      />

      <form method="get" className="card mt-4 flex flex-col gap-4 p-4 sm:flex-row sm:flex-wrap sm:items-end">
        {supervise ? (
          <div className="w-full sm:min-w-[220px] sm:flex-1">
            <label htmlFor="history-employee" className="label">Employee</label>
            <select id="history-employee" name="userId" defaultValue={filterUserId ?? ""} className="input">
              <option value="">All employees</option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="w-full sm:w-64">
          <RecordLocationFilter
            locations={location.locations}
            selected={location.pageTokens}
            clearHref="/weekly-summary/reports"
            idPrefix="reports-location"
          />
        </div>
        <div className="w-full sm:w-64">
          <label htmlFor="reports-bmv-office" className="label">
            BMV office
          </label>
          <BmvLocationFilter
            id="reports-bmv-office"
            name="bmvLocationId"
            defaultValue={bmvLocationId}
            locations={bmvLocations}
            placeholder="All BMV offices"
            emptyLabel="All BMV offices"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <button type="submit" className="btn-primary w-full sm:w-auto">Filter</button>
          <Link href="/weekly-summary/reports" className="btn-secondary w-full sm:w-auto">Clear filters</Link>
        </div>
        <span className="text-xs text-slate-500 sm:ml-auto sm:self-center">
          {revisions.length} report{revisions.length === 1 ? "" : "s"} match · {location.label}
          {bmvOffice ? ` · BMV office: ${bmvOffice.name}` : ""}
        </span>
      </form>

      {performance ? (
        <section className="card mt-4 p-4 sm:p-5" aria-labelledby="title-ops-performance" data-title-ops-performance="1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 id="title-ops-performance" className="text-base font-semibold text-slate-900">Title operations performance</h2>
              <p className="mt-0.5 text-xs text-slate-500">Internal processing time is shown separately from time waiting on outside parties.</p>
            </div>
            <span className="text-[11px] text-slate-500">{performance.metrics.total_titles} title(s) in scope</span>
          </div>
          <form method="get" action="/weekly-summary/reports" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
            {location.pageTokens.map((token, index) => <input key={token} type="hidden" name="locations" value={token} />)}
            {supervise ? (
              <div>
                <label htmlFor="perf-employee" className="label">Employee</label>
                <select id="perf-employee" name="reportEmployeeId" defaultValue={typeof params.reportEmployeeId === "string" ? params.reportEmployeeId : ""} className="input">
                  <option value="">All employees</option>
                  {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                </select>
              </div>
            ) : null}
            <div>
              <label htmlFor="perf-dealership" className="label">Dealership</label>
              <select id="perf-dealership" name="reportDealershipId" defaultValue={typeof params.reportDealershipId === "string" ? params.reportDealershipId : ""} className="input">
                <option value="">All dealerships</option>
                {location.locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="perf-type" className="label">Transaction type</label>
              <select id="perf-type" name="reportType" defaultValue={typeof params.reportType === "string" ? params.reportType : ""} className="input">
                <option value="">All types</option>
                {TITLE_TRANSACTION_CATEGORIES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="perf-state" className="label">State</label>
              <select id="perf-state" name="reportState" defaultValue={typeof params.reportState === "string" ? params.reportState : ""} className="input">
                <option value="">All states</option>
                {distinctStates.map((row) => <option key={row.state} value={row.state}>{row.state}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="perf-status" className="label">Processing status</label>
              <select id="perf-status" name="reportStatus" defaultValue={typeof params.reportStatus === "string" ? params.reportStatus : ""} className="input">
                <option value="">All statuses</option>
                {TITLE_PROCESSING_STATUSES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="perf-from" className="label">From</label>
              <input id="perf-from" type="date" name="reportFrom" defaultValue={typeof params.reportFrom === "string" ? params.reportFrom : ""} className="input" />
            </div>
            <div>
              <label htmlFor="perf-to" className="label">To</label>
              <input id="perf-to" type="date" name="reportTo" defaultValue={typeof params.reportTo === "string" ? params.reportTo : ""} className="input" />
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <button type="submit" className="btn-primary">Apply</button>
              <Link href="/weekly-summary/reports" className="btn-secondary">Clear</Link>
            </div>
          </form>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {[
              ["Acquisition → title receipt", performance.metrics.avg_acquisition_to_receipt_days],
              ["Title receipt → BMV submission", performance.metrics.avg_receipt_to_submission_days],
              ["BMV processing time", performance.metrics.avg_bmv_processing_days],
              ["BMV return → filing", performance.metrics.avg_return_to_filing_days],
              ["Internal processing age", performance.metrics.avg_internal_processing_days],
              ["Waiting on outside parties", performance.metrics.avg_external_wait_days],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{String(label)}</p>
                <p className="mt-0.5 text-lg font-extrabold text-slate-900">{value === null || value === undefined ? "—" : `${value} days`}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
            <div className="rounded-lg border border-slate-200 p-2.5"><p className="text-slate-500">Outstanding titles</p><p className="text-lg font-bold text-slate-900">{performance.metrics.outstanding_titles}</p></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><p className="text-slate-500">Missing document titles</p><p className="text-lg font-bold text-slate-900">{performance.metrics.missing_document_titles}</p></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><p className="text-slate-500">Qualifying submissions</p><p className="text-lg font-bold text-slate-900">{performance.metrics.qualifying_submissions}</p></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><p className="text-slate-500">BMV rejection rate</p><p className="text-lg font-bold text-slate-900">{performance.metrics.bmv_rejection_rate}%</p></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><p className="text-slate-500">Compensation generated</p><p className="text-lg font-bold text-slate-900">{formatMoney(performance.metrics.compensation_generated)}</p></div>
          </div>
          <div className="mt-3 space-y-2 sm:hidden">
            {performance.metrics.titles_processed_per_employee.map((row) => (
              <article key={row.employee_id ?? row.employee_name} className="rounded-lg border border-slate-200 p-3 text-xs">
                <p className="font-semibold text-slate-900">{row.employee_name}</p>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
                  <dt className="text-slate-500">Titles</dt>
                  <dd className="text-right font-medium text-slate-800">{row.titles}</dd>
                  <dt className="text-slate-500">Qualifying submissions</dt>
                  <dd className="text-right font-medium text-slate-800">{row.qualifying_submissions}</dd>
                  <dt className="text-slate-500">Compensation generated</dt>
                  <dd className="text-right font-medium text-slate-800">{formatMoney(row.compensation_generated)}</dd>
                  <dt className="text-slate-500">Rejection rate</dt>
                  <dd className="text-right font-medium text-slate-800">{row.rejection_rate}%</dd>
                </dl>
              </article>
            ))}
          </div>
          <div className="mt-3 hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-slate-500"><th className="py-1.5 pr-3">Employee</th><th className="py-1.5 pr-3">Titles</th><th className="py-1.5 pr-3">Qualifying submissions</th><th className="py-1.5 pr-3">Compensation generated</th><th className="py-1.5">Rejection rate</th></tr></thead>
              <tbody>
                {performance.metrics.titles_processed_per_employee.map((row) => (
                  <tr key={row.employee_id ?? row.employee_name} className="border-b border-slate-100">
                    <td className="py-1.5 pr-3 font-semibold text-slate-800">{row.employee_name}</td>
                    <td className="py-1.5 pr-3 text-slate-700">{row.titles}</td>
                    <td className="py-1.5 pr-3 text-slate-700">{row.qualifying_submissions}</td>
                    <td className="py-1.5 pr-3 text-slate-700">{formatMoney(row.compensation_generated)}</td>
                    <td className="py-1.5 text-slate-700">{row.rejection_rate}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <div className="mt-4 space-y-3 lg:hidden">
        {revisions.length === 0 ? (
          <div className="card p-6 text-center text-sm text-slate-500">
            No weekly reports match the current filters.
          </div>
        ) : (
          revisions.map((revision) => (
            <article key={revision.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900">{revision.employee_name}</p>
                  <p className="mt-0.5 font-mono text-xs text-slate-600">
                    {revision.week_start} → {revision.week_end}
                  </p>
                </div>
                <div className="text-right">
                  <Badge tone={WEEKLY_STATUS_TONE[revision.status] ?? "green"}>
                    {revision.status_label}
                  </Badge>
                  <span className="mt-1 block text-[11px] text-slate-400">v{revision.version}</span>
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-1 gap-2 min-[420px]:grid-cols-3 min-[420px]:text-center">
                <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-2 min-[420px]:block">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Titles</dt>
                  <dd className="mt-0.5 text-base font-bold text-slate-900">{revision.titles_processed}</dd>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-2 min-[420px]:block">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Hours</dt>
                  <dd className="mt-0.5 text-base font-bold text-slate-900">{formatHours(revision.hours_worked)}</dd>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-2 min-[420px]:block">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Expenses</dt>
                  <dd className="mt-0.5 text-base font-bold text-slate-900">{formatMoney(revision.total_expenses)}</dd>
                </div>
              </dl>
              <p className="mt-2 text-xs text-slate-500">
                Submitted {formatDateTime(revision.submitted_at)}
                {revision.submitted_by_name ? ` by ${revision.submitted_by_name}` : ""}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Link href={`/weekly-summary/reports/${revision.id}?${locationQuery}`} className="btn-primary btn-sm w-full">
                  View report
                </Link>
                <a
                  href={`/api/weekly-summary/export?format=pdf&revisionId=${revision.id}${locationSuffix}`}
                  className="btn-secondary btn-sm w-full"
                >
                  PDF
                </a>
                <a
                  href={`/api/weekly-summary/export?format=xlsx&revisionId=${revision.id}${locationSuffix}`}
                  className="btn-secondary btn-sm w-full"
                >
                  Excel
                </a>
                <a
                  href={`/api/weekly-summary/receipts?revisionId=${revision.id}${locationSuffix}`}
                  className="btn-secondary btn-sm w-full"
                >
                  Receipts
                </a>
              </div>
            </article>
          ))
        )}
      </div>

      <div className="card mt-4 hidden overflow-hidden lg:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3 font-semibold">Week beginning</th>
                <th className="px-4 py-3 font-semibold">Week ending</th>
                <th className="px-4 py-3 font-semibold">Employee</th>
                <th className="px-4 py-3 text-right font-semibold">Titles processed</th>
                <th className="px-4 py-3 text-right font-semibold">Hours worked</th>
                <th className="px-4 py-3 text-right font-semibold">Expenses</th>
                <th className="px-4 py-3 font-semibold">Submission status</th>
                <th className="px-4 py-3 font-semibold">Submission date</th>
                <th className="px-4 py-3 text-right font-semibold">Download</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {revisions.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    No weekly reports match the current filters.
                  </td>
                </tr>
              ) : (
                revisions.map((revision) => (
                  <tr key={revision.id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-700">
                      {revision.week_start}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-700">
                      {revision.week_end}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-900">
                      {revision.employee_name}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900">
                      {revision.titles_processed}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700">{formatHours(revision.hours_worked)}</td>
                    <td className="px-4 py-3 text-right text-slate-700">{formatMoney(revision.total_expenses)}</td>
                    <td className="px-4 py-3">
                      <Badge tone={WEEKLY_STATUS_TONE[revision.status] ?? "green"}>
                        {revision.status_label}
                      </Badge>
                      <span className="ml-1 text-[11px] text-slate-400">v{revision.version}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                      {formatDateTime(revision.submitted_at)}
                      {revision.submitted_by_name ? (
                        <span className="block text-[11px] text-slate-400">{revision.submitted_by_name}</span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="flex flex-wrap justify-end gap-1 text-xs font-semibold">
                        <Link href={`/weekly-summary/reports/${revision.id}?${locationQuery}`} className="text-brand-700 underline">
                          View
                        </Link>
                        <a
                          href={`/api/weekly-summary/export?format=pdf&revisionId=${revision.id}${locationSuffix}`}
                          className="text-brand-700 underline"
                        >
                          PDF
                        </a>
                        <a
                          href={`/api/weekly-summary/export?format=xlsx&revisionId=${revision.id}${locationSuffix}`}
                          className="text-brand-700 underline"
                        >
                          Excel
                        </a>
                        <a
                          href={`/api/weekly-summary/receipts?revisionId=${revision.id}${locationSuffix}`}
                          className="text-brand-700 underline"
                        >
                          Receipts
                        </a>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
