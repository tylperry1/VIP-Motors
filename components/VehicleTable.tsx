"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { ChevronLeftIcon, ChevronRightIcon, PencilIcon, SearchIcon, TrashIcon, EyeIcon } from "./Icons";
import { StatusBadge } from "./StatusBadge";
import { SALE_STATUSES, STATE_CODES, TITLE_STATUSES, saleStatusLabel } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import type { LocationOption } from "./VehicleForm";
import type { Vehicle, VehicleListResult } from "@/lib/vehicles";

type Filters = {
  search: string;
  status: string;
  state: string;
  location: string;
  saleStatus: string;
};

type Props = {
  initialData: VehicleListResult;
  initialFilters: Filters;
  locations: LocationOption[];
};

function pageWindow(current: number, total: number): (number | "gap")[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages = new Set<number>([1, total, current, current - 1, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((page) => pages.add(page));
  if (current >= total - 2) [total - 1, total - 2, total - 3].forEach((page) => pages.add(page));

  const sorted = [...pages].filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
  const result: (number | "gap")[] = [];
  sorted.forEach((page, index) => {
    if (index > 0 && page - (sorted[index - 1] as number) > 1) result.push("gap");
    result.push(page);
  });
  return result;
}

function SaleStatusBadge({ value }: { value: string }) {
  const sold = value === "sold";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
        sold
          ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
          : "bg-slate-100 text-slate-600 ring-slate-200"
      }`}
    >
      {saleStatusLabel(value)}
    </span>
  );
}

export function VehicleTable({ initialData, initialFilters, locations }: Props) {
  const [data, setData] = useState<VehicleListResult>(initialData);
  const [search, setSearch] = useState(initialFilters.search);
  const [debouncedSearch, setDebouncedSearch] = useState(initialFilters.search);
  const [status, setStatus] = useState(initialFilters.status);
  const [state, setState] = useState(initialFilters.state);
  const [location, setLocation] = useState(initialFilters.location);
  const [saleStatus, setSaleStatus] = useState(initialFilters.saleStatus);
  const [page, setPage] = useState(initialData.page);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Vehicle | null>(null);
  const [deleting, setDeleting] = useState(false);
  const isFirstRun = useRef(true);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, status, state, location, saleStatus]);

  const buildParams = useCallback(
    (targetPage: number) => {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (status) params.set("status", status);
      if (state) params.set("state", state);
      if (location) params.set("location", location);
      if (saleStatus) params.set("saleStatus", saleStatus);
      if (targetPage > 1) params.set("page", String(targetPage));
      return params;
    },
    [debouncedSearch, status, state, location, saleStatus],
  );

  const load = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      setError(null);
      const params = buildParams(targetPage);
      const queryString = params.toString();

      window.history.replaceState(null, "", queryString ? `/vehicles?${queryString}` : "/vehicles");

      try {
        const response = await fetch(`/api/vehicles?${queryString}`, { cache: "no-store" });
        if (response.status === 401) {
          window.location.href = "/login";
          return;
        }
        const payload = (await response.json()) as VehicleListResult & { error?: string };
        if (!response.ok) {
          setError(payload.error ?? "Unable to load vehicles.");
          return;
        }
        setData(payload);
        setPage(payload.page);
      } catch {
        setError("Network error. Please try again.");
      } finally {
        setLoading(false);
      }
    },
    [buildParams],
  );

  useEffect(() => {
    if (isFirstRun.current) {
      isFirstRun.current = false;
      return;
    }
    void load(1);
  }, [load]);

  useEffect(() => {
    if (isFirstRun.current) return;
    if (page === data.page && page === 1) return;
    if (page !== data.page) void load(page);
  }, [page, data.page, load]);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/vehicles/${pendingDelete.id}`, { method: "DELETE" });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setError(payload.error ?? "Unable to delete the vehicle.");
        return;
      }
      setPendingDelete(null);
      const nextPage = data.vehicles.length === 1 && page > 1 ? page - 1 : page;
      const responseList = await fetch(`/api/vehicles?${buildParams(nextPage).toString()}`, { cache: "no-store" });
      if (responseList.ok) {
        const payload = (await responseList.json()) as VehicleListResult;
        setData(payload);
        setPage(payload.page);
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  const start = data.total === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
  const end = Math.min(data.page * data.pageSize, data.total);
  const hasFilters = Boolean(debouncedSearch || status || state || location || saleStatus);

  return (
    <div className="mt-6 card overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-slate-200 p-4">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by VIN, customer, vehicle, title number or location…"
            aria-label="Search vehicles"
            className="input pl-9"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          <select
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            aria-label="Filter by dealership location"
            className="input"
          >
            <option value="">All locations</option>
            {locations.map((option) => (
              <option key={option.id} value={option.id}>
                {option.location_name}
              </option>
            ))}
          </select>
          <select
            value={saleStatus}
            onChange={(event) => setSaleStatus(event.target.value)}
            aria-label="Filter by sale status"
            className="input"
          >
            <option value="">All sale statuses</option>
            {SALE_STATUSES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            aria-label="Filter by title status"
            className="input"
          >
            <option value="">All title statuses</option>
            {TITLE_STATUSES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            value={state}
            onChange={(event) => setState(event.target.value)}
            aria-label="Filter by state"
            className="input"
          >
            <option value="">All states</option>
            {STATE_CODES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error ? (
        <div role="alert" className="border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <div className={`transition-opacity ${loading ? "opacity-60" : "opacity-100"}`}>
        {/* Phones get one card per vehicle; the 11-column table only fits with horizontal scrolling. */}
        <div className="divide-y divide-slate-100 md:hidden">
          {data.vehicles.map((vehicle) => (
            <div key={vehicle.id} className="px-4 py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link
                    href={`/vehicles/${vehicle.id}`}
                    className="block truncate text-sm font-semibold text-slate-900 hover:text-brand-600"
                  >
                    {vehicle.year} {vehicle.make} {vehicle.model}
                  </Link>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">{vehicle.vin}</p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Link
                    href={`/vehicles/${vehicle.id}`}
                    className="icon-button h-9 w-9"
                    aria-label={`View ${vehicle.year} ${vehicle.make} ${vehicle.model}`}
                    title="View"
                  >
                    <EyeIcon className="h-4 w-4" />
                  </Link>
                  <Link
                    href={`/vehicles/${vehicle.id}/edit`}
                    className="icon-button h-9 w-9"
                    aria-label={`Edit ${vehicle.year} ${vehicle.make} ${vehicle.model}`}
                    title="Edit"
                  >
                    <PencilIcon className="h-4 w-4" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setPendingDelete(vehicle)}
                    className="icon-button h-9 w-9 hover:bg-red-50 hover:text-red-600"
                    aria-label={`Delete ${vehicle.year} ${vehicle.make} ${vehicle.model}`}
                    title="Delete"
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div className="min-w-0">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer</dt>
                  <dd className="truncate text-slate-700">{vehicle.customer_name ?? "—"}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Location</dt>
                  <dd className="truncate text-slate-700">{vehicle.location_name}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Added</dt>
                  <dd className="text-slate-700">{formatDate(vehicle.date_added)}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">State</dt>
                  <dd className="text-slate-700">{vehicle.state}</dd>
                </div>
              </dl>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <StatusBadge status={vehicle.status} />
                <SaleStatusBadge value={vehicle.sale_status} />
              </div>
            </div>
          ))}
        </div>

        {data.vehicles.length === 0 ? (
          <div className="px-4 py-16 text-center">
            <p className="text-sm font-medium text-slate-700">
              {hasFilters ? "No vehicles match your filters." : "No vehicles yet."}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {hasFilters
                ? "Try a different search or clear the filters."
                : "Add your first title record to get started."}
            </p>
            {!hasFilters ? (
              <Link href="/vehicles/new" className="btn-primary mt-4">
                Add Vehicle
              </Link>
            ) : null}
          </div>
        ) : (
        <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[1080px] table-fixed border-collapse text-left text-[13px]">
          <colgroup>
            <col className="w-[14%]" />
            <col className="w-[5%]" />
            <col className="w-[9%]" />
            <col className="w-[10%]" />
            <col className="w-[10%]" />
            <col className="w-[12%]" />
            <col className="w-[5%]" />
            <col className="w-[8%]" />
            <col className="w-[8%]" />
            <col className="w-[10%]" />
            <col className="w-[9%]" />
          </colgroup>
          <thead>
            <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <th scope="col" className="px-3 py-3 font-semibold">VIN</th>
              <th scope="col" className="px-3 py-3 font-semibold">Year</th>
              <th scope="col" className="px-3 py-3 font-semibold">Make</th>
              <th scope="col" className="px-3 py-3 font-semibold">Model</th>
              <th scope="col" className="px-3 py-3 font-semibold">Customer</th>
              <th scope="col" className="px-3 py-3 font-semibold">Location</th>
              <th scope="col" className="px-3 py-3 font-semibold">State</th>
              <th scope="col" className="px-3 py-3 font-semibold">Date Added</th>
              <th scope="col" className="px-3 py-3 font-semibold">Sale</th>
              <th scope="col" className="px-3 py-3 font-semibold">Status</th>
              <th scope="col" className="px-3 py-3 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.vehicles.map((vehicle) => (
              <tr key={vehicle.id} className="bg-white transition-colors hover:bg-slate-50/80">
                <td className="px-3 py-3">
                  <Link
                    href={`/vehicles/${vehicle.id}`}
                    title={vehicle.vin}
                    className="block truncate font-mono text-[11px] font-medium text-slate-700 hover:text-brand-600"
                  >
                    {vehicle.vin}
                  </Link>
                </td>
                <td className="px-3 py-3 text-slate-600">{vehicle.year}</td>
                <td className="truncate px-3 py-3 text-slate-700" title={vehicle.make}>
                  {vehicle.make}
                </td>
                <td className="truncate px-3 py-3 text-slate-700" title={vehicle.model}>
                  {vehicle.model}
                </td>
                <td className="truncate px-3 py-3 text-slate-700" title={vehicle.customer_name ?? ""}>
                  {vehicle.customer_name ?? ""}
                </td>
                <td className="truncate px-3 py-3 text-slate-700" title={vehicle.location_name}>
                  {vehicle.location_name}
                </td>
                <td className="px-3 py-3 text-slate-600">{vehicle.state}</td>
                <td className="whitespace-nowrap px-3 py-3 text-[12px] text-slate-600">{formatDate(vehicle.date_added)}</td>
                <td className="px-3 py-3">
                  <SaleStatusBadge value={vehicle.sale_status} />
                </td>
                <td className="px-3 py-3">
                  <StatusBadge status={vehicle.status} />
                </td>
                <td className="px-3 py-3">
                  <div className="flex items-center justify-end gap-0.5">
                    <Link
                      href={`/vehicles/${vehicle.id}`}
                      className="icon-button h-7 w-7"
                      aria-label="View vehicle"
                      title="View"
                    >
                      <EyeIcon className="h-3.5 w-3.5" />
                    </Link>
                    <Link
                      href={`/vehicles/${vehicle.id}/edit`}
                      className="icon-button h-7 w-7"
                      aria-label="Edit vehicle"
                      title="Edit"
                    >
                      <PencilIcon className="h-3.5 w-3.5" />
                    </Link>
                    <button
                      type="button"
                      onClick={() => setPendingDelete(vehicle)}
                      className="icon-button h-7 w-7 hover:bg-red-50 hover:text-red-600"
                      aria-label="Delete vehicle"
                      title="Delete"
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-slate-500">
          Showing {start}–{end} of {data.total}
        </p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="icon-button"
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            disabled={data.page <= 1 || loading}
            aria-label="Previous page"
          >
            <ChevronLeftIcon className="h-4 w-4" />
          </button>
          {pageWindow(data.page, data.totalPages).map((entry, index) =>
            entry === "gap" ? (
              <span key={`gap-${index}`} className="px-1 text-sm text-slate-400">
                …
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                onClick={() => setPage(entry)}
                disabled={loading}
                aria-current={entry === data.page ? "page" : undefined}
                className={`inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-sm font-medium transition-colors ${
                  entry === data.page
                    ? "bg-brand-600 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {entry}
              </button>
            ),
          )}
          <button
            type="button"
            className="icon-button"
            onClick={() => setPage((current) => Math.min(data.totalPages, current + 1))}
            disabled={data.page >= data.totalPages || loading}
            aria-label="Next page"
          >
            <ChevronRightIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete vehicle?"
        description={
          pendingDelete
            ? `This permanently deletes the ${pendingDelete.year} ${pendingDelete.make} ${pendingDelete.model} (VIN ${pendingDelete.vin}), its documents and its status history. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete Vehicle"
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
