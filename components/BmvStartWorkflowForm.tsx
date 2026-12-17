"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon } from "./Icons";
import { BmvLocationSelect } from "./BmvLocationSelect";
import { CustomerPicker } from "./CustomerPicker";
import { DealPicker } from "./DealPicker";
import { SearchSelect } from "./SearchSelect";
import { VehiclePicker, type VehicleOption } from "./VehiclePicker";
import type { BmvEmployee, BmvState, BmvTemplate } from "@/lib/bmv-documents";
import type { BmvLocation } from "@/lib/bmv-locations";
import type { Customer } from "@/lib/customers";
import type { Deal } from "@/lib/deals";

export function BmvStartWorkflowForm({
  options,
  currentUserId,
  today,
  initialState,
  initialVehicle,
  initialCustomer,
  initialDealNumber,
  defaultDealershipLocationId,
}: {
  options: {
    states: BmvState[];
    templates: BmvTemplate[];
    employees: BmvEmployee[];
    dealershipLocations: { id: string; name: string }[];
    bmvLocations: BmvLocation[];
  };
  currentUserId: string;
  today: string;
  initialState?: string;
  initialVehicle?: {
    id: string;
    label: string;
    vin: string;
    customer_id: string | null;
    customer_name: string | null;
    deal_number: string | null;
    dealership_location_id: string | null;
    dealership_location: string | null;
  } | null;
  initialCustomer?: { id: string; label: string } | null;
  initialDealNumber?: string;
  defaultDealershipLocationId?: string;
}) {
  const router = useRouter();
  const activeStates = options.states.filter((state) => state.active);
  const initialCode =
    (initialState && activeStates.some((state) => state.code === initialState.toUpperCase())
      ? initialState.toUpperCase()
      : activeStates[0]?.code) ?? "";

  const [stateCode, setStateCode] = useState(initialCode);
  const [templateId, setTemplateId] = useState("");
  const [vehicleId, setVehicleId] = useState(initialVehicle?.id ?? "");
  const [vehicleLabel, setVehicleLabel] = useState(initialVehicle?.label ?? "");
  const [vin, setVin] = useState(initialVehicle?.vin ?? "");
  const [customerId, setCustomerId] = useState(initialCustomer?.id ?? initialVehicle?.customer_id ?? "");
  const [customerLabel, setCustomerLabel] = useState(
    initialCustomer?.label ?? initialVehicle?.customer_name ?? "",
  );
  const [dealId, setDealId] = useState("");
  const [dealLabel, setDealLabel] = useState("");
  const [dealNumber, setDealNumber] = useState(initialDealNumber ?? initialVehicle?.deal_number ?? "");
  const [dealershipLocationId, setDealershipLocationId] = useState(
    initialVehicle?.dealership_location_id ?? defaultDealershipLocationId ?? "",
  );
  const [bmvLocationId, setBmvLocationId] = useState("");
  const [assignedUserId, setAssignedUserId] = useState(currentUserId);
  const [startDate, setStartDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const templatesForState = useMemo(
    () => options.templates.filter((template) => template.state_code === stateCode && template.active),
    [options.templates, stateCode],
  );
  const selectedTemplate = templatesForState.find((template) => template.id === templateId) ?? null;

  function changeState(nextCode: string) {
    setStateCode(nextCode);
    const stillValid = options.templates.some(
      (template) => template.id === templateId && template.state_code === nextCode && template.active,
    );
    if (!stillValid) setTemplateId("");
  }

  function chooseVehicle(vehicle: VehicleOption | null) {
    if (!vehicle) {
      setVehicleId("");
      setVehicleLabel("");
      setVin("");
      return;
    }
    setVehicleId(vehicle.id);
    setVehicleLabel(vehicle.label || `${vehicle.year} ${vehicle.make} ${vehicle.model}`);
    setVin(vehicle.vin);
    setCustomerId(vehicle.customer_id ?? "");
    setCustomerLabel(vehicle.customer_name || (vehicle.customer_id ? "Selected customer" : ""));
    setDealId("");
    setDealLabel("");
    setDealNumber(vehicle.deal_number ?? "");
    let locationId = vehicle.dealership_location_id ?? "";
    if (!locationId && vehicle.dealership_location) {
      const match = options.dealershipLocations.find(
        (location) => location.name.toLowerCase() === vehicle.dealership_location!.toLowerCase(),
      );
      locationId = match?.id ?? "";
    }
    setDealershipLocationId(locationId || defaultDealershipLocationId || "");
  }

  function chooseCustomer(customer: Customer | null) {
    if (!customer) {
      setCustomerId("");
      setCustomerLabel("");
      return;
    }
    setCustomerId(customer.id);
    setCustomerLabel(
      customer.name || `${customer.first_name} ${customer.last_name}`.trim() || customer.customer_number,
    );
    if (!dealershipLocationId && customer.dealership_location_id) {
      setDealershipLocationId(customer.dealership_location_id);
    }
  }

  function chooseDeal(deal: Deal | null) {
    if (!deal) {
      setDealId("");
      setDealLabel("");
      return;
    }
    setDealId(deal.id);
    setDealLabel(deal.deal_number);
    setDealNumber(deal.deal_number);
    if (deal.customer_id) {
      setCustomerId(deal.customer_id);
      setCustomerLabel(deal.customer_name || "Selected customer");
    }
    if (deal.location_id) setDealershipLocationId(deal.location_id);
    if (deal.vehicle_id) {
      setVehicleId(deal.vehicle_id);
      setVehicleLabel(deal.vehicle_label || "Selected vehicle");
      if (deal.vin) setVin(deal.vin);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const response = await fetch("/api/bmv/workflows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          state_code: stateCode,
          template_id: templateId,
          vehicle_id: vehicleId || null,
          vin: vin || null,
          customer_id: customerId || null,
          deal_id: dealId || null,
          deal_number: dealNumber || null,
          dealership_location_id: dealershipLocationId || null,
          bmv_location_id: bmvLocationId || null,
          assigned_user_id: assignedUserId || null,
          start_date: startDate || null,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        workflow?: { id: string; workflow_number: string };
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.workflow) {
        setError(data.error ?? "Unable to start the workflow.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      router.push(`/bmv-documents/workflows/${data.workflow.id}`);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-5 space-y-5" noValidate>
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <section className="card p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Workflow</h2>
        <p className="mt-1 text-xs text-slate-500">
          Choose the state and workflow template. The template requirements are copied into this workflow as a snapshot when
          it starts.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="bmv-start-state" className="label">
              State
            </label>
            <select
              id="bmv-start-state"
              className={`input ${fieldErrors.state_code ? "input-error" : ""}`}
              value={stateCode}
              onChange={(event) => changeState(event.target.value)}
            >
              <option value="">Select a state…</option>
              {activeStates.map((state) => (
                <option key={state.code} value={state.code}>
                  {state.code} — {state.name}
                </option>
              ))}
            </select>
            {fieldErrors.state_code ? <p className="field-error">{fieldErrors.state_code}</p> : null}
          </div>
          <div>
            <label htmlFor="bmv-start-template" className="label">
              Workflow Template
            </label>
            <select
              id="bmv-start-template"
              className={`input ${fieldErrors.template_id ? "input-error" : ""}`}
              value={templateId}
              onChange={(event) => setTemplateId(event.target.value)}
              disabled={!stateCode}
            >
              <option value="">
                {stateCode && templatesForState.length === 0 ? "No active templates for this state" : "Select a template…"}
              </option>
              {templatesForState.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name} — {template.transaction_type}
                </option>
              ))}
            </select>
            {fieldErrors.template_id ? <p className="field-error">{fieldErrors.template_id}</p> : null}
            {stateCode && templatesForState.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">
                An administrator can create a template in{" "}
                <Link href="/bmv-documents/templates/new" className="font-semibold text-brand-700">
                  Workflow Templates
                </Link>
                .
              </p>
            ) : null}
          </div>
          {selectedTemplate ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm sm:col-span-2">
              <p className="font-semibold text-slate-900">{selectedTemplate.name}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {selectedTemplate.state_name || selectedTemplate.state_code} · {selectedTemplate.transaction_type} ·{" "}
                {selectedTemplate.requirement_count ?? 0} requirement
                {(selectedTemplate.requirement_count ?? 0) === 1 ? "" : "s"}
              </p>
              {selectedTemplate.description ? (
                <p className="mt-2 whitespace-pre-wrap break-words text-xs text-slate-600">{selectedTemplate.description}</p>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      <section className="card p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Vehicle &amp; Customer</h2>
        <p className="mt-1 text-xs text-slate-500">
          Select an existing vehicle to auto-populate the VIN, customer, deal number and dealership location. Vehicle is
          optional — leave it blank to start a standalone workflow.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="label">Existing Vehicle</label>
            <VehiclePicker
              value={vehicleId}
              initialLabel={vehicleLabel}
              initialSublabel={vin}
              onChange={chooseVehicle}
              placeholder="Search by VIN, year, make or model…"
            />
            {fieldErrors.vehicle_id ? <p className="field-error">{fieldErrors.vehicle_id}</p> : null}
          </div>
          <div>
            <label htmlFor="bmv-start-vin" className="label">
              VIN
            </label>
            <input
              id="bmv-start-vin"
              className={`input font-mono uppercase ${fieldErrors.vin ? "input-error" : ""}`}
              value={vin}
              onChange={(event) => {
                setVin(event.target.value.toUpperCase());
                if (vehicleId) {
                  setVehicleId("");
                  setVehicleLabel("");
                }
              }}
              placeholder="Enter VIN or select a vehicle"
              autoComplete="off"
              autoCapitalize="characters"
            />
            {fieldErrors.vin ? <p className="field-error">{fieldErrors.vin}</p> : null}
          </div>
          <div>
            <label className="label">Existing Customer</label>
            <CustomerPicker
              value={customerId}
              initialLabel={customerLabel}
              onChange={chooseCustomer}
              placeholder="Search customers…"
              allowCreate={false}
            />
            {fieldErrors.customer_id ? <p className="field-error">{fieldErrors.customer_id}</p> : null}
          </div>
          <div>
            <label className="label">Existing Deal</label>
            <DealPicker
              value={dealId}
              initialLabel={dealLabel}
              customerId={customerId || undefined}
              onChange={chooseDeal}
              placeholder="Select existing deal…"
            />
            {fieldErrors.deal_id ? <p className="field-error">{fieldErrors.deal_id}</p> : null}
          </div>
          <div>
            <label htmlFor="bmv-start-deal-number" className="label">
              Deal Number
            </label>
            <input
              id="bmv-start-deal-number"
              className={`input ${fieldErrors.deal_number ? "input-error" : ""}`}
              value={dealNumber}
              onChange={(event) => {
                setDealNumber(event.target.value);
                if (dealId) {
                  setDealId("");
                  setDealLabel("");
                }
              }}
              placeholder="Select a deal or enter a deal number"
              autoComplete="off"
            />
            {fieldErrors.deal_number ? <p className="field-error">{fieldErrors.deal_number}</p> : null}
          </div>
        </div>
      </section>

      <section className="card p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Assignment</h2>
        <p className="mt-1 text-xs text-slate-500">
          Dealership location is the originating dealership. It is separate from the vehicle location, title location and BMV
          location.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="sm:col-span-3">
            <label htmlFor="bmv-start-bmv-location" className="label">
              BMV Office / Location (optional at start)
            </label>
            <BmvLocationSelect
              id="bmv-start-bmv-location"
              locations={options.bmvLocations}
              value={bmvLocationId}
              onChange={setBmvLocationId}
              placeholder="Search BMV office by name, city, state or ZIP…"
              emptyLabel="Not selected yet"
            />
            <p className="mt-1 text-xs text-slate-500">
              The BMV office handling this transaction. It is stored on the workflow separately from the dealership
              location. You can also add it later on the workflow.
            </p>
            {fieldErrors.bmv_location_id ? <p className="field-error">{fieldErrors.bmv_location_id}</p> : null}
          </div>
          <div>
            <label htmlFor="bmv-start-dealership" className="label">
              Dealership Location
            </label>
            <SearchSelect
              id="bmv-start-dealership"
              options={options.dealershipLocations.map((location) => ({ value: location.id, label: location.name }))}
              value={dealershipLocationId}
              onChange={setDealershipLocationId}
              placeholder="Select dealership location…"
              emptyLabel="Auto from vehicle / customer"
            />
            {fieldErrors.dealership_location_id ? <p className="field-error">{fieldErrors.dealership_location_id}</p> : null}
          </div>
          <div>
            <label htmlFor="bmv-start-employee" className="label">
              Assigned Employee
            </label>
            <select
              id="bmv-start-employee"
              className={`input ${fieldErrors.assigned_user_id ? "input-error" : ""}`}
              value={assignedUserId}
              onChange={(event) => setAssignedUserId(event.target.value)}
            >
              <option value="">Unassigned</option>
              {options.employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </select>
            {fieldErrors.assigned_user_id ? <p className="field-error">{fieldErrors.assigned_user_id}</p> : null}
          </div>
          <div>
            <label htmlFor="bmv-start-date" className="label">
              Start Date
            </label>
            <input
              id="bmv-start-date"
              type="date"
              className={`input ${fieldErrors.start_date ? "input-error" : ""}`}
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
            {fieldErrors.start_date ? <p className="field-error">{fieldErrors.start_date}</p> : null}
          </div>
        </div>
      </section>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">
        <Link href="/bmv-documents/workflows" className="btn-secondary w-full sm:w-auto">
          Cancel
        </Link>
        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
          {saving ? "Starting…" : "Start Workflow"}
        </button>
      </div>
    </form>
  );
}
