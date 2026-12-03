"use client";

import { useEffect, useRef, useState } from "react";
import { SearchIcon, XIcon } from "./Icons";
import type { CustomerDeal } from "@/lib/customers";

type Props = {
  value: string;
  onChange: (dealId: string, deal: CustomerDeal | null) => void;
  label?: string;
  error?: string;
  customerId?: string;
};

export function DealPicker({ value, onChange, label = "Deal", error, customerId = "" }: Props) {
  const [selected, setSelected] = useState<CustomerDeal | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CustomerDeal[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  useEffect(() => {
    if (!value || selected?.id === value) return;
    let cancelled = false;
    fetch(`/api/deals/${value}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { deal?: CustomerDeal } | null) => {
        if (!cancelled && payload?.deal) setSelected(payload.deal);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [value, selected?.id]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ search: query });
        if (customerId) params.set("customerId", customerId);
        const response = await fetch(`/api/deals?${params}`, { cache: "no-store" });
        const payload = (await response.json().catch(() => ({}))) as { deals?: CustomerDeal[] };
        setResults(payload.deals ?? []);
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [open, query, customerId]);

  function choose(deal: CustomerDeal) {
    setSelected(deal);
    onChange(deal.id, deal);
    setOpen(false);
    setQuery("");
  }

  return (
    <div ref={containerRef} className="relative">
      <label className="label">
        {label} <span className="text-slate-400">(optional)</span>
      </label>
      {selected ? (
        <div className={`flex items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 ${error ? "border-red-300" : "border-slate-300"}`}>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900">Deal {selected.deal_number}</p>
            <p className="truncate text-xs text-slate-500">
              {selected.vin ? `${selected.year} ${selected.make} ${selected.model} · ${selected.vin}` : "No vehicle linked"}
            </p>
          </div>
          <button
            type="button"
            className="icon-button h-7 w-7"
            onClick={() => {
              setSelected(null);
              onChange("", null);
            }}
            aria-label="Clear deal"
          >
            <XIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={`input flex items-center justify-between text-left ${error ? "input-error" : ""}`}
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
        >
          <span className="text-slate-500">Search deal number, VIN or customer…</span>
          <SearchIcon className="h-4 w-4 text-slate-400" />
        </button>
      )}
      {error ? <p className="field-error">{error}</p> : null}

      {open ? (
        <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              autoFocus
              type="search"
              className="input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Deal number, VIN or customer"
            />
          </div>
          <ul className="max-h-60 overflow-y-auto">
            {loading ? <li className="px-3 py-2 text-sm text-slate-500">Searching…</li> : null}
            {!loading && results.length === 0 ? (
              <li className="px-3 py-2 text-sm text-slate-500">No deals found.</li>
            ) : null}
            {results.map((deal) => (
              <li key={deal.id}>
                <button
                  type="button"
                  className="block w-full border-b border-slate-50 px-3 py-2 text-left last:border-0 hover:bg-slate-50"
                  onClick={() => choose(deal)}
                >
                  <span className="block text-sm font-semibold text-slate-900">Deal {deal.deal_number}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {deal.vin ? `${deal.year} ${deal.make} ${deal.model} · ${deal.vin}` : "No vehicle linked"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
