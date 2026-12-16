import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { PlusIcon, SearchIcon } from "@/components/Icons";
import { requirePageUser } from "@/lib/auth";
import {
  TITLE_HOLDERS,
  TITLE_STATUSES,
  VEHICLE_STATUSES,
} from "@/lib/constants";
import { formatDate } from "@/lib/format";
import { listVehicles } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Vehicles & Titles" };

type SearchParams = Promise<{
  search?: string;
  status?: string;
  holder?: string;
  titleStatus?: string;
  location?: string;
  page?: string;
}>;

export default async function VehiclesPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser();
  const params = await searchParams;
  const filters = {
    search: params.search ?? "",
    status: params.status ?? "",
    holder: params.holder ?? "",
    titleStatus: params.titleStatus ?? "",
    location: params.location ?? "",
    page: Number(params.page ?? "1") || 1,
  };
  const result = await listVehicles(filters);

  function pageHref(page: number) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...params, page: String(page) })) {
      if (value) query.set(key, value);
    }
    return `/vehicles?${query.toString()}`;
  }

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Vehicles &amp; Titles</h1>
          <p className="mt-1 text-sm text-slate-500">
            {result.total} vehicle{result.total === 1 ? "" : "s"} tracked · vehicle location and title location are
            tracked separately.
          </p>
        </div>
        <Link href="/vehicles/new" className="btn-primary self-start">
          <PlusIcon className="h-4 w-4" /> Add Vehicle
        </Link>
      </div>

      <form method="get" className="card mt-5 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <label htmlFor="search" className="label">Search</label>
          <SearchIcon className="pointer-events-none absolute left-3 top-[38px] h-4 w-4 text-slate-400" />
          <input
            id="search"
            name="search"
            defaultValue={filters.search}
            className="input pl-9"
            placeholder="VIN, vehicle, customer, deal, title #…"
          />
        </div>
        <div>
          <label htmlFor="status" className="label">Vehicle status</label>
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
          <label htmlFor="titleStatus" className="label">Title status</label>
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
          <label htmlFor="holder" className="label">Title holder</label>
          <select id="holder" name="holder" defaultValue={filters.holder} className="input">
            <option value="">All</option>
            {TITLE_HOLDERS.map((holder) => (
              <option key={holder} value={holder}>
                {holder}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="location" className="label">Location</label>
          <input
            id="location"
            name="location"
            defaultValue={filters.location}
            className="input"
            placeholder="Vehicle or title location"
          />
        </div>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-6">
          <button type="submit" className="btn-primary">Filter</button>
          <Link href="/vehicles" className="btn-secondary">Clear</Link>
        </div>
      </form>

      <div className="card mt-5 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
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
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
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
                    <td className="px-4 py-3">
                      <Link href={`/vehicles/${vehicle.id}`} className="font-semibold text-slate-900 hover:text-brand-700">
                        {vehicle.year} {vehicle.make} {vehicle.model}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {[vehicle.trim, vehicle.body_style, vehicle.deal_number ? `Deal ${vehicle.deal_number}` : null]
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
                      <Badge tone={TITLE_STATUSES.tone(vehicle.title_status)}>
                        {TITLE_STATUSES.label(vehicle.title_status)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(vehicle.created_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {result.totalPages > 1 ? (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm">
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
    </div>
  );
}
