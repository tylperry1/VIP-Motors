"use client";

import { useEffect, useRef, useState } from "react";
import { PlusIcon, SearchIcon, XIcon } from "./Icons";
import { LocationPicker, type LocationOption } from "./LocationPicker";
import { PRIORITY_STATE_CODES, US_STATES } from "@/lib/constants";

export type PickedVehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  customer_name: string | null;
};

type CustomerDefaults = {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  state?: string | null;
};

type Props = {
  selected: PickedVehicle[];
  onChange: (vehicles: PickedVehicle[]) => void;
  locations?: LocationOption[];
  defaultLocationId?: string;
  customer?: CustomerDefaults | null;
};

type Draft = {
  vin: string;
  year: string;
  make: string;
  model: string;
  state: string;
  location_id: string;
};

const EMPTY_DRAFT: Draft = { vin: "", year: "", make: "", model: "", state: "", location_id: "" };

export function VehiclePicker({
  selected,
  onChange,
  locations = [],
  defaultLocationId = "",
  customer = null,
}: Props) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PickedVehicle[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createFields, setCreateFields] = useState<Record<string, string>>({});
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const search = query.trim();
    if (search.length < 2) {
      setResults([]);
      setOpen(false);
      return;
    }
    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        const response = await fetch(
          `/api/vehicles?search=${encodeURIComponent(search)}&pageSize=6&sort=customer_name&dir=asc`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!response.ok) return;
        const payload = (await response.json()) as { vehicles?: PickedVehicle[] };
        const filtered = (payload.vehicles ?? []).filter(
          (vehicle) => !selected.some((entry) => entry.id === vehicle.id),
        );
        setResults(filtered);
        setOpen(true);
      } catch (error) {
        if ((error as Error).name !== "AbortError") setResults([]);
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query, selected]);

  useEffect(() => {
    if (!customer?.state) return;
    setDraft((current) => (current.state ? current : { ...current, state: customer.state ?? "" }));
  }, [customer?.state]);

  function add(vehicle: PickedVehicle) {
    onChange([...selected, vehicle]);
    setQuery("");
    setResults([]);
    setOpen(false);
  }

  function openCreate() {
    setOpen(false);
    setCreateError(null);
    setCreateFields({});
    setDraft((current) => ({
      ...current,
      location_id:
        current.location_id || defaultLocationId || locations.find((location) => location.active)?.id || "",
      state: current.state || customer?.state || "",
    }));
    setShowCreate(true);
  }

  function updateDraft(key: keyof Draft, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    setCreateFields((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function createVehicle() {
    setCreating(true);
    setCreateError(null);
    setCreateFields({});

    try {
      const response = await fetch("/api/vehicles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...draft,
          sale_status: customer?.id ? "sold" : "in_inventory",
          customer_id: customer?.id,
          customer_name: customer?.name,
          customer_phone: customer?.phone,
          customer_email: customer?.email,
          quickCreate: true,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        vehicle?: PickedVehicle;
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !payload.vehicle) {
        setCreateFields(payload.fields ?? {});
        setCreateError(payload.error ?? "Unable to create the vehicle.");
        return;
      }

      onChange([...selected, payload.vehicle]);
      setShowCreate(false);
      setDraft(EMPTY_DRAFT);
    } catch {
      setCreateError("Network error. Please try again.");
    } finally {
      setCreating(false);
    }
  }

  const priorityStates = US_STATES.filter((state) =>
    (PRIORITY_STATE_CODES as readonly string[]).includes(state.code),
  );
  const otherStates = US_STATES.filter(
    (state) => !(PRIORITY_STATE_CODES as readonly string[]).includes(state.code),
  );
  const createDisabled =
    creating ||
    !draft.vin.trim() ||
    !draft.year ||
    !draft.make.trim() ||
    !draft.model.trim() ||
    !draft.state ||
    !draft.location_id;

  return (
    <div>
      <label htmlFor="vehicle-picker" className="label">
        Associated VINs <span className="text-slate-400">(optional)</span>
      </label>
      {selected.length > 0 ? (
        <ul className="mb-2 flex flex-wrap gap-2">
          {selected.map((vehicle) => (
            <li
              key={vehicle.id}
              className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 py-1 pl-3 pr-1.5 text-xs font-medium text-slate-700"
            >
              <span className="font-mono text-[11px]">{vehicle.vin}</span>
              <span className="text-slate-400">·</span>
              <span>
                {vehicle.year} {vehicle.make} {vehicle.model}
              </span>
              <button
                type="button"
                onClick={() => onChange(selected.filter((entry) => entry.id !== vehicle.id))}
                className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                aria-label={`Remove ${vehicle.vin}`}
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
        <input
          id="vehicle-picker"
          className="input pl-9"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => results.length > 0 && setOpen(true)}
          placeholder="Search VIN, customer or vehicle…"
          autoComplete="off"
        />
        {open && (loading || results.length > 0) ? (
          <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
            {loading ? <p className="px-3 py-2 text-xs text-slate-500">Searching…</p> : null}
            {results.map((vehicle) => (
              <button
                key={vehicle.id}
                type="button"
                onClick={() => add(vehicle)}
                className="flex w-full flex-col items-start gap-0.5 border-b border-slate-100 px-3 py-2 text-left last:border-b-0 hover:bg-slate-50"
              >
                <span className="font-mono text-[11px] font-semibold text-slate-800">{vehicle.vin}</span>
                <span className="text-xs text-slate-500">
                  {vehicle.year} {vehicle.make} {vehicle.model} · {vehicle.customer_name ?? "No customer"}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">Link this expense to one or more customer title records.</p>
        <button type="button" onClick={openCreate} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
          <span className="inline-flex items-center gap-1">
            <PlusIcon className="h-3.5 w-3.5" />
            New vehicle
          </span>
        </button>
      </div>

      {showCreate ? (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-900">Create a new vehicle</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {customer
                  ? `This vehicle will be linked to ${customer.name}. You can complete the title details later.`
                  : "This creates an inventory record. You can add the customer and title details from the vehicle record."}
              </p>
            </div>
            <button
              type="button"
              className="icon-button h-7 w-7"
              onClick={() => {
                setShowCreate(false);
                setCreateError(null);
                setCreateFields({});
              }}
              aria-label="Close new vehicle form"
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="new-vehicle-vin" className="label">
                VIN <span className="text-red-500">*</span>
              </label>
              <input
                id="new-vehicle-vin"
                className={`input font-mono uppercase ${createFields.vin ? "input-error" : ""}`}
                value={draft.vin}
                onChange={(event) => updateDraft("vin", event.target.value.toUpperCase())}
                maxLength={40}
                autoComplete="off"
                spellCheck={false}
              />
              {createFields.vin ? <p className="field-error">{createFields.vin}</p> : null}
            </div>
            <div>
              <label htmlFor="new-vehicle-year" className="label">
                Year <span className="text-red-500">*</span>
              </label>
              <input
                id="new-vehicle-year"
                className={`input ${createFields.year ? "input-error" : ""}`}
                inputMode="numeric"
                value={draft.year}
                onChange={(event) => updateDraft("year", event.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
              />
              {createFields.year ? <p className="field-error">{createFields.year}</p> : null}
            </div>
            <div>
              <label htmlFor="new-vehicle-make" className="label">
                Make <span className="text-red-500">*</span>
              </label>
              <input
                id="new-vehicle-make"
                className={`input ${createFields.make ? "input-error" : ""}`}
                value={draft.make}
                onChange={(event) => updateDraft("make", event.target.value)}
              />
              {createFields.make ? <p className="field-error">{createFields.make}</p> : null}
            </div>
            <div>
              <label htmlFor="new-vehicle-model" className="label">
                Model <span className="text-red-500">*</span>
              </label>
              <input
                id="new-vehicle-model"
                className={`input ${createFields.model ? "input-error" : ""}`}
                value={draft.model}
                onChange={(event) => updateDraft("model", event.target.value)}
              />
              {createFields.model ? <p className="field-error">{createFields.model}</p> : null}
            </div>
            <div>
              <label htmlFor="new-vehicle-state" className="label">
                State <span className="text-red-500">*</span>
              </label>
              <select
                id="new-vehicle-state"
                className={`input ${createFields.state ? "input-error" : ""}`}
                value={draft.state}
                onChange={(event) => updateDraft("state", event.target.value)}
              >
                <option value="">Select State</option>
                <optgroup label="Frequent">
                  {priorityStates.map((state) => (
                    <option key={state.code} value={state.code}>
                      {state.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="All states">
                  {otherStates.map((state) => (
                    <option key={state.code} value={state.code}>
                      {state.name}
                    </option>
                  ))}
                </optgroup>
              </select>
              {createFields.state ? <p className="field-error">{createFields.state}</p> : null}
            </div>
            <div className="sm:col-span-2 lg:col-span-2">
              <LocationPicker
                id="new-vehicle-location"
                label="Location"
                value={draft.location_id}
                onChange={(locationId) => updateDraft("location_id", locationId)}
                options={locations.filter((location) => location.active || location.id === draft.location_id)}
                required
                error={createFields.location_id}
              />
            </div>
          </div>

          {createError ? (
            <p role="alert" className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {createError}
            </p>
          ) : null}

          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              className="btn-secondary px-3 py-2 text-xs"
              onClick={() => setShowCreate(false)}
              disabled={creating}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary px-3 py-2 text-xs"
              disabled={createDisabled}
              onClick={() => void createVehicle()}
            >
              {creating ? "Creating…" : "Create vehicle"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
