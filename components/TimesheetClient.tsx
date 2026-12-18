"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DropdownMenu, DropdownTrigger } from "./Dropdown";
import { AlertIcon, DownloadIcon, PencilIcon, TrashIcon } from "./Icons";
import { BulkActionBar, BulkSelectCheckbox, BulkSelectionProvider } from "./BulkSelection";
import { QuickClock, type QuickClockEntry } from "./QuickClock";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import {
  formatDate,
  formatDateTime,
  formatHours,
  formatTime,
  toLocalDateTimeInput,
  todayIso,
} from "@/lib/format";
import { BUSINESS_TIMEZONE_LABEL, zonedDateTimeInputToIso } from "@/lib/timezone";

type Entry = {
  id: string;
  user_id: string;
  user_name: string | null;
  clock_in: string;
  clock_out: string | null;
  break_minutes: number;
  total_hours: number | null;
  notes: string | null;
  original_clock_in: string;
  original_clock_out: string | null;
  location_id: string | null;
  location_name: string | null;
  work_date: string;
  approved_at?: string | null;
  approved_by_name?: string | null;
};

type Summary = {
  today: number;
  week: number;
  month: number;
  range: number;
  activeCount: number;
};

export function TimesheetClient({
  currentUser,
  users,
  canSupervise,
  initialUserId,
  initialFrom,
  initialTo,
  initialActive = null,
  serverNowIso,
  locations = [],
  initialLocationTokens = [],
  defaultClockLocationId = null,
  scopeLabel = "All Locations",
}: {
  currentUser: { id: string; name: string; role: string };
  users: { id: string; name: string }[];
  canSupervise: boolean;
  initialUserId?: string;
  initialFrom?: string;
  initialTo?: string;
  initialActive?: QuickClockEntry | null;
  serverNowIso: string;
  locations?: { id: string; name: string }[];
  initialLocationTokens?: string[];
  defaultClockLocationId?: string | null;
  scopeLabel?: string;
}) {
  const [selectedUserId, setSelectedUserId] = useState(() =>
    canSupervise && initialUserId && users.some((user) => user.id === initialUserId)
      ? initialUserId
      : currentUser.id,
  );
  const [from, setFrom] = useState(() => initialFrom || `${todayIso().slice(0, 8)}01`);
  const [to, setTo] = useState(() => initialTo || todayIso());
  const [locationTokens, setLocationTokens] = useState<string[]>(initialLocationTokens);
  const [locationMenuOpen, setLocationMenuOpen] = useState(false);
  const locationFilterRef = useRef<HTMLDivElement>(null);
  const locationSummary =
    locationTokens.length === 0
      ? "All locations"
      : locationTokens
          .map((token) => (token === "unassigned" ? "Unassigned" : locations.find((location) => location.id === token)?.name))
          .filter(Boolean)
          .join(", ");

  const [entries, setEntries] = useState<Entry[]>([]);
  const [summary, setSummary] = useState<Summary>({ today: 0, week: 0, month: 0, range: 0, activeCount: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [manualDate, setManualDate] = useState(todayIso());
  const [manualStart, setManualStart] = useState("08:00");
  const [manualEnd, setManualEnd] = useState("17:00");
  const [manualBreak, setManualBreak] = useState("30");
  const [manualNotes, setManualNotes] = useState("");
  const [manualLocation, setManualLocation] = useState(defaultClockLocationId ?? "");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editIn, setEditIn] = useState("");
  const [editOut, setEditOut] = useState("");
  const [editBreak, setEditBreak] = useState("0");
  const [editNotes, setEditNotes] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editReason, setEditReason] = useState("");

  const isSelf = selectedUserId === currentUser.id;
  const canArchiveEntries = canBulkArchive(currentUser.role, "time_entry");
  const canDeleteEntryPermanent = canBulkPermanentDelete(currentUser.role);
  const bulkItems = entries.map((entry) => ({
    id: entry.id,
    label: `${formatDate(entry.work_date)} · ${formatTime(entry.clock_in)}${entry.clock_out ? ` – ${formatTime(entry.clock_out)}` : " (open)"}`,
    detail: entry.notes,
  }));

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ userId: selectedUserId, from, to });
      for (const token of locationTokens) params.append("locations", token);
      const response = await fetch(`/api/timesheet?${params.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as {
        entries?: Entry[];
        summary?: Summary;
        error?: string;
      };
      if (!response.ok) {
        setError(data.error ?? "Unable to load the timesheet.");
        return;
      }
      setEntries(data.entries ?? []);
      setSummary(data.summary ?? { today: 0, week: 0, month: 0, range: 0, activeCount: 0 });
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [selectedUserId, from, to, locationTokens, scopeLabel]);

  useEffect(() => {
    void load();
  }, [load]);

  const grouped = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const entry of entries) {
      const list = map.get(entry.work_date) ?? [];
      list.push(entry);
      map.set(entry.work_date, list);
    }
    return Array.from(map.entries()).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [entries]);

  async function addManual(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (!manualLocation) {
        setError("Select a dealership location for this manual entry.");
        return;
      }
      if (!manualNotes.trim()) {
        setError("Enter notes explaining this manual time entry.");
        return;
      }
      const startIso = zonedDateTimeInputToIso(`${manualDate}T${manualStart}`);
      const endIso = zonedDateTimeInputToIso(`${manualDate}T${manualEnd}`);
      if (!startIso || !endIso) {
        setError("Enter a valid date and start/end time.");
        return;
      }
      const response = await fetch("/api/timesheet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clock_in: startIso,
          clock_out: endIso,
          break_minutes: Number(manualBreak || 0),
          notes: manualNotes,
          location_id: manualLocation,
          user_id: isSelf ? undefined : selectedUserId,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
      if (!response.ok) {
        setError(data.fields ? Object.values(data.fields)[0] : data.error ?? "Unable to add the entry.");
        return;
      }
      setManualNotes("");
      setNotice("Manual time entry added.");
      await load();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(entry: Entry) {
    setEditingId(entry.id);
    setEditIn(toLocalDateTimeInput(entry.clock_in));
    setEditOut(toLocalDateTimeInput(entry.clock_out));
    setEditBreak(String(entry.break_minutes));
    setEditNotes(entry.notes ?? "");
    setEditLocation(entry.location_id ?? "");
    setEditReason("");
    setError(null);
    setNotice(null);
  }

  async function saveEdit(entryId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const inIso = zonedDateTimeInputToIso(editIn);
      const outIso = editOut.trim() ? zonedDateTimeInputToIso(editOut) : null;
      if (!inIso) {
        setError("Enter a valid clock-in time.");
        return;
      }
      if (editOut.trim() && !outIso) {
        setError("Enter a valid clock-out time, or leave it blank for an open shift.");
        return;
      }
      if (!editLocation) {
        setError("Select a dealership location for this correction.");
        return;
      }
      const response = await fetch(`/api/timesheet/entries/${entryId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clock_in: inIso,
          clock_out: outIso,
          break_minutes: Number(editBreak || 0),
          notes: editNotes,
          location_id: editLocation,
          reason: editReason,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        entry?: Entry;
        error?: string;
        fields?: Record<string, string>;
      };
      // Only show the success confirmation after the database returned the saved row.
      if (!response.ok || !data.entry || data.entry.id !== entryId) {
        setError(data.fields ? Object.values(data.fields)[0] : data.error ?? "Unable to save the correction.");
        return;
      }
      setEditingId(null);
      setEntries((current) => current.map((item) => (item.id === entryId ? data.entry as Entry : item)));
      setNotice("Correction saved and recorded in the audit history.");
      await load();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleApproval(entry: Entry) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/timesheet/entries/${entry.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: entry.approved_at ? "unapprove" : "approve" }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to update approval.");
        return;
      }
      setNotice(entry.approved_at ? "Approval removed. Recorded in the audit history." : "Time entry approved. Hourly earnings now count these approved hours.");
      await load();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function removeEntry(entry: Entry) {
    const reason = window.prompt("Reason for deleting this time entry:", "Deleted by supervisor");
    if (reason === null) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/timesheet/entries/${entry.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to delete the entry.");
        return;
      }
      setNotice("Time entry deleted. The deletion is recorded in the audit history.");
      await load();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const exportParams = new URLSearchParams({ userId: selectedUserId, from, to });
  for (const token of locationTokens) exportParams.append("locations", token);
  const exportHref = `/api/export/timesheet?${exportParams.toString()}`;
  const exportPdfHref = `/api/export/timesheet?format=pdf&${exportParams.toString()}`;

  return (
    <BulkSelectionProvider
      recordType="time_entry"
      items={bulkItems}
      canArchive={canArchiveEntries}
      canDeletePermanent={canDeleteEntryPermanent}
      onCompleted={(ids) => {
        setEntries((current) => current.filter((entry) => !ids.includes(entry.id)));
        void load();
      }}
    >
    <div className="space-y-5 sm:space-y-6">
      {isSelf ? (
        <QuickClock
          variant="page"
          initialActive={initialActive}
          serverNowIso={serverNowIso}
          allowDetails
          onChanged={() => void load()}
          locations={locations}
          defaultLocationId={defaultClockLocationId}
        />
      ) : (
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-semibold text-slate-900">Clock</h2>
          <p className="mt-1 text-sm text-slate-600">
            Viewing another user&apos;s timesheet. Clock actions are per user.
          </p>
        </section>
      )}
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          {notice}
        </div>
      ) : null}

      <section className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Hours today", value: summary.today },
          { label: "Hours this week", value: summary.week },
          { label: "Hours this month", value: summary.month },
          { label: "Hours in selected range", value: summary.range },
        ].map((card) => (
          <div key={card.label} className="card p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">{card.label}</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{formatHours(card.value)}</p>
          </div>
        ))}
      </section>

      <section className="card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
          <div className="grid grid-cols-1 gap-4 sm:flex sm:flex-wrap sm:items-end">
            {canSupervise ? (
              <div className="sm:min-w-[12rem] sm:flex-1">
                <label htmlFor="timesheet-user" className="label">User</label>
                <select
                  id="timesheet-user"
                  className="input"
                  value={selectedUserId}
                  onChange={(event) => setSelectedUserId(event.target.value)}
                >
                  {users.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name}
                      {user.id === currentUser.id ? " (you)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <div className="sm:min-w-[10rem] sm:flex-1">
              <label htmlFor="timesheet-from" className="label">From</label>
              <input
                id="timesheet-from"
                type="date"
                className="input"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
            </div>
            <div className="sm:min-w-[10rem] sm:flex-1">
              <label htmlFor="timesheet-to" className="label">To</label>
              <input
                id="timesheet-to"
                type="date"
                className="input"
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
            </div>
            <div ref={locationFilterRef} className="relative sm:min-w-[12rem] sm:flex-1">
              <span className="label">Dealership location</span>
              <DropdownTrigger
                id="timesheet-location-filter"
                display={locationSummary}
                hasValue
                open={locationMenuOpen}
                onToggle={() => setLocationMenuOpen((current) => !current)}
                ariaLabel={`Timesheet location filter: ${locationSummary}`}
                title={locationSummary}
              />
              <DropdownMenu
                open={locationMenuOpen}
                anchorRef={locationFilterRef}
                onClose={() => setLocationMenuOpen(false)}
                minWidth={272}
                maxWidth={340}
                ariaLabel="Filter timesheet by dealership location"
              >
                <div className="dropdown-list max-h-72">
                  <label className="dropdown-check-option">
                    <input
                      type="checkbox"
                      className="h-5 w-5 rounded border-slate-300"
                      checked={locationTokens.includes("unassigned")}
                      onChange={(event) =>
                        setLocationTokens((current) =>
                          event.target.checked
                            ? [...current.filter((token) => token !== "unassigned"), "unassigned"]
                            : current.filter((token) => token !== "unassigned"),
                        )
                      }
                    />
                    Unassigned
                  </label>
                  {locations.map((location) => (
                    <label key={location.id} className="dropdown-check-option">
                      <input
                        type="checkbox"
                        className="h-5 w-5 rounded border-slate-300"
                        checked={locationTokens.includes(location.id)}
                        onChange={(event) =>
                          setLocationTokens((current) =>
                            event.target.checked
                              ? [...current.filter((token) => token !== location.id), location.id]
                              : current.filter((token) => token !== location.id),
                          )
                        }
                      />
                      <span className="min-w-0 truncate">{location.name}</span>
                    </label>
                  ))}
                  <button
                    type="button"
                    className="mt-1 flex min-h-[44px] w-full items-center justify-center rounded-md border border-slate-200 px-2 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                    onClick={() => {
                      setLocationTokens([]);
                      setLocationMenuOpen(false);
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              </DropdownMenu>
            </div>
          </div>
          <div className="grid w-full grid-cols-2 gap-2 sm:w-auto">
            <a href={exportHref} className="btn-secondary w-full">
              <DownloadIcon className="h-4 w-4" /> Export Excel
            </a>
            <a href={exportPdfHref} className="btn-secondary w-full">
              <DownloadIcon className="h-4 w-4" /> Export PDF
            </a>
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-500">Global location view: {scopeLabel}</p>
      </section>

      <section className="card p-4 sm:p-5">
        <h2 className="text-base font-semibold text-slate-900">Add manual time entry</h2>
        <p className="mt-1 text-xs text-slate-500">
          {isSelf ? "For yourself." : `For ${users.find((user) => user.id === selectedUserId)?.name ?? "the selected user"}.`}
        </p>
        <form onSubmit={addManual} className="mt-4 grid grid-cols-1 items-end gap-4 sm:grid-cols-2 xl:grid-cols-6">
          <div>
            <label htmlFor="manual-date" className="label">Date</label>
            <input
              id="manual-date"
              type="date"
              className="input"
              value={manualDate}
              onChange={(event) => setManualDate(event.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="manual-start" className="label">Start</label>
            <input
              id="manual-start"
              type="time"
              className="input"
              value={manualStart}
              onChange={(event) => setManualStart(event.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="manual-end" className="label">End</label>
            <input
              id="manual-end"
              type="time"
              className="input"
              value={manualEnd}
              onChange={(event) => setManualEnd(event.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="manual-break" className="label">Break Minutes</label>
            <input
              id="manual-break"
              className="input"
              inputMode="numeric"
              value={manualBreak}
              onChange={(event) => setManualBreak(event.target.value.replace(/\D/g, ""))}
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="manual-location" className="label">Dealership location (required)</label>
            <select
              id="manual-location"
              className="input"
              value={manualLocation}
              onChange={(event) => setManualLocation(event.target.value)}
              required
            >
              <option value="">Select dealership location…</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2 xl:col-span-3">
            <label htmlFor="manual-notes-field" className="label">Notes explaining correction (required)</label>
            <input
              id="manual-notes-field"
              className="input"
              value={manualNotes}
              onChange={(event) => setManualNotes(event.target.value)}
              placeholder="Why was this shift entered manually?"
              required
            />
          </div>
          <button type="submit" className="btn-primary w-full xl:w-auto xl:justify-self-start" disabled={busy}>
            Add Entry
          </button>
        </form>
      </section>

      <section id="history" className="scroll-mt-24 space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">History</h2>
        <BulkActionBar />
        {loading ? <p className="text-sm text-slate-500">Loading…</p> : null}
        {!loading && grouped.length === 0 ? (
          <div className="card p-6 text-sm text-slate-500">No time entries in this date range.</div>
        ) : null}

        {grouped.map(([date, dayEntries]) => {
          const dayTotal = dayEntries.reduce((sum, entry) => {
            if (entry.total_hours !== null) return sum + entry.total_hours;
            const start = new Date(entry.clock_in).getTime();
            const hours = Math.max(0, (Date.now() - start) / 3_600_000 - entry.break_minutes / 60);
            return sum + hours;
          }, 0);
          return (
            <div key={date} className="card overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                <h3 className="text-sm font-semibold text-slate-800">{formatDate(date)}</h3>
                <span className="text-sm font-semibold text-slate-700">{formatHours(dayTotal)} hrs</span>
              </div>
              <div className="divide-y divide-slate-100">
                {dayEntries.map((entry) => {
                  const corrected =
                    entry.clock_in !== entry.original_clock_in ||
                    (entry.clock_out ?? null) !== (entry.original_clock_out ?? null);
                  const editing = editingId === entry.id;
                  return (
                    <div key={entry.id} className="px-4 py-3">
                      {editing ? (
                        <div className="space-y-3">
                          <p className="text-xs text-slate-500">Times use {BUSINESS_TIMEZONE_LABEL}.</p>
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                              <label className="label" htmlFor={`edit-in-${entry.id}`}>Clock in</label>
                              <input
                                id={`edit-in-${entry.id}`}
                                type="datetime-local"
                                className="input"
                                value={editIn}
                                onChange={(event) => setEditIn(event.target.value)}
                              />
                            </div>
                            <div>
                              <label className="label" htmlFor={`edit-out-${entry.id}`}>Clock out (blank = open)</label>
                              <input
                                id={`edit-out-${entry.id}`}
                                type="datetime-local"
                                className="input"
                                value={editOut}
                                onChange={(event) => setEditOut(event.target.value)}
                              />
                            </div>
                            <div>
                              <label className="label" htmlFor={`edit-break-${entry.id}`}>Break min</label>
                              <input
                                id={`edit-break-${entry.id}`}
                                className="input"
                                inputMode="numeric"
                                value={editBreak}
                                onChange={(event) => setEditBreak(event.target.value.replace(/\D/g, ""))}
                              />
                            </div>
                            <div>
                              <label className="label" htmlFor={`edit-reason-${entry.id}`}>Reason for correction</label>
                              <input
                                id={`edit-reason-${entry.id}`}
                                className="input"
                                value={editReason}
                                onChange={(event) => setEditReason(event.target.value)}
                                placeholder="Required"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>
                              <label className="label" htmlFor={`edit-location-${entry.id}`}>Dealership location (required)</label>
                              <select
                                id={`edit-location-${entry.id}`}
                                className="input"
                                value={editLocation}
                                onChange={(event) => setEditLocation(event.target.value)}
                                required
                              >
                                <option value="">Select dealership location…</option>
                                {entry.location_id && !locations.some((location) => location.id === entry.location_id) ? (
                                  <option value={entry.location_id}>{entry.location_name || "Previous location"}</option>
                                ) : null}
                                {locations.map((location) => (
                                  <option key={location.id} value={location.id}>
                                    {location.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="label" htmlFor={`edit-notes-${entry.id}`}>Notes</label>
                              <input
                                id={`edit-notes-${entry.id}`}
                                className="input"
                                value={editNotes}
                                onChange={(event) => setEditNotes(event.target.value)}
                              />
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              className="btn-primary px-3 py-1.5 text-xs"
                              onClick={() => saveEdit(entry.id)}
                              disabled={busy}
                            >
                              Save Correction
                            </button>
                            <button
                              type="button"
                              className="btn-secondary px-3 py-1.5 text-xs"
                              onClick={() => setEditingId(null)}
                              disabled={busy}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-start gap-1">
                            <BulkSelectCheckbox
                              id={entry.id}
                              label={`${formatDate(entry.work_date)} ${formatTime(entry.clock_in)}`}
                            />
                            <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-800">
                              {entry.clock_out ? (
                                <>
                                  {formatTime(entry.clock_in)} – {formatTime(entry.clock_out)}
                                </>
                              ) : (
                                <>{formatTime(entry.clock_in)} – still clocked in</>
                              )}
                              {canSupervise && !isSelf && entry.user_name ? (
                                <span className="ml-2 text-xs text-slate-500">{entry.user_name}</span>
                              ) : null}
                              {corrected ? (
                                <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                                  Corrected
                                </span>
                              ) : null}
                              {entry.approved_at ? (
                                <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                                  Approved
                                </span>
                              ) : null}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-500">
                              {entry.location_name ?? "Unassigned"} · Break {entry.break_minutes} min · Total{" "}
                              {entry.total_hours !== null ? `${formatHours(entry.total_hours)} hrs` : "in progress"}
                              {entry.notes ? ` · ${entry.notes}` : ""}
                            </p>
                            {corrected ? (
                              <p className="mt-0.5 text-[11px] text-slate-400">
                                Original: {formatDateTime(entry.original_clock_in)} –{" "}
                                {entry.original_clock_out ? formatDateTime(entry.original_clock_out) : "open"}
                              </p>
                            ) : null}
                            </div>
                          </div>
                          {canSupervise || isSelf ? (
                            <div className="flex shrink-0 items-center gap-1">
                              {canSupervise && !isSelf && entry.clock_out ? (
                                <button
                                  type="button"
                                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                  disabled={busy}
                                  onClick={() => toggleApproval(entry)}
                                >
                                  {entry.approved_at ? "Unapprove" : "Approve"}
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="icon-button"
                                onClick={() => startEdit(entry)}
                                aria-label="Correct time entry"
                                title="Correct entry"
                              >
                                <PencilIcon className="h-4 w-4" />
                              </button>
                              {canSupervise ? (
                                <button
                                  type="button"
                                  className="icon-button hover:text-red-600"
                                  onClick={() => removeEntry(entry)}
                                  aria-label="Delete time entry"
                                  title="Delete entry"
                                >
                                  <TrashIcon className="h-4 w-4" />
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </section>
    </div>
    </BulkSelectionProvider>
  );
}
