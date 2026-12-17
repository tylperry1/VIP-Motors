"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { formatDateTime, formatHours, formatLongDate, formatMoney } from "@/lib/format";

type LatestRevision = {
  id: string;
  version: number;
  status: string;
  status_label: string;
  submitted_at: string;
  submitted_by_name: string | null;
  correction_reason: string | null;
};

export function WeeklySubmitPanel({
  targetUserId,
  weekStart,
  weekEnd,
  employeeName,
  titlesProcessed,
  hoursWorked,
  totalExpenses,
  daysWorked,
  validationErrors,
  validationWarnings,
  latestRevision,
  changedSinceSubmission,
}: {
  targetUserId: string;
  weekStart: string;
  weekEnd: string;
  employeeName: string;
  titlesProcessed: number;
  hoursWorked: number;
  totalExpenses: number;
  daysWorked: number;
  validationErrors: string[];
  validationWarnings: string[];
  latestRevision: LatestRevision | null;
  changedSinceSubmission: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [correctionReason, setCorrectionReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ revisionId: string; label: string; corrected: boolean } | null>(null);

  const statusLabel = latestRevision
    ? latestRevision.status_label
    : validationErrors.length === 0
      ? "Ready to Submit"
      : "Draft";
  const hasErrors = validationErrors.length > 0;
  const needsCorrectionReason = Boolean(latestRevision) && !success;

  async function confirmSubmit() {
    setError(null);
    if (hasErrors) {
      setError(validationErrors[0] ?? "Fix the validation errors before submitting.");
      return;
    }
    if (needsCorrectionReason && !correctionReason.trim()) {
      setError("Enter a reason for this correction.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/weekly-summary/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: targetUserId,
          weekStart,
          correctionReason: correctionReason.trim() || undefined,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        report?: { id: string; statusLabel: string; updated: boolean };
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.report) {
        setError(data.fields?.validation ?? data.fields?.correction_reason ?? data.error ?? "Unable to submit the report.");
        return;
      }
      setSuccess({
        revisionId: data.report.id,
        label: data.report.statusLabel,
        corrected: data.report.updated,
      });
      setCorrectionReason("");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="card mt-5 p-4 sm:mt-6 sm:p-5" aria-label="Weekly report submission">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Submission status</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${
                latestRevision
                  ? "bg-emerald-100 text-emerald-800"
                  : hasErrors
                    ? "bg-slate-200 text-slate-700"
                    : "bg-amber-100 text-amber-800"
              }`}
            >
              {statusLabel}
            </span>
            {latestRevision ? (
              <span className="text-xs text-slate-500">
                Version {latestRevision.version} submitted by {latestRevision.submitted_by_name ?? "user"} ·{" "}
                {formatDateTime(latestRevision.submitted_at)}
              </span>
            ) : (
              <span className="text-xs text-slate-500">Draft · Ready to Submit · Submitted · Corrected / Resubmitted</span>
            )}
          </div>
        </div>
        <button
          type="button"
          className="btn-primary w-full px-6 py-3.5 text-base font-bold uppercase tracking-wider sm:w-auto"
          onClick={() => {
            setOpen(true);
            setError(null);
            setSuccess(null);
          }}
        >
          SUBMIT WEEKLY REPORT
        </button>
      </div>

      {latestRevision && changedSinceSubmission ? (
        <div
          role="status"
          className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
        >
          <p className="font-semibold">Changes exist since the last submission.</p>
          <p className="mt-0.5">
            The submitted report snapshot is unchanged. Submit a correction to create a new permanent version.
          </p>
          <Link
            href={`/weekly-summary/reports/${latestRevision.id}`}
            className="mt-1 inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 underline"
          >
            View submitted snapshot (v{latestRevision.version})
          </Link>
        </div>
      ) : latestRevision ? (
        <p className="mt-4 text-sm text-slate-600">
          Submitted report is saved.{" "}
          <Link href={`/weekly-summary/reports/${latestRevision.id}`} className="inline-flex min-h-[44px] items-center font-semibold text-brand-700 underline">
            View submitted snapshot
          </Link>
        </p>
      ) : null}

      {hasErrors ? (
        <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
          <p className="font-semibold">This report is not ready to submit:</p>
          <ul className="mt-1 list-disc pl-5">
            {validationErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCircleIcon className="h-4 w-4 shrink-0" />
          All submission checks passed. Review the final totals before submitting.
        </div>
      )}
      {validationWarnings.length > 0 ? (
        <ul className="mt-2 list-disc rounded-lg border border-slate-200 bg-slate-50 px-6 py-2.5 text-xs text-slate-600">
          {validationWarnings.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}

      {open ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-3 sm:p-8">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Final weekly report review"
            className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-6"
          >
            {success ? (
              <div>
                <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
                  <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">
                      {success.corrected ? "Correction submitted." : "Weekly report submitted."}
                    </p>
                    <p className="mt-0.5">
                      Permanent snapshot saved. Status: {success.label}.
                    </p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                  <Link href={`/weekly-summary/reports/${success.revisionId}`} className="btn-primary w-full">
                    View submitted report
                  </Link>
                  <button type="button" className="btn-secondary w-full" onClick={() => setOpen(false)}>
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <>
                <h2 className="text-lg font-bold text-slate-900">Final Review</h2>
                <p className="mt-1 text-sm text-slate-500">Confirm the report details before saving a permanent snapshot.</p>

                <dl className="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
                  <div className="flex justify-between gap-4 px-3 py-2.5 text-sm">
                    <dt className="font-semibold text-slate-600">Employee:</dt>
                    <dd className="text-right font-semibold text-slate-900">{employeeName}</dd>
                  </div>
                  <div className="flex justify-between gap-4 px-3 py-2.5 text-sm">
                    <dt className="font-semibold text-slate-600">Week:</dt>
                    <dd className="text-right font-semibold text-slate-900">
                      {formatLongDate(weekStart)} – {formatLongDate(weekEnd)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 px-3 py-2.5 text-sm">
                    <dt className="font-semibold text-slate-600">Titles Processed:</dt>
                    <dd className="text-right font-semibold text-slate-900">{titlesProcessed}</dd>
                  </div>
                  <div className="flex justify-between gap-4 px-3 py-2.5 text-sm">
                    <dt className="font-semibold text-slate-600">Hours Worked:</dt>
                    <dd className="text-right font-semibold text-slate-900">{formatHours(hoursWorked)}</dd>
                  </div>
                  <div className="flex justify-between gap-4 px-3 py-2.5 text-sm">
                    <dt className="font-semibold text-slate-600">Total Expenses:</dt>
                    <dd className="text-right font-semibold text-slate-900">{formatMoney(totalExpenses)}</dd>
                  </div>
                  <div className="flex justify-between gap-4 px-3 py-2.5 text-sm">
                    <dt className="font-semibold text-slate-600">Days Worked:</dt>
                    <dd className="text-right font-semibold text-slate-900">{daysWorked}</dd>
                  </div>
                </dl>

                {hasErrors ? (
                  <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
                    <ul className="list-disc pl-5">
                      {validationErrors.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {latestRevision ? (
                  <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                    <p className="font-semibold">
                      Version {latestRevision.version} is already submitted ({latestRevision.status_label}).
                    </p>
                    <p className="mt-0.5">
                      Submitting now creates a new permanent corrected version. Earlier snapshots stay unchanged.
                    </p>
                    <label htmlFor="weekly-correction-reason" className="label mt-3">
                      Reason for correction (required)
                    </label>
                    <textarea
                      id="weekly-correction-reason"
                      className="input min-h-[70px]"
                      value={correctionReason}
                      onChange={(event) => setCorrectionReason(event.target.value)}
                      placeholder="Explain what changed in this weekly report"
                    />
                  </div>
                ) : null}

                {error ? (
                  <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
                    <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                ) : null}

                <div className="mt-5 grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                  <button type="button" className="btn-secondary w-full" onClick={() => setOpen(false)} disabled={submitting}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn-primary w-full px-5 py-3 text-sm font-bold uppercase tracking-wide"
                    onClick={confirmSubmit}
                    disabled={
                      submitting ||
                      hasErrors ||
                      (Boolean(latestRevision) && correctionReason.trim().length === 0)
                    }
                  >
                    {submitting ? "Submitting…" : "Confirm Submission"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
