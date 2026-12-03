"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  PencilIcon,
  SearchIcon,
  TrashIcon,
  EyeIcon,
} from "./Icons";
import { StatusBadge } from "./StatusBadge";
import { STATE_CODES, TITLE_STATUSES } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import type { LocationOption } from "./VehicleForm";
import type { Vehicle, VehicleListResult, VehicleSort } from "@/lib/vehicles";

type Filters = {
  search: string;
  status: string;
  state: string;
  location: string;
  bmvState: string;
  purchaseFrom: string;
  purchaseTo: string;
  sort: string;
  dir: string;
};

type Props = {
  initialData: VehicleListResult;
  initialFilters: Filters;
  locations: LocationOption[];
  titleQueue?: boolean;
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

export function VehicleTable({ initialData, initialFilters, locations, titleQueue = false }: Props) {
  const [data, setData] = useState<VehicleListResult>(initialData);
  const [search, setSearch] = useState(initialFilters.search);
  const [debouncedSearch, setDebouncedSearch] = useState(initialFilters.search);
  const [status, setStatus] = useState(initialFilters.status);
  const [state, setState] = useState(initialFilters.state);
  const [location, setLocation] = useState(initialFilters.location);
  const [bmvState, setBmvState] = useState(initialFilters.bmvState);
  const [purchaseFrom, setPurchaseFrom] = useState(initialFilters.purchaseFrom);
  const [purchaseTo, setPurchaseTo] = useState(initialFilters.purchaseTo);
  const [sort, setSort] = useState(initialFilters.sort || "date_added");
  const [dir, setDir] = useState(initialFilters.dir || "desc");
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
  }, [debouncedSearch, status, state, location, bmvState, purchaseFrom, purchaseTo, sort, dir]);

  const buildParams = useCallback(
    (targetPage: number) => {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (status) params.set("status", status);
      if (state) params.set("state", state);
      if (location) params.set("location", location);
      if (bmvState) params.set("bmvState", bmvState);
      if (purchaseFrom) params.set("purchaseFrom", purchaseFrom);
      if (purchaseTo) params.set("purchaseTo", purchaseTo);
      if (sort && sort !== "date_added") params.set("sort", sort);
      if (dir === "asc") params.set("dir", dir);
      if (targetPage > 1) params.set("page", String(targetPage));
      if (titleQueue) params.set("view", "title");
      return params;
    },
    [debouncedSearch, status, state, location, bmvState, purchaseFrom, purchaseTo, sort, dir, titleQueue],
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
          setError(payload.error ?? "Unable to load titles.");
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
        setError(payload.error ?? "Unable to delete the title record.");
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

  function toggleSort(column: VehicleSort) {
    if (sort === column) {
      setDir((current) => (current === "asc" ? "desc" : "asc"));
    } else {
      setSort(column);
      setDir("asc");
    }
  }

  function clearFilters() {
    setSearch("");
    setStatus("");
    setState("");
    setLocation("");
    setBmvState("");
    setPurchaseFrom("");
    setPurchaseTo("");
  }

  const start = data.total === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
  const end = Math.min(data.page * data.pageSize, data.total);
  const hasFilters = Boolean(
    debouncedSearch || status || state || location || bmvState || purchaseFrom || purchaseTo,
  );

  function SortHeader({ column, label, className = "" }: { column: VehicleSort; label: string; className?: string }) {
    const active = sort === column;
    return (
      <th scope="col" className={`px-3 py-3 font-semibold ${className}`}>
        <button
          type="button"
          onClick={() => toggleSort(column)}
          className={`inline-flex items-center gap-1 hover:text-slate-900 ${active ? "text-slate-900" : ""}`}
          title={`Sort by ${label}`}
        >
          {label}
          <span aria-hidden="true" className={active ? "" : "text-slate-300"}>
            {active ? (dir === "asc" ? "▲" : "▼") : "↕"}
          </span>
        </button>
      </th>
    );
  }

  return (
    <div className="mt-6 card overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-slate-200 p-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search VIN, deal #, customer, phone, vehicle, BMV state or notes…"
              aria-label="Search title records"
              className="input pl-9"
            />
          </div>
          <a
            href={`/api/export/vehicles?${buildParams(1).toString()}`}
            className="btn-secondary shrink-0"
            title="Export these title records to Excel"
          >
            <DownloadIcon className="h-4 w-4" />
            Export Excel
          </a>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-6">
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
            value={state}
            onChange={(event) => setState(event.target.value)}
            aria-label="Filter by customer state"
            className="input"
          >
            <option value="">All customer states</option>
            {STATE_CODES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
          <select
            value={bmvState}
            onChange={(event) => setBmvState(event.target.value)}
            aria-label="Filter by BMV state"
            className="input"
          >
            <option value="">All BMV states</option>
            {STATE_CODES.map((code) => (
              <option key={code} value={code}>
                {code}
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
            <optgroup label="Title statuses">
              {TITLE_STATUSES.filter((option) => !option.legacy).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Legacy statuses">
              {TITLE_STATUSES.filter((option) => option.legacy).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          </select>
          <div>
            <label htmlFor="purchase-from" className="mb-1 block text-[11px] font-semibold text-slate-500">
              Purchase from
            </label>
            <input
              id="purchase-from"
              type="date"
              value={purchaseFrom}
              onChange={(event) => setPurchaseFrom(event.target.value)}
              className="input"
              title="Purchase date from"
            />
          </div>
          <div>
            <label htmlFor="purchase-to" className="mb-1 block text-[11px] font-semibold text-slate-500">
              Purchase to
            </label>
            <input
              id="purchase-to"
              type="date"
              value={purchaseTo}
              onChange={(event) => setPurchaseTo(event.target.value)}
              className="input"
              title="Purchase date to"
            />
          </div>
        </div>
        {hasFilters ? (
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500">
              Filters: purchase date range {purchaseFrom || "any"} – {purchaseTo || "any"}
            </p>
            <button type="button" onClick={clearFilters} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
              Clear filters
            </button>
          </div>
        ) : null}
      </div>

      {error ? (
        <div role="alert" className="border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <div className={`transition-opacity ${loading ? "opacity-60" : "opacity-100"}`}>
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
                  <p className="mt-0.5 truncate text-xs text-slate-600">
                    {vehicle.customer_id ? (
                      <Link href={`/customers/${vehicle.customer_id}`} className="font-medium text-brand-700 hover:text-brand-800">
                        {vehicle.customer_name ?? "Customer"}
                      </Link>
                    ) : (
                      vehicle.customer_name ?? "No customer"
                    )}{" "}
                    · Deal {vehicle.deal_number ?? "—"}
                  </p>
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
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Phone</dt>
                  <dd className="truncate text-slate-700">{vehicle.customer_phone ?? "—"}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Location</dt>
                  <dd className="truncate text-slate-700">{vehicle.location_name}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer state</dt>
                  <dd className="text-slate-700">{vehicle.state}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">BMV state</dt>
                  <dd className="text-slate-700">{vehicle.bmv_state ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Purchased</dt>
                  <dd className="text-slate-700">{formatDate(vehicle.purchase_date)}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Complete by</dt>
                  <dd className="text-slate-700">{formatDate(vehicle.complete_by)}</dd>
                </div>
              </dl>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <StatusBadge status={vehicle.status} />
                {vehicle.needs_review ? (
                  <span className="rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                    Needs review
                  </span>
                ) : null}
              </div>
            </div>
          ))}
        </div>

        {data.vehicles.length === 0 ? (
          <div className="px-4 py-16 text-center">
            <p className="text-sm font-medium text-slate-700">
              {hasFilters ? "No titles match your filters." : "No title records yet."}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {hasFilters ? "Try a different search or clear the filters." : "Add a newly sold vehicle to get started."}
            </p>
            {!hasFilters ? (
              <Link href="/vehicles/new" className="btn-primary mt-4">
                New Title
              </Link>
            ) : null}
          </div>
        ) : (
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1680px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <SortHeader column="deal_number" label="Deal #" />
                  <SortHeader column="customer_name" label="Customer" />
                  <th scope="col" className="px-3 py-3 font-semibold">Phone</th>
                  <SortHeader column="year" label="Vehicle" />
                  <SortHeader column="vin" label="VIN" />
                  <th scope="col" className="px-3 py-3 font-semibold">Cust. State</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Location</th>
                  <th scope="col" className="px-3 py-3 font-semibold">BMV</th>
                  <SortHeader column="status" label="Status" />
                  <SortHeader column="purchase_date" label="Purchase" />
                  <SortHeader column="complete_by" label="Complete By" />
                  <th scope="col" className="px-3 py-3 font-semibold">Contact</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Paid Via</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Notes</th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.vehicles.map((vehicle) => (
                  <tr key={vehicle.id} className="bg-white transition-colors hover:bg-slate-50/80">
                    <td className="whitespace-nowrap px-3 py-3 text-slate-700">{vehicle.deal_number ?? "—"}</td>
                    <td className="max-w-[180px] truncate px-3 py-3 font-medium text-slate-800" title={vehicle.customer_name ?? ""}>
                      <Link
                        href={vehicle.customer_id ? `/customers/${vehicle.customer_id}` : `/vehicles/${vehicle.id}`}
                        className="hover:text-brand-600"
                      >
                        {vehicle.customer_name ?? "—"}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-slate-600">{vehicle.customer_phone ?? "—"}</td>
                    <td className="max-w-[170px] truncate px-3 py-3 text-slate-700" title={`${vehicle.year} ${vehicle.make} ${vehicle.model}`}>
                      {vehicle.year} {vehicle.make} {vehicle.model}
                    </td>
                    <td className="px-3 py-3">
                      <Link
                        href={`/vehicles/${vehicle.id}`}
                        title={vehicle.vin}
                        className="block max-w-[150px] truncate font-mono text-[11px] font-medium text-slate-700 hover:text-brand-600"
                      >
                        {vehicle.vin}
                      </Link>
                    </td>
                    <td className="px-3 py-3 text-slate-600">{vehicle.state}</td>
                    <td className="max-w-[150px] truncate px-3 py-3 text-slate-700" title={vehicle.location_name}>
                      {vehicle.location_name}
                    </td>
                    <td className="px-3 py-3 text-slate-600">{vehicle.bmv_state ?? "—"}</td>
                    <td className="px-3 py-3">
                      <StatusBadge status={vehicle.status} />
                      {vehicle.needs_review ? (
                        <p className="mt-1 text-[10px] font-semibold text-amber-700">Needs review</p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-[12px] text-slate-600">
                      {formatDate(vehicle.purchase_date)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-[12px] text-slate-600">
                      {formatDate(vehicle.complete_by)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-[12px] text-slate-600">
                      {formatDate(vehicle.contact_date)}
                    </td>
                    <td className="max-w-[110px] truncate px-3 py-3 text-slate-600" title={vehicle.paid_via ?? ""}>
                      {vehicle.paid_via ?? "—"}
                    </td>
                    <td className="max-w-[180px] truncate px-3 py-3 text-slate-500" title={vehicle.notes ?? ""}>
                      {vehicle.notes ?? "—"}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center justify-end gap-0.5">
                        <Link
                          href={`/vehicles/${vehicle.id}`}
                          className="icon-button h-7 w-7"
                          aria-label="View title record"
                          title="View"
                        >
                          <EyeIcon className="h-3.5 w-3.5" />
                        </Link>
                        <Link
                          href={`/vehicles/${vehicle.id}/edit`}
                          className="icon-button h-7 w-7"
                          aria-label="Edit title record"
                          title="Edit"
                        >
                          <PencilIcon className="h-3.5 w-3.5" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => setPendingDelete(vehicle)}
                          className="icon-button h-7 w-7 hover:bg-red-50 hover:text-red-600"
                          aria-label="Delete title record"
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
                  entry === data.page ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100"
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
        title="Delete title record?"
        description={
          pendingDelete
            ? `This permanently deletes the ${pendingDelete.year} ${pendingDelete.make} ${pendingDelete.model} (VIN ${pendingDelete.vin}), its documents, Titles Out information and status history. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete Title Record"
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
