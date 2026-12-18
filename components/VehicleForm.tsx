"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { CustomerPicker } from "./CustomerPicker";
import { DealPicker } from "./DealPicker";
import { LocationSelect, type LocationOption } from "./LocationSelect";
import type { Deal } from "@/lib/deals";
import { TITLE_STATUSES, VEHICLE_STATUSES } from "@/lib/constants";
import { normalizeVin, validateVin } from "@/lib/validation";
import type { ExistingVehicleMatch, Vehicle } from "@/lib/vehicles";

type DecodeResult = {
  vin: string;
  year: string;
  make: string;
  model: string;
  trim: string;
  bodyStyle: string;
  decoded: boolean;
  message: string;
  details: { label: string; value: string }[];
};

export function VehicleForm({
  mode,
  vehicle,
  locations,
  defaultLocation,
  presetCustomer,
}: {
  mode: "create" | "edit";
  vehicle?: Vehicle;
  locations: LocationOption[];
  defaultLocation?: string;
  presetCustomer?: { id: string; name: string; dealership_location?: string | null } | null;
}) {
  const router = useRouter();
  const firstLocation =
    defaultLocation !== undefined
      ? defaultLocation
      : (locations.find((location) => location.active !== false && location.is_dealership)?.name ??
        locations.find((location) => location.active !== false)?.name ??
        "");
  const [vin, setVin] = useState(vehicle?.vin ?? "");
  const [nonstandardVin, setNonstandardVin] = useState(false);
  const [year, setYear] = useState(vehicle ? String(vehicle.year) : "");
  const [make, setMake] = useState(vehicle?.make ?? "");
  const [model, setModel] = useState(vehicle?.model ?? "");
  const [trim, setTrim] = useState(vehicle?.trim ?? "");
  const [bodyStyle, setBodyStyle] = useState(vehicle?.body_style ?? "");
  const [exteriorColor, setExteriorColor] = useState(vehicle?.exterior_color ?? "");
  const [dealNumber, setDealNumber] = useState(vehicle?.deal_number ?? "");
  const [dealId, setDealId] = useState(vehicle?.deal_id ?? "");
  const [dealLabel, setDealLabel] = useState(vehicle?.deal_number ?? "");
  const [customerId, setCustomerId] = useState(vehicle?.customer_id ?? presetCustomer?.id ?? "");
  const [customerLabel, setCustomerLabel] = useState(vehicle?.customer_name ?? presetCustomer?.name ?? "");
  const [dealershipLocation, setDealershipLocation] = useState(
    vehicle?.dealership_location || presetCustomer?.dealership_location || firstLocation,
  );
  const [vehicleLocation, setVehicleLocation] = useState(vehicle?.vehicle_location || firstLocation);
  const [status, setStatus] = useState(vehicle?.status ?? "in_inventory");
  const [notes, setNotes] = useState(vehicle?.notes ?? "");

  const [decoding, setDecoding] = useState(false);
  const [decodeMessage, setDecodeMessage] = useState<string | null>(null);
  const [decodeError, setDecodeError] = useState<string | null>(null);
  const [decodedDetails, setDecodedDetails] = useState<{ label: string; value: string }[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [existingVehicle, setExistingVehicle] = useState<ExistingVehicleMatch | null>(null);

  const lastRequestedVin = useRef("");
  const prevDecoded = useRef({ year: "", make: "", model: "", trim: "", body_style: "" });

  useEffect(() => {
    const normalized = normalizeVin(vin);
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(normalized)) {
      if (normalized !== lastRequestedVin.current) setDecodeMessage(null);
      return;
    }
    if (normalized === lastRequestedVin.current) return;
    lastRequestedVin.current = normalized;
    const timer = setTimeout(async () => {
      setDecoding(true);
      setDecodeError(null);
      setDecodeMessage(null);
      try {
        const response = await fetch("/api/vin/decode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ vin: normalized }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          result?: DecodeResult;
          error?: string;
        };
        if (!response.ok || !data.result) {
          setDecodeError(data.error ?? "The VIN decoder is unavailable. Enter the details manually.");
          return;
        }
        const result = data.result;
        setDecodeMessage(result.message);
        setDecodedDetails(result.details ?? []);
        const prev = prevDecoded.current;
        if (result.year) setYear((current) => (current.trim() === "" || current === prev.year ? result.year : current));
        if (result.make) setMake((current) => (current.trim() === "" || current === prev.make ? result.make : current));
        if (result.model) setModel((current) => (current.trim() === "" || current === prev.model ? result.model : current));
        if (result.trim) setTrim((current) => (current.trim() === "" || current === prev.trim ? result.trim : current));
        if (result.bodyStyle) {
          setBodyStyle((current) =>
            current.trim() === "" || current === prev.body_style ? result.bodyStyle : current,
          );
        }
        prevDecoded.current = {
          year: result.year,
          make: result.make,
          model: result.model,
          trim: result.trim,
          body_style: result.bodyStyle,
        };
      } catch {
        setDecodeError("The VIN decoder did not respond. Enter the details manually.");
      } finally {
        setDecoding(false);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [vin]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    setSaved(false);
    setExistingVehicle(null);

    const vinProblem = validateVin(vin, nonstandardVin);
    if (vinProblem) {
      setFieldErrors({ vin: vinProblem });
      setError("Please correct the highlighted fields.");
      setSaving(false);
      return;
    }

    const payload = {
      vin,
      nonstandardVin,
      year,
      make,
      model,
      trim,
      body_style: bodyStyle,
      exterior_color: exteriorColor,
      deal_number: dealNumber,
      deal_id: dealId || null,
      customer_id: customerId || null,
      dealership_location: dealershipLocation,
      vehicle_location: vehicleLocation,
      status,
      notes,
    };

    try {
      const url = mode === "create" ? "/api/vehicles" : `/api/vehicles/${vehicle?.id}`;
      const response = await fetch(url, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        vehicle?: { id: string };
        existingVehicle?: ExistingVehicleMatch;
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        setError(data.error ?? "Unable to save the vehicle.");
        setFieldErrors(data.fields ?? {});
        setExistingVehicle(data.existingVehicle ?? null);
        return;
      }
      if (mode === "create" && data.vehicle?.id) {
        router.push(`/vehicles/${data.vehicle.id}`);
        return;
      }
      setSaved(true);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      {existingVehicle ? (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
          <p className="font-semibold">This VIN already exists on file.</p>
          <p className="mt-1 text-xs">
            Open the existing vehicle instead of creating a duplicate. A separate title transaction can be recorded from
            that vehicle.
          </p>
          <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs min-[380px]:grid-cols-2">
            <div>
              <dt className="text-amber-700">Vehicle</dt>
              <dd className="font-medium">
                {existingVehicle.year} {existingVehicle.make} {existingVehicle.model}
              </dd>
            </div>
            <div>
              <dt className="text-amber-700">VIN</dt>
              <dd className="break-all font-mono">{existingVehicle.vin}</dd>
            </div>
            <div>
              <dt className="text-amber-700">Dealership</dt>
              <dd>{existingVehicle.dealership_location || "Unassigned"}</dd>
            </div>
            <div>
              <dt className="text-amber-700">Vehicle status</dt>
              <dd>{VEHICLE_STATUSES.label(existingVehicle.status)}</dd>
            </div>
            <div>
              <dt className="text-amber-700">Title status</dt>
              <dd>{existingVehicle.title_status ? TITLE_STATUSES.label(existingVehicle.title_status) : "No title record"}</dd>
            </div>
            <div>
              <dt className="text-amber-700">Title transactions</dt>
              <dd>
                {existingVehicle.active_title_transactions} active
                {existingVehicle.latest_title_transaction_date
                  ? ` · latest ${existingVehicle.latest_title_transaction_date}`
                  : ""}
              </dd>
            </div>
          </dl>
          <div className="mt-3 flex flex-col gap-2 min-[420px]:flex-row">
            {existingVehicle.deleted_at ? (
              <Link href="/settings/recently-deleted" className="btn-secondary w-full min-[420px]:w-auto">
                Open Recently Deleted
              </Link>
            ) : (
              <>
                <Link href={`/vehicles/${existingVehicle.id}`} className="btn-primary w-full min-[420px]:w-auto">
                  Open existing vehicle
                </Link>
                <Link
                  href={`/vehicles/${existingVehicle.id}#title-management`}
                  className="btn-secondary w-full min-[420px]:w-auto"
                >
                  Add a title transaction
                </Link>
              </>
            )}
          </div>
        </div>
      ) : null}
      {saved ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCircleIcon className="h-4 w-4" /> Vehicle saved.
        </div>
      ) : null}

      <div>
        <label htmlFor="vin" className="label">
          VIN
        </label>
        <input
          id="vin"
          className={`input font-mono uppercase ${fieldErrors.vin ? "input-error" : ""}`}
          value={vin}
          onChange={(event) => {
            setVin(event.target.value.toUpperCase().replace(/[^A-Z0-9\s-]/g, ""));
            setExistingVehicle(null);
          }}
          placeholder="Enter the VIN"
          maxLength={30}
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          required
        />
        {fieldErrors.vin ? <p className="field-error">{fieldErrors.vin}</p> : null}
        <label className="mt-2 flex min-h-[44px] items-center gap-2 text-sm text-slate-600">
          <input
            type="checkbox"
            checked={nonstandardVin}
            onChange={(event) => setNonstandardVin(event.target.checked)}
            className="h-5 w-5 rounded border-slate-300"
          />
          Non-standard VIN (historical or short VIN)
        </label>

        {decoding ? <p className="mt-2 text-xs text-slate-500">Decoding VIN…</p> : null}
        {decodeError ? (
          <p className="mt-2 text-xs font-medium text-amber-700">{decodeError}</p>
        ) : null}
        {decodeMessage ? (
          <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <CheckCircleIcon className="h-3.5 w-3.5" /> {decodeMessage}
          </p>
        ) : null}
        {decodedDetails.length > 0 ? (
          <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 text-xs min-[380px]:grid-cols-2 sm:grid-cols-3">
            {decodedDetails.map((detail) => (
              <div key={detail.label}>
                <dt className="text-slate-400">{detail.label}</dt>
                <dd className="font-medium text-slate-700">{detail.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label htmlFor="year" className="label">Year</label>
          <input
            id="year"
            className={`input ${fieldErrors.year ? "input-error" : ""}`}
            inputMode="numeric"
            value={year}
            onChange={(event) => setYear(event.target.value)}
            required
          />
          {fieldErrors.year ? <p className="field-error">{fieldErrors.year}</p> : null}
        </div>
        <div>
          <label htmlFor="make" className="label">Make</label>
          <input
            id="make"
            className={`input ${fieldErrors.make ? "input-error" : ""}`}
            value={make}
            onChange={(event) => setMake(event.target.value)}
            required
          />
          {fieldErrors.make ? <p className="field-error">{fieldErrors.make}</p> : null}
        </div>
        <div>
          <label htmlFor="model" className="label">Model</label>
          <input
            id="model"
            className={`input ${fieldErrors.model ? "input-error" : ""}`}
            value={model}
            onChange={(event) => setModel(event.target.value)}
            required
          />
          {fieldErrors.model ? <p className="field-error">{fieldErrors.model}</p> : null}
        </div>
        <div>
          <label htmlFor="trim" className="label">Trim</label>
          <input id="trim" className="input" value={trim} onChange={(event) => setTrim(event.target.value)} />
        </div>
        <div>
          <label htmlFor="body_style" className="label">Body style</label>
          <input
            id="body_style"
            className="input"
            value={bodyStyle}
            onChange={(event) => setBodyStyle(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="exterior_color" className="label">Exterior color</label>
          <input
            id="exterior_color"
            className="input"
            value={exteriorColor}
            onChange={(event) => setExteriorColor(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="deal_number" className="label">Deal number (optional)</label>
          <input
            id="deal_number"
            className="input"
            value={dealNumber}
            onChange={(event) => {
              setDealNumber(event.target.value);
              setDealId("");
              setDealLabel("");
            }}
            placeholder="Enter a new deal number or select an existing deal"
          />
          {fieldErrors.deal_number ? <p className="field-error">{fieldErrors.deal_number}</p> : null}
          <div className="mt-2">
            <DealPicker
              value={dealId}
              initialLabel={dealLabel}
              customerId={customerId || undefined}
              onChange={(deal: Deal | null) => {
                setDealId(deal?.id ?? "");
                setDealLabel(deal?.deal_number ?? "");
                if (deal) {
                  setDealNumber(deal.deal_number);
                  if (deal.customer_id && deal.customer_id !== customerId) {
                    setCustomerId(deal.customer_id);
                    setCustomerLabel(deal.customer_name ?? "");
                  }
                  if (deal.dealership_location) setDealershipLocation(deal.dealership_location);
                }
              }}
              placeholder={customerId ? "Select a deal…" : "Select existing deal…"}
            />
          </div>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="customer" className="label">Customer (optional)</label>
          <CustomerPicker
            id="customer"
            value={customerId}
            initialLabel={customerLabel}
            locations={locations}
            onChange={(customer) => {
              const nextId = customer?.id ?? "";
              setCustomerId(nextId);
              setCustomerLabel(customer?.name ?? "");
              setDealId("");
              setDealLabel("");
              if (customer) {
                if (mode === "create" && customer.dealership_location) {
                  setDealershipLocation(customer.dealership_location);
                }
              }
            }}
          />
          {fieldErrors.customer_id ? <p className="field-error">{fieldErrors.customer_id}</p> : null}
          {customerId ? (
            <p className="mt-1 text-xs text-slate-500">
              Selected customer will be linked by customer record ID. Existing deals can be searched above or a new deal
              number entered manually.
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor="dealership_location" className="label">Dealership location</label>
          <LocationSelect
            id="dealership_location"
            locations={locations}
            value={dealershipLocation}
            onChange={setDealershipLocation}
            placeholder="Select dealership location…"
            allowClear={false}
          />
          {fieldErrors.dealership_location ? <p className="field-error">{fieldErrors.dealership_location}</p> : null}
        </div>
        <div>
          <label htmlFor="vehicle_location" className="label">Vehicle location</label>
          <LocationSelect
            id="vehicle_location"
            locations={locations}
            value={vehicleLocation}
            onChange={setVehicleLocation}
            placeholder="Select vehicle location…"
            allowClear={false}
          />
          {fieldErrors.vehicle_location ? <p className="field-error">{fieldErrors.vehicle_location}</p> : null}
        </div>
        <div>
          <label htmlFor="status" className="label">Vehicle status</label>
          <select id="status" className="input" value={status} onChange={(event) => setStatus(event.target.value)}>
            {VEHICLE_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="notes" className="label">Notes</label>
        <textarea
          id="notes"
          className="input min-h-[90px]"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="Anything else about this vehicle"
        />
      </div>

      <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
        <button type="submit" className="btn-primary w-full" disabled={saving}>
          {saving ? "Saving…" : mode === "create" ? "Save Vehicle" : "Save Changes"}
        </button>
      </div>
    </form>
  );
}
