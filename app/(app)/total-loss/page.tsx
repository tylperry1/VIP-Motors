import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from "@/components/Icons";
import { TotalLossStatusBadge } from "@/components/TotalLossStatusBadge";
import { TOTAL_LOSS_STATUSES } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/format";
import { listLocations } from "@/lib/locations";
import {
  getTotalLossCounts,
  getTotalLossInsuranceCompanies,
  listTotalLossCases,
} from "@/lib/total-loss";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Total Loss Tracker" };

type SearchParams = Promise<{
  status?: string;
  location?: string;
  insurance?: string;
  customer?: string;
  vin?: string;
  page?: string;
}>;

function money(value: string | null): string {
  if (value === null || value === "") return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(value));
}

export default async function TotalLossPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const filters = {
    status: params.status ?? "",
    locationId: params.location ?? "",
    insurance: params.insurance ?? "",
    customer: params.customer ?? "",
    vin: params.vin ?? "",
    page: Number(params.page ?? "1") || 1,
  };
  const [result, locations, insuranceCompanies, counts] = await Promise.all([
    listTotalLossCases(filters),
    listLocations(),
    getTotalLossInsuranceCompanies(),
    getTotalLossCounts(),
  ]);

  const hasFilters = Boolean(
    filters.status || filters.locationId || filters.insurance || filters.customer || filters.vin,
  );

  function pageHref(page: number): string {
    const query = new URLSearchParams();
    if (filters.status) query.set("status", filters.status);
    if (filters.locationId) query.set("location", filters.locationId);
    if (filters.insurance) query.set("insurance", filters.insurance);
    if (filters.customer) query.set("customer", filters.customer);
    if (filters.vin) query.set("vin", filters.vin);
    if (page > 1) query.set("page", String(page));
    const value = query.toString();
    return value ? `/total-loss?${value}` : "/total-loss";
  }

  const start = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const end = Math.min(result.page * result.pageSize, result.total);

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Total Loss Tracker</h1>
          <p className="mt-1 text-sm text-slate-500">
            Insurance claims, settlements, lienholder payoffs and title handoff in one place.
          </p>
          <p className="mt-1 text-xs font-medium text-slate-500">
            {counts.open} open case{counts.open === 1 ? "" : "s"} · {result.total} matching
          </p>
        </div>
        <Link href="/total-loss/new" className="btn-primary shrink-0 self-start">
          <PlusIcon className="h-4 w-4" />
          New Total Loss
        </Link>
      </div>

      <form action="/total-loss" method="get" className="card mt-5 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label htmlFor="status" className="label">
              Status
            </label>
            <select id="status" name="status" defaultValue={filters.status} className="input">
              <option value="">All statuses</option>
              {TOTAL_LOSS_STATUSES.map((status) => (
                <option key={status.value} value={status.value}>
                  {status.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="location" className="label">
              Dealership Location
            </label>
            <select id="location" name="location" defaultValue={filters.locationId} className="input">
              <option value="">All locations</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.location_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="insurance" className="label">
              Insurance Company
            </label>
            <input
              id="insurance"
              name="insurance"
              defaultValue={filters.insurance}
              className="input"
              list="insurance-companies"
              placeholder="All companies"
            />
            <datalist id="insurance-companies">
              {insuranceCompanies.map((company) => (
                <option key={company} value={company} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="customer" className="label">
              Customer
            </label>
            <input
              id="customer"
              name="customer"
              defaultValue={filters.customer}
              className="input"
              placeholder="Name, phone or email"
            />
          </div>
          <div>
            <label htmlFor="vin" className="label">
              VIN
            </label>
            <input
              id="vin"
              name="vin"
              defaultValue={filters.vin}
              className="input font-mono uppercase"
              placeholder="Full or partial VIN"
            />
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <Link href="/total-loss" className="text-xs font-semibold text-slate-500 hover:text-slate-700">
            Clear filters
          </Link>
          <button type="submit" className="btn-secondary">
            Apply Filters
          </button>
        </div>
      </form>

      <div className="card mt-5 overflow-hidden">
        <div className="divide-y divide-slate-100 md:hidden">
          {result.cases.map((totalLossCase) => (
            <Link key={totalLossCase.id} href={`/total-loss/${totalLossCase.id}`} className="block px-4 py-4 hover:bg-slate-50">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {totalLossCase.year} {totalLossCase.make} {totalLossCase.model}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-slate-600">{totalLossCase.customer_name}</p>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">{totalLossCase.vin}</p>
                </div>
                <TotalLossStatusBadge status={totalLossCase.status} />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div className="min-w-0">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Insurance</dt>
                  <dd className="truncate text-slate-700">{totalLossCase.insurance_company}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Location</dt>
                  <dd className="truncate text-slate-700">{totalLossCase.location_name}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Settlement</dt>
                  <dd className="text-slate-700">{money(totalLossCase.settlement_amount)}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payoff</dt>
                  <dd className="text-slate-700">{money(totalLossCase.loan_payoff_amount)}</dd>
                </div>
              </dl>
              {totalLossCase.next_follow_up_date ? (
                <p className="mt-2 text-xs font-medium text-amber-700">
                  Follow up {formatDate(totalLossCase.next_follow_up_date)}
                </p>
              ) : null}
            </Link>
          ))}
          {result.cases.length === 0 ? (
            <div className="px-4 py-16 text-center">
              <p className="text-sm font-medium text-slate-700">
                {hasFilters ? "No cases match your filters." : "No total-loss cases yet."}
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {hasFilters ? "Try different filters or clear them." : "Create a case to start tracking a claim."}
              </p>
              {!hasFilters ? (
                <Link href="/total-loss/new" className="btn-primary mt-4">
                  New Total Loss
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>

        {result.cases.length > 0 ? (
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1080px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <th scope="col" className="px-4 py-3 font-semibold">Customer / Vehicle</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Insurance / Claim</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Location</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Settlement</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Payoff</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Follow-Up</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {result.cases.map((totalLossCase) => (
                  <tr key={totalLossCase.id} className="bg-white transition-colors hover:bg-slate-50/80">
                    <td className="max-w-[250px] px-4 py-3">
                      <Link href={`/total-loss/${totalLossCase.id}`} className="block hover:text-brand-600">
                        <span className="block truncate font-semibold text-slate-900">
                          {totalLossCase.customer_name}
                        </span>
                        <span className="block truncate text-xs text-slate-600">
                          {totalLossCase.year} {totalLossCase.make} {totalLossCase.model}
                        </span>
                        <span className="block truncate font-mono text-[10px] text-slate-500">
                          {totalLossCase.vin}
                        </span>
                      </Link>
                    </td>
                    <td className="max-w-[190px] px-4 py-3">
                      <p className="truncate font-medium text-slate-800">{totalLossCase.insurance_company}</p>
                      <p className="truncate text-xs text-slate-500">{totalLossCase.claim_number ?? "No claim #"}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{totalLossCase.location_name}</td>
                    <td className="px-4 py-3">
                      <TotalLossStatusBadge status={totalLossCase.status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-700">
                      {money(totalLossCase.settlement_amount)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-700">
                      {money(totalLossCase.loan_payoff_amount)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                      {formatDate(totalLossCase.next_follow_up_date)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                      {formatDateTime(totalLossCase.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        <div className="flex flex-col gap-3 border-t border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-500">
            Showing {start}–{end} of {result.total}
          </p>
          <div className="flex items-center gap-1">
            {result.page > 1 ? (
              <Link href={pageHref(result.page - 1)} className="icon-button" aria-label="Previous page">
                <ChevronLeftIcon className="h-4 w-4" />
              </Link>
            ) : (
              <span className="icon-button pointer-events-none opacity-40" aria-hidden="true">
                <ChevronLeftIcon className="h-4 w-4" />
              </span>
            )}
            <span className="px-2 text-sm font-medium text-slate-600">
              Page {result.page} of {result.totalPages}
            </span>
            {result.page < result.totalPages ? (
              <Link href={pageHref(result.page + 1)} className="icon-button" aria-label="Next page">
                <ChevronRightIcon className="h-4 w-4" />
              </Link>
            ) : (
              <span className="icon-button pointer-events-none opacity-40" aria-hidden="true">
                <ChevronRightIcon className="h-4 w-4" />
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
