"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { formatDate } from "@/lib/format";
import { todayIso } from "@/lib/format";

export function DeadlineCompletionForm({
  transferId,
  completed,
  employees,
  currentUserId,
  completion,
}: {
  transferId: string;
  completed: boolean;
  employees: { id: string; name: string }[];
  currentUserId: string;
  completion: {
    actual_completion_date: string;
    completed_by_employee_id: string | null;
    completed_by_name: string | null;
    completion_notes: string | null;
  } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(!completion);
  const [completionDate, setCompletionDate] = useState(completion?.actual_completion_date ?? todayIso());
  const [employeeId, setEmployeeId] = useState(completion?.completed_by_employee_id ?? currentUserId);
  const [notes, setNotes] = useState(completion?.completion_notes ?? "");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const response = await fetch(`/api/transfers/${transferId}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          completion_date: completionDate,
          completed_by_employee_id: employeeId || null,
          completion_notes: notes,
          reason: reason || null,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
      if (!response.ok) {
        setError(data.error ?? "Unable to complete the title transfer.");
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

  if (completed && completion && !open) {
    return (
      <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
        <div className="flex items-start gap-2">
          <CheckCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-blue-900">Title transfer completed</p>
            <dl className="mt-2 grid grid-cols-1 gap-2 text-sm text-blue-950 min-[420px]:grid-cols-2">
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-blue-700">Actual completion date</dt>
                <dd className="font-semibold">{formatDate(completion.actual_completion_date)}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-blue-700">Employee completing work</dt>
                <dd className="font-semibold">{completion.completed_by_name || "—"}</dd>
              </div>
              {completion.completion_notes ? (
                <div className="min-[420px]:col-span-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-blue-700">Completion notes</dt>
                  <dd className="whitespace-pre-wrap">{completion.completion_notes}</dd>
                </div>
              ) : null}
            </dl>
            <p className="mt-2 text-xs text-blue-800">
              Original target deadline, tag expiration, payment history and audit trail are preserved.
            </p>
            <button type="button" className="btn-secondary mt-3 w-full sm:w-auto" onClick={() => setOpen(true)}>
              Update completion information
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
        Completing a title transfer turns the record blue, updates the vehicle title record to the customer, and preserves
        the original target deadline, tag expiration, payment history and audit trail. Add completion documents in the
        Attachments section using the Title Completion Document category.
      </p>
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`completion-date-${transferId}`} className="label">
            Actual completion date
          </label>
          <input
            id={`completion-date-${transferId}`}
            type="date"
            className={`input ${fieldErrors.completion_date ? "input-error" : ""}`}
            value={completionDate}
            onChange={(event) => setCompletionDate(event.target.value)}
            required
          />
          {fieldErrors.completion_date ? <p className="field-error">{fieldErrors.completion_date}</p> : null}
        </div>
        <div>
          <label htmlFor={`completion-employee-${transferId}`} className="label">
            Employee completing the work
          </label>
          <select
            id={`completion-employee-${transferId}`}
            className={`input ${fieldErrors.completed_by_employee_id ? "input-error" : ""}`}
            value={employeeId}
            onChange={(event) => setEmployeeId(event.target.value)}
          >
            <option value="">—</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name}
              </option>
            ))}
          </select>
          {fieldErrors.completed_by_employee_id ? <p className="field-error">{fieldErrors.completed_by_employee_id}</p> : null}
        </div>
      </div>
      <div>
        <label htmlFor={`completion-notes-${transferId}`} className="label">
          Completion notes
        </label>
        <textarea
          id={`completion-notes-${transferId}`}
          className={`input min-h-[88px] ${fieldErrors.completion_notes ? "input-error" : ""}`}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          maxLength={5000}
          placeholder="Title issued, plate information, customer handoff details…"
        />
        {fieldErrors.completion_notes ? <p className="field-error">{fieldErrors.completion_notes}</p> : null}
      </div>
      {completion ? (
        <div>
          <label htmlFor={`completion-reason-${transferId}`} className="label">
            Reason for changing completion information
          </label>
          <textarea
            id={`completion-reason-${transferId}`}
            className={`input min-h-[72px] ${fieldErrors.reason ? "input-error" : ""}`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={2000}
            placeholder="Required when the saved completion date changes"
          />
          <p className="mt-1 text-xs text-slate-500">
            The previous date, new date, employee, time and reason are saved in the activity history.
          </p>
          {fieldErrors.reason ? <p className="field-error">{fieldErrors.reason}</p> : null}
        </div>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        {completed ? (
          <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setOpen(false)} disabled={saving}>
            Cancel
          </button>
        ) : null}
        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
          {saving ? "Saving…" : "Complete Title Transfer"}
        </button>
      </div>
    </form>
  );
}
