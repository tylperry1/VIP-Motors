import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { BmvLocationFilter } from "@/components/BmvLocationFilter";
import { PrintReportButton } from "@/components/PrintReportButton";
import { WeeklyReportView } from "@/components/WeeklyReportView";
import { WeeklySubmitPanel } from "@/components/WeeklySubmitPanel";
import { WeeklyWeekControls } from "@/components/WeeklyWeekControls";
import { requirePageUser } from "@/lib/auth";
import { listBmvLocations } from "@/lib/bmv-locations";
import { query } from "@/lib/db";
import { formatDateTime, todayIso } from "@/lib/format";
import { isAllLocationScope, resolveLocationFilter } from "@/lib/location-filter";
import { listReviewFlags } from "@/lib/earnings";
import { canSupervise, canViewTitleCompensationFor } from "@/lib/roles";
import { normalizeWeekStart, weekEndFor, currentWeekStart } from "@/lib/weeks";
import {
  WEEKLY_STATUS_TONE,
  buildWeeklyReport,
  filterWeeklyRevisionForBmvLocation,
  filterWeeklyRevisionForLocation,
  getLatestRevision,
  sanitizeWeeklyReportForViewer,
} from "@/lib/weekly-summary";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Weekly Summary" };

type SearchParams = Promise<{
  week?: string;
  userId?: string;
  bmvLocationId?: string;
  locations?: string | string[];
}>;
export default async function WeeklySummaryPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const [location, bmvLocations] = await Promise.all([
    resolveLocationFilter(params.locations),
    listBmvLocations({ includeInactive: true }),
  ]);
  const filteredLocation = !isAllLocationScope(location.scope);
  const bmvLocationId = params.bmvLocationId && isUuid(params.bmvLocationId) ? params.bmvLocationId : "";
  const bmvOffice = bmvLocations.find((office) => office.id === bmvLocationId) ?? null;
  const filteredBmv = Boolean(bmvOffice);
  const filteredView = filteredLocation || filteredBmv;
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

  const canViewTitle = canViewTitleCompensationFor(user.role, user.id, targetUserId);
  const [rawReport, rawLatestRevision, rawReviewFlags] = await Promise.all([
    buildWeeklyReport({
      userId: targetUserId,
      weekStart,
      locationScope: location.scope,
      bmvLocationId: bmvLocationId || null,
    }),
    getLatestRevision(targetUserId, weekStart),
    listReviewFlags({ userId: targetUserId, weekStart }),
  ]);
  const report = sanitizeWeeklyReportForViewer(rawReport, canViewTitle);
  const reviewFlags = canViewTitle ? rawReviewFlags : [];
  let latestRevision = rawLatestRevision;
  if (latestRevision && filteredLocation) {
    latestRevision = filterWeeklyRevisionForLocation(latestRevision, location.scope);
  }
  if (latestRevision && filteredBmv) {
    latestRevision = filterWeeklyRevisionForBmvLocation(latestRevision, bmvLocationId);
  }
  if (latestRevision && !canViewTitle) {
    latestRevision = {
      ...latestRevision,
      snapshot: { ...latestRevision.snapshot, data: sanitizeWeeklyReportForViewer(latestRevision.snapshot.data, false) },
    };
  }
  const changedSinceSubmission = Boolean(
    !filteredView && rawLatestRevision && rawLatestRevision.snapshot.data.fingerprint !== report.fingerprint,
  );

  let statusLabel: string;
  let statusTone: "slate" | "yellow" | "green" | "purple" | "blue" | "red";
  if (filteredView) {
    const labels: string[] = [];
    if (filteredLocation) labels.push(`Location view: ${location.label}`);
    if (filteredBmv && bmvOffice) labels.push(`BMV office view: ${bmvOffice.name}`);
    statusLabel = labels.join(" · ");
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

  const exportRevision = filteredView ? latestRevision : rawLatestRevision;
  const exportParams = new URLSearchParams();
  if (exportRevision) {
    exportParams.set("revisionId", exportRevision.id);
  } else {
    exportParams.set("week", weekStart);
    exportParams.set("userId", targetUserId);
  }
  for (const token of location.pageTokens) exportParams.append("locations", token);
  if (filteredBmv) exportParams.set("bmvLocationId", bmvLocationId);
  const exportQuery = exportParams.toString();
  const clearBmvParams = new URLSearchParams();
  clearBmvParams.set("week", weekStart);
  if (supervise) clearBmvParams.set("userId", targetUserId);
  for (const token of location.pageTokens) clearBmvParams.append("locations", token);
  const clearBmvHref = `/weekly-summary?${clearBmvParams.toString()}`;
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
            Sunday in the business timezone. Showing {location.label}
            {filteredBmv && bmvOffice ? ` · BMV office: ${bmvOffice.name}` : ""}.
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
        bmvLocationId={bmvLocationId}
      />

      <form
        method="get"
        action="/weekly-summary"
        className="card mt-4 grid grid-cols-1 gap-3 p-4 no-print sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end"
      >
        <input type="hidden" name="week" value={weekStart} />
        {supervise ? <input type="hidden" name="userId" value={targetUserId} /> : null}
        {location.pageTokens.map((token) => (
          <input key={token} type="hidden" name="locations" value={token} />
        ))}
        <div>
          <label htmlFor="weekly-bmv-office-filter" className="label">
            Filter title activities by BMV office
          </label>
          <BmvLocationFilter
            id="weekly-bmv-office-filter"
            name="bmvLocationId"
            defaultValue={bmvLocationId}
            locations={bmvLocations}
            placeholder="All BMV offices"
            emptyLabel="All BMV offices"
          />
        </div>
        <button type="submit" className="btn-secondary w-full sm:w-auto">
          Apply BMV Filter
        </button>
        <Link href={clearBmvHref} className="btn-secondary w-full sm:w-auto">
          Clear
        </Link>
      </form>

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
        ) : filteredView ? (
          <span className="text-xs text-slate-500">
            No submitted snapshot matches the current filters. Showing live filtered records.
          </span>
        ) : (
          <span className="text-xs text-slate-500">
            Not submitted yet. Complete the checks and use SUBMIT WEEKLY REPORT at the bottom.
          </span>
        )}
      </div>

      {reviewFlags.length > 0 ? (
        <section
          className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-950"
          aria-label="Submitted report review flags"
        >
          <p className="font-bold">Submitted report flagged for review</p>
          <p className="mt-0.5 text-xs text-amber-900">
            A compensation rate or BMV submission affecting this week was corrected after the report was submitted.
            The stored snapshot was not changed. Review the updated figures and use the correction/resubmission flow
            below to resolve {reviewFlags.length === 1 ? "this flag" : "these flags"}.
          </p>
          <ul className="mt-2 space-y-1.5 text-xs">
            {reviewFlags.map((flag) => (
              <li key={flag.id} className="rounded-lg bg-white/70 px-3 py-2">
                <span className="font-semibold">{flag.reason}</span>
                <span className="block text-amber-900/80">
                  Flagged {formatDateTime(flag.created_at)}
                  {flag.flagged_by_name ? ` by ${flag.flagged_by_name}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {filteredLocation ? (
        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm text-blue-900 no-print">
          <p className="font-semibold">This page shows {location.label} records only.</p>
          <p className="mt-0.5">
            Titles, hours and expenses include only matching records. Earnings, compensation rates and payment
            reconciliation are employee-level full-week figures and are not split by location. Switch the global
            location to All Locations to submit or correct the complete weekly report.
          </p>
        </div>
      ) : null}

      {filteredBmv && bmvOffice ? (
        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm text-blue-900 no-print">
          <p className="font-semibold">Title activities are filtered to {bmvOffice.name}.</p>
          <p className="mt-0.5">
            Only title activities linked to this BMV office are shown. Hours, expenses, earnings, BMV submission counts
            and submitted reports are not changed by this BMV office filter. Choose All BMV offices to submit or correct
            the complete weekly report.
          </p>
        </div>
      ) : null}

      <div className="mt-5">
        <WeeklyReportView
          report={report}
          editable
          canEditTimesheet={targetUserId === user.id || supervise}
          targetUserId={targetUserId}
          canViewTitleCompensation={canViewTitle}
          paymentContext={
            !filteredView && supervise
              ? {
                  canManagePayments: true,
                  canCorrectTitles: canViewTitle,
                  canAllocateTitleEarnings: canViewTitle,
                  userId: targetUserId,
                  employees,
                  today: todayIso(),
                }
              : null
          }
        />
      </div>

      <div className="no-print">
        {filteredView ? (
          <section className="card mt-5 p-4 text-sm text-slate-600 sm:mt-6 sm:p-5" aria-label="Weekly report submission">
            <p className="font-semibold text-slate-900">Weekly report submission uses All Locations and All BMV offices.</p>
            <p className="mt-1">
              A submitted weekly report is the complete record for the employee and week. Switch the global location to
              All Locations and the BMV office filter to All BMV offices to submit or correct it. The filtered view never
              changes the stored report.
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
