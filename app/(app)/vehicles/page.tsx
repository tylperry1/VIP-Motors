import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { BulkActionBar, BulkSelectCell, BulkSelectCheckbox, BulkSelectHeader, BulkSelectionProvider } from "@/components/BulkSelection";
import { FileIcon, PlusIcon, SearchIcon, UploadIcon } from "@/components/Icons";
import { PageHeader } from "@/components/PageHeader";
import { RecordLocationFilter } from "@/components/RecordLocationFilter";
import { requirePageUser } from "@/lib/auth";
import { accessHas, canViewTitleCompensation, loadAccessContext } from "@/lib/access";
import { TitleRecordsWorkspace } from "@/components/TitleRecordsWorkspace";
import { TitleScannerButton } from "@/components/TitleScannerButton";
import { QrScannerButton } from "@/components/VehicleQrScanner";
import { TitleWorkspaceNav } from "@/components/TitleWorkspaceNav";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import { canMergeVehicleRecords, canRestoreVehicleRecord } from "@/lib/vehicle-permissions";
import {
  BMV_SUBMISSION_STATUSES,
  INSURANCE_VIEWS,
  TITLE_HOLDERS,
  TITLE_PROCESSING_STATUSES,
  TITLE_STATUSES,
  TITLE_TRANSACTION_CATEGORIES,
  TITLE_TRANSACTION_TYPES,
  VEHICLE_STATUSES,
} from "@/lib/constants";
import { TitleBulkOperations } from "@/components/TitleBulkOperations";
import { listCustodyLocations } from "@/lib/title-operations";
import { listBmvLocations } from "@/lib/bmv-locations";
import { query } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { listLocations } from "@/lib/locations";
import { resolveLocationFilter } from "@/lib/location-filter";
import { listTitleTransactionsWorkspace } from "@/lib/titles";
import {
  PRIMARY_WORKSPACE_VIEWS,
  resolveWorkspaceView,
  workspaceViewFilters,
  workspaceViewLabel,
  workspaceViewTransactionScope,
} from "@/lib/title-workspace";
import { listVehicles } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Vehicles & Titles" };

/** Clear next step for legacy rows that only have a processing status. */
function nextActionForStatus(status: string | null): string {
  switch (status) {
    case "awaiting_documents":
    case "awaiting_original_title":
    case "awaiting_release":
      return "Collect required documents";
    case "ready_for_bmv":
      return "Submit paperwork to BMV";
    case "submitted_to_bmv":
    case "awaiting_bmv":
    case "awaiting_returned_title":
      return "Await BMV processing";
    case "completed":
    case "filed_stored":
      return "Completed";
    case "rejected":
    case "correction_needed":
      return "Fix BMV correction";
    case "on_hold":
      return "Review hold";
    default:
      return "Continue processing";
  }
}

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
  urgency?: string;
  view?: string;
  sort?: string;
}>;

export default async function VehiclesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const params = await searchParams;
  const truthy = (value?: string) => value === "1" || value === "true" || value === "yes";
  const view = resolveWorkspaceView(params.view);
  const transactionView = view === "all_title_transactions" || view === "active_title_transactions";
  const titleRecordsView = view === "title_records";
  const canEditTitles = accessHas(access, "titles:edit");
  const canEditBmv = accessHas(access, "bmv:edit");
  const canViewTransfers = accessHas(access, "transfers:view");
  const canViewTitleComp = canViewTitleCompensation(access);
  const viewFilters = workspaceViewFilters(view, user.id);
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
    urgency: params.urgency ?? "",
    sort: params.sort ?? "",
    ...viewFilters,
  };
  const [result, transactionResult] = await Promise.all([
    listVehicles(filters),
    transactionView
      ? listTitleTransactionsWorkspace({
          search: params.search ?? "",
          locationScope: location.scope,
          page: Number(params.page ?? "1") || 1,
          sort: params.sort ?? "",
          transactionScope: workspaceViewTransactionScope(view) ?? undefined,
          transactionType: params.transactionType ?? "",
        })
      : Promise.resolve(null),
  ]);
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
      <PageHeader
        title="Vehicles & Titles"
        description={
          <>
            <p>
              {workspaceViewLabel(view)} · {location.label}
              {transactionView && transactionResult
                ? ` · ${transactionResult.total} title transaction${transactionResult.total === 1 ? "" : "s"}`
                : ` · ${result.total} vehicle${result.total === 1 ? "" : "s"}`}
            </p>
            {location.selection.kind === "location" ? (
              <p className="mt-1 text-xs text-slate-500">
                Vehicles with no dealership location are hidden in this view. Choose All Locations or Unassigned to
                include them.
              </p>
            ) : null}
          </>
        }
        actions={
        <div className="grid w-full shrink-0 grid-cols-1 gap-2 min-[420px]:flex min-[420px]:flex-wrap min-[420px]:justify-end sm:w-auto">
          <Link href="/vehicles?view=all_title_transactions" className="btn-secondary w-full min-[420px]:w-auto">
            <FileIcon /> All Title Transactions
          </Link>
          <Link href="/insurance" className="btn-secondary w-full min-[420px]:w-auto">
            Insurance Total Loss
          </Link>
          <Link href="/vehicles/import" className="btn-secondary w-full min-[420px]:w-auto">
            <UploadIcon /> Bulk VIN Import
          </Link>
          {canRestoreVehicleRecord(user.role) ? (
            <Link href="/vehicles/archived" className="btn-secondary w-full min-[420px]:w-auto" data-archived-vehicles-link>
              Archived Vehicles
            </Link>
          ) : null}
          {canMergeVehicleRecords(user.role) ? (
            <Link href="/vehicles/merge" className="btn-secondary w-full min-[420px]:w-auto" data-merge-vehicles-link>
              Merge Duplicates
            </Link>
          ) : null}
          <QrScannerButton className="btn-secondary w-full min-[420px]:w-auto" />
          {canEditTitles ? (
            <TitleScannerButton className="btn-primary w-full min-[420px]:w-auto" />
          ) : null}
          <Link href="/vehicles/new" className="btn-primary w-full min-[420px]:w-auto">
            <PlusIcon /> Add Vehicle
          </Link>
        </div>
        }
      />

      <nav aria-label="Vehicles and Titles views" className="mt-4 -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" data-workspace-views="1">
        {PRIMARY_WORKSPACE_VIEWS.map((item) => {
          const active = view === item.key;
          return (
            <Link
              key={item.key}
              href={item.key === "all_vehicles" ? "/vehicles" : `/vehicles?view=${item.key}`}
              aria-current={active ? "page" : undefined}
              data-workspace-view={item.key}
              title={item.description}
              className={`inline-flex min-h-[40px] shrink-0 items-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? "border-brand-300 bg-brand-50 text-brand-800"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div data-title-workflows="1">
        <TitleWorkspaceNav
          active={view === "all_vehicles" ? "all_vehicles" : view}
          canViewTransfers={canViewTransfers}
          canEditTitles={canEditTitles}
          canEditBmv={canEditBmv}
          canViewTitleCompensation={canViewTitleComp}
        />
      </div>

      {titleRecordsView ? (
        <TitleRecordsWorkspace searchParams={params} />
      ) : transactionView && transactionResult ? (
        <>
          <form method="get" className="form-card grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="view" value="all_title_transactions" />
            {location.pageTokens.map((token) => (
              <input key={token} type="hidden" name="locations" value={token} />
            ))}
            <div className="sm:col-span-2">
              <label htmlFor="tx-search" className="label">Search title transactions</label>
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="tx-search"
                  name="search"
                  defaultValue={params.search ?? ""}
                  className="input pl-9"
                  placeholder="Transaction ID, VIN, vehicle, customer, dealer, receipt #…"
                />
              </div>
            </div>
            <div>
              <label htmlFor="tx-sort" className="label">Sort</label>
              <select id="tx-sort" name="sort" defaultValue={params.sort ?? "newest"} className="input">
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="type">Transaction type</option>
                <option value="vin">VIN</option>
              </select>
            </div>
            <div className="flex items-end gap-2">
              <button type="submit" className="btn-primary flex-1">Filter</button>
              <Link href="/vehicles?view=all_title_transactions" className="btn-secondary flex-1">Clear</Link>
            </div>
          </form>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              {transactionResult.total} transaction{transactionResult.total === 1 ? "" : "s"} · each transaction has its own ID and one vehicle can have many transactions.
            </span>
          </div>

          <div className="mt-3 space-y-3 lg:hidden" data-title-transactions-cards="1">
            {transactionResult.transactions.length === 0 ? (
              <div className="card p-6 text-center text-sm text-slate-500">No title transactions match these filters.</div>
            ) : (
              transactionResult.transactions.map((tx) => (
                <article key={tx.id} className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link href={`/vehicles/${tx.vehicle_id}?tab=title-transactions&tx=${tx.id}`} className="break-words text-base font-bold leading-snug text-slate-900 hover:text-brand-700">
                        {tx.vehicle_label}
                      </Link>
                      <p className="mt-0.5 break-all font-mono text-xs text-slate-600">VIN {tx.vin}</p>
                    </div>
                    <Badge tone={TITLE_PROCESSING_STATUSES.tone(tx.processing_status ?? "")}>
                      {TITLE_PROCESSING_STATUSES.label(tx.processing_status ?? "")}
                    </Badge>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Badge tone={TITLE_TRANSACTION_TYPES.tone(tx.transaction_type)}>
                      {TITLE_TRANSACTION_TYPES.label(tx.transaction_type)}
                    </Badge>
                    {tx.title_transaction_type ? (
                      <Badge tone={TITLE_TRANSACTION_CATEGORIES.tone(tx.title_transaction_type)}>
                        {TITLE_TRANSACTION_CATEGORIES.label(tx.title_transaction_type)}
                      </Badge>
                    ) : null}
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Date</dt>
                      <dd className="mt-0.5 text-slate-700">{formatDate(tx.transaction_date)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Assigned</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{tx.assigned_employee_name || "Unassigned"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer / dealer</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{tx.customer_name || tx.dealer_name || tx.party_name || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Next action</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{tx.next_required_action || nextActionForStatus(tx.processing_status)}</dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <span className="break-all font-mono text-[11px] text-slate-400">Tx {tx.id.slice(0, 8)}</span>
                    <Link href={`/vehicles/${tx.vehicle_id}?tab=title-transactions&tx=${tx.id}`} className="btn-secondary btn-sm">
                      Open transaction
                    </Link>
                  </div>
                </article>
              ))
            )}
          </div>

          <div className="card mt-3 hidden overflow-hidden lg:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1120px] text-left text-sm" data-title-transactions-table="1">
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3 font-semibold">Transaction ID</th>
                    <th className="px-4 py-3 font-semibold">Vehicle / VIN</th>
                    <th className="px-4 py-3 font-semibold">Type</th>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Processing status</th>
                    <th className="px-4 py-3 font-semibold">Next action</th>
                    <th className="px-4 py-3 font-semibold">Customer / dealer</th>
                    <th className="px-4 py-3 font-semibold">Assigned</th>
                    <th className="px-4 py-3 font-semibold">Files</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {transactionResult.transactions.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-slate-500">No title transactions match these filters.</td>
                    </tr>
                  ) : (
                    transactionResult.transactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <Link href={`/vehicles/${tx.vehicle_id}?tab=title-transactions&tx=${tx.id}`} className="font-mono text-xs font-semibold text-brand-700 hover:underline">
                            {tx.id.slice(0, 8)}
                          </Link>
                          <p className="text-[11px] text-slate-400">{formatDate(tx.created_at)}</p>
                        </td>
                        <td className="px-4 py-3">
                          <Link href={`/vehicles/${tx.vehicle_id}`} className="font-semibold text-slate-900 hover:text-brand-700">
                            {tx.vehicle_label}
                          </Link>
                          <p className="font-mono text-xs text-slate-500">{tx.vin}</p>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={TITLE_TRANSACTION_TYPES.tone(tx.transaction_type)}>
                            {TITLE_TRANSACTION_TYPES.label(tx.transaction_type)}
                          </Badge>
                          {tx.title_transaction_type ? (
                            <p className="mt-1 text-[11px] text-slate-500">{TITLE_TRANSACTION_CATEGORIES.label(tx.title_transaction_type)}</p>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(tx.transaction_date)}</td>
                        <td className="px-4 py-3">
                          <Badge tone={TITLE_PROCESSING_STATUSES.tone(tx.processing_status ?? "")}>
                            {TITLE_PROCESSING_STATUSES.label(tx.processing_status ?? "")}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-slate-600">{tx.next_required_action || nextActionForStatus(tx.processing_status)}</td>
                        <td className="px-4 py-3 text-slate-600">{tx.customer_name || tx.dealer_name || tx.party_name || "—"}</td>
                        <td className="px-4 py-3 text-slate-600">{tx.assigned_employee_name || "—"}</td>
                        <td className="px-4 py-3 text-slate-600">{tx.attachment_count}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {transactionResult.totalPages > 1 ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-slate-500">Page {transactionResult.page} of {transactionResult.totalPages}</span>
              <div className="flex gap-2">
                {transactionResult.page > 1 ? <Link href={pageHref(transactionResult.page - 1)} className="btn-secondary btn-sm">Previous</Link> : null}
                {transactionResult.page < transactionResult.totalPages ? <Link href={pageHref(transactionResult.page + 1)} className="btn-secondary btn-sm">Next</Link> : null}
              </div>
            </div>
          ) : null}
        </>
      ) : (
      <>
      <form method="get" className="form-card grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {view !== "all_vehicles" ? <input type="hidden" name="view" value={view} /> : null}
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
        {filters.urgency ? <input type="hidden" name="urgency" value={filters.urgency} /> : null}
        <div>
          <label htmlFor="sort" className="label">Sort</label>
          <select id="sort" name="sort" defaultValue={params.sort ?? "newest"} className="input">
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="updated">Recently updated</option>
            <option value="year_desc">Year (newest)</option>
            <option value="year_asc">Year (oldest)</option>
            <option value="vin">VIN</option>
          </select>
        </div>
        {view !== "all_vehicles" ? <input type="hidden" name="view" value={view} /> : null}
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
          <button type="submit" className="btn-primary flex-1 min-[420px]:flex-none">
            Filter
          </button>
          <Link href="/vehicles" className="btn-secondary flex-1 min-[420px]:flex-none">
            Clear filters
          </Link>
          <span className="w-full text-xs text-slate-500 min-[420px]:ml-auto min-[420px]:w-auto">
            {result.total} vehicle{result.total === 1 ? "" : "s"} match · {location.label}
            {filters.urgency ? ` · Priority: ${filters.urgency === "follow_up" ? "Follow-ups" : filters.urgency === "awaiting" ? "Needs Action" : filters.urgency === "exception" ? "Exceptions" : "Urgent"}` : ""}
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
      </>
      )}
    </div>
    </BulkSelectionProvider>
  );
}
