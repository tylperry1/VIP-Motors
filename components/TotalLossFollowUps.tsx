"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { TOTAL_LOSS_CONTACT_METHODS, totalLossContactMethodLabel } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import type { TotalLossFollowUp } from "@/lib/total-loss";
import { AlertIcon, PlusIcon, TrashIcon } from "./Icons";
import { ConfirmDialog } from "./ConfirmDialog";

const today = () => new Date().toISOString().slice(0, 10);

type Values = {
  contacted_on: string;
  contact_method: string;
  contacted_person: string;
  discussion: string;
  next_follow_up_date: string;
  outstanding_requirements: string;
};

const EMPTY: Values = {
  contacted_on: today(),
  contact_method: "phone",
  contacted_person: "",
  discussion: "",
  next_follow_up_date: "",
  outstanding_requirements: "",
};

export function TotalLossFollowUps({
  caseId,
  followUps,
}: {
  caseId: string;
  followUps: TotalLossFollowUp[];
}) {
  const router = useRouter();
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formOpen, setFormOpen] = useState(followUps.length === 0);
  const [target, setTarget] = useState<TotalLossFollowUp | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  function update<K extends keyof Values>(key: K, value: Values[K]) {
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
    try {
      const response = await fetch(`/api/total-loss/${caseId}/follow-ups`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        setErrors(payload.fields ?? {});
        setFormError(payload.error ?? "Unable to save the follow-up.");
        return;
      }
      setValues({ ...EMPTY, contacted_on: today() });
      setFormOpen(false);
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!target) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const response = await fetch(`/api/total-loss/${caseId}/follow-ups/${target.id}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setDeleteError(payload.error ?? "Unable to delete the follow-up.");
        return;
      }
      setTarget(null);
      router.refresh();
    } catch {
      setDeleteError("Network error. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Customer Follow-Up</h2>
          <p className="mt-0.5 text-xs text-slate-500">Contact history and outstanding customer requirements.</p>
        </div>
        <button type="button" className="btn-secondary self-start" onClick={() => setFormOpen((open) => !open)}>
          <PlusIcon className="h-4 w-4" />
          {formOpen ? "Hide Form" : "Log Follow-Up"}
        </button>
      </div>

      {formOpen ? (
        <form onSubmit={submit} noValidate className="border-b border-slate-200 bg-slate-50/60 px-5 py-5">
          {formError ? (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
            >
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              {formError}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="contacted_on" className="label">
                Date Contacted <span className="text-red-500">*</span>
              </label>
              <input
                id="contacted_on"
                type="date"
                className={`input ${errors.contacted_on ? "input-error" : ""}`}
                value={values.contacted_on}
                onChange={(event) => update("contacted_on", event.target.value)}
              />
              {errors.contacted_on ? <p className="field-error">{errors.contacted_on}</p> : null}
            </div>

            <div>
              <label htmlFor="contact_method" className="label">
                Contact Method <span className="text-red-500">*</span>
              </label>
              <select
                id="contact_method"
                className={`input ${errors.contact_method ? "input-error" : ""}`}
                value={values.contact_method}
                onChange={(event) => update("contact_method", event.target.value)}
              >
                {TOTAL_LOSS_CONTACT_METHODS.map((method) => (
                  <option key={method.value} value={method.value}>
                    {method.label}
                  </option>
                ))}
              </select>
              {errors.contact_method ? <p className="field-error">{errors.contact_method}</p> : null}
            </div>

            <div>
              <label htmlFor="contacted_person" className="label">
                Who Was Contacted
              </label>
              <input
                id="contacted_person"
                className={`input ${errors.contacted_person ? "input-error" : ""}`}
                value={values.contacted_person}
                onChange={(event) => update("contacted_person", event.target.value)}
                placeholder="Customer, adjuster, lienholder…"
              />
              {errors.contacted_person ? <p className="field-error">{errors.contacted_person}</p> : null}
            </div>

            <div>
              <label htmlFor="next_follow_up_date" className="label">
                Next Follow-Up Date
              </label>
              <input
                id="next_follow_up_date"
                type="date"
                className={`input ${errors.next_follow_up_date ? "input-error" : ""}`}
                value={values.next_follow_up_date}
                onChange={(event) => update("next_follow_up_date", event.target.value)}
              />
              {errors.next_follow_up_date ? <p className="field-error">{errors.next_follow_up_date}</p> : null}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="discussion" className="label">
                What Was Discussed
              </label>
              <textarea
                id="discussion"
                rows={3}
                className={`input ${errors.discussion ? "input-error" : ""}`}
                value={values.discussion}
                onChange={(event) => update("discussion", event.target.value)}
                placeholder="Claim status, settlement questions, documents requested…"
              />
              {errors.discussion ? <p className="field-error">{errors.discussion}</p> : null}
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="outstanding_requirements" className="label">
                Outstanding Customer Requirements
              </label>
              <textarea
                id="outstanding_requirements"
                rows={2}
                className={`input ${errors.outstanding_requirements ? "input-error" : ""}`}
                value={values.outstanding_requirements}
                onChange={(event) => update("outstanding_requirements", event.target.value)}
                placeholder="Signed payoff authorization, title, ID, etc."
              />
              {errors.outstanding_requirements ? (
                <p className="field-error">{errors.outstanding_requirements}</p>
              ) : null}
            </div>
          </div>

          <div className="mt-4 flex justify-end">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? "Saving…" : "Save Follow-Up"}
            </button>
          </div>
        </form>
      ) : null}

      <ul className="divide-y divide-slate-100">
        {followUps.map((followUp) => (
          <li key={followUp.id} className="px-5 py-4">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {formatDate(followUp.contacted_on)} · {totalLossContactMethodLabel(followUp.contact_method)}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {followUp.contacted_person ? `${followUp.contacted_person} · ` : ""}
                  Logged by {followUp.created_by_name ?? "staff"}
                </p>
              </div>
              {followUp.next_follow_up_date ? (
                <p className="text-xs font-medium text-amber-700">
                  Next follow-up {formatDate(followUp.next_follow_up_date)}
                </p>
              ) : null}
            </div>
            {followUp.discussion ? (
              <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{followUp.discussion}</p>
            ) : null}
            {followUp.outstanding_requirements ? (
              <div className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <span className="font-semibold">Outstanding: </span>
                {followUp.outstanding_requirements}
              </div>
            ) : null}
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-red-600"
                onClick={() => {
                  setDeleteError(null);
                  setTarget(followUp);
                }}
              >
                <TrashIcon className="h-3.5 w-3.5" /> Delete
              </button>
            </div>
          </li>
        ))}
        {followUps.length === 0 ? (
          <li className="px-5 py-10 text-center">
            <p className="text-sm font-medium text-slate-700">No customer follow-ups yet</p>
            <p className="mt-1 text-sm text-slate-500">Log a call, email or conversation to start the history.</p>
          </li>
        ) : null}
      </ul>

      <ConfirmDialog
        open={Boolean(target)}
        title="Delete follow-up?"
        description="This removes the follow-up from the case history and recalculates the next follow-up date. It cannot be undone."
        confirmLabel="Delete Follow-Up"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          if (deleting) return;
          setTarget(null);
          setDeleteError(null);
        }}
        onConfirm={confirmDelete}
      />
    </section>
  );
}
