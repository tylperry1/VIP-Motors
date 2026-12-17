"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDownIcon, PlusIcon } from "./Icons";

export type LocationOption = {
  id?: string;
  name: string;
  active?: boolean;
};

/** Searchable dropdown fed by the central locations directory. */
export function LocationSelect({
  id,
  value,
  onChange,
  locations,
  placeholder = "Select a location…",
  emptyLabel = "None",
  allowClear = true,
  allowAdd = true,
  disabled = false,
}: {
  id?: string;
  value: string;
  onChange: (name: string) => void;
  locations: LocationOption[];
  placeholder?: string;
  emptyLabel?: string;
  allowClear?: boolean;
  allowAdd?: boolean;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [extra, setExtra] = useState<LocationOption[]>([]);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setAdding(false);
      setCreateError(null);
    }
  }, [open]);

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const location of [...locations, ...extra]) {
      const key = location.name.toLowerCase();
      if (location.active === false && key !== value.toLowerCase()) continue;
      map.set(key, location.name);
    }
    if (value && !map.has(value.toLowerCase())) map.set(value.toLowerCase(), value);
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [locations, extra, value]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return names;
    return names.filter((name) => name.toLowerCase().includes(term));
  }, [names, query]);

  async function createLocation() {
    const name = newName.trim();
    if (!name) {
      setCreateError("Enter a location name.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const response = await fetch("/api/locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        location?: { id: string; name: string; active: boolean };
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.location) {
        setCreateError(data.fields?.name ?? data.error ?? "Unable to add the location.");
        return;
      }
      const created = data.location;
      setExtra((current) => [
        ...current.filter((item) => item.name.toLowerCase() !== created.name.toLowerCase()),
        { id: created.id, name: created.name, active: true },
      ]);
      onChange(created.name);
      setOpen(false);
      setAdding(false);
      setNewName("");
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
        <span className={`truncate ${value ? "" : "text-slate-400"}`}>{value || placeholder}</span>
        <ChevronDownIcon className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      {open ? (
        <div className="absolute left-0 right-0 z-50 mt-1 max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search locations…"
              className="input py-2"
              aria-label="Search locations"
            />
          </div>

          {allowAdd ? (
            <div className="border-b border-slate-100 p-2">
              {adding ? (
                <div className="space-y-2 rounded-lg bg-slate-50 p-2">
                  <input
                    autoFocus
                    className="input py-2"
                    placeholder="New location name"
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void createLocation();
                      }
                    }}
                  />
                  {createError ? <p className="text-xs font-medium text-red-600">{createError}</p> : null}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn-primary px-3 py-1.5 text-xs"
                      disabled={creating}
                      onClick={() => void createLocation()}
                    >
                      {creating ? "Saving…" : "Save location"}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary px-3 py-1.5 text-xs"
                      disabled={creating}
                      onClick={() => {
                        setAdding(false);
                        setCreateError(null);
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
                    setNewName(query.trim());
                    setCreateError(null);
                  }}
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  Add new location
                </button>
              )}
            </div>
          ) : null}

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
              <p className="px-3 py-2 text-sm text-slate-400">No locations found.</p>
            ) : (
              filtered.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="option"
                  aria-selected={name === value}
                  onClick={() => {
                    onChange(name);
                    setOpen(false);
                  }}
                  className={`block min-h-[44px] w-full px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                    name === value ? "bg-brand-50 font-semibold" : ""
                  }`}
                >
                  <span className="block truncate text-slate-800">{name}</span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
