"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDownIcon, XIcon } from "./Icons";

export type VehicleOption = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  label: string;
  deal_number?: string | null;
  title_state?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_dealership_location?: string | null;
  dealership_location_id?: string | null;
  dealership_location?: string | null;
};

export function VehiclePicker({
  value,
  initialLabel,
  initialSublabel,
  onChange,
  placeholder = "Search by VIN, year, make or model…",
  customerId,
}: {
  value: string;
  initialLabel?: string;
  initialSublabel?: string;
  onChange: (vehicle: VehicleOption | null) => void;
  placeholder?: string;
  customerId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<VehicleOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedLabel, setSelectedLabel] = useState(initialLabel ?? "");
  const [selectedSublabel, setSelectedSublabel] = useState(initialSublabel ?? "");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedLabel(initialLabel ?? "");
    setSelectedSublabel(initialSublabel ?? "");
  }, [initialLabel, initialSublabel]);

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ options: "1", search: query.trim() });
        if (customerId) params.set("customerId", customerId);
        const response = await fetch(`/api/vehicles?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) {
          const data = (await response.json()) as { options: VehicleOption[] };
          setOptions(data.options ?? []);
        }
      } catch (error) {
        if ((error as Error).name !== "AbortError") setOptions([]);
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, customerId]);

  function choose(option: VehicleOption) {
    setSelectedLabel(option.label || option.vin);
    setSelectedSublabel(option.vin);
    onChange(option);
    setOpen(false);
    setQuery("");
  }

  function clear() {
    setSelectedLabel("");
    setSelectedSublabel("");
    onChange(null);
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="input flex items-center justify-between gap-2 !py-0 text-left"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={`truncate ${value && selectedLabel ? "" : "text-slate-400"}`}>
          {value && selectedLabel ? `${selectedLabel}${selectedSublabel ? ` · ${selectedSublabel}` : ""}` : placeholder}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {value ? (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear vehicle"
              onClick={(event) => {
                event.stopPropagation();
                clear();
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  clear();
                }
              }}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <XIcon className="h-3.5 w-3.5" />
            </span>
          ) : null}
          <ChevronDownIcon className="h-4 w-4 text-slate-400" />
        </span>
      </button>

      {open ? (
        <div className="absolute left-0 right-0 z-40 mt-1 max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Type to search vehicles…"
              className="input py-2"
            />
          </div>
          <div>
            {loading ? <p className="px-3 py-2 text-sm text-slate-400">Searching…</p> : null}
            {!loading && options.length === 0 ? (
              <p className="px-3 py-2 text-sm text-slate-400">No vehicles found.</p>
            ) : (
              options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => choose(option)}
                  className={`block min-h-[44px] w-full px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                    option.id === value ? "bg-brand-50 font-semibold" : ""
                  }`}
                >
                  <span className="block truncate text-slate-800">{option.label}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {option.vin}
                    {option.deal_number ? ` · Deal ${option.deal_number}` : ""}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
