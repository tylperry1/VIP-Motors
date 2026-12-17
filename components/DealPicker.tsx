"use client";

import { useEffect, useRef, useState } from "react";
import { DropdownMenu, DropdownTrigger, useDropdownKeyboard } from "./Dropdown";
import type { Deal } from "@/lib/deals";

export function DealPicker({
  id,
  value,
  initialLabel,
  customerId,
  onChange,
  placeholder = "Select existing deal…",
}: {
  id?: string;
  value: string;
  initialLabel?: string;
  customerId?: string;
  onChange: (deal: Deal | null) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedLabel, setSelectedLabel] = useState(initialLabel ?? "");
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedLabel(initialLabel ?? "");
  }, [initialLabel]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ search: query.trim() });
        if (customerId) params.set("customerId", customerId);
        const response = await fetch(`/api/deals?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) {
          const data = (await response.json()) as { deals: Deal[] };
          setDeals(data.deals ?? []);
        }
      } catch (error) {
        if ((error as Error).name !== "AbortError") setDeals([]);
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, customerId]);

  function choose(deal: Deal) {
    setSelectedLabel(deal.deal_number);
    onChange(deal);
    setOpen(false);
    setQuery("");
  }

  function clear() {
    setSelectedLabel("");
    onChange(null);
  }

  const { activeIndex, setActiveIndex, handleKeyDown } = useDropdownKeyboard({
    count: deals.length,
    onSelect: (index) => {
      const deal = deals[index];
      if (deal) choose(deal);
    },
    onClose: () => setOpen(false),
  });

  return (
    <div ref={anchorRef} className="relative min-w-0">
      <DropdownTrigger
        id={id}
        display={value && selectedLabel ? selectedLabel : placeholder}
        hasValue={Boolean(value)}
        open={open}
        onToggle={() => setOpen((current) => !current)}
        onClear={clear}
        clearLabel="Clear selected deal"
        title={value && selectedLabel ? selectedLabel : undefined}
      />
      <DropdownMenu
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        minWidth={280}
        maxWidth={540}
        ariaLabel="Deal search results"
      >
        <div className="dropdown-search-wrap">
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search deal number, customer, VIN or location…"
            className="dropdown-search"
            aria-label="Search deals"
          />
        </div>
        <div className="dropdown-list" role="listbox" aria-label="Deals">
          {loading ? <p className="dropdown-empty">Searching…</p> : null}
          {!loading && deals.length === 0 ? (
            <p className="dropdown-empty">No existing deals found. Enter a new deal number manually.</p>
          ) : null}
          {!loading
            ? deals.map((deal, index) => (
                <button
                  key={deal.id}
                  type="button"
                  role="option"
                  aria-selected={deal.id === value}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(deal)}
                  className={`dropdown-option ${deal.id === value ? "is-selected" : ""} ${
                    activeIndex === index ? "is-active" : ""
                  }`}
                >
                  <span className="dropdown-option-title font-medium">{deal.deal_number}</span>
                  <span className="dropdown-option-subtitle">
                    {[deal.customer_name, deal.vehicle_label, deal.vin, deal.dealership_location]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              ))
            : null}
        </div>
      </DropdownMenu>
    </div>
  );
}
