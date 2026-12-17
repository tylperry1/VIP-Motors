"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDownIcon, PlusIcon } from "./Icons";
import { US_STATES } from "@/lib/constants";
import { bmvLocationLabel } from "@/lib/bmv-location-format";
import type { BmvLocation } from "@/lib/bmv-locations";

export { bmvLocationLabel };

type BmvDraft = {
  name: string;
  state: string;
  street_address: string;
  city: string;
  zip: string;
  phone: string;
  notes: string;
};

const EMPTY_DRAFT: BmvDraft = {
  name: "",
  state: "",
  street_address: "",
  city: "",
  zip: "",
  phone: "",
  notes: "",
};

/** Searchable BMV branch selector with an inline "Add New BMV Location" form. */
export function BmvLocationSelect({
  id,
  value,
  onChange,
  locations,
  placeholder = "Search saved BMV locations…",
  emptyLabel = "Not applicable",
  allowClear = true,
  disabled = false,
  selectedLabel = null,
  allowCreate = true,
}: {
  id?: string;
  value: string;
  onChange: (id: string) => void;
  locations: BmvLocation[];
  placeholder?: string;
  emptyLabel?: string;
  allowClear?: boolean;
  disabled?: boolean;
  /** Stored historical label to show instead of today's directory label. */
  selectedLabel?: string | null;
  allowCreate?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [extra, setExtra] = useState<BmvLocation[]>([]);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<BmvDraft>(EMPTY_DRAFT);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setAdding(false);
      setCreateError(null);
      setFieldErrors({});
    }
  }, [open]);

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const allLocations = useMemo(() => {
    const map = new Map<string, BmvLocation>();
    for (const location of [...locations, ...extra]) map.set(location.id, location);
    return Array.from(map.values());
  }, [locations, extra]);

  const selected = allLocations.find((location) => location.id === value) ?? null;

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    const list = allLocations.filter((location) => location.active !== false || location.id === value);
    if (!term) return list;
    return list.filter((location) =>
      [location.name, location.state, location.street_address, location.city, location.zip, location.phone]
        .filter(Boolean)
        .some((field) => (field as string).toLowerCase().includes(term)),
    );
  }, [allLocations, query, value]);

  async function createBmvLocation() {
    const name = draft.name.trim();
    if (!name) {
      setFieldErrors({ name: "Location name is required." });
      return;
    }
    setCreating(true);
    setCreateError(null);
    setFieldErrors({});
    try {
      const response = await fetch("/api/bmv-locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, name, active: true }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        location?: BmvLocation;
        created?: boolean;
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.location) {
        setCreateError(data.error ?? "Unable to add the BMV location.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      const created = data.location;
      setExtra((current) => [...current.filter((item) => item.id !== created.id), created]);
      onChange(created.id);
      setOpen(false);
      setAdding(false);
      setDraft(EMPTY_DRAFT);
      router.refresh();
    } catch {
      setCreateError("Network error. Please try again.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        id={id}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className="input flex items-center justify-between gap-2 text-left"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={`min-w-0 break-words ${selected ? "" : "text-slate-400"}`}>
          {selectedLabel || (selected ? bmvLocationLabel(selected) : placeholder)}
        </span>
        <ChevronDownIcon className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      {open ? (
        <div className="absolute left-0 right-0 z-50 mt-1 max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search BMV locations by name, city, state or ZIP…"
              className="input py-2"
              aria-label="Search BMV locations"
            />
          </div>

          <div className="border-b border-slate-100 p-2">
            {!allowCreate ? null : adding ? (
              <div className="space-y-2 rounded-lg bg-slate-50 p-2">
                <p className="text-xs font-semibold text-slate-700">Add New BMV Location</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="label text-xs" htmlFor={`bmv-new-name-${id ?? "select"}`}>
                      Location name
                    </label>
                    <input
                      id={`bmv-new-name-${id ?? "select"}`}
                      autoFocus
                      className={`input py-2 ${fieldErrors.name ? "input-error" : ""}`}
                      value={draft.name}
                      onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    />
                    {fieldErrors.name ? <p className="field-error">{fieldErrors.name}</p> : null}
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`bmv-new-state-${id ?? "select"}`}>
                      State
                    </label>
                    <select
                      id={`bmv-new-state-${id ?? "select"}`}
                      className={`input py-2 ${fieldErrors.state ? "input-error" : ""}`}
                      value={draft.state}
                      onChange={(event) => setDraft({ ...draft, state: event.target.value })}
                    >
                      <option value="">—</option>
                      {US_STATES.map((state) => (
                        <option key={state.code} value={state.code}>
                          {state.code} — {state.name}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.state ? <p className="field-error">{fieldErrors.state}</p> : null}
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`bmv-new-city-${id ?? "select"}`}>
                      City
                    </label>
                    <input
                      id={`bmv-new-city-${id ?? "select"}`}
                      className={`input py-2 ${fieldErrors.city ? "input-error" : ""}`}
                      value={draft.city}
                      onChange={(event) => setDraft({ ...draft, city: event.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="label text-xs" htmlFor={`bmv-new-street-${id ?? "select"}`}>
                      Street address
                    </label>
                    <input
                      id={`bmv-new-street-${id ?? "select"}`}
                      className={`input py-2 ${fieldErrors.street_address ? "input-error" : ""}`}
                      value={draft.street_address}
                      onChange={(event) => setDraft({ ...draft, street_address: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`bmv-new-zip-${id ?? "select"}`}>
                      ZIP code
                    </label>
                    <input
                      id={`bmv-new-zip-${id ?? "select"}`}
                      className={`input py-2 ${fieldErrors.zip ? "input-error" : ""}`}
                      value={draft.zip}
                      onChange={(event) => setDraft({ ...draft, zip: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`bmv-new-phone-${id ?? "select"}`}>
                      Phone number
                    </label>
                    <input
                      id={`bmv-new-phone-${id ?? "select"}`}
                      className={`input py-2 ${fieldErrors.phone ? "input-error" : ""}`}
                      value={draft.phone}
                      onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="label text-xs" htmlFor={`bmv-new-notes-${id ?? "select"}`}>
                      Notes
                    </label>
                    <textarea
                      id={`bmv-new-notes-${id ?? "select"}`}
                      className="input min-h-[55px] py-2"
                      value={draft.notes}
                      onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
                    />
                  </div>
                </div>
                {createError ? <p className="field-error">{createError}</p> : null}
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-primary px-3 py-1.5 text-xs"
                    disabled={creating}
                    onClick={() => void createBmvLocation()}
                  >
                    {creating ? "Saving…" : "Save BMV location"}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary px-3 py-1.5 text-xs"
                    disabled={creating}
                    onClick={() => {
                      setAdding(false);
                      setDraft(EMPTY_DRAFT);
                      setCreateError(null);
                      setFieldErrors({});
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="flex min-h-[44px] w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm font-medium text-brand-700 hover:bg-brand-50"
                onClick={() => {
                  setAdding(true);
                  setDraft({ ...EMPTY_DRAFT, name: query.trim() });
                  setCreateError(null);
                  setFieldErrors({});
                }}
              >
                <PlusIcon className="h-3.5 w-3.5" />
                Add New BMV Location
              </button>
            )}
          </div>

          <div role="listbox">
            {allowClear ? (
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
                className="block min-h-[44px] w-full px-3 py-2 text-left text-sm text-slate-500 hover:bg-slate-50"
              >
                {emptyLabel}
              </button>
            ) : null}
            {filtered.length === 0 ? (
              <p className="px-3 py-2 text-sm text-slate-400">No saved BMV locations yet.</p>
            ) : (
              filtered.map((location) => (
                <button
                  key={location.id}
                  type="button"
                  role="option"
                  aria-selected={location.id === value}
                  onClick={() => {
                    onChange(location.id);
                    setOpen(false);
                  }}
                  className={`block min-h-[44px] w-full px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                    location.id === value ? "bg-brand-50 font-semibold" : ""
                  }`}
                >
                  <span className="block break-words text-slate-800">{location.name}</span>
                  <span className="block break-words text-xs text-slate-500">
                    {[location.street_address, location.city, location.state, location.zip].filter(Boolean).join(", ") ||
                      "No address saved"}
                    {location.active === false ? " · Inactive" : ""}
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="border-t border-slate-100 px-3 py-2 text-xs">
            <a
              href="/settings/bmv-locations"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center font-semibold text-brand-700 hover:text-brand-600"
            >
              Manage BMV locations
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}
