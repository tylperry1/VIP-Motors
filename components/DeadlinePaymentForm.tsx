"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, ReceiptIcon, XIcon } from "./Icons";
import { DEADLINE_PAYMENT_STATUSES, PAYMENT_METHODS } from "@/lib/constants";
import { formatMoney, todayIso } from "@/lib/format";

export function DeadlinePaymentForm({
  transferId,
  paymentStatus,
  amountDue,
  amountReceived,
  dateReceived,
  paymentMethod,
  paymentNotes,
}: {
  transferId: string;
  paymentStatus: string;
  amountDue: number;
  amountReceived: number;
  dateReceived: string | null;
  paymentMethod: string | null;
  paymentNotes: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(paymentStatus || "not_due");
  const [due, setDue] = useState(String(Number(amountDue ?? 0)));
  const [received, setReceived] = useState(String(Number(amountReceived ?? 0)));
  const [receivedDate, setReceivedDate] = useState(dateReceived ?? todayIso());
  const [method, setMethod] = useState(paymentMethod ?? "");
  const [notes, setNotes] = useState(paymentNotes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const remaining = Math.max(0, (Number(due) || 0) - (Number(received) || 0));

  function openForm() {
    setStatus(paymentStatus || "not_due");
    setDue(String(Number(amountDue ?? 0)));
    setReceived(String(Number(amountReceived ?? 0)));
    setReceivedDate(dateReceived ?? todayIso());
    setMethod(paymentMethod ?? "");
    setNotes(paymentNotes ?? "");
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const response = await fetch(`/api/transfers/${transferId}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payment_status: status,
          amount_due: due === "" ? 0 : Number(due),
          amount_received: received === "" ? 0 : Number(received),
          date_received: receivedDate,
          payment_method: method,
          payment_notes: notes,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
      if (!response.ok) {
        setError(data.error ?? "Unable to save the payment update.");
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
        <ReceiptIcon className="h-4 w-4" /> Update payment
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close payment update"
            className="absolute inset-0 cursor-default"
            onClick={() => {
              if (!saving) setOpen(false);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Update payment"
            className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Update payment</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Payment stays separate from title completion status. An unpaid balance does not automatically make a
                  title overdue.
                </p>
              </div>
              <button
                type="button"
                className="icon-button shrink-0"
                aria-label="Close"
                onClick={() => setOpen(false)}
                disabled={saving}
              >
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
                <label htmlFor={`payment-status-${transferId}`} className="label">
                  Payment status
                </label>
                <select
                  id={`payment-status-${transferId}`}
                  className={`input ${fieldErrors.payment_status ? "input-error" : ""}`}
                  value={status}
                  onChange={(event) => setStatus(event.target.value)}
                >
                  {DEADLINE_PAYMENT_STATUSES.items.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
                {fieldErrors.payment_status ? <p className="field-error">{fieldErrors.payment_status}</p> : null}
              </div>

              <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
                <div>
                  <label htmlFor={`payment-due-${transferId}`} className="label">
                    Amount due
                  </label>
                  <input
                    id={`payment-due-${transferId}`}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    className={`input ${fieldErrors.amount_due ? "input-error" : ""}`}
                    value={due}
                    onChange={(event) => setDue(event.target.value)}
                  />
                  {fieldErrors.amount_due ? <p className="field-error">{fieldErrors.amount_due}</p> : null}
                </div>
                <div>
                  <label htmlFor={`payment-received-${transferId}`} className="label">
                    Amount received
                  </label>
                  <input
                    id={`payment-received-${transferId}`}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    className={`input ${fieldErrors.amount_received ? "input-error" : ""}`}
                    value={received}
                    onChange={(event) => setReceived(event.target.value)}
                  />
                  {fieldErrors.amount_received ? <p className="field-error">{fieldErrors.amount_received}</p> : null}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <span className="text-slate-500">Remaining balance: </span>
                <span className="font-bold text-slate-900">{formatMoney(remaining)}</span>
              </div>

              <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
                <div>
                  <label htmlFor={`payment-date-${transferId}`} className="label">
                    Date received
                  </label>
                  <input
                    id={`payment-date-${transferId}`}
                    type="date"
                    className={`input ${fieldErrors.date_received ? "input-error" : ""}`}
                    value={receivedDate}
                    onChange={(event) => setReceivedDate(event.target.value)}
                  />
                  {fieldErrors.date_received ? <p className="field-error">{fieldErrors.date_received}</p> : null}
                </div>
                <div>
                  <label htmlFor={`payment-method-${transferId}`} className="label">
                    Payment method
                  </label>
                  <select
                    id={`payment-method-${transferId}`}
                    className={`input ${fieldErrors.payment_method ? "input-error" : ""}`}
                    value={method}
                    onChange={(event) => setMethod(event.target.value)}
                  >
                    <option value="">—</option>
                    {PAYMENT_METHODS.items.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.payment_method ? <p className="field-error">{fieldErrors.payment_method}</p> : null}
                </div>
              </div>

              <div>
                <label htmlFor={`payment-notes-${transferId}`} className="label">
                  Payment notes
                </label>
                <textarea
                  id={`payment-notes-${transferId}`}
                  className={`input min-h-[80px] ${fieldErrors.payment_notes ? "input-error" : ""}`}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  maxLength={2000}
                />
                {fieldErrors.payment_notes ? <p className="field-error">{fieldErrors.payment_notes}</p> : null}
              </div>

              <div className="flex flex-col-reverse gap-2 min-[420px]:flex-row min-[420px]:justify-end">
                <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={() => setOpen(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary w-full min-[420px]:w-auto" disabled={saving}>
                  {saving ? "Saving…" : "Save payment"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
