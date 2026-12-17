"use client";

import { createContext, useContext, useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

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

/**
 * Single global dealership location control.
 * Desktop: sidebar navigation. Mobile/tablet: app header. The dashboard has no
 * separate copy of this control so there is one clear global selector per view.
 */
export function GlobalLocationSelector({
  variant = "header",
}: {
  variant?: "nav" | "header";
}) {
  const { value, label, locations, busy, error, setValue } = useGlobalLocation();
  const uniqueId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const selectId = `global-location-${variant}-${uniqueId}`;

  const options = (
    <>
      <option value="all">All Locations</option>
      <option value="unassigned">Unassigned</option>
      {locations.map((location) => (
        <option key={location.id} value={location.id}>
          {location.name}
        </option>
      ))}
    </>
  );

  if (variant === "nav") {
    return (
      <div className="global-location-nav relative border-b border-white/10 px-4 py-3">
        <label
          htmlFor={selectId}
          className="mb-2 block text-[10px] font-semibold uppercase tracking-widest text-slate-400/80"
        >
          Dealership location
        </label>
        <select
          id={selectId}
          aria-label="Global dealership location"
          className="input w-full font-semibold"
          value={value}
          disabled={busy}
          onChange={(event) => void setValue(event.target.value)}
        >
          {options}
        </select>
        {error ? <p className="mt-1.5 text-[11px] text-red-300">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="global-location-header relative min-w-0">
      <select
        id={selectId}
        aria-label="Global dealership location"
        title={`Viewing location: ${label}`}
        className="input font-medium max-[379px]:h-11 max-[379px]:py-0 max-[379px]:pr-6 max-[379px]:text-[13px]"
        value={value}
        disabled={busy}
        onChange={(event) => void setValue(event.target.value)}
      >
        {options}
      </select>
      {error ? (
        <span
          role="alert"
          className="absolute right-0 top-full z-30 mt-1.5 w-56 max-w-[calc(100vw-1.5rem)] rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[11px] text-red-700 shadow"
        >
          {error}
        </span>
      ) : null}
    </div>
  );
}
