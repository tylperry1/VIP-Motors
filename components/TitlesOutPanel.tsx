"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertIcon } from "./Icons";
import { DocumentsSection } from "./DocumentsSection";
import {
  PRIORITY_STATE_CODES,
  STATE_CODES,
  TITLE_OUT_DOCUMENT_CATEGORIES,
  TITLE_SUBMISSION_ORIGINS,
  TITLE_SUBMISSION_STATUSES,
  US_STATES,
  titleSubmissionStatusLabel,
} from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/format";
import type { DocumentRecord } from "@/lib/vehicles";
import type { TitleSubmission } from "@/lib/titles-out";

type Props = {
  vehicleId: string;
  vin: string;
  vehicleTitleSource: string | null;
  vehicleRepossessionDate: string | null;
  vehicleRepossessedFrom: string | null;
  submission: TitleSubmission | null;
  documents: DocumentRecord[];
};

type FormValues = {
  bmv_state: string;
  bmv_date: string;
  receipt_date: string;
  party_name: string;
  tracking_number: string;
  check_number: string;
  status: string;
  notes: string;
  origin: string;
  repossession_date: string;
  repossessed_from: string;
};

function initialValues(
  submission: TitleSubmission | null,
  vehicleTitleSource: string | null,
  vehicleRepossessionDate: string | null,
  vehicleRepossessedFrom: string | null,
): FormValues {
  return {
    bmv_state: submission?.bmv_state ?? "",
    bmv_date: submission?.bmv_date?.slice(0, 10) ?? "",
    receipt_date: submission?.receipt_date?.slice(0, 10) ?? "",
    party_name: submission?.party_name ?? "",
    tracking_number: submission?.tracking_number ?? "",
    check_number: submission?.check_number ?? "",
    status: submission?.status ?? "submitted",
    notes: submission?.notes ?? "",
    // A repossession title starts from the vehicle's repossession record but
    // stays editable for the submission itself.
    origin:
      submission?.origin ?? (vehicleTitleSource === "repossession" ? "repossession" : "standard"),
    repossession_date:
      submission?.repossession_date?.slice(0, 10) ?? vehicleRepossessionDate?.slice(0, 10) ?? "",
    repossessed_from: submission?.repossessed_from ?? vehicleRepossessedFrom ?? "",
  };
}

export function TitlesOutPanel({
  vehicleId,
  vin,
  vehicleTitleSource,
  vehicleRepossessionDate,
  vehicleRepossessedFrom,
  submission,
  documents,
}: Props) {
  const router = useRouter();
  const [values, setValues] = useState<FormValues>(
    initialValues(submission, vehicleTitleSource, vehicleRepossessionDate, vehicleRepossessedFrom),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  function update<K extends keyof FormValues>(key: K, value: FormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setErrors({});
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/title-submission`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        setErrors(payload.fields ?? {});
        setFormError(payload.error ?? "Unable to save the Titles Out record.");
        return;
      }
      setSavedAt(new Date().toISOString());
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function markReceived() {
    update("status", "received");
    if (!values.receipt_date) update("receipt_date", new Date().toISOString().slice(0, 10));
  }

  const priority = US_STATES.filter((state) => (PRIORITY_STATE_CODES as readonly string[]).includes(state.code));
  const rest = US_STATES.filter((state) => !(PRIORITY_STATE_CODES as readonly string[]).includes(state.code));

  return (
    <div className="space-y-5">
      <div className="card">
        <div className="flex flex-col gap-2 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Titles Out</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Submission and tracking information stays attached to VIN {vin}.
            </p>
          </div>
          {submission ? (
            <div className="text-right text-xs text-slate-500">
              <p>
                Last updated {formatDateTime(submission.updated_at)}
                {submission.source_sheet ? ` · imported from ${submission.source_sheet}` : ""}
              </p>
            </div>
          ) : null}
        </div>

        <form onSubmit={save} className="px-5 py-5">
          {formError ? (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
            >
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="to-origin" className="label">
                Title Origin
              </label>
              <select
                id="to-origin"
                className={`input ${errors.origin ? "input-error" : ""}`}
                value={values.origin}
                onChange={(event) => update("origin", event.target.value)}
              >
                {TITLE_SUBMISSION_ORIGINS.map((origin) => (
                  <option key={origin.value} value={origin.value}>
                    {origin.label}
                  </option>
                ))}
              </select>
              {errors.origin ? <p className="field-error">{errors.origin}</p> : null}
            </div>

            {values.origin === "repossession" ? (
              <>
                <div>
                  <label htmlFor="to-repossession-date" className="label">
                    Repossession Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="to-repossession-date"
                    type="date"
                    className={`input ${errors.repossession_date ? "input-error" : ""}`}
                    value={values.repossession_date}
                    onChange={(event) => update("repossession_date", event.target.value)}
                  />
                  {errors.repossession_date ? (
                    <p className="field-error">{errors.repossession_date}</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="to-repossessed-from" className="label">
                    Repossessed From <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="to-repossessed-from"
                    className={`input ${errors.repossessed_from ? "input-error" : ""}`}
                    value={values.repossessed_from}
                    onChange={(event) => update("repossessed_from", event.target.value)}
                    placeholder="Prior owner or lienholder"
                  />
                  {errors.repossessed_from ? (
                    <p className="field-error">{errors.repossessed_from}</p>
                  ) : null}
                </div>
              </>
            ) : null}

            <div>
              <label htmlFor="to-bmv-state" className="label">
                BMV State
              </label>
              <select
                id="to-bmv-state"
                className={`input ${errors.bmv_state ? "input-error" : ""}`}
                value={values.bmv_state}
                onChange={(event) => update("bmv_state", event.target.value)}
              >
                <option value="">Select BMV State</option>
                <optgroup label="Frequent">
                  {priority.map((state) => (
                    <option key={state.code} value={state.code}>
                      {state.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="All states">
                  {rest.map((state) => (
                    <option key={state.code} value={state.code}>
                      {state.name}
                    </option>
                  ))}
                </optgroup>
              </select>
              {errors.bmv_state ? <p className="field-error">{errors.bmv_state}</p> : null}
            </div>

            <div>
              <label htmlFor="to-bmv-date" className="label">
                BMV Date
              </label>
              <input
                id="to-bmv-date"
                type="date"
                className={`input ${errors.bmv_date ? "input-error" : ""}`}
                value={values.bmv_date}
                onChange={(event) => update("bmv_date", event.target.value)}
              />
              {errors.bmv_date ? <p className="field-error">{errors.bmv_date}</p> : null}
            </div>

            <div>
              <label htmlFor="to-receipt-date" className="label">
                Receipt Date
              </label>
              <input
                id="to-receipt-date"
                type="date"
                className={`input ${errors.receipt_date ? "input-error" : ""}`}
                value={values.receipt_date}
                onChange={(event) => update("receipt_date", event.target.value)}
              />
              {errors.receipt_date ? <p className="field-error">{errors.receipt_date}</p> : null}
            </div>

            <div>
              <label htmlFor="to-party" className="label">
                Type / Customer Name
              </label>
              <input
                id="to-party"
                className={`input ${errors.party_name ? "input-error" : ""}`}
                value={values.party_name}
                onChange={(event) => update("party_name", event.target.value)}
                placeholder="Customer or submission type"
              />
              {errors.party_name ? <p className="field-error">{errors.party_name}</p> : null}
            </div>

            <div>
              <label htmlFor="to-tracking" className="label">
                Tracking Number
              </label>
              <input
                id="to-tracking"
                className={`input font-mono ${errors.tracking_number ? "input-error" : ""}`}
                value={values.tracking_number}
                onChange={(event) => update("tracking_number", event.target.value)}
                placeholder="UPS / FedEx tracking"
              />
              {errors.tracking_number ? <p className="field-error">{errors.tracking_number}</p> : null}
            </div>

            <div>
              <label htmlFor="to-check" className="label">
                Check
              </label>
              <input
                id="to-check"
                className={`input ${errors.check_number ? "input-error" : ""}`}
                value={values.check_number}
                onChange={(event) => update("check_number", event.target.value)}
                placeholder="Check number or status"
              />
              {errors.check_number ? <p className="field-error">{errors.check_number}</p> : null}
            </div>

            <div>
              <label htmlFor="to-status" className="label">
                Status
              </label>
              <select
                id="to-status"
                className={`input ${errors.status ? "input-error" : ""}`}
                value={values.status}
                onChange={(event) => update("status", event.target.value)}
              >
                {TITLE_SUBMISSION_STATUSES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {errors.status ? <p className="field-error">{errors.status}</p> : null}
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="to-notes" className="label">
                Notes
              </label>
              <textarea
                id="to-notes"
                rows={3}
                className={`input ${errors.notes ? "input-error" : ""}`}
                value={values.notes}
                onChange={(event) => update("notes", event.target.value)}
                placeholder="Submission notes…"
              />
              {errors.notes ? <p className="field-error">{errors.notes}</p> : null}
            </div>
          </div>

          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-slate-500">
              {submission
                ? `Current status: ${titleSubmissionStatusLabel(submission.status)}${
                    submission.bmv_date ? ` · BMV date ${formatDate(submission.bmv_date)}` : ""
                  }${submission.receipt_date ? ` · returned ${formatDate(submission.receipt_date)}` : ""}`
                : "Saving creates the Titles Out record for this title."}
              {savedAt ? <span className="ml-2 font-medium text-emerald-700">Saved.</span> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {values.status !== "received" ? (
                <button type="button" className="btn-secondary" onClick={markReceived} disabled={saving}>
                  Mark Received
                </button>
              ) : null}
              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? "Saving…" : submission ? "Save Titles Out" : "Record Titles Out"}
              </button>
            </div>
          </div>
        </form>
      </div>

      {submission ? (
        <DocumentsSection
          owner={{ type: "submission", id: submission.id }}
          documents={documents}
          categories={TITLE_OUT_DOCUMENT_CATEGORIES}
          heading="Titles Out Documents"
          uploadLabel="Upload Returned Title"
          emptyText="Upload the BMV receipt, returned title, application or supporting paperwork."
        />
      ) : null}
    </div>
  );
}
