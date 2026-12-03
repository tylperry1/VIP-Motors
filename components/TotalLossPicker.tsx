"use client";

import { useEffect, useRef, useState } from "react";
import { SearchIcon, XIcon } from "./Icons";
import type { TotalLossCase } from "@/lib/total-loss";

type Props = {
  value: string;
  onChange: (caseId: string, totalLossCase: TotalLossCase | null) => void;
  error?: string;
};

export function TotalLossPicker({ value, onChange, error }: Props) {
  const [selected, setSelected] = useState<TotalLossCase | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<TotalLossCase[]>([]);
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
    fetch(`/api/total-loss/${value}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { case?: TotalLossCase } | null) => {
        if (!cancelled && payload?.case) setSelected(payload.case);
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
        const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { cache: "no-store" });
        const payload = (await response.json().catch(() => ({}))) as { totalLossCases?: TotalLossCase[] };
        setResults(payload.totalLossCases ?? []);
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [open, query]);

  function choose(totalLossCase: TotalLossCase) {
    setSelected(totalLossCase);
    onChange(totalLossCase.id, totalLossCase);
    setOpen(false);
    setQuery("");
  }

  return (
    <div ref={containerRef} className="relative">
      <label className="label">
        Total-Loss Case <span className="text-slate-400">(optional)</span>
      </label>
      {selected ? (
        <div className={`flex items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 ${error ? "border-red-300" : "border-slate-300"}`}>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">
              {selected.insurance_company} · {selected.claim_number ?? "No claim #"}
            </p>
            <p className="truncate text-xs text-slate-500">
              {selected.vin} · {selected.customer_name}
            </p>
          </div>
          <button
            type="button"
            className="icon-button h-7 w-7"
            onClick={() => {
              setSelected(null);
              onChange("", null);
            }}
            aria-label="Clear total-loss case"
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
          <span className="text-slate-500">Search claim, insurer, customer or VIN…</span>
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
              placeholder="Claim number, insurer, customer or VIN"
            />
          </div>
          <ul className="max-h-60 overflow-y-auto">
            {loading ? <li className="px-3 py-2 text-sm text-slate-500">Searching…</li> : null}
            {!loading && results.length === 0 ? (
              <li className="px-3 py-2 text-sm text-slate-500">No total-loss cases found.</li>
            ) : null}
            {results.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="block w-full border-b border-slate-50 px-3 py-2 text-left last:border-0 hover:bg-slate-50"
                  onClick={() => choose(entry)}
                >
                  <span className="block truncate text-sm font-semibold text-slate-900">
                    {entry.insurance_company} · {entry.claim_number ?? "No claim #"}
                  </span>
                  <span className="block truncate text-xs text-slate-500">
                    {entry.vin} · {entry.customer_name}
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
