"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertIcon } from "./Icons";
import { CustomerPicker } from "./CustomerPicker";

function todayValue(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function RecordVehicleSale({ vehicleId }: { vehicleId: string }) {
  const router = useRouter();
  const [customerId, setCustomerId] = useState("");
  const [saleDate, setSaleDate] = useState(todayValue);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setErrors({});

    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/sales`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customer_id: customerId, sale_date: saleDate }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };

      if (!response.ok) {
        setErrors(payload.fields ?? {});
        setFormError(payload.error ?? "Unable to record the sale.");
        return;
      }

      setCustomerId("");
      setSaleDate(todayValue());
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        Record a sale
      </h3>
      <p className="mt-1 text-xs text-slate-500">
        Only recording a sale changes the current owner. The prior owner moves to the history with an
        end date.
      </p>

      {formError ? (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formError}</span>
        </div>
      ) : null}

      <div className="mt-3 grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <CustomerPicker
          value={customerId}
          onChange={(next) => {
            setCustomerId(next);
            setFormError(null);
            setErrors((current) => {
              if (!current.customer_id) return current;
              const next = { ...current };
              delete next.customer_id;
              return next;
            });
          }}
          label="Buyer"
          required
          error={errors.customer_id}
        />
        <div>
          <label htmlFor="record_sale_date" className="label">
            Sale Date <span className="text-red-500">*</span>
          </label>
          <input
            id="record_sale_date"
            type="date"
            className={`input ${errors.sale_date ? "input-error" : ""}`}
            value={saleDate}
            onChange={(event) => setSaleDate(event.target.value)}
          />
          {errors.sale_date ? <p className="field-error">{errors.sale_date}</p> : null}
        </div>
        <button type="submit" className="btn-primary justify-center" disabled={saving}>
          {saving ? "Recording…" : "Record Sale"}
        </button>
      </div>
    </form>
  );
}
