"use client";

import { useState } from "react";
import { PlusIcon } from "./Icons";
import type { LocationOption } from "./LocationSelect";
import { formatDate } from "@/lib/format";

export type DealOption = {
  id: string;
  deal_number: string;
  customer_id: string | null;
  dealership_location_id: string | null;
  dealership_location: string | null;
  deal_date: string | null;
  vehicle_id: string | null;
  vehicle_label: string | null;
  vin: string | null;
  notes?: string | null;
};

function locationLabel(deal: DealOption): string {
  return deal.dealership_location || "No dealership";
}

function dateLabel(deal: DealOption): string {
  return deal.deal_date ? formatDate(deal.deal_date) : "No deal date";
}

function vehicleLabel(deal: DealOption): string {
  if (!deal.vehicle_id) return "No vehicle linked";
  return [deal.vehicle_label || "Linked vehicle", deal.vin ? `VIN ${deal.vin}` : null].filter(Boolean).join(" · ");
}

export function VehicleDealSelector({
  id,
  customerId,
  customerName,
  deals,
  loading,
  error,
  value,
  valueNumber,
  vehicleId,
  locations,
  onChange,
  onDealCreated,
  fieldError,
}: {
  id?: string;
  customerId: string;
  customerName?: string;
  deals: DealOption[];
  loading: boolean;
  error: string | null;
  value: string;
  valueNumber: string;
  vehicleId?: string;
  locations: LocationOption[];
  onChange: (deal: DealOption | null) => void;
  onDealCreated: (deal: DealOption) => void;
  fieldError?: string;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [dealNumber, setDealNumber] = useState("");
  const [dealershipLocationId, setDealershipLocationId] = useState("");
  const [dealDate, setDealDate] = useState("");
  const [notes, setNotes] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createFields, setCreateFields] = useState<Record<string, string>>({});

  const selected = deals.find((deal) => deal.id === value) ?? null;
  const selectedMissing = Boolean(value) && !selected;
  const activeLocations = locations.filter((location) => location.active !== false);

  function resetCreate() {
    setDealNumber("");
    setDealershipLocationId("");
    setDealDate("");
    setNotes("");
    setCreateError(null);
    setCreateFields({});
  }

  function toggleCreate() {
    if (showCreate) {
      setShowCreate(false);
      resetCreate();
    } else {
      resetCreate();
      setDealershipLocationId(
        activeLocations.find((location) => location.is_dealership)?.id ??
          activeLocations[0]?.id ??
          "",
      );
      setShowCreate(true);
    }
  }

  async function saveNewDeal(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setCreating(true);
    setCreateError(null);
    setCreateFields({});
    try {
      const response = await fetch("/api/deals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_id: customerId,
          deal_number: dealNumber,
          dealership_location_id: dealershipLocationId || null,
          deal_date: dealDate || null,
          notes: notes || null,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        dealNumber?: DealOption;
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.dealNumber) {
        setCreateError(data.error ?? "Unable to create the deal number.");
        setCreateFields(data.fields ?? {});
        return;
      }
      onDealCreated(data.dealNumber);
      setShowCreate(false);
      resetCreate();
    } catch {
      setCreateError("Network error. Please try again.");
    } finally {
      setCreating(false);
    }
  }

  if (!customerId) {
    return (
      <div data-deal-selector="1">
        <label htmlFor={id} className="label">
          Deal number (optional)
        </label>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
          Select a customer to use customer deal numbers. Inventory vehicles can be saved without a customer or deal; a
          customer and deal can be linked later.
        </div>
        {valueNumber.trim() ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
            <span>
              Stored deal number: <strong className="text-slate-900">{valueNumber}</strong>
            </span>
            <button type="button" className="btn-secondary btn-sm" onClick={() => onChange(null)}>
              Clear deal number
            </button>
          </div>
        ) : null}
        {fieldError ? <p className="field-error">{fieldError}</p> : null}
      </div>
    );
  }

  const sortedDeals = [...deals].sort((a, b) => {
    const aCurrent = a.vehicle_id && a.vehicle_id === vehicleId ? 1 : 0;
    const bCurrent = b.vehicle_id && b.vehicle_id === vehicleId ? 1 : 0;
    if (aCurrent !== bCurrent) return bCurrent - aCurrent;
    const dateA = a.deal_date ?? "";
    const dateB = b.deal_date ?? "";
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.deal_number.localeCompare(b.deal_number);
  });

  return (
    <div data-deal-selector="1">
      <label htmlFor={id} className="label">
        Deal number (optional)
      </label>
      {loading ? <p className="text-xs text-slate-500">Loading deal numbers for this customer…</p> : null}
      {error ? <p className="mt-1 text-xs font-medium text-amber-700">{error}</p> : null}
      {!loading && !error && deals.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600" data-no-customer-deals>
          No existing deal numbers found for this customer.
        </div>
      ) : null}
      {!loading && (deals.length > 0 || selectedMissing) ? (
        <select
          id={id}
          className={`input ${fieldError ? "input-error" : ""}`}
          value={value}
          onChange={(event) => {
            const next = sortedDeals.find((deal) => deal.id === event.target.value) ?? null;
            onChange(next);
          }}
        >
          <option value="">Select a deal number…</option>
          {selectedMissing ? (
            <option value={value}>{valueNumber || "Existing deal"} — not in this customer&apos;s deal records</option>
          ) : null}
          {sortedDeals.map((deal) => {
            const linkedOtherVehicle = Boolean(deal.vehicle_id && vehicleId && deal.vehicle_id !== vehicleId);
            const linkedNewVehicle = Boolean(deal.vehicle_id && !vehicleId);
            const unavailable = linkedOtherVehicle || linkedNewVehicle;
            return (
              <option key={deal.id} value={deal.id} disabled={unavailable}>
                {deal.deal_number} — {locationLabel(deal)} — {dateLabel(deal)}
                {deal.vehicle_label || deal.vin ? ` — ${vehicleLabel(deal)}` : ""}
                {deal.vehicle_id && deal.vehicle_id === vehicleId ? " (current vehicle)" : ""}
                {unavailable ? " (linked to another vehicle)" : ""}
              </option>
            );
          })}
        </select>
      ) : null}
      {fieldError ? <p className="field-error">{fieldError}</p> : null}

      {selected ? (
        <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs min-[420px]:grid-cols-3">
          <div>
            <dt className="text-slate-400">Dealership</dt>
            <dd className="font-medium text-slate-800">{locationLabel(selected)}</dd>
          </div>
          <div>
            <dt className="text-slate-400">Deal date</dt>
            <dd className="font-medium text-slate-800">{dateLabel(selected)}</dd>
          </div>
          <div>
            <dt className="text-slate-400">Associated vehicle</dt>
            <dd className="font-medium text-slate-800">{vehicleLabel(selected)}</dd>
          </div>
          {selected.vehicle_id && selected.vehicle_id === vehicleId ? (
            <div className="min-[420px]:col-span-3">
              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                Existing association for this vehicle
              </span>
            </div>
          ) : null}
        </dl>
      ) : null}
      {selectedMissing ? (
        <p className="mt-1 text-xs font-medium text-amber-700">
          The selected deal is not linked to {customerName || "the selected customer"}.
        </p>
      ) : null}

      <div className="mt-2 flex flex-wrap gap-2">
        {value ? (
          <button type="button" className="btn-secondary btn-sm" onClick={() => onChange(null)}>
            Clear deal selection
          </button>
        ) : null}
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={toggleCreate}
          data-create-deal-number="1"
          aria-expanded={showCreate}
        >
          <PlusIcon className="h-3.5 w-3.5" /> {showCreate ? "Close New Deal Number" : "Create New Deal Number"}
        </button>
      </div>

      {showCreate ? (
        <div
          className="mt-3 space-y-3 rounded-lg border border-brand-200 bg-brand-50/40 p-3"
          data-new-deal-form="1"
        >
          <p className="text-xs font-semibold text-slate-800">
            New deal number for {customerName || "selected customer"}
          </p>
          {createError ? (
            <p role="alert" className="rounded border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700">
              {createError}
            </p>
          ) : null}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="new-deal-number" className="label">
                Deal number
              </label>
              <input
                id="new-deal-number"
                className={`input ${createFields.deal_number ? "input-error" : ""}`}
                value={dealNumber}
                onChange={(event) => setDealNumber(event.target.value)}
                placeholder="Enter the deal number"
                required
              />
              {createFields.deal_number ? <p className="field-error">{createFields.deal_number}</p> : null}
            </div>
            <div>
              <label htmlFor="new-deal-location" className="label">
                Dealership
              </label>
              <select
                id="new-deal-location"
                className={`input ${createFields.dealership_location_id ? "input-error" : ""}`}
                value={dealershipLocationId}
                onChange={(event) => setDealershipLocationId(event.target.value)}
              >
                <option value="">Select dealership…</option>
                {activeLocations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
              {createFields.dealership_location_id ? (
                <p className="field-error">{createFields.dealership_location_id}</p>
              ) : null}
            </div>
            <div>
              <label htmlFor="new-deal-date" className="label">
                Deal date
              </label>
              <input
                id="new-deal-date"
                type="date"
                className={`input ${createFields.deal_date ? "input-error" : ""}`}
                value={dealDate}
                onChange={(event) => setDealDate(event.target.value)}
              />
              {createFields.deal_date ? <p className="field-error">{createFields.deal_date}</p> : null}
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="new-deal-notes" className="label">
                Notes (optional)
              </label>
              <textarea
                id="new-deal-notes"
                className={`input min-h-[64px] ${createFields.notes ? "input-error" : ""}`}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Optional notes about this deal"
              />
              {createFields.notes ? <p className="field-error">{createFields.notes}</p> : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary btn-sm" disabled={creating} data-save-new-deal="1" onClick={() => void saveNewDeal()}>
              {creating ? "Saving…" : "Save Deal Number"}
            </button>
            <button type="button" className="btn-secondary btn-sm" onClick={toggleCreate} disabled={creating}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
