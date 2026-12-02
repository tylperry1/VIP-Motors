"use client";

import { useEffect, useRef, useState } from "react";
import { SearchIcon, XIcon } from "./Icons";

export type PickedVehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  customer_name: string | null;
};

type Props = {
  selected: PickedVehicle[];
  onChange: (vehicles: PickedVehicle[]) => void;
};

export function VehiclePicker({ selected, onChange }: Props) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PickedVehicle[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const search = query.trim();
    if (search.length < 2) {
      setResults([]);
      setOpen(false);
      return;
    }
    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        const response = await fetch(
          `/api/vehicles?search=${encodeURIComponent(search)}&pageSize=6&sort=customer_name&dir=asc`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!response.ok) return;
        const payload = (await response.json()) as { vehicles?: PickedVehicle[] };
        const filtered = (payload.vehicles ?? []).filter(
          (vehicle) => !selected.some((entry) => entry.id === vehicle.id),
        );
        setResults(filtered);
        setOpen(true);
      } catch (error) {
        if ((error as Error).name !== "AbortError") setResults([]);
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query, selected]);

  function add(vehicle: PickedVehicle) {
    onChange([...selected, vehicle]);
    setQuery("");
    setResults([]);
    setOpen(false);
  }

  return (
    <div>
      <label htmlFor="vehicle-picker" className="label">
        Associated VINs <span className="text-slate-400">(optional)</span>
      </label>
      {selected.length > 0 ? (
        <ul className="mb-2 flex flex-wrap gap-2">
          {selected.map((vehicle) => (
            <li
              key={vehicle.id}
              className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 py-1 pl-3 pr-1.5 text-xs font-medium text-slate-700"
            >
              <span className="font-mono text-[11px]">{vehicle.vin}</span>
              <span className="text-slate-400">·</span>
              <span>
                {vehicle.year} {vehicle.make} {vehicle.model}
              </span>
              <button
                type="button"
                onClick={() => onChange(selected.filter((entry) => entry.id !== vehicle.id))}
                className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                aria-label={`Remove ${vehicle.vin}`}
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
        <input
          id="vehicle-picker"
          className="input pl-9"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => results.length > 0 && setOpen(true)}
          placeholder="Search VIN, customer or vehicle…"
          autoComplete="off"
        />
        {open && (loading || results.length > 0) ? (
          <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
            {loading ? <p className="px-3 py-2 text-xs text-slate-500">Searching…</p> : null}
            {results.map((vehicle) => (
              <button
                key={vehicle.id}
                type="button"
                onClick={() => add(vehicle)}
                className="flex w-full flex-col items-start gap-0.5 border-b border-slate-100 px-3 py-2 text-left last:border-b-0 hover:bg-slate-50"
              >
                <span className="font-mono text-[11px] font-semibold text-slate-800">{vehicle.vin}</span>
                <span className="text-xs text-slate-500">
                  {vehicle.year} {vehicle.make} {vehicle.model} · {vehicle.customer_name ?? "No customer"}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-slate-500">Link this expense to one or more customer title records.</p>
    </div>
  );
}
