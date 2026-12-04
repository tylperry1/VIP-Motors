import type { Metadata } from "next";
import Link from "next/link";
import { DeleteRecordButton } from "@/components/DeleteRecordButton";
import { PlusIcon } from "@/components/Icons";
import { StatusBadge } from "@/components/StatusBadge";
import {
  STATE_CODES,
  TITLE_SUBMISSION_ORIGINS,
  TITLE_SUBMISSION_STATUSES,
  titleSubmissionStatusLabel,
} from "@/lib/constants";
import { formatDate } from "@/lib/format";
import { listLocations } from "@/lib/locations";
import { listTitleSubmissions } from "@/lib/titles-out";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Titles Out" };

type SearchParams = Promise<{
  search?: string;
  status?: string;
  bmvState?: string;
  origin?: string;
  location?: string;
  from?: string;
  to?: string;
  page?: string;
}>;

export default async function TitlesOutPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const filters = {
    search: params.search ?? "",
    status: params.status ?? "",
    bmvState: params.bmvState ?? "",
    origin: params.origin ?? "",
    locationId: params.location ?? "",
    from: params.from ?? "",
    to: params.to ?? "",
    page: Number(params.page ?? "1") || 1,
    pageSize: 25,
  };
  const [result, locations] = await Promise.all([listTitleSubmissions(filters), listLocations()]);

  function pageHref(page: number) {
    const query = new URLSearchParams();
    if (filters.search) query.set("search", filters.search);
    if (filters.status) query.set("status", filters.status);
    if (filters.bmvState) query.set("bmvState", filters.bmvState);
    if (filters.origin) query.set("origin", filters.origin);
    if (filters.locationId) query.set("location", filters.locationId);
    if (filters.from) query.set("from", filters.from);
    if (filters.to) query.set("to", filters.to);
    if (page > 1) query.set("page", String(page));
    return query.toString() ? `/titles-out?${query.toString()}` : "/titles-out";
  }

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Titles Out</h1>
          <p className="mt-1 text-sm text-slate-500">
            Titles submitted to the BMV or sent out, with tracking, receipt dates and returned documents.
          </p>
        </div>
        <Link href="/vehicles/new" className="btn-primary shrink-0 self-start">
          <PlusIcon className="h-4 w-4" />
          New Title
        </Link>
      </div>

      <form method="get" className="mt-6 card p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <input
            name="search"
            defaultValue={filters.search}
            placeholder="VIN, customer, tracking, check…"
            aria-label="Search titles out"
            className="input lg:col-span-2"
          />
          <select name="status" defaultValue={filters.status} aria-label="Filter by status" className="input">
            <option value="">All statuses</option>
            {TITLE_SUBMISSION_STATUSES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select name="origin" defaultValue={filters.origin} aria-label="Filter by title origin" className="input">
            <option value="">All origins</option>
            {TITLE_SUBMISSION_ORIGINS.map((origin) => (
              <option key={origin.value} value={origin.value}>
                {origin.label}
              </option>
            ))}
          </select>
          <select name="bmvState" defaultValue={filters.bmvState} aria-label="Filter by BMV state" className="input">
            <option value="">All BMV states</option>
            {STATE_CODES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
          <select name="location" defaultValue={filters.locationId} aria-label="Filter by location" className="input">
            <option value="">All locations</option>
            {locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.location_name}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <button type="submit" className="btn-secondary flex-1">
              Filter
            </button>
            <Link href="/titles-out" className="btn-secondary px-3">
              Clear
            </Link>
          </div>
          <div>
            <label htmlFor="titles-from" className="mb-1 block text-[11px] font-semibold text-slate-500">
              BMV date from
            </label>
            <input id="titles-from" name="from" type="date" defaultValue={filters.from} className="input" title="BMV date from" />
          </div>
          <div>
            <label htmlFor="titles-to" className="mb-1 block text-[11px] font-semibold text-slate-500">
              BMV date to
            </label>
            <input id="titles-to" name="to" type="date" defaultValue={filters.to} className="input" title="BMV date to" />
          </div>
        </div>
      </form>

      <div className="mt-4 card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1320px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th scope="col" className="px-3 py-3 font-semibold">VIN</th>
                <th scope="col" className="px-3 py-3 font-semibold">BMV</th>
                <th scope="col" className="px-3 py-3 font-semibold">BMV Date</th>
                <th scope="col" className="px-3 py-3 font-semibold">Receipt Date</th>
                <th scope="col" className="px-3 py-3 font-semibold">Type / Customer Name</th>
                <th scope="col" className="px-3 py-3 font-semibold">Notes</th>
                <th scope="col" className="px-3 py-3 font-semibold">Tracking Number</th>
                <th scope="col" className="px-3 py-3 font-semibold">Check</th>
                <th scope="col" className="px-3 py-3 font-semibold">Status</th>
                <th scope="col" className="px-3 py-3 font-semibold">Location</th>
                <th scope="col" className="px-3 py-3 text-right font-semibold">Record</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.submissions.map((submission) => (
                <tr key={submission.id} className="bg-white hover:bg-slate-50/80">
                  <td className="px-3 py-3">
                    <Link
                      href={`/vehicles/${submission.vehicle_id}`}
                      className="block max-w-[150px] truncate font-mono text-[11px] font-medium text-slate-700 hover:text-brand-600"
                      title={submission.vin}
                    >
                      {submission.vin}
                    </Link>
                  </td>
                  <td className="px-3 py-3 text-slate-600">{submission.bmv_state ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-slate-600">{formatDate(submission.bmv_date)}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-slate-600">{formatDate(submission.receipt_date)}</td>
                  <td className="max-w-[180px] px-3 py-3 text-slate-700">
                    <p className="truncate" title={submission.party_name ?? submission.customer_name ?? ""}>
                      {submission.party_name ?? submission.customer_name ?? "—"}
                    </p>
                    {submission.origin === "repossession" ? (
                      <span className="mt-1 inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                        Repossession
                      </span>
                    ) : null}
                  </td>
                  <td className="max-w-[220px] truncate px-3 py-3 text-slate-500" title={submission.notes ?? ""}>
                    {submission.notes ?? "—"}
                  </td>
                  <td className="max-w-[150px] truncate px-3 py-3 font-mono text-[11px] text-slate-600" title={submission.tracking_number ?? ""}>
                    {submission.tracking_number ?? "—"}
                  </td>
                  <td className="px-3 py-3 text-slate-600">{submission.check_number ?? "—"}</td>
                  <td className="px-3 py-3">
                    <span className="inline-flex items-center whitespace-nowrap rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 ring-1 ring-inset ring-slate-200">
                      {titleSubmissionStatusLabel(submission.status)}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-slate-600">{submission.location_name}</td>
                  <td className="px-3 py-3 text-right">
                    <div className="flex items-center justify-end gap-3">
                      <Link href={`/vehicles/${submission.vehicle_id}`} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
                        Open
                      </Link>
                      <DeleteRecordButton
                        endpoint={`/api/vehicles/${submission.vehicle_id}`}
                        label="Delete Record"
                        title="Delete title record?"
                        description={`This permanently deletes the ${submission.year} ${submission.make} ${submission.model} (VIN ${submission.vin}), its documents, Titles Out information and status history. This cannot be undone.`}
                        confirmLabel="Delete Title Record"
                        redirectTo="/titles-out"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:text-red-700"
                      />
                    </div>
                  </td>
                </tr>
              ))}
              {result.submissions.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-5 py-12 text-center">
                    <p className="text-sm font-medium text-slate-700">No Titles Out records match.</p>
                    <p className="mt-1 text-sm text-slate-500">
                      Open a title record and use the Titles Out tab to record a submission.
                    </p>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col gap-3 border-t border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-500">
            {result.total === 0
              ? "No records"
              : `Showing ${(result.page - 1) * result.pageSize + 1}–${Math.min(result.page * result.pageSize, result.total)} of ${result.total}`}
          </p>
          <div className="flex items-center gap-2">
            {result.page > 1 ? (
              <Link href={pageHref(result.page - 1)} className="btn-secondary px-3 py-2 text-xs">
                Previous
              </Link>
            ) : null}
            <span className="text-xs text-slate-500">
              Page {result.page} of {result.totalPages}
            </span>
            {result.page < result.totalPages ? (
              <Link href={pageHref(result.page + 1)} className="btn-secondary px-3 py-2 text-xs">
                Next
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2 text-xs text-slate-500">
        <StatusBadge status="title_out" />
        <span>Marking a title record Title Out lets you record the submission on its record page.</span>
      </div>
    </div>
  );
}
