"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PlusIcon, XIcon } from "./Icons";
import { Badge } from "./Badge";
import type { CustomerProfileVehicle } from "@/lib/customers";
import { TITLE_STATUSES, VEHICLE_STATUSES } from "@/lib/constants";
import { formatDate } from "@/lib/format";

type VehicleSearchOption = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  label: string;
  deal_number: string | null;
  customer_name: string | null;
  dealership_location: string | null;
};

export function CustomerVehiclesWorkspace({
  customerId,
  customerName,
  vehicles,
  canAssociate,
}: {
  customerId: string;
  customerName: string;
  vehicles: CustomerProfileVehicle[];
  canAssociate: boolean;
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [vehicleSearch, setVehicleSearch] = useState("");
  const [options, setOptions] = useState<VehicleSearchOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return vehicles;
    return vehicles.filter((vehicle) =>
      [String(vehicle.year), vehicle.make, vehicle.model, vehicle.vin, vehicle.deal_number, vehicle.dealership_location, VEHICLE_STATUSES.label(vehicle.status), vehicle.title_status ? TITLE_STATUSES.label(vehicle.title_status) : "No title record"]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  }, [vehicles, search]);

  async function searchVehicles() {
    setSearching(true);
    setError(null);
    try {
      const response = await fetch(`/api/vehicles?options=1&search=${encodeURIComponent(vehicleSearch.trim())}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { options?: VehicleSearchOption[]; error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to search vehicles.");
        setOptions([]);
        return;
      }
      setOptions(data.options ?? []);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSearching(false);
    }
  }

  async function associate(vehicleId: string) {
    setLinkingId(vehicleId);
    setError(null);
    try {
      const response = await fetch(`/api/customers/${customerId}/vehicles`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vehicle_id: vehicleId }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; alreadyLinked?: boolean };
      if (!response.ok) {
        setError(data.error ?? "Unable to associate the vehicle.");
        return;
      }
      setOpen(false);
      setOptions([]);
      setVehicleSearch("");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLinkingId(null);
    }
  }

  return (
    <section className="mt-5" aria-label="Vehicles" data-customer-vehicles-workspace>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Vehicles</h2>
          <p className="mt-1 text-sm text-slate-500">
            {vehicles.length} vehicle{vehicles.length === 1 ? "" : "s"} associated with this customer. Vehicle master records are reused and never duplicated.
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {canAssociate ? (
            <button
              type="button"
              className="btn-secondary flex-1 sm:flex-none"
              onClick={() => {
                setOpen(true);
                setError(null);
                if (options.length === 0) void searchVehicles();
              }}
              data-associate-vehicle
            >
              Associate Existing Vehicle
            </button>
          ) : null}
          <Link href={`/vehicles/new?customerId=${customerId}`} className="btn-primary flex-1 text-center sm:flex-none">
            <PlusIcon className="h-4 w-4" /> Add Vehicle
          </Link>
        </div>
      </div>

      {vehicles.length > 0 ? (
        <div className="card mt-4 p-3 sm:p-4">
          <label htmlFor="customer-vehicle-search" className="label">Search vehicles</label>
          <input
            id="customer-vehicle-search"
            className="input"
            placeholder="Year, make, model, VIN, deal number, dealership, status…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search.trim() ? (
            <p className="mt-2 text-xs text-slate-500">{filtered.length} of {vehicles.length} vehicles match.</p>
          ) : null}
        </div>
      ) : null}

      {vehicles.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No vehicles are associated with this customer yet.</div>
      ) : filtered.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No vehicles match this search.</div>
      ) : (
        <>
          <div className="mt-4 space-y-3 lg:hidden" data-customer-vehicle-cards>
            {filtered.map((vehicle) => (
              <article key={vehicle.id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/vehicles/${vehicle.id}`} className="inline-flex min-h-[44px] items-center text-base font-bold text-brand-700 hover:text-brand-600">
                      {vehicle.year} {vehicle.make} {vehicle.model}
                    </Link>
                    <p className="break-all font-mono text-xs text-slate-600">{vehicle.vin}</p>
                  </div>
                  {!vehicle.is_current_customer ? <Badge tone="slate">Historical</Badge> : null}
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Deal number</dt>
                    <dd className="mt-0.5 break-words font-medium text-slate-700">{vehicle.deal_number || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dealership</dt>
                    <dd className="mt-0.5 break-words text-slate-700">{vehicle.dealership_location || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Vehicle status</dt>
                    <dd className="mt-0.5"><Badge tone={VEHICLE_STATUSES.tone(vehicle.status)}>{VEHICLE_STATUSES.label(vehicle.status)}</Badge></dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title processing</dt>
                    <dd className="mt-0.5">
                      {vehicle.title_status ? <Badge tone={TITLE_STATUSES.tone(vehicle.title_status)}>{TITLE_STATUSES.label(vehicle.title_status)}</Badge> : <Badge tone="slate">No title record</Badge>}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Last updated</dt>
                    <dd className="mt-0.5 text-slate-600">{formatDate(vehicle.updated_at)}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href={`/vehicles/${vehicle.id}`} className="btn-secondary btn-sm">Open vehicle</Link>
                  <Link href={`/customers/${customerId}?tab=deals`} className="btn-secondary btn-sm">View deals</Link>
                  <Link href={`/vehicles/${vehicle.id}?tab=title-transactions`} className="btn-secondary btn-sm">Title transactions</Link>
                </div>
              </article>
            ))}
          </div>

          <div className="card mt-4 hidden overflow-hidden lg:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1050px] text-left text-sm" data-customer-vehicle-table>
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3 font-semibold">Year</th>
                    <th className="px-4 py-3 font-semibold">Make</th>
                    <th className="px-4 py-3 font-semibold">Model</th>
                    <th className="px-4 py-3 font-semibold">VIN</th>
                    <th className="px-4 py-3 font-semibold">Deal Number</th>
                    <th className="px-4 py-3 font-semibold">Dealership</th>
                    <th className="px-4 py-3 font-semibold">Vehicle Status</th>
                    <th className="px-4 py-3 font-semibold">Title Processing</th>
                    <th className="px-4 py-3 font-semibold">Last Updated</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((vehicle) => (
                    <tr key={vehicle.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-medium text-slate-700">{vehicle.year}</td>
                      <td className="px-4 py-3 text-slate-700">{vehicle.make}</td>
                      <td className="px-4 py-3">
                        <Link href={`/vehicles/${vehicle.id}`} className="font-semibold text-brand-700 hover:text-brand-600">{vehicle.model}</Link>
                        {!vehicle.is_current_customer ? <span className="ml-2"><Badge tone="slate">Historical</Badge></span> : null}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">{vehicle.vin}</td>
                      <td className="px-4 py-3 font-medium text-slate-700">{vehicle.deal_number || "—"}</td>
                      <td className="px-4 py-3 text-slate-600">{vehicle.dealership_location || "—"}</td>
                      <td className="px-4 py-3"><Badge tone={VEHICLE_STATUSES.tone(vehicle.status)}>{VEHICLE_STATUSES.label(vehicle.status)}</Badge></td>
                      <td className="px-4 py-3">
                        {vehicle.title_status ? <Badge tone={TITLE_STATUSES.tone(vehicle.title_status)}>{TITLE_STATUSES.label(vehicle.title_status)}</Badge> : <Badge tone="slate">No title record</Badge>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(vehicle.updated_at)}</td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1.5">
                          <Link href={`/vehicles/${vehicle.id}`} className="btn-secondary btn-sm">Open</Link>
                          <Link href={`/customers/${customerId}?tab=deals`} className="btn-secondary btn-sm">Deals</Link>
                          <Link href={`/vehicles/${vehicle.id}?tab=title-transactions`} className="btn-secondary btn-sm">Title</Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {open ? (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/50 px-3 py-6 sm:px-4 sm:py-8">
          <button type="button" aria-label="Close" className="fixed inset-0 cursor-default" onClick={() => setOpen(false)} />
          <div role="dialog" aria-modal="true" aria-label="Associate Existing Vehicle" className="relative my-auto w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-5" data-associate-vehicle-dialog>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Associate Existing Vehicle</h3>
                <p className="mt-1 text-xs text-slate-500">Search existing vehicles and link the master record to {customerName}. No duplicate vehicle is created.</p>
              </div>
              <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Close"><XIcon className="h-4 w-4" /></button>
            </div>
            <form
              className="mt-4 flex flex-col gap-2 sm:flex-row"
              onSubmit={(event) => {
                event.preventDefault();
                void searchVehicles();
              }}
            >
              <input className="input flex-1" value={vehicleSearch} onChange={(event) => setVehicleSearch(event.target.value)} placeholder="VIN, year, make, model or deal number…" aria-label="Search existing vehicles" autoFocus />
              <button type="submit" className="btn-secondary" disabled={searching}>{searching ? "Searching…" : "Search"}</button>
            </form>
            {error ? <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
            <ul className="mt-3 max-h-80 space-y-2 overflow-y-auto">
              {options.length === 0 && !searching ? (
                <li className="rounded-lg border border-slate-200 px-3 py-4 text-sm text-slate-500">No matching active vehicles found.</li>
              ) : null}
              {options.map((option) => (
                <li key={option.id} className="flex flex-col gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{option.label || `${option.year} ${option.make} ${option.model}`}</p>
                    <p className="break-all font-mono text-xs text-slate-500">{option.vin}{option.customer_name ? ` · Current customer: ${option.customer_name}` : " · Unassigned"}</p>
                  </div>
                  <button type="button" className="btn-primary btn-sm shrink-0" onClick={() => void associate(option.id)} disabled={linkingId === option.id}>
                    {linkingId === option.id ? "Associating…" : "Associate"}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </section>
  );
}
