"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { ChevronLeftIcon, ChevronRightIcon, PencilIcon, SearchIcon, TrashIcon, EyeIcon } from "./Icons";
import { StatusBadge } from "./StatusBadge";
import { STATE_CODES, TITLE_STATUSES } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import type { Vehicle, VehicleListResult } from "@/lib/vehicles";

type Filters = { search: string; status: string; state: string };

type Props = {
  initialData: VehicleListResult;
  initialFilters: Filters;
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

export function VehicleTable({ initialData, initialFilters }: Props) {
  const [data, setData] = useState<VehicleListResult>(initialData);
  const [search, setSearch] = useState(initialFilters.search);
  const [debouncedSearch, setDebouncedSearch] = useState(initialFilters.search);
  const [status, setStatus] = useState(initialFilters.status);
  const [state, setState] = useState(initialFilters.state);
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
  }, [debouncedSearch, status, state]);

  const load = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (status) params.set("status", status);
      if (state) params.set("state", state);
      if (targetPage > 1) params.set("page", String(targetPage));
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
    [debouncedSearch, status, state],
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
      const params = new URLSearchParams();
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (status) params.set("status", status);
      if (state) params.set("state", state);
      if (nextPage > 1) params.set("page", String(nextPage));
      const responseList = await fetch(`/api/vehicles?${params.toString()}`, { cache: "no-store" });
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

  return (
    <div className="mt-6 card overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by VIN, customer, or vehicle…"
            aria-label="Search vehicles"
            className="input pl-9"
          />
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            aria-label="Filter by status"
            className="input sm:w-[190px]"
          >
            <option value="">All statuses</option>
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
            className="input sm:w-[150px]"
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

      <div className={`overflow-x-auto transition-opacity ${loading ? "opacity-60" : "opacity-100"}`}>
        <table className="w-full min-w-[860px] table-fixed border-collapse text-left text-[13px]">
          <colgroup>
            <col className="w-[17%]" />
            <col className="w-[6%]" />
            <col className="w-[11%]" />
            <col className="w-[12%]" />
            <col className="w-[14%]" />
            <col className="w-[6%]" />
            <col className="w-[10%]" />
            <col className="w-[14%]" />
            <col className="w-[10%]" />
          </colgroup>
          <thead>
            <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <th scope="col" className="px-3 py-3 font-semibold">VIN</th>
              <th scope="col" className="px-3 py-3 font-semibold">Year</th>
              <th scope="col" className="px-3 py-3 font-semibold">Make</th>
              <th scope="col" className="px-3 py-3 font-semibold">Model</th>
              <th scope="col" className="px-3 py-3 font-semibold">Customer</th>
              <th scope="col" className="px-3 py-3 font-semibold">State</th>
              <th scope="col" className="px-3 py-3 font-semibold">Date Added</th>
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
                <td className="truncate px-3 py-3 text-slate-700" title={vehicle.customer_name}>
                  {vehicle.customer_name}
                </td>
                <td className="px-3 py-3 text-slate-600">{vehicle.state}</td>
                <td className="whitespace-nowrap px-3 py-3 text-[12px] text-slate-600">{formatDate(vehicle.date_added)}</td>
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
            {data.vehicles.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-16 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    {debouncedSearch || status || state ? "No vehicles match your filters." : "No vehicles yet."}
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    {debouncedSearch || status || state
                      ? "Try a different search or clear the filters."
                      : "Add your first title record to get started."}
                  </p>
                  {!debouncedSearch && !status && !state ? (
                    <Link href="/vehicles/new" className="btn-primary mt-4">
                      Add Vehicle
                    </Link>
                  ) : null}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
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
