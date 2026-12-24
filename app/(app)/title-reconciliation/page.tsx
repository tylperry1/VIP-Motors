import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { requirePagePermission } from "@/lib/auth";
import { TITLE_PROCESSING_STATUSES } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/format";
import { resolveLocationFilter } from "@/lib/location-filter";
import {
  getTitleCustodyReconciliation,
  RECONCILIATION_CATEGORIES,
  type ReconciliationCategoryKey,
} from "@/lib/title-reconciliation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Title Custody Reconciliation" };

type SearchParams = Promise<{
  category?: string;
  locations?: string | string[];
}>;

function isCategoryKey(value: string | undefined): value is ReconciliationCategoryKey {
  return Boolean(value) && RECONCILIATION_CATEGORIES.some((category) => category.key === value);
}

export default async function TitleReconciliationPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePagePermission("titles:view");
  const params = await searchParams;
  const location = await resolveLocationFilter(params.locations);
  const category = isCategoryKey(params.category) ? params.category : null;
  const queue = await getTitleCustodyReconciliation(location.scope);
  const items = category
    ? queue.items.filter((item) => item.issues.some((issue) => issue.key === category))
    : queue.items;
  const selectedCategory = category
    ? RECONCILIATION_CATEGORIES.find((entry) => entry.key === category) ?? null
    : null;

  return (
    <div className="mx-auto min-w-0 max-w-6xl space-y-4" data-title-reconciliation="1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Title Custody Reconciliation</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Review titles with missing, unverified, conflicting or incomplete custody records.
            The queue is read-only and never resolves a discrepancy automatically.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Viewing: {location.label} · Checked {queue.totalChecked} title record
            {queue.totalChecked === 1 ? "" : "s"} · {queue.flaggedVehicles} need review
          </p>
        </div>
        <Link href="/vehicles" className="btn-secondary btn-sm">
          Open Vehicles &amp; Titles
        </Link>
      </div>

      <section className="card p-3 sm:p-4" aria-label="Reconciliation categories">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          <Link
            href="/title-reconciliation"
            className={`rounded-lg border px-3 py-2.5 transition-colors hover:border-brand-400 ${
              category === null ? "border-brand-500 bg-brand-50/50" : "border-slate-200 bg-slate-50"
            }`}
            data-reconciliation-category="all"
          >
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">All flagged</p>
            <p className="mt-0.5 text-2xl font-extrabold tabular-nums text-slate-900">{queue.flaggedVehicles}</p>
          </Link>
          {RECONCILIATION_CATEGORIES.map((entry) => (
            <Link
              key={entry.key}
              href={`/title-reconciliation?category=${entry.key}`}
              className={`rounded-lg border px-3 py-2.5 transition-colors hover:border-brand-400 ${
                category === entry.key ? "border-brand-500 bg-brand-50/50" : "border-slate-200 bg-slate-50"
              }`}
              data-reconciliation-category={entry.key}
              title={entry.description}
            >
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{entry.label}</p>
              <p className="mt-0.5 text-2xl font-extrabold tabular-nums text-slate-900">
                {queue.counts[entry.key]}
              </p>
            </Link>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500">
          To confirm custody, open the vehicle and use Transfer Title Custody in Current Title Summary.
          Confirm only the actual location and custodian. Each confirmation records a permanent movement.
        </p>
      </section>

      {selectedCategory ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <span className="font-medium text-slate-800">
            Showing: {selectedCategory.label} ({items.length})
          </span>
          <span className="text-xs text-slate-500">{selectedCategory.description}</span>
        </div>
      ) : null}

      {items.length === 0 ? (
        <div className="card p-6 text-center text-sm text-slate-500">
          No title records match this reconciliation view.
          {category ? (
            <>
              {" "}
              <Link href="/title-reconciliation" className="font-semibold text-brand-700">
                Show all flagged titles
              </Link>
              .
            </>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <article key={item.titleRecordId} className="card p-3 sm:p-4" data-reconciliation-item={item.vehicleId}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    href={item.href}
                    className="text-base font-bold leading-snug text-slate-900 hover:text-brand-700"
                  >
                    {item.vehicleLabel}
                  </Link>
                  <p className="mt-0.5 break-all font-mono text-xs text-slate-600">VIN {item.vin}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {item.dealership} · {TITLE_PROCESSING_STATUSES.label(item.processingStatus)} · Assigned:{" "}
                    {item.assignedEmployee}
                  </p>
                </div>
                <Link href={item.href} className="btn-primary btn-sm">
                  Open title &amp; confirm custody
                </Link>
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5">
                {item.issues.map((issue) => (
                  <Badge key={issue.key} tone={issue.tone}>
                    {issue.label}
                  </Badge>
                ))}
              </div>

              <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 text-xs min-[420px]:grid-cols-2 lg:grid-cols-4">
                <div className="min-w-0">
                  <dt className="font-semibold uppercase tracking-wide text-slate-400">Physical location</dt>
                  <dd className="mt-0.5 break-words text-slate-800">{item.physicalLocation}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-semibold uppercase tracking-wide text-slate-400">Custodian</dt>
                  <dd className="mt-0.5 break-words text-slate-800">{item.physicalCustodian}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-semibold uppercase tracking-wide text-slate-400">Verification</dt>
                  <dd className="mt-0.5 break-words text-slate-800">
                    {item.verified ? "Verified" : "Not verified"}
                    {item.verifiedAt ? ` · ${formatDate(item.verifiedAt)}` : ""}
                    {item.verifiedBy ? ` by ${item.verifiedBy}` : ""}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-semibold uppercase tracking-wide text-slate-400">Latest handoff</dt>
                  <dd className="mt-0.5 break-words text-slate-800">
                    {item.lastMovementLocation
                      ? `${item.lastMovementLocation}${item.lastMovementAt ? ` · ${formatDateTime(item.lastMovementAt)}` : ""}`
                      : "No handoff recorded"}
                  </dd>
                </div>
              </dl>

              <ul className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-xs text-slate-600">
                {item.issues.map((issue) => (
                  <li key={issue.key}>
                    <span className="font-semibold text-slate-800">{issue.label}:</span> {issue.detail}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
