"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SearchIcon, XIcon } from "./Icons";
import { QrScannerButton } from "./VehicleQrScanner";

type SearchResult = {
  id: string;
  title: string;
  subtitle?: string;
  href: string;
};

type SearchGroup = {
  key: string;
  label: string;
  results: SearchResult[];
};

export function HeaderSearch({ className = "", canScan = false }: { className?: string; canScan?: boolean }) {
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setGroups([]);
      setLoading(false);
      setError("");
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(term)}`, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (!response.ok) throw new Error("Search failed");
        const data = (await response.json()) as { groups?: SearchGroup[] };
        setGroups(Array.isArray(data.groups) ? data.groups : []);
        setOpen(true);
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") return;
        setGroups([]);
        setError("Search is unavailable right now.");
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const hasResults = groups.some((group) => group.results.length > 0);
  const term = query.trim();

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className}`} data-global-search="1">
      <div className="flex min-w-0 items-center gap-1.5">
      <form
        role="search"
        className="relative min-w-0 flex-1"
        onSubmit={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
      >
        <label htmlFor="global-search-input" className="sr-only">
          Search VIP Motors
        </label>
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          id="global-search-input"
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            if (term.length >= 2) setOpen(true);
          }}
          placeholder="Search VIN, title #, customer, employee, dealer…"
          className="input h-10 w-full pl-9 pr-11 text-sm sm:pr-8"
          autoComplete="off"
          autoCapitalize="characters"
          enterKeyHint="search"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:h-7 sm:w-7"
            onClick={() => {
              setQuery("");
              setGroups([]);
              setOpen(false);
            }}
          >
            <XIcon className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </form>
      {canScan ? <QrScannerButton variant="icon" /> : null}
      </div>

      {open && term.length >= 2 ? (
        <div
          role="listbox"
          aria-label="Search results"
          data-search-results="1"
          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl sm:min-w-[360px]"
        >
          {loading ? (
            <p className="px-2 py-3 text-sm text-slate-500">Searching…</p>
          ) : error ? (
            <p className="px-2 py-3 text-sm text-red-700">{error}</p>
          ) : !hasResults ? (
            <p className="px-2 py-3 text-sm text-slate-500">No matching records you can access.</p>
          ) : (
            <div className="space-y-2">
              {groups
                .filter((group) => group.results.length > 0)
                .map((group) => (
                  <div key={group.key}>
                    <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">{group.label}</p>
                    <ul className="space-y-0.5">
                      {group.results.map((result) => (
                        <li key={`${group.key}-${result.id}`}>
                          <Link
                            href={result.href}
                            data-search-result={group.key}
                            onClick={() => setOpen(false)}
                            className="flex min-h-[44px] flex-col justify-center rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50"
                          >
                            <span className="truncate font-semibold text-slate-900">{result.title}</span>
                            {result.subtitle ? (
                              <span className="truncate text-xs text-slate-500">{result.subtitle}</span>
                            ) : null}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
