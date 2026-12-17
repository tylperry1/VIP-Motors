"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PlusCircleIcon, XIcon } from "./Icons";
import { EARNINGS_PAYMENT_METHODS } from "@/lib/constants";

type EmployeeOption = { id: string; name: string };

function mondayOfDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return "";
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

function addDaysIso(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function RecordPaymentButton({
  employees,
  defaultUserId,
  defaultWeekStart,
  today,
  className = "",
  label = "+ Record Payment Received",
}: {
  employees: EmployeeOption[];
  defaultUserId?: string;
  defaultWeekStart?: string;
  today: string;
  className?: string;
  label?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const initialUser =
    defaultUserId && employees.some((employee) => employee.id === defaultUserId)
      ? defaultUserId
      : employees[0]?.id ?? "";
  const initialWeek = defaultWeekStart || mondayOfDate(today);
  const [userId, setUserId] = useState(initialUser);
  const [amount, setAmount] = useState("");
  const [dateReceived, setDateReceived] = useState(today);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [weekDate, setWeekDate] = useState(initialWeek);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const resolvedWeek = mondayOfDate(weekDate) || initialWeek;

  function openModal() {
    setUserId(initialUser);
    setAmount("");
    setDateReceived(today);
    setPaymentMethod("cash");
    setWeekDate(initialWeek);
    setReference("");
    setNotes("");
    setProofFile(null);
    setError(null);
    setSavedNotice(null);
    setSaved(false);
    setOpen(true);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting || saved) return;
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/earnings/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          amount,
          date_received: dateReceived,
          payment_method: paymentMethod,
          week_start: resolvedWeek,
          reference_number: reference,
          notes,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        payment?: { id: string; payment_number?: string };
      };
      if (!response.ok || !payload.payment) {
        const fieldMessage = payload.fields ? Object.values(payload.fields)[0] : undefined;
        throw new Error(fieldMessage || payload.error || "Could not record the payment.");
      }
      setSaved(true);
      if (proofFile) {
        const form = new FormData();
        form.set("entityType", "payment");
        form.set("entityId", payload.payment.id);
        form.set("category", "payment_proof");
        form.set("file", proofFile);
        const upload = await fetch("/api/attachments", { method: "POST", body: form });
        if (!upload.ok) {
          const uploadPayload = (await upload.json().catch(() => ({}))) as { error?: string };
          setSavedNotice(
            `Payment ${payload.payment.payment_number ?? ""} was saved, but the proof file could not be uploaded: ${
              uploadPayload.error ?? "upload failed"
            }. You can attach a proof file later from the payment card in Payment History.`,
          );
          router.refresh();
          return;
        }
      }
      router.refresh();
      setOpen(false);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not record the payment.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        disabled={employees.length === 0}
        className={`btn-primary w-full sm:w-auto ${className}`}
      >
        <PlusCircleIcon className="h-5 w-5" />
        {label}
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close record payment form"
            className="absolute inset-0 cursor-default"
            onClick={() => {
              if (!submitting) setOpen(false);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-payment-title"
            className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-xl sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="record-payment-title" className="text-lg font-bold text-slate-900">
                  Record Payment Received
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Saved as a permanent payment record. Partial payments do not mark a week paid.
                </p>
              </div>
              <button
                type="button"
                className="icon-button shrink-0"
                aria-label="Close"
                onClick={() => setOpen(false)}
                disabled={submitting}
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            {savedNotice ? (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                {savedNotice}
                <div className="mt-3">
                  <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={submit} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="payment-employee" className="label">
                    Employee
                  </label>
                  <select
                    id="payment-employee"
                    className="input"
                    value={userId}
                    onChange={(event) => setUserId(event.target.value)}
                    required
                    disabled={saved}
                  >
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="payment-amount" className="label">
                      Payment Amount
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-500">
                        $
                      </span>
                      <input
                        id="payment-amount"
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0.01"
                        className="input pl-7 text-base font-semibold"
                        placeholder="0.00"
                        value={amount}
                        onChange={(event) => setAmount(event.target.value)}
                        required
                        disabled={saved}
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="payment-date" className="label">
                      Date Received
                    </label>
                    <input
                      id="payment-date"
                      type="date"
                      className="input"
                      value={dateReceived}
                      onChange={(event) => setDateReceived(event.target.value)}
                      required
                      disabled={saved}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="payment-method" className="label">
                      Payment Method
                    </label>
                    <select
                      id="payment-method"
                      className="input"
                      value={paymentMethod}
                      onChange={(event) => setPaymentMethod(event.target.value)}
                      disabled={saved}
                    >
                      {EARNINGS_PAYMENT_METHODS.items.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="payment-week" className="label">
                      Applicable Work Week
                    </label>
                    <input
                      id="payment-week"
                      type="date"
                      className="input"
                      value={weekDate}
                      onChange={(event) => setWeekDate(event.target.value)}
                      required
                      disabled={saved}
                    />
                    {resolvedWeek ? (
                      <p className="mt-1 text-xs text-slate-500">
                        Applies to {resolvedWeek} – {addDaysIso(resolvedWeek, 6)} (Mon–Sun)
                      </p>
                    ) : null}
                  </div>
                </div>

                <div>
                  <label htmlFor="payment-reference" className="label">
                    Payment Reference or Check Number
                  </label>
                  <input
                    id="payment-reference"
                    type="text"
                    className="input"
                    placeholder="Check #, transaction ID, or receipt number"
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                    maxLength={120}
                    disabled={saved}
                  />
                </div>

                <div>
                  <label htmlFor="payment-notes" className="label">
                    Notes
                  </label>
                  <textarea
                    id="payment-notes"
                    className="input min-h-[84px]"
                    rows={3}
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    maxLength={2000}
                    disabled={saved}
                  />
                </div>

                <div>
                  <label htmlFor="payment-proof" className="label">
                    Optional Receipt / Payment Proof Attachment
                  </label>
                  <input
                    id="payment-proof"
                    type="file"
                    className="block w-full text-sm text-slate-600 file:mr-3 file:min-h-[44px] file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-700"
                    accept="application/pdf,image/*"
                    onChange={(event) => setProofFile(event.target.files?.[0] ?? null)}
                    disabled={saved}
                  />
                </div>

                {error ? (
                  <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
                    {error}
                  </p>
                ) : null}

                <div className="flex flex-col-reverse gap-2 pt-1 min-[420px]:flex-row min-[420px]:justify-end">
                  <button
                    type="button"
                    className="btn-secondary w-full min-[420px]:w-auto"
                    onClick={() => setOpen(false)}
                    disabled={submitting}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary w-full min-[420px]:w-auto" disabled={submitting || saved}>
                    {submitting ? "Saving payment…" : "Save Payment"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
