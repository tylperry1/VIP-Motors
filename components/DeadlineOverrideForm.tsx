"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, PencilIcon, XIcon } from "./Icons";

const FIELD_OPTIONS = [
  { value: "purchase_date", label: "Purchase date" },
  { value: "tag_expiration_date", label: "Temporary tag expiration date" },
  { value: "target_completion_date", label: "Target completion date" },
  { value: "safety_buffer_days", label: "Safety buffer (days)" },
];

export function DeadlineOverrideForm({
  transferId,
  purchaseDate,
  tagExpirationDate,
  targetCompletionDate,
  effectiveSafetyBufferDays,
}: {
  transferId: string;
  purchaseDate: string | null;
  tagExpirationDate: string | null;
  targetCompletionDate: string | null;
  effectiveSafetyBufferDays: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [field, setField] = useState("tag_expiration_date");
  const [newValue, setNewValue] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function defaultFor(nextField: string): string {
    if (nextField === "purchase_date") return purchaseDate ?? "";
    if (nextField === "tag_expiration_date") return tagExpirationDate ?? "";
    if (nextField === "target_completion_date") return targetCompletionDate ?? "";
    return String(effectiveSafetyBufferDays ?? 7);
  }

  function openForm() {
    setField("tag_expiration_date");
    setNewValue(tagExpirationDate ?? "");
    setReason("");
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  function changeField(next: string) {
    setField(next);
    setNewValue(defaultFor(next));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const response = await fetch(`/api/transfers/${transferId}/overrides`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          field,
          new_value: field === "safety_buffer_days" ? Number(newValue) : newValue,
          reason,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
      if (!response.ok) {
        setError(data.error ?? "Unable to save the override.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button type="button" onClick={openForm} className="btn-secondary min-h-[44px] w-full text-sm sm:w-auto">
        <PencilIcon className="h-4 w-4" /> Override deadline
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close deadline override"
            className="absolute inset-0 cursor-default"
            onClick={() => {
              if (!saving) setOpen(false);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Override deadline"
            className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Override deadline</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Every override requires an explanation. The original calculated value and previous value stay in the
                  history. Historical calculations are never silently overwritten.
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" aria-label="Close" onClick={() => setOpen(false)} disabled={saving}>
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
              {error ? (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
                  <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}
              <div>
                <label htmlFor={`override-field-${transferId}`} className="label">
                  Field to override
                </label>
                <select
                  id={`override-field-${transferId}`}
                  className={`input ${fieldErrors.field ? "input-error" : ""}`}
                  value={field}
                  onChange={(event) => changeField(event.target.value)}
                >
                  {FIELD_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {fieldErrors.field ? <p className="field-error">{fieldErrors.field}</p> : null}
              </div>
              <div>
                <label htmlFor={`override-value-${transferId}`} className="label">
                  New value
                </label>
                {field === "safety_buffer_days" ? (
                  <input
                    id={`override-value-${transferId}`}
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max="90"
                    step="1"
                    className={`input ${fieldErrors.new_value ? "input-error" : ""}`}
                    value={newValue}
                    onChange={(event) => setNewValue(event.target.value)}
                    required
                  />
                ) : (
                  <input
                    id={`override-value-${transferId}`}
                    type="date"
                    className={`input ${fieldErrors.new_value ? "input-error" : ""}`}
                    value={newValue}
                    onChange={(event) => setNewValue(event.target.value)}
                    required
                  />
                )}
                {fieldErrors.new_value ? <p className="field-error">{fieldErrors.new_value}</p> : null}
              </div>
              <div>
                <label htmlFor={`override-reason-${transferId}`} className="label">
                  Explanation (required)
                </label>
                <textarea
                  id={`override-reason-${transferId}`}
                  className={`input min-h-[92px] ${fieldErrors.reason ? "input-error" : ""}`}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  required
                  maxLength={2000}
                  placeholder="Example: Corrected purchase date from signed buyer's order"
                />
                {fieldErrors.reason ? <p className="field-error">{fieldErrors.reason}</p> : null}
              </div>
              <div className="flex flex-col-reverse gap-2 min-[420px]:flex-row min-[420px]:justify-end">
                <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={() => setOpen(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary w-full min-[420px]:w-auto" disabled={saving}>
                  {saving ? "Saving…" : "Save override"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
