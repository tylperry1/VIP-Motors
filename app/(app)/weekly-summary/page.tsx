import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { PrintReportButton } from "@/components/PrintReportButton";
import { WeeklyReportView } from "@/components/WeeklyReportView";
import { WeeklySubmitPanel } from "@/components/WeeklySubmitPanel";
import { WeeklyWeekControls } from "@/components/WeeklyWeekControls";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { isAllLocationScope, resolveLocationFilter } from "@/lib/location-filter";
import { canSupervise } from "@/lib/roles";
import { normalizeWeekStart, weekEndFor, currentWeekStart } from "@/lib/weeks";
import {
  WEEKLY_STATUS_TONE,
  buildWeeklyReport,
  filterWeeklyRevisionForLocation,
  getLatestRevision,
} from "@/lib/weekly-summary";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Weekly Summary" };

type SearchParams = Promise<{ week?: string; userId?: string; locations?: string | string[] }>;
export default async function WeeklySummaryPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const location = await resolveLocationFilter(params.locations);
  const filteredLocation = !isAllLocationScope(location.scope);
  const supervise = canSupervise(user.role);
  const employees = supervise
    ? await query<{ id: string; name: string }>(
        "SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name)",
      )
    : [{ id: user.id, name: user.name }];
  const requestedUserId = typeof params.userId === "string" ? params.userId : "";
  const targetUserId =
    supervise && requestedUserId && isUuid(requestedUserId) && employees.some((item) => item.id === requestedUserId)
      ? requestedUserId
      : user.id;

  const weekStart = normalizeWeekStart(typeof params.week === "string" ? params.week : null);
  const weekEnd = weekEndFor(weekStart);
  const current = currentWeekStart();

  const [report, rawLatestRevision] = await Promise.all([
    buildWeeklyReport({ userId: targetUserId, weekStart, locationScope: location.scope }),
    getLatestRevision(targetUserId, weekStart),
  ]);
  const latestRevision = rawLatestRevision && filteredLocation
    ? filterWeeklyRevisionForLocation(rawLatestRevision, location.scope)
    : rawLatestRevision;
  const changedSinceSubmission = Boolean(
    !filteredLocation && rawLatestRevision && rawLatestRevision.snapshot.data.fingerprint !== report.fingerprint,
  );

  let statusLabel: string;
  let statusTone: "slate" | "yellow" | "green" | "purple" | "blue" | "red";
  if (filteredLocation) {
    statusLabel = `Location view: ${location.label}`;
    statusTone = "blue";
  } else if (latestRevision) {
    statusLabel = changedSinceSubmission
      ? `${latestRevision.status_label} — changes pending correction`
      : latestRevision.status_label;
    statusTone = changedSinceSubmission
      ? "yellow"
      : (WEEKLY_STATUS_TONE[latestRevision.status] ?? "green");
  } else if (report.validation.ready) {
    statusLabel = "Ready to Submit";
    statusTone = "yellow";
  } else {
    statusLabel = "Draft";
    statusTone = "slate";
  }

  const exportRevision = filteredLocation ? latestRevision : rawLatestRevision;
  const exportParams = new URLSearchParams();
  if (exportRevision) {
    exportParams.set("revisionId", exportRevision.id);
  } else {
    exportParams.set("week", weekStart);
    exportParams.set("userId", targetUserId);
  }
  for (const token of location.pageTokens) exportParams.append("locations", token);
  const exportQuery = exportParams.toString();
  const pdfHref = `/api/weekly-summary/export?format=pdf&${exportQuery}`;
  const xlsxHref = `/api/weekly-summary/export?format=xlsx&${exportQuery}`;
  const receiptsHref = `/api/weekly-summary/receipts?${exportQuery}`;

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between print:block">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">VIP Motors</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Weekly Summary</h1>
          <p className="mt-1 text-sm text-slate-500">
            One centralized weekly report for titles processed, hours worked and expenses incurred. Monday through
            Sunday in the business timezone. Showing {location.label}.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:flex lg:flex-wrap no-print">
          <Link href="/weekly-summary/reports" className="btn-secondary w-full lg:w-auto">
            Report History
          </Link>
          <a href={pdfHref} className="btn-secondary w-full lg:w-auto">
            Download PDF
          </a>
          <a href={xlsxHref} className="btn-secondary w-full lg:w-auto">
            Download Excel
          </a>
          <a href={receiptsHref} className="btn-secondary w-full lg:w-auto">
            Receipt Package (ZIP)
          </a>
          <PrintReportButton />
        </div>
      </div>

      <WeeklyWeekControls
        weekStart={weekStart}
        weekEnd={weekEnd}
        currentWeekStart={current}
        employeeName={report.employee.name}
        canSupervise={supervise}
        users={employees}
        targetUserId={targetUserId}
        locationTokens={location.pageTokens}
      />

      <div className="mt-4 flex flex-wrap items-center gap-2 no-print">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Report status:</span>
        <Badge tone={statusTone} className="max-w-full whitespace-normal break-words text-left">
          {statusLabel}
        </Badge>
        {exportRevision ? (
          <span className="text-xs text-slate-500">
            Version {exportRevision.version} · submitted {formatDateTime(exportRevision.submitted_at)} by{" "}
            {exportRevision.submitted_by_name ?? "user"}.
          </span>
        ) : filteredLocation ? (
          <span className="text-xs text-slate-500">
            No submitted snapshot matches {location.label}. Showing live scoped records.
          </span>
        ) : (
          <span className="text-xs text-slate-500">
            Not submitted yet. Complete the checks and use SUBMIT WEEKLY REPORT at the bottom.
          </span>
        )}
      </div>

      {filteredLocation ? (
        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm text-blue-900 no-print">
          <p className="font-semibold">This page shows {location.label} records only.</p>
          <p className="mt-0.5">
            Totals include only matching titles, hours and expenses. Switch the global location to All Locations to
            submit or correct the complete weekly report.
          </p>
        </div>
      ) : null}

      <div className="mt-5">
        <WeeklyReportView
          report={report}
          editable
          canEditTimesheet={targetUserId === user.id || supervise}
          targetUserId={targetUserId}
        />
      </div>

      <div className="no-print">
        {filteredLocation ? (
          <section className="card mt-5 p-4 text-sm text-slate-600 sm:mt-6 sm:p-5" aria-label="Weekly report submission">
            <p className="font-semibold text-slate-900">Weekly report submission uses All Locations.</p>
            <p className="mt-1">
              A submitted weekly report is the complete record for the employee and week. Switch the global location to
              All Locations to submit or correct it. The location view never changes the stored report.
            </p>
          </section>
        ) : (
        <WeeklySubmitPanel
          targetUserId={targetUserId}
          weekStart={weekStart}
          weekEnd={weekEnd}
          employeeName={report.employee.name}
          titlesProcessed={report.titles.processed}
          hoursWorked={report.timesheet.total_hours}
          totalExpenses={report.expenses.total}
          daysWorked={report.timesheet.days_worked}
          validationErrors={report.validation.errors}
          validationWarnings={report.validation.warnings}
          latestRevision={
            latestRevision
              ? {
                  id: latestRevision.id,
                  version: latestRevision.version,
                  status: latestRevision.status,
                  status_label: latestRevision.status_label,
                  submitted_at: latestRevision.submitted_at,
                  submitted_by_name: latestRevision.submitted_by_name,
                  correction_reason: latestRevision.correction_reason,
                }
              : null
          }
          changedSinceSubmission={changedSinceSubmission}
        />
        )}
      </div>
    </div>
  );
}
