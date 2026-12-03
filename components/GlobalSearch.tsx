"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SearchIcon, XIcon } from "./Icons";
import type { GlobalSearchResults } from "@/lib/search";

const EMPTY: GlobalSearchResults = {
  query: "",
  customers: [],
  vehicles: [],
  deals: [],
  totalLossCases: [],
};

export function GlobalSearch() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GlobalSearchResults>(EMPTY);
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
    const term = query.trim();
    if (term.length < 2) {
      setResults(EMPTY);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(term)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) setResults((await response.json()) as GlobalSearchResults);
      } catch (error) {
        if ((error as Error).name !== "AbortError") setResults(EMPTY);
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const total =
    results.customers.length +
    results.vehicles.length +
    results.deals.length +
    results.totalLossCases.length;

  return (
    <div ref={containerRef} className="relative w-full max-w-xl">
      <SearchIcon className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
      <input
        type="search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => query.trim().length >= 2 && setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
        placeholder="Search customer, phone, email, VIN, deal or claim…"
        aria-label="Global search"
        className="input py-2 pl-9 pr-9"
      />
      {query ? (
        <button
          type="button"
          onClick={() => {
            setQuery("");
            setResults(EMPTY);
            setOpen(false);
          }}
          className="absolute right-2 top-2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          aria-label="Clear search"
        >
          <XIcon className="h-3.5 w-3.5" />
        </button>
      ) : null}

      {open && query.trim().length >= 2 ? (
        <div className="absolute left-0 right-0 z-50 mt-1 max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
          {loading ? <p className="px-4 py-3 text-sm text-slate-500">Searching…</p> : null}
          {!loading && total === 0 ? (
            <p className="px-4 py-4 text-sm text-slate-500">No records match “{query.trim()}”.</p>
          ) : null}

          {results.customers.length > 0 ? (
            <section>
              <p className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Customers
              </p>
              {results.customers.map((customer) => (
                <Link
                  key={customer.id}
                  href={`/customers/${customer.id}`}
                  onClick={() => setOpen(false)}
                  className="block border-b border-slate-50 px-4 py-2.5 hover:bg-slate-50"
                >
                  <p className="text-sm font-semibold text-slate-900">
                    {customer.first_name} {customer.last_name}
                  </p>
                  <p className="text-xs text-slate-500">
                    {customer.customer_number}
                    {customer.phone ? ` · ${customer.phone}` : ""}
                    {customer.email ? ` · ${customer.email}` : ""}
                  </p>
                </Link>
              ))}
            </section>
          ) : null}

          {results.vehicles.length > 0 ? (
            <section>
              <p className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Vehicles
              </p>
              {results.vehicles.map((vehicle) => (
                <Link
                  key={vehicle.id}
                  href={`/vehicles/${vehicle.id}`}
                  onClick={() => setOpen(false)}
                  className="block border-b border-slate-50 px-4 py-2.5 hover:bg-slate-50"
                >
                  <p className="text-sm font-semibold text-slate-900">
                    {vehicle.year} {vehicle.make} {vehicle.model}
                  </p>
                  <p className="text-xs text-slate-500">
                    {vehicle.vin}
                    {vehicle.customer_name ? ` · ${vehicle.customer_name}` : ""}
                    {vehicle.deal_number ? ` · Deal ${vehicle.deal_number}` : ""}
                  </p>
                </Link>
              ))}
            </section>
          ) : null}

          {results.deals.length > 0 ? (
            <section>
              <p className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Deals
              </p>
              {results.deals.map((deal) => (
                <Link
                  key={deal.id}
                  href={`/deals/${deal.id}`}
                  onClick={() => setOpen(false)}
                  className="block border-b border-slate-50 px-4 py-2.5 hover:bg-slate-50"
                >
                  <p className="text-sm font-semibold text-slate-900">Deal {deal.deal_number}</p>
                  <p className="text-xs text-slate-500">
                    {deal.vin ? `${deal.year} ${deal.make} ${deal.model} · ${deal.vin}` : "No vehicle linked"}
                  </p>
                </Link>
              ))}
            </section>
          ) : null}

          {results.totalLossCases.length > 0 ? (
            <section>
              <p className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total-loss cases
              </p>
              {results.totalLossCases.map((entry) => (
                <Link
                  key={entry.id}
                  href={`/total-loss/${entry.id}`}
                  onClick={() => setOpen(false)}
                  className="block border-b border-slate-50 px-4 py-2.5 last:border-b-0 hover:bg-slate-50"
                >
                  <p className="text-sm font-semibold text-slate-900">
                    {entry.insurance_company} · {entry.claim_number ?? "No claim #"}
                  </p>
                  <p className="text-xs text-slate-500">
                    {entry.vin} · {entry.customer_name ?? "No customer"}
                  </p>
                </Link>
              ))}
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
