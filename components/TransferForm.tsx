"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { CustomerPicker } from "./CustomerPicker";
import { VehiclePicker, type VehicleOption } from "./VehiclePicker";
import { TRANSFER_STATUSES, US_STATES, stateLabel } from "@/lib/constants";
import { formatDate, todayIso } from "@/lib/format";
import {
  DEADLINE_PRIORITY_META,
  addCalendarDays,
  ruleStartDate,
  ruleStartEventLabel,
  ruleValidityInCalendarDays,
  ruleValidityLabel,
} from "@/lib/title-deadline-calc";
import type { Customer } from "@/lib/customers";
import type { CustomerTransfer } from "@/lib/transfers";

export type TransferTagRuleOption = {
  id: string;
  state_code: string;
  state_name: string;
  tag_type: string;
  tag_type_label: string;
  default_validity_days: number;
  counting_method: string;
  start_event: string;
  effective_date: string;
  last_verified_date: string;
  source_url: string;
  admin_notes: string | null;
  active: boolean;
  is_default: boolean;
  version: number;
};

export function TransferForm({
  mode,
  transfer,
  initialVehicle,
  initialCustomer,
  tagRules = [],
  locations = [],
  employees = [],
}: {
  mode: "create" | "edit";
  transfer?: CustomerTransfer;
  initialVehicle?: { id: string; label: string; sublabel: string } | null;
  initialCustomer?: { id: string; name: string; phone?: string | null } | null;
  tagRules?: TransferTagRuleOption[];
  locations?: { id: string; name: string }[];
  employees?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [vehicleId, setVehicleId] = useState(transfer?.vehicle_id ?? initialVehicle?.id ?? "");
  const [vehicleLabel, setVehicleLabel] = useState(
    transfer ? transfer.vehicle_label ?? transfer.vin ?? "" : initialVehicle?.label ?? "",
  );
  const [vehicleSublabel, setVehicleSublabel] = useState(
    transfer ? transfer.vin ?? "" : initialVehicle?.sublabel ?? "",
  );
  const [selectedVehicleCustomerId, setSelectedVehicleCustomerId] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState(transfer?.customer_id ?? initialCustomer?.id ?? "");
  const [customerLabel, setCustomerLabel] = useState(
    transfer?.linked_customer_name ?? transfer?.customer_name ?? initialCustomer?.name ?? "",
  );
  const [customerName, setCustomerName] = useState(transfer?.customer_name ?? "");
  const [customerPhone, setCustomerPhone] = useState(transfer?.customer_phone ?? "");
  const [dealNumber, setDealNumber] = useState(transfer?.deal_number ?? "");
  const [currentTitleState, setCurrentTitleState] = useState(transfer?.current_title_state ?? "");
  const [destinationTitleState, setDestinationTitleState] = useState(transfer?.destination_title_state ?? "");
  const [dateRequested, setDateRequested] = useState(transfer?.date_requested ?? todayIso());
  const [dateSubmitted, setDateSubmitted] = useState(transfer?.date_submitted ?? "");
  const [bmvReceipt, setBmvReceipt] = useState(transfer?.bmv_receipt ?? "");
  const [dateCompleted, setDateCompleted] = useState(transfer?.date_completed ?? "");
  const [status, setStatus] = useState(transfer?.status ?? "needs_transfer");
  const [notes, setNotes] = useState(transfer?.notes ?? "");

  const [purchaseState, setPurchaseState] = useState(transfer?.purchase_state ?? "");
  const [purchaseDate, setPurchaseDate] = useState(transfer?.purchase_date ?? (mode === "create" ? todayIso() : ""));
  const [deliveryDate, setDeliveryDate] = useState(transfer?.delivery_date ?? "");
  const [tagRuleId, setTagRuleId] = useState(transfer?.tag_rule_id ?? "");
  const [tagType, setTagType] = useState(transfer?.tag_type ?? "");
  const [tempTagIssueDate, setTempTagIssueDate] = useState(transfer?.temp_tag_issue_date ?? "");
  const [tempTagNumber, setTempTagNumber] = useState(transfer?.temp_tag_number ?? "");
  const [actualExpiration, setActualExpiration] = useState(
    transfer?.tag_expiration_type === "actual" ? transfer.tag_expiration_date ?? "" : "",
  );
  const [tagConfirmed, setTagConfirmed] = useState(Boolean(transfer?.tag_confirmed));
  const [assignedEmployeeId, setAssignedEmployeeId] = useState(transfer?.assigned_employee_id ?? "");
  const [missingDocuments, setMissingDocuments] = useState(transfer?.customer_documents_missing ?? "");
  const [dealershipLocationId, setDealershipLocationId] = useState(transfer?.dealership_location_id ?? "");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  const stateRules = tagRules.filter(
    (rule) =>
      rule.state_code.toUpperCase() === purchaseState.toUpperCase() &&
      (rule.active || rule.id === tagRuleId || rule.tag_type === tagType),
  );
  const selectedRule = stateRules.find((rule) => rule.id === tagRuleId) ?? null;
  const unknownTagSelected = !selectedRule && (tagType === "unknown" || (Boolean(purchaseState) && stateRules.length === 0));
  const selectedStartEvent = selectedRule?.start_event ?? null;
  const selectedStartDate = selectedRule
    ? ruleStartDate(selectedStartEvent, { purchaseDate, deliveryDate, issueDate: tempTagIssueDate })
    : null;
  const estimatedExpiration =
    selectedRule && selectedStartDate
      ? addCalendarDays(selectedStartDate, ruleValidityInCalendarDays(selectedRule))
      : null;
  const preservedEstimatedOverride =
    !actualExpiration &&
    transfer?.tag_expiration_overridden &&
    transfer.tag_expiration_type === "estimated" &&
    transfer.tag_expiration_date
      ? transfer.tag_expiration_date
      : null;
  const previewExpiration = actualExpiration || preservedEstimatedOverride || estimatedExpiration || "";
  const previewType = actualExpiration ? "actual" : previewExpiration ? "estimated" : null;
  const previewLabel = previewType === "actual" ? "Actual / Verified" : previewType === "estimated" ? "Estimated" : "Missing Tag Expiration";

  function selectCustomer(customer: Customer | null) {
    const nextId = customer?.id ?? "";
    setCustomerId(nextId);
    setCustomerLabel(customer?.name ?? "");
    if (customer) {
      setCustomerName(customer.name ?? "");
      setCustomerPhone(customer.phone ?? "");
    }
    if (vehicleId && selectedVehicleCustomerId && nextId && selectedVehicleCustomerId !== nextId) {
      setVehicleId("");
      setVehicleLabel("");
      setVehicleSublabel("");
      setDealNumber("");
      setCurrentTitleState("");
      setSelectedVehicleCustomerId(null);
    }
  }

  function selectVehicle(option: VehicleOption | null) {
    setVehicleId(option?.id ?? "");
    setVehicleLabel(option?.label ?? "");
    setVehicleSublabel(option?.vin ?? "");
    setSelectedVehicleCustomerId(option?.customer_id ?? null);
    if (option) {
      if (!customerId && option.customer_id) {
        setCustomerId(option.customer_id);
        setCustomerLabel(option.customer_name ?? "");
        setCustomerName(option.customer_name ?? "");
        setCustomerPhone(option.customer_phone ?? "");
      }
      if (!dealNumber && option.deal_number) setDealNumber(option.deal_number);
      if (!currentTitleState && option.title_state) setCurrentTitleState(option.title_state);
      if (!dealershipLocationId && option.dealership_location_id) setDealershipLocationId(option.dealership_location_id);
    }
  }

  function changePurchaseState(code: string) {
    setPurchaseState(code);
    setTagConfirmed(false);
    const activeRules = tagRules.filter(
      (rule) => rule.active && rule.state_code.toUpperCase() === code.toUpperCase(),
    );
    const defaultRule = activeRules.find((rule) => rule.is_default) ?? activeRules[0] ?? null;
    if (defaultRule) {
      setTagRuleId(defaultRule.id);
      setTagType(defaultRule.tag_type);
    } else {
      setTagRuleId("");
      setTagType(code ? "unknown" : "");
    }
  }

  function changeTagType(value: string) {
    setTagConfirmed(false);
    if (value === "__unknown__") {
      setTagRuleId("");
      setTagType("unknown");
      return;
    }
    const rule = tagRules.find((item) => item.id === value) ?? null;
    setTagRuleId(rule?.id ?? "");
    setTagType(rule?.tag_type ?? "");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    setSaved(false);

    const payload = {
      vehicle_id: vehicleId,
      customer_id: customerId || null,
      customer_name: customerName,
      customer_phone: customerPhone,
      deal_number: dealNumber,
      current_title_state: currentTitleState,
      destination_title_state: destinationTitleState,
      date_requested: dateRequested,
      date_submitted: dateSubmitted,
      bmv_receipt: bmvReceipt,
      date_completed: dateCompleted,
      status,
      notes,
      purchase_state: purchaseState,
      purchase_date: purchaseDate,
      delivery_date: deliveryDate,
      tag_rule_id: selectedRule?.id ?? null,
      tag_type: selectedRule?.tag_type ?? (unknownTagSelected ? "unknown" : tagType || ""),
      temp_tag_issue_date: tempTagIssueDate,
      temp_tag_number: tempTagNumber,
      actual_expiration_date: actualExpiration,
      tag_confirmed: tagConfirmed || Boolean(selectedRule && estimatedExpiration && !actualExpiration),
      assigned_employee_id: assignedEmployeeId || null,
      customer_documents_missing: missingDocuments,
      dealership_location_id: dealershipLocationId || null,
    };

    try {
      const url = mode === "create" ? "/api/transfers" : `/api/transfers/${transfer?.id}`;
      const response = await fetch(url, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        transfer?: { id: string };
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        setError(data.error ?? "Unable to save the transfer.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      if (mode === "create" && data.transfer?.id) {
        router.push(`/transfers/${data.transfer.id}#deadline`);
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
      {saved ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCircleIcon className="h-4 w-4" /> Transfer saved.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="transfer-customer" className="label">Customer (select existing or add new)</label>
          <CustomerPicker
            value={customerId}
            initialLabel={customerLabel}
            onChange={selectCustomer}
            placeholder="Search customers or add a new one without leaving this form…"
          />
          {fieldErrors.customer_id ? <p className="field-error">{fieldErrors.customer_id}</p> : null}
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="transfer-vehicle" className="label">Vehicle (VIN)</label>
          <VehiclePicker
            value={vehicleId}
            initialLabel={vehicleLabel}
            initialSublabel={vehicleSublabel}
            onChange={selectVehicle}
            customerId={customerId || undefined}
            placeholder={
              customerId
                ? `Search vehicles associated with ${customerLabel || "the selected customer"}…`
                : "Search by VIN, year, make or model (select a customer to filter)…"
            }
          />
          {customerId ? (
            <p className="mt-1 text-xs text-slate-500">
              Showing vehicles associated with {customerLabel || "the selected customer"}.
            </p>
          ) : null}
          {fieldErrors.vehicle_id ? <p className="field-error">{fieldErrors.vehicle_id}</p> : null}
        </div>
        <div>
          <label htmlFor="transfer-customer-name" className="label">Customer name</label>
          <input id="transfer-customer-name" className="input" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
        </div>
        <div>
          <label htmlFor="transfer-customer-phone" className="label">Customer phone</label>
          <input id="transfer-customer-phone" className="input" value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} />
        </div>
        <div>
          <label htmlFor="transfer-deal" className="label">Deal number</label>
          <input id="transfer-deal" className="input" value={dealNumber} onChange={(event) => setDealNumber(event.target.value)} />
        </div>
        <div>
          <label htmlFor="transfer-dealership-location" className="label">Dealership location</label>
          <select
            id="transfer-dealership-location"
            className={`input ${fieldErrors.dealership_location_id ? "input-error" : ""}`}
            value={dealershipLocationId}
            onChange={(event) => setDealershipLocationId(event.target.value)}
          >
            <option value="">Use vehicle&apos;s dealership location</option>
            {locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.name}
              </option>
            ))}
          </select>
          {fieldErrors.dealership_location_id ? <p className="field-error">{fieldErrors.dealership_location_id}</p> : null}
        </div>
        <div>
          <label htmlFor="transfer-current-state" className="label">Current title state</label>
          <select
            id="transfer-current-state"
            className={`input ${fieldErrors.current_title_state ? "input-error" : ""}`}
            value={currentTitleState}
            onChange={(event) => setCurrentTitleState(event.target.value)}
          >
            <option value="">—</option>
            {US_STATES.map((state) => (
              <option key={state.code} value={state.code}>
                {state.code} — {state.name}
              </option>
            ))}
          </select>
          {fieldErrors.current_title_state ? <p className="field-error">{fieldErrors.current_title_state}</p> : null}
        </div>
        <div>
          <label htmlFor="transfer-destination-state" className="label">Destination title state</label>
          <select
            id="transfer-destination-state"
            className={`input ${fieldErrors.destination_title_state ? "input-error" : ""}`}
            value={destinationTitleState}
            onChange={(event) => setDestinationTitleState(event.target.value)}
          >
            <option value="">—</option>
            {US_STATES.map((state) => (
              <option key={state.code} value={state.code}>
                {state.code} — {state.name}
              </option>
            ))}
          </select>
          {fieldErrors.destination_title_state ? <p className="field-error">{fieldErrors.destination_title_state}</p> : null}
        </div>
      </div>

      <fieldset className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
        <legend className="px-1 text-sm font-bold uppercase tracking-wide text-slate-800">Purchase &amp; Temporary Tag</legend>
        <p className="mt-1 text-xs text-slate-500">
          The purchase state determines the default state rule. Customer residence, dealership location, current vehicle
          location and BMV processing state are not used as substitutes. Actual printed tag expiration is authoritative.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="transfer-purchase-state" className="label">Purchase state (required)</label>
            <select
              id="transfer-purchase-state"
              className={`input ${fieldErrors.purchase_state ? "input-error" : ""}`}
              value={purchaseState}
              onChange={(event) => changePurchaseState(event.target.value)}
              required
            >
              <option value="">Select purchase state…</option>
              {US_STATES.map((state) => (
                <option key={state.code} value={state.code}>
                  {state.code} — {state.name}
                </option>
              ))}
            </select>
            {fieldErrors.purchase_state ? <p className="field-error">{fieldErrors.purchase_state}</p> : null}
          </div>
          <div>
            <label htmlFor="transfer-purchase-date" className="label">Purchase date (required)</label>
            <input
              id="transfer-purchase-date"
              type="date"
              className={`input ${fieldErrors.purchase_date ? "input-error" : ""}`}
              value={purchaseDate}
              onChange={(event) => setPurchaseDate(event.target.value)}
              required
            />
            {fieldErrors.purchase_date ? <p className="field-error">{fieldErrors.purchase_date}</p> : null}
          </div>
          <div>
            <label htmlFor="transfer-delivery-date" className="label">Vehicle delivery date, if different</label>
            <input
              id="transfer-delivery-date"
              type="date"
              className={`input ${fieldErrors.delivery_date ? "input-error" : ""}`}
              value={deliveryDate}
              onChange={(event) => setDeliveryDate(event.target.value)}
            />
            <p className="mt-1 text-xs text-slate-500">Defaults to the purchase date when delivery happened the same day.</p>
            {fieldErrors.delivery_date ? <p className="field-error">{fieldErrors.delivery_date}</p> : null}
          </div>
          <div>
            <label htmlFor="transfer-tag-type" className="label">Temporary tag / permit type</label>
            <select
              id="transfer-tag-type"
              className={`input ${fieldErrors.tag_type || fieldErrors.tag_rule_id ? "input-error" : ""}`}
              value={selectedRule?.id ?? (unknownTagSelected || tagType === "unknown" ? "__unknown__" : "")}
              onChange={(event) => changeTagType(event.target.value)}
              disabled={!purchaseState}
            >
              {!purchaseState ? <option value="">Select a purchase state first</option> : null}
              {stateRules.map((rule) => (
                <option key={rule.id} value={rule.id}>
                  {rule.tag_type_label} — {ruleValidityLabel(rule)} from {ruleStartEventLabel(rule.start_event)}
                </option>
              ))}
              <option value="__unknown__">Not sure / rule not configured (enter actual expiration)</option>
            </select>
            {fieldErrors.tag_type || fieldErrors.tag_rule_id ? (
              <p className="field-error">{fieldErrors.tag_type ?? fieldErrors.tag_rule_id}</p>
            ) : null}
          </div>
          <div>
            <label htmlFor="transfer-tag-issue-date" className="label">Temporary tag issue date</label>
            <input
              id="transfer-tag-issue-date"
              type="date"
              className={`input ${fieldErrors.temp_tag_issue_date ? "input-error" : ""}`}
              value={tempTagIssueDate}
              onChange={(event) => setTempTagIssueDate(event.target.value)}
            />
            {fieldErrors.temp_tag_issue_date ? <p className="field-error">{fieldErrors.temp_tag_issue_date}</p> : null}
          </div>
          <div>
            <label htmlFor="transfer-tag-number" className="label">Temporary tag number</label>
            <input
              id="transfer-tag-number"
              className="input"
              value={tempTagNumber}
              onChange={(event) => setTempTagNumber(event.target.value)}
              placeholder="Tag / plate number printed on the temporary tag"
            />
          </div>
          <div>
            <label htmlFor="transfer-actual-expiration" className="label">Actual printed expiration date</label>
            <input
              id="transfer-actual-expiration"
              type="date"
              className={`input ${fieldErrors.actual_expiration_date ? "input-error" : ""}`}
              value={actualExpiration}
              onChange={(event) => setActualExpiration(event.target.value)}
            />
            <p className="mt-1 text-xs text-slate-500">
              Authoritative when entered. Leave blank to use the configured state rule estimate.
            </p>
            {fieldErrors.actual_expiration_date ? <p className="field-error">{fieldErrors.actual_expiration_date}</p> : null}
          </div>
          <div>
            <label htmlFor="transfer-assigned-employee" className="label">Assigned employee</label>
            <select
              id="transfer-assigned-employee"
              className={`input ${fieldErrors.assigned_employee_id ? "input-error" : ""}`}
              value={assignedEmployeeId}
              onChange={(event) => setAssignedEmployeeId(event.target.value)}
            >
              <option value="">— Unassigned —</option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </select>
            {fieldErrors.assigned_employee_id ? <p className="field-error">{fieldErrors.assigned_employee_id}</p> : null}
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="transfer-missing-documents" className="label">Required customer documents still missing</label>
            <textarea
              id="transfer-missing-documents"
              className="input min-h-[70px]"
              value={missingDocuments}
              onChange={(event) => setMissingDocuments(event.target.value)}
              maxLength={1000}
              placeholder="Example: Signed title, copy of driver's license, proof of insurance"
            />
            <p className="mt-1 text-xs text-slate-500">
              Shown as Waiting on Customer details. It never hides an overdue or expiration-risk priority.
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Temporary tag expiration preview</p>
          {purchaseState ? (
            <p className="mt-1 text-xs text-slate-600">
              Purchase state rule: <span className="font-semibold">{stateLabel(purchaseState)}</span>
              {selectedRule ? (
                <>
                  {" "}· {selectedRule.tag_type_label} · {ruleValidityLabel(selectedRule)} from{" "}
                  {ruleStartEventLabel(selectedRule.start_event)} · Rule version {selectedRule.version} · Effective{" "}
                  {formatDate(selectedRule.effective_date)} · Last verified {formatDate(selectedRule.last_verified_date)}
                </>
              ) : (
                <> · No configured rule selected</>
              )}
            </p>
          ) : (
            <p className="mt-1 text-xs text-slate-500">Select the purchase state to apply the state-specific rule.</p>
          )}

          {actualExpiration ? (
            <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              <span className="font-bold">Actual / Verified expiration: {formatDate(actualExpiration)}</span>
              <span className="mt-0.5 block text-xs">
                The printed expiration date is authoritative and overrides any estimated calculation.
              </span>
            </div>
          ) : previewExpiration ? (
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              <span className="font-bold">
                Estimated expiration: {formatDate(previewExpiration)} — {previewLabel}
              </span>
              <span className="mt-0.5 block text-xs">
                {preservedEstimatedOverride
                  ? "Authorized override of the estimated expiration date is in effect."
                  : selectedRule
                    ? `${selectedRule.state_name} · ${selectedRule.tag_type_label} · ${ruleValidityLabel(selectedRule)} from ${ruleStartEventLabel(selectedRule.start_event)}${
                        selectedStartDate ? ` (${formatDate(selectedStartDate)})` : ""
                      }.`
                    : ""}
              </span>
              {selectedRule && !preservedEstimatedOverride ? (
                <label className="mt-2 flex min-h-[44px] items-start gap-2 text-xs font-medium text-amber-950">
                  <input
                    type="checkbox"
                    className="mt-1 h-5 w-5 rounded border-amber-300"
                    checked={tagConfirmed}
                    onChange={(event) => setTagConfirmed(event.target.checked)}
                  />
                  I confirm the tag type and starting date used for this estimate.
                </label>
              ) : null}
              {fieldErrors.tag_confirmed ? <p className="mt-1 text-xs font-semibold text-red-700">{fieldErrors.tag_confirmed}</p> : null}
              {selectedRule && !selectedStartDate ? (
                <p className="mt-1 text-xs font-semibold text-red-700">
                  The starting date for {ruleStartEventLabel(selectedRule.start_event)} is missing. Enter that date or the
                  actual printed expiration date — do not guess.
                </p>
              ) : null}
              {selectedRule && selectedStartDate && purchaseDate ? (
                <p className="mt-1 text-[11px] text-amber-900/80">
                  Latest safe completion with a {Number(transfer?.safety_buffer_override_days ?? transfer?.safety_buffer_days ?? 7)}-day
                  safety buffer: {formatDate(addCalendarDays(previewExpiration, -Number(transfer?.safety_buffer_override_days ?? transfer?.safety_buffer_days ?? 7)))}.
                  Preferred {Number(transfer?.payment_window_days ?? 14)}-day payment window:{" "}
                  {formatDate(addCalendarDays(purchaseDate, Number(transfer?.payment_window_days ?? 14)))}. Final target
                  is the earlier date; save to calculate.
                </p>
              ) : null}
            </div>
          ) : (
            <div className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              <span className="font-bold">Missing Tag Expiration</span>
              <span className="mt-0.5 block text-xs">
                Enter the actual printed expiration date or confirm the applicable state rule. The system will not invent a
                verified deadline. {unknownTagSelected ? "Choose a configured tag type or enter the actual date." : ""}
              </span>
              {unknownTagSelected || (selectedRule && !selectedStartDate) ? (
                <label className="mt-2 flex min-h-[44px] items-start gap-2 text-xs font-medium text-red-900">
                  <input
                    type="checkbox"
                    className="mt-1 h-5 w-5 rounded border-red-300"
                    checked={tagConfirmed}
                    onChange={(event) => setTagConfirmed(event.target.checked)}
                  />
                  I confirm the tag type or starting date is uncertain. Show Missing Tag Expiration until I verify the
                  actual printed date.
                </label>
              ) : null}
              {fieldErrors.tag_confirmed ? <p className="mt-1 text-xs font-semibold text-red-700">{fieldErrors.tag_confirmed}</p> : null}
            </div>
          )}

          {selectedRule ? (
            <p className="mt-2 text-[11px] text-slate-500">
              Official source:{" "}
              <a href={selectedRule.source_url} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 underline break-all">
                {selectedRule.source_url}
              </a>
            </p>
          ) : null}
          <p className="mt-2 text-[11px] font-medium text-slate-500">
            Internal dealership target dates are planning targets, not statutory legal deadlines. Initial state values do
            not apply to every permit type. Save the transfer to calculate the preferred, latest safe and target
            completion dates.
          </p>
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="transfer-status" className="label">Title processing status</label>
          <select id="transfer-status" className="input" value={status} onChange={(event) => setStatus(event.target.value)}>
            {TRANSFER_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="transfer-bmv-receipt" className="label">BMV receipt</label>
          <input
            id="transfer-bmv-receipt"
            className="input"
            value={bmvReceipt}
            onChange={(event) => setBmvReceipt(event.target.value)}
            placeholder="Receipt number or reference"
          />
        </div>
        <div>
          <label htmlFor="transfer-date-requested" className="label">Date requested</label>
          <input
            id="transfer-date-requested"
            type="date"
            className={`input ${fieldErrors.date_requested ? "input-error" : ""}`}
            value={dateRequested}
            onChange={(event) => setDateRequested(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="transfer-date-submitted" className="label">Date submitted</label>
          <input
            id="transfer-date-submitted"
            type="date"
            className={`input ${fieldErrors.date_submitted ? "input-error" : ""}`}
            value={dateSubmitted}
            onChange={(event) => setDateSubmitted(event.target.value)}
          />
          {fieldErrors.date_submitted ? <p className="field-error">{fieldErrors.date_submitted}</p> : null}
        </div>
        <div>
          <label htmlFor="transfer-date-completed" className="label">Date completed</label>
          <input
            id="transfer-date-completed"
            type="date"
            className="input"
            value={dateCompleted}
            onChange={(event) => setDateCompleted(event.target.value)}
          />
        </div>
      </div>

      <div>
        <label htmlFor="transfer-notes" className="label">Notes</label>
        <textarea
          id="transfer-notes"
          className="input min-h-[80px]"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>

      {status === "completed" ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          When this transfer is saved as Completed, the vehicle&apos;s title record is updated to holder
          &ldquo;Customer&rdquo; and a Customer Title Transfer entry is added to its title history. Use the Completion
          section on the saved record to capture the employee completing the work and completion notes.{" "}
          {DEADLINE_PRIORITY_META.completed.label} priority is shown in blue when completion information is recorded.
        </p>
      ) : null}

      <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
        {saving ? "Saving…" : mode === "create" ? "Save Transfer" : "Save Changes"}
      </button>
    </form>
  );
}
