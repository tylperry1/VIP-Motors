import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon, SearchIcon, UserIcon } from "@/components/Icons";
import { customerDisplayName, listCustomers } from "@/lib/customers";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customers" };

type SearchParams = Promise<{ search?: string; page?: string }>;

export default async function CustomersPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const search = params.search ?? "";
  const page = Number(params.page ?? "1") || 1;
  const result = await listCustomers({ search, page, pageSize: 25 });

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Customers</h1>
          <p className="mt-1 text-sm text-slate-500">
            One customer record for every vehicle, deal, title, total-loss case, document and expense.
          </p>
        </div>
        <Link href="/customers/new" className="btn-primary shrink-0 self-start">
          <PlusIcon className="h-4 w-4" />
          Add Customer
        </Link>
      </div>

      <form method="get" className="mt-6 card flex flex-col gap-2 p-3 sm:flex-row">
        <div className="relative flex-1">
          <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            type="search"
            name="search"
            defaultValue={search}
            placeholder="Search name, phone, email, customer ID or city…"
            className="input pl-9"
            aria-label="Search customers"
          />
        </div>
        <button type="submit" className="btn-secondary sm:px-5">
          Search
        </button>
        {search ? (
          <Link href="/customers" className="btn-secondary justify-center">
            Clear
          </Link>
        ) : null}
      </form>

      <div className="mt-4 card overflow-hidden">
        <div className="hidden grid-cols-[2fr_1fr_1fr_90px_90px] gap-4 border-b border-slate-200 bg-slate-50 px-5 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500 md:grid">
          <span>Customer</span>
          <span>Contact</span>
          <span>Location</span>
          <span className="text-right">Vehicles</span>
          <span className="text-right">Open titles</span>
        </div>
        <ul className="divide-y divide-slate-100">
          {result.customers.map((customer) => (
            <li key={customer.id}>
              <Link
                href={`/customers/${customer.id}`}
                className="grid grid-cols-1 gap-2 px-5 py-4 transition-colors hover:bg-slate-50/80 md:grid-cols-[2fr_1fr_1fr_90px_90px] md:items-center md:gap-4"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-navy-800 text-white">
                    <UserIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {customerDisplayName(customer) || "Unnamed customer"}
                    </p>
                    <p className="text-xs text-slate-500">
                      {customer.customer_number}
                      {customer.needs_review ? " · Needs review" : ""}
                    </p>
                  </div>
                </div>
                <div className="min-w-0 text-sm text-slate-600">
                  <p className="truncate">{customer.phone ?? "No phone"}</p>
                  <p className="truncate text-xs text-slate-500">{customer.email ?? "No email"}</p>
                </div>
                <div className="text-sm text-slate-600">
                  {[customer.city, customer.state].filter(Boolean).join(", ") || "—"}
                </div>
                <div className="text-sm font-semibold text-slate-800 md:text-right">
                  {customer.vehicle_count ?? 0}
                </div>
                <div className="text-sm font-semibold text-slate-800 md:text-right">
                  {customer.open_title_count ?? 0}
                </div>
              </Link>
            </li>
          ))}
          {result.customers.length === 0 ? (
            <li className="px-5 py-16 text-center">
              <p className="text-sm font-medium text-slate-700">
                {search ? "No customers match your search." : "No customers yet."}
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {search ? "Try a different name, phone or email." : "Add the first customer to start connecting records."}
              </p>
              {!search ? (
                <Link href="/customers/new" className="btn-primary mt-4">
                  Add Customer
                </Link>
              ) : null}
            </li>
          ) : null}
        </ul>
      </div>

      <div className="mt-4 flex items-center justify-between text-sm text-slate-500">
        <p>
          Showing {result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1}–
          {Math.min(result.page * result.pageSize, result.total)} of {result.total}
        </p>
        <div className="flex gap-2">
          {result.page > 1 ? (
            <Link
              href={`/customers?${new URLSearchParams({ ...(search ? { search } : {}), page: String(result.page - 1) }).toString()}`}
              className="btn-secondary px-3 py-1.5 text-xs"
            >
              Previous
            </Link>
          ) : null}
          {result.page < result.totalPages ? (
            <Link
              href={`/customers?${new URLSearchParams({ ...(search ? { search } : {}), page: String(result.page + 1) }).toString()}`}
              className="btn-secondary px-3 py-1.5 text-xs"
            >
              Next
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
