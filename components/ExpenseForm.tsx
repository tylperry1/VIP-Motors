"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon, TrashIcon } from "./Icons";
import { FormActions, FormSection } from "./FormSection";
import { CustomerPicker } from "./CustomerPicker";
import { DealerPicker } from "./DealerPicker";
import { VehiclePicker, type VehicleOption } from "./VehiclePicker";
import {
  EXPENSE_CATEGORIES,
  MAX_DOCUMENT_BYTES,
  PAYMENT_METHODS,
  RECEIPT_EXTENSIONS,
  RECEIPT_INPUT_ACCEPT,
  RECEIPT_MIME_TYPES,
} from "@/lib/constants";
import { todayIso } from "@/lib/format";
import type { Expense } from "@/lib/expenses";

function receiptProblem(file: File): string | null {
  const name = file.name.toLowerCase();
  if (!(RECEIPT_EXTENSIONS as readonly string[]).some((ext) => name.endsWith(ext))) {
    return "Unsupported type. Use JPG, JPEG, PNG, HEIC or PDF.";
  }
  if (file.type && file.type !== "application/octet-stream" && file.type !== "binary/octet-stream") {
    const normalized = file.type === "image/jpg" ? "image/jpeg" : file.type;
    if (!(RECEIPT_MIME_TYPES as readonly string[]).includes(normalized)) return "Unsupported file type.";
  }
  if (file.size <= 0) return "The file is empty.";
  if (file.size > MAX_DOCUMENT_BYTES) return "The file is larger than 25 MB.";
  return null;
}

export function ExpenseForm({
  mode,
  expense,
  canDelete = false,
  presetVehicle,
  presetCustomer,
  redirectTo,
  onCreated,
  employeeMode = false,
  canAssociateRecords = false,
  titleTransactions = [],
  deals = [],
  locations = [],
  defaultLocationId = "",
  readOnly = false,
}: {
  mode: "create" | "edit";
  expense?: Expense;
  canDelete?: boolean;
  presetVehicle?: VehicleOption | null;
  presetCustomer?: { id: string; name: string } | null;
  redirectTo?: string;
  onCreated?: (id: string) => void;
  employeeMode?: boolean;
  canAssociateRecords?: boolean;
  titleTransactions?: Array<{ id: string; label: string }>;
  deals?: Array<{ id: string; label: string }>;
  locations?: Array<{ id: string; name: string }>;
  defaultLocationId?: string;
  readOnly?: boolean;
}) {
  const router = useRouter();
  const showAssociations = !employeeMode || canAssociateRecords;
  const initialVehicle = expense
    ? {
        id: expense.vehicle_id ?? "",
        label: expense.vehicle_label ?? "",
        vin: expense.vehicle_vin ?? expense.vin_text ?? "",
      }
    : presetVehicle
      ? { id: presetVehicle.id, label: presetVehicle.label, vin: presetVehicle.vin }
      : { id: "", label: "", vin: "" };

  const [expenseDate, setExpenseDate] = useState(expense?.expense_date ?? todayIso());
  const [description, setDescription] = useState(expense?.description ?? "");
  const [businessPurpose, setBusinessPurpose] = useState(expense?.business_purpose ?? "");
  const [dealershipLocationId, setDealershipLocationId] = useState(
    expense?.dealership_location_id ?? defaultLocationId,
  );
  const [category, setCategory] = useState(expense?.category ?? "bmv_fees");
  const [amount, setAmount] = useState(expense?.amount ?? "");
  const [paymentMethod, setPaymentMethod] = useState(expense?.payment_method ?? "");
  const [vehicleId, setVehicleId] = useState(initialVehicle.id);
  const [vehicleLabel, setVehicleLabel] = useState(initialVehicle.label);
  const [vehicleVin, setVehicleVin] = useState(initialVehicle.vin);
  const initialCustomerId =
    expense?.linked_customer_id || expense?.customer_id || presetCustomer?.id || presetVehicle?.customer_id || "";
  const [customerId, setCustomerId] = useState(initialCustomerId);
  const [customerLabel, setCustomerLabel] = useState(
    expense?.customer_name || presetCustomer?.name || presetVehicle?.customer_name || "",
  );
  const [selectedVehicleCustomerId, setSelectedVehicleCustomerId] = useState<string | null>(
    initialCustomerId || null,
  );
  const [vinText, setVinText] = useState(expense?.vin_text ?? initialVehicle.vin);
  const [dealerId, setDealerId] = useState(expense?.dealer_id ?? "");
  const [dealerLabel, setDealerLabel] = useState(expense?.dealer_name ?? "");
  const [dealId, setDealId] = useState(expense?.deal_id ?? "");
  const [titleTransactionId, setTitleTransactionId] = useState(expense?.title_transaction_id ?? "");
  const [notes, setNotes] = useState(expense?.notes ?? "");
  const [receiptFiles, setReceiptFiles] = useState<File[]>([]);
  const [receiptInputKey, setReceiptInputKey] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanReview, setScanReview] = useState<{
    fields: { vendor: string | null; date: string | null; amount: string | null; category: string; description: string };
    confidence: number;
    warnings: string[];
    raw_text: string;
  } | null>(null);
  const [scanApplied, setScanApplied] = useState(false);

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);

  async function scanReceipt() {
    const file = receiptFiles[0];
    if (!file) {
      setScanError("Choose a receipt file first.");
      return;
    }
    setScanning(true);
    setScanError(null);
    setScanReview(null);
    setScanApplied(false);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/expenses/receipt-scan", { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as {
        fields?: { vendor: string | null; date: string | null; amount: string | null; category: string; description: string };
        confidence?: number;
        warnings?: string[];
        raw_text?: string;
        error?: string;
      };
      if (!response.ok || !data.fields) {
        setScanError(data.error ?? "The receipt could not be scanned. Enter the expense manually.");
        return;
      }
      setScanReview({
        fields: data.fields,
        confidence: Number(data.confidence ?? 0),
        warnings: data.warnings ?? [],
        raw_text: data.raw_text ?? "",
      });
    } catch {
      setScanError("Network error while scanning the receipt.");
    } finally {
      setScanning(false);
    }
  }

  function applyScanReview() {
    if (!scanReview) return;
    const fields = scanReview.fields;
    if (fields.date) setExpenseDate(fields.date);
    if (fields.amount) setAmount(fields.amount);
    if (fields.description) setDescription(fields.description);
    if (fields.category) setCategory(fields.category);
    if (fields.vendor) {
      setNotes((current) => (current.trim() ? (current.includes(fields.vendor!) ? current : `${current}\nVendor: ${fields.vendor}`) : `Vendor: ${fields.vendor}`));
    }
    setScanApplied(true);
  }

  function selectVehicle(option: VehicleOption | null) {
    setVehicleId(option?.id ?? "");
    setVehicleLabel(option?.label ?? "");
    setVehicleVin(option?.vin ?? "");
    setSelectedVehicleCustomerId(option?.customer_id ?? null);
    if (option) {
      setVinText(option.vin);
      if (!customerId && option.customer_id) {
        setCustomerId(option.customer_id);
        setCustomerLabel(option.customer_name ?? "");
      }
    }
  }

  function selectCustomer(customer: { id: string; name: string } | null) {
    const id = customer?.id ?? "";
    setCustomerId(id);
    setCustomerLabel(customer?.name ?? "");
    if (vehicleId && selectedVehicleCustomerId && id && selectedVehicleCustomerId !== id) {
      setVehicleId("");
      setVehicleLabel("");
      setVehicleVin("");
      setSelectedVehicleCustomerId(null);
    }
  }

  async function save(intent: "draft" | "submit") {
    if (createdId || readOnly) return;
    setSaving(true);
    setError(null);
    setFieldErrors({});
    setSaved(false);

    if (mode === "create" && receiptFiles.length > 0) {
      const problems = receiptFiles
        .map((file) => {
          const problem = receiptProblem(file);
          return problem ? `${file.name}: ${problem}` : "";
        })
        .filter(Boolean);
      if (problems.length > 0) {
        setError(`Receipt not accepted — ${problems.join(" | ")}`);
        setSaving(false);
        return;
      }
    }

    try {
      const payload = {
        expense_date: expenseDate,
        description,
        business_purpose: employeeMode ? businessPurpose : businessPurpose || null,
        category,
        amount,
        payment_method: paymentMethod || null,
        vehicle_id: showAssociations ? vehicleId || null : null,
        customer_id: showAssociations ? customerId || null : null,
        vin_text: showAssociations ? (vehicleId ? vehicleVin : vinText) : null,
        dealer_id: showAssociations ? dealerId || null : null,
        deal_id: showAssociations ? dealId || null : null,
        title_transaction_id: showAssociations ? titleTransactionId || null : null,
        dealership_location_id: dealershipLocationId || null,
        notes,
        ...(employeeMode ? { submission_action: intent } : {}),
      };
      const url = mode === "create" ? "/api/expenses" : `/api/expenses/${expense?.id}`;
      const response = await fetch(url, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        expense?: { id: string };
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        setError(data.error ?? "Unable to save the expense.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      if (mode === "create" && data.expense?.id) {
        const newId = data.expense.id;
        if (receiptFiles.length > 0) {
          const failed: string[] = [];
          for (const file of receiptFiles) {
            const form = new FormData();
            form.set("entityType", "expense");
            form.set("entityId", newId);
            form.set("category", "receipt");
            form.set("file", file);
            try {
              const upload = await fetch("/api/attachments", { method: "POST", body: form });
              const uploadData = (await upload.json().catch(() => ({}))) as { error?: string };
              if (!upload.ok) failed.push(`${file.name}: ${uploadData.error ?? "Upload failed."}`);
            } catch {
              failed.push(`${file.name}: Network error.`);
            }
          }
          if (failed.length > 0) {
            setCreatedId(newId);
            setError(
              `The expense was saved, but these receipts were not uploaded: ${failed.join(" | ")}. Open the expense to try again.`,
            );
            setSaving(false);
            return;
          }
        }
        if (onCreated) {
          onCreated(newId);
          return;
        }
        router.push(redirectTo || `/expenses/${newId}`);
        router.refresh();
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

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save("submit");
  }

  async function remove() {
    if (!expense) return;
    if (
      !window.confirm(
        "Delete this expense? Receipts stay on file for the audit trail and submitted weekly reports. This cannot be undone.",
      )
    ) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch(`/api/expenses/${expense.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to delete the expense.");
        return;
      }
      router.push("/expenses");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {error}
            {createdId ? (
              <>
                {" "}
                <Link href={`/expenses/${createdId}`} className="font-semibold underline">
                  Open saved expense
                </Link>
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      {saved ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCircleIcon className="h-4 w-4" /> Expense saved.
        </div>
      ) : null}

      <fieldset disabled={readOnly} className="space-y-5">
      <FormSection title="Expense Details">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="expense-date" className="label">Expense date</label>
          <input
            id="expense-date"
            type="date"
            className={`input ${fieldErrors.expense_date ? "input-error" : ""}`}
            value={expenseDate}
            onChange={(event) => setExpenseDate(event.target.value)}
            required
          />
          {fieldErrors.expense_date ? <p className="field-error">{fieldErrors.expense_date}</p> : null}
        </div>
        <div>
          <label htmlFor="expense-category" className="label">Category</label>
          <select
            id="expense-category"
            className={`input ${fieldErrors.category ? "input-error" : ""}`}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            {EXPENSE_CATEGORIES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="expense-description" className="label">Description</label>
          <input
            id="expense-description"
            className={`input ${fieldErrors.description ? "input-error" : ""}`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            required
          />
          {fieldErrors.description ? <p className="field-error">{fieldErrors.description}</p> : null}
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="expense-purpose" className="label">Business purpose</label>
          <textarea
            id="expense-purpose"
            className={`input min-h-[70px] ${fieldErrors.business_purpose ? "input-error" : ""}`}
            value={businessPurpose}
            onChange={(event) => setBusinessPurpose(event.target.value)}
            placeholder="Describe why this expense was necessary for the business"
            required={employeeMode}
          />
          {fieldErrors.business_purpose ? <p className="field-error">{fieldErrors.business_purpose}</p> : null}
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="expense-dealership" className="label">Associated dealership</label>
          {locations.length > 0 ? (
            <select
              id="expense-dealership"
              className={`input ${fieldErrors.dealership_location_id ? "input-error" : ""}`}
              value={dealershipLocationId}
              onChange={(event) => setDealershipLocationId(event.target.value)}
              required={employeeMode}
            >
              <option value="">{employeeMode ? "Select a dealership…" : "Auto from linked vehicle / customer"}</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          ) : (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
              {expense?.dealership_location || "No dealership available for your account."}
            </p>
          )}
          {fieldErrors.dealership_location_id ? <p className="field-error">{fieldErrors.dealership_location_id}</p> : null}
        </div>
        <div>
          <label htmlFor="expense-amount" className="label">Amount</label>
          <input
            id="expense-amount"
            className={`input ${fieldErrors.amount ? "input-error" : ""}`}
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="0.00"
            required
          />
          {fieldErrors.amount ? <p className="field-error">{fieldErrors.amount}</p> : null}
        </div>
        <div>
          <label htmlFor="expense-payment" className="label">Payment method</label>
          <select
            id="expense-payment"
            className="input"
            value={paymentMethod}
            onChange={(event) => setPaymentMethod(event.target.value)}
          >
            <option value="">—</option>
            {PAYMENT_METHODS.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        {showAssociations ? (
        <>
        <div className="sm:col-span-2">
          <label htmlFor="expense-customer" className="label">Related customer (optional)</label>
          <CustomerPicker
            id="expense-customer"
            value={customerId}
            initialLabel={customerLabel}
            onChange={(customer) => selectCustomer(customer ? { id: customer.id, name: customer.name } : null)}
            placeholder="Search customers…"
          />
          {fieldErrors.customer_id ? <p className="field-error">{fieldErrors.customer_id}</p> : null}
          {customerId ? (
            <p className="mt-1 text-xs text-slate-500">
              Related vehicle choices are filtered to {customerLabel || "the selected customer"}&apos;s vehicles.
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor="expense-vehicle" className="label">Related vehicle (optional)</label>
          <VehiclePicker
            id="expense-vehicle"
            value={vehicleId}
            initialLabel={vehicleLabel}
            initialSublabel={vehicleVin}
            onChange={selectVehicle}
            customerId={customerId || undefined}
            placeholder={customerId ? "Search customer vehicles…" : "Search vehicles…"}
          />
          {fieldErrors.vehicle_id ? <p className="field-error">{fieldErrors.vehicle_id}</p> : null}
        </div>
        <div>
          <label htmlFor="expense-vin" className="label">Related VIN (optional)</label>
          <input
            id="expense-vin"
            className={`input font-mono uppercase ${vehicleId ? "bg-slate-50" : ""}`}
            value={vehicleId ? vehicleVin : vinText}
            readOnly={Boolean(vehicleId)}
            onChange={(event) => setVinText(event.target.value.toUpperCase())}
            placeholder="Auto-filled when a vehicle is selected"
          />
          {vehicleId ? (
            <p className="mt-1 text-xs text-slate-500">
              Linked vehicle: <span className="font-semibold text-slate-700">{vehicleLabel}</span> · VIN{" "}
              <span className="font-mono">{vehicleVin}</span>
            </p>
          ) : null}
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="expense-dealer" className="label">Related dealer / vendor (optional)</label>
          <DealerPicker
            id="expense-dealer"
            value={dealerId}
            initialLabel={dealerLabel}
            onChange={(dealer) => {
              setDealerId(dealer?.id ?? "");
              setDealerLabel(dealer?.name ?? "");
            }}
          />
        </div>
        <div>
          <label htmlFor="expense-deal" className="label">Related deal number (optional)</label>
          <select id="expense-deal" className="input" value={dealId} onChange={(event) => setDealId(event.target.value)}>
            <option value="">—</option>
            {deals.map((deal) => (
              <option key={deal.id} value={deal.id}>{deal.label}</option>
            ))}
          </select>
          {fieldErrors.deal_id ? <p className="field-error">{fieldErrors.deal_id}</p> : null}
        </div>
        <div>
          <label htmlFor="expense-title-transaction" className="label">Related title transaction (optional)</label>
          <select id="expense-title-transaction" className="input" value={titleTransactionId} onChange={(event) => setTitleTransactionId(event.target.value)}>
            <option value="">—</option>
            {titleTransactions.map((tx) => (
              <option key={tx.id} value={tx.id}>{tx.label}</option>
            ))}
          </select>
          {fieldErrors.title_transaction_id ? <p className="field-error">{fieldErrors.title_transaction_id}</p> : null}
        </div>
        </>
        ) : null}
      </div>
      </FormSection>

      <FormSection title="Notes & Receipts">
      <div>
        <label htmlFor="expense-notes" className="label">Notes</label>
        <textarea
          id="expense-notes"
          className="input min-h-[80px]"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>

      {mode === "create" && !readOnly ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/60 p-3">
          <label htmlFor="expense-receipts" className="label">
            Receipts (optional)
          </label>
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
            <label className="btn-secondary cursor-pointer">
              Choose photos / files
              <input
                key={`files-${receiptInputKey}`}
                id="expense-receipts"
                type="file"
                multiple
                accept={RECEIPT_INPUT_ACCEPT}
                className="sr-only"
                style={{ width: 1, height: 1, maxWidth: 1 }}
                onChange={(event) => {
                  const picked = event.target.files ? Array.from(event.target.files) : [];
                  if (picked.length > 0) {
                    setReceiptFiles((current) => [...current, ...picked]);
                    setReceiptInputKey((key) => key + 1);
                  }
                }}
              />
            </label>
            <label className="btn-secondary cursor-pointer">
              Take photo
              <input
                key={`camera-${receiptInputKey}`}
                id="expense-receipt-camera"
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                style={{ width: 1, height: 1, maxWidth: 1 }}
                onChange={(event) => {
                  const picked = event.target.files ? Array.from(event.target.files) : [];
                  if (picked.length > 0) {
                    setReceiptFiles((current) => [...current, ...picked]);
                    setReceiptInputKey((key) => key + 1);
                  }
                }}
              />
            </label>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            JPG, JPEG, PNG, HEIC or PDF up to 25 MB each. Use your phone camera or photo library. You can add more
            receipts after saving.
          </p>
          {receiptFiles.length > 0 ? (
            <div className="mt-2 rounded-lg border border-slate-200 bg-white p-2">
              <p className="text-xs font-medium text-slate-700">
                {receiptFiles.length} receipt{receiptFiles.length === 1 ? "" : "s"} selected
              </p>
              <ul className="mt-1 space-y-1">
                {receiptFiles.map((file, index) => (
                  <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="min-w-0 break-all">{file.name}</span>
                    <button
                      type="button"
                      className="icon-button shrink-0 text-red-600"
                      aria-label={`Remove ${file.name}`}
                      onClick={() => {
                        setReceiptFiles((current) => current.filter((_, itemIndex) => itemIndex !== index));
                        setScanReview(null);
                        setScanApplied(false);
                      }}
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                <button type="button" className="btn-secondary btn-sm" onClick={() => void scanReceipt()} disabled={scanning} data-receipt-scan-button>
                  {scanning ? "Scanning receipt…" : "Scan receipt to prefill"}
                </button>
                <span className="text-xs text-slate-500">Reads the first selected receipt. Review the values before saving.</span>
              </div>
              {scanError ? (
                <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{scanError}</p>
              ) : null}
              {scanReview ? (
                <div className="mt-3 rounded-lg border border-brand-200 bg-brand-50/40 p-3" data-receipt-scan-review>
                  <p className="text-xs font-semibold uppercase tracking-wide text-brand-800">Review extracted receipt information</p>
                  <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
                    <div><dt className="text-slate-500">Vendor</dt><dd className="font-semibold text-slate-800">{scanReview.fields.vendor || "Not found"}</dd></div>
                    <div><dt className="text-slate-500">Date</dt><dd className="font-semibold text-slate-800">{scanReview.fields.date || "Not found"}</dd></div>
                    <div><dt className="text-slate-500">Total</dt><dd className="font-semibold text-slate-800">{scanReview.fields.amount ? `$${scanReview.fields.amount}` : "Not found"}</dd></div>
                    <div><dt className="text-slate-500">Suggested category</dt><dd className="font-semibold text-slate-800">{scanReview.fields.category}</dd></div>
                    <div className="col-span-2"><dt className="text-slate-500">Description</dt><dd className="font-semibold text-slate-800">{scanReview.fields.description}</dd></div>
                  </dl>
                  <p className="mt-2 text-[11px] text-slate-500">OCR confidence: {scanReview.confidence}%. Check these values against the receipt before you save.</p>
                  {scanReview.warnings.length > 0 ? (
                    <ul className="mt-1 list-disc pl-4 text-[11px] text-amber-800">
                      {scanReview.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                    </ul>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button type="button" className="btn-primary btn-sm" onClick={applyScanReview} data-receipt-scan-apply>Apply extracted values</button>
                    <button type="button" className="btn-secondary btn-sm" onClick={() => { setScanReview(null); setScanApplied(false); }}>Discard</button>
                    {scanApplied ? <span className="text-xs font-semibold text-emerald-700">Applied. Review the fields above, then save the expense.</span> : null}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      </FormSection>

      </fieldset>

      {!readOnly ? (
        <FormActions className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
          {employeeMode && mode === "create" ? (
            <>
              <button
                type="button"
                className="btn-secondary w-full"
                onClick={() => void save("draft")}
                disabled={saving || Boolean(createdId)}
              >
                {saving ? "Saving…" : "Save Draft"}
              </button>
              <button type="submit" className="btn-primary w-full" disabled={saving || Boolean(createdId)}>
                {saving ? "Saving…" : "Submit Expense"}
              </button>
            </>
          ) : employeeMode && mode === "edit" && expense?.status === "draft" ? (
            <>
              <button
                type="button"
                className="btn-secondary w-full"
                onClick={() => void save("draft")}
                disabled={saving || Boolean(createdId)}
              >
                {saving ? "Saving…" : "Save Draft"}
              </button>
              <button type="submit" className="btn-primary w-full" disabled={saving || Boolean(createdId)}>
                {saving ? "Saving…" : "Submit Expense"}
              </button>
            </>
          ) : (
            <button type="submit" className="btn-primary w-full" disabled={saving || Boolean(createdId)}>
              {saving ? "Saving…" : mode === "create" ? "Save Expense" : "Save Changes"}
            </button>
          )}
          {mode === "edit" && canDelete ? (
            <button type="button" className="btn-danger w-full" onClick={remove} disabled={deleting || saving}>
              <TrashIcon className="h-4 w-4" />
              {deleting ? "Deleting…" : "Delete Expense"}
            </button>
          ) : null}
        </FormActions>
      ) : null}
    </form>
  );
}
