"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DropdownMenu, DropdownTrigger, useDropdownKeyboard } from "./Dropdown";
import { PlusIcon } from "./Icons";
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
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setAdding(false);
      setCreateError(null);
      setFieldErrors({});
    }
  }, [open]);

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

  const showClearOption = allowClear && query.trim() === "";
  const offset = showClearOption ? 1 : 0;
  const itemCount = offset + filtered.length;

  function chooseIndex(index: number) {
    if (showClearOption && index === 0) {
      onChange("");
      setOpen(false);
      return;
    }
    const location = filtered[index - offset];
    if (!location) return;
    onChange(location.id);
    setOpen(false);
    setQuery("");
  }

  const { activeIndex, setActiveIndex, handleKeyDown } = useDropdownKeyboard({
    count: filtered.length,
    onSelect: (index) => chooseIndex(index + offset),
    onClose: () => setOpen(false),
  });

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (adding) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const next =
        event.key === "ArrowDown"
          ? itemCount === 0
            ? -1
            : (activeIndex + 1) % itemCount
          : event.key === "ArrowUp"
            ? itemCount === 0
              ? -1
              : activeIndex <= 0
                ? itemCount - 1
                : activeIndex - 1
            : event.key === "Home"
              ? itemCount > 0
                ? 0
                : -1
              : itemCount > 0
                ? itemCount - 1
                : -1;
      setActiveIndex(next);
    } else if (event.key === "Enter") {
      if (activeIndex >= 0 && activeIndex < itemCount) {
        event.preventDefault();
        chooseIndex(activeIndex);
      }
    } else {
      handleKeyDown(event);
    }
  }

  const display = selectedLabel || (selected ? bmvLocationLabel(selected) : placeholder);
  const suffix = id ?? "select";

  return (
    <div ref={anchorRef} className="relative min-w-0">
      <DropdownTrigger
        id={id}
        display={display}
        hasValue={Boolean(value)}
        open={open}
        disabled={disabled}
        onToggle={() => setOpen((current) => !current)}
        onClear={
          allowClear
            ? () => {
                onChange("");
                setOpen(false);
              }
            : undefined
        }
        clearLabel="Clear BMV location"
        title={selectedLabel || (selected ? bmvLocationLabel(selected) : undefined)}
      />
      <DropdownMenu
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        minWidth={300}
        maxWidth={540}
        ariaLabel="BMV locations"
      >
        <div className="dropdown-search-wrap">
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(-1);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search BMV locations by name, city, state or ZIP…"
            className="dropdown-search"
            aria-label="Search BMV locations"
          />
        </div>

        <div className="dropdown-list">
          {allowCreate ? (
            <div className="border-b border-slate-100 p-2 pb-3">
              {adding ? (
                <div className="space-y-3 rounded-lg bg-slate-50 p-2.5">
                  <p className="text-xs font-semibold text-slate-700">Add New BMV Location</p>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label className="label text-xs" htmlFor={`bmv-new-name-${suffix}`}>
                        Location name
                      </label>
                      <input
                        id={`bmv-new-name-${suffix}`}
                        autoFocus
                        className={`input ${fieldErrors.name ? "input-error" : ""}`}
                        value={draft.name}
                        onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                      />
                      {fieldErrors.name ? <p className="field-error">{fieldErrors.name}</p> : null}
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`bmv-new-state-${suffix}`}>
                        State
                      </label>
                      <select
                        id={`bmv-new-state-${suffix}`}
                        className={`input ${fieldErrors.state ? "input-error" : ""}`}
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
                      <label className="label text-xs" htmlFor={`bmv-new-city-${suffix}`}>
                        City
                      </label>
                      <input
                        id={`bmv-new-city-${suffix}`}
                        className={`input ${fieldErrors.city ? "input-error" : ""}`}
                        value={draft.city}
                        onChange={(event) => setDraft({ ...draft, city: event.target.value })}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="label text-xs" htmlFor={`bmv-new-street-${suffix}`}>
                        Street address
                      </label>
                      <input
                        id={`bmv-new-street-${suffix}`}
                        className={`input ${fieldErrors.street_address ? "input-error" : ""}`}
                        value={draft.street_address}
                        onChange={(event) => setDraft({ ...draft, street_address: event.target.value })}
                      />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`bmv-new-zip-${suffix}`}>
                        ZIP code
                      </label>
                      <input
                        id={`bmv-new-zip-${suffix}`}
                        className={`input ${fieldErrors.zip ? "input-error" : ""}`}
                        value={draft.zip}
                        onChange={(event) => setDraft({ ...draft, zip: event.target.value })}
                      />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`bmv-new-phone-${suffix}`}>
                        Phone number
                      </label>
                      <input
                        id={`bmv-new-phone-${suffix}`}
                        className={`input ${fieldErrors.phone ? "input-error" : ""}`}
                        value={draft.phone}
                        onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="label text-xs" htmlFor={`bmv-new-notes-${suffix}`}>
                        Notes
                      </label>
                      <textarea
                        id={`bmv-new-notes-${suffix}`}
                        className="input min-h-[72px]"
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
          ) : null}

          <div role="listbox" aria-label="BMV locations">
            {showClearOption ? (
              <button
                type="button"
                role="option"
                aria-selected={false}
                onMouseEnter={() => setActiveIndex(0)}
                onClick={() => chooseIndex(0)}
                className={`dropdown-option ${activeIndex === 0 && !adding ? "is-active" : ""}`}
              >
                <span className="dropdown-option-title">{emptyLabel}</span>
              </button>
            ) : null}
            {filtered.length === 0 ? (
              <p className="dropdown-empty">No saved BMV locations yet.</p>
            ) : (
              filtered.map((location, index) => {
                const itemIndex = index + offset;
                return (
                  <button
                    key={location.id}
                    type="button"
                    role="option"
                    aria-selected={location.id === value}
                    onMouseEnter={() => setActiveIndex(itemIndex)}
                    onClick={() => chooseIndex(itemIndex)}
                    className={`dropdown-option dropdown-option-multiline ${
                      location.id === value ? "is-selected" : ""
                    } ${activeIndex === itemIndex && !adding ? "is-active" : ""}`}
                  >
                    <span className="dropdown-option-title">{location.name}</span>
                    <span className="dropdown-option-subtitle">
                      {[location.street_address, location.city, location.state, location.zip].filter(Boolean).join(", ") ||
                        "No address saved"}
                      {location.active === false ? " · Inactive" : ""}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="dropdown-footer">
          <a
            href="/settings/bmv-locations"
            target="_blank"
            rel="noopener noreferrer"
            className="dropdown-footer-link"
          >
            Manage BMV locations
          </a>
        </div>
      </DropdownMenu>
    </div>
  );
}
