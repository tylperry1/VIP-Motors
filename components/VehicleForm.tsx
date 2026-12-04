"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  PRIORITY_STATE_CODES,
  SALE_STATUSES,
  TITLE_SOURCES,
  TITLE_STATUSES,
  US_STATES,
} from "@/lib/constants";
import { AlertIcon } from "./Icons";
import { CustomerPicker } from "./CustomerPicker";
import { LocationPicker, type LocationOption } from "./LocationPicker";
import type { Customer } from "@/lib/customers";

export type { LocationOption } from "./LocationPicker";

export type VehicleFormValues = {
  vin: string;
  year: string;
  make: string;
  model: string;
  location_id: string;
  sale_status: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  state: string;
  date_added: string;
  purchase_date: string;
  sale_date: string;
  title_number: string;
  title_source: string;
  repossession_date: string;
  repossessed_from: string;
  status: string;
  date_title_received: string;
  date_submitted: string;
  date_issued: string;
  notes: string;
  deal_number: string;
  bmv_state: string;
  paid_via: string;
  contact_date: string;
  complete_by: string;
};

type Props = {
  mode: "create" | "edit";
  vehicleId?: string;
  locations: LocationOption[];
  initialValues?: Partial<VehicleFormValues>;
};

const today = () => new Date().toISOString().slice(0, 10);
const STANDARD_VIN = /^[A-HJ-NPR-Z0-9]{17}$/;

export const EMPTY_VEHICLE: VehicleFormValues = {
  vin: "",
  year: "",
  make: "",
  model: "",
  location_id: "",
  sale_status: "sold",
  customer_id: "",
  customer_name: "",
  customer_phone: "",
  customer_email: "",
  state: "",
  date_added: today(),
  purchase_date: "",
  sale_date: "",
  title_number: "",
  title_source: "",
  repossession_date: "",
  repossessed_from: "",
  status: "ready_to_process",
  date_title_received: "",
  date_submitted: "",
  date_issued: "",
  notes: "",
  deal_number: "",
  bmv_state: "",
  paid_via: "",
  contact_date: "",
  complete_by: "",
};

type DecodeState = "idle" | "loading" | "success" | "error";

export function VehicleForm({ mode, vehicleId, locations, initialValues }: Props) {
  const router = useRouter();
  const [values, setValues] = useState<VehicleFormValues>({ ...EMPTY_VEHICLE, ...initialValues });
  const [nonstandardVin, setNonstandardVin] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [duplicate, setDuplicate] = useState<{ canOverride: boolean; message: string } | null>(null);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);

  const [decodeState, setDecodeState] = useState<DecodeState>("idle");
  const [decodeMessage, setDecodeMessage] = useState<string | null>(null);
  const [decodeNonce, setDecodeNonce] = useState(0);
  const valuesRef = useRef(values);
  const decodedVinRef = useRef<string | null>(initialValues?.vin ? initialValues.vin.toUpperCase() : null);
  const autoFilledRef = useRef<{ year?: string; make?: string; model?: string }>({});
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    valuesRef.current = values;
  }, [values]);

  const normalizedVin = values.vin.replace(/[\s-]/g, "").toUpperCase();
  const isStandardVin = STANDARD_VIN.test(normalizedVin);

  // Decode once per distinct VIN. Manual edits are preserved because decoded
  // values only replace fields that are empty or still hold the decoded value.
  useEffect(() => {
    if (!isStandardVin) return;
    if (decodedVinRef.current === normalizedVin) return;

    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setDecodeState("loading");
      setDecodeMessage("Decoding VIN with NHTSA…");

      try {
        const response = await fetch("/api/vin/decode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ vin: normalizedVin }),
          signal: controller.signal,
        });
        const payload = (await response.json().catch(() => ({}))) as {
          result?: { year: string; make: string; model: string; decoded: boolean; message: string };
          error?: string;
        };

        decodedVinRef.current = normalizedVin;

        if (!response.ok || !payload.result) {
          setDecodeState("error");
          setDecodeMessage(payload.error ?? "This VIN could not be decoded. Enter the details manually.");
          return;
        }

        const { result } = payload;
        setValues((previous) => {
          const next = { ...previous };
          const apply = (key: "year" | "make" | "model", decoded: string) => {
            if (!decoded) return;
            const autoValue = autoFilledRef.current[key];
            if (!previous[key] || previous[key] === autoValue) {
              next[key] = decoded;
              autoFilledRef.current[key] = decoded;
            }
          };
          apply("year", result.year);
          apply("make", result.make);
          apply("model", result.model);
          return next;
        });

        setDecodeState(result.decoded ? "success" : "error");
        setDecodeMessage(result.message);
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
        decodedVinRef.current = normalizedVin;
        setDecodeState("error");
        setDecodeMessage("Could not reach the VIN decoder. Enter the details manually.");
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [normalizedVin, isStandardVin, decodeNonce]);

  const stateOptions = useMemo(() => {
    const priority = US_STATES.filter((state) => (PRIORITY_STATE_CODES as readonly string[]).includes(state.code));
    const rest = US_STATES.filter((state) => !(PRIORITY_STATE_CODES as readonly string[]).includes(state.code));
    return { priority, rest };
  }, []);

  const locationOptions = useMemo(() => {
    const selected = values.location_id;
    const active = locations.filter((location) => location.active || location.id === selected);
    return active;
  }, [locations, values.location_id]);

  function update<K extends keyof VehicleFormValues>(key: K, value: VehicleFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key as string];
      return next;
    });
  }

  function updateVin(raw: string) {
    setDuplicate(null);
    setConfirmDuplicate(false);
    const next = raw.toUpperCase();
    if (next.replace(/[\s-]/g, "") !== decodedVinRef.current) {
      setDecodeState("idle");
      setDecodeMessage(null);
    }
    update("vin", next);
  }

  function retryDecode() {
    decodedVinRef.current = null;
    setDecodeNonce((value) => value + 1);
  }

  const vinHint = values.vin.trim()
    ? values.vin.replace(/[\s-]/g, "").length === 17
      ? "Standard 17-character VIN."
      : "Not 17 characters — confirm below if this is a historical or unusual record."
    : "17 characters. Letters I, O and Q are not used.";

  const isSold = values.sale_status === "sold";
  const requiresNewTitleFields = isSold && mode === "create";

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setErrors({});

    try {
      const response = await fetch(mode === "create" ? "/api/vehicles" : `/api/vehicles/${vehicleId}`, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, nonstandardVin, confirmDuplicate }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        vehicle?: { id: string };
        duplicate?: boolean;
        canOverride?: boolean;
      };

      if (!response.ok) {
        setErrors(payload.fields ?? {});
        setFormError(payload.error ?? "Unable to save the vehicle.");
        if (payload.duplicate) {
          setDuplicate({ canOverride: Boolean(payload.canOverride), message: payload.error ?? "" });
        }
        return;
      }

      const id = payload.vehicle?.id ?? vehicleId;
      router.push(`/vehicles/${id}`);
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function fieldError(name: keyof VehicleFormValues) {
    return errors[name] ? <p className="field-error">{errors[name]}</p> : null;
  }

  const inputClass = (name: keyof VehicleFormValues) => `input ${errors[name] ? "input-error" : ""}`;

  return (
    <form onSubmit={handleSubmit} noValidate className="mt-6">
      {formError ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formError}</span>
        </div>
      ) : null}

      {duplicate ? (
        <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Duplicate VIN detected</p>
          <p className="mt-1">{duplicate.message}</p>
          {duplicate.canOverride ? (
            <label className="mt-3 flex items-start gap-2 font-medium">
              <input
                type="checkbox"
                checked={confirmDuplicate}
                onChange={(event) => setConfirmDuplicate(event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-amber-400 text-brand-600 focus:ring-brand-500"
              />
              This is a separate transaction. Create the title record anyway.
            </label>
          ) : (
            <p className="mt-2 text-xs font-medium">
              Ask a manager or administrator to confirm a separate transaction if one is needed.
            </p>
          )}
        </div>
      ) : null}

      <div className="card p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sm:col-span-2 lg:col-span-3">
            <label htmlFor="vin" className="label">
              VIN <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <input
                id="vin"
                name="vin"
                className={`${inputClass("vin")} font-mono uppercase ${decodeState === "loading" ? "pr-10" : ""}`}
                value={values.vin}
                onChange={(event) => updateVin(event.target.value)}
                placeholder="Enter 17-digit VIN"
                maxLength={40}
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={Boolean(errors.vin)}
                aria-describedby="vin-status"
              />
              {decodeState === "loading" ? (
                <span className="pointer-events-none absolute right-3 top-3 flex h-4 w-4">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600" />
                </span>
              ) : null}
            </div>
            {fieldError("vin")}
            <p className="mt-1 text-xs text-slate-500">{vinHint}</p>

            <p
              id="vin-status"
              role="status"
              aria-live="polite"
              className={`mt-1 flex items-center gap-1.5 text-xs font-medium ${
                decodeState === "success"
                  ? "text-emerald-600"
                  : decodeState === "error"
                    ? "text-amber-700"
                    : "text-slate-500"
              }`}
            >
              {decodeState === "success" ? "✓ " : null}
              {decodeMessage ?? ""}
              {decodeState === "error" && isStandardVin ? (
                <button type="button" onClick={retryDecode} className="font-semibold text-brand-600 hover:text-brand-700">
                  Try again
                </button>
              ) : null}
            </p>

            {values.vin.replace(/[\s-]/g, "").length !== 17 ? (
              <label className="mt-2 inline-flex items-start gap-2 text-xs font-medium text-slate-600">
                <input
                  type="checkbox"
                  checked={nonstandardVin}
                  onChange={(event) => setNonstandardVin(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                Historical or non-standard VIN (shorter identifier)
              </label>
            ) : null}
          </div>

          <div>
            <label htmlFor="year" className="label">
              Year <span className="text-red-500">*</span>
            </label>
            <input
              id="year"
              name="year"
              inputMode="numeric"
              className={inputClass("year")}
              value={values.year}
              onChange={(event) => update("year", event.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
              placeholder="Year"
            />
            {fieldError("year")}
          </div>

          <div>
            <label htmlFor="make" className="label">
              Make <span className="text-red-500">*</span>
            </label>
            <input
              id="make"
              name="make"
              className={inputClass("make")}
              value={values.make}
              onChange={(event) => update("make", event.target.value)}
              placeholder="Make"
            />
            {fieldError("make")}
          </div>

          <div>
            <label htmlFor="model" className="label">
              Model <span className="text-red-500">*</span>
            </label>
            <input
              id="model"
              name="model"
              className={inputClass("model")}
              value={values.model}
              onChange={(event) => update("model", event.target.value)}
              placeholder="Model"
            />
            {fieldError("model")}
          </div>

          <div>
            <LocationPicker
              id="location_id"
              value={values.location_id}
              onChange={(locationId) => update("location_id", locationId)}
              options={locationOptions}
              required
              error={errors.location_id}
            />
          </div>

          <div className="sm:col-span-2">
            <span className="label">Sale Status</span>
            <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-1" role="group" aria-label="Sale status">
              {SALE_STATUSES.map((option) => {
                const active = values.sale_status === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => update("sale_status", option.value)}
                    className={`rounded-md px-3.5 py-1.5 text-sm font-semibold transition-colors ${
                      active ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            {fieldError("sale_status")}
            <p className="mt-1 text-xs text-slate-500">
              {isSold
                ? mode === "create"
                  ? "Customer, deal, BMV, purchase and phone details are required for a new title."
                  : "Customer name is required. Older records can be saved without a deal number, BMV state, purchase date or phone."
                : "Inventory vehicles do not need customer details."}
            </p>
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <CustomerPicker
              value={values.customer_id}
              onChange={(customerId, customer: Customer | null) => {
                setValues((current) => ({
                  ...current,
                  customer_id: customerId,
                  customer_name: customer
                    ? `${customer.first_name} ${customer.last_name}`.trim()
                    : current.customer_name,
                  customer_phone: customer?.phone ?? current.customer_phone,
                  customer_email: customer?.email ?? current.customer_email,
                  state: customer?.state ?? current.state,
                }));
                setErrors((current) => {
                  const next = { ...current };
                  delete next.customer_name;
                  delete next.customer_phone;
                  delete next.customer_email;
                  delete next.state;
                  return next;
                });
              }}
              helpText="Select an existing customer to fill their contact details, or add a new customer without leaving this form."
              error={errors.customer_id}
            />
          </div>

          <div>
            <label htmlFor="customer_name" className="label">
              Customer Name {isSold ? <span className="text-red-500">*</span> : <span className="text-slate-400">(optional)</span>}
            </label>
            <input
              id="customer_name"
              name="customer_name"
              className={inputClass("customer_name")}
              value={values.customer_name}
              onChange={(event) => update("customer_name", event.target.value)}
              placeholder={isSold ? "Customer Name" : "Optional until sold"}
            />
            {fieldError("customer_name")}
          </div>

          <div>
            <label htmlFor="customer_phone" className="label">
              Customer Phone{" "}
              {requiresNewTitleFields ? (
                <span className="text-red-500">*</span>
              ) : (
                <span className="text-slate-400">(optional)</span>
              )}
            </label>
            <input
              id="customer_phone"
              name="customer_phone"
              type="tel"
              className={inputClass("customer_phone")}
              value={values.customer_phone}
              onChange={(event) => update("customer_phone", event.target.value)}
              placeholder="(317) 555-0134"
            />
            {fieldError("customer_phone")}
          </div>

          <div>
            <label htmlFor="customer_email" className="label">
              Customer Email <span className="text-slate-400">(optional)</span>
            </label>
            <input
              id="customer_email"
              name="customer_email"
              type="email"
              className={inputClass("customer_email")}
              value={values.customer_email}
              onChange={(event) => update("customer_email", event.target.value)}
              placeholder="customer@email.com"
            />
            {fieldError("customer_email")}
          </div>

          <div>
            <label htmlFor="state" className="label">
              State <span className="text-red-500">*</span>
            </label>
            <select
              id="state"
              name="state"
              className={inputClass("state")}
              value={values.state}
              onChange={(event) => update("state", event.target.value)}
            >
              <option value="">Select State</option>
              <optgroup label="Frequent">
                {stateOptions.priority.map((state) => (
                  <option key={state.code} value={state.code}>
                    {state.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="All states">
                {stateOptions.rest.map((state) => (
                  <option key={state.code} value={state.code}>
                    {state.name}
                  </option>
                ))}
              </optgroup>
            </select>
            {fieldError("state")}
          </div>

          <div>
            <label htmlFor="deal_number" className="label">
              Deal Number{" "}
              {requiresNewTitleFields ? (
                <span className="text-red-500">*</span>
              ) : (
                <span className="text-slate-400">(optional)</span>
              )}
            </label>
            <input
              id="deal_number"
              name="deal_number"
              className={inputClass("deal_number")}
              value={values.deal_number}
              onChange={(event) => update("deal_number", event.target.value)}
              placeholder="Deal #"
            />
            {fieldError("deal_number")}
          </div>

          <div>
            <label htmlFor="bmv_state" className="label">
              BMV State{" "}
              {requiresNewTitleFields ? (
                <span className="text-red-500">*</span>
              ) : (
                <span className="text-slate-400">(optional)</span>
              )}
            </label>
            <select
              id="bmv_state"
              name="bmv_state"
              className={inputClass("bmv_state")}
              value={values.bmv_state}
              onChange={(event) => update("bmv_state", event.target.value)}
            >
              <option value="">Select BMV State</option>
              <optgroup label="Frequent">
                {stateOptions.priority.map((state) => (
                  <option key={state.code} value={state.code}>
                    {state.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="All states">
                {stateOptions.rest.map((state) => (
                  <option key={state.code} value={state.code}>
                    {state.name}
                  </option>
                ))}
              </optgroup>
            </select>
            {fieldError("bmv_state")}
          </div>

          <div>
            <label htmlFor="paid_via" className="label">
              Paid Via <span className="text-slate-400">(optional)</span>
            </label>
            <input
              id="paid_via"
              name="paid_via"
              className={inputClass("paid_via")}
              value={values.paid_via}
              onChange={(event) => update("paid_via", event.target.value)}
              placeholder="Cash, check, card…"
            />
            {fieldError("paid_via")}
          </div>

          <div>
            <label htmlFor="contact_date" className="label">
              Contact Date <span className="text-slate-400">(optional)</span>
            </label>
            <input
              id="contact_date"
              name="contact_date"
              type="date"
              className={inputClass("contact_date")}
              value={values.contact_date}
              onChange={(event) => update("contact_date", event.target.value)}
            />
            {fieldError("contact_date")}
          </div>

          <div>
            <label htmlFor="complete_by" className="label">
              Complete By <span className="text-slate-400">(optional)</span>
            </label>
            <input
              id="complete_by"
              name="complete_by"
              type="date"
              className={inputClass("complete_by")}
              value={values.complete_by}
              onChange={(event) => update("complete_by", event.target.value)}
            />
            {fieldError("complete_by")}
          </div>

          <div>
            <label htmlFor="date_added" className="label">
              Date Added <span className="text-red-500">*</span>
            </label>
            <input
              id="date_added"
              name="date_added"
              type="date"
              className={inputClass("date_added")}
              value={values.date_added}
              onChange={(event) => update("date_added", event.target.value)}
            />
            {fieldError("date_added")}
          </div>

          <div>
            <label htmlFor="status" className="label">
              Title Status <span className="text-red-500">*</span>
            </label>
            <select
              id="status"
              name="status"
              className={inputClass("status")}
              value={values.status}
              onChange={(event) => update("status", event.target.value)}
            >
              <optgroup label="Title statuses">
                {TITLE_STATUSES.filter((status) => !status.legacy).map((status) => (
                  <option key={status.value} value={status.value}>
                    {status.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Legacy statuses">
                {TITLE_STATUSES.filter((status) => status.legacy).map((status) => (
                  <option key={status.value} value={status.value}>
                    {status.label}
                  </option>
                ))}
              </optgroup>
            </select>
            {fieldError("status")}
          </div>

          <div>
            <label htmlFor="title_source" className="label">
              Title Source
            </label>
            <select
              id="title_source"
              name="title_source"
              className={inputClass("title_source")}
              value={values.title_source}
              onChange={(event) => update("title_source", event.target.value)}
            >
              <option value="">Select Source</option>
              {TITLE_SOURCES.map((source) => (
                <option key={source.value} value={source.value}>
                  {source.label}
                </option>
              ))}
            </select>
            {fieldError("title_source")}
            <p className="mt-1 text-xs text-slate-500">
              A repossessed vehicle keeps its previous owner in the ownership history when it is sold again.
            </p>
          </div>

          {values.title_source === "repossession" ? (
            <>
              <div>
                <label htmlFor="repossession_date" className="label">
                  Repossession Date <span className="text-red-500">*</span>
                </label>
                <input
                  id="repossession_date"
                  name="repossession_date"
                  type="date"
                  className={inputClass("repossession_date")}
                  value={values.repossession_date}
                  onChange={(event) => update("repossession_date", event.target.value)}
                />
                {fieldError("repossession_date")}
              </div>

              <div>
                <label htmlFor="repossessed_from" className="label">
                  Repossessed From <span className="text-red-500">*</span>
                </label>
                <input
                  id="repossessed_from"
                  name="repossessed_from"
                  className={inputClass("repossessed_from")}
                  value={values.repossessed_from}
                  onChange={(event) => update("repossessed_from", event.target.value)}
                  placeholder="Prior owner or lienholder"
                />
                {fieldError("repossessed_from")}
              </div>
            </>
          ) : null}

          <div>
            <label htmlFor="purchase_date" className="label">
              Purchase Date{" "}
              {requiresNewTitleFields ? <span className="text-red-500">*</span> : <span className="text-slate-400">(optional)</span>}
            </label>
            <input
              id="purchase_date"
              name="purchase_date"
              type="date"
              className={inputClass("purchase_date")}
              value={values.purchase_date}
              onChange={(event) => update("purchase_date", event.target.value)}
            />
            {fieldError("purchase_date")}
          </div>

          <div>
            <label htmlFor="sale_date" className="label">
              Sale Date <span className="text-slate-400">(optional)</span>
            </label>
            <input
              id="sale_date"
              name="sale_date"
              type="date"
              className={inputClass("sale_date")}
              value={values.sale_date}
              onChange={(event) => update("sale_date", event.target.value)}
            />
            {fieldError("sale_date")}
          </div>

          <div>
            <label htmlFor="title_number" className="label">
              Title Number
            </label>
            <input
              id="title_number"
              name="title_number"
              className={inputClass("title_number")}
              value={values.title_number}
              onChange={(event) => update("title_number", event.target.value)}
              placeholder="Title number"
            />
            {fieldError("title_number")}
          </div>

          <div>
            <label htmlFor="date_title_received" className="label">
              Date Title Received
            </label>
            <input
              id="date_title_received"
              name="date_title_received"
              type="date"
              className={inputClass("date_title_received")}
              value={values.date_title_received}
              onChange={(event) => update("date_title_received", event.target.value)}
            />
            {fieldError("date_title_received")}
          </div>

          <div>
            <label htmlFor="date_submitted" className="label">
              Date Submitted to BMV
            </label>
            <input
              id="date_submitted"
              name="date_submitted"
              type="date"
              className={inputClass("date_submitted")}
              value={values.date_submitted}
              onChange={(event) => update("date_submitted", event.target.value)}
            />
            {fieldError("date_submitted")}
          </div>

          <div>
            <label htmlFor="date_issued" className="label">
              Date Title Issued
            </label>
            <input
              id="date_issued"
              name="date_issued"
              type="date"
              className={inputClass("date_issued")}
              value={values.date_issued}
              onChange={(event) => update("date_issued", event.target.value)}
            />
            {fieldError("date_issued")}
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <label htmlFor="notes" className="label">
              Notes
            </label>
            <textarea
              id="notes"
              name="notes"
              rows={4}
              className={inputClass("notes")}
              value={values.notes}
              onChange={(event) => update("notes", event.target.value)}
              placeholder="Add any notes…"
            />
            {fieldError("notes")}
          </div>
        </div>
      </div>

      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button
          type="button"
          className="btn-secondary"
          onClick={() => router.push(mode === "edit" && vehicleId ? `/vehicles/${vehicleId}` : "/vehicles")}
          disabled={saving}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn-primary"
          disabled={saving || (Boolean(duplicate) && (!duplicate?.canOverride || !confirmDuplicate))}
        >
          {saving ? "Saving…" : mode === "create" ? "Save Title Record" : "Save Changes"}
        </button>
      </div>
    </form>
  );
}
