"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertIcon, CalendarIcon, CheckCircleIcon, MapPinIcon, PlusIcon, TrashIcon } from "@/components/Icons";
import { US_STATES } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import type {
  ProviderStatus,
  RegistrationConflict,
  RegistrationEvent,
  RegistrationLookupRecord,
} from "@/lib/registration/types";

type PanelData = {
  events: RegistrationEvent[];
  latest: RegistrationEvent | null;
  conflicts: RegistrationConflict[];
  providers: ProviderStatus[];
  lookups: RegistrationLookupRecord[];
  meta: { totalEvents: number; states: string[]; configuredProviders: number };
};

type LookupResult = {
  code: string;
  label: string;
  outcome: "success" | "no_records" | "not_configured" | "error";
  message: string;
  recordsFound: number;
  titleHistory: boolean;
};

type VehicleDocument = { id: string; original_filename: string; document_category: string; created_at: string };

const SOURCE_LABELS: Record<string, { label: string; className: string }> = {
  government: { label: "Verified government record", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  licensed_third_party: { label: "Licensed third-party record", className: "bg-sky-50 text-sky-700 ring-sky-200" },
  nmvtis: { label: "NMVTIS title record", className: "bg-amber-50 text-amber-800 ring-amber-200" },
  manual: { label: "Manually entered · unverified", className: "bg-slate-100 text-slate-600 ring-slate-200" },
};

const OUTCOME_STYLES: Record<LookupResult["outcome"], string> = {
  success: "text-emerald-700",
  no_records: "text-slate-600",
  not_configured: "text-amber-700",
  error: "text-red-700",
};

function StatusPill({ status }: { status: string }) {
  const map: Record<string, string> = {
    current: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    expired: "bg-red-50 text-red-700 ring-red-200",
    unknown: "bg-slate-100 text-slate-600 ring-slate-200",
  };
  const label = status === "current" ? "Current" : status === "expired" ? "Expired" : "Status unknown";
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${map[status] ?? map.unknown}`}>
      {label}
    </span>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-0.5 text-sm font-medium text-slate-800">{value || "—"}</p>
    </div>
  );
}

function emptyForm() {
  return {
    state_code: "",
    registration_date: "",
    expiration_date: "",
    plate_number: "",
    plate_type: "",
    plate_year: "",
    registration_type: "",
    record_status: "unknown",
    reference: "",
  };
}

function ManualEventForm({
  vehicleId,
  event,
  onSaved,
  onCancel,
}: {
  vehicleId: string;
  event: RegistrationEvent | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState(() =>
    event
      ? {
          state_code: event.state_code,
          registration_date: event.registration_date ?? "",
          expiration_date: event.expiration_date ?? "",
          plate_number: event.plate_number ?? "",
          plate_type: event.plate_type ?? "",
          plate_year: event.plate_year ? String(event.plate_year) : "",
          registration_type: event.registration_type ?? "",
          record_status: event.record_status,
          reference: event.source_reference ?? "",
        }
      : emptyForm(),
  );
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function update(key: keyof typeof values, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit(formEvent: React.FormEvent) {
    formEvent.preventDefault();
    setSaving(true);
    setError(null);
    setFields({});
    try {
      const response = await fetch(
        event ? `/api/registration/events/${event.id}` : `/api/vehicles/${vehicleId}/registration/events`,
        {
          method: event ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(values),
        },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        setError(payload.error ?? "The record could not be saved.");
        setFields(payload.fields ?? {});
        return;
      }
      onSaved();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 border-t border-slate-200 bg-slate-50/60 px-5 py-5">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">
          {event ? "Edit manual record" : "Add a manual registration record"}
        </h3>
        <p className="mt-1 text-xs text-slate-500">
          Manual records are labelled unverified. They are never presented as a government or provider result.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className="label" htmlFor="registration-state">
            State *
          </label>
          <select
            id="registration-state"
            className={`input ${fields.state_code ? "input-error" : ""}`}
            value={values.state_code}
            onChange={(changeEvent) => update("state_code", changeEvent.target.value)}
          >
            <option value="">Select state</option>
            {US_STATES.map((state) => (
              <option key={state.code} value={state.code}>
                {state.name}
              </option>
            ))}
          </select>
          {fields.state_code ? <p className="field-error">{fields.state_code}</p> : null}
        </div>

        <div>
          <label className="label" htmlFor="registration-date">
            Registration date
          </label>
          <input
            id="registration-date"
            type="date"
            className={`input ${fields.registration_date ? "input-error" : ""}`}
            value={values.registration_date}
            onChange={(changeEvent) => update("registration_date", changeEvent.target.value)}
          />
          {fields.registration_date ? <p className="field-error">{fields.registration_date}</p> : null}
        </div>

        <div>
          <label className="label" htmlFor="registration-expiration">
            Expiration date
          </label>
          <input
            id="registration-expiration"
            type="date"
            className={`input ${fields.expiration_date ? "input-error" : ""}`}
            value={values.expiration_date}
            onChange={(changeEvent) => update("expiration_date", changeEvent.target.value)}
          />
          {fields.expiration_date ? <p className="field-error">{fields.expiration_date}</p> : null}
        </div>

        <div>
          <label className="label" htmlFor="registration-plate">
            Plate number
          </label>
          <input
            id="registration-plate"
            className={`input ${fields.plate_number ? "input-error" : ""}`}
            value={values.plate_number}
            onChange={(changeEvent) => update("plate_number", changeEvent.target.value)}
            maxLength={20}
            placeholder="ABC123"
          />
          {fields.plate_number ? <p className="field-error">{fields.plate_number}</p> : null}
        </div>

        <div>
          <label className="label" htmlFor="registration-type">
            Registration type
          </label>
          <input
            id="registration-type"
            className={`input ${fields.registration_type ? "input-error" : ""}`}
            value={values.registration_type}
            onChange={(changeEvent) => update("registration_type", changeEvent.target.value)}
            maxLength={80}
            placeholder="Passenger"
          />
          {fields.registration_type ? <p className="field-error">{fields.registration_type}</p> : null}
        </div>

        <div>
          <label className="label" htmlFor="registration-status">
            Record status
          </label>
          <select
            id="registration-status"
            className="input"
            value={values.record_status}
            onChange={(changeEvent) => update("record_status", changeEvent.target.value)}
          >
            <option value="unknown">Unknown</option>
            <option value="current">Current</option>
            <option value="expired">Expired</option>
          </select>
        </div>

        <div>
          <label className="label" htmlFor="registration-reference">
            Source reference
          </label>
          <input
            id="registration-reference"
            className="input"
            value={values.reference}
            onChange={(changeEvent) => update("reference", changeEvent.target.value)}
            maxLength={200}
            placeholder="Paper record, BMV receipt, etc."
          />
        </div>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? "Saving…" : event ? "Save changes" : "Add record"}
        </button>
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function RegistrationHistoryPanel({
  vehicleId,
  vin,
  vehicleState,
}: {
  vehicleId: string;
  vin: string;
  vehicleState: string;
}) {
  const [data, setData] = useState<PanelData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lookupResults, setLookupResults] = useState<LookupResult[] | null>(null);
  const [lookupSummary, setLookupSummary] = useState<string | null>(null);
  const [filterState, setFilterState] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RegistrationEvent | null>(null);
  const [documents, setDocuments] = useState<VehicleDocument[]>([]);
  const [attachmentBusy, setAttachmentBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/registration`, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as PanelData & { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Registration history could not be loaded.");
        return;
      }
      setData(payload);
      setError(null);
    } catch {
      setError("Network error while loading registration history.");
    } finally {
      setLoading(false);
    }
  }, [vehicleId]);

  useEffect(() => {
    void load();
    fetch(`/api/vehicles/${vehicleId}/registration/attachments`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { documents: [] }))
      .then((payload: { documents?: VehicleDocument[] }) => setDocuments(payload.documents ?? []))
      .catch(() => setDocuments([]));
  }, [load, vehicleId]);

  async function refreshRecords() {
    setRefreshing(true);
    setLookupSummary(null);
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/registration/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        results?: LookupResult[];
        summary?: string;
        error?: string;
      };
      if (!response.ok) {
        setLookupSummary(payload.error ?? "The lookup could not be started.");
        return;
      }
      setLookupResults(payload.results ?? []);
      setLookupSummary(payload.summary ?? null);
      await load();
    } catch {
      setLookupSummary("Network error while contacting providers.");
    } finally {
      setRefreshing(false);
    }
  }

  async function removeEvent(event: RegistrationEvent) {
    if (!window.confirm("Delete this manually entered record?")) return;
    const response = await fetch(`/api/registration/events/${event.id}`, { method: "DELETE" });
    if (response.ok) await load();
  }

  async function attachDocument(event: RegistrationEvent, documentId: string) {
    setAttachmentBusy(event.id);
    try {
      const response = await fetch(`/api/registration/events/${event.id}/attachment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document_id: documentId || null }),
      });
      if (response.ok) await load();
    } finally {
      setAttachmentBusy(null);
    }
  }

  const events = data?.events ?? [];
  const filtered = useMemo(
    () =>
      events.filter((event) => {
        if (filterState && event.state_code !== filterState) return false;
        if (from && (!event.registration_date || event.registration_date < from)) return false;
        if (to && (!event.registration_date || event.registration_date > to)) return false;
        return true;
      }),
    [events, filterState, from, to],
  );

  const latest = useMemo(() => {
    const sorted = [...events].sort((a, b) => (b.registration_date ?? "").localeCompare(a.registration_date ?? ""));
    return sorted[0] ?? null;
  }, [events]);

  const stateOptions = useMemo(
    () => [...new Set(events.map((event) => event.state_code))].sort(),
    [events],
  );

  const documentNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const document of documents) map.set(document.id, document.original_filename);
    return map;
  }, [documents]);

  if (loading) {
    return (
      <div className="card px-5 py-8 text-sm text-slate-500" role="status">
        Loading registration history…
      </div>
    );
  }

  if (error) {
    return (
      <div className="card px-5 py-6">
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
        <button type="button" className="btn-secondary mt-3" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  const configured = data?.meta.configuredProviders ?? 0;

  return (
    <div className="space-y-5">
      <section className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Registration History</h2>
            <p className="mt-1 text-xs text-slate-500">
              VIN {vin} · {pointsToState(vehicleState)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => void refreshRecords()} disabled={refreshing}>
              {refreshing ? "Checking providers…" : "Refresh records"}
            </button>
            <button
              type="button"
              className="btn-primary px-3 py-2 text-xs"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <PlusIcon className="h-3.5 w-3.5" />
              Add record
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 px-5 py-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field
            label="Latest registration state"
            value={latest ? latest.state_code : "No records retrieved"}
          />
          <Field label="Latest registration date" value={latest ? formatDate(latest.registration_date) : "—"} />
          <Field label="Expiration" value={latest ? formatDate(latest.expiration_date) : "—"} />
          <Field
            label="Plate"
            value={latest?.plate_number ? `${latest.plate_number}${latest.plate_type ? ` · ${latest.plate_type}` : ""}` : "Not available"}
          />
        </div>

        <div className="border-t border-slate-200 px-5 py-3">
          <p className="text-[11px] leading-relaxed text-slate-500">
            Records come only from configured providers or from staff entry. Nothing is estimated: if a provider is not
            configured, the timeline stays empty for that source. Registration data is restricted to staff with a
            permissible dealership purpose (DPPA).
          </p>
        </div>
      </section>

      {lookupSummary ? (
        <section className="card px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-900">Last provider check</h3>
          <p className="mt-1 text-sm text-slate-600">{lookupSummary}</p>
          {lookupResults ? (
            <ul className="mt-3 space-y-1.5">
              {lookupResults.map((result) => (
                <li key={result.code} className="flex flex-col gap-0.5 text-xs sm:flex-row sm:items-baseline sm:gap-2">
                  <span className="font-semibold text-slate-700">{result.label}:</span>
                  <span className={OUTCOME_STYLES[result.outcome]}>{result.message}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <section className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">Timeline</h2>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
              {filtered.length}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <select
              aria-label="Filter by state"
              className="input py-2 text-xs"
              value={filterState}
              onChange={(changeEvent) => setFilterState(changeEvent.target.value)}
            >
              <option value="">All states</option>
              {stateOptions.map((state) => (
                <option key={state} value={state}>
                  {state}
                </option>
              ))}
            </select>
            <input
              aria-label="Registered from"
              type="date"
              className="input py-2 text-xs"
              value={from}
              onChange={(changeEvent) => setFrom(changeEvent.target.value)}
            />
            <input
              aria-label="Registered to"
              type="date"
              className="input py-2 text-xs"
              value={to}
              onChange={(changeEvent) => setTo(changeEvent.target.value)}
            />
          </div>
        </div>

        {data && data.conflicts.length > 0 ? (
          <div className="border-b border-amber-200 bg-amber-50 px-5 py-3">
            <p className="flex items-center gap-2 text-xs font-semibold text-amber-900">
              <AlertIcon className="h-4 w-4" />
              Conflicting records need review
            </p>
            <ul className="mt-1 space-y-1 text-xs text-amber-800">
              {data.conflicts.map((conflict) => (
                <li key={conflict.key}>{conflict.detail}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {configured === 0 ? (
          <div className="border-b border-slate-200 bg-slate-50 px-5 py-4">
            <p className="text-xs font-medium text-slate-700">No registration provider is configured.</p>
            <p className="mt-1 text-xs text-slate-500">
              Add provider credentials to enable live lookups. Until then, staff can record registration details
              manually and attach the supporting report.
            </p>
          </div>
        ) : null}

        <ol className="divide-y divide-slate-100">
          {filtered.map((event) => {
            const source = SOURCE_LABELS[event.source_type] ?? SOURCE_LABELS.manual;
            const conflict = data?.conflicts.some((entry) => entry.eventIds.includes(event.id));
            return (
              <li key={event.id} className="px-5 py-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 text-sm font-semibold text-slate-900">
                        <MapPinIcon className="h-3.5 w-3.5 text-slate-400" />
                        {event.state_code}
                      </span>
                      <StatusPill status={event.record_status} />
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${source.className}`}>
                        {source.label}
                      </span>
                      {conflict ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 ring-1 ring-inset ring-amber-200">
                          <AlertIcon className="h-3 w-3" />
                          Conflict
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <CalendarIcon className="h-3.5 w-3.5 text-slate-400" />
                        Registered {formatDate(event.registration_date)}
                      </span>
                      <span>Expires {formatDate(event.expiration_date)}</span>
                      {event.plate_number ? <span className="font-mono">{event.plate_number}</span> : null}
                      {event.plate_type ? <span>{event.plate_type}</span> : null}
                      {event.registration_type ? <span>{event.registration_type}</span> : null}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {event.provider_label ?? event.provider_code} · retrieved {formatDate(event.retrieved_at?.slice(0, 10))}
                      {event.verification_date ? ` · verified ${formatDate(event.verification_date)}` : ""}
                    </p>
                    {event.document_id ? (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Supporting report: {documentNames.get(event.document_id) ?? "attached document"}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {documents.length > 0 ? (
                      <select
                        aria-label="Attach supporting report"
                        className="input w-auto py-1.5 text-[11px]"
                        value={event.document_id ?? ""}
                        disabled={attachmentBusy === event.id}
                        onChange={(changeEvent) => void attachDocument(event, changeEvent.target.value)}
                      >
                        <option value="">No report attached</option>
                        {documents.map((document) => (
                          <option key={document.id} value={document.id}>
                            {document.original_filename}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    {event.source_type === "manual" ? (
                      <>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label="Edit record"
                          onClick={() => {
                            setEditing(event);
                            setFormOpen(true);
                          }}
                        >
                          <CheckCircleIcon className="h-4 w-4" />
                        </button>
                        <button type="button" className="icon-button text-red-600" aria-label="Delete record" onClick={() => void removeEvent(event)}>
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}

          {filtered.length === 0 ? (
            <li className="px-5 py-8 text-center">
              <p className="text-sm font-medium text-slate-700">No registration records have been retrieved yet.</p>
              <p className="mx-auto mt-1 max-w-lg text-xs text-slate-500">
                {events.length > 0
                  ? "No records match the current filters."
                  : "Refresh records to ask the configured providers, or add a record manually from a document on file."}
              </p>
            </li>
          ) : null}
        </ol>

        {formOpen ? (
          <ManualEventForm
            vehicleId={vehicleId}
            event={editing}
            onSaved={() => {
              setFormOpen(false);
              setEditing(null);
              void load();
            }}
            onCancel={() => {
              setFormOpen(false);
              setEditing(null);
            }}
          />
        ) : null}
      </section>

      {data && data.lookups.length > 0 ? (
        <section className="card overflow-hidden">
          <h2 className="border-b border-slate-200 px-5 py-4 text-sm font-semibold text-slate-900">Lookup activity</h2>
          <ul className="divide-y divide-slate-100 text-xs">
            {data.lookups.map((lookup) => (
              <li key={lookup.id} className="flex flex-col gap-1 px-5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-slate-700">
                  {lookup.provider_code} · {lookup.outcome.replace("_", " ")}
                  {lookup.records_found > 0 ? ` · ${lookup.records_found} record(s)` : ""}
                </span>
                <span className="text-slate-400">
                  {lookup.requested_by_name ?? "System"} · {new Date(lookup.requested_at).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function pointsToState(stateCode: string): string {
  const state = US_STATES.find((entry) => entry.code === stateCode);
  return state ? `${state.name} (vehicle record)` : stateCode;
}
