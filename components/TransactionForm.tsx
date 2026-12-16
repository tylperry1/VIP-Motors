"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { CustomerPicker } from "./CustomerPicker";
import { DealerPicker } from "./DealerPicker";
import {
  PARTY_TYPES,
  SUGGESTED_LOCATIONS,
  TITLE_HOLDERS,
  TITLE_TRANSACTION_TYPES,
  US_STATES,
} from "@/lib/constants";
import { todayIso } from "@/lib/format";
import type { Dealer } from "@/lib/dealers";

type DealerDraft = {
  name: string;
  contact_name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  notes: string;
};

const EMPTY_DEALER: DealerDraft = {
  name: "",
  contact_name: "",
  phone: "",
  email: "",
  address: "",
  city: "",
  state: "",
  zip: "",
  notes: "",
};

function defaultHolderFor(type: string): string {
  if (type === "title_received" || type === "bmv_return") return "VIP Motors";
  if (type === "bmv_submission") return "BMV";
  if (type === "dealer_handoff") return "Another dealer";
  if (type === "customer_title_transfer") return "Customer";
  return "";
}

function defaultLocationFor(type: string, dealershipLocation: string): string {
  if (type === "bmv_submission") return "BMV";
  if (type === "title_received" || type === "bmv_return") return dealershipLocation;
  if (type === "customer_title_transfer") return "Customer";
  return "";
}

export function TransactionForm({
  vehicleId,
  currentHolder,
  currentLocation,
  dealershipLocation,
}: {
  vehicleId: string;
  currentHolder: string | null;
  currentLocation: string | null;
  dealershipLocation: string;
}) {
  const router = useRouter();
  const [type, setType] = useState("dealer_handoff");
  const [transactionDate, setTransactionDate] = useState(todayIso());
  const [newHolder, setNewHolder] = useState(defaultHolderFor("dealer_handoff"));
  const [newLocation, setNewLocation] = useState("");
  const [givenBy, setGivenBy] = useState("");
  const [receivedBy, setReceivedBy] = useState("");
  const [partyType, setPartyType] = useState("dealer");
  const [partyName, setPartyName] = useState("");
  const [dealerId, setDealerId] = useState("");
  const [dealerLabel, setDealerLabel] = useState("");
  const [selectedDealer, setSelectedDealer] = useState<Dealer | null>(null);
  const [addNewDealer, setAddNewDealer] = useState(false);
  const [dealer, setDealer] = useState<DealerDraft>(EMPTY_DEALER);
  const [customerId, setCustomerId] = useState("");
  const [customerLabel, setCustomerLabel] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [receiptDate, setReceiptDate] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState<File[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  const isDealer = type === "dealer_handoff" || partyType === "dealer";
  const isCustomer = type === "customer_title_transfer" || partyType === "customer";

  function changeType(next: string) {
    setType(next);
    setNewHolder(defaultHolderFor(next));
    setNewLocation(defaultLocationFor(next, dealershipLocation));
    setSaved(false);
    setWarning(null);
    if (next === "dealer_handoff") setPartyType("dealer");
    else if (next === "customer_title_transfer") setPartyType("customer");
    else if (next === "bmv_submission" || next === "bmv_return") setPartyType("agency");
    else if (partyType === "dealer" || partyType === "customer" || partyType === "agency") setPartyType("");
  }

  function selectDealer(next: Dealer | null) {
    setSelectedDealer(next);
    setDealerId(next?.id ?? "");
    setDealerLabel(next?.name ?? "");
    if (next && !partyName) setPartyName(next.name);
    if (next && !newLocation) {
      setNewLocation(next.city ? `${next.name} — ${next.city}${next.state ? `, ${next.state}` : ""}` : next.name);
    }
  }

  function reset() {
    setType("dealer_handoff");
    setTransactionDate(todayIso());
    setNewHolder(defaultHolderFor("dealer_handoff"));
    setNewLocation("");
    setGivenBy("");
    setReceivedBy("");
    setPartyType("dealer");
    setPartyName("");
    setDealerId("");
    setDealerLabel("");
    setSelectedDealer(null);
    setAddNewDealer(false);
    setDealer(EMPTY_DEALER);
    setCustomerId("");
    setCustomerLabel("");
    setTrackingNumber("");
    setReceiptDate("");
    setReturnDate("");
    setNotes("");
    setFiles([]);
    const fileInput = document.getElementById("transaction-files") as HTMLInputElement | null;
    if (fileInput) fileInput.value = "";
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setWarning(null);
    setFieldErrors({});
    setSaved(false);

    const payload: Record<string, unknown> = {
      transaction_type: type,
      transaction_date: transactionDate,
      new_holder: newHolder || null,
      new_location: newLocation || null,
      given_by: givenBy,
      received_by: receivedBy,
      party_type: partyType || null,
      party_name: partyName,
      dealer_id: isDealer && !addNewDealer ? dealerId || null : null,
      dealer: isDealer && addNewDealer ? dealer : null,
      customer_id: isCustomer ? customerId || null : null,
      tracking_number: trackingNumber,
      receipt_date: receiptDate,
      return_date: returnDate,
      notes,
    };

    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/transactions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        transaction?: { id: string };
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.transaction) {
        setError(data.error ?? "Unable to save the transaction.");
        setFieldErrors(data.fields ?? {});
        return;
      }

      if (files.length > 0) {
        const failed: string[] = [];
        for (const file of files) {
          const form = new FormData();
          form.set("entityType", "title_transaction");
          form.set("entityId", data.transaction.id);
          form.set("category", "title");
          form.set("file", file);
          const upload = await fetch("/api/attachments", { method: "POST", body: form });
          if (!upload.ok) failed.push(file.name);
        }
        if (failed.length > 0) {
          setWarning(`The transaction was saved, but these files did not upload: ${failed.join(", ")}`);
        }
      }

      setSaved(true);
      reset();
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
        Current title holder: <span className="font-semibold text-slate-800">{currentHolder || "—"}</span> · Current title
        location: <span className="font-semibold text-slate-800">{currentLocation || "—"}</span>
      </p>

      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      {saved ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCircleIcon className="h-4 w-4" /> Transaction saved. Title holder and location are updated.
        </div>
      ) : null}
      {warning ? (
        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
          {warning}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="transaction_type" className="label">Transaction type</label>
          <select
            id="transaction_type"
            className="input"
            value={type}
            onChange={(event) => changeType(event.target.value)}
          >
            {TITLE_TRANSACTION_TYPES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="transaction_date" className="label">Transaction date</label>
          <input
            id="transaction_date"
            type="date"
            className={`input ${fieldErrors.transaction_date ? "input-error" : ""}`}
            value={transactionDate}
            onChange={(event) => setTransactionDate(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="new_holder" className="label">
            New title holder {type === "title_correction" ? "(optional)" : ""}
          </label>
          <select
            id="new_holder"
            className="input"
            value={newHolder}
            onChange={(event) => setNewHolder(event.target.value)}
          >
            <option value="">Keep current holder</option>
            {TITLE_HOLDERS.map((holder) => (
              <option key={holder} value={holder}>
                {holder}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="new_location" className="label">New title location</label>
          <input
            id="new_location"
            className="input"
            list="transaction-location-options"
            value={newLocation}
            onChange={(event) => setNewLocation(event.target.value)}
            placeholder="Leave blank to keep current location"
          />
          <datalist id="transaction-location-options">
            {SUGGESTED_LOCATIONS.map((location) => (
              <option key={location} value={location} />
            ))}
          </datalist>
        </div>
      </div>

      {isDealer ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-slate-800">Dealer</span>
            <label className="flex items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={addNewDealer}
                onChange={(event) => setAddNewDealer(event.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Add new dealer (saved to directory)
            </label>
          </div>

          {!addNewDealer ? (
            <div className="mt-2">
              <DealerPicker
                value={dealerId}
                initialLabel={dealerLabel}
                onChange={selectDealer}
                placeholder="Select a saved dealer…"
              />
              {selectedDealer ? (
                <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs text-slate-600 sm:grid-cols-2">
                  <span>Contact: {selectedDealer.contact_name || "—"}</span>
                  <span>Phone: {selectedDealer.phone || "—"}</span>
                  <span>Email: {selectedDealer.email || "—"}</span>
                  <span>
                    Address:{" "}
                    {[selectedDealer.address, selectedDealer.city, selectedDealer.state, selectedDealer.zip]
                      .filter(Boolean)
                      .join(", ") || "—"}
                  </span>
                </div>
              ) : null}
              {fieldErrors.party_name ? <p className="field-error">{fieldErrors.party_name}</p> : null}
            </div>
          ) : (
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="dealer_name" className="label">Dealer business name</label>
                <input
                  id="dealer_name"
                  className={`input ${fieldErrors.party_name || fieldErrors["dealer.name"] ? "input-error" : ""}`}
                  value={dealer.name}
                  onChange={(event) => setDealer({ ...dealer, name: event.target.value })}
                />
                {fieldErrors.party_name ? <p className="field-error">{fieldErrors.party_name}</p> : null}
              </div>
              <div>
                <label htmlFor="dealer_contact" className="label">Contact name</label>
                <input
                  id="dealer_contact"
                  className="input"
                  value={dealer.contact_name}
                  onChange={(event) => setDealer({ ...dealer, contact_name: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="dealer_phone" className="label">Phone</label>
                <input
                  id="dealer_phone"
                  className="input"
                  value={dealer.phone}
                  onChange={(event) => setDealer({ ...dealer, phone: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="dealer_email" className="label">Email</label>
                <input
                  id="dealer_email"
                  type="email"
                  className="input"
                  value={dealer.email}
                  onChange={(event) => setDealer({ ...dealer, email: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="dealer_address" className="label">Address</label>
                <input
                  id="dealer_address"
                  className="input"
                  value={dealer.address}
                  onChange={(event) => setDealer({ ...dealer, address: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="dealer_city" className="label">City</label>
                <input
                  id="dealer_city"
                  className="input"
                  value={dealer.city}
                  onChange={(event) => setDealer({ ...dealer, city: event.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dealer_state" className="label">State</label>
                  <select
                    id="dealer_state"
                    className="input"
                    value={dealer.state}
                    onChange={(event) => setDealer({ ...dealer, state: event.target.value })}
                  >
                    <option value="">—</option>
                    {US_STATES.map((state) => (
                      <option key={state.code} value={state.code}>
                        {state.code}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="dealer_zip" className="label">ZIP</label>
                  <input
                    id="dealer_zip"
                    className="input"
                    value={dealer.zip}
                    onChange={(event) => setDealer({ ...dealer, zip: event.target.value })}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="party_type" className="label">Dealer / customer / agency type</label>
            <select
              id="party_type"
              className="input"
              value={partyType}
              onChange={(event) => {
                setPartyType(event.target.value);
                if (event.target.value === "dealer") setAddNewDealer(true);
              }}
            >
              <option value="">—</option>
              {PARTY_TYPES.items.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          {isCustomer ? (
            <div>
              <label htmlFor="tx-customer" className="label">Existing customer (optional)</label>
              <CustomerPicker
                value={customerId}
                initialLabel={customerLabel}
                onChange={(customer) => {
                  setCustomerId(customer?.id ?? "");
                  setCustomerLabel(customer?.name ?? "");
                  if (customer && !partyName) setPartyName(customer.name ?? "");
                }}
              />
            </div>
          ) : null}
          <div>
            <label htmlFor="party_name" className="label">
              {partyType === "agency" ? "Agency name" : partyType === "customer" ? "Customer name" : "Party involved (optional)"}
            </label>
            <input
              id="party_name"
              className="input"
              value={partyName}
              onChange={(event) => setPartyName(event.target.value)}
              placeholder={partyType === "agency" ? "BMV" : ""}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="given_by" className="label">Given by</label>
          <input id="given_by" className="input" value={givenBy} onChange={(event) => setGivenBy(event.target.value)} />
        </div>
        <div>
          <label htmlFor="received_by" className="label">Received by</label>
          <input
            id="received_by"
            className="input"
            value={receivedBy}
            onChange={(event) => setReceivedBy(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="tracking_number" className="label">Tracking number</label>
          <input
            id="tracking_number"
            className="input"
            value={trackingNumber}
            onChange={(event) => setTrackingNumber(event.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="receipt_date" className="label">Receipt date</label>
            <input
              id="receipt_date"
              type="date"
              className="input"
              value={receiptDate}
              onChange={(event) => setReceiptDate(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="return_date" className="label">Return date</label>
            <input
              id="return_date"
              type="date"
              className="input"
              value={returnDate}
              onChange={(event) => setReturnDate(event.target.value)}
            />
          </div>
        </div>
      </div>

      <div>
        <label htmlFor="transaction_notes" className="label">Notes</label>
        <textarea
          id="transaction_notes"
          className="input min-h-[80px]"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>

      <div>
        <label htmlFor="transaction-files" className="label">Supporting documents (optional)</label>
        <input
          id="transaction-files"
          type="file"
          multiple
          accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv"
          className="input py-2"
          onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
        />
      </div>

      <button type="submit" className="btn-primary" disabled={saving}>
        {saving ? "Saving…" : "Save Transaction"}
      </button>
    </form>
  );
}
