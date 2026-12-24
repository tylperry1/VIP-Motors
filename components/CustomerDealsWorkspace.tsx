"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PencilIcon, PlusIcon, TrashIcon, XIcon } from "./Icons";
import type { CustomerDealNumber } from "@/lib/customers";
import { formatDate } from "@/lib/format";
import { TITLE_TRANSACTION_TYPES } from "@/lib/constants";
import type { LocationOption } from "./LocationSelect";

export type DealVehicleOption = { id: string; label: string; vin: string };
export type DealTitleTransactionOption = {
  id: string;
  vehicle_id: string;
  transaction_type: string;
  transaction_date: string;
  processing_status: string | null;
  label: string;
};

type DealDraft = {
  deal_number: string;
  dealership_location_id: string;
  deal_date: string;
  vehicle_id: string;
  title_transaction_id: string;
  notes: string;
};

const EMPTY_DRAFT: DealDraft = {
  deal_number: "",
  dealership_location_id: "",
  deal_date: "",
  vehicle_id: "",
  title_transaction_id: "",
  notes: "",
};

function sortDeals(rows: CustomerDealNumber[]): CustomerDealNumber[] {
  return [...rows].sort((a, b) => {
    const dateA = a.deal_date ?? "";
    const dateB = b.deal_date ?? "";
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return b.created_at.localeCompare(a.created_at);
  });
}

function titleStatusLabel(type: string | null, status: string | null): string {
  if (!type) return status ? TITLE_TRANSACTION_TYPES.label(status) : "—";
  return `${TITLE_TRANSACTION_TYPES.label(type)}${status ? ` · ${TITLE_TRANSACTION_TYPES.label(status)}` : ""}`;
}

export function CustomerDealsWorkspace({
  customerId,
  initialDeals,
  locations,
  vehicles,
  titleTransactions,
  canEdit,
  defaultOpen = false,
}: {
  customerId: string;
  initialDeals: CustomerDealNumber[];
  locations: LocationOption[];
  vehicles: DealVehicleOption[];
  titleTransactions: DealTitleTransactionOption[];
  canEdit: boolean;
  defaultOpen?: boolean;
}) {
  const router = useRouter();
  const [deals, setDeals] = useState<CustomerDealNumber[]>(() => sortDeals(initialDeals));
  const [search, setSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [open, setOpen] = useState(defaultOpen && canEdit);
  const [editing, setEditing] = useState<CustomerDealNumber | null>(null);
  const [draft, setDraft] = useState<DealDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    setDeals(sortDeals(initialDeals));
  }, [initialDeals]);

  useEffect(() => {
    if (defaultOpen && canEdit) {
      setEditing(null);
      setDraft(EMPTY_DRAFT);
      setOpen(true);
    }
  }, [defaultOpen, canEdit]);

  const locationOptions = locations.filter((location) => Boolean(location.id) && location.active !== false);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return deals.filter((deal) => {
      if (locationFilter && deal.dealership_location_id !== locationFilter) return false;
      if (dateFrom && (!deal.deal_date || deal.deal_date < dateFrom)) return false;
      if (dateTo && (!deal.deal_date || deal.deal_date > dateTo)) return false;
      if (!term) return true;
      return [deal.deal_number, deal.dealership_location, deal.deal_date, deal.vehicle_label, deal.vin, titleStatusLabel(deal.title_transaction_type, deal.title_processing_status), deal.notes]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [deals, search, locationFilter, dateFrom, dateTo]);

  function openAdd() {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  function openEdit(deal: CustomerDealNumber) {
    setEditing(deal);
    setDraft({
      deal_number: deal.deal_number,
      dealership_location_id: deal.dealership_location_id ?? "",
      deal_date: deal.deal_date ?? "",
      vehicle_id: deal.vehicle_id ?? "",
      title_transaction_id: deal.title_transaction_id ?? "",
      notes: deal.notes ?? "",
    });
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  function clearNewDealUrl() {
    if (defaultOpen) router.replace(`/customers/${customerId}?tab=deals`, { scroll: false });
  }

  function closeModal() {
    if (saving) return;
    setOpen(false);
    setEditing(null);
    setError(null);
    setFieldErrors({});
    clearNewDealUrl();
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const url = editing
        ? `/api/customers/${customerId}/deal-numbers/${editing.id}`
        : `/api/customers/${customerId}/deal-numbers`;
      const response = await fetch(url, {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = (await response.json().catch(() => ({}))) as {
        dealNumber?: CustomerDealNumber;
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.dealNumber) {
        setError(data.error ?? "Unable to save the deal number.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      const saved = data.dealNumber;
      setDeals((current) =>
        sortDeals(
          editing
            ? current.map((item) => (item.id === saved.id ? saved : item))
            : [...current.filter((item) => item.id !== saved.id), saved],
        ),
      );
      setOpen(false);
      setEditing(null);
      clearNewDealUrl();
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(deal: CustomerDealNumber) {
    const label = `${deal.deal_number}${deal.dealership_location ? ` (${deal.dealership_location})` : ""}`;
    if (!window.confirm(`Remove deal number ${label} from this customer? This only removes the deal number entry.`)) return;
    setRemovingId(deal.id);
    setError(null);
    try {
      const response = await fetch(`/api/customers/${customerId}/deal-numbers/${deal.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to remove the deal number.");
        return;
      }
      setDeals((current) => current.filter((item) => item.id !== deal.id));
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setRemovingId(null);
    }
  }

  const hasFilters = Boolean(search.trim() || locationFilter || dateFrom || dateTo);

  return (
    <section className="mt-5" data-customer-deal-numbers="1" aria-label="Deal Numbers">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Deal Numbers</h2>
          <p className="mt-1 text-sm text-slate-500">
            {deals.length} deal{deals.length === 1 ? "" : "s"} for this customer. Each deal number is stored independently across dealerships and dates.
          </p>
        </div>
        {canEdit ? (
          <button type="button" className="btn-primary" onClick={openAdd} data-add-deal-number>
            <PlusIcon className="h-4 w-4" /> Add Deal Number
          </button>
        ) : null}
      </div>

      {error && !open ? (
        <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      ) : null}

      <div className="card mt-4 p-3 sm:p-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <label htmlFor="deal-search" className="label">Search deal numbers</label>
            <input
              id="deal-search"
              className="input"
              placeholder="Deal number, vehicle, VIN, title status, notes…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="deal-filter-location" className="label">Dealership</label>
            <select id="deal-filter-location" className="input" value={locationFilter} onChange={(event) => setLocationFilter(event.target.value)}>
              <option value="">All dealerships</option>
              {locationOptions.map((location) => (
                <option key={location.id} value={location.id}>{location.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="deal-filter-from" className="label">From</label>
              <input id="deal-filter-from" type="date" className="input" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
            </div>
            <div>
              <label htmlFor="deal-filter-to" className="label">To</label>
              <input id="deal-filter-to" type="date" className="input" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
            </div>
          </div>
        </div>
        {hasFilters ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>{filtered.length} deal{filtered.length === 1 ? "" : "s"} match these filters.</span>
            <button type="button" className="font-semibold text-brand-700 hover:text-brand-600" onClick={() => { setSearch(""); setLocationFilter(""); setDateFrom(""); setDateTo(""); }}>
              Clear filters
            </button>
          </div>
        ) : null}
      </div>

      {deals.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No deal numbers recorded for this customer yet.</div>
      ) : filtered.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No deal numbers match these filters. Clear the filters to see all deals.</div>
      ) : (
        <>
          <div className="mt-4 space-y-3 lg:hidden" data-deal-number-cards>
            {filtered.map((deal) => {
              const expanded = expandedId === deal.id;
              return (
                <article key={deal.id} className="card p-4" data-deal-number-row={deal.id}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <button type="button" className="text-left text-base font-bold text-slate-900" onClick={() => setExpandedId(expanded ? null : deal.id)} aria-expanded={expanded}>
                        {deal.deal_number}
                      </button>
                      <p className="mt-1 text-xs text-slate-500">{deal.dealership_location || "No dealership"} · {formatDate(deal.deal_date)}</p>
                    </div>
                    <span className="shrink-0 text-xs text-slate-500">{deal.title_transaction_type ? titleStatusLabel(deal.title_transaction_type, deal.title_processing_status) : "No title transaction"}</span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Associated vehicle</dt>
                      <dd className="mt-0.5 text-slate-700">{deal.vehicle_label || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">VIN</dt>
                      <dd className="mt-0.5 break-all font-mono text-xs text-slate-600">{deal.vin || "—"}</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Deal date</dt>
                      <dd className="mt-0.5 text-slate-700">{formatDate(deal.deal_date)}</dd>
                    </div>
                  </dl>
                  {expanded ? (
                    <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                      <p><strong className="text-slate-800">Related title status:</strong> {titleStatusLabel(deal.title_transaction_type, deal.title_processing_status)}</p>
                      {deal.notes ? <p className="mt-1 whitespace-pre-wrap"><strong className="text-slate-800">Notes:</strong> {deal.notes}</p> : <p className="mt-1">No additional notes.</p>}
                      {deal.vehicle_id ? (
                        <Link href={`/vehicles/${deal.vehicle_id}`} className="mt-2 inline-flex min-h-[44px] items-center font-semibold text-brand-700">
                          Open associated vehicle
                        </Link>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <button type="button" className="btn-secondary btn-sm" onClick={() => setExpandedId(expanded ? null : deal.id)}>
                      {expanded ? "Hide details" : "View details"}
                    </button>
                    {canEdit ? (
                      <div className="flex gap-1.5">
                        <button type="button" className="btn-secondary btn-sm" onClick={() => openEdit(deal)} aria-label={`Edit deal number ${deal.deal_number}`} data-edit-deal-number={deal.id}>
                          <PencilIcon className="h-3.5 w-3.5" /> Edit
                        </button>
                        <button type="button" className="btn-secondary btn-sm text-red-700" onClick={() => void remove(deal)} disabled={removingId === deal.id} aria-label={`Remove deal number ${deal.deal_number}`} data-remove-deal-number={deal.id}>
                          <TrashIcon className="h-3.5 w-3.5" /> {removingId === deal.id ? "Removing…" : "Remove"}
                        </button>
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>

          <div className="card mt-4 hidden overflow-hidden lg:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-left text-sm" data-deal-number-table>
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2.5 font-semibold">Deal Number</th>
                    <th className="px-3 py-2.5 font-semibold">Dealership Location</th>
                    <th className="px-3 py-2.5 font-semibold">Deal Date</th>
                    <th className="px-3 py-2.5 font-semibold">Associated Vehicle</th>
                    <th className="px-3 py-2.5 font-semibold">VIN</th>
                    <th className="px-3 py-2.5 font-semibold">Related Title Status</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((deal) => {
                    const expanded = expandedId === deal.id;
                    return (
                      <DealTableRows key={deal.id} deal={deal} expanded={expanded} canEdit={canEdit} removingId={removingId} onToggle={() => setExpandedId(expanded ? null : deal.id)} onEdit={() => openEdit(deal)} onRemove={() => void remove(deal)} />
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {open ? (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/50 px-3 py-6 sm:px-4 sm:py-8">
          <button type="button" aria-label="Close" className="fixed inset-0 cursor-default" onClick={closeModal} />
          <div role="dialog" aria-modal="true" aria-label={editing ? "Edit Deal Number" : "Add Deal Number"} className="relative my-auto w-full max-w-xl rounded-xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-5" data-deal-number-dialog>
            <div className="mb-4 flex items-start justify-between gap-3">
              <h3 className="text-lg font-bold text-slate-900">{editing ? "Edit Deal Number" : "Add Deal Number"}</h3>
              <button type="button" className="icon-button" onClick={closeModal} aria-label="Close">
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(event) => void save(event)} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="deal-number" className="label">Deal Number <span className="text-red-600">*</span></label>
                  <input id="deal-number" name="deal_number" className="input" value={draft.deal_number} onChange={(event) => setDraft((current) => ({ ...current, deal_number: event.target.value }))} maxLength={80} required autoFocus />
                  {fieldErrors.deal_number ? <p className="mt-1 text-xs text-red-600">{fieldErrors.deal_number}</p> : null}
                </div>
                <div>
                  <label htmlFor="deal-date" className="label">Deal Date</label>
                  <input id="deal-date" name="deal_date" type="date" className="input" value={draft.deal_date} onChange={(event) => setDraft((current) => ({ ...current, deal_date: event.target.value }))} />
                  {fieldErrors.deal_date ? <p className="mt-1 text-xs text-red-600">{fieldErrors.deal_date}</p> : null}
                </div>
              </div>
              <div>
                <label htmlFor="deal-location" className="label">Dealership Location</label>
                <select id="deal-location" name="dealership_location_id" className="input" value={draft.dealership_location_id} onChange={(event) => setDraft((current) => ({ ...current, dealership_location_id: event.target.value }))}>
                  <option value="">No dealership location</option>
                  {locationOptions.map((location) => (
                    <option key={location.id} value={location.id}>{location.name}</option>
                  ))}
                </select>
                {fieldErrors.dealership_location_id ? <p className="mt-1 text-xs text-red-600">{fieldErrors.dealership_location_id}</p> : null}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="deal-vehicle" className="label">Associated Vehicle</label>
                  <select id="deal-vehicle" name="vehicle_id" className="input" value={draft.vehicle_id} onChange={(event) => setDraft((current) => ({ ...current, vehicle_id: event.target.value }))}>
                    <option value="">No vehicle linked</option>
                    {vehicles.map((vehicle) => (
                      <option key={vehicle.id} value={vehicle.id}>{vehicle.label} · {vehicle.vin}</option>
                    ))}
                  </select>
                  {fieldErrors.vehicle_id ? <p className="mt-1 text-xs text-red-600">{fieldErrors.vehicle_id}</p> : null}
                </div>
                <div>
                  <label htmlFor="deal-title-transaction" className="label">Associated Title Transaction</label>
                  <select id="deal-title-transaction" name="title_transaction_id" className="input" value={draft.title_transaction_id} onChange={(event) => setDraft((current) => ({ ...current, title_transaction_id: event.target.value }))}>
                    <option value="">No title transaction linked</option>
                    {titleTransactions
                      .filter((tx) => !draft.vehicle_id || tx.vehicle_id === draft.vehicle_id)
                      .map((tx) => (
                        <option key={tx.id} value={tx.id}>{tx.label}</option>
                      ))}
                  </select>
                  {fieldErrors.title_transaction_id ? <p className="mt-1 text-xs text-red-600">{fieldErrors.title_transaction_id}</p> : null}
                </div>
              </div>
              <div>
                <label htmlFor="deal-notes" className="label">Additional Notes</label>
                <textarea id="deal-notes" name="notes" className="input min-h-[76px]" value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} maxLength={2000} />
                {fieldErrors.notes ? <p className="mt-1 text-xs text-red-600">{fieldErrors.notes}</p> : null}
              </div>
              {error ? (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
              ) : null}
              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <button type="button" className="btn-secondary" onClick={closeModal} disabled={saving}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : editing ? "Save Changes" : "Save Deal Number"}</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function DealTableRows({
  deal,
  expanded,
  canEdit,
  removingId,
  onToggle,
  onEdit,
  onRemove,
}: {
  deal: CustomerDealNumber;
  expanded: boolean;
  canEdit: boolean;
  removingId: string | null;
  onToggle: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <>
      <tr className="hover:bg-slate-50/70" data-deal-number-row={deal.id}>
        <td className="px-3 py-2.5">
          <button type="button" className="font-semibold text-slate-900 hover:text-brand-700" onClick={onToggle} aria-expanded={expanded}>
            {deal.deal_number}
          </button>
        </td>
        <td className="px-3 py-2.5 text-slate-600">{deal.dealership_location || "—"}</td>
        <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{formatDate(deal.deal_date)}</td>
        <td className="px-3 py-2.5 text-slate-700">
          {deal.vehicle_id ? (
            <Link href={`/vehicles/${deal.vehicle_id}`} className="font-medium text-brand-700 hover:text-brand-600">{deal.vehicle_label || "Vehicle"}</Link>
          ) : deal.vehicle_label || "—"}
        </td>
        <td className="px-3 py-2.5 font-mono text-xs text-slate-600">{deal.vin || "—"}</td>
        <td className="px-3 py-2.5 text-slate-600">{deal.title_transaction_type ? titleStatusLabel(deal.title_transaction_type, deal.title_processing_status) : "—"}</td>
        <td className="px-3 py-2.5">
          <div className="flex justify-end gap-1.5">
            <button type="button" className="btn-secondary btn-sm" onClick={onToggle} aria-label={`View deal number ${deal.deal_number}`}>
              {expanded ? "Hide" : "View"}
            </button>
            {canEdit ? (
              <>
                <button type="button" className="btn-secondary btn-sm" onClick={onEdit} aria-label={`Edit deal number ${deal.deal_number}`} data-edit-deal-number={deal.id}>
                  <PencilIcon className="h-3.5 w-3.5" /> Edit
                </button>
                <button type="button" className="btn-secondary btn-sm text-red-700" onClick={onRemove} disabled={removingId === deal.id} aria-label={`Remove deal number ${deal.deal_number}`} data-remove-deal-number={deal.id}>
                  <TrashIcon className="h-3.5 w-3.5" /> {removingId === deal.id ? "Removing…" : "Remove"}
                </button>
              </>
            ) : null}
          </div>
        </td>
      </tr>
      {expanded ? (
        <tr className="bg-slate-50/70">
          <td colSpan={7} className="px-4 py-3 text-xs text-slate-600">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <p><strong className="text-slate-800">Deal ID:</strong> {deal.id}</p>
              <p><strong className="text-slate-800">Associated vehicle:</strong> {deal.vehicle_label || "None"}{deal.vin ? ` · ${deal.vin}` : ""}</p>
              <p><strong className="text-slate-800">Title transaction:</strong> {deal.title_transaction_id ? titleStatusLabel(deal.title_transaction_type, deal.title_processing_status) : "None linked"}</p>
              <p className="sm:col-span-3 whitespace-pre-wrap"><strong className="text-slate-800">Notes:</strong> {deal.notes || "No additional notes."}</p>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
