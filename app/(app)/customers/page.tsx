import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { BulkActionBar, BulkSelectCell, BulkSelectCheckbox, BulkSelectHeader, BulkSelectionProvider } from "@/components/BulkSelection";
import { CustomerCreateButton } from "@/components/CustomerDialogs";
import { SearchIcon } from "@/components/Icons";
import { RecordLocationFilter } from "@/components/RecordLocationFilter";
import { requirePageUser } from "@/lib/auth";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import { listCustomers } from "@/lib/customers";
import { formatDate } from "@/lib/format";
import { defaultRecordLocationName, resolveLocationFilter } from "@/lib/location-filter";
import { listLocations } from "@/lib/locations";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customers" };

type SearchParams = Promise<{
  search?: string;
  status?: string;
  location?: string;
  locations?: string | string[];
  role?: string;
  createdFrom?: string;
  createdTo?: string;
  hasActiveTransfers?: string;
  hasOutstanding?: string;
  sort?: string;
  order?: string;
  new?: string;
}>;

const SORTS = [
  { value: "name", label: "Customer name" },
  { value: "phone", label: "Phone" },
  { value: "email", label: "Email" },
  { value: "vehicles", label: "Associated vehicles" },
  { value: "open_title_records", label: "Open title records" },
  { value: "updated", label: "Last updated" },
] as const;

export default async function CustomersPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const location = await resolveLocationFilter(params.locations);
  const filters = {
    search: params.search ?? "",
    status: params.status === "archived" || params.status === "all" ? params.status : "active",
    location: params.location ?? "",
    role: params.role === "dealer" || params.role === "customer" ? params.role : "",
    createdFrom: /^\d{4}-\d{2}-\d{2}$/.test(params.createdFrom ?? "") ? params.createdFrom! : "",
    createdTo: /^\d{4}-\d{2}-\d{2}$/.test(params.createdTo ?? "") ? params.createdTo! : "",
    hasActiveTransfers: params.hasActiveTransfers === "1",
    hasOutstanding: params.hasOutstanding === "1",
    sort: SORTS.some((entry) => entry.value === params.sort) ? (params.sort as string) : "name",
    order: params.order === "desc" ? "desc" : "asc",
  };
  const [customers, locations] = await Promise.all([
    listCustomers({ ...filters, locationScope: location.scope, limit: 500 }),
    listLocations(),
  ]);
  const defaultCustomerLocation = defaultRecordLocationName(location.selection, locations);
  const canArchive = canBulkArchive(user.role, "customer");
  const canDeletePermanent = canBulkPermanentDelete(user.role);
  const bulkItems = customers
    .filter((customer) => !customer.archived_at)
    .map((customer) => ({
      id: customer.id,
      label: customer.name || customer.customer_number,
      detail: [customer.customer_number, customer.phone].filter(Boolean).join(" · ") || null,
    }));

  function sortHref(key: string) {
    const query = new URLSearchParams();
    if (filters.search) query.set("search", filters.search);
    if (filters.status !== "active") query.set("status", filters.status);
    if (filters.location) query.set("location", filters.location);
    if (filters.role) query.set("role", filters.role);
    if (filters.createdFrom) query.set("createdFrom", filters.createdFrom);
    if (filters.createdTo) query.set("createdTo", filters.createdTo);
    if (filters.hasActiveTransfers) query.set("hasActiveTransfers", "1");
    if (filters.hasOutstanding) query.set("hasOutstanding", "1");
    for (const token of location.pageTokens) query.append("locations", token);
    query.set("sort", key);
    query.set("order", filters.sort === key && filters.order === "asc" ? "desc" : "asc");
    return `/customers?${query.toString()}`;
  }

  function SortLabel({ sortKey, children }: { sortKey: string; children: React.ReactNode }) {
    const active = filters.sort === sortKey;
    return (
      <Link href={sortHref(sortKey)} className={`inline-flex items-center gap-1 hover:text-brand-700 ${active ? "text-brand-700" : ""}`}>
        {children}
        <span aria-hidden="true">{active ? (filters.order === "asc" ? "▲" : "▼") : "↕"}</span>
      </Link>
    );
  }

  return (
    <BulkSelectionProvider
      recordType="customer"
      items={bulkItems}
      canArchive={canArchive}
      canDeletePermanent={canDeletePermanent}
    >
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Customers</h1>
          <p className="mt-1 text-sm text-slate-500">
            Central customer database linked to vehicles, title records, transfers, expenses and documents. Showing{" "}
            {location.label}.
          </p>
          {location.selection.kind === "location" ? (
            <p className="mt-1 text-xs text-slate-500">
              Customers with no dealership location are hidden in this view. Choose All Locations or Unassigned to
              include them.
            </p>
          ) : null}
        </div>
        <div className="w-full self-start sm:w-auto [&>button]:w-full sm:[&>button]:w-auto">
          <CustomerCreateButton
            locations={locations}
            defaultLocation={defaultCustomerLocation}
            defaultOpen={params.new === "1"}
          />
        </div>
      </div>

      <form method="get" className="card mt-5 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <label htmlFor="customer-search" className="label">
            Search customers
          </label>
          <SearchIcon className="pointer-events-none absolute left-3 top-[38px] h-4 w-4 text-slate-400" />
          <input
            id="customer-search"
            name="search"
            defaultValue={filters.search}
            className="input pl-9"
            placeholder="Name, phone, email, customer ID, VIN or deal number…"
          />
        </div>
        <div>
          <label htmlFor="customer-status" className="label">
            Status
          </label>
          <select id="customer-status" name="status" defaultValue={filters.status} className="input">
            <option value="active">Active customers</option>
            <option value="archived">Archived customers</option>
            <option value="all">All customers</option>
          </select>
        </div>
        <RecordLocationFilter
          locations={location.locations}
          selected={location.pageTokens}
          clearHref="/customers"
          idPrefix="customers-location"
        />
        {filters.location ? <input type="hidden" name="location" value={filters.location} /> : null}
        <div className="lg:col-span-2">
          <label htmlFor="customer-sort" className="label">
            Sort by
          </label>
          <div className="flex gap-2">
            <select id="customer-sort" name="sort" defaultValue={filters.sort} className="input min-w-0 flex-1">
              {SORTS.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </select>
            <select name="order" defaultValue={filters.order} aria-label="Sort direction" className="input w-24 flex-none" style={{ width: "6rem", flex: "0 0 6rem" }}>
              <option value="asc">A–Z ↑</option>
              <option value="desc">Z–A ↓</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="customer-role" className="label">Customer role</label>
          <select id="customer-role" name="role" defaultValue={filters.role} className="input">
            <option value="">Any role</option>
            <option value="customer">Customer role</option>
            <option value="dealer">Also a dealer contact</option>
          </select>
        </div>
        <div>
          <label htmlFor="customer-created-from" className="label">Created from</label>
          <input id="customer-created-from" name="createdFrom" type="date" defaultValue={filters.createdFrom} className="input" />
        </div>
        <div>
          <label htmlFor="customer-created-to" className="label">Created to</label>
          <input id="customer-created-to" name="createdTo" type="date" defaultValue={filters.createdTo} className="input" />
        </div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2 sm:col-span-2 lg:col-span-3">
          <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="hasActiveTransfers" value="1" defaultChecked={filters.hasActiveTransfers} className="h-4 w-4 rounded border-slate-300" />
            Active title transfers
          </label>
          <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="hasOutstanding" value="1" defaultChecked={filters.hasOutstanding} className="h-4 w-4 rounded border-slate-300" />
            Outstanding title actions
          </label>
        </div>
        <div className="flex flex-col gap-2 sm:col-span-2 lg:col-span-5 lg:flex-row lg:items-end">
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:flex">
            <button type="submit" className="btn-primary w-full lg:w-auto">
              Apply
            </button>
            <Link href="/customers" className="btn-secondary w-full lg:w-auto">
              Clear filters
            </Link>
          </div>
          <span className="text-xs text-slate-500 lg:ml-auto lg:self-center">
            {customers.length} customer{customers.length === 1 ? "" : "s"} match · {location.label}
          </span>
        </div>
      </form>

      <BulkActionBar />

      <div className="mt-4 space-y-3 lg:hidden">
        {customers.length === 0 ? (
          <div className="card p-6 text-center text-sm text-slate-500">
            No customers match these filters. Add a customer or clear the filters.
          </div>
        ) : (
          customers.map((customer) => (
            <article key={customer.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-1">
                  {!customer.archived_at ? (
                    <BulkSelectCheckbox id={customer.id} label={customer.name || customer.customer_number} />
                  ) : null}
                  <div className="min-w-0">
                  <Link
                    href={`/customers/${customer.id}`}
                    className="inline-flex min-h-[44px] items-center text-base font-bold leading-snug text-slate-900 hover:text-brand-700"
                  >
                    {customer.name || customer.customer_number}
                  </Link>
                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    <span>{customer.customer_number}</span>
                    {customer.dealership_location ? <span>· {customer.dealership_location}</span> : null}
                    {customer.archived_at ? <Badge tone="slate">Archived</Badge> : null}
                  </p>
                  </div>
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Phone</dt>
                  <dd className="mt-0.5 break-words text-slate-700">
                    {customer.phone ? (
                      <a href={`tel:${customer.phone}`} className="inline-flex min-h-[44px] items-center text-brand-700">
                        {customer.phone}
                      </a>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Email</dt>
                  <dd className="mt-0.5 break-all text-slate-700">{customer.email || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Associated vehicles</dt>
                  <dd className="mt-0.5 font-semibold text-slate-800">{customer.vehicle_count}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Open title records</dt>
                  <dd className="mt-0.5 font-semibold text-slate-800">{customer.open_title_count}</dd>
                </div>
              </dl>
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-500">Updated {formatDate(customer.updated_at)}</span>
                <Link href={`/customers/${customer.id}`} className="btn-secondary btn-sm">
                  Open customer
                </Link>
              </div>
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
                <th className="px-4 py-3 font-semibold">
                  <SortLabel sortKey="name">Customer Name</SortLabel>
                </th>
                <th className="px-4 py-3 font-semibold">
                  <SortLabel sortKey="phone">Phone</SortLabel>
                </th>
                <th className="px-4 py-3 font-semibold">
                  <SortLabel sortKey="email">Email</SortLabel>
                </th>
                <th className="px-4 py-3 text-right font-semibold">
                  <SortLabel sortKey="vehicles">Associated Vehicles</SortLabel>
                </th>
                <th className="px-4 py-3 text-right font-semibold">
                  <SortLabel sortKey="open_title_records">Open Title Records</SortLabel>
                </th>
                <th className="px-4 py-3 font-semibold">
                  <SortLabel sortKey="updated">Last Updated</SortLabel>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={canArchive ? 7 : 6} className="px-4 py-10 text-center text-slate-500">
                    No customers match these filters. Add a customer or clear the filters.
                  </td>
                </tr>
              ) : (
                customers.map((customer) => (
                  <tr key={customer.id} className="hover:bg-slate-50/70">
                    <BulkSelectCell
                      id={customer.id}
                      label={customer.name || customer.customer_number}
                      disabled={Boolean(customer.archived_at)}
                    />
                    <td className="px-4 py-3">
                      <Link href={`/customers/${customer.id}`} className="font-semibold text-slate-900 hover:text-brand-700">
                        {customer.name || customer.customer_number}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        <span>{customer.customer_number}</span>
                        {customer.dealership_location ? <span>· {customer.dealership_location}</span> : null}
                        {customer.archived_at ? <Badge tone="slate">Archived</Badge> : null}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{customer.phone || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{customer.email || "—"}</td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-800">{customer.vehicle_count}</td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-800">{customer.open_title_count}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(customer.updated_at)}</td>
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
