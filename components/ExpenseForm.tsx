"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertIcon } from "./Icons";
import { ConfirmDialog } from "./ConfirmDialog";
import { CustomerPicker } from "./CustomerPicker";
import { DealPicker } from "./DealPicker";
import { TotalLossPicker } from "./TotalLossPicker";
import { VehiclePicker, type PickedVehicle } from "./VehiclePicker";
import { LocationPicker, type LocationOption } from "./LocationPicker";
import type { Customer, CustomerDeal, CustomerVehicle } from "@/lib/customers";
import type { TotalLossCase } from "@/lib/total-loss";
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  REIMBURSEMENT_STATUSES,
} from "@/lib/constants";
import type { Expense } from "@/lib/expenses";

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
    customer_id: initial?.customer_id ?? "",
    deal_id: initial?.deal_id ?? "",
    total_loss_case_id: initial?.total_loss_case_id ?? "",
    location_id: initial?.location_id ?? "",
    reimbursement_status: initial?.reimbursement_status ?? "not_requested",
    reimbursement_date: initial?.reimbursement_date?.slice(0, 10) ?? "",
    notes: initial?.notes ?? "",
    vin_text: initial?.vin_text ?? "",
  });
  const [vehicles, setVehicles] = useState<PickedVehicle[]>(initial?.vehicles ?? []);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerVehicles, setCustomerVehicles] = useState<CustomerVehicle[]>([]);
  const [customerDeals, setCustomerDeals] = useState<CustomerDeal[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!values.customer_id) {
      setSelectedCustomer(null);
      setCustomerVehicles([]);
      setCustomerDeals([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/customers/${values.customer_id}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { customer?: Customer; vehicles?: CustomerVehicle[]; deals?: CustomerDeal[] } | null) => {
        if (cancelled) return;
        if (payload?.customer) setSelectedCustomer(payload.customer);
        setCustomerVehicles(payload?.vehicles ?? []);
        setCustomerDeals(payload?.deals ?? []);
      })
      .catch(() => {
        if (!cancelled) {
          setCustomerVehicles([]);
          setCustomerDeals([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [values.customer_id]);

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

          <div className="sm:col-span-2 lg:col-span-3">
            <CustomerPicker
              value={values.customer_id}
              onChange={(customerId, customer: Customer | null) => {
                setSelectedCustomer(customer);
                setValues((current) => ({
                  ...current,
                  customer_id: customerId,
                  customer_name: customer
                    ? `${customer.first_name} ${customer.last_name}`.trim()
                    : current.customer_name,
                  // A deal or total-loss case belongs to the customer selected
                  // here; clear them rather than saving a mismatched link.
                  deal_id: current.customer_id === customerId ? current.deal_id : "",
                  total_loss_case_id: current.customer_id === customerId ? current.total_loss_case_id : "",
                }));
              }}
              error={errors.customer_id}
              helpText="Optional. General dealership expenses can stay unlinked. Selecting a customer shows their vehicles and deals below."
            />
            {values.customer_id ? (
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Vehicles for this customer
                </p>
                {customerVehicles.length === 0 ? (
                  <p className="mt-1 text-xs text-slate-500">No vehicles are linked to this customer yet.</p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {customerVehicles.map((vehicle) => {
                      const added = vehicles.some((entry) => entry.id === vehicle.id);
                      return (
                        <button
                          key={vehicle.id}
                          type="button"
                          disabled={added}
                          onClick={() =>
                            setVehicles((current) => [
                              ...current,
                              {
                                id: vehicle.id,
                                vin: vehicle.vin,
                                year: vehicle.year,
                                make: vehicle.make,
                                model: vehicle.model,
                                customer_name: vehicle.customer_name,
                              },
                            ])
                          }
                          className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
                            added
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : "border-slate-300 bg-white text-slate-700 hover:border-brand-300 hover:text-brand-700"
                          }`}
                        >
                          {added ? "Added · " : "Add · "}
                          <span className="font-mono">{vehicle.vin}</span> · {vehicle.year} {vehicle.make} {vehicle.model}
                        </button>
                      );
                    })}
                  </div>
                )}
                {customerDeals.length > 0 ? (
                  <div className="mt-3 border-t border-slate-200 pt-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deals for this customer</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {customerDeals.map((deal) => (
                        <button
                          key={deal.id}
                          type="button"
                          onClick={() => update("deal_id", deal.id)}
                          className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
                            values.deal_id === deal.id
                              ? "border-brand-300 bg-brand-50 text-brand-700"
                              : "border-slate-300 bg-white text-slate-700 hover:border-brand-300 hover:text-brand-700"
                          }`}
                        >
                          Deal {deal.deal_number}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div>
            <DealPicker
              key={values.customer_id}
              value={values.deal_id}
              customerId={values.customer_id}
              onChange={(dealId, deal: CustomerDeal | null) => {
                setValues((current) => ({
                  ...current,
                  deal_id: dealId,
                  customer_id: current.customer_id || deal?.customer_id || "",
                }));
              }}
              error={errors.deal_id}
            />
          </div>

          <div>
            <TotalLossPicker
              value={values.total_loss_case_id}
              onChange={(caseId, totalLossCase: TotalLossCase | null) => {
                setValues((current) => ({
                  ...current,
                  total_loss_case_id: caseId,
                  customer_id: current.customer_id || totalLossCase?.customer_id || "",
                  deal_id: current.deal_id || totalLossCase?.deal_id || "",
                }));
              }}
              error={errors.total_loss_case_id}
            />
          </div>

          <div>
            <label htmlFor="customer_name" className="label">
              Customer Name (legacy) <span className="text-slate-400">(optional)</span>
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
            <LocationPicker
              id="location_id"
              value={values.location_id}
              onChange={(locationId) => update("location_id", locationId)}
              options={locations.filter((location) => location.active || location.id === values.location_id)}
              allowEmpty
              emptyLabel="No location"
              error={errors.location_id}
            />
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
            <VehiclePicker
              selected={vehicles}
              onChange={setVehicles}
              locations={locations}
              defaultLocationId={values.location_id}
              customer={
                selectedCustomer
                  ? {
                      id: selectedCustomer.id,
                      name: `${selectedCustomer.first_name} ${selectedCustomer.last_name}`.trim(),
                      phone: selectedCustomer.phone,
                      email: selectedCustomer.email,
                      state: selectedCustomer.state,
                    }
                  : null
              }
            />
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
