"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { CustomerPicker } from "./CustomerPicker";
import { DealerPicker } from "./DealerPicker";
import { LocationSelect, type LocationOption } from "./LocationSelect";
import { BmvLocationSelect } from "./BmvLocationSelect";
import {
  isBmvTitleTransactionType,
  TITLE_HOLDERS,
  TITLE_TRANSACTION_CATEGORIES,
  TITLE_TRANSACTION_TYPES,
  US_STATES,
} from "@/lib/constants";
import { todayIso } from "@/lib/format";
import type { Dealer } from "@/lib/dealers";
import type { BmvLocation } from "@/lib/bmv-locations";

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

function findLocationName(locations: LocationOption[], ...candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (!trimmed) continue;
    const found = locations.find(
      (location) => location.active !== false && location.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (found) return found.name;
  }
  return "";
}

export function TitleActivityForm({
  vehicleId,
  currentHolder,
  currentLocation,
  dealershipLocation,
  locations,
  bmvLocations,
  onDone,
}: {
  vehicleId: string;
  currentHolder: string | null;
  currentLocation: string | null;
  dealershipLocation: string;
  locations: LocationOption[];
  bmvLocations: BmvLocation[];
  onDone?: () => void;
}) {
  const router = useRouter();
  const firstActiveLocation = locations.find((location) => location.active !== false)?.name ?? "";

  function defaultsFor(next: string) {
    let newLocation = "";
    if (next === "title_received" || next === "bmv_return") {
      // Never assume the vehicle dealership received the paper title.
      newLocation = "";
    } else if (next === "dealer_handoff") {
      newLocation = findLocationName(locations, "Another Dealer");
    } else if (next === "title_reassignment") {
      newLocation = findLocationName(locations, currentLocation) || currentLocation || "";
    }
    const newHolder =
      next === "title_reassignment" && currentHolder && TITLE_HOLDERS.includes(currentHolder) ? currentHolder : "";
    return { newLocation, newHolder };
  }

  const initialDate = todayIso();
  const initialDefaults = defaultsFor("title_received");

  const [type, setType] = useState("title_received");
  const [transactionDate, setTransactionDate] = useState(initialDate);
  const [newHolder, setNewHolder] = useState(initialDefaults.newHolder);
  const [newLocation, setNewLocation] = useState(initialDefaults.newLocation);
  const [receivedFrom, setReceivedFrom] = useState("");
  const [givenBy, setGivenBy] = useState("");
  const [receivedBy, setReceivedBy] = useState("");
  const [partyName, setPartyName] = useState("");
  const [dealerId, setDealerId] = useState("");
  const [dealerLabel, setDealerLabel] = useState("");
  const [selectedDealer, setSelectedDealer] = useState<Dealer | null>(null);
  const [addNewDealer, setAddNewDealer] = useState(false);
  const [dealer, setDealer] = useState<DealerDraft>(EMPTY_DEALER);
  const [dealerDuplicates, setDealerDuplicates] = useState<
    Array<{
      contact_id: string;
      contact_number: string;
      name: string;
      phone: string | null;
      email: string | null;
      roles: string[];
      dealer_profile_id: string | null;
      reasons: string[];
    }>
  >([]);
  const [usingDealerContact, setUsingDealerContact] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [customerLabel, setCustomerLabel] = useState("");
  const [destinationState, setDestinationState] = useState("");
  const [bmvLocationId, setBmvLocationId] = useState("");
  const [submissionDate, setSubmissionDate] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [receiptNumber, setReceiptNumber] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [submissionReference, setSubmissionReference] = useState("");
  const [titleTransactionType, setTitleTransactionType] = useState("");
  const [transactionDescription, setTransactionDescription] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState<File[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!addNewDealer) {
      setDealerDuplicates([]);
      return;
    }
    const name = dealer.name.trim();
    const phone = dealer.phone.trim();
    const email = dealer.email.trim();
    if (!name && !phone && !email) {
      setDealerDuplicates([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        if (name) params.set("business_name", name);
        if (name) params.set("name", name);
        if (phone) params.set("phone", phone);
        if (email) params.set("email", email);
        const response = await fetch(`/api/contacts/check-duplicates?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) {
          const data = (await response.json()) as { duplicates?: typeof dealerDuplicates };
          setDealerDuplicates(data.duplicates ?? []);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") setDealerDuplicates([]);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [addNewDealer, dealer.name, dealer.phone, dealer.email]);

  async function useExistingDealerContact(match: (typeof dealerDuplicates)[number]) {
    setUsingDealerContact(true);
    setError(null);
    try {
      let dealerIdToUse = match.dealer_profile_id;
      if (!dealerIdToUse) {
        const response = await fetch(`/api/contacts/${match.contact_id}/roles`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: "dealer" }),
        });
        const data = (await response.json().catch(() => ({}))) as { dealerId?: string | null; error?: string };
        if (!response.ok || !data.dealerId) {
          setError(data.error ?? "Unable to use the existing contact.");
          return;
        }
        dealerIdToUse = data.dealerId;
      }
      setDealerId(dealerIdToUse);
      setDealerLabel(match.name);
      setPartyName(match.name);
      setSelectedDealer(null);
      setAddNewDealer(false);
      setDealerDuplicates([]);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setUsingDealerContact(false);
    }
  }

  function clearFields(next: string) {
    const defaults = defaultsFor(next);
    setType(next);
    setTransactionDate(todayIso());
    setNewHolder(defaults.newHolder);
    setNewLocation(defaults.newLocation);
    setReceivedFrom("");
    setGivenBy("");
    setReceivedBy("");
    setPartyName("");
    setDealerId("");
    setDealerLabel("");
    setSelectedDealer(null);
    setAddNewDealer(false);
    setDealer(EMPTY_DEALER);
    setCustomerId("");
    setCustomerLabel("");
    setDestinationState("");
    setBmvLocationId("");
    setSubmissionDate(next === "bmv_submission" ? todayIso() : "");
    setReturnDate(next === "bmv_return" ? todayIso() : "");
    setReceiptNumber("");
    setTrackingNumber("");
    setSubmissionReference("");
    setTitleTransactionType("");
    setTransactionDescription("");
    setNotes("");
    setFiles([]);
    if (fileRef.current) fileRef.current.value = "";
  }

  function changeType(next: string) {
    setError(null);
    setWarning(null);
    setFieldErrors({});
    setSaved(false);
    clearFields(next);
  }

  function selectDealer(next: Dealer | null) {
    setSelectedDealer(next);
    setDealerId(next?.id ?? "");
    setDealerLabel(next?.name ?? "");
    setPartyName(next?.name ?? "");
  }

  const isDealer = type === "dealer_handoff";
  const isBmvActivity = isBmvTitleTransactionType(type);
  const historyOnly = ![
    "title_received",
    "title_sent",
    "dealer_handoff",
    "bmv_submission",
    "bmv_return",
    "customer_title_transfer",
    "title_reassignment",
  ].includes(type);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setWarning(null);
    setFieldErrors({});
    setSaved(false);

    const clientErrors: Record<string, string> = {};
    if (!transactionDate) clientErrors.transaction_date = "Select a date.";
    if (type === "title_received" && !newLocation) {
      clientErrors.new_location = "Select the actual location where the title was physically received.";
    }
    if (type === "bmv_return" && !newLocation) {
      clientErrors.new_location = "Select the actual location where the title was physically returned.";
    }
    if (type === "dealer_handoff") {
      if ((!addNewDealer && !dealerId) || (addNewDealer && !dealer.name.trim() && !partyName.trim())) {
        clientErrors.party_name = "Select a dealer or enter the dealer business name.";
      }
      if (!newLocation) clientErrors.new_location = "Select a new title location.";
    }
    if (isBmvActivity && !bmvLocationId) {
      clientErrors.bmv_location_id = "Select a BMV location.";
    }
    if (type === "bmv_submission") {
      if (!titleTransactionType) clientErrors.title_transaction_type = "Select the Title Transaction Type.";
      if (titleTransactionType === "other_title_transaction" && !transactionDescription.trim()) {
        clientErrors.transaction_description = "Describe the other title transaction.";
      }
    }
    if (type === "title_reassignment") {
      if (!newHolder) clientErrors.new_holder = "Select a new title holder.";
      if (!newLocation) clientErrors.new_location = "Select a new title location.";
    }
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      setError("Please correct the highlighted fields.");
      setSaving(false);
      return;
    }

    const payload: Record<string, unknown> = {
      transaction_type: type,
      transaction_date: transactionDate,
      notes,
    };

    if (type === "bmv_submission") {
      Object.assign(payload, {
        title_transaction_type: titleTransactionType,
        transaction_description: transactionDescription.trim() || null,
        idempotency_key: idempotencyKey,
      });
    }

    if (isBmvActivity) {
      Object.assign(payload, {
        bmv_location_id: bmvLocationId,
        submission_date: submissionDate || (type === "bmv_submission" ? transactionDate : null),
        return_date: returnDate || (type === "bmv_return" ? transactionDate : null),
        receipt_number: receiptNumber || null,
        tracking_number: trackingNumber || null,
        given_by: givenBy || null,
        received_by: receivedBy || null,
      });
    }

    if (type === "title_received") {
      Object.assign(payload, {
        received_from: receivedFrom,
        received_by: receivedBy,
        new_location: newLocation,
        new_holder: "VIP Motors",
        receipt_date: transactionDate,
      });
    } else if (type === "dealer_handoff") {
      Object.assign(payload, {
        party_type: "dealer",
        party_name: partyName || dealer.name,
        dealer_id: !addNewDealer ? dealerId || null : null,
        dealer: addNewDealer ? dealer : null,
        given_by: givenBy,
        received_by: receivedBy,
        new_location: newLocation,
        new_holder: "Another dealer",
        tracking_number: trackingNumber,
      });
    } else if (type === "bmv_submission") {
      Object.assign(payload, {
        new_holder: "BMV",
        new_location: "BMV",
      });
    } else if (type === "bmv_return") {
      Object.assign(payload, {
        new_location: newLocation,
        new_holder: "VIP Motors",
      });
    } else if (type === "customer_title_transfer") {
      Object.assign(payload, {
        customer_id: customerId || null,
        party_type: "customer",
        party_name: customerLabel || null,
        destination_state: destinationState || null,
        submission_reference: submissionReference,
        new_holder: "Customer",
        new_location: "Customer",
      });
    } else if (type === "title_sent") {
      Object.assign(payload, {
        party_name: partyName,
        given_by: givenBy,
        received_by: receivedBy,
        new_location: newLocation || null,
        tracking_number: trackingNumber,
      });
    } else if (type === "title_reassignment") {
      Object.assign(payload, {
        new_holder: newHolder,
        new_location: newLocation,
      });
    }

    try {
      // A BMV submission starts per-title pay, so it must use the dedicated
      // earnings-aware endpoint. Other activities use the transactions route.
      const endpoint =
        type === "bmv_submission"
          ? `/api/vehicles/${vehicleId}/bmv-submission`
          : `/api/vehicles/${vehicleId}/transactions`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(type === "bmv_submission" ? { "Idempotency-Key": idempotencyKey } : {}),
        },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        transaction?: { id: string };
        error?: string;
        fields?: Record<string, string>;
        warning?: string | null;
      };
      if (!response.ok || !data.transaction) {
        setError(data.error ?? "Unable to save the activity.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      if (data.warning) {
        setWarning(`The BMV submission was saved, but compensation needs review: ${data.warning}`);
      }

      if (files.length > 0) {
        const failed: string[] = [];
        const category = type === "bmv_submission" ? "bmv_receipt" : isBmvActivity ? "bmv_document" : "title";
        for (const file of files) {
          const form = new FormData();
          form.set("entityType", "title_transaction");
          form.set("entityId", data.transaction.id);
          form.set("category", category);
          form.set("file", file);
          const upload = await fetch("/api/attachments", { method: "POST", body: form });
          if (!upload.ok) failed.push(file.name);
        }
        if (failed.length > 0) {
          setWarning(`The activity was saved, but these files did not upload: ${failed.join(", ")}`);
        }
      }

      setSaved(true);
      setIdempotencyKey(
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      );
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (saved) {
    return (
      <div className="space-y-4">
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800"
        >
          <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {type === "bmv_submission"
              ? "BMV submission saved. The current title and title history are updated, and per-title pay is recorded for the submitting employee."
              : "Activity saved. The current title and title history are updated."}
          </span>
        </div>
        {warning ? (
          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
            {warning}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-3">
          {onDone ? (
            <button type="button" className="btn-primary" onClick={onDone}>
              Done
            </button>
          ) : null}
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setSaved(false);
              setWarning(null);
              setError(null);
              setFieldErrors({});
              clearFields(type);
            }}
          >
            Record another activity
          </button>
        </div>
      </div>
    );
  }

  const dateLabel =
    type === "title_received"
      ? "Date received"
      : type === "bmv_submission"
        ? "Date submitted"
        : type === "bmv_return"
          ? "Date returned"
          : type === "title_sent"
            ? "Date sent"
            : "Date";

  const fileLabel = isBmvActivity
    ? "Document attachments (optional)"
    : type === "title_received"
      ? "Supporting documents (optional)"
      : "Attachments (optional)";

  const previousLocationBox = (
    <div>
      <span className="label">Previous location</span>
      <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
        {currentLocation || "—"}
      </p>
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
        Current title holder: <span className="font-semibold text-slate-800">{currentHolder || "—"}</span> · Current title
        location: <span className="font-semibold text-slate-800">{currentLocation || "—"}</span>
      </p>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="activity_type" className="label">
            Activity type
          </label>
          <select
            id="activity_type"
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
          <label htmlFor="transaction_date" className="label">
            {dateLabel}
          </label>
          <input
            id="transaction_date"
            type="date"
            className={`input ${fieldErrors.transaction_date ? "input-error" : ""}`}
            value={transactionDate}
            onChange={(event) => setTransactionDate(event.target.value)}
          />
          {fieldErrors.transaction_date ? <p className="field-error">{fieldErrors.transaction_date}</p> : null}
        </div>

        {type === "bmv_submission" ? (
          <>
            <div>
              <label htmlFor="title_transaction_type" className="label">
                Title Transaction Type
              </label>
              <select
                id="title_transaction_type"
                className={`input ${fieldErrors.title_transaction_type ? "input-error" : ""}`}
                value={titleTransactionType}
                onChange={(event) => setTitleTransactionType(event.target.value)}
                required
              >
                <option value="">Select transaction type…</option>
                {TITLE_TRANSACTION_CATEGORIES.items.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">
                All transaction types qualify for per-title compensation when the BMV submission is saved. A vehicle does
                not need to be sold.
              </p>
              {fieldErrors.title_transaction_type ? (
                <p className="field-error">{fieldErrors.title_transaction_type}</p>
              ) : null}
            </div>
            <div>
              <label htmlFor="transaction_description" className="label">
                Transaction description {titleTransactionType === "other_title_transaction" ? "(required)" : "(optional)"}
              </label>
              <input
                id="transaction_description"
                className={`input ${fieldErrors.transaction_description ? "input-error" : ""}`}
                value={transactionDescription}
                onChange={(event) => setTransactionDescription(event.target.value)}
                required={titleTransactionType === "other_title_transaction"}
              />
              {fieldErrors.transaction_description ? (
                <p className="field-error">{fieldErrors.transaction_description}</p>
              ) : null}
            </div>
          </>
        ) : null}

        {isBmvActivity ? (
          <>
            <div className="sm:col-span-2">
              <label htmlFor="bmv_location_id" className="label">
                BMV Location
              </label>
              <BmvLocationSelect
                id="bmv_location_id"
                locations={bmvLocations}
                value={bmvLocationId}
                onChange={setBmvLocationId}
                allowClear={false}
                placeholder="Search BMV offices…"
              />
              <p className="mt-1 text-xs text-slate-500">
                The specific BMV office handling this activity. This stays separate from the dealership, vehicle and title
                locations.
              </p>
              {fieldErrors.bmv_location_id ? <p className="field-error">{fieldErrors.bmv_location_id}</p> : null}
            </div>
            <div>
              <label htmlFor="submission_date" className="label">
                BMV submission date (optional)
              </label>
              <input
                id="submission_date"
                type="date"
                className={`input ${fieldErrors.submission_date ? "input-error" : ""}`}
                value={submissionDate}
                onChange={(event) => setSubmissionDate(event.target.value)}
              />
              <p className="mt-1 text-xs text-slate-500">Leave blank to use the activity date.</p>
              {fieldErrors.submission_date ? <p className="field-error">{fieldErrors.submission_date}</p> : null}
            </div>
            <div>
              <label htmlFor="return_date" className="label">
                BMV return date (optional)
              </label>
              <input
                id="return_date"
                type="date"
                className={`input ${fieldErrors.return_date ? "input-error" : ""}`}
                value={returnDate}
                onChange={(event) => setReturnDate(event.target.value)}
              />
              <p className="mt-1 text-xs text-slate-500">Leave blank to use the activity date.</p>
              {fieldErrors.return_date ? <p className="field-error">{fieldErrors.return_date}</p> : null}
            </div>
            <div>
              <label htmlFor="receipt_number" className="label">
                Receipt or confirmation number
              </label>
              <input
                id="receipt_number"
                className={`input ${fieldErrors.receipt_number ? "input-error" : ""}`}
                value={receiptNumber}
                onChange={(event) => setReceiptNumber(event.target.value)}
              />
              {fieldErrors.receipt_number ? <p className="field-error">{fieldErrors.receipt_number}</p> : null}
            </div>
            <div>
              <label htmlFor="tracking_number" className="label">
                Tracking number
              </label>
              <input
                id="tracking_number"
                className={`input ${fieldErrors.tracking_number ? "input-error" : ""}`}
                value={trackingNumber}
                onChange={(event) => setTrackingNumber(event.target.value)}
              />
              {fieldErrors.tracking_number ? <p className="field-error">{fieldErrors.tracking_number}</p> : null}
            </div>
            <div>
              <label htmlFor="given_by" className="label">
                Submitted by
              </label>
              <input
                id="given_by"
                className={`input ${fieldErrors.given_by ? "input-error" : ""}`}
                value={givenBy}
                onChange={(event) => setGivenBy(event.target.value)}
              />
              {fieldErrors.given_by ? <p className="field-error">{fieldErrors.given_by}</p> : null}
            </div>
            <div>
              <label htmlFor="received_by" className="label">
                Received by
              </label>
              <input
                id="received_by"
                className={`input ${fieldErrors.received_by ? "input-error" : ""}`}
                value={receivedBy}
                onChange={(event) => setReceivedBy(event.target.value)}
              />
              {fieldErrors.received_by ? <p className="field-error">{fieldErrors.received_by}</p> : null}
            </div>
            {type === "bmv_return" ? (
              <div className="sm:col-span-2">
                <label htmlFor="new_location" className="label">
                  New title location
                </label>
                <LocationSelect
                  id="new_location"
                  locations={locations}
                  value={newLocation}
                  onChange={setNewLocation}
                  allowClear={false}
                  placeholder="Select new title location…"
                />
                {fieldErrors.new_location ? <p className="field-error">{fieldErrors.new_location}</p> : null}
              </div>
            ) : null}
          </>
        ) : null}

        {type === "title_received" ? (
          <>
            <div>
              <label htmlFor="received_from" className="label">
                Received from
              </label>
              <input
                id="received_from"
                className={`input ${fieldErrors.received_from ? "input-error" : ""}`}
                value={receivedFrom}
                onChange={(event) => setReceivedFrom(event.target.value)}
                placeholder="Seller, dealer or prior holder"
              />
              {fieldErrors.received_from ? <p className="field-error">{fieldErrors.received_from}</p> : null}
            </div>
            <div>
              <label htmlFor="received_by" className="label">
                Received by
              </label>
              <input
                id="received_by"
                className={`input ${fieldErrors.received_by ? "input-error" : ""}`}
                value={receivedBy}
                onChange={(event) => setReceivedBy(event.target.value)}
              />
              {fieldErrors.received_by ? <p className="field-error">{fieldErrors.received_by}</p> : null}
            </div>
            {previousLocationBox}
            <div>
              <label htmlFor="new_location" className="label">
                New title location
              </label>
              <LocationSelect
                id="new_location"
                locations={locations}
                value={newLocation}
                onChange={setNewLocation}
                allowClear={false}
                placeholder="Select new title location…"
              />
              {fieldErrors.new_location ? <p className="field-error">{fieldErrors.new_location}</p> : null}
            </div>
          </>
        ) : null}

        {isDealer ? (
          <>
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-800">Dealer</span>
                <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-600">
                  <input
                    type="checkbox"
                    checked={addNewDealer}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setAddNewDealer(checked);
                      if (checked) {
                        setDealerId("");
                        setDealerLabel("");
                        setSelectedDealer(null);
                        setPartyName("");
                      } else {
                        setDealer(EMPTY_DEALER);
                      }
                    }}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Add new dealer (saved to directory)
                </label>
              </div>

              {addNewDealer && dealerDuplicates.length > 0 ? (
                <div role="alert" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <p className="font-semibold">Possible existing contact — select the saved dealer profile instead:</p>
                  <ul className="mt-1.5 space-y-1.5">
                    {dealerDuplicates.map((match) => (
                      <li key={match.contact_id} className="rounded border border-amber-200 bg-white/70 px-2 py-1.5">
                        <p className="font-semibold">{match.name} ({match.contact_number})</p>
                        <p>
                          {match.reasons.join(" and ")}
                          {match.roles.length > 0 ? ` · ${match.roles.join(" / ")}` : ""}
                        </p>
                        <button
                          type="button"
                          className="btn-secondary btn-sm mt-1"
                          disabled={usingDealerContact}
                          onClick={() => void useExistingDealerContact(match)}
                        >
                          {match.dealer_profile_id ? "Use existing dealer profile" : "Use contact + add Dealer role"}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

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
                      <span>Dealer number: {selectedDealer.dealer_number ?? selectedDealer.license_number ?? "—"}</span>
                      <span>FI number: {selectedDealer.fi_number || "—"}</span>
                      <span>Vendor number: {selectedDealer.vendor_number || "—"}</span>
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
                    <label htmlFor="dealer_name" className="label">
                      Dealer business name
                    </label>
                    <input
                      id="dealer_name"
                      className={`input ${fieldErrors.party_name || fieldErrors["dealer.name"] ? "input-error" : ""}`}
                      value={dealer.name}
                      onChange={(event) => setDealer({ ...dealer, name: event.target.value })}
                    />
                    {fieldErrors.party_name ? <p className="field-error">{fieldErrors.party_name}</p> : null}
                  </div>
                  <div>
                    <label htmlFor="dealer_contact" className="label">
                      Contact name
                    </label>
                    <input
                      id="dealer_contact"
                      className="input"
                      value={dealer.contact_name}
                      onChange={(event) => setDealer({ ...dealer, contact_name: event.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor="dealer_phone" className="label">
                      Phone
                    </label>
                    <input
                      id="dealer_phone"
                      className="input"
                      value={dealer.phone}
                      onChange={(event) => setDealer({ ...dealer, phone: event.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor="dealer_email" className="label">
                      Email
                    </label>
                    <input
                      id="dealer_email"
                      type="email"
                      className="input"
                      value={dealer.email}
                      onChange={(event) => setDealer({ ...dealer, email: event.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor="dealer_address" className="label">
                      Address
                    </label>
                    <input
                      id="dealer_address"
                      className="input"
                      value={dealer.address}
                      onChange={(event) => setDealer({ ...dealer, address: event.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor="dealer_city" className="label">
                      City
                    </label>
                    <input
                      id="dealer_city"
                      className="input"
                      value={dealer.city}
                      onChange={(event) => setDealer({ ...dealer, city: event.target.value })}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="dealer_state" className="label">
                        State
                      </label>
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
                      <label htmlFor="dealer_zip" className="label">
                        ZIP
                      </label>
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
            <div>
              <label htmlFor="given_by" className="label">
                Given by
              </label>
              <input
                id="given_by"
                className="input"
                value={givenBy}
                onChange={(event) => setGivenBy(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="received_by" className="label">
                Received by
              </label>
              <input
                id="received_by"
                className="input"
                value={receivedBy}
                onChange={(event) => setReceivedBy(event.target.value)}
              />
            </div>
            {previousLocationBox}
            <div>
              <label htmlFor="new_location" className="label">
                New location
              </label>
              <LocationSelect
                id="new_location"
                locations={locations}
                value={newLocation}
                onChange={setNewLocation}
                allowClear={false}
                placeholder="Select new title location…"
              />
              {fieldErrors.new_location ? <p className="field-error">{fieldErrors.new_location}</p> : null}
            </div>
            <div>
              <label htmlFor="tracking_number" className="label">
                Tracking number
              </label>
              <input
                id="tracking_number"
                className={`input ${fieldErrors.tracking_number ? "input-error" : ""}`}
                value={trackingNumber}
                onChange={(event) => setTrackingNumber(event.target.value)}
              />
              {fieldErrors.tracking_number ? <p className="field-error">{fieldErrors.tracking_number}</p> : null}
            </div>
          </>
        ) : null}

        {type === "customer_title_transfer" ? (
          <>
            <div className="sm:col-span-2">
              <label htmlFor="tx-customer" className="label">
                Customer
              </label>
              <CustomerPicker
                id="tx-customer"
                value={customerId}
                initialLabel={customerLabel}
                onChange={(customer) => {
                  setCustomerId(customer?.id ?? "");
                  setCustomerLabel(customer?.name ?? "");
                }}
                placeholder="Search customers…"
              />
              {fieldErrors.customer_id ? <p className="field-error">{fieldErrors.customer_id}</p> : null}
            </div>
            <div>
              <label htmlFor="destination_state" className="label">
                Destination state
              </label>
              <select
                id="destination_state"
                className={`input ${fieldErrors.destination_state ? "input-error" : ""}`}
                value={destinationState}
                onChange={(event) => setDestinationState(event.target.value)}
              >
                <option value="">—</option>
                {US_STATES.map((state) => (
                  <option key={state.code} value={state.code}>
                    {state.code} — {state.name}
                  </option>
                ))}
              </select>
              {fieldErrors.destination_state ? <p className="field-error">{fieldErrors.destination_state}</p> : null}
            </div>
            <div>
              <label htmlFor="submission_reference" className="label">
                Submission reference
              </label>
              <input
                id="submission_reference"
                className={`input ${fieldErrors.submission_reference ? "input-error" : ""}`}
                value={submissionReference}
                onChange={(event) => setSubmissionReference(event.target.value)}
              />
              {fieldErrors.submission_reference ? (
                <p className="field-error">{fieldErrors.submission_reference}</p>
              ) : null}
            </div>
          </>
        ) : null}

        {type === "title_sent" ? (
          <>
            <div>
              <label htmlFor="party_name" className="label">
                Sent to
              </label>
              <input
                id="party_name"
                className={`input ${fieldErrors.party_name ? "input-error" : ""}`}
                value={partyName}
                onChange={(event) => setPartyName(event.target.value)}
              />
              {fieldErrors.party_name ? <p className="field-error">{fieldErrors.party_name}</p> : null}
            </div>
            <div>
              <label htmlFor="given_by" className="label">
                Given by
              </label>
              <input
                id="given_by"
                className="input"
                value={givenBy}
                onChange={(event) => setGivenBy(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="received_by" className="label">
                Received by
              </label>
              <input
                id="received_by"
                className="input"
                value={receivedBy}
                onChange={(event) => setReceivedBy(event.target.value)}
              />
            </div>
            {previousLocationBox}
            <div>
              <label htmlFor="new_location" className="label">
                New title location
              </label>
              <LocationSelect
                id="new_location"
                locations={locations}
                value={newLocation}
                onChange={setNewLocation}
                allowClear
                emptyLabel="Keep current location"
                placeholder="Select new title location…"
              />
              {fieldErrors.new_location ? <p className="field-error">{fieldErrors.new_location}</p> : null}
            </div>
            <div>
              <label htmlFor="tracking_number" className="label">
                Tracking number
              </label>
              <input
                id="tracking_number"
                className={`input ${fieldErrors.tracking_number ? "input-error" : ""}`}
                value={trackingNumber}
                onChange={(event) => setTrackingNumber(event.target.value)}
              />
              {fieldErrors.tracking_number ? <p className="field-error">{fieldErrors.tracking_number}</p> : null}
            </div>
          </>
        ) : null}

        {type === "title_reassignment" ? (
          <>
            <div>
              <label htmlFor="new_holder" className="label">
                New title holder
              </label>
              <select
                id="new_holder"
                className={`input ${fieldErrors.new_holder ? "input-error" : ""}`}
                value={newHolder}
                onChange={(event) => setNewHolder(event.target.value)}
              >
                <option value="">Select holder…</option>
                {TITLE_HOLDERS.map((holder) => (
                  <option key={holder} value={holder}>
                    {holder}
                  </option>
                ))}
              </select>
              {fieldErrors.new_holder ? <p className="field-error">{fieldErrors.new_holder}</p> : null}
            </div>
            <div>
              <label htmlFor="new_location" className="label">
                New title location
              </label>
              <LocationSelect
                id="new_location"
                locations={locations}
                value={newLocation}
                onChange={setNewLocation}
                allowClear={false}
                placeholder="Select new title location…"
              />
              {fieldErrors.new_location ? <p className="field-error">{fieldErrors.new_location}</p> : null}
            </div>
          </>
        ) : null}
      </div>

      {historyOnly ? (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
          This activity is saved to title history. It does not change the current title holder, title location or title
          status.
        </p>
      ) : null}

      <div>
        <label htmlFor="activity_notes" className="label">
          Notes
        </label>
        <textarea
          id="activity_notes"
          className={`input min-h-[80px] ${fieldErrors.notes ? "input-error" : ""}`}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
        {fieldErrors.notes ? <p className="field-error">{fieldErrors.notes}</p> : null}
      </div>

      <div>
        <label htmlFor="activity-files" className="label">
          {fileLabel}
        </label>
        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
          <label className="btn-secondary cursor-pointer">
            Choose files / photos
            <input
              ref={fileRef}
              id="activity-files"
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv"
              className="sr-only"
              onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
            />
          </label>
          <label className="btn-secondary cursor-pointer">
            Take photo
            <input
              id="activity-camera"
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(event) => {
                const picked = Array.from(event.target.files ?? []);
                if (picked.length > 0) setFiles((current) => [...current, ...picked]);
                event.target.value = "";
              }}
            />
          </label>
        </div>
        {files.length > 0 ? (
          <p className="mt-2 text-xs font-medium text-slate-700">
            {files.length} file{files.length === 1 ? "" : "s"} selected: {files.map((file) => file.name).join(", ")}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
        <button type="submit" className="btn-primary w-full" disabled={saving}>
          {saving ? "Saving…" : "Save Activity"}
        </button>
        {onDone ? (
          <button type="button" className="btn-secondary w-full" onClick={onDone} disabled={saving}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
