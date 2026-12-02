"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PRIORITY_STATE_CODES, TITLE_SOURCES, TITLE_STATUSES, US_STATES } from "@/lib/constants";
import { AlertIcon } from "./Icons";

export type VehicleFormValues = {
  vin: string;
  year: string;
  make: string;
  model: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  state: string;
  date_added: string;
  purchase_date: string;
  sale_date: string;
  title_number: string;
  title_source: string;
  status: string;
  date_title_received: string;
  date_submitted: string;
  date_issued: string;
  notes: string;
};

type Props = {
  mode: "create" | "edit";
  vehicleId?: string;
  initialValues?: Partial<VehicleFormValues>;
};

const today = () => new Date().toISOString().slice(0, 10);

export const EMPTY_VEHICLE: VehicleFormValues = {
  vin: "",
  year: "",
  make: "",
  model: "",
  customer_name: "",
  customer_phone: "",
  customer_email: "",
  state: "",
  date_added: today(),
  purchase_date: "",
  sale_date: "",
  title_number: "",
  title_source: "",
  status: "awaiting_title",
  date_title_received: "",
  date_submitted: "",
  date_issued: "",
  notes: "",
};

export function VehicleForm({ mode, vehicleId, initialValues }: Props) {
  const router = useRouter();
  const [values, setValues] = useState<VehicleFormValues>({ ...EMPTY_VEHICLE, ...initialValues });
  const [nonstandardVin, setNonstandardVin] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const stateOptions = useMemo(() => {
    const priority = US_STATES.filter((state) => (PRIORITY_STATE_CODES as readonly string[]).includes(state.code));
    const rest = US_STATES.filter((state) => !(PRIORITY_STATE_CODES as readonly string[]).includes(state.code));
    return { priority, rest };
  }, []);

  function update<K extends keyof VehicleFormValues>(key: K, value: VehicleFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key as string];
      return next;
    });
  }

  const vinHint = values.vin.trim()
    ? values.vin.replace(/[\s-]/g, "").length === 17
      ? "Standard 17-character VIN."
      : "Not 17 characters — confirm below if this is a historical or unusual record."
    : "17 characters. Letters I, O and Q are not used.";

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setErrors({});

    try {
      const response = await fetch(mode === "create" ? "/api/vehicles" : `/api/vehicles/${vehicleId}`, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, nonstandardVin }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        vehicle?: { id: string };
      };

      if (!response.ok) {
        setErrors(payload.fields ?? {});
        setFormError(payload.error ?? "Unable to save the vehicle.");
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

      <div className="card p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="sm:col-span-2 lg:col-span-3">
            <label htmlFor="vin" className="label">
              VIN <span className="text-red-500">*</span>
            </label>
            <input
              id="vin"
              name="vin"
              className={`${inputClass("vin")} font-mono uppercase`}
              value={values.vin}
              onChange={(event) => update("vin", event.target.value.toUpperCase())}
              placeholder="Enter 17-digit VIN"
              maxLength={40}
              autoComplete="off"
              aria-invalid={Boolean(errors.vin)}
            />
            {fieldError("vin")}
            <p className="mt-1 text-xs text-slate-500">{vinHint}</p>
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
            <label htmlFor="customer_name" className="label">
              Customer Name <span className="text-red-500">*</span>
            </label>
            <input
              id="customer_name"
              name="customer_name"
              className={inputClass("customer_name")}
              value={values.customer_name}
              onChange={(event) => update("customer_name", event.target.value)}
              placeholder="Customer Name"
            />
            {fieldError("customer_name")}
          </div>

          <div>
            <label htmlFor="customer_phone" className="label">
              Customer Phone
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
              Customer Email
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
              Status <span className="text-red-500">*</span>
            </label>
            <select
              id="status"
              name="status"
              className={inputClass("status")}
              value={values.status}
              onChange={(event) => update("status", event.target.value)}
            >
              {TITLE_STATUSES.map((status) => (
                <option key={status.value} value={status.value}>
                  {status.label}
                </option>
              ))}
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
          </div>

          <div>
            <label htmlFor="purchase_date" className="label">
              Purchase Date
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
              Sale Date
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
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? "Saving…" : "Save Vehicle"}
        </button>
      </div>
    </form>
  );
}
