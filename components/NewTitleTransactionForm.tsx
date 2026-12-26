"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CustomerPicker } from "./CustomerPicker";
import { DealerPicker } from "./DealerPicker";
import { SearchSelect } from "./SearchSelect";
import { PlusIcon, XIcon } from "./Icons";
import {
  INSURANCE_SETTLEMENT_STATUSES,
  INSURANCE_VEHICLE_DISPOSITIONS,
  TITLE_TRANSACTION_TYPES,
  US_STATES,
  VEHICLE_STATUSES,
} from "@/lib/constants";
import type { Customer } from "@/lib/customers";
import type { Dealer } from "@/lib/dealers";

type GuidedType =
  | "original_acquisition"
  | "dealer_inventory"
  | "auction_purchase"
  | "customer_title"
  | "title_transfer"
  | "repossession"
  | "insurance_total_loss"
  | "other";

type FormState = {
  guidedType: GuidedType | "";
  transactionDate: string;
  titleState: string;
  dealNumber: string;
  bmvLocationId: string;
  assignedEmployeeId: string;
  physicalTitleLocation: string;
  newHolder: string;
  titleWorkRequired: boolean;
  insuranceCompany: string;
  claimNumber: string;
  adjusterName: string;
  adjusterPhone: string;
  dateOfLoss: string;
  settlementStatus: string;
  vehicleDisposition: string;
  otherTransactionType: string;
  vehicleStatus: string;
  vehicleLocation: string;
  notes: string;
};

type VehicleContext = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  trim?: string | null;
  dealershipLocation: string | null;
  dealershipLocationId?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  titleState?: string | null;
  titleHolder?: string | null;
  physicalLocation?: string | null;
  physicalCustodian?: string | null;
  vehicleLocation?: string | null;
};

const GUIDED_TYPES: Array<{ value: GuidedType; label: string }> = [
  { value: "original_acquisition", label: "Original Acquisition" },
  { value: "dealer_inventory", label: "Dealer Inventory" },
  { value: "auction_purchase", label: "Auction Purchase" },
  { value: "customer_title", label: "Customer Title" },
  { value: "title_transfer", label: "Title Transfer" },
  { value: "repossession", label: "Repossession / Retitling" },
  { value: "insurance_total_loss", label: "Insurance Total Loss" },
  { value: "other", label: "Other Existing Type" },
];

const OTHER_TRANSACTION_TYPES = TITLE_TRANSACTION_TYPES.items.filter(
  (item) => item.value !== "bmv_submission",
);

function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function draftKey(vehicleId: string): string {
  return `vip-title-transaction-draft:${vehicleId}`;
}

function isBmvType(type: string): boolean {
  return [
    "customer_title_transfer",
    "title_registration",
    "duplicate_title_application",
    "title_correction",
    "repossession_title_processing",
    "other_bmv",
  ].includes(type);
}

export function NewTitleTransactionForm({
  vehicle,
  employees = [],
  bmvLocations = [],
  custodyLocations = [],
  variant = "primary",
  label = "+ New Title Transaction",
  disabled = false,
  dataAttr = "new-title-transaction",
}: {
  vehicle: VehicleContext;
  employees?: Array<{ id: string; name: string }>;
  bmvLocations?: Array<{ id: string; name: string }>;
  custodyLocations?: Array<{ id: string; name: string }>;
  variant?: "primary" | "secondary";
  label?: string;
  disabled?: boolean;
  dataAttr?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState(vehicle.customerId ?? "");
  const [customerName, setCustomerName] = useState(vehicle.customerName ?? "");
  const [dealerId, setDealerId] = useState("");
  const [dealerName, setDealerName] = useState("");
  const [selectedDealer, setSelectedDealer] = useState<Dealer | null>(null);
  const [form, setForm] = useState<FormState>(() => ({
    guidedType: "",
    transactionDate: todayIso(),
    titleState: vehicle.titleState ?? "",
    dealNumber: "",
    bmvLocationId: "",
    assignedEmployeeId: "",
    physicalTitleLocation: vehicle.physicalLocation ?? "",
    newHolder: vehicle.titleHolder ?? "",
    titleWorkRequired: false,
    insuranceCompany: "",
    claimNumber: "",
    adjusterName: "",
    adjusterPhone: "",
    dateOfLoss: "",
    settlementStatus: "pending",
    vehicleDisposition: "",
    otherTransactionType: "",
    vehicleStatus: "",
    vehicleLocation: vehicle.vehicleLocation ?? "",
    notes: "",
  }));

  const employeeOptions = useMemo(
    () => employees.map((employee) => ({ value: employee.id, label: employee.name })),
    [employees],
  );
  const bmvOptions = useMemo(
    () => bmvLocations.map((location) => ({ value: location.id, label: location.name })),
    [bmvLocations],
  );
  const custodyOptions = useMemo(
    () => custodyLocations.map((location) => ({ value: location.name, label: location.name })),
    [custodyLocations],
  );
  const stateOptions = useMemo(
    () => US_STATES.map((state) => ({ value: state.code, label: `${state.code} — ${state.name}` })),
    [],
  );
  const selectedOtherType = form.otherTransactionType;

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    setErrors({});
    setDraftNotice(null);
    try {
      const raw = window.localStorage.getItem(draftKey(vehicle.id));
      if (!raw) return;
      const draft = JSON.parse(raw) as Partial<FormState> & { customerId?: string; customerName?: string; dealerId?: string; dealerName?: string };
      setForm((current) => ({ ...current, ...draft, guidedType: (draft.guidedType as GuidedType | "") ?? current.guidedType }));
      if (draft.customerId !== undefined) setCustomerId(draft.customerId);
      if (draft.customerName !== undefined) setCustomerName(draft.customerName);
      if (draft.dealerId !== undefined) setDealerId(draft.dealerId);
      if (draft.dealerName !== undefined) setDealerName(draft.dealerName);
      setDraftNotice("Saved draft restored. Review the fields, then create the transaction when ready.");
    } catch {
      // Ignore a corrupted local draft.
    }
  }, [open, vehicle.id]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    setNotice(null);
  }

  function saveDraft() {
    try {
      window.localStorage.setItem(
        draftKey(vehicle.id),
        JSON.stringify({ ...form, customerId, customerName, dealerId, dealerName }),
      );
      setDraftNotice("Draft saved on this device. Nothing was added to the vehicle record yet.");
    } catch {
      setDraftNotice("Unable to save the draft on this device.");
    }
  }

  function validate(): Record<string, string> {
    const next: Record<string, string> = {};
    if (!form.guidedType) next.guidedType = "Choose a transaction type.";
    if (form.guidedType === "customer_title" && !customerId) next.customer = "Select a customer.";
    if (form.guidedType === "auction_purchase" && !dealerId && !dealerName.trim()) next.dealer = "Select or enter the auction or dealer.";
    if (form.guidedType === "insurance_total_loss" && !form.insuranceCompany.trim()) {
      next.insuranceCompany = "Enter the insurance company.";
    }
    if (form.guidedType === "other" && !form.otherTransactionType) next.otherTransactionType = "Choose the existing transaction type.";
    const otherIsBmv = form.guidedType === "other" && isBmvType(form.otherTransactionType);
    const needsBmv = form.guidedType === "customer_title" || (form.guidedType === "repossession" && form.titleWorkRequired) || otherIsBmv;
    if (needsBmv && !form.bmvLocationId) next.bmvLocationId = "Select the BMV office.";
    if (!form.transactionDate) next.transactionDate = "Choose the transaction date.";
    return next;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const nextErrors = validate();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setNotice("Please fix the highlighted fields.");
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      let transactionId: string | null = null;

      if (form.guidedType === "insurance_total_loss") {
        const response = await fetch("/api/insurance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vehicle_id: vehicle.id,
            insurance_company: form.insuranceCompany.trim(),
            claim_number: form.claimNumber.trim() || undefined,
            adjuster_name: form.adjusterName.trim() || undefined,
            adjuster_phone: form.adjusterPhone.trim() || undefined,
            date_of_loss: form.dateOfLoss || undefined,
            settlement_status: form.settlementStatus,
            vehicle_disposition: form.vehicleDisposition || undefined,
            assigned_employee_id: form.assignedEmployeeId || undefined,
            physical_title_location: form.physicalTitleLocation || undefined,
            notes: form.notes.trim() || undefined,
          }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          transaction?: { id?: string; title_transaction_id?: string | null };
          error?: string;
          fields?: Record<string, string>;
        };
        if (!response.ok) {
          setErrors(data.fields ?? {});
          setNotice(data.error || "Unable to create the total-loss transaction.");
          return;
        }
        transactionId = data.transaction?.title_transaction_id ?? null;
      } else {
        let transactionType = form.otherTransactionType;
        let category: string | undefined;
        if (form.guidedType === "original_acquisition") transactionType = "title_received";
        if (form.guidedType === "dealer_inventory") transactionType = "title_registration";
        if (form.guidedType === "auction_purchase") {
          transactionType = "title_reassignment";
          category = "auction_dealer_acquisition";
        }
        if (form.guidedType === "customer_title") {
          // A new customer title starts title work; it is not a completed
          // customer transfer. Keep the existing transaction type and the
          // customer-title category used by BMV submission/compensation.
          transactionType = "title_registration";
          category = "customer_title_transaction";
        }
        if (form.guidedType === "title_transfer") {
          transactionType = "title_reassignment";
          category = "dealer_to_dealer_transfer";
        }
        if (form.guidedType === "repossession") {
          transactionType = form.titleWorkRequired ? "repossession_title_processing" : "title_reassignment";
        }
        const body: Record<string, unknown> = {
          transaction_type: transactionType,
          title_transaction_type: category,
          transaction_date: form.transactionDate,
          destination_state: form.titleState || undefined,
          notes: [form.dealNumber.trim() ? `Deal ${form.dealNumber.trim()}` : "", form.notes.trim()].filter(Boolean).join("\n") || undefined,
          bmv_location_id: form.bmvLocationId || undefined,
          new_location: form.physicalTitleLocation || undefined,
          // Start a new active work item unless this is a repossession with
          // no title work. Existing completed/stage-specific rules still win.
          start_new_work: form.guidedType !== "repossession" || form.titleWorkRequired,
          assigned_employee_id: form.assignedEmployeeId || undefined,
        };
        if (form.guidedType === "auction_purchase") {
          body.dealer_id = dealerId || undefined;
          body.party_type = "dealer";
          body.party_name = dealerName.trim() || undefined;
        }
        if (form.guidedType === "customer_title") {
          body.customer_id = customerId;
          body.party_type = "customer";
          body.party_name = customerName || undefined;
        }
        if (form.guidedType === "title_transfer") {
          body.dealer_id = dealerId || undefined;
          body.party_type = "dealer";
          body.party_name = dealerName.trim() || undefined;
        }
        if (form.guidedType === "repossession") {
          body.customer_id = customerId || undefined;
          body.party_type = customerId ? "customer" : undefined;
          body.party_name = customerName || undefined;
          body.new_holder = form.newHolder.trim() || undefined;
          body.received_from = customerName || undefined;
          if (!form.titleWorkRequired) {
            body.transaction_description = "Repossession recorded; title work not required.";
          }
        }
        if (form.guidedType === "other" && selectedOtherType === "dealer_handoff") {
          body.dealer_id = dealerId || undefined;
          body.party_type = "dealer";
          body.party_name = dealerName.trim() || undefined;
        }
        if (form.guidedType === "repossession") {
          body.title_work_required = form.titleWorkRequired;
          body.vehicle_status = form.vehicleStatus || undefined;
          body.vehicle_location = form.vehicleLocation.trim() || undefined;
        }
        const endpoint = form.guidedType === "repossession"
          ? `/api/vehicles/${vehicle.id}/repossession`
          : `/api/vehicles/${vehicle.id}/transactions`;
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = (await response.json().catch(() => ({}))) as {
          transaction?: { id?: string };
          error?: string;
          fields?: Record<string, string>;
        };
        if (!response.ok) {
          setErrors(data.fields ?? {});
          setNotice(data.error || "Unable to create the title transaction.");
          return;
        }
        transactionId = data.transaction?.id ?? null;
        if (transactionId && form.assignedEmployeeId) {
          await fetch(`/api/vehicles/${vehicle.id}/title-operations`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ assigned_employee_id: form.assignedEmployeeId }),
          }).catch(() => null);
        }
      }

      try {
        window.localStorage.removeItem(draftKey(vehicle.id));
      } catch {
        // The transaction is already saved; ignore local storage cleanup.
      }
      setOpen(false);
      const search = new URLSearchParams({ tab: "title-transactions" });
      if (transactionId) search.set("tx", transactionId);
      router.push(`/vehicles/${vehicle.id}?${search.toString()}`);
      router.refresh();
    } catch {
      setNotice("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const isInsurance = form.guidedType === "insurance_total_loss";
  const needsCustomer = form.guidedType === "customer_title" || form.guidedType === "repossession";
  const needsDealer = form.guidedType === "auction_purchase" || form.guidedType === "title_transfer" || (form.guidedType === "other" && selectedOtherType === "dealer_handoff");
  const needsBmv =
    form.guidedType === "customer_title" ||
    (form.guidedType === "repossession" && form.titleWorkRequired) ||
    (form.guidedType === "other" && isBmvType(selectedOtherType));
  const showDate = form.guidedType && !isInsurance;
  const triggerClass = variant === "primary" ? "btn-primary" : "btn-secondary";

  return (
    <>
      <button
        type="button"
        className={`${triggerClass} w-full min-[420px]:w-auto`}
        onClick={() => setOpen(true)}
        disabled={disabled}
        data-add-title-transaction
        data-new-title-transaction-trigger={dataAttr}
      >
        <PlusIcon /> {label}
      </button>

      {open ? (
        <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto px-3 py-4 sm:px-4 sm:py-6">
          <button type="button" aria-label="Close" className="fixed inset-0 bg-slate-900/50" onClick={() => { if (!busy) setOpen(false); }} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="New title transaction"
            className="relative my-auto w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
            data-new-title-transaction-dialog
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">New Title Transaction</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Vehicle details are filled automatically. Only fields that apply to the selected transaction type are shown.
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" onClick={() => setOpen(false)} disabled={busy} aria-label="Close new title transaction">
                <XIcon className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs" data-new-title-transaction-vehicle>
              <p className="font-semibold text-slate-900">
                {vehicle.year} {vehicle.make} {vehicle.model}{vehicle.trim ? ` ${vehicle.trim}` : ""}
              </p>
              <p className="mt-0.5 break-all font-mono text-[11px] text-slate-600">VIN {vehicle.vin}</p>
              <p className="mt-1 text-slate-600">
                Dealership: {vehicle.dealershipLocation || "Unassigned"}
                {customerName ? ` · Current customer: ${customerName}` : ""}
              </p>
            </div>

            {draftNotice ? <p role="status" className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">{draftNotice}</p> : null}
            {notice ? <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{notice}</p> : null}

            <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
              <div>
                <label htmlFor="new-tx-type" className="label">Transaction type</label>
                <select
                  id="new-tx-type"
                  className="input"
                  value={form.guidedType}
                  onChange={(event) => update("guidedType", event.target.value as GuidedType | "")}
                  disabled={busy}
                  aria-invalid={Boolean(errors.guidedType)}
                >
                  <option value="">Select transaction type…</option>
                  {GUIDED_TYPES.map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
                {errors.guidedType ? <p className="mt-1 text-xs text-red-600">{errors.guidedType}</p> : null}
              </div>

              {form.guidedType === "other" ? (
                <div>
                  <label htmlFor="new-tx-existing-type" className="label">Existing transaction type</label>
                  <select
                    id="new-tx-existing-type"
                    className="input"
                    value={form.otherTransactionType}
                    onChange={(event) => update("otherTransactionType", event.target.value)}
                    disabled={busy}
                    aria-invalid={Boolean(errors.otherTransactionType)}
                  >
                    <option value="">Select existing type…</option>
                    {OTHER_TRANSACTION_TYPES.map((item) => (
                      <option key={item.value} value={item.value}>{item.label}</option>
                    ))}
                  </select>
                  {errors.otherTransactionType ? <p className="mt-1 text-xs text-red-600">{errors.otherTransactionType}</p> : null}
                </div>
              ) : null}

              {showDate ? (
                <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
                  <div>
                    <label htmlFor="new-tx-date" className="label">
                      {form.guidedType === "auction_purchase" ? "Auction purchase date" : form.guidedType === "repossession" ? "Repossession date" : "Transaction date"}
                    </label>
                    <input
                      id="new-tx-date"
                      type="date"
                      className="input"
                      value={form.transactionDate}
                      onChange={(event) => update("transactionDate", event.target.value)}
                      disabled={busy}
                    />
                    {errors.transactionDate ? <p className="mt-1 text-xs text-red-600">{errors.transactionDate}</p> : null}
                  </div>
                  <div>
                    <label htmlFor="new-tx-state" className="label">Title state</label>
                    <select
                      id="new-tx-state"
                      className="input"
                      value={form.titleState}
                      onChange={(event) => update("titleState", event.target.value)}
                      disabled={busy}
                    >
                      <option value="">Use vehicle title state</option>
                      {stateOptions.map((state) => (
                        <option key={state.value} value={state.value}>{state.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : null}

              {needsCustomer ? (
                <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
                  <div>
                    <label htmlFor="new-tx-customer" className="label">
                      {form.guidedType === "repossession" ? "Previous customer" : "Customer"}
                    </label>
                    <CustomerPicker
                      id="new-tx-customer"
                      value={customerId}
                      initialLabel={customerName}
                      onChange={(customer: Customer | null) => {
                        setCustomerId(customer?.id ?? "");
                        setCustomerName(customer?.name || `${customer?.first_name ?? ""} ${customer?.last_name ?? ""}`.trim());
                        setErrors((current) => {
                          if (!current.customer) return current;
                          const next = { ...current };
                          delete next.customer;
                          return next;
                        });
                      }}
                      allowCreate={form.guidedType === "customer_title"}
                      placeholder={form.guidedType === "repossession" ? "Keep current customer association" : "Search customers…"}
                    />
                    {errors.customer ? <p className="mt-1 text-xs text-red-600">{errors.customer}</p> : null}
                  </div>
                  {form.guidedType === "customer_title" ? (
                    <div>
                      <label htmlFor="new-tx-deal-number" className="label">Deal number</label>
                      <input
                        id="new-tx-deal-number"
                        className="input"
                        value={form.dealNumber}
                        onChange={(event) => update("dealNumber", event.target.value)}
                        placeholder="Optional deal number"
                        disabled={busy}
                      />
                      <p className="mt-1 text-[11px] text-slate-500">Deal numbers stay in the customer profile. This entry is also saved in the transaction notes.</p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {needsDealer ? (
                <div>
                  <label htmlFor="new-tx-dealer" className="label">
                    {form.guidedType === "auction_purchase" ? "Auction / dealer" : "Dealer"}
                  </label>
                  <DealerPicker
                    id="new-tx-dealer"
                    value={dealerId}
                    initialLabel={dealerName}
                    onChange={(dealer: Dealer | null) => {
                      setDealerId(dealer?.id ?? "");
                      setDealerName(dealer?.name ?? "");
                      setSelectedDealer(dealer);
                      setErrors((current) => {
                        if (!current.dealer) return current;
                        const next = { ...current };
                        delete next.dealer;
                        return next;
                      });
                    }}
                    placeholder="Search dealers or auctions…"
                  />
                  {selectedDealer ? (
                    <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs text-slate-600 sm:grid-cols-2">
                      <span>Dealer number: {selectedDealer.dealer_number ?? selectedDealer.license_number ?? "—"}</span>
                      <span>FI number: {selectedDealer.fi_number || "—"}</span>
                      <span>Vendor number: {selectedDealer.vendor_number || "—"}</span>
                      <span>
                        Address:{" "}
                        {[selectedDealer.address, selectedDealer.city, selectedDealer.state, selectedDealer.zip]
                          .filter(Boolean)
                          .join(", ") || "—"}
                      </span>
                    </div>
                  ) : null}
                  {errors.dealer ? <p className="mt-1 text-xs text-red-600">{errors.dealer}</p> : null}
                </div>
              ) : null}

              {form.guidedType === "repossession" ? (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
                    <div>
                      <label htmlFor="new-tx-holder" className="label">Current title holder</label>
                      <input
                        id="new-tx-holder"
                        className="input"
                        value={form.newHolder}
                        onChange={(event) => update("newHolder", event.target.value)}
                        placeholder="Who currently holds the title?"
                        disabled={busy}
                      />
                    </div>
                    <div>
                      <label htmlFor="new-tx-title-location" className="label">Physical title location</label>
                      <SearchSelect
                        id="new-tx-title-location"
                        options={custodyOptions}
                        value={form.physicalTitleLocation}
                        onChange={(value) => update("physicalTitleLocation", value)}
                        placeholder="Select title location…"
                        emptyLabel="Not recorded"
                      />
                    </div>
                  </div>
                  <label className="flex items-start gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4"
                      checked={form.titleWorkRequired}
                      onChange={(event) => update("titleWorkRequired", event.target.checked)}
                      disabled={busy}
                    />
                    <span>
                      Title work is required
                      <span className="block text-xs text-slate-500">Leave unchecked when no new title or application is needed. A repossession alone does not require title work.</span>
                    </span>
                  </label>
                  <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
                    <div>
                      <label htmlFor="new-tx-vehicle-status" className="label">Vehicle status</label>
                      <select
                        id="new-tx-vehicle-status"
                        className="input"
                        value={form.vehicleStatus}
                        onChange={(event) => update("vehicleStatus", event.target.value)}
                        disabled={busy}
                      >
                        <option value="">Keep current status</option>
                        {VEHICLE_STATUSES.items.map((item) => (
                          <option key={item.value} value={item.value}>{item.label}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="new-tx-vehicle-location" className="label">Physical vehicle location</label>
                      <input
                        id="new-tx-vehicle-location"
                        className="input"
                        value={form.vehicleLocation}
                        onChange={(event) => update("vehicleLocation", event.target.value)}
                        placeholder="Where is the vehicle now?"
                        disabled={busy}
                      />
                    </div>
                  </div>
                </div>
              ) : null}

              {form.guidedType === "insurance_total_loss" ? (
                <div className="space-y-3 rounded-lg border border-red-200 bg-red-50/30 p-3">
                  <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
                    <div>
                      <label htmlFor="new-tx-insurance-company" className="label">Insurance company</label>
                      <input
                        id="new-tx-insurance-company"
                        className="input"
                        value={form.insuranceCompany}
                        onChange={(event) => update("insuranceCompany", event.target.value)}
                        disabled={busy}
                        aria-invalid={Boolean(errors.insuranceCompany)}
                      />
                      {errors.insuranceCompany ? <p className="mt-1 text-xs text-red-600">{errors.insuranceCompany}</p> : null}
                    </div>
                    <div>
                      <label htmlFor="new-tx-claim" className="label">Claim number</label>
                      <input id="new-tx-claim" className="input" value={form.claimNumber} onChange={(event) => update("claimNumber", event.target.value)} disabled={busy} />
                    </div>
                    <div>
                      <label htmlFor="new-tx-adjuster" className="label">Adjuster</label>
                      <input id="new-tx-adjuster" className="input" value={form.adjusterName} onChange={(event) => update("adjusterName", event.target.value)} disabled={busy} />
                    </div>
                    <div>
                      <label htmlFor="new-tx-adjuster-phone" className="label">Adjuster phone</label>
                      <input id="new-tx-adjuster-phone" className="input" value={form.adjusterPhone} onChange={(event) => update("adjusterPhone", event.target.value)} disabled={busy} />
                    </div>
                    <div>
                      <label htmlFor="new-tx-loss-date" className="label">Date of loss</label>
                      <input id="new-tx-loss-date" type="date" className="input" value={form.dateOfLoss} onChange={(event) => update("dateOfLoss", event.target.value)} disabled={busy} />
                    </div>
                    <div>
                      <label htmlFor="new-tx-settlement" className="label">Settlement status</label>
                      <select id="new-tx-settlement" className="input" value={form.settlementStatus} onChange={(event) => update("settlementStatus", event.target.value)} disabled={busy}>
                        {INSURANCE_SETTLEMENT_STATUSES.items.map((item) => (
                          <option key={item.value} value={item.value}>{item.label}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="new-tx-disposition" className="label">Disposition</label>
                      <select id="new-tx-disposition" className="input" value={form.vehicleDisposition} onChange={(event) => update("vehicleDisposition", event.target.value)} disabled={busy}>
                        <option value="">Pending disposition</option>
                        {INSURANCE_VEHICLE_DISPOSITIONS.items.map((item) => (
                          <option key={item.value} value={item.value}>{item.label}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="new-tx-insurance-title-location" className="label">Physical title location</label>
                      <SearchSelect
                        id="new-tx-insurance-title-location"
                        options={custodyOptions}
                        value={form.physicalTitleLocation}
                        onChange={(value) => update("physicalTitleLocation", value)}
                        placeholder="Select title location…"
                        emptyLabel="Not recorded"
                      />
                    </div>
                  </div>
                </div>
              ) : null}

              {needsBmv ? (
                <div>
                  <label htmlFor="new-tx-bmv" className="label">BMV office</label>
                  <SearchSelect
                    id="new-tx-bmv"
                    options={bmvOptions}
                    value={form.bmvLocationId}
                    onChange={(value) => update("bmvLocationId", value)}
                    placeholder="Search BMV locations…"
                    emptyLabel="Choose later"
                  />
                  {errors.bmvLocationId ? <p className="mt-1 text-xs text-red-600">{errors.bmvLocationId}</p> : null}
                </div>
              ) : null}

              {form.guidedType && !isInsurance ? (
                <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
                  <div>
                    <label htmlFor="new-tx-assignee" className="label">Assigned employee</label>
                    <SearchSelect
                      id="new-tx-assignee"
                      options={employeeOptions}
                      value={form.assignedEmployeeId}
                      onChange={(value) => update("assignedEmployeeId", value)}
                      placeholder="Unassigned or search employees…"
                      emptyLabel="Unassigned"
                    />
                  </div>
                  {form.guidedType !== "repossession" ? (
                    <div>
                      <label htmlFor="new-tx-physical-title-location" className="label">Physical title location</label>
                      <SearchSelect
                        id="new-tx-physical-title-location"
                        options={custodyOptions}
                        value={form.physicalTitleLocation}
                        onChange={(value) => update("physicalTitleLocation", value)}
                        placeholder="Select title location…"
                        emptyLabel="Not recorded"
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}

              {isInsurance ? (
                <div>
                  <label htmlFor="new-tx-insurance-assignee" className="label">Assigned employee</label>
                  <SearchSelect
                    id="new-tx-insurance-assignee"
                    options={employeeOptions}
                    value={form.assignedEmployeeId}
                    onChange={(value) => update("assignedEmployeeId", value)}
                    placeholder="Unassigned or search employees…"
                    emptyLabel="Unassigned"
                  />
                </div>
              ) : null}

              <div>
                <label htmlFor="new-tx-notes" className="label">Notes (optional)</label>
                <textarea
                  id="new-tx-notes"
                  className="input min-h-[70px]"
                  rows={2}
                  value={form.notes}
                  onChange={(event) => update("notes", event.target.value)}
                  placeholder="Add details for this transaction. You can finish missing information later."
                  disabled={busy}
                />
              </div>

              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 min-[420px]:flex-row min-[420px]:items-center min-[420px]:justify-between">
                <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={saveDraft} disabled={busy}>
                  Save Draft
                </button>
                <div className="flex flex-col gap-2 min-[420px]:flex-row">
                  <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={() => setOpen(false)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary w-full min-[420px]:w-auto" disabled={busy}>
                    {busy ? "Creating…" : isInsurance ? "Create Total-Loss Transaction" : "Create Title Transaction"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
