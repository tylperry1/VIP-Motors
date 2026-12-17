import type { Metadata } from "next";
import Link from "next/link";
import { BmvWorkflowSummaryList } from "@/components/BmvWorkflowSummaryList";
import { PlusIcon } from "@/components/Icons";
import { RecordLocationFilter } from "@/components/RecordLocationFilter";
import { requirePageUser } from "@/lib/auth";
import { getBmvOptions, listBmvWorkflows } from "@/lib/bmv-documents";
import { BMV_WORKFLOW_STATUSES } from "@/lib/constants";
import { resolveLocationFilter } from "@/lib/location-filter";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV Active Workflows" };

type SearchParams = Promise<{
  state?: string;
  transactionType?: string;
  status?: string;
  dealershipLocationId?: string;
  bmvLocationId?: string;
  customer?: string;
  vin?: string;
  dealNumber?: string;
  assignedUserId?: string;
  dateFrom?: string;
  dateTo?: string;
  locations?: string | string[];
  page?: string;
}>;

export default async function BmvWorkflowsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser();
  const params = await searchParams;
  const [location, options] = await Promise.all([resolveLocationFilter(params.locations), getBmvOptions()]);
  const filters = {
    state: params.state ?? "",
    transactionType: params.transactionType ?? "",
    status: params.status ?? "",
    dealershipLocationId: params.dealershipLocationId ?? "",
    bmvLocationId: params.bmvLocationId ?? "",
    customer: params.customer ?? "",
    vin: params.vin ?? "",
    dealNumber: params.dealNumber ?? "",
    assignedUserId: params.assignedUserId ?? "",
    dateFrom: params.dateFrom ?? "",
    dateTo: params.dateTo ?? "",
  };
  const result = await listBmvWorkflows({
    ...filters,
    locationScope: location.scope,
    page: Number(params.page ?? "1") || 1,
    pageSize: 25,
  });

  const transactionTypes = Array.from(
    new Set(
      [...options.templates.map((template) => template.transaction_type), filters.transactionType].filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));

  function pageHref(page: number) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...params, page: String(page) })) {
      if (Array.isArray(value)) value.forEach((entry) => entry && query.append(key, entry));
      else if (value) query.set(key, value);
    }
    return `/bmv-documents/workflows?${query.toString()}`;
  }

  const clearLocationQuery = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === "locations" || key === "page" || !value) continue;
    if (Array.isArray(value)) value.forEach((entry) => clearLocationQuery.append(key, entry));
    else clearLocationQuery.set(key, value);
  }
  const clearLocationHref = `/bmv-documents/workflows${
    clearLocationQuery.toString() ? `?${clearLocationQuery.toString()}` : ""
  }`;

  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Active Workflows</h1>
          <p className="mt-1 text-sm text-slate-500">
            {result.total} workflow{result.total === 1 ? "" : "s"} match {location.label}. Dealership location is the
            originating dealership; BMV location is the office used for submission.
          </p>
        </div>
        <Link href="/bmv-documents/workflows/new" className="btn-primary w-full sm:w-auto">
          <PlusIcon className="h-4 w-4" /> Start New Workflow
        </Link>
      </div>

      <form method="get" action="/bmv-documents/workflows" className="card mt-4 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="bmv-filter-state" className="label">
            State
          </label>
          <select id="bmv-filter-state" name="state" defaultValue={filters.state} className="input">
            <option value="">All states</option>
            {options.states.map((state) => (
              <option key={state.code} value={state.code}>
                {state.code} — {state.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="bmv-filter-type" className="label">
            Workflow type
          </label>
          <select id="bmv-filter-type" name="transactionType" defaultValue={filters.transactionType} className="input">
            <option value="">All workflow types</option>
            {transactionTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="bmv-filter-status" className="label">
            Status
          </label>
          <select id="bmv-filter-status" name="status" defaultValue={filters.status} className="input">
            <option value="">All statuses</option>
            {BMV_WORKFLOW_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <RecordLocationFilter
          locations={location.locations}
          selected={location.pageTokens}
          clearHref={clearLocationHref}
          idPrefix="bmv-workflows-location"
        />
        <div>
          <label htmlFor="bmv-filter-bmv-location" className="label">
            BMV location
          </label>
          <select id="bmv-filter-bmv-location" name="bmvLocationId" defaultValue={filters.bmvLocationId} className="input">
            <option value="">All BMV locations</option>
            {options.bmvLocations.map((bmvLocation) => (
              <option key={bmvLocation.id} value={bmvLocation.id}>
                {bmvLocation.name}
                {bmvLocation.city ? ` — ${bmvLocation.city}` : ""}
                {bmvLocation.state ? `, ${bmvLocation.state}` : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="bmv-filter-customer" className="label">
            Customer
          </label>
          <input
            id="bmv-filter-customer"
            name="customer"
            defaultValue={filters.customer}
            className="input"
            placeholder="Name, customer # or phone"
          />
        </div>
        <div>
          <label htmlFor="bmv-filter-vin" className="label">
            VIN
          </label>
          <input
            id="bmv-filter-vin"
            name="vin"
            defaultValue={filters.vin}
            className="input font-mono uppercase"
            placeholder="VIN"
            autoCapitalize="characters"
          />
        </div>
        <div>
          <label htmlFor="bmv-filter-deal" className="label">
            Deal number
          </label>
          <input id="bmv-filter-deal" name="dealNumber" defaultValue={filters.dealNumber} className="input" placeholder="Deal #" />
        </div>
        <div>
          <label htmlFor="bmv-filter-employee" className="label">
            Assigned employee
          </label>
          <select id="bmv-filter-employee" name="assignedUserId" defaultValue={filters.assignedUserId} className="input">
            <option value="">All employees</option>
            {options.employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="bmv-filter-date-from" className="label">
            Start date from
          </label>
          <input id="bmv-filter-date-from" type="date" name="dateFrom" defaultValue={filters.dateFrom} className="input" />
        </div>
        <div>
          <label htmlFor="bmv-filter-date-to" className="label">
            Start date to
          </label>
          <input id="bmv-filter-date-to" type="date" name="dateTo" defaultValue={filters.dateTo} className="input" />
        </div>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
          <button type="submit" className="btn-primary flex-1 sm:flex-none">
            Filter
          </button>
          <Link href="/bmv-documents/workflows" className="btn-secondary flex-1 sm:flex-none">
            Clear filters
          </Link>
          <span className="ml-auto self-center text-xs text-slate-500">
            {result.total} workflow{result.total === 1 ? "" : "s"} · {location.label}
          </span>
        </div>
      </form>

      <div className="mt-4">
        <BmvWorkflowSummaryList
          workflows={result.workflows}
          showVehicle
          emptyText="No BMV workflows match these filters. Start a new workflow or clear the filters."
        />
      </div>

      {result.totalPages > 1 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-slate-500">
            Page {result.page} of {result.totalPages}
          </span>
          <div className="flex gap-2">
            {result.page > 1 ? (
              <Link href={pageHref(result.page - 1)} className="btn-secondary px-3 py-1.5 text-xs">
                Previous
              </Link>
            ) : null}
            {result.page < result.totalPages ? (
              <Link href={pageHref(result.page + 1)} className="btn-secondary px-3 py-1.5 text-xs">
                Next
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
