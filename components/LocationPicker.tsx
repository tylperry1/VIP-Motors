"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDownIcon, SearchIcon, XIcon } from "./Icons";

export type LocationOption = { id: string; location_name: string; active: boolean };

type Props = {
  id?: string;
  value: string;
  onChange: (locationId: string) => void;
  options: LocationOption[];
  label?: string;
  placeholder?: string;
  emptyLabel?: string;
  allowEmpty?: boolean;
  required?: boolean;
  error?: string;
  helpText?: string;
  disabled?: boolean;
};

/**
 * A searchable location selector. The list is intentionally local: there are
 * only a handful of dealership locations and filtering them client-side keeps
 * the form responsive without another request.
 */
export function LocationPicker({
  id,
  value,
  onChange,
  options,
  label = "Dealership Location",
  placeholder = "Select dealership location",
  emptyLabel = "No location",
  allowEmpty = false,
  required = false,
  error,
  helpText,
  disabled = false,
}: Props) {
  const generatedId = useId();
  const inputId = id ?? `location-${generatedId}`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const selected = options.find((option) => option.id === value) ?? null;

  useEffect(() => {
    function onDocumentClick(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocumentClick);
    return () => document.removeEventListener("mousedown", onDocumentClick);
  }, []);

  useEffect(() => {
    if (open) {
      setQuery("");
      window.setTimeout(() => searchRef.current?.focus(), 0);
    }
  }, [open]);

  const filtered = options.filter((option) => {
    const term = query.trim().toLowerCase();
    if (!term) return true;
    return option.location_name.toLowerCase().includes(term);
  });

  function choose(locationId: string) {
    onChange(locationId);
    setOpen(false);
    setQuery("");
  }

  return (
    <div ref={containerRef} className="relative">
      <label htmlFor={inputId} className="label">
        {label} {required ? <span className="text-red-500">*</span> : <span className="text-slate-400">(optional)</span>}
      </label>

      <button
        id={inputId}
        type="button"
        disabled={disabled}
        className={`input flex items-center justify-between gap-2 text-left ${error ? "input-error" : ""} ${
          disabled ? "cursor-not-allowed opacity-60" : ""
        }`}
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}${selected ? `, ${selected.location_name}` : ""}`}
      >
        <span className={selected ? "truncate text-slate-900" : "truncate text-slate-500"}>
          {selected ? selected.location_name : allowEmpty ? emptyLabel : placeholder}
          {selected && !selected.active ? " (inactive)" : ""}
        </span>
        <ChevronDownIcon className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {error ? <p className="field-error">{error}</p> : null}
      {helpText ? <p className="mt-1 text-xs text-slate-500">{helpText}</p> : null}

      {open ? (
        <div className="absolute z-40 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="relative border-b border-slate-100 p-2">
            <SearchIcon className="pointer-events-none absolute left-4 top-5 h-4 w-4 text-slate-400" />
            <input
              ref={searchRef}
              type="search"
              className="input pl-9"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setOpen(false);
                  return;
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (filtered[0]) choose(filtered[0].id);
                  else if (allowEmpty) choose("");
                }
              }}
              placeholder="Search locations"
              aria-label="Search dealership locations"
              autoComplete="off"
            />
            {query ? (
              <button
                type="button"
                className="absolute right-3 top-3 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                aria-label="Clear location search"
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          <ul role="listbox" className="max-h-56 overflow-y-auto">
            {allowEmpty ? (
              <li>
                <button
                  type="button"
                  role="option"
                  aria-selected={!value}
                  className={`flex w-full items-center px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                    !value ? "font-semibold text-brand-700" : "text-slate-700"
                  }`}
                  onClick={() => choose("")}
                >
                  {emptyLabel}
                </button>
              </li>
            ) : null}
            {filtered.map((option) => (
              <li key={option.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={option.id === value}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                    option.id === value ? "font-semibold text-brand-700" : "text-slate-700"
                  }`}
                  onClick={() => choose(option.id)}
                >
                  <span className="truncate">{option.location_name}</span>
                  {option.active ? null : <span className="shrink-0 text-[10px] uppercase tracking-wide text-slate-400">Inactive</span>}
                </button>
              </li>
            ))}
            {filtered.length === 0 && !allowEmpty ? (
              <li className="px-3 py-3 text-sm text-slate-500">No locations match.</li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
