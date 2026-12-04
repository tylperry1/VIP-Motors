"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AlertIcon, SearchIcon, XIcon } from "./Icons";
import { LocationPicker, type LocationOption } from "./LocationPicker";
import type { CustomerDeal } from "@/lib/customers";

type VehicleOption = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  customer_name: string | null;
};

type Props = {
  mode?: "create" | "edit";
  customerId?: string | null;
  customerName: string;
  locations: LocationOption[];
  deal?: CustomerDeal;
  defaultLocationId?: string;
};

type Values = {
  deal_number: string;
  location_id: string;
  purchase_date: string;
  sale_date: string;
};

export function DealForm({
  mode = "create",
  customerId = null,
  customerName,
  locations,
  deal,
  defaultLocationId = "",
}: Props) {
  const router = useRouter();
  const isEdit = mode === "edit";
  const [values, setValues] = useState<Values>({
    deal_number: deal?.deal_number ?? "",
    location_id:
      deal?.location_id ??
      (defaultLocationId || locations.find((location) => location.active)?.id || ""),
    purchase_date: deal?.purchase_date?.slice(0, 10) ?? "",
    sale_date: deal?.sale_date?.slice(0, 10) ?? "",
  });
  const [vehicle, setVehicle] = useState<VehicleOption | null>(
    deal?.vehicle_id
      ? {
          id: deal.vehicle_id,
          vin: deal.vin ?? "",
          year: deal.year ?? 0,
          make: deal.make ?? "",
          model: deal.model ?? "",
          customer_name: customerName,
        }
      : null,
  );
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<VehicleOption[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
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
      setResults([]);
      setOpen(false);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(
          `/api/vehicles?search=${encodeURIComponent(term)}&pageSize=6`,
          { cache: "no-store" },
        );
        const payload = (await response.json().catch(() => ({}))) as { vehicles?: VehicleOption[] };
        if (cancelled) return;
        setResults(payload.vehicles ?? []);
        setOpen(true);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 260);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  function clearError(key: string) {
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function update(key: keyof Values, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    setFormError(null);
    clearError(key);
  }

  function choose(next: VehicleOption) {
    setVehicle(next);
    setQuery("");
    setResults([]);
    setOpen(false);
    setFormError(null);
    clearError("vehicle_id");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setErrors({});

    if (!vehicle) {
      setErrors({ vehicle_id: "Select the vehicle for this deal." });
      setSaving(false);
      return;
    }

    try {
      const endpoint = isEdit
        ? `/api/deals/${deal?.id}`
        : `/api/customers/${customerId}/deals`;
      const response = await fetch(endpoint, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, vehicle_id: vehicle.id }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        deal?: { id: string };
      };

      if (!response.ok || !payload.deal) {
        setErrors(payload.fields ?? {});
        setFormError(payload.error ?? "Unable to add the deal.");
        return;
      }

      router.push(`/deals/${payload.deal.id}`);
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const fieldError = (key: keyof Values | "vehicle_id") =>
    errors[key] ? <p className="field-error">{errors[key]}</p> : null;
  const inputClass = (key: keyof Values) => `input ${errors[key] ? "input-error" : ""}`;

  return (
    <form onSubmit={submit} noValidate className="mt-6">
      {formError ? (
        <div role="alert" className="mb-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formError}</span>
        </div>
      ) : null}

      <div className="card p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="deal_number" className="label">
              Deal Number <span className="text-red-500">*</span>
            </label>
            <input
              id="deal_number"
              className={inputClass("deal_number")}
              value={values.deal_number}
              onChange={(event) => update("deal_number", event.target.value)}
              maxLength={60}
              autoComplete="off"
              placeholder="e.g. 2026-1042"
            />
            {fieldError("deal_number")}
          </div>
          <div>
            <LocationPicker
              id="deal_location"
              value={values.location_id}
              onChange={(locationId) => update("location_id", locationId)}
              options={locations.filter(
                (location) => location.active || location.id === values.location_id,
              )}
              required
              error={errors.location_id}
            />
          </div>

          <div className="sm:col-span-2" ref={containerRef}>
            <label htmlFor="deal_vehicle" className="label">
              Vehicle <span className="text-red-500">*</span>
            </label>
            {vehicle ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {vehicle.year} {vehicle.make} {vehicle.model}
                  </p>
                  <p className="truncate font-mono text-xs text-slate-500">{vehicle.vin}</p>
                </div>
                <button
                  type="button"
                  className="icon-button h-7 w-7"
                  onClick={() => setVehicle(null)}
                  aria-label="Clear vehicle"
                >
                  <XIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input
                  id="deal_vehicle"
                  className={`input pl-9 ${errors.vehicle_id ? "input-error" : ""}`}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onFocus={() => results.length > 0 && setOpen(true)}
                  placeholder="Search VIN, customer or vehicle…"
                  autoComplete="off"
                />
                {open && (loading || results.length > 0) ? (
                  <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                    {loading ? <p className="px-3 py-2 text-xs text-slate-500">Searching…</p> : null}
                    {!loading && results.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-slate-500">No vehicles found.</p>
                    ) : null}
                    {results.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => choose(option)}
                        className="flex w-full flex-col items-start gap-0.5 border-b border-slate-100 px-3 py-2 text-left last:border-b-0 hover:bg-slate-50"
                      >
                        <span className="text-xs font-semibold text-slate-800">
                          {option.year} {option.make} {option.model}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">{option.vin}</span>
                        <span className="text-[11px] text-slate-500">
                          {option.customer_name ?? "No customer linked"}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
            {fieldError("vehicle_id")}
            <p className="mt-1 text-xs text-slate-500">
              Search any vehicle in inventory. A deal only links the records — it does not change the
              vehicle&apos;s owner. Record the sale on the vehicle to make {customerName} the current
              owner.
            </p>
          </div>

          <div>
            <label htmlFor="purchase_date" className="label">
              Purchase Date
            </label>
            <input
              id="purchase_date"
              type="date"
              className={inputClass("purchase_date")}
              value={values.purchase_date}
              onChange={(event) => update("purchase_date", event.target.value)}
            />
            {fieldError("purchase_date")}
          </div>
          <div>
            <label htmlFor="sale_date" className="label">
              Sale Date
            </label>
            <input
              id="sale_date"
              type="date"
              className={inputClass("sale_date")}
              value={values.sale_date}
              onChange={(event) => update("sale_date", event.target.value)}
            />
            {fieldError("sale_date")}
          </div>
        </div>
      </div>

      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button
          type="button"
          className="btn-secondary"
          onClick={() =>
            router.push(isEdit ? `/deals/${deal?.id}` : `/customers/${customerId}?tab=deals`)
          }
          disabled={saving}
        >
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving
            ? isEdit
              ? "Saving…"
              : "Adding…"
            : isEdit
              ? "Save Changes"
              : "Add Deal"}
        </button>
      </div>
    </form>
  );
}
