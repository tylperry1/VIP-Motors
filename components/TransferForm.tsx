"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { CustomerPicker } from "./CustomerPicker";
import { VehiclePicker, type VehicleOption } from "./VehiclePicker";
import { TRANSFER_STATUSES, US_STATES } from "@/lib/constants";
import { todayIso } from "@/lib/format";
import type { Customer } from "@/lib/customers";
import type { CustomerTransfer } from "@/lib/transfers";

export function TransferForm({
  mode,
  transfer,
  initialVehicle,
  initialCustomer,
}: {
  mode: "create" | "edit";
  transfer?: CustomerTransfer;
  initialVehicle?: { id: string; label: string; sublabel: string } | null;
  initialCustomer?: { id: string; name: string; phone?: string | null } | null;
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

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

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
    }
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
        router.push(`/transfers/${data.transfer.id}`);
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
    <form onSubmit={submit} className="space-y-4" noValidate>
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
          <input
            id="transfer-customer-name"
            className="input"
            value={customerName}
            onChange={(event) => setCustomerName(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="transfer-customer-phone" className="label">Customer phone</label>
          <input
            id="transfer-customer-phone"
            className="input"
            value={customerPhone}
            onChange={(event) => setCustomerPhone(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="transfer-deal" className="label">Deal number</label>
          <input
            id="transfer-deal"
            className="input"
            value={dealNumber}
            onChange={(event) => setDealNumber(event.target.value)}
          />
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
          {fieldErrors.destination_title_state ? (
            <p className="field-error">{fieldErrors.destination_title_state}</p>
          ) : null}
        </div>
        <div>
          <label htmlFor="transfer-status" className="label">Status</label>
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
          &ldquo;Customer&rdquo; and a Customer Title Transfer entry is added to its title history.
        </p>
      ) : null}

      <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
        {saving ? "Saving…" : mode === "create" ? "Save Transfer" : "Save Changes"}
      </button>
    </form>
  );
}
