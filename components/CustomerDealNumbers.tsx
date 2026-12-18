"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PencilIcon, PlusIcon, TrashIcon, XIcon } from "./Icons";
import type { CustomerDealNumber } from "@/lib/customers";
import { formatDate } from "@/lib/format";
import type { LocationOption } from "./LocationSelect";

type DealDraft = {
  deal_number: string;
  dealership_location_id: string;
  deal_date: string;
};

function sortDeals(rows: CustomerDealNumber[]): CustomerDealNumber[] {
  return [...rows].sort((a, b) => {
    const dateA = a.deal_date ?? "";
    const dateB = b.deal_date ?? "";
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return b.created_at.localeCompare(a.created_at);
  });
}

export function CustomerDealNumbers({
  customerId,
  initialDeals,
  locations,
  canEdit,
}: {
  customerId: string;
  initialDeals: CustomerDealNumber[];
  locations: LocationOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [deals, setDeals] = useState<CustomerDealNumber[]>(() => sortDeals(initialDeals));
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerDealNumber | null>(null);
  const [draft, setDraft] = useState<DealDraft>({ deal_number: "", dealership_location_id: "", deal_date: "" });
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    setDeals(sortDeals(initialDeals));
  }, [initialDeals]);

  const locationOptions = locations.filter((location) => Boolean(location.id) && location.active !== false);

  function openAdd() {
    setEditing(null);
    setDraft({ deal_number: "", dealership_location_id: "", deal_date: "" });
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
    });
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  function closeModal() {
    if (saving) return;
    setOpen(false);
    setEditing(null);
    setError(null);
    setFieldErrors({});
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
      const response = await fetch(`/api/customers/${customerId}/deal-numbers/${deal.id}`, {
        method: "DELETE",
      });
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

  return (
    <section id="deals" className="card mt-5 p-4 sm:mt-6 sm:p-5" data-customer-deal-numbers="1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Deal Numbers</h2>
          <span className="text-xs text-slate-500">
            {deals.length} deal{deals.length === 1 ? "" : "s"}
          </span>
        </div>
        {canEdit ? (
          <button type="button" className="btn-primary btn-sm" onClick={openAdd} data-add-deal-number>
            <PlusIcon className="h-4 w-4" /> Add Deal Number
          </button>
        ) : null}
      </div>

      {error && !open ? (
        <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      ) : null}

      {deals.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">No deal numbers recorded for this customer yet.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm" data-deal-number-table>
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2 font-semibold">Deal Number</th>
                <th className="px-3 py-2 font-semibold">Dealership Location</th>
                <th className="px-3 py-2 font-semibold">Date</th>
                {canEdit ? <th className="px-3 py-2 text-right font-semibold">Actions</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {deals.map((deal) => (
                <tr key={deal.id} data-deal-number-row={deal.id}>
                  <td className="px-3 py-2 font-semibold text-slate-900">{deal.deal_number}</td>
                  <td className="px-3 py-2 text-slate-600">{deal.dealership_location || "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">{formatDate(deal.deal_date)}</td>
                  {canEdit ? (
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => openEdit(deal)}
                          aria-label={`Edit deal number ${deal.deal_number}`}
                          data-edit-deal-number={deal.id}
                        >
                          <PencilIcon className="h-3.5 w-3.5" /> Edit
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-sm text-red-700"
                          onClick={() => void remove(deal)}
                          disabled={removingId === deal.id}
                          aria-label={`Remove deal number ${deal.deal_number}`}
                          data-remove-deal-number={deal.id}
                        >
                          <TrashIcon className="h-3.5 w-3.5" /> {removingId === deal.id ? "Removing…" : "Remove"}
                        </button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open ? (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/50 px-4 py-8">
          <button type="button" aria-label="Close" className="fixed inset-0 cursor-default" onClick={closeModal} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={editing ? "Edit Deal Number" : "Add Deal Number"}
            className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl"
            data-deal-number-dialog
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <h3 className="text-lg font-bold text-slate-900">{editing ? "Edit Deal Number" : "Add Deal Number"}</h3>
              <button type="button" className="icon-button" onClick={closeModal} aria-label="Close">
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(event) => void save(event)} className="space-y-3">
              <div>
                <label htmlFor="deal-number" className="label">
                  Deal Number <span className="text-red-600">*</span>
                </label>
                <input
                  id="deal-number"
                  name="deal_number"
                  className="input"
                  value={draft.deal_number}
                  onChange={(event) => setDraft((current) => ({ ...current, deal_number: event.target.value }))}
                  maxLength={80}
                  required
                  autoFocus
                />
                {fieldErrors.deal_number ? <p className="mt-1 text-xs text-red-600">{fieldErrors.deal_number}</p> : null}
              </div>
              <div>
                <label htmlFor="deal-location" className="label">
                  Dealership Location
                </label>
                <select
                  id="deal-location"
                  name="dealership_location_id"
                  className="input"
                  value={draft.dealership_location_id}
                  onChange={(event) => setDraft((current) => ({ ...current, dealership_location_id: event.target.value }))}
                >
                  <option value="">No dealership location</option>
                  {locationOptions.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                    </option>
                  ))}
                </select>
                {fieldErrors.dealership_location_id ? (
                  <p className="mt-1 text-xs text-red-600">{fieldErrors.dealership_location_id}</p>
                ) : null}
              </div>
              <div>
                <label htmlFor="deal-date" className="label">
                  Date
                </label>
                <input
                  id="deal-date"
                  name="deal_date"
                  type="date"
                  className="input"
                  value={draft.deal_date}
                  onChange={(event) => setDraft((current) => ({ ...current, deal_date: event.target.value }))}
                />
                {fieldErrors.deal_date ? <p className="mt-1 text-xs text-red-600">{fieldErrors.deal_date}</p> : null}
              </div>
              {error ? (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </p>
              ) : null}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" className="btn-secondary" onClick={closeModal} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={saving}>
                  {saving ? "Saving…" : editing ? "Save Changes" : "Save Deal Number"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
