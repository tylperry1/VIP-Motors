"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "./Badge";
import { XIcon } from "./Icons";
import { EARNINGS_PAYMENT_METHODS } from "@/lib/constants";
import type { PaymentItem } from "@/lib/earnings";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";

const AUDIT_LABELS: Record<string, string> = {
  created: "Recorded",
  corrected: "Corrected",
  voided: "Voided",
};

export function PaymentHistoryList({
  payments,
  canManage,
  showEmployee = false,
  showWeek = true,
  emptyMessage = "No payments recorded yet.",
}: {
  payments: PaymentItem[];
  canManage: boolean;
  showEmployee?: boolean;
  showWeek?: boolean;
  emptyMessage?: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<PaymentItem | null>(null);
  const [voiding, setVoiding] = useState<PaymentItem | null>(null);

  const [amount, setAmount] = useState("");
  const [dateReceived, setDateReceived] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [weekStart, setWeekStart] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadingProofId, setUploadingProofId] = useState<string | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);

  function openCorrection(payment: PaymentItem) {
    setEditing(payment);
    setVoiding(null);
    setAmount(payment.amount.toFixed(2));
    setDateReceived(payment.date_received);
    setPaymentMethod(payment.payment_method);
    setWeekStart(payment.week_start);
    setReference(payment.reference_number ?? "");
    setNotes(payment.notes ?? "");
    setReason("");
    setError(null);
  }

  function openVoid(payment: PaymentItem) {
    setVoiding(payment);
    setEditing(null);
    setReason("");
    setError(null);
  }

  async function uploadProof(paymentId: string, file: File) {
    setProofError(null);
    setUploadingProofId(paymentId);
    try {
      const form = new FormData();
      form.set("entityType", "payment");
      form.set("entityId", paymentId);
      form.set("category", "payment_proof");
      form.set("file", file);
      const response = await fetch("/api/attachments", { method: "POST", body: form });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not upload the proof file.");
      router.refresh();
    } catch (uploadError) {
      setProofError(uploadError instanceof Error ? uploadError.message : "Could not upload the proof file.");
    } finally {
      setUploadingProofId(null);
    }
  }

  async function submitCorrection(event: React.FormEvent) {
    event.preventDefault();
    if (!editing || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch(`/api/earnings/payments/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "correct",
          amount,
          date_received: dateReceived,
          payment_method: paymentMethod,
          week_start: weekStart,
          reference_number: reference,
          notes,
          reason,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        throw new Error((payload.fields && Object.values(payload.fields)[0]) || payload.error || "Could not correct the payment.");
      }
      router.refresh();
      setEditing(null);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not correct the payment.");
    } finally {
      setSubmitting(false);
    }
  }

  async function submitVoid(event: React.FormEvent) {
    event.preventDefault();
    if (!voiding || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch(`/api/earnings/payments/${voiding.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "void", reason }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        throw new Error((payload.fields && Object.values(payload.fields)[0]) || payload.error || "Could not void the payment.");
      }
      router.refresh();
      setVoiding(null);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not void the payment.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-3">
      {proofError ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {proofError}
        </p>
      ) : null}
      {payments.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-500">
          {emptyMessage}
        </div>
      ) : (
        payments.map((payment) => {
          const voided = Boolean(payment.voided_at);
          return (
            <article
              key={payment.id}
              className={`rounded-xl border p-4 ${voided ? "border-slate-200 bg-slate-50 opacity-80" : "border-slate-200 bg-white"}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className={`text-lg font-extrabold ${voided ? "text-slate-500 line-through" : "text-slate-900"}`}>
                      {formatMoney(payment.amount)}
                    </p>
                    {voided ? <Badge tone="red">Voided</Badge> : null}
                    {!voided && (payment.unallocated_amount ?? 0) > 0.009 ? (
                      <Badge tone="yellow">Unallocated {formatMoney(payment.unallocated_amount)}</Badge>
                    ) : null}
                    <span className="font-mono text-[11px] text-slate-400">{payment.payment_number}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {showEmployee ? `${payment.user_name} · ` : ""}
                    Received {formatDate(payment.date_received)} · {payment.payment_method_label}
                  </p>
                </div>
                {canManage && !voided ? (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn-secondary btn-sm" onClick={() => openCorrection(payment)}>
                      Correct Payment
                    </button>
                    <button type="button" className="btn-danger btn-sm" onClick={() => openVoid(payment)}>
                      Void
                    </button>
                  </div>
                ) : null}
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-3">
                {showWeek ? (
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Work week</dt>
                    <dd className="mt-0.5 text-slate-700">
                      {formatDate(payment.week_start)} – {formatDate(payment.week_end)}
                    </dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Reference / Check #</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{payment.reference_number || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Recorded by</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{payment.recorded_by_name || "—"}</dd>
                </div>
                <div className="col-span-2 sm:col-span-3">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Notes</dt>
                  <dd className="mt-0.5 whitespace-pre-wrap break-words text-slate-700">{payment.notes || "—"}</dd>
                </div>
                {voided ? (
                  <div className="col-span-2 sm:col-span-3">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Void reason</dt>
                    <dd className="mt-0.5 break-words text-red-700">
                      {payment.void_reason || "—"} · {formatDateTime(payment.voided_at)}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {payment.allocations && payment.allocations.length > 0 ? (
                <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payment allocations</p>
                  <ul className="mt-1.5 space-y-1.5 text-xs text-slate-700">
                    {payment.allocations.map((allocation) => (
                      <li key={allocation.id} className={allocation.voided_at ? "text-slate-400 line-through" : ""}>
                        <span className="font-semibold text-slate-900">{formatMoney(allocation.amount)}</span>
                        {" → "}
                        {allocation.earning_id
                          ? `${allocation.vehicle_label || "Title earning"}${allocation.vin ? ` (${allocation.vin})` : ""}`
                          : "Payroll week allocation"}
                        {" · "}Week {formatDate(allocation.week_start)} – {formatDate(allocation.week_end)}
                        {allocation.voided_at ? " · voided" : ""}
                      </li>
                    ))}
                  </ul>
                  {!voided && (payment.unallocated_amount ?? 0) > 0.009 ? (
                    <p className="mt-1.5 text-xs font-medium text-amber-800">
                      Unallocated payment amount: {formatMoney(payment.unallocated_amount)}. It is recorded as received but not applied to an earning or work week.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {payment.proof_attachments.length > 0 || (canManage && !voided) ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {payment.proof_attachments.map((proof) => (
                    <a
                      key={proof.id}
                      href={`/api/attachments/${proof.id}/file`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-slate-100"
                    >
                      Proof: {proof.original_filename}
                    </a>
                  ))}
                  {canManage && !voided ? (
                    <label className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                      {uploadingProofId === payment.id ? "Uploading proof…" : "Attach Proof"}
                      <input
                        type="file"
                        className="hidden"
                        accept="application/pdf,image/*"
                        disabled={uploadingProofId === payment.id}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file) void uploadProof(payment.id, file);
                        }}
                      />
                    </label>
                  ) : null}
                </div>
              ) : null}

              {payment.audits.length > 0 ? (
                <details className="mt-3 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                  <summary className="flex min-h-[36px] cursor-pointer items-center text-xs font-semibold text-slate-600">
                    Audit history ({payment.audits.length})
                  </summary>
                  <ul className="mt-2 space-y-2 border-t border-slate-200 pt-2 text-xs text-slate-600">
                    {payment.audits.map((audit) => (
                      <li key={audit.id} className="break-words">
                        <span className="font-semibold text-slate-800">{AUDIT_LABELS[audit.action] ?? audit.action}</span>
                        {" · "}
                        {formatDateTime(audit.changed_at)}
                        {audit.changed_by_name ? ` by ${audit.changed_by_name}` : ""}
                        {audit.reason ? ` · Reason: ${audit.reason}` : ""}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </article>
          );
        })
      )}

      {editing ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close correction form"
            className="absolute inset-0 cursor-default"
            onClick={() => {
              if (!submitting) setEditing(null);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="correct-payment-title"
            className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-xl sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="correct-payment-title" className="text-lg font-bold text-slate-900">
                  Correct Payment {editing.payment_number}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  The original values stay in the payment audit history. Nothing is deleted.
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" aria-label="Close" onClick={() => setEditing(null)} disabled={submitting}>
                <XIcon className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={submitCorrection} className="mt-4 space-y-4">
              <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Employee</span>
                <p className="font-semibold text-slate-900">{editing.user_name}</p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="correct-amount" className="label">
                    Payment Amount
                  </label>
                  <input
                    id="correct-amount"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0.01"
                    className="input font-semibold"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="correct-date" className="label">
                    Date Received
                  </label>
                  <input
                    id="correct-date"
                    type="date"
                    className="input"
                    value={dateReceived}
                    onChange={(event) => setDateReceived(event.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="correct-method" className="label">
                    Payment Method
                  </label>
                  <select id="correct-method" className="input" value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
                    {EARNINGS_PAYMENT_METHODS.items.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="correct-week" className="label">
                    Applicable Work Week
                  </label>
                  <input
                    id="correct-week"
                    type="date"
                    className="input"
                    value={weekStart}
                    onChange={(event) => setWeekStart(event.target.value)}
                    required
                  />
                </div>
              </div>
              <div>
                <label htmlFor="correct-reference" className="label">
                  Payment Reference or Check Number
                </label>
                <input id="correct-reference" type="text" className="input" value={reference} onChange={(event) => setReference(event.target.value)} maxLength={120} />
              </div>
              <div>
                <label htmlFor="correct-notes" className="label">
                  Notes
                </label>
                <textarea id="correct-notes" className="input min-h-[76px]" rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} />
              </div>
              <div>
                <label htmlFor="correct-reason" className="label">
                  Reason for correction
                </label>
                <textarea
                  id="correct-reason"
                  className="input min-h-[76px]"
                  rows={2}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  required
                  maxLength={2000}
                />
              </div>
              {error ? (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
                  {error}
                </p>
              ) : null}
              <div className="flex flex-col-reverse gap-2 pt-1 min-[420px]:flex-row min-[420px]:justify-end">
                <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={() => setEditing(null)} disabled={submitting}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary w-full min-[420px]:w-auto" disabled={submitting}>
                  {submitting ? "Saving correction…" : "Save Correction"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {voiding ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close void payment form"
            className="absolute inset-0 cursor-default"
            onClick={() => {
              if (!submitting) setVoiding(null);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="void-payment-title"
            className="relative z-10 max-h-[92vh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-md sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="void-payment-title" className="text-lg font-bold text-slate-900">
                  Void Payment {voiding.payment_number}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Voiding keeps the payment and its audit history, but removes it from received totals.
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" aria-label="Close" onClick={() => setVoiding(null)} disabled={submitting}>
                <XIcon className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={submitVoid} className="mt-4 space-y-4">
              <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
                {voiding.user_name} · {formatMoney(voiding.amount)} · received {formatDate(voiding.date_received)}
              </div>
              <div>
                <label htmlFor="void-reason" className="label">
                  Reason for voiding
                </label>
                <textarea
                  id="void-reason"
                  className="input min-h-[76px]"
                  rows={3}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  required
                  maxLength={2000}
                />
              </div>
              {error ? (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
                  {error}
                </p>
              ) : null}
              <div className="flex flex-col-reverse gap-2 pt-1 min-[420px]:flex-row min-[420px]:justify-end">
                <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={() => setVoiding(null)} disabled={submitting}>
                  Cancel
                </button>
                <button type="submit" className="btn-danger w-full min-[420px]:w-auto" disabled={submitting}>
                  {submitting ? "Voiding payment…" : "Void Payment"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
