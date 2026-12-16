"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import {
  SUGGESTED_LOCATIONS,
  TITLE_HOLDERS,
  TITLE_STATUSES,
  US_STATES,
} from "@/lib/constants";
import type { TitleRecord } from "@/lib/titles";

export function TitleRecordForm({
  vehicleId,
  record,
  titleStatus,
}: {
  vehicleId: string;
  record: TitleRecord;
  /** title_status lives on the joined vehicle query; pass it as a fallback. */
  titleStatus?: string;
}) {
  const router = useRouter();
  const [titleStatusValue, setTitleStatusValue] = useState(record.title_status || titleStatus || "waiting_to_receive");
  const [titleState, setTitleState] = useState(record.title_state ?? "");
  const [titleNumber, setTitleNumber] = useState(record.title_number ?? "");
  const [titleHolder, setTitleHolder] = useState(record.title_holder ?? "");
  const [titleLocation, setTitleLocation] = useState(record.title_location ?? "");
  const [dateReceived, setDateReceived] = useState(record.date_received ?? "");
  const [dateSent, setDateSent] = useState(record.date_sent ?? "");
  const [dateReturned, setDateReturned] = useState(record.date_returned ?? "");
  const [trackingNumber, setTrackingNumber] = useState(record.tracking_number ?? "");
  const [notes, setNotes] = useState(record.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    setSaved(false);
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/title`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title_status: titleStatusValue,
          title_state: titleState,
          title_number: titleNumber,
          title_holder: titleHolder,
          title_location: titleLocation,
          date_received: dateReceived,
          date_sent: dateSent,
          date_returned: dateReturned,
          tracking_number: trackingNumber,
          notes,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        setError(data.error ?? "Unable to save the title record.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      setSaved(true);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      {saved ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCircleIcon className="h-4 w-4" /> Title record saved.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="title_status" className="label">Title status</label>
          <select
            id="title_status"
            className={`input ${fieldErrors.title_status ? "input-error" : ""}`}
            value={titleStatusValue}
            onChange={(event) => setTitleStatusValue(event.target.value)}
          >
            {TITLE_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          {fieldErrors.title_status ? <p className="field-error">{fieldErrors.title_status}</p> : null}
        </div>
        <div>
          <label htmlFor="title_state" className="label">Title state</label>
          <select
            id="title_state"
            className={`input ${fieldErrors.title_state ? "input-error" : ""}`}
            value={titleState}
            onChange={(event) => setTitleState(event.target.value)}
          >
            <option value="">—</option>
            {US_STATES.map((state) => (
              <option key={state.code} value={state.code}>
                {state.code} — {state.name}
              </option>
            ))}
          </select>
          {fieldErrors.title_state ? <p className="field-error">{fieldErrors.title_state}</p> : null}
        </div>
        <div>
          <label htmlFor="title_number" className="label">Title number</label>
          <input
            id="title_number"
            className="input"
            value={titleNumber}
            onChange={(event) => setTitleNumber(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="title_holder" className="label">Current title holder</label>
          <select
            id="title_holder"
            className="input"
            value={titleHolder}
            onChange={(event) => setTitleHolder(event.target.value)}
          >
            <option value="">—</option>
            {TITLE_HOLDERS.map((holder) => (
              <option key={holder} value={holder}>
                {holder}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="title_location" className="label">Current title location</label>
          <input
            id="title_location"
            className="input"
            list="title-location-options"
            value={titleLocation}
            onChange={(event) => setTitleLocation(event.target.value)}
            placeholder="Where is the physical title?"
          />
          <datalist id="title-location-options">
            {SUGGESTED_LOCATIONS.map((location) => (
              <option key={location} value={location} />
            ))}
          </datalist>
        </div>
        <div>
          <label htmlFor="date_received" className="label">Date title received</label>
          <input
            id="date_received"
            type="date"
            className="input"
            value={dateReceived}
            onChange={(event) => setDateReceived(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="date_sent" className="label">Date title sent</label>
          <input
            id="date_sent"
            type="date"
            className="input"
            value={dateSent}
            onChange={(event) => setDateSent(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="date_returned" className="label">Date title returned</label>
          <input
            id="date_returned"
            type="date"
            className="input"
            value={dateReturned}
            onChange={(event) => setDateReturned(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="tracking_number" className="label">Tracking number</label>
          <input
            id="tracking_number"
            className="input"
            value={trackingNumber}
            onChange={(event) => setTrackingNumber(event.target.value)}
          />
        </div>
      </div>

      <div>
        <label htmlFor="title_notes" className="label">Title notes</label>
        <textarea
          id="title_notes"
          className="input min-h-[80px]"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>

      <button type="submit" className="btn-primary" disabled={saving}>
        {saving ? "Saving…" : "Save Title Record"}
      </button>
    </form>
  );
}
