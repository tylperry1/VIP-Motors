import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { BulkActionBar, BulkSelectCell, BulkSelectCheckbox, BulkSelectHeader, BulkSelectionProvider } from "@/components/BulkSelection";
import { FileIcon, PlusIcon, SearchIcon, UploadIcon } from "@/components/Icons";
import { RecordLocationFilter } from "@/components/RecordLocationFilter";
import { requirePageUser } from "@/lib/auth";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import {
  BMV_SUBMISSION_STATUSES,
  INSURANCE_VIEWS,
  TITLE_HOLDERS,
  TITLE_PROCESSING_STATUSES,
  TITLE_STATUSES,
  TITLE_TRANSACTION_CATEGORIES,
  VEHICLE_STATUSES,
} from "@/lib/constants";
import { TitleBulkOperations } from "@/components/TitleBulkOperations";
import { listCustodyLocations } from "@/lib/title-operations";
import { listBmvLocations } from "@/lib/bmv-locations";
import { query } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { listLocations } from "@/lib/locations";
import { resolveLocationFilter } from "@/lib/location-filter";
import { listVehicles } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Vehicles & Titles" };

type SearchParams = Promise<{
  search?: string;
  status?: string;
  holder?: string;
  titleStatus?: string;
  location?: string;
  locations?: string | string[];
  vehicleLocation?: string;
  titleLocation?: string;
  page?: string;
  processingStatus?: string;
  processingGroup?: string;
  physicalLocation?: string;
  assignedEmployeeId?: string;
  transactionType?: string;
  insurance?: string;
  aging?: string;
  exception?: string;
  newTitles?: string;
  missingDocuments?: string;
  missingEarnings?: string;
  unverifiedLocation?: string;
  bmvRejected?: string;
  overdueFollowUps?: string;
  waitingOn?: string;
}>;

export default async function VehiclesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const truthy = (value?: string) => value === "1" || value === "true" || value === "yes";
  const [location, allLocations, custodyLocations, employees, bmvLocations] = await Promise.all([
    resolveLocationFilter(params.locations),
    listLocations(),
    listCustodyLocations().catch(() => []),
    query<{ id: string; name: string }>("SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name) ASC LIMIT 300").catch(() => []),
    listBmvLocations({ includeInactive: false }).catch(() => []),
  ]);
  const filters = {
    search: params.search ?? "",
    status: params.status ?? "",
    holder: params.holder ?? "",
    titleStatus: params.titleStatus ?? "",
    location: params.location ?? "",
    vehicleLocation: params.vehicleLocation ?? "",
    titleLocation: params.titleLocation ?? "",
    locationScope: location.scope,
    page: Number(params.page ?? "1") || 1,
    processingStatus: params.processingStatus ?? "",
    processingGroup: params.processingGroup ?? "",
    physicalLocation: params.physicalLocation ?? "",
    assignedEmployeeId: params.assignedEmployeeId ?? "",
    transactionType: params.transactionType ?? "",
    insurance: params.insurance ?? "",
    aging: params.aging ?? "",
    exception: params.exception ?? "",
    newTitles: truthy(params.newTitles),
    missingDocuments: truthy(params.missingDocuments),
    missingEarnings: truthy(params.missingEarnings),
    unverifiedLocation: truthy(params.unverifiedLocation),
    bmvRejected: truthy(params.bmvRejected),
    overdueFollowUps: truthy(params.overdueFollowUps),
    waitingOn: params.waitingOn ?? "",
  };
  const result = await listVehicles(filters);
  const physicalLocations = Array.from(
    new Set(
      [
        ...allLocations.map((item) => item.name),
        ...(filters.vehicleLocation ? [filters.vehicleLocation] : []),
        ...(filters.titleLocation ? [filters.titleLocation] : []),
      ].filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));
  const canArchive = canBulkArchive(user.role, "vehicle");
  const canDeletePermanent = canBulkPermanentDelete(user.role);
  const bulkItems = result.vehicles.map((vehicle) => ({
    id: vehicle.id,
    label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
    detail: `VIN ${vehicle.vin}`,
  }));

  function pageHref(page: number) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...params, page: String(page) })) {
      if (Array.isArray(value)) value.forEach((entry) => entry && query.append(key, entry));
      else if (value) query.set(key, value);
    }
    return `/vehicles?${query.toString()}`;
  }

  const clearLocationQuery = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === "locations" || key === "page" || !value) continue;
    if (Array.isArray(value)) value.forEach((entry) => clearLocationQuery.append(key, entry));
    else clearLocationQuery.set(key, value);
  }
  const clearLocationHref = `/vehicles${clearLocationQuery.toString() ? `?${clearLocationQuery.toString()}` : ""}`;

  return (
    <BulkSelectionProvider
      recordType="vehicle"
      items={bulkItems}
      canArchive={canArchive}
      canDeletePermanent={canDeletePermanent}
    >
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Vehicles &amp; Titles</h1>
          <p className="mt-1 text-sm text-slate-500">
            {result.total} vehicle{result.total === 1 ? "" : "s"} match {location.label} · Dealership location is the
            originating deal; vehicle and title locations are filtered separately.
          </p>
          {location.selection.kind === "location" ? (
            <p className="mt-1 text-xs text-slate-500">
              Vehicles with no dealership location are hidden in this view. Choose All Locations or Unassigned to
              include them.
            </p>
          ) : null}
        </div>
        <div className="grid w-full shrink-0 grid-cols-1 gap-2 min-[420px]:flex min-[420px]:flex-wrap min-[420px]:justify-end sm:w-auto">
          <Link href="/title-records" className="btn-secondary w-full min-[420px]:w-auto">
            <FileIcon /> Title Records
          </Link>
          <Link href="/insurance" className="btn-secondary w-full min-[420px]:w-auto">
            Insurance Total Loss
          </Link>
          <Link href="/vehicles/import" className="btn-secondary w-full min-[420px]:w-auto">
            <UploadIcon /> Bulk VIN Import
          </Link>
          <Link href="/vehicles/new" className="btn-primary w-full min-[420px]:w-auto">
            <PlusIcon /> Add Vehicle
          </Link>
        </div>
      </div>

      <form method="get" className="card mt-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label htmlFor="search" className="label">
            Search by VIN or vehicle
          </label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="search"
              name="search"
              defaultValue={filters.search}
              className="input pl-9"
              placeholder="Enter VIN, vehicle, customer, deal, title #…"
              autoComplete="off"
              autoCapitalize="characters"
              enterKeyHint="search"
            />
          </div>
        </div>
        <div>
          <label htmlFor="status" className="label">
            Vehicle status
          </label>
          <select id="status" name="status" defaultValue={filters.status} className="input">
            <option value="">All</option>
            {VEHICLE_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="titleStatus" className="label">
            Title status
          </label>
          <select id="titleStatus" name="titleStatus" defaultValue={filters.titleStatus} className="input">
            <option value="">All</option>
            {TITLE_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="holder" className="label">
            Title holder
          </label>
          <select id="holder" name="holder" defaultValue={filters.holder} className="input">
            <option value="">All</option>
            {TITLE_HOLDERS.map((holder) => (
              <option key={holder} value={holder}>
                {holder}
              </option>
            ))}
          </select>
        </div>
        <RecordLocationFilter
          locations={location.locations}
          selected={location.pageTokens}
          clearHref={clearLocationHref}
          idPrefix="vehicles-location"
        />
        <div>
          <label htmlFor="vehicleLocation" className="label">
            Physical vehicle location
          </label>
          <select id="vehicleLocation" name="vehicleLocation" defaultValue={filters.vehicleLocation} className="input">
            <option value="">Any vehicle location</option>
            {physicalLocations.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="titleLocation" className="label">
            Physical title location
          </label>
          <select id="titleLocation" name="titleLocation" defaultValue={filters.titleLocation} className="input">
            <option value="">Any title location</option>
            {physicalLocations.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="processingStatus" className="label">Processing status</label>
          <select id="processingStatus" name="processingStatus" defaultValue={filters.processingStatus} className="input">
            <option value="">All processing statuses</option>
            {TITLE_PROCESSING_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="physicalLocation" className="label">Physical custody location</label>
          <select id="physicalLocation" name="physicalLocation" defaultValue={filters.physicalLocation} className="input">
            <option value="">Any custody location</option>
            {custodyLocations.map((loc) => (
              <option key={loc.id} value={loc.name}>{loc.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="transactionType" className="label">Title Transaction Type</label>
          <select id="transactionType" name="transactionType" defaultValue={filters.transactionType} className="input">
            <option value="">All transaction types</option>
            {TITLE_TRANSACTION_CATEGORIES.items.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="insurance" className="label">Insurance Total Loss view</label>
          <select id="insurance" name="insurance" defaultValue={filters.insurance} className="input">
            <option value="">Any insurance view</option>
            {INSURANCE_VIEWS.items.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="aging" className="label">Title aging</label>
          <select id="aging" name="aging" defaultValue={filters.aging} className="input">
            <option value="">Any age</option>
            <option value="warning">Watch threshold+</option>
            <option value="alert">Alert threshold+</option>
            <option value="overdue">Overdue</option>
          </select>
        </div>
        {filters.location ? <input type="hidden" name="location" value={filters.location} /> : null}
        {filters.processingGroup ? <input type="hidden" name="processingGroup" value={filters.processingGroup} /> : null}
        {filters.assignedEmployeeId ? <input type="hidden" name="assignedEmployeeId" value={filters.assignedEmployeeId} /> : null}
        {filters.exception ? <input type="hidden" name="exception" value={filters.exception} /> : null}
        {filters.newTitles ? <input type="hidden" name="newTitles" value="1" /> : null}
        {filters.missingDocuments ? <input type="hidden" name="missingDocuments" value="1" /> : null}
        {filters.missingEarnings ? <input type="hidden" name="missingEarnings" value="1" /> : null}
        {filters.unverifiedLocation ? <input type="hidden" name="unverifiedLocation" value="1" /> : null}
        {filters.bmvRejected ? <input type="hidden" name="bmvRejected" value="1" /> : null}
        {filters.overdueFollowUps ? <input type="hidden" name="overdueFollowUps" value="1" /> : null}
        {filters.waitingOn ? <input type="hidden" name="waitingOn" value={filters.waitingOn} /> : null}
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
          <button type="submit" className="btn-primary flex-1 min-[420px]:flex-none">
            Filter
          </button>
          <Link href="/vehicles" className="btn-secondary flex-1 min-[420px]:flex-none">
            Clear filters
          </Link>
          <span className="w-full text-xs text-slate-500 min-[420px]:ml-auto min-[420px]:w-auto">
            {result.total} vehicle{result.total === 1 ? "" : "s"} match · {location.label}
          </span>
        </div>
      </form>

      <BulkActionBar />
      <TitleBulkOperations
        employees={employees}
        custodyLocations={custodyLocations.filter((loc) => loc.active)}
        bmvLocations={bmvLocations.filter((loc) => loc.active).map((loc) => ({ id: loc.id, name: loc.name }))}
        exportQuery={new URLSearchParams(Object.entries(params).filter(([, value]) => typeof value === "string" && value) as Array<[string, string]>).toString()}
      />

      <div className="mt-4 space-y-3 lg:hidden">
        {result.vehicles.length === 0 ? (
          <div className="card p-6 text-center text-sm text-slate-500">
            No vehicles match these filters.{" "}
            <Link href="/vehicles/new" className="font-semibold text-brand-700">
              Add a vehicle
            </Link>
            .
          </div>
        ) : (
          result.vehicles.map((vehicle) => (
            <article key={vehicle.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-1">
                  <BulkSelectCheckbox id={vehicle.id} label={`${vehicle.year} ${vehicle.make} ${vehicle.model}`} />
                  <div className="min-w-0">
                  <Link
                    href={`/vehicles/${vehicle.id}`}
                    className="inline-flex min-h-[44px] items-center text-base font-bold leading-snug text-slate-900 hover:text-brand-700"
                  >
                    {vehicle.year} {vehicle.make} {vehicle.model}
                  </Link>
                  <p className="mt-1 break-all font-mono text-xs text-slate-600">VIN {vehicle.vin}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Dealership: {vehicle.dealership_location || "Unassigned"}
                  </p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {vehicle.processing_status ? (
                    <Badge tone={TITLE_PROCESSING_STATUSES.tone(vehicle.processing_status)}>
                      {TITLE_PROCESSING_STATUSES.label(vehicle.processing_status)}
                    </Badge>
                  ) : null}
                  {vehicle.title_status ? (
                    <Badge tone={TITLE_STATUSES.tone(vehicle.title_status)}>
                      {TITLE_STATUSES.label(vehicle.title_status)}
                    </Badge>
                  ) : (
                    <Badge tone="slate">No title record</Badge>
                  )}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Vehicle location</p>
                  <p className="mt-0.5 break-words text-sm font-semibold text-slate-900">
                    {vehicle.vehicle_location || "—"}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Title location</p>
                  <p className="mt-0.5 break-words text-sm font-semibold text-slate-900">
                    {vehicle.title_location || "—"}
                  </p>
                </div>
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Current title holder</dt>
                  <dd className="mt-0.5 break-words font-medium text-slate-800">{vehicle.title_holder || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{vehicle.customer_name || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Deal</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{vehicle.deal_number || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Physical title</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{vehicle.physical_location || "Unknown / Needs Verification"}{vehicle.physical_location_verified === false ? " · unverified" : ""}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Custodian</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{vehicle.physical_custodian || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Assigned employee</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{vehicle.assigned_employee_name || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Compensation</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{vehicle.latest_bmv_status ? `${BMV_SUBMISSION_STATUSES.label(vehicle.latest_bmv_status)}${vehicle.latest_earnings_status ? ` · ${vehicle.latest_earnings_status === "active" ? "earned" : vehicle.latest_earnings_status}` : ""}` : "Not yet earned"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Added</dt>
                  <dd className="mt-0.5 text-slate-700">{formatDate(vehicle.created_at)}</dd>
                </div>
              </dl>

              <Link href={`/vehicles/${vehicle.id}`} className="btn-secondary mt-3 w-full">
                Open vehicle
              </Link>
            </article>
          ))
        )}
      </div>

      <div className="card mt-4 hidden overflow-hidden lg:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <BulkSelectHeader />
                <th className="px-4 py-3 font-semibold">Vehicle</th>
                <th className="px-4 py-3 font-semibold">VIN</th>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Vehicle location</th>
                <th className="px-4 py-3 font-semibold">Title holder</th>
                <th className="px-4 py-3 font-semibold">Title location</th>
                <th className="px-4 py-3 font-semibold">Title status</th>
                <th className="px-4 py-3 font-semibold">Added</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.vehicles.length === 0 ? (
                <tr>
                  <td colSpan={canArchive ? 9 : 8} className="px-4 py-10 text-center text-slate-500">
                    No vehicles match these filters.{" "}
                    <Link href="/vehicles/new" className="font-semibold text-brand-700">
                      Add a vehicle
                    </Link>
                    .
                  </td>
                </tr>
              ) : (
                result.vehicles.map((vehicle) => (
                  <tr key={vehicle.id} className="hover:bg-slate-50/70">
                    <BulkSelectCell id={vehicle.id} label={`${vehicle.year} ${vehicle.make} ${vehicle.model}`} />
                    <td className="px-4 py-3">
                      <Link href={`/vehicles/${vehicle.id}`} className="font-semibold text-slate-900 hover:text-brand-700">
                        {vehicle.year} {vehicle.make} {vehicle.model}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {[
                          vehicle.trim,
                          vehicle.body_style,
                          vehicle.deal_number ? `Deal ${vehicle.deal_number}` : null,
                          `Dealership ${vehicle.dealership_location || "Unassigned"}`,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700">{vehicle.vin}</td>
                    <td className="px-4 py-3 text-slate-600">{vehicle.customer_name || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{vehicle.vehicle_location || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{vehicle.title_holder || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{vehicle.title_location || "—"}</td>
                    <td className="px-4 py-3">
                      {vehicle.title_status ? (
                        <Badge tone={TITLE_STATUSES.tone(vehicle.title_status)}>
                          {TITLE_STATUSES.label(vehicle.title_status)}
                        </Badge>
                      ) : (
                        <Badge tone="slate">No title record</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(vehicle.created_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {result.totalPages > 1 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-slate-500">
            Page {result.page} of {result.totalPages}
          </span>
          <div className="flex gap-2">
            {result.page > 1 ? (
              <Link href={pageHref(result.page - 1)} className="btn-secondary btn-sm">
                Previous
              </Link>
            ) : null}
            {result.page < result.totalPages ? (
              <Link href={pageHref(result.page + 1)} className="btn-secondary btn-sm">
                Next
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
    </BulkSelectionProvider>
  );
}
