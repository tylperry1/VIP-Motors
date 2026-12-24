import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArchivedVehicleActions } from "@/components/ArchivedVehicleActions";
import { Badge } from "@/components/Badge";
import { RecordLocationFilter } from "@/components/RecordLocationFilter";
import { SearchIcon } from "@/components/Icons";
import { requirePageUser } from "@/lib/auth";
import { loadAccessContext } from "@/lib/access";
import { formatDateTime } from "@/lib/format";
import { resolveLocationFilter } from "@/lib/location-filter";
import { listArchivedVehicles } from "@/lib/vehicle-management";
import {
  canPermanentlyDeleteVehicleRecord,
  canRestoreVehicleRecord,
  canReviewVehicleMergeHistory,
} from "@/lib/vehicle-permissions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Archived Vehicles" };

type SearchParams = Promise<{ search?: string; page?: string; locations?: string | string[] }>;

export default async function ArchivedVehiclesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!canRestoreVehicleRecord(user.role)) redirect("/vehicles");
  const params = await searchParams;
  const location = await resolveLocationFilter(params.locations);
  const result = await listArchivedVehicles({
    search: params.search ?? "",
    access,
    locationScope: location.scope,
    page: Number(params.page ?? "1") || 1,
  });

  function pageHref(page: number) {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.locations) {
      for (const token of location.pageTokens) qs.append("locations", token);
    }
    if (page > 1) qs.set("page", String(page));
    return `/vehicles/archived${qs.toString() ? `?${qs.toString()}` : ""}`;
  }

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link href="/vehicles" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
            ← Back to Vehicles &amp; Titles
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Archived Vehicles</h1>
          <p className="mt-1 text-sm text-slate-500">
            Archived vehicles are removed from active lists. Title transactions, documents, expenses and history stay preserved. Search here to review or restore a record.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canReviewVehicleMergeHistory(user.role) ? (
            <Link href="/vehicles/merges" className="btn-secondary">Merge History</Link>
          ) : null}
          <Link href="/vehicles/merge" className="btn-secondary">Merge Duplicate Vehicles</Link>
        </div>
      </div>

      <form method="get" className="card mt-4 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label htmlFor="archived-search" className="label">Search archived vehicles</label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="archived-search"
              name="search"
              defaultValue={params.search ?? ""}
              className="input pl-9"
              placeholder="VIN, year, make, model, deal number, customer, dealership…"
              autoComplete="off"
            />
          </div>
        </div>
        <RecordLocationFilter
          locations={location.locations}
          selected={location.pageTokens}
          clearHref="/vehicles/archived"
          idPrefix="archived-location"
        />
        <div className="flex items-end gap-2">
          <button type="submit" className="btn-primary flex-1">Search</button>
          <Link href="/vehicles/archived" className="btn-secondary flex-1">Clear</Link>
        </div>
      </form>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
        <span>{result.total} archived vehicle{result.total === 1 ? "" : "s"} match · {location.label}</span>
        <span className="text-xs">Only archived records appear in this view.</span>
      </div>

      <div className="mt-3 space-y-3" data-archived-vehicles-list>
        {result.vehicles.length === 0 ? (
          <div className="card p-8 text-center text-sm text-slate-500">
            No archived vehicles match these filters.
          </div>
        ) : (
          result.vehicles.map((vehicle) => (
            <article key={vehicle.id} className="card p-4" data-archived-vehicle={vehicle.id}>
              <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/vehicles/${vehicle.id}`} className="text-base font-bold text-slate-900 hover:text-brand-700">
                      {vehicle.year} {vehicle.make} {vehicle.model}{vehicle.trim ? ` ${vehicle.trim}` : ""}
                    </Link>
                    <Badge tone="yellow">Archived</Badge>
                    {vehicle.merged_into_vehicle_id ? <Badge tone="slate">Merged</Badge> : null}
                    {vehicle.duplicate_exception_reason ? <Badge tone="yellow">Duplicate VIN exception</Badge> : null}
                  </div>
                  <p className="mt-1 break-all font-mono text-xs text-slate-600">VIN {vehicle.vin}</p>
                  <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-2 text-xs min-[380px]:grid-cols-2 lg:grid-cols-4">
                    <div><dt className="text-slate-500">Dealership</dt><dd className="font-medium text-slate-800">{vehicle.dealership_location || "Unassigned"}</dd></div>
                    <div><dt className="text-slate-500">Customer</dt><dd className="font-medium text-slate-800">{vehicle.customer_name || "—"}</dd></div>
                    <div><dt className="text-slate-500">Deal number</dt><dd className="font-medium text-slate-800">{vehicle.deal_number || "—"}</dd></div>
                    <div><dt className="text-slate-500">Vehicle location</dt><dd className="font-medium text-slate-800">{vehicle.vehicle_location || "—"}</dd></div>
                    <div><dt className="text-slate-500">Archived</dt><dd className="font-medium text-slate-800">{formatDateTime(vehicle.deleted_at)}{vehicle.deleted_by_name ? ` · ${vehicle.deleted_by_name}` : ""}</dd></div>
                    <div><dt className="text-slate-500">Title transactions</dt><dd className="font-medium text-slate-800">{vehicle.title_transactions}</dd></div>
                    <div><dt className="text-slate-500">Documents</dt><dd className="font-medium text-slate-800">{vehicle.documents}</dd></div>
                    <div><dt className="text-slate-500">Expenses</dt><dd className="font-medium text-slate-800">{vehicle.expenses}</dd></div>
                  </dl>
                  {vehicle.archive_reason ? <p className="mt-2 text-xs text-slate-600">Reason: {vehicle.archive_reason}</p> : null}
                  {vehicle.merged_into_vehicle_id ? (
                    <p className="mt-2 text-xs text-slate-600">
                      Archived by a merge into {vehicle.merged_into_label || "another vehicle"}. Use Merge History reversal if the merge must be undone.
                    </p>
                  ) : null}
                  {vehicle.duplicate_exception_reason ? (
                    <p className="mt-2 text-xs text-amber-800">Duplicate exception: {vehicle.duplicate_exception_reason}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2 lg:flex-col lg:items-end">
                  <Link href={`/vehicles/${vehicle.id}`} className="btn-secondary btn-sm">Review archived record</Link>
                  <ArchivedVehicleActions
                    vehicleId={vehicle.id}
                    label={`${vehicle.year} ${vehicle.make} ${vehicle.model}`}
                    vin={vehicle.vin}
                    mergedIntoId={vehicle.merged_into_vehicle_id}
                    canRestore={canRestoreVehicleRecord(user.role)}
                  />
                </div>
              </div>
            </article>
          ))
        )}
      </div>

      {result.totalPages > 1 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-slate-500">Page {result.page} of {result.totalPages}</span>
          <div className="flex gap-2">
            {result.page > 1 ? <Link href={pageHref(result.page - 1)} className="btn-secondary btn-sm">Previous</Link> : null}
            {result.page < result.totalPages ? <Link href={pageHref(result.page + 1)} className="btn-secondary btn-sm">Next</Link> : null}
          </div>
        </div>
      ) : null}
      {canPermanentlyDeleteVehicleRecord(user.role) ? (
        <p className="mt-5 text-xs text-slate-500">
          Master Admin: open an archived record and use More Actions → Permanently Delete Vehicle for the restricted deletion review.
        </p>
      ) : null}
    </div>
  );
}
