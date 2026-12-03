"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PRIORITY_STATE_CODES, TOTAL_LOSS_STATUSES, US_STATES } from "@/lib/constants";
import type { TotalLossCase } from "@/lib/total-loss";
import { AlertIcon, SearchIcon, XIcon } from "./Icons";
import { CustomerPicker } from "./CustomerPicker";
import { LocationPicker, type LocationOption } from "./LocationPicker";
import type { Customer } from "@/lib/customers";

type LinkedVehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  deal_number: string | null;
  location_name: string;
};

type Values = {
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  customer_state: string;
  deal_number: string;
  year: string;
  make: string;
  model: string;
  vin: string;
  location_id: string;
  insurance_company: string;
  claim_number: string;
  adjuster_name: string;
  adjuster_phone: string;
  adjuster_email: string;
  accident_date: string;
  total_loss_date: string;
  settlement_amount: string;
  lienholder: string;
  loan_payoff_amount: string;
  customer_notes: string;
  status: string;
  settlement_check_received: boolean;
  settlement_check_date: string;
  payoff_sent_date: string;
  payoff_confirmed: boolean;
  title_received_date: string;
  title_transferred: boolean;
  bmv_submitted_date: string;
  bmv_reference: string;
  title_requirements_complete: boolean;
};

const EMPTY: Values = {
  customer_name: "",
  customer_phone: "",
  customer_email: "",
  customer_state: "",
  deal_number: "",
  year: "",
  make: "",
  model: "",
  vin: "",
  location_id: "",
  insurance_company: "",
  claim_number: "",
  adjuster_name: "",
  adjuster_phone: "",
  adjuster_email: "",
  accident_date: "",
  total_loss_date: "",
  settlement_amount: "",
  lienholder: "",
  loan_payoff_amount: "",
  customer_notes: "",
  status: "newly_reported",
  settlement_check_received: false,
  settlement_check_date: "",
  payoff_sent_date: "",
  payoff_confirmed: false,
  title_received_date: "",
  title_transferred: false,
  bmv_submitted_date: "",
  bmv_reference: "",
  title_requirements_complete: false,
};

function fromCase(totalLossCase: TotalLossCase): Values {
  return {
    ...EMPTY,
    customer_name: totalLossCase.customer_name ?? "",
    customer_phone: totalLossCase.customer_phone ?? "",
    customer_email: totalLossCase.customer_email ?? "",
    customer_state: totalLossCase.customer_state ?? "",
    deal_number: totalLossCase.deal_number ?? "",
    year: String(totalLossCase.year),
    make: totalLossCase.make,
    model: totalLossCase.model,
    vin: totalLossCase.vin,
    location_id: totalLossCase.location_id,
    insurance_company: totalLossCase.insurance_company,
    claim_number: totalLossCase.claim_number ?? "",
    adjuster_name: totalLossCase.adjuster_name ?? "",
    adjuster_phone: totalLossCase.adjuster_phone ?? "",
    adjuster_email: totalLossCase.adjuster_email ?? "",
    accident_date: totalLossCase.accident_date ?? "",
    total_loss_date: totalLossCase.total_loss_date ?? "",
    settlement_amount: totalLossCase.settlement_amount ?? "",
    lienholder: totalLossCase.lienholder ?? "",
    loan_payoff_amount: totalLossCase.loan_payoff_amount ?? "",
    customer_notes: totalLossCase.customer_notes ?? "",
    status: totalLossCase.status,
    settlement_check_received: totalLossCase.settlement_check_received,
    settlement_check_date: totalLossCase.settlement_check_date ?? "",
    payoff_sent_date: totalLossCase.payoff_sent_date ?? "",
    payoff_confirmed: totalLossCase.payoff_confirmed,
    title_received_date: totalLossCase.title_received_date ?? "",
    title_transferred: totalLossCase.title_transferred,
    bmv_submitted_date: totalLossCase.bmv_submitted_date ?? "",
    bmv_reference: totalLossCase.bmv_reference ?? "",
    title_requirements_complete: totalLossCase.title_requirements_complete,
  };
}

export function TotalLossForm({
  mode,
  caseId,
  locations,
  initialCase,
}: {
  mode: "create" | "edit";
  caseId?: string;
  locations: LocationOption[];
  initialCase?: TotalLossCase;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Values>(initialCase ? fromCase(initialCase) : EMPTY);
  const [nonstandardVin, setNonstandardVin] = useState(false);
  const [linkedVehicle, setLinkedVehicle] = useState<LinkedVehicle | null>(null);
  const [customerId, setCustomerId] = useState(initialCase?.customer_id ?? "");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<LinkedVehicle[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const response = await fetch(`/api/vehicles?search=${encodeURIComponent(term)}&pageSize=6`, {
          signal: controller.signal,
        });
        const payload = (await response.json().catch(() => ({}))) as {
          vehicles?: LinkedVehicle[];
          error?: string;
        };
        if (!response.ok) {
          setSearchError(payload.error ?? "Unable to search title records.");
          setResults([]);
          return;
        }
        setResults(payload.vehicles ?? []);
      } catch (error) {
        if ((error as Error).name !== "AbortError") {
          setSearchError("Unable to search title records.");
        }
      } finally {
        setSearching(false);
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  function update<K extends keyof Values>(key: K, value: Values[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function selectVehicle(vehicle: LinkedVehicle) {
    setLinkedVehicle(vehicle);
    setCustomerId(vehicle.customer_id ?? "");
    setQuery("");
    setResults([]);
    setSearchError(null);
    setFormError(null);
    setErrors({});
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setSaved(false);
    setErrors({});

    const body = {
      ...values,
      customer_id: linkedVehicle?.customer_id ?? customerId,
      vehicle_id: linkedVehicle?.id ?? "",
      nonstandardVin,
    };

    try {
      const response = await fetch(
        mode === "create" ? "/api/total-loss" : `/api/total-loss/${caseId}`,
        {
          method: mode === "create" ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        case?: { id: string };
      };
      if (!response.ok) {
        setErrors(payload.fields ?? {});
        setFormError(payload.error ?? "Unable to save the total-loss case.");
        return;
      }
      if (mode === "create") {
        router.push(`/total-loss/${payload.case?.id ?? ""}`);
        router.refresh();
        return;
      }
      setSaved(true);
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const inputClass = (name: keyof Values) => `input ${errors[name] ? "input-error" : ""}`;
  const fieldError = (name: keyof Values) =>
    errors[name] ? <p className="field-error">{errors[name]}</p> : null;
  const locationOptions = locations.filter(
    (location) => location.active || location.id === values.location_id,
  );
  const priorityStates = US_STATES.filter((state) =>
    (PRIORITY_STATE_CODES as readonly string[]).includes(state.code),
  );
  const otherStates = US_STATES.filter(
    (state) => !(PRIORITY_STATE_CODES as readonly string[]).includes(state.code),
  );
  const hasNonstandardVin = values.vin.replace(/[\s-]/g, "").length !== 17;

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {formError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formError}</span>
        </div>
      ) : null}

      {saved ? (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          Case details saved.
        </div>
      ) : null}

      {mode === "create" ? (
        <section className="card p-5 sm:p-6">
          <div className="flex flex-col gap-1 border-b border-slate-200 pb-4">
            <h2 className="text-base font-semibold text-slate-900">Customer & Vehicle</h2>
            <p className="text-xs text-slate-500">
              Link an existing title record to reuse its customer and vehicle details. Only create a new
              record when the vehicle is not already in the system.
            </p>
          </div>

          {linkedVehicle ? (
            <div className="mt-4 rounded-lg border border-brand-200 bg-brand-50/60 px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">
                    Linked title record
                  </p>
                  <p className="mt-1 text-sm font-semibold text-slate-900">
                    {linkedVehicle.year} {linkedVehicle.make} {linkedVehicle.model}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {linkedVehicle.customer_name ?? "No customer"} · {linkedVehicle.vin} ·{" "}
                    {linkedVehicle.location_name}
                  </p>
                  {linkedVehicle.deal_number ? (
                    <p className="mt-0.5 text-xs text-slate-500">Deal {linkedVehicle.deal_number}</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setLinkedVehicle(null)}
                  aria-label="Unlink vehicle"
                  title="Use a different vehicle"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="mt-4">
                <label htmlFor="vehicle-search" className="label">
                  Find Existing Vehicle
                </label>
                <div className="relative">
                  <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <input
                    id="vehicle-search"
                    className="input pl-9"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search VIN, customer, deal number or vehicle"
                    autoComplete="off"
                  />
                  {searching ? (
                    <span className="pointer-events-none absolute right-3 top-3 h-4 w-4">
                      <span className="block h-4 w-4 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600" />
                    </span>
                  ) : null}
                </div>
                {searchError ? <p className="field-error">{searchError}</p> : null}

                {results.length > 0 ? (
                  <ul className="mt-2 divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white">
                    {results.map((vehicle) => (
                      <li key={vehicle.id}>
                        <button
                          type="button"
                          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"
                          onClick={() => selectVehicle(vehicle)}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-slate-900">
                              {vehicle.year} {vehicle.make} {vehicle.model}
                            </span>
                            <span className="block truncate text-xs text-slate-500">
                              {vehicle.customer_name ?? "No customer"} · {vehicle.vin}
                            </span>
                          </span>
                          <span className="shrink-0 text-xs font-semibold text-brand-700">Link</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : query.trim().length >= 2 && !searching && !searchError ? (
                  <p className="mt-2 text-xs text-slate-500">No matching title records. Enter a new vehicle below.</p>
                ) : null}
              </div>

              <div className="mt-5">
                <CustomerPicker
                  value={customerId}
                  onChange={(id, customer: Customer | null) => {
                    setCustomerId(id);
                    if (!customer) return;
                    setValues((current) => ({
                      ...current,
                      customer_name: `${customer.first_name} ${customer.last_name}`.trim(),
                      customer_phone: customer.phone ?? "",
                      customer_email: customer.email ?? "",
                      customer_state: customer.state ?? current.customer_state,
                    }));
                  }}
                  helpText="Selecting a customer links this case and fills their contact details. Add a new customer here without losing the vehicle information already entered."
                />
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label htmlFor="customer_name" className="label">
                    Customer Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="customer_name"
                    className={inputClass("customer_name")}
                    value={values.customer_name}
                    onChange={(event) => update("customer_name", event.target.value)}
                  />
                  {fieldError("customer_name")}
                </div>
                <div>
                  <label htmlFor="customer_phone" className="label">
                    Customer Phone
                  </label>
                  <input
                    id="customer_phone"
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
                    type="email"
                    className={inputClass("customer_email")}
                    value={values.customer_email}
                    onChange={(event) => update("customer_email", event.target.value)}
                  />
                  {fieldError("customer_email")}
                </div>
                <div>
                  <label htmlFor="customer_state" className="label">
                    Customer State <span className="text-red-500">*</span>
                  </label>
                  <select
                    id="customer_state"
                    className={inputClass("customer_state")}
                    value={values.customer_state}
                    onChange={(event) => update("customer_state", event.target.value)}
                  >
                    <option value="">Select State</option>
                    <optgroup label="Frequent">
                      {priorityStates.map((state) => (
                        <option key={state.code} value={state.code}>
                          {state.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="All states">
                      {otherStates.map((state) => (
                        <option key={state.code} value={state.code}>
                          {state.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  {fieldError("customer_state")}
                  <p className="mt-1 text-xs text-slate-500">Used for the title record&apos;s customer state and BMV state.</p>
                </div>
                <div>
                  <label htmlFor="deal_number" className="label">
                    Deal Number
                  </label>
                  <input
                    id="deal_number"
                    className={inputClass("deal_number")}
                    value={values.deal_number}
                    onChange={(event) => update("deal_number", event.target.value)}
                  />
                  {fieldError("deal_number")}
                </div>
                <div>
                  <label htmlFor="year" className="label">
                    Year <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="year"
                    inputMode="numeric"
                    className={inputClass("year")}
                    value={values.year}
                    onChange={(event) => update("year", event.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
                  />
                  {fieldError("year")}
                </div>
                <div>
                  <label htmlFor="make" className="label">
                    Make <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="make"
                    className={inputClass("make")}
                    value={values.make}
                    onChange={(event) => update("make", event.target.value)}
                  />
                  {fieldError("make")}
                </div>
                <div>
                  <label htmlFor="model" className="label">
                    Model <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="model"
                    className={inputClass("model")}
                    value={values.model}
                    onChange={(event) => update("model", event.target.value)}
                  />
                  {fieldError("model")}
                </div>
                <div>
                  <label htmlFor="vin" className="label">
                    VIN <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="vin"
                    className={`${inputClass("vin")} font-mono uppercase`}
                    value={values.vin}
                    onChange={(event) => update("vin", event.target.value.toUpperCase())}
                    maxLength={40}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {fieldError("vin")}
                  {hasNonstandardVin ? (
                    <label className="mt-2 inline-flex items-start gap-2 text-xs font-medium text-slate-600">
                      <input
                        type="checkbox"
                        checked={nonstandardVin}
                        onChange={(event) => setNonstandardVin(event.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                      />
                      Historical or non-standard VIN
                    </label>
                  ) : null}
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
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="card p-4">
          <p className="text-xs text-slate-500">
            Customer and vehicle details are shared with{" "}
            <a href={`/vehicles/${initialCase?.vehicle_id}`} className="font-semibold text-brand-700 hover:text-brand-800">
              the Title Tracker record
            </a>
            . Update those details there so both modules stay in sync.
          </p>
        </section>
      )}

      <section className="card p-5 sm:p-6">
        <div className="border-b border-slate-200 pb-4">
          <h2 className="text-base font-semibold text-slate-900">Insurance Claim</h2>
          <p className="mt-0.5 text-xs text-slate-500">Carrier, claim and adjuster information.</p>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="insurance_company" className="label">
              Insurance Company <span className="text-red-500">*</span>
            </label>
            <input
              id="insurance_company"
              className={inputClass("insurance_company")}
              value={values.insurance_company}
              onChange={(event) => update("insurance_company", event.target.value)}
            />
            {fieldError("insurance_company")}
          </div>
          <div>
            <label htmlFor="claim_number" className="label">
              Claim Number
            </label>
            <input
              id="claim_number"
              className={inputClass("claim_number")}
              value={values.claim_number}
              onChange={(event) => update("claim_number", event.target.value)}
            />
            {fieldError("claim_number")}
          </div>
          <div>
            <label htmlFor="adjuster_name" className="label">
              Adjuster Name
            </label>
            <input
              id="adjuster_name"
              className={inputClass("adjuster_name")}
              value={values.adjuster_name}
              onChange={(event) => update("adjuster_name", event.target.value)}
            />
            {fieldError("adjuster_name")}
          </div>
          <div>
            <label htmlFor="adjuster_phone" className="label">
              Adjuster Phone
            </label>
            <input
              id="adjuster_phone"
              type="tel"
              className={inputClass("adjuster_phone")}
              value={values.adjuster_phone}
              onChange={(event) => update("adjuster_phone", event.target.value)}
            />
            {fieldError("adjuster_phone")}
          </div>
          <div>
            <label htmlFor="adjuster_email" className="label">
              Adjuster Email
            </label>
            <input
              id="adjuster_email"
              type="email"
              className={inputClass("adjuster_email")}
              value={values.adjuster_email}
              onChange={(event) => update("adjuster_email", event.target.value)}
            />
            {fieldError("adjuster_email")}
          </div>
          <div>
            <label htmlFor="accident_date" className="label">
              Date of Accident
            </label>
            <input
              id="accident_date"
              type="date"
              className={inputClass("accident_date")}
              value={values.accident_date}
              onChange={(event) => update("accident_date", event.target.value)}
            />
            {fieldError("accident_date")}
          </div>
          <div>
            <label htmlFor="total_loss_date" className="label">
              Date Declared Total Loss
            </label>
            <input
              id="total_loss_date"
              type="date"
              className={inputClass("total_loss_date")}
              value={values.total_loss_date}
              onChange={(event) => update("total_loss_date", event.target.value)}
            />
            {fieldError("total_loss_date")}
          </div>
          {mode === "create" ? (
            <div>
              <label htmlFor="status" className="label">
                Starting Status
              </label>
              <select
                id="status"
                className={inputClass("status")}
                value={values.status}
                onChange={(event) => update("status", event.target.value)}
              >
                {TOTAL_LOSS_STATUSES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {fieldError("status")}
            </div>
          ) : null}
        </div>
      </section>

      <section className="card p-5 sm:p-6">
        <div className="border-b border-slate-200 pb-4">
          <h2 className="text-base font-semibold text-slate-900">Settlement & Lienholder</h2>
          <p className="mt-0.5 text-xs text-slate-500">Amounts are tracked for reference; they are not a payoff calculation.</p>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="settlement_amount" className="label">
              Insurance Settlement Amount
            </label>
            <input
              id="settlement_amount"
              inputMode="decimal"
              className={inputClass("settlement_amount")}
              value={values.settlement_amount}
              onChange={(event) => update("settlement_amount", event.target.value)}
              placeholder="0.00"
            />
            {fieldError("settlement_amount")}
          </div>
          <div>
            <label htmlFor="loan_payoff_amount" className="label">
              Loan Payoff Amount
            </label>
            <input
              id="loan_payoff_amount"
              inputMode="decimal"
              className={inputClass("loan_payoff_amount")}
              value={values.loan_payoff_amount}
              onChange={(event) => update("loan_payoff_amount", event.target.value)}
              placeholder="0.00"
            />
            {fieldError("loan_payoff_amount")}
          </div>
          <div>
            <label htmlFor="lienholder" className="label">
              Lienholder
            </label>
            <input
              id="lienholder"
              className={inputClass("lienholder")}
              value={values.lienholder}
              onChange={(event) => update("lienholder", event.target.value)}
            />
            {fieldError("lienholder")}
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          Any remaining balance or surplus is shown for reference only. Confirm the lienholder payoff and every
          applicable requirement before treating any amount as payable to the customer.
        </div>
      </section>

      {mode === "edit" ? (
        <>
          <section className="card p-5 sm:p-6">
            <div className="border-b border-slate-200 pb-4">
              <h2 className="text-base font-semibold text-slate-900">Payments</h2>
              <p className="mt-0.5 text-xs text-slate-500">Settlement check and lienholder payoff progress.</p>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex items-start gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={values.settlement_check_received}
                  onChange={(event) => update("settlement_check_received", event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                Settlement Check Received
              </label>
              <div>
                <label htmlFor="settlement_check_date" className="label">
                  Check Received Date
                </label>
                <input
                  id="settlement_check_date"
                  type="date"
                  className={inputClass("settlement_check_date")}
                  value={values.settlement_check_date}
                  onChange={(event) => update("settlement_check_date", event.target.value)}
                />
                {fieldError("settlement_check_date")}
              </div>
              <div>
                <label htmlFor="payoff_sent_date" className="label">
                  Payoff Sent Date
                </label>
                <input
                  id="payoff_sent_date"
                  type="date"
                  className={inputClass("payoff_sent_date")}
                  value={values.payoff_sent_date}
                  onChange={(event) => update("payoff_sent_date", event.target.value)}
                />
                {fieldError("payoff_sent_date")}
              </div>
              <label className="flex items-start gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={values.payoff_confirmed}
                  onChange={(event) => update("payoff_confirmed", event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                Payoff Confirmed
              </label>
            </div>
          </section>

          <section className="card p-5 sm:p-6">
            <div className="border-b border-slate-200 pb-4">
              <h2 className="text-base font-semibold text-slate-900">Title Handoff</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Track receipt, transfer and BMV submission here; use the linked title record for full title work.
              </p>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="title_received_date" className="label">
                  Title Received Date
                </label>
                <input
                  id="title_received_date"
                  type="date"
                  className={inputClass("title_received_date")}
                  value={values.title_received_date}
                  onChange={(event) => update("title_received_date", event.target.value)}
                />
                {fieldError("title_received_date")}
              </div>
              <div>
                <label htmlFor="bmv_submitted_date" className="label">
                  BMV Submitted Date
                </label>
                <input
                  id="bmv_submitted_date"
                  type="date"
                  className={inputClass("bmv_submitted_date")}
                  value={values.bmv_submitted_date}
                  onChange={(event) => update("bmv_submitted_date", event.target.value)}
                />
                {fieldError("bmv_submitted_date")}
              </div>
              <div>
                <label htmlFor="bmv_reference" className="label">
                  BMV Reference
                </label>
                <input
                  id="bmv_reference"
                  className={inputClass("bmv_reference")}
                  value={values.bmv_reference}
                  onChange={(event) => update("bmv_reference", event.target.value)}
                  placeholder="Tracking, receipt or submission #"
                />
                {fieldError("bmv_reference")}
              </div>
              <div className="space-y-3 pt-1">
                <label className="flex items-start gap-2 text-sm font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={values.title_transferred}
                    onChange={(event) => update("title_transferred", event.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  Title Transferred
                </label>
                <label className="flex items-start gap-2 text-sm font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={values.title_requirements_complete}
                    onChange={(event) => update("title_requirements_complete", event.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  Title Requirements Complete
                </label>
              </div>
            </div>
          </section>
        </>
      ) : null}

      <section className="card p-5 sm:p-6">
        <h2 className="text-base font-semibold text-slate-900">Customer Notes</h2>
        <textarea
          id="customer_notes"
          rows={4}
          className={`input mt-3 ${errors.customer_notes ? "input-error" : ""}`}
          value={values.customer_notes}
          onChange={(event) => update("customer_notes", event.target.value)}
          placeholder="Anything the team should know about this customer or claim…"
        />
        {fieldError("customer_notes")}
      </section>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button
          type="button"
          className="btn-secondary"
          onClick={() => router.push(mode === "edit" && caseId ? `/total-loss/${caseId}` : "/total-loss")}
          disabled={saving}
        >
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? "Saving…" : mode === "create" ? "Create Total-Loss Case" : "Save Case Details"}
        </button>
      </div>
    </form>
  );
}
