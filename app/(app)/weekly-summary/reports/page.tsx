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

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Weekly Report History" };

type SearchParams = Promise<{
  userId?: string;
  bmvLocationId?: string;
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
  const revisions = await listSubmittedRevisions({
    viewerId: user.id,
    canViewAll: supervise,
    userId: filterUserId,
    locationScope: location.scope,
    bmvLocationId: bmvLocationId || null,
  });

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">VIP Motors</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Weekly Report History</h1>
          <p className="mt-1 text-sm text-slate-500">
            Permanent submitted snapshots. Downloads use the stored totals and details and never recalculate. Showing{" "}
            {location.label}
            {bmvOffice ? ` · BMV office: ${bmvOffice.name}` : ""}.
          </p>
        </div>
        <Link href="/weekly-summary" className="btn-secondary">
          ← Back to Weekly Summary
        </Link>
      </div>

      <form method="get" className="card mt-4 flex flex-col gap-3 p-4 sm:flex-row sm:flex-wrap sm:items-end">
        {supervise ? (
          <div className="w-full sm:min-w-[220px] sm:flex-1">
            <label htmlFor="history-employee" className="label">Employee</label>
            <select id="history-employee" name="userId" defaultValue={filterUserId ?? ""} className="input py-2">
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
              <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-slate-50 px-2 py-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Titles</dt>
                  <dd className="mt-0.5 text-base font-bold text-slate-900">{revision.titles_processed}</dd>
                </div>
                <div className="rounded-lg bg-slate-50 px-2 py-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Hours</dt>
                  <dd className="mt-0.5 text-base font-bold text-slate-900">{formatHours(revision.hours_worked)}</dd>
                </div>
                <div className="rounded-lg bg-slate-50 px-2 py-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Expenses</dt>
                  <dd className="mt-0.5 text-base font-bold text-slate-900">{formatMoney(revision.total_expenses)}</dd>
                </div>
              </dl>
              <p className="mt-2 text-xs text-slate-500">
                Submitted {formatDateTime(revision.submitted_at)}
                {revision.submitted_by_name ? ` by ${revision.submitted_by_name}` : ""}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Link href={`/weekly-summary/reports/${revision.id}?${locationQuery}`} className="btn-primary w-full text-xs">
                  View report
                </Link>
                <a
                  href={`/api/weekly-summary/export?format=pdf&revisionId=${revision.id}${locationSuffix}`}
                  className="btn-secondary w-full text-xs"
                >
                  PDF
                </a>
                <a
                  href={`/api/weekly-summary/export?format=xlsx&revisionId=${revision.id}${locationSuffix}`}
                  className="btn-secondary w-full text-xs"
                >
                  Excel
                </a>
                <a
                  href={`/api/weekly-summary/receipts?revisionId=${revision.id}${locationSuffix}`}
                  className="btn-secondary w-full text-xs"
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
