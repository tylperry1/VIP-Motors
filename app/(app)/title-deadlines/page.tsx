import type { Metadata } from "next";
import Link from "next/link";
import { DeadlineRecordCard } from "@/components/DeadlineRecordCard";
import { PlusIcon, SearchIcon } from "@/components/Icons";
import { requirePagePermission } from "@/lib/auth";
import { accessHas, canViewTitleCompensation, loadAccessContext } from "@/lib/access";
import { TitleWorkspaceNav } from "@/components/TitleWorkspaceNav";
import { query } from "@/lib/db";
import { listDealershipLocations, resolveLocationFilter } from "@/lib/location-filter";
import {
  DEADLINE_PRIORITY_FILTERS,
} from "@/lib/title-deadline-calc";
import { listDeadlineRecords, listDeadlineStates } from "@/lib/title-deadlines";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customer Title Deadlines" };

type SearchParams = Promise<{
  search?: string;
  priority?: string;
  state?: string;
  employeeId?: string;
  dealershipLocationId?: string;
  dateFrom?: string;
  dateTo?: string;
  locations?: string | string[];
}>;

function buildQuery(
  base: Record<string, string | undefined>,
  patch: Record<string, string | undefined>,
): string {
  const params = new URLSearchParams();
  const merged = { ...base, ...patch };
  for (const [key, value] of Object.entries(merged)) {
    if (value) params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export default async function CustomerTitleDeadlinesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePagePermission("transfers:view");
  const access = await loadAccessContext(user);
  const params = await searchParams;
  const location = await resolveLocationFilter(params.locations);
  const priority = params.priority ?? "all";
  const employeeId = params.employeeId && isUuid(params.employeeId) ? params.employeeId : "";
  const dealershipLocationId =
    params.dealershipLocationId && isUuid(params.dealershipLocationId) ? params.dealershipLocationId : "";

  const [records, states, employees, dealershipLocations] = await Promise.all([
    listDeadlineRecords({
      search: params.search ?? "",
      priority,
      state: params.state ?? "",
      employeeId,
      dealershipLocationId,
      dateFrom: params.dateFrom ?? "",
      dateTo: params.dateTo ?? "",
      locationScope: location.scope,
    }),
    listDeadlineStates(),
    query<{ id: string; name: string }>("SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name)"),
    listDealershipLocations(),
  ]);

  const filterBase = {
    search: params.search,
    state: params.state,
    employeeId: params.employeeId,
    dealershipLocationId: params.dealershipLocationId,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
  };
  const quickFilters = [
    { value: "all", label: "All" },
    { value: "on_track", label: "On Track" },
    { value: "due_soon", label: "Due Soon" },
    { value: "urgent", label: "Urgent" },
    { value: "overdue", label: "Overdue / Expiration Risk" },
    { value: "missing_tag", label: "Missing Tag Expiration" },
    { value: "waiting_customer", label: "Waiting on Customer" },
    { value: "completed", label: "Completed" },
  ];

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">VIP Motors</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Customer Title Deadlines</h1>
          <p className="mt-1 text-sm text-slate-500">
            State-aware customer title target dates, payment window, temporary tag expiration and color-coded priority.
            Showing {location.label}.
          </p>
        </div>
        <div className="action-group w-full sm:w-auto sm:shrink-0 sm:justify-end">
          <Link href="/transfers/new" className="btn-primary w-full min-[420px]:w-auto">
            <PlusIcon /> New Customer Transfer
          </Link>
          <Link href="/transfers" className="btn-secondary w-full min-[420px]:w-auto">
            Customer Title Transfers
          </Link>
        </div>
      </div>

      <TitleWorkspaceNav
        active="deadlines"
        canViewTransfers={accessHas(access, "transfers:view")}
        canEditTitles={accessHas(access, "titles:edit")}
        canEditBmv={accessHas(access, "bmv:edit")}
        canViewTitleCompensation={canViewTitleCompensation(access)}
      />
      <div className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
        <p className="font-semibold text-slate-800">
          Target completion dates are internal dealership planning targets — not statutory legal deadlines.
        </p>
        <p className="mt-1">
          The actual printed expiration date on a temporary tag is authoritative. Estimated expirations use the
          purchase state&apos;s configured tag rule and are clearly labeled Estimated. Priority is derived from dates,
          payment state, missing customer documents and completion state; users cannot manually select a color.
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {quickFilters.map((item) => {
          const href = `/title-deadlines${buildQuery(filterBase, { priority: item.value === "all" ? undefined : item.value })}`;
          const active = (priority || "all") === item.value;
          return (
            <Link
              key={item.value}
              href={href}
              aria-current={active ? "page" : undefined}
              className="btn-secondary btn-sm"
            >
              {item.label}
            </Link>
          );
        })}
      </div>

      <form method="get" action="/title-deadlines" className="card mt-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
        {location.pageTokens.map((token) => (
          <input key={token} type="hidden" name="locations" value={token} />
        ))}
        <div className="sm:col-span-2">
          <label htmlFor="deadline-search" className="label">Search</label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="deadline-search"
              name="search"
              defaultValue={params.search ?? ""}
              className="input pl-9"
              placeholder="Customer, VIN, deal number, tag number…"
            />
          </div>
        </div>
        <div>
          <label htmlFor="deadline-priority" className="label">Priority</label>
          <select id="deadline-priority" name="priority" defaultValue={priority || "all"} className="input">
            {DEADLINE_PRIORITY_FILTERS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="deadline-state" className="label">Purchase state</label>
          <select id="deadline-state" name="state" defaultValue={params.state ?? ""} className="input">
            <option value="">All states</option>
            {states.map((state) => (
              <option key={state.state_code} value={state.state_code}>
                {state.state_name} ({state.state_code})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="deadline-dealership" className="label">Dealership location</label>
          <select
            id="deadline-dealership"
            name="dealershipLocationId"
            defaultValue={params.dealershipLocationId ?? ""}
            className="input"
          >
            <option value="">All dealership locations</option>
            {dealershipLocations.map((dealership) => (
              <option key={dealership.id} value={dealership.id}>
                {dealership.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="deadline-employee" className="label">Assigned employee</label>
          <select id="deadline-employee" name="employeeId" defaultValue={params.employeeId ?? ""} className="input">
            <option value="">All employees</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="deadline-from" className="label">Purchase date from</label>
          <input id="deadline-from" type="date" name="dateFrom" defaultValue={params.dateFrom ?? ""} className="input" />
        </div>
        <div>
          <label htmlFor="deadline-to" className="label">Purchase date to</label>
          <input id="deadline-to" type="date" name="dateTo" defaultValue={params.dateTo ?? ""} className="input" />
        </div>
        <div className="flex items-end gap-2 sm:col-span-2">
          <button type="submit" className="btn-primary flex-1 sm:flex-none">
            Filter
          </button>
          <Link href="/title-deadlines" className="btn-secondary flex-1 sm:flex-none">
            Clear filters
          </Link>
        </div>
      </form>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <span>
          {records.length} customer title record{records.length === 1 ? "" : "s"} match these filters.
        </span>
        <span className="text-xs text-slate-500">Sorted by highest priority and nearest deadline.</span>
      </div>

      {records.length === 0 ? (
        <div className="card mt-4 p-8 text-center">
          <p className="text-sm font-semibold text-slate-800">No customer title records match these filters.</p>
          <p className="mt-1 text-sm text-slate-500">
            Create a customer title transfer with the purchase state, purchase date and temporary tag details to calculate
            its deadline and priority.
          </p>
          <Link href="/transfers/new" className="btn-primary mt-4">
            <PlusIcon className="h-4 w-4" /> New Customer Transfer
          </Link>
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
          {records.map((record) => (
            <DeadlineRecordCard key={record.id} record={record} />
          ))}
        </div>
      )}
    </div>
  );
}
