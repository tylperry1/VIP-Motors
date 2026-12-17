"use client";

import { createContext, useContext, useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { MapPinIcon } from "./Icons";

export type ClientLocationOption = {
  id: string;
  name: string;
};

type GlobalLocationContextValue = {
  value: string;
  label: string;
  locations: ClientLocationOption[];
  busy: boolean;
  error: string | null;
  setValue: (next: string) => Promise<void>;
};

const GlobalLocationContext = createContext<GlobalLocationContextValue | null>(null);

function labelFor(value: string, locations: ClientLocationOption[]): string {
  if (value === "all" || !value) return "All Locations";
  if (value === "unassigned") return "Unassigned";
  return locations.find((location) => location.id === value)?.name ?? "All Locations";
}

export function GlobalLocationProvider({
  initialValue,
  locations,
  children,
}: {
  initialValue: string;
  locations: ClientLocationOption[];
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [value, setValueState] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValueState(initialValue);
  }, [initialValue]);

  const label = useMemo(() => labelFor(value, locations), [value, locations]);

  async function setValue(next: string) {
    if (busy || next === value) return;
    const previous = value;
    setValueState(next);
    setError(null);
    setBusy(true);
    try {
      const response = await fetch("/api/location-filter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: next }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        selection?: { value?: string };
      };
      if (!response.ok) {
        setValueState(previous);
        setError(data.error ?? "Unable to change the location filter.");
        return;
      }
      if (typeof data.selection?.value === "string") setValueState(data.selection.value);
      router.refresh();
    } catch {
      setValueState(previous);
      setError("Network error. The location filter was not changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlobalLocationContext.Provider value={{ value, label, locations, busy, error, setValue }}>
      {children}
    </GlobalLocationContext.Provider>
  );
}

export function useGlobalLocation(): GlobalLocationContextValue {
  const context = useContext(GlobalLocationContext);
  if (!context) throw new Error("useGlobalLocation must be used inside GlobalLocationProvider.");
  return context;
}

export function GlobalLocationSelector({
  variant = "header",
}: {
  variant?: "nav" | "header" | "dashboard";
}) {
  const { value, label, locations, busy, error, setValue } = useGlobalLocation();
  const uniqueId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const selectId = `global-location-${variant}-${uniqueId}`;

  if (variant === "dashboard") {
    return (
      <section className="card mt-4 p-4 sm:p-5" aria-label="Global dealership location filter">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
            <MapPinIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <label htmlFor={selectId} className="text-sm font-bold text-slate-900">
              Dealership location
            </label>
            <p className="mt-0.5 text-xs text-slate-500">
              Applies to the dashboard and every section. Stays active until you change it.
            </p>
            <div className="mt-3 flex flex-col gap-2 min-[420px]:flex-row min-[420px]:items-center">
              <select
                id={selectId}
                aria-label="Global dealership location"
                className="input min-h-[48px] w-full flex-1 py-2 text-base font-medium sm:max-w-sm"
                value={value}
                disabled={busy}
                onChange={(event) => void setValue(event.target.value)}
              >
                <option value="all">All Locations</option>
                <option value="unassigned">Unassigned</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
              <span className="inline-flex min-h-[36px] items-center self-start rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-800 min-[420px]:self-auto">
                Viewing: {label}
              </span>
            </div>
            {error ? (
              <p role="alert" className="mt-2 text-xs font-medium text-red-600">
                {error}
              </p>
            ) : null}
          </div>
        </div>
      </section>
    );
  }

  if (variant === "nav") {
    return (
      <div className="border-b border-white/10 px-4 py-3">
        <label htmlFor={selectId} className="block pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-400/80">
          Viewing location
        </label>
        <select
          id={selectId}
          aria-label="Global dealership location"
          className="min-h-[44px] w-full rounded-lg border border-white/20 bg-white px-2.5 py-2 text-sm font-semibold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
          value={value}
          disabled={busy}
          onChange={(event) => void setValue(event.target.value)}
        >
          <option value="all">All Locations</option>
          <option value="unassigned">Unassigned</option>
          {locations.map((location) => (
            <option key={location.id} value={location.id}>
              {location.name}
            </option>
          ))}
        </select>
        {error ? <p className="mt-1 text-[11px] text-red-300">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="relative flex min-w-0 items-center">
      <MapPinIcon className="pointer-events-none absolute left-2.5 h-4 w-4 text-brand-700" />
      <select
        id={selectId}
        aria-label="Global dealership location"
        title={`Viewing location: ${label}`}
        className="h-11 max-w-[168px] truncate rounded-full border border-slate-300 bg-white pl-8 pr-2 text-xs font-semibold text-slate-800 sm:max-w-[240px] sm:text-sm"
        value={value}
        disabled={busy}
        onChange={(event) => void setValue(event.target.value)}
      >
        <option value="all">All Locations</option>
        <option value="unassigned">Unassigned</option>
        {locations.map((location) => (
          <option key={location.id} value={location.id}>
            {location.name}
          </option>
        ))}
      </select>
      {error ? (
        <span role="alert" className="absolute left-0 top-full z-30 mt-1 w-56 rounded-md bg-red-50 px-2 py-1 text-[11px] text-red-700 shadow">
          {error}
        </span>
      ) : null}
    </div>
  );
}
