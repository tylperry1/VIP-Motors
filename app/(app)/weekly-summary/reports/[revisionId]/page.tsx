import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/Badge";
import { PrintReportButton } from "@/components/PrintReportButton";
import { WeeklyReportView } from "@/components/WeeklyReportView";
import { requirePageUser } from "@/lib/auth";
import { listBmvLocations } from "@/lib/bmv-locations";
import { listReviewFlags } from "@/lib/earnings";
import { formatDateTime, formatLongDate } from "@/lib/format";
import { isAllLocationScope, resolveLocationFilter } from "@/lib/location-filter";
import { canSupervise, canViewTitleCompensationFor } from "@/lib/roles";
import { isUuid } from "@/lib/validation";
import {
  WEEKLY_STATUS_TONE,
  canAccessRevision,
  filterWeeklyRevisionForBmvLocation,
  filterWeeklyRevisionForLocation,
  getRevision,
  sanitizeWeeklyReportForViewer,
  type WeeklySubmissionMeta,
} from "@/lib/weekly-summary";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Weekly Report Snapshot" };

type Params = Promise<{ revisionId: string }>;
type SearchParams = Promise<{ locations?: string | string[]; bmvLocationId?: string }>;

export default async function WeeklyReportSnapshotPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const user = await requirePageUser();
  const { revisionId } = await params;
  const queryParams = await searchParams;
  const [location, bmvLocations] = await Promise.all([
    resolveLocationFilter(queryParams.locations),
    listBmvLocations({ includeInactive: true }),
  ]);
  const bmvLocationId =
    queryParams.bmvLocationId && isUuid(queryParams.bmvLocationId) ? queryParams.bmvLocationId : "";
  const bmvOffice = bmvLocations.find((office) => office.id === bmvLocationId) ?? null;
  const storedRevision = await getRevision(revisionId);
  if (!storedRevision) notFound();
  if (!(await canAccessRevision(storedRevision, user))) notFound();
  let revision = filterWeeklyRevisionForLocation(storedRevision, location.scope);
  if (revision && bmvLocationId) {
    revision = filterWeeklyRevisionForBmvLocation(revision, bmvLocationId);
  }
  if (!revision) notFound();
  const canViewTitle = canViewTitleCompensationFor(user.role, user.id, revision.user_id);
  const rawReviewFlags = await listReviewFlags({ userId: storedRevision.user_id, weekStart: storedRevision.week_start });
  const reviewFlags = canViewTitle ? rawReviewFlags : [];

  // Historical pages render the stored snapshot, narrowed only when a location filter is active.
  // Title compensation is stripped on read for unauthorized viewers; stored data is untouched.
  const data = sanitizeWeeklyReportForViewer(revision.snapshot.data, canViewTitle);
  const submission: WeeklySubmissionMeta = {
    version: revision.version,
    status: revision.status,
    status_label: revision.status_label,
    submitted_at: revision.submitted_at,
    submitted_by: revision.submitted_by,
    submitted_by_name: revision.submitted_by_name,
    correction_reason: revision.correction_reason,
  };
  const canCorrect = revision.user_id === user.id || canSupervise(user.role);

  const locationQuery = [
    location.pageTokens.map((token) => `locations=${encodeURIComponent(token)}`).join("&"),
    bmvLocationId ? `bmvLocationId=${encodeURIComponent(bmvLocationId)}` : "",
  ]
    .filter(Boolean)
    .join("&");
  const locationSuffix = locationQuery ? `&${locationQuery}` : "";

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-wrap items-end justify-between gap-3 print:block">
        <div>
          <Link
            href={`/weekly-summary/reports${locationQuery ? `?${locationQuery}` : ""}`}
            className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600 no-print"
          >
            ← Back to Weekly Report History
          </Link>
          <p className="mt-3 text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">VIP Motors</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Weekly Report Snapshot</h1>
          <p className="mt-1 text-sm text-slate-500">
            {formatLongDate(revision.week_start)} – {formatLongDate(revision.week_end)} ·{" "}
            {revision.employee_name} · Stored snapshot version {revision.version} · Showing {location.label}
            {bmvOffice ? ` · BMV office: ${bmvOffice.name}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 no-print">
          {canCorrect ? (
            <Link
              href={`/weekly-summary?week=${revision.week_start}&userId=${revision.user_id}${locationSuffix}`}
              className="btn-secondary"
            >
              Open week for correction
            </Link>
          ) : null}
          <a
            href={`/api/weekly-summary/export?format=pdf&revisionId=${revision.id}${locationSuffix}`}
            className="btn-secondary"
          >
            Download PDF
          </a>
          <a
            href={`/api/weekly-summary/export?format=xlsx&revisionId=${revision.id}${locationSuffix}`}
            className="btn-secondary"
          >
            Download Excel
          </a>
          <a href={`/api/weekly-summary/receipts?revisionId=${revision.id}${locationSuffix}`} className="btn-secondary">
            Receipt Package (ZIP)
          </a>
          <PrintReportButton />
        </div>
      </div>

      <section className="card mt-5 p-4 sm:p-5" aria-label="Submitted report details">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Submission status:</span>
          <Badge tone={WEEKLY_STATUS_TONE[revision.status] ?? "green"}>{revision.status_label}</Badge>
          <span className="text-xs text-slate-500">
            Submitted {formatDateTime(revision.submitted_at)} by {revision.submitted_by_name ?? "user"} · Version{" "}
            {revision.version}
          </span>
        </div>
        {revision.correction_reason ? (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <span className="font-semibold">Correction reason:</span> {revision.correction_reason}
          </p>
        ) : null}
        <p className="mt-2 text-xs text-slate-500">
          This page shows the exact snapshot saved at submission time. Later edits to timesheets, expenses or titles do
          not change these historical totals.
          {!isAllLocationScope(location.scope)
            ? ` Timesheet, title activity and expense details are narrowed to ${location.label}; stored snapshots without location metadata remain available under All Locations. Earnings and payments are employee-level full-week figures and are not split by location.`
            : ""}
          {revision && bmvLocationId
            ? ` Title activities are narrowed to ${bmvOffice?.name ?? "the selected BMV office"}; hours, expenses, earnings and BMV submission counts are unchanged.`
            : ""}
        </p>
      </section>

      {reviewFlags.length > 0 ? (
        <section className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-950 no-print" aria-label="Submitted report review flags">
          <p className="font-bold">This submitted snapshot is flagged for review</p>
          <p className="mt-0.5 text-xs text-amber-900">
            A compensation rate or BMV submission affecting this week was corrected after submission. The snapshot
            below is preserved unchanged. Open the week and correct/resubmit the report to resolve the flag.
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

      <div className="mt-5">
        <WeeklyReportView
          report={data}
          editable={false}
          canEditTimesheet={false}
          targetUserId={revision.user_id}
          canViewTitleCompensation={canViewTitle}
        />
      </div>

      <p className="mt-4 text-center text-[11px] text-slate-400">
        VIP Motors · Confidential weekly report snapshot · Status: {submission.status_label}
      </p>
    </div>
  );
}
