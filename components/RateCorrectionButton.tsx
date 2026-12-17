"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { XIcon } from "./Icons";
import type { CompensationRate } from "@/lib/earnings";
import { formatDate } from "@/lib/format";

export function RateCorrectionButton({ rate }: { rate: CompensationRate }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [hourlyWage, setHourlyWage] = useState(String(rate.hourly_wage));
  const [payPerTitle, setPayPerTitle] = useState(String(rate.pay_per_title));
  const [effectiveStart, setEffectiveStart] = useState(rate.effective_start_date);
  const [effectiveEnd, setEffectiveEnd] = useState(rate.effective_end_date ?? "");
  const [notes, setNotes] = useState(rate.notes ?? "");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openModal() {
    setHourlyWage(String(rate.hourly_wage));
    setPayPerTitle(String(rate.pay_per_title));
    setEffectiveStart(rate.effective_start_date);
    setEffectiveEnd(rate.effective_end_date ?? "");
    setNotes(rate.notes ?? "");
    setReason("");
    setError(null);
    setOpen(true);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch(`/api/earnings/rates/${rate.id}/correct`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hourly_wage: hourlyWage,
          pay_per_title: payPerTitle,
          effective_start_date: effectiveStart,
          effective_end_date: effectiveEnd,
          notes,
          reason,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        throw new Error((payload.fields && Object.values(payload.fields)[0]) || payload.error || "Could not correct the compensation rate.");
      }
      router.refresh();
      setOpen(false);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not correct the compensation rate.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button type="button" className="btn-secondary min-h-[40px] px-3 py-1.5 text-xs" onClick={openModal}>
        Correct Rate
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close rate correction form"
            className="absolute inset-0 cursor-default"
            onClick={() => {
              if (!submitting) setOpen(false);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="rate-correction-title"
            className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-xl sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="rate-correction-title" className="text-lg font-bold text-slate-900">
                  Correct Compensation Rate
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Effective {formatDate(rate.effective_start_date)} –{" "}
                  {rate.effective_end_date ? formatDate(rate.effective_end_date) : "present"}
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" aria-label="Close" onClick={() => setOpen(false)} disabled={submitting}>
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
              The original rate record is preserved and marked replaced by this correction. Unsubmitted weekly earnings
              recalculate automatically. Any submitted weekly report affected by this correction is flagged for review
              and keeps its original stored snapshot until it is corrected and resubmitted.
            </div>

            <form onSubmit={submit} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="correction-hourly" className="label">
                    Corrected Hourly Wage
                  </label>
                  <input
                    id="correction-hourly"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    className="input text-base font-semibold"
                    value={hourlyWage}
                    onChange={(event) => setHourlyWage(event.target.value)}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="correction-title" className="label">
                    Corrected Pay Per Title
                  </label>
                  <input
                    id="correction-title"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    className="input text-base font-semibold"
                    value={payPerTitle}
                    onChange={(event) => setPayPerTitle(event.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="correction-start" className="label">
                    Corrected Effective Start Date
                  </label>
                  <input
                    id="correction-start"
                    type="date"
                    className="input"
                    value={effectiveStart}
                    onChange={(event) => setEffectiveStart(event.target.value)}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="correction-end" className="label">
                    Corrected Effective End Date (optional)
                  </label>
                  <input
                    id="correction-end"
                    type="date"
                    className="input"
                    value={effectiveEnd}
                    onChange={(event) => setEffectiveEnd(event.target.value)}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="correction-notes" className="label">
                  Rate Notes
                </label>
                <textarea
                  id="correction-notes"
                  className="input min-h-[72px]"
                  rows={2}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  maxLength={2000}
                />
              </div>
              <div>
                <label htmlFor="correction-reason" className="label">
                  Reason for correction
                </label>
                <textarea
                  id="correction-reason"
                  className="input min-h-[72px]"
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
                <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={() => setOpen(false)} disabled={submitting}>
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
    </>
  );
}
