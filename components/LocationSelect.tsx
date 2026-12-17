"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DropdownMenu, DropdownTrigger, useDropdownKeyboard } from "./Dropdown";
import { PlusIcon } from "./Icons";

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
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setAdding(false);
      setCreateError(null);
    }
  }, [open]);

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

  const showClearOption = allowClear && query.trim() === "";
  const offset = showClearOption ? 1 : 0;
  const itemCount = offset + filtered.length;

  function chooseIndex(index: number) {
    if (showClearOption && index === 0) {
      onChange("");
      setOpen(false);
      return;
    }
    const name = filtered[index - offset];
    if (!name) return;
    onChange(name);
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

  return (
    <div ref={anchorRef} className="relative min-w-0">
      <DropdownTrigger
        id={id}
        display={value || placeholder}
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
        clearLabel="Clear location"
        title={value || undefined}
      />
      <DropdownMenu
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        minWidth={260}
        maxWidth={460}
        ariaLabel="Locations"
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
            placeholder="Search locations…"
            className="dropdown-search"
            aria-label="Search locations"
          />
        </div>

        {allowAdd ? (
          <div className="dropdown-section">
            {adding ? (
              <div className="space-y-3 rounded-lg bg-slate-50 p-2.5">
                <input
                  autoFocus
                  className={`input ${createError ? "input-error" : ""}`}
                  placeholder="New location name"
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void createLocation();
                    }
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setAdding(false);
                      setCreateError(null);
                    }
                  }}
                  aria-label="New location name"
                />
                {createError ? <p className="field-error">{createError}</p> : null}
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

        <div className="dropdown-list" role="listbox" aria-label="Locations">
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
            <p className="dropdown-empty">No locations found.</p>
          ) : (
            filtered.map((name, index) => {
              const itemIndex = index + offset;
              return (
                <button
                  key={name}
                  type="button"
                  role="option"
                  aria-selected={name === value}
                  onMouseEnter={() => setActiveIndex(itemIndex)}
                  onClick={() => chooseIndex(itemIndex)}
                  className={`dropdown-option ${name === value ? "is-selected" : ""} ${
                    activeIndex === itemIndex && !adding ? "is-active" : ""
                  }`}
                >
                  <span className="dropdown-option-title">{name}</span>
                </button>
              );
            })
          )}
        </div>
      </DropdownMenu>
    </div>
  );
}
