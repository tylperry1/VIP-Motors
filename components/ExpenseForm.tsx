"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertIcon } from "./Icons";
import { ConfirmDialog } from "./ConfirmDialog";
import { VehiclePicker, type PickedVehicle } from "./VehiclePicker";
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  REIMBURSEMENT_STATUSES,
} from "@/lib/constants";
import type { Expense } from "@/lib/expenses";

export type LocationOption = { id: string; location_name: string; active: boolean };

type Props = {
  mode: "create" | "edit";
  expenseId?: string;
  locations: LocationOption[];
  initial?: Expense | null;
};

const today = () => new Date().toISOString().slice(0, 10);

export function ExpenseForm({ mode, expenseId, locations, initial }: Props) {
  const router = useRouter();
  const [values, setValues] = useState({
    expense_date: initial?.expense_date?.slice(0, 10) ?? today(),
    description: initial?.description ?? "",
    category: initial?.category ?? "bmv_fees",
    amount: initial?.amount ?? "",
    payment_method: initial?.payment_method ?? "",
    customer_name: initial?.customer_name ?? "",
    location_id: initial?.location_id ?? "",
    reimbursement_status: initial?.reimbursement_status ?? "not_requested",
    reimbursement_date: initial?.reimbursement_date?.slice(0, 10) ?? "",
    notes: initial?.notes ?? "",
    vin_text: initial?.vin_text ?? "",
  });
  const [vehicles, setVehicles] = useState<PickedVehicle[]>(initial?.vehicles ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  function update(key: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setErrors({});
    setSaved(false);

    try {
      const response = await fetch(mode === "create" ? "/api/expenses" : `/api/expenses/${expenseId}`, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, vehicle_ids: vehicles.map((vehicle) => vehicle.id) }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        expense?: { id: string };
      };
      if (!response.ok) {
        setErrors(payload.fields ?? {});
        setFormError(payload.error ?? "Unable to save the expense.");
        return;
      }
      if (mode === "create") {
        router.push(`/expenses/${payload.expense?.id ?? ""}`);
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

  async function confirmDelete() {
    if (!expenseId) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/expenses/${expenseId}`, { method: "DELETE" });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setFormError(payload.error ?? "Unable to delete the expense.");
        setDeleteOpen(false);
        return;
      }
      router.push("/expenses");
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
      setDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="mt-6">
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
          <div>
            <label htmlFor="expense_date" className="label">
              Expense Date <span className="text-red-500">*</span>
            </label>
            <input
              id="expense_date"
              type="date"
              className={`input ${errors.expense_date ? "input-error" : ""}`}
              value={values.expense_date}
              onChange={(event) => update("expense_date", event.target.value)}
            />
            {errors.expense_date ? <p className="field-error">{errors.expense_date}</p> : null}
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="description" className="label">
              Description <span className="text-red-500">*</span>
            </label>
            <input
              id="description"
              className={`input ${errors.description ? "input-error" : ""}`}
              value={values.description}
              onChange={(event) => update("description", event.target.value)}
              placeholder="What was purchased?"
            />
            {errors.description ? <p className="field-error">{errors.description}</p> : null}
          </div>

          <div>
            <label htmlFor="category" className="label">
              Expense Category <span className="text-red-500">*</span>
            </label>
            <select
              id="category"
              className={`input ${errors.category ? "input-error" : ""}`}
              value={values.category}
              onChange={(event) => update("category", event.target.value)}
            >
              {EXPENSE_CATEGORIES.map((category) => (
                <option key={category.value} value={category.value}>
                  {category.label}
                </option>
              ))}
            </select>
            {errors.category ? <p className="field-error">{errors.category}</p> : null}
          </div>

          <div>
            <label htmlFor="amount" className="label">
              Amount <span className="text-red-500">*</span>
            </label>
            <input
              id="amount"
              inputMode="decimal"
              className={`input ${errors.amount ? "input-error" : ""}`}
              value={values.amount}
              onChange={(event) => update("amount", event.target.value)}
              placeholder="0.00"
            />
            {errors.amount ? <p className="field-error">{errors.amount}</p> : null}
          </div>

          <div>
            <label htmlFor="payment_method" className="label">
              Payment Method
            </label>
            <select
              id="payment_method"
              className={`input ${errors.payment_method ? "input-error" : ""}`}
              value={values.payment_method}
              onChange={(event) => update("payment_method", event.target.value)}
            >
              <option value="">Select payment method</option>
              {PAYMENT_METHODS.map((method) => (
                <option key={method.value} value={method.value}>
                  {method.label}
                </option>
              ))}
            </select>
            {errors.payment_method ? <p className="field-error">{errors.payment_method}</p> : null}
          </div>

          <div>
            <label htmlFor="customer_name" className="label">
              Associated Customer <span className="text-slate-400">(optional)</span>
            </label>
            <input
              id="customer_name"
              className={`input ${errors.customer_name ? "input-error" : ""}`}
              value={values.customer_name}
              onChange={(event) => update("customer_name", event.target.value)}
              placeholder="Customer name"
            />
            {errors.customer_name ? <p className="field-error">{errors.customer_name}</p> : null}
          </div>

          <div>
            <label htmlFor="location_id" className="label">
              Dealership Location
            </label>
            <select
              id="location_id"
              className={`input ${errors.location_id ? "input-error" : ""}`}
              value={values.location_id}
              onChange={(event) => update("location_id", event.target.value)}
            >
              <option value="">No location</option>
              {locations
                .filter((location) => location.active || location.id === values.location_id)
                .map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.location_name}
                    {location.active ? "" : " (inactive)"}
                  </option>
                ))}
            </select>
            {errors.location_id ? <p className="field-error">{errors.location_id}</p> : null}
          </div>

          <div>
            <label htmlFor="reimbursement_status" className="label">
              Reimbursement Status
            </label>
            <select
              id="reimbursement_status"
              className={`input ${errors.reimbursement_status ? "input-error" : ""}`}
              value={values.reimbursement_status}
              onChange={(event) => update("reimbursement_status", event.target.value)}
            >
              {REIMBURSEMENT_STATUSES.map((status) => (
                <option key={status.value} value={status.value}>
                  {status.label}
                </option>
              ))}
            </select>
            {errors.reimbursement_status ? <p className="field-error">{errors.reimbursement_status}</p> : null}
          </div>

          <div>
            <label htmlFor="reimbursement_date" className="label">
              Reimbursement Date
            </label>
            <input
              id="reimbursement_date"
              type="date"
              className={`input ${errors.reimbursement_date ? "input-error" : ""}`}
              value={values.reimbursement_date}
              onChange={(event) => update("reimbursement_date", event.target.value)}
            />
            {errors.reimbursement_date ? <p className="field-error">{errors.reimbursement_date}</p> : null}
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <VehiclePicker selected={vehicles} onChange={setVehicles} />
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <label htmlFor="notes" className="label">
              Notes
            </label>
            <textarea
              id="notes"
              rows={4}
              className={`input ${errors.notes ? "input-error" : ""}`}
              value={values.notes}
              onChange={(event) => update("notes", event.target.value)}
              placeholder="Add any notes…"
            />
            {errors.notes ? <p className="field-error">{errors.notes}</p> : null}
          </div>
        </div>

        {mode === "edit" ? (
          <p className="mt-4 text-xs text-slate-500">
            Upload or replace the receipt below the form. Uploading a receipt does not mark the expense reimbursed.
          </p>
        ) : null}
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          {mode === "edit" ? (
            <button type="button" className="btn-danger" onClick={() => setDeleteOpen(true)} disabled={deleting}>
              Delete Expense
            </button>
          ) : null}
        </div>
        <div className="flex flex-col-reverse gap-3 sm:flex-row">
          {saved ? <span className="self-center text-xs font-medium text-emerald-700">Saved.</span> : null}
          <button type="button" className="btn-secondary" onClick={() => router.push("/expenses")} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? "Saving…" : mode === "create" ? "Save Expense" : "Save Changes"}
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title="Delete expense?"
        description="This permanently deletes the expense, its receipt attachments and its VIN links. This cannot be undone."
        confirmLabel="Delete Expense"
        busy={deleting}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={confirmDelete}
      />
    </form>
  );
}
