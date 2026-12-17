"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDownIcon, XIcon } from "./Icons";
import type { Deal } from "@/lib/deals";

export function DealPicker({
  value,
  initialLabel,
  customerId,
  onChange,
  placeholder = "Select existing deal…",
}: {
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
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedLabel(initialLabel ?? "");
  }, [initialLabel]);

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
          {value && selectedLabel ? selectedLabel : placeholder}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {value ? (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear selected deal"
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
              placeholder="Search deal number, customer, VIN or location…"
              className="input py-2"
            />
          </div>
          <div>
            {loading ? <p className="px-3 py-2 text-sm text-slate-400">Searching…</p> : null}
            {!loading && deals.length === 0 ? (
              <p className="px-3 py-2 text-sm text-slate-400">
                No existing deals found. Enter a new deal number manually.
              </p>
            ) : (
              deals.map((deal) => (
                <button
                  key={deal.id}
                  type="button"
                  onClick={() => choose(deal)}
                  className={`block min-h-[44px] w-full px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                    deal.id === value ? "bg-brand-50 font-semibold" : ""
                  }`}
                >
                  <span className="block truncate font-medium text-slate-800">{deal.deal_number}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {[deal.customer_name, deal.vehicle_label, deal.vin, deal.dealership_location]
                      .filter(Boolean)
                      .join(" · ")}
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
