"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { FormActions, FormSection } from "./FormSection";
import { CustomerPicker } from "./CustomerPicker";
import { VehicleDealSelector, type DealOption } from "./VehicleDealSelector";
import { LocationSelect, type LocationOption } from "./LocationSelect";
import { STATE_CODES, TITLE_STATUSES, US_STATES, VEHICLE_STATUSES } from "@/lib/constants";
import { normalizeVin, validateVin } from "@/lib/validation";
import type { ExistingVehicleMatch, Vehicle } from "@/lib/vehicles";

function normalizeDealText(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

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
  prefill,
  canOverrideDuplicate = false,
}: {
  mode: "create" | "edit";
  vehicle?: Vehicle;
  locations: LocationOption[];
  defaultLocation?: string;
  presetCustomer?: { id: string; name: string; dealership_location?: string | null } | null;
  prefill?: {
    vin?: string;
    year?: string;
    make?: string;
    model?: string;
    title_number?: string;
    title_state?: string;
    owner_name?: string;
    dealer_name?: string;
    issue_date?: string;
  } | null;
  canOverrideDuplicate?: boolean;
}) {
  const router = useRouter();
  const firstLocation =
    defaultLocation !== undefined
      ? defaultLocation
      : (locations.find((location) => location.active !== false && location.is_dealership)?.name ??
        locations.find((location) => location.active !== false)?.name ??
        "");
  const [vin, setVin] = useState(vehicle?.vin ?? prefill?.vin ?? "");
  const [nonstandardVin, setNonstandardVin] = useState(false);
  const [year, setYear] = useState(vehicle ? String(vehicle.year) : prefill?.year ?? "");
  const [make, setMake] = useState(vehicle?.make ?? prefill?.make ?? "");
  const [model, setModel] = useState(vehicle?.model ?? prefill?.model ?? "");
  const [initialTitleNumber, setInitialTitleNumber] = useState(prefill?.title_number ?? "");
  const [initialTitleState, setInitialTitleState] = useState(prefill?.title_state ?? "");
  const [initialOwnerName, setInitialOwnerName] = useState(prefill?.owner_name ?? "");
  const [initialDealerName, setInitialDealerName] = useState(prefill?.dealer_name ?? "");
  const [initialIssueDate, setInitialIssueDate] = useState(prefill?.issue_date ?? "");
  const [trim, setTrim] = useState(vehicle?.trim ?? "");
  const [bodyStyle, setBodyStyle] = useState(vehicle?.body_style ?? "");
  const [exteriorColor, setExteriorColor] = useState(vehicle?.exterior_color ?? "");
  const [dealNumber, setDealNumber] = useState(vehicle?.deal_number ?? "");
  const [dealId, setDealId] = useState(vehicle?.deal_id ?? "");
  const [customerId, setCustomerId] = useState(vehicle?.customer_id ?? presetCustomer?.id ?? "");
  const [customerLabel, setCustomerLabel] = useState(vehicle?.customer_name ?? presetCustomer?.name ?? "");
  const [customerDeals, setCustomerDeals] = useState<DealOption[]>([]);
  const [dealsLoading, setDealsLoading] = useState(Boolean(vehicle?.customer_id ?? presetCustomer?.id));
  const [dealsError, setDealsError] = useState<string | null>(null);
  const [dealsLoadedFor, setDealsLoadedFor] = useState("");
  const [confirmDealChange, setConfirmDealChange] = useState(false);
  const dealIdRef = useRef(dealId);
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
  const [duplicateMatches, setDuplicateMatches] = useState<{
    exactMatches: Array<{
      id: string; vin: string; year: number; make: string; model: string; trim: string | null;
      dealership_location: string | null; customer_name: string | null; status: string; archived: boolean;
      title_status: string | null; title_transactions: number;
    }>;
    similarMatches: Array<{
      id: string; vin: string; year: number; make: string; model: string; trim: string | null;
      dealership_location: string | null; customer_name: string | null; status: string;
    }>;
  }>({ exactMatches: [], similarMatches: [] });
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);
  const [duplicateException, setDuplicateException] = useState(false);
  const [duplicateExceptionReason, setDuplicateExceptionReason] = useState("");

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

  useEffect(() => {
    dealIdRef.current = dealId;
  }, [dealId]);

  useEffect(() => {
    if (!customerId) {
      setCustomerDeals([]);
      setDealsLoadedFor("");
      setDealsLoading(false);
      setDealsError(null);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    setDealsLoading(true);
    setDealsError(null);
    (async () => {
      try {
        const response = await fetch(`/api/deals?customerId=${encodeURIComponent(customerId)}&limit=100`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = (await response.json().catch(() => ({}))) as { deals?: DealOption[]; error?: string };
        if (!response.ok) {
          throw new Error(data.error ?? "Unable to load this customer's deal numbers.");
        }
        if (cancelled) return;
        const rows = data.deals ?? [];
        setCustomerDeals(rows);
        setDealsLoadedFor(customerId);
        const heldId = dealIdRef.current || vehicle?.deal_id || "";
        if (heldId) {
          const held = rows.find((deal) => deal.id === heldId);
          if (held) {
            setDealId(held.id);
            setDealNumber(held.deal_number);
          }
          // Keep a deal that does not belong to the newly selected customer so it is flagged as a mismatch.
          return;
        }
        const legacyNumber = normalizeDealText(vehicle?.deal_number);
        if (legacyNumber) {
          const match = rows.find((deal) => normalizeDealText(deal.deal_number) === legacyNumber);
          if (match) {
            setDealId(match.id);
            setDealNumber(match.deal_number);
            return;
          }
        }
        const eligible = rows.filter((deal) => !deal.vehicle_id || deal.vehicle_id === vehicle?.id);
        const linkedToVehicle = vehicle?.id ? eligible.filter((deal) => deal.vehicle_id === vehicle.id) : [];
        if (linkedToVehicle.length === 1) {
          setDealId(linkedToVehicle[0].id);
          setDealNumber(linkedToVehicle[0].deal_number);
        } else if (eligible.length === 1) {
          setDealId(eligible[0].id);
          setDealNumber(eligible[0].deal_number);
        }
      } catch (error) {
        if (cancelled || (error as Error).name === "AbortError") return;
        setCustomerDeals([]);
        setDealsLoadedFor(customerId);
        setDealsError(error instanceof Error ? error.message : "Unable to load deal numbers.");
      } finally {
        if (!cancelled) setDealsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [customerId, vehicle?.deal_id, vehicle?.deal_number, vehicle?.id]);

  useEffect(() => {
    const normalized = normalizeVin(vin);
    if (normalized.length < 6) {
      setDuplicateMatches({ exactMatches: [], similarMatches: [] });
      setCheckingDuplicates(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setCheckingDuplicates(true);
      try {
        const query = new URLSearchParams({ vin: normalized });
        if (year.trim()) query.set("year", year.trim());
        if (make.trim()) query.set("make", make.trim());
        if (model.trim()) query.set("model", model.trim());
        if (dealershipLocation) query.set("dealershipLocation", dealershipLocation);
        if (vehicle?.id) query.set("excludeId", vehicle.id);
        const response = await fetch(`/api/vehicles/management/duplicates?${query.toString()}`, {
          signal: controller.signal,
        });
        const data = (await response.json().catch(() => ({}))) as {
          exactMatches?: typeof duplicateMatches.exactMatches;
          similarMatches?: typeof duplicateMatches.similarMatches;
        };
        if (!response.ok) return;
        setDuplicateMatches({
          exactMatches: data.exactMatches ?? [],
          similarMatches: data.similarMatches ?? [],
        });
      } catch {
        // Duplicate checks are advisory here; the server still blocks duplicate VIN creation.
      } finally {
        setCheckingDuplicates(false);
      }
    }, 450);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [vin, year, make, model, dealershipLocation, vehicle?.id]);

  const selectedDeal = customerDeals.find((deal) => deal.id === dealId) ?? null;
  const dealsLoaded = dealsLoadedFor === customerId;
  const dealMismatch = Boolean(dealId) && (!customerId || (dealsLoaded && !selectedDeal));
  const legacyDealMismatch =
    Boolean(customerId) &&
    !dealId &&
    Boolean(vehicle?.deal_number?.trim()) &&
    dealsLoaded &&
    !customerDeals.some(
      (deal) => normalizeDealText(deal.deal_number) === normalizeDealText(vehicle?.deal_number),
    );
  const originalDealId = vehicle?.deal_id ?? "";
  const dealChanged = Boolean(originalDealId) && dealId !== originalDealId;

  function clearDealSelection() {
    setDealId("");
    setDealNumber("");
    setConfirmDealChange(false);
    setFieldErrors((current) => {
      const next = { ...current };
      delete next.deal_id;
      delete next.deal_number;
      return next;
    });
  }

  function selectDeal(deal: DealOption | null) {
    if (!deal) {
      clearDealSelection();
      return;
    }
    setDealId(deal.id);
    setDealNumber(deal.deal_number);
    setConfirmDealChange(false);
    if (mode === "create" && deal.dealership_location) {
      setDealershipLocation(deal.dealership_location);
    }
    setFieldErrors((current) => {
      const next = { ...current };
      delete next.deal_id;
      delete next.deal_number;
      return next;
    });
  }

  function dealCreated(deal: DealOption) {
    setCustomerDeals((current) => [...current.filter((item) => item.id !== deal.id), deal]);
    setDealsLoadedFor(customerId);
    selectDeal(deal);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    setSaved(false);
    setExistingVehicle(null);
    if (mode === "create" && duplicateException && duplicateExceptionReason.trim().length < 8) {
      setFieldErrors({ duplicate_exception_reason: "Enter at least 8 characters for the duplicate VIN exception." });
      setError("Please document the duplicate VIN exception or clear the exception option.");
      setSaving(false);
      return;
    }

    if (dealMismatch) {
      setError("The selected deal does not belong to the selected customer. Select a compatible deal or explicitly clear the old deal association.");
      setSaving(false);
      return;
    }
    if (legacyDealMismatch) {
      setError("The existing legacy deal number is not in this customer's deal records. Select or create a deal number, or clear the legacy number.");
      setSaving(false);
      return;
    }
    if (dealChanged && !confirmDealChange) {
      setFieldErrors({ deal_id: "Confirm the deal change before saving." });
      setError("Confirm the deal change before saving.");
      setSaving(false);
      return;
    }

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
      deal_number: dealId ? (selectedDeal?.deal_number ?? dealNumber) : dealNumber,
      deal_id: dealId || null,
      confirm_deal_change: dealChanged ? confirmDealChange : undefined,
      customer_id: customerId || null,
      dealership_location: dealershipLocation,
      vehicle_location: vehicleLocation,
      status,
      notes,
      ...(mode === "create" && duplicateException
        ? { duplicate_exception: true, duplicate_exception_reason: duplicateExceptionReason }
        : {}),
      ...(mode === "create" && prefill
        ? {
            initial_title: {
              title_number: initialTitleNumber.trim() || null,
              title_state: initialTitleState.trim() || null,
              owner_name: initialOwnerName.trim() || null,
              dealer_name: initialDealerName.trim() || null,
              issue_date: initialIssueDate.trim() || null,
            },
          }
        : {}),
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
      {checkingDuplicates ? <p className="text-xs text-slate-500">Checking VIN and vehicle details for potential duplicates…</p> : null}
      {duplicateMatches.exactMatches.length > 0 ? (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900" data-duplicate-vin-warning>
          <p className="font-semibold">This VIN already exists on file.</p>
          <p className="mt-1 text-xs">
            Review the existing record before creating another vehicle. Do not create a duplicate without approval.
          </p>
          <div className="mt-2 space-y-2">
            {duplicateMatches.exactMatches.slice(0, 3).map((match) => (
              <div key={match.id} className="rounded-lg border border-amber-200 bg-white/70 p-2.5 text-xs">
                <p className="font-semibold text-slate-900">
                  {match.year} {match.make} {match.model}{match.trim ? ` ${match.trim}` : ""}
                  {match.archived ? <span className="ml-1 rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-900">Archived</span> : null}
                </p>
                <p className="mt-0.5 break-all font-mono">VIN {match.vin}</p>
                <p className="mt-0.5 text-amber-900">
                  {match.dealership_location || "Unassigned"} · {VEHICLE_STATUSES.label(match.status)} · {match.title_transactions} title transaction{match.title_transactions === 1 ? "" : "s"}
                  {match.customer_name ? ` · ${match.customer_name}` : ""}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Link href={`/vehicles/${match.id}`} className="btn-secondary btn-sm" data-open-existing-vehicle>Open existing vehicle</Link>
                  <Link href={`/vehicles/${match.id}?tab=overview`} className="btn-secondary btn-sm">Review existing vehicle</Link>
                </div>
              </div>
            ))}
          </div>
          {mode === "create" && canOverrideDuplicate ? (
            <div className="mt-3 rounded-lg border border-amber-300 bg-white/70 p-2.5">
              <label className="flex cursor-pointer items-start gap-2 text-xs font-semibold text-amber-950">
                <input type="checkbox" className="mt-0.5 h-4 w-4" checked={duplicateException} onChange={(event) => setDuplicateException(event.target.checked)} />
                <span>Continue as an authorized duplicate VIN exception</span>
              </label>
              {duplicateException ? (
                <>
                  <label htmlFor="duplicate-exception-reason" className="label mt-2 text-amber-950">Duplicate exception reason</label>
                  <textarea
                    id="duplicate-exception-reason"
                    className={`input min-h-[64px] ${fieldErrors.duplicate_exception_reason ? "input-error" : ""}`}
                    value={duplicateExceptionReason}
                    onChange={(event) => setDuplicateExceptionReason(event.target.value)}
                    placeholder="Explain why a separate duplicate vehicle record is required"
                  />
                  {fieldErrors.duplicate_exception_reason ? <p className="field-error">{fieldErrors.duplicate_exception_reason}</p> : null}
                </>
              ) : null}
            </div>
          ) : mode === "create" ? (
            <p className="mt-2 text-xs font-semibold">Only a manager or administrator can approve a duplicate VIN exception.</p>
          ) : null}
        </div>
      ) : null}
      {duplicateMatches.similarMatches.length > 0 && duplicateMatches.exactMatches.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700" data-similar-vehicle-warning>
          <p className="font-semibold text-slate-900">Similar vehicles already exist on file.</p>
          <p className="mt-0.5">Same year, make and model{dealershipLocation ? ` at ${dealershipLocation}` : ""}. Review these records before saving if this may be a duplicate.</p>
          <ul className="mt-1.5 space-y-1">
            {duplicateMatches.similarMatches.slice(0, 4).map((match) => (
              <li key={match.id}>
                {match.year} {match.make} {match.model} · <span className="break-all font-mono">VIN {match.vin}</span> · {match.dealership_location || "Unassigned"} ·{" "}
                <Link href={`/vehicles/${match.id}`} className="font-semibold text-brand-700 hover:underline">Review existing vehicle</Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {existingVehicle && duplicateMatches.exactMatches.length === 0 ? (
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

      <FormSection title="Customer, Deal & Location">
      <div className="space-y-4" data-vehicle-association-fields>
        <div>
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
              setCustomerDeals([]);
              setDealsLoadedFor("");
              setDealsError(null);
              setConfirmDealChange(false);
              if (customer && mode === "create" && customer.dealership_location) {
                setDealershipLocation(customer.dealership_location);
              }
            }}
          />
          {fieldErrors.customer_id ? <p className="field-error">{fieldErrors.customer_id}</p> : null}
          <p className="mt-1 text-xs text-slate-500">
            {customerId
              ? "Deal numbers are loaded from this customer's authoritative deal records. The vehicle links by customer and deal record IDs."
              : "Inventory vehicles can be saved without a customer. A customer and deal can be linked later."}
          </p>
        </div>

        <VehicleDealSelector
          id="deal_id"
          customerId={customerId}
          customerName={customerLabel}
          deals={customerDeals}
          loading={dealsLoading}
          error={dealsError}
          value={dealId}
          valueNumber={dealNumber}
          vehicleId={vehicle?.id}
          locations={locations}
          onChange={selectDeal}
          onDealCreated={dealCreated}
          fieldError={fieldErrors.deal_id ?? fieldErrors.deal_number}
        />

        {dealMismatch ? (
          <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950" data-deal-mismatch>
            <p className="font-semibold">
              Deal {dealNumber || "selected"} does not belong to {customerId ? customerLabel || "the selected customer" : "a customer"}.
            </p>
            <p className="mt-1">
              A deal number is never transferred between customers automatically. Select a compatible deal for this
              customer or explicitly clear the old association.
            </p>
            <button type="button" className="btn-secondary btn-sm mt-2" onClick={clearDealSelection} data-clear-old-deal>
              Clear old deal association
            </button>
          </div>
        ) : null}

        {legacyDealMismatch ? (
          <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950" data-legacy-deal-mismatch>
            <p className="font-semibold">
              Legacy deal number {vehicle?.deal_number} is not in this customer&apos;s Deal Numbers.
            </p>
            <p className="mt-1">
              Select or create a deal for this customer, or explicitly clear the legacy deal number from this vehicle.
            </p>
            <button type="button" className="btn-secondary btn-sm mt-2" onClick={clearDealSelection}>
              Clear legacy deal number
            </button>
          </div>
        ) : null}

        {dealChanged ? (
          <label className="flex items-start gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2.5 text-xs text-slate-700" data-confirm-deal-change>
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={confirmDealChange}
              onChange={(event) => setConfirmDealChange(event.target.checked)}
            />
            <span>
              Confirm changing this vehicle&apos;s deal from <strong>{vehicle?.deal_number || "no deal"}</strong> to{" "}
              <strong>{dealId ? dealNumber || "selected deal" : "no deal"}</strong>. The previous deal history is preserved.
            </span>
          </label>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
      </div>
      </FormSection>

      <FormSection title="Vehicle Details">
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
      </div>

      {mode === "create" && prefill ? (
        <section className="rounded-xl border border-sky-200 bg-sky-50/60 p-3 sm:p-4" data-scan-prefill-title-fields>
          <h2 className="text-sm font-bold text-slate-900">Title information from scan (suggested)</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Review these OCR suggestions before saving. They are stored as unverified title information and do not set legal ownership or change processing status.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="initial_title_number" className="label">Title number</label>
              <input id="initial_title_number" className="input" value={initialTitleNumber} onChange={(event) => setInitialTitleNumber(event.target.value)} maxLength={60} />
            </div>
            <div>
              <label htmlFor="initial_title_state" className="label">Issuing state</label>
              <select id="initial_title_state" className="input" value={initialTitleState} onChange={(event) => setInitialTitleState(event.target.value)}>
                <option value="">Not provided</option>
                {US_STATES.map((state) => <option key={state.code} value={state.code}>{state.code} — {state.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="initial_issue_date" className="label">Issue date (suggested)</label>
              <input id="initial_issue_date" className="input" value={initialIssueDate} onChange={(event) => setInitialIssueDate(event.target.value)} placeholder="YYYY-MM-DD" maxLength={20} />
            </div>
            <div>
              <label htmlFor="initial_owner_name" className="label">Owner name (suggested)</label>
              <input id="initial_owner_name" className="input" value={initialOwnerName} onChange={(event) => setInitialOwnerName(event.target.value)} maxLength={160} />
            </div>
            <div>
              <label htmlFor="initial_dealer_name" className="label">Dealer information (suggested)</label>
              <input id="initial_dealer_name" className="input" value={initialDealerName} onChange={(event) => setInitialDealerName(event.target.value)} maxLength={160} />
            </div>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            After saving, open the new vehicle title record and attach the original scan images. Existing duplicate-VIN checks still apply on save.
          </p>
          {!STATE_CODES.includes(initialTitleState) && initialTitleState ? <p className="field-error">Select a valid issuing state.</p> : null}
        </section>
      ) : null}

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
      </FormSection>

      <FormActions>
        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
          {saving ? "Saving…" : mode === "create" ? "Save Vehicle" : "Save Changes"}
        </button>
      </FormActions>
    </form>
  );
}
