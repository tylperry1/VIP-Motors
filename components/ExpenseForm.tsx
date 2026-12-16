"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon, TrashIcon } from "./Icons";
import { DealerPicker } from "./DealerPicker";
import { VehiclePicker, type VehicleOption } from "./VehiclePicker";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "@/lib/constants";
import { todayIso } from "@/lib/format";
import type { Expense } from "@/lib/expenses";

export function ExpenseForm({
  mode,
  expense,
  canDelete = false,
}: {
  mode: "create" | "edit";
  expense?: Expense;
  canDelete?: boolean;
}) {
  const router = useRouter();
  const [expenseDate, setExpenseDate] = useState(expense?.expense_date ?? todayIso());
  const [description, setDescription] = useState(expense?.description ?? "");
  const [category, setCategory] = useState(expense?.category ?? "bmv_fees");
  const [amount, setAmount] = useState(expense?.amount ?? "");
  const [paymentMethod, setPaymentMethod] = useState(expense?.payment_method ?? "");
  const [vehicleId, setVehicleId] = useState(expense?.vehicle_id ?? "");
  const [vehicleLabel, setVehicleLabel] = useState(expense?.vehicle_label ?? "");
  const [vehicleVin, setVehicleVin] = useState(expense?.vehicle_vin ?? "");
  const [vinText, setVinText] = useState(expense?.vin_text ?? "");
  const [dealerId, setDealerId] = useState(expense?.dealer_id ?? "");
  const [dealerLabel, setDealerLabel] = useState(expense?.dealer_name ?? "");
  const [notes, setNotes] = useState(expense?.notes ?? "");

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  function selectVehicle(option: VehicleOption | null) {
    setVehicleId(option?.id ?? "");
    setVehicleLabel(option?.label ?? "");
    setVehicleVin(option?.vin ?? "");
    if (option && !vinText) setVinText(option.vin);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    setSaved(false);
    try {
      const payload = {
        expense_date: expenseDate,
        description,
        category,
        amount,
        payment_method: paymentMethod,
        vehicle_id: vehicleId || null,
        vin_text: vinText,
        dealer_id: dealerId || null,
        notes,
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
        router.push(`/expenses/${data.expense.id}`);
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

  async function remove() {
    if (!expense) return;
    if (
      !window.confirm(
        "Delete this expense and its receipts? This is recorded in the audit trail and cannot be undone.",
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
          <span>{error}</span>
        </div>
      ) : null}
      {saved ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCircleIcon className="h-4 w-4" /> Expense saved.
        </div>
      ) : null}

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
        <div>
          <label htmlFor="expense-vehicle" className="label">Related vehicle (optional)</label>
          <VehiclePicker
            value={vehicleId}
            initialLabel={vehicleLabel}
            initialSublabel={vehicleVin}
            onChange={selectVehicle}
          />
        </div>
        <div>
          <label htmlFor="expense-vin" className="label">Related VIN (optional)</label>
          <input
            id="expense-vin"
            className="input font-mono uppercase"
            value={vinText}
            onChange={(event) => setVinText(event.target.value.toUpperCase())}
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="expense-dealer" className="label">Related dealer (optional)</label>
          <DealerPicker
            value={dealerId}
            initialLabel={dealerLabel}
            onChange={(dealer) => {
              setDealerId(dealer?.id ?? "");
              setDealerLabel(dealer?.name ?? "");
            }}
          />
        </div>
      </div>

      <div>
        <label htmlFor="expense-notes" className="label">Notes</label>
        <textarea
          id="expense-notes"
          className="input min-h-[80px]"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? "Saving…" : mode === "create" ? "Save Expense" : "Save Changes"}
        </button>
        {mode === "edit" && canDelete ? (
          <button type="button" className="btn-danger" onClick={remove} disabled={deleting || saving}>
            <TrashIcon className="h-4 w-4" />
            {deleting ? "Deleting…" : "Delete Expense"}
          </button>
        ) : null}
      </div>
    </form>
  );
}
