import Link from "next/link";
import { Badge } from "@/components/Badge";
import { BmvLocationFilter } from "@/components/BmvLocationFilter";
import { BulkActionBar, BulkSelectCell, BulkSelectCheckbox, BulkSelectHeader, BulkSelectionProvider } from "@/components/BulkSelection";
import { SearchIcon } from "@/components/Icons";
import { RecordLocationFilter } from "@/components/RecordLocationFilter";
import { QuickLocationUpdate } from "@/components/QuickLocationUpdate";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { listBmvLocations } from "@/lib/bmv-locations";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import { TITLE_PROCESSING_STATUSES, TITLE_STATUSES } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import { resolveLocationFilter } from "@/lib/location-filter";
import { listTitleRecords } from "@/lib/titles";

export type TitleRecordsSearchParams = {
  search?: string;
  titleStatus?: string;
  bmvLocationId?: string;
  locations?: string | string[];
};

/**
 * Title Records rendered as a view inside the unified Vehicles & Titles module.
 * The legacy /title-records route redirects here with its query parameters intact.
 */
export async function TitleRecordsWorkspace({ searchParams }: { searchParams: TitleRecordsSearchParams }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const canEditTitles = accessHas(access, "titles:edit");
  const params = searchParams;
  const [location, bmvLocations] = await Promise.all([
    resolveLocationFilter(params.locations),
    listBmvLocations({ includeInactive: true }),
  ]);
  const filters = {
    search: params.search ?? "",
    titleStatus: params.titleStatus ?? "",
    bmvLocationId: params.bmvLocationId ?? "",
    locationScope: location.scope,
  };
  const records = await listTitleRecords(filters);
  const canArchive = canBulkArchive(user.role, "title_record");
  const canDeletePermanent = canBulkPermanentDelete(user.role);
  const bulkItems = records.map((record) => ({
    id: record.id,
    label: record.vehicle_label || `VIN ${record.vin}`,
    detail: [record.title_number ? `Title ${record.title_number}` : null, record.customer_name].filter(Boolean).join(" · ") || null,
  }));

  return (
    <BulkSelectionProvider
      recordType="title_record"
      items={bulkItems}
      canArchive={canArchive}
      canDeletePermanent={canDeletePermanent}
    >
      <div className="mt-4" data-title-records-view="1">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900">Title Records</h2>
            <p className="mt-0.5 text-sm text-slate-500">
              {records.length} title record{records.length === 1 ? "" : "s"} match {location.label}. Archiving a title
              record also archives its linked vehicle; title history and reports are preserved.
            </p>
          </div>
        </div>

        <form method="get" action="/vehicles" className="card mt-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <input type="hidden" name="view" value="title_records" />
          <div className="relative lg:col-span-2">
            <label htmlFor="title-record-search" className="label">
              Search title records
            </label>
            <SearchIcon className="pointer-events-none absolute left-3 top-[38px] h-4 w-4 text-slate-400" />
            <input
              id="title-record-search"
              name="search"
              defaultValue={filters.search}
              className="input pl-9"
              placeholder="VIN, stock #, dealer, title #, employee, BMV receipt, transaction ID…"
            />
          </div>
          <div>
            <label htmlFor="title-record-status" className="label">
              Title status
            </label>
            <select id="title-record-status" name="titleStatus" defaultValue={filters.titleStatus} className="input">
              <option value="">All statuses</option>
              {TITLE_STATUSES.items.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <RecordLocationFilter
            locations={location.locations}
            selected={location.pageTokens}
            clearHref="/vehicles?view=title_records"
            idPrefix="title-records-location"
          />
          <div>
            <label htmlFor="title-record-bmv-location" className="label">
              BMV office
            </label>
            <BmvLocationFilter
              id="title-record-bmv-location"
              name="bmvLocationId"
              defaultValue={filters.bmvLocationId}
              locations={bmvLocations}
              placeholder="All BMV offices"
              emptyLabel="All BMV offices"
            />
          </div>
          <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
            <button type="submit" className="btn-primary flex-1 sm:flex-none">
              Filter
            </button>
            <Link href="/vehicles?view=title_records" className="btn-secondary flex-1 sm:flex-none">
              Clear filters
            </Link>
            <span className="ml-auto self-center text-xs text-slate-500">
              {records.length} record{records.length === 1 ? "" : "s"} match · {location.label}
            </span>
          </div>
        </form>

        <BulkActionBar />

        <div className="mt-4 space-y-3 lg:hidden">
          {records.length === 0 ? (
            <div className="card p-6 text-center text-sm text-slate-500">No title records match these filters.</div>
          ) : (
            records.map((record) => (
              <article key={record.id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-start gap-1">
                    <BulkSelectCheckbox id={record.id} label={record.vehicle_label} />
                    <div className="min-w-0">
                      <Link
                        href={`/vehicles/${record.vehicle_id}#title-management`}
                        className="inline-flex min-h-[44px] items-center text-base font-bold leading-snug text-slate-900 hover:text-brand-700"
                      >
                        {record.vehicle_label}
                      </Link>
                      <p className="break-all font-mono text-xs text-slate-600">VIN {record.vin}</p>
                    </div>
                  </div>
                  <Badge tone={TITLE_STATUSES.tone(record.title_status)}>
                    {TITLE_STATUSES.label(record.title_status)}
                  </Badge>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer</dt>
                    <dd className="mt-0.5 break-words text-slate-700">{record.customer_name || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Processing / custody</dt>
                    <dd className="mt-0.5 break-words text-slate-700">
                      {record.processing_status ? TITLE_PROCESSING_STATUSES.label(record.processing_status) : "—"}
                      {" · "}{record.physical_location || "Unknown / Needs Verification"}{record.assigned_employee_name ? ` · ${record.assigned_employee_name}` : ""}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title number</dt>
                    <dd className="mt-0.5 break-words text-slate-700">{record.title_number || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title holder</dt>
                    <dd className="mt-0.5 break-words text-slate-700">{record.title_holder || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title location</dt>
                    <dd className="mt-0.5 break-words text-slate-700">{record.title_location || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dealership location</dt>
                    <dd className="mt-0.5 break-words text-slate-700">{record.dealership_location || "Unassigned"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Deal number</dt>
                    <dd className="mt-0.5 break-words text-slate-700">{record.deal_number || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title activities</dt>
                    <dd className="mt-0.5 break-words text-slate-700">{record.activity_count}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-500">Updated {formatDate(record.updated_at)}</span>
                  <div className="flex flex-wrap gap-2">
                    {canEditTitles ? (
                      <QuickLocationUpdate
                        vehicleId={record.vehicle_id}
                        titleRecordId={record.id}
                        currentLocation={record.physical_location || record.title_location}
                        currentCustodian={record.physical_custodian}
                      />
                    ) : null}
                    <Link href={`/vehicles/${record.vehicle_id}#title-management`} className="btn-secondary btn-sm">
                      Open vehicle
                    </Link>
                  </div>
                </div>
              </article>
            ))
          )}
        </div>

        <div className="card mt-4 hidden overflow-hidden lg:block">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-left text-sm">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <BulkSelectHeader />
                  <th className="px-4 py-3 font-semibold">Vehicle / VIN</th>
                  <th className="px-4 py-3 font-semibold">Customer</th>
                  <th className="px-4 py-3 font-semibold">Title number</th>
                  <th className="px-4 py-3 font-semibold">Holder</th>
                  <th className="px-4 py-3 font-semibold">Title location</th>
                  <th className="px-4 py-3 font-semibold">Deal</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-center font-semibold">Activities</th>
                  <th className="px-4 py-3 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.length === 0 ? (
                  <tr>
                    <td colSpan={canArchive ? 10 : 9} className="px-4 py-10 text-center text-slate-500">
                      No title records match these filters.
                    </td>
                  </tr>
                ) : (
                  records.map((record) => (
                    <tr key={record.id} className="hover:bg-slate-50/70">
                      <BulkSelectCell id={record.id} label={record.vehicle_label} />
                      <td className="px-4 py-3">
                        <Link
                          href={`/vehicles/${record.vehicle_id}#title-management`}
                          className="font-semibold text-slate-900 hover:text-brand-700"
                        >
                          {record.vehicle_label}
                        </Link>
                        <p className="font-mono text-xs text-slate-500">{record.vin}</p>
                        <p className="text-xs text-slate-500">Dealership: {record.dealership_location || "Unassigned"}</p>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{record.customer_name || "—"}</td>
                      <td className="px-4 py-3 text-slate-600">{record.title_number || "—"}</td>
                      <td className="px-4 py-3 text-slate-600">{record.title_holder || "—"}</td>
                      <td className="px-4 py-3 text-slate-600">
                        <span className="block">{record.title_location || "—"}</span>
                        <span className="mt-0.5 block text-xs text-slate-500">{record.physical_location || "Unknown physical location"}</span>
                        {canEditTitles ? (
                          <div className="mt-1.5">
                            <QuickLocationUpdate
                              vehicleId={record.vehicle_id}
                              titleRecordId={record.id}
                              currentLocation={record.physical_location || record.title_location}
                              currentCustodian={record.physical_custodian}
                            />
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{record.deal_number || "—"}</td>
                      <td className="px-4 py-3">
                        <Badge tone={TITLE_STATUSES.tone(record.title_status)}>
                          {TITLE_STATUSES.label(record.title_status)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-center text-slate-600">{record.activity_count}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(record.updated_at)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </BulkSelectionProvider>
  );
}
