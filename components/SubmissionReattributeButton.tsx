"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { XIcon } from "./Icons";

export function SubmissionReattributeButton({
  submissionId,
  vehicleLabel,
  currentEmployeeName,
  employees,
}: {
  submissionId: string;
  vehicleLabel: string;
  currentEmployeeName: string | null;
  employees: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/earnings/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reattribute", submissionId, user_id: userId, reason }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        throw new Error(
          (payload.fields && Object.values(payload.fields)[0]) ||
            payload.error ||
            "Could not reattribute the BMV submission.",
        );
      }
      router.refresh();
      setOpen(false);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not reattribute the BMV submission.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn-secondary min-h-[40px] px-3 py-1.5 text-xs"
        onClick={() => {
          setUserId("");
          setReason("");
          setError(null);
          setOpen(true);
        }}
      >
        Reattribute
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close reattribute form"
            className="absolute inset-0 cursor-default"
            onClick={() => {
              if (!submitting) setOpen(false);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="submission-reattribute-title"
            className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-md sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="submission-reattribute-title" className="text-lg font-bold text-slate-900">
                  Reattribute BMV Submission
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {vehicleLabel} · currently credited to {currentEmployeeName || "no employee"}. The change is audited and
                  affected submitted weeks are flagged for review.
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
            <form onSubmit={submit} className="mt-4 space-y-4">
              <div>
                <label htmlFor="submission-reattribute-employee" className="label">
                  Credit earnings to
                </label>
                <select
                  id="submission-reattribute-employee"
                  className="input"
                  value={userId}
                  onChange={(event) => setUserId(event.target.value)}
                  required
                >
                  <option value="">Select employee…</option>
                  {employees.map((employee) => (
                    <option key={employee.id} value={employee.id}>
                      {employee.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="submission-reattribute-reason" className="label">
                  Reason
                </label>
                <textarea
                  id="submission-reattribute-reason"
                  className="input min-h-[84px]"
                  rows={3}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  required
                  maxLength={2000}
                  placeholder="For example: this submission was credited to the wrong employee"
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
                <button type="submit" className="btn-primary w-full min-[420px]:w-auto" disabled={submitting}>
                  {submitting ? "Saving…" : "Reattribute Submission"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
