"use client";

import { useEffect, useRef, useState } from "react";
import { DropdownMenu, DropdownTrigger, useDropdownKeyboard } from "./Dropdown";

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
  id,
  value,
  initialLabel,
  initialSublabel,
  onChange,
  placeholder = "Search vehicles…",
  customerId,
}: {
  id?: string;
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
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedLabel(initialLabel ?? "");
    setSelectedSublabel(initialSublabel ?? "");
  }, [initialLabel, initialSublabel]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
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

  const { activeIndex, setActiveIndex, handleKeyDown } = useDropdownKeyboard({
    count: options.length,
    onSelect: (index) => {
      const option = options[index];
      if (option) choose(option);
    },
    onClose: () => setOpen(false),
  });

  const display = value && selectedLabel ? selectedLabel : placeholder;
  const fullDisplay = value && selectedLabel ? `${selectedLabel}${selectedSublabel ? ` · ${selectedSublabel}` : ""}` : undefined;

  return (
    <div ref={anchorRef} className="relative min-w-0">
      <DropdownTrigger
        id={id}
        display={display}
        hasValue={Boolean(value)}
        open={open}
        onToggle={() => setOpen((current) => !current)}
        onClear={clear}
        clearLabel="Clear vehicle"
        title={fullDisplay}
      />
      <DropdownMenu
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        minWidth={280}
        maxWidth={540}
        ariaLabel="Vehicle search results"
      >
        <div className="dropdown-search-wrap">
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type to search vehicles…"
            className="dropdown-search"
            aria-label="Search vehicles"
          />
        </div>
        <div className="dropdown-list" role="listbox" aria-label="Vehicles">
          {loading ? <p className="dropdown-empty">Searching…</p> : null}
          {!loading && options.length === 0 ? <p className="dropdown-empty">No vehicles found.</p> : null}
          {!loading
            ? options.map((option, index) => (
                <button
                  key={option.id}
                  type="button"
                  role="option"
                  aria-selected={option.id === value}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(option)}
                  className={`dropdown-option ${option.id === value ? "is-selected" : ""} ${
                    activeIndex === index ? "is-active" : ""
                  }`}
                >
                  <span className="dropdown-option-title">{option.label}</span>
                  <span className="dropdown-option-subtitle">
                    {option.vin}
                    {option.deal_number ? ` · Deal ${option.deal_number}` : ""}
                  </span>
                </button>
              ))
            : null}
        </div>
      </DropdownMenu>
    </div>
  );
}
