"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertIcon, DownloadIcon, PencilIcon, TrashIcon } from "./Icons";
import {
  formatDate,
  formatDateTime,
  formatHours,
  formatTime,
  toLocalDateInput,
  toLocalDateTimeInput,
  todayIso,
} from "@/lib/format";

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
  work_date: string;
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
}: {
  currentUser: { id: string; name: string; role: string };
  users: { id: string; name: string }[];
  canSupervise: boolean;
}) {
  const now = useMemo(() => new Date(), []);
  const [selectedUserId, setSelectedUserId] = useState(currentUser.id);
  const [from, setFrom] = useState(() => toLocalDateInput(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(() => todayIso());

  const [entries, setEntries] = useState<Entry[]>([]);
  const [summary, setSummary] = useState<Summary>({ today: 0, week: 0, month: 0, range: 0, activeCount: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [clockNotes, setClockNotes] = useState("");
  const [clockBreak, setClockBreak] = useState("0");

  const [manualDate, setManualDate] = useState(todayIso());
  const [manualStart, setManualStart] = useState("08:00");
  const [manualEnd, setManualEnd] = useState("17:00");
  const [manualBreak, setManualBreak] = useState("30");
  const [manualNotes, setManualNotes] = useState("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editIn, setEditIn] = useState("");
  const [editOut, setEditOut] = useState("");
  const [editBreak, setEditBreak] = useState("0");
  const [editNotes, setEditNotes] = useState("");
  const [editReason, setEditReason] = useState("");

  const isSelf = selectedUserId === currentUser.id;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ userId: selectedUserId, from, to });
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
  }, [selectedUserId, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeEntry = isSelf ? entries.find((entry) => !entry.clock_out) ?? null : null;

  const grouped = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const entry of entries) {
      const list = map.get(entry.work_date) ?? [];
      list.push(entry);
      map.set(entry.work_date, list);
    }
    return Array.from(map.entries()).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [entries]);

  async function clock(action: "in" | "out") {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/timesheet/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "in"
            ? { action, notes: clockNotes }
            : { action, notes: clockNotes, break_minutes: Number(clockBreak || 0) },
        ),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to update the clock.");
        return;
      }
      setClockNotes("");
      if (action === "out") setClockBreak("0");
      setNotice(action === "in" ? "Clocked in." : "Clocked out.");
      await load();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function addManual(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const start = new Date(`${manualDate}T${manualStart}:00`);
      const end = new Date(`${manualDate}T${manualEnd}:00`);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        setError("Enter a valid date and start/end time.");
        return;
      }
      const response = await fetch("/api/timesheet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clock_in: start.toISOString(),
          clock_out: end.toISOString(),
          break_minutes: Number(manualBreak || 0),
          notes: manualNotes,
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
    setEditReason("");
    setError(null);
    setNotice(null);
  }

  async function saveEdit(entryId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const inDate = new Date(editIn);
      const outDate = editOut ? new Date(editOut) : null;
      if (Number.isNaN(inDate.getTime())) {
        setError("Enter a valid clock-in time.");
        return;
      }
      if (outDate && Number.isNaN(outDate.getTime())) {
        setError("Enter a valid clock-out time, or leave it blank for an open shift.");
        return;
      }
      const response = await fetch(`/api/timesheet/entries/${entryId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clock_in: inDate.toISOString(),
          clock_out: outDate ? outDate.toISOString() : null,
          break_minutes: Number(editBreak || 0),
          notes: editNotes,
          reason: editReason,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
      if (!response.ok) {
        setError(data.fields ? Object.values(data.fields)[0] : data.error ?? "Unable to save the correction.");
        return;
      }
      setEditingId(null);
      setNotice("Correction saved and recorded in the audit history.");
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

  const exportHref = `/api/export/timesheet?userId=${encodeURIComponent(selectedUserId)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

  return (
    <div className="space-y-6">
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

      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Clock</h2>
            {isSelf ? (
              <p className="mt-1 text-sm text-slate-600">
                {activeEntry ? (
                  <>
                    <span className="font-semibold text-emerald-700">Clocked in</span> since {formatDateTime(activeEntry.clock_in)}
                  </>
                ) : (
                  "Not clocked in"
                )}
              </p>
            ) : (
              <p className="mt-1 text-sm text-slate-600">Viewing another user&apos;s timesheet. Clock actions are per user.</p>
            )}
          </div>
          {isSelf ? (
            activeEntry ? (
              <div className="flex flex-wrap items-end gap-2">
                <div className="w-28">
                  <label htmlFor="clock-break" className="label">Break min</label>
                  <input
                    id="clock-break"
                    className="input py-2"
                    inputMode="numeric"
                    value={clockBreak}
                    onChange={(event) => setClockBreak(event.target.value.replace(/\D/g, ""))}
                  />
                </div>
                <div className="min-w-[160px]">
                  <label htmlFor="clock-notes" className="label">Notes</label>
                  <input
                    id="clock-notes"
                    className="input py-2"
                    value={clockNotes}
                    onChange={(event) => setClockNotes(event.target.value)}
                  />
                </div>
                <button type="button" className="btn-primary" onClick={() => clock("out")} disabled={busy}>
                  Clock Out
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[160px]">
                  <label htmlFor="clock-notes-in" className="label">Notes (optional)</label>
                  <input
                    id="clock-notes-in"
                    className="input py-2"
                    value={clockNotes}
                    onChange={(event) => setClockNotes(event.target.value)}
                  />
                </div>
                <button type="button" className="btn-primary" onClick={() => clock("in")} disabled={busy}>
                  Clock In
                </button>
              </div>
            )
          ) : null}
        </div>
      </section>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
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

      <section className="card p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            {canSupervise ? (
              <div>
                <label htmlFor="timesheet-user" className="label">User</label>
                <select
                  id="timesheet-user"
                  className="input py-2"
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
            <div>
              <label htmlFor="timesheet-from" className="label">From</label>
              <input
                id="timesheet-from"
                type="date"
                className="input py-2"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="timesheet-to" className="label">To</label>
              <input
                id="timesheet-to"
                type="date"
                className="input py-2"
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
            </div>
          </div>
          <a href={exportHref} className="btn-secondary">
            <DownloadIcon className="h-4 w-4" /> Export Excel
          </a>
        </div>
      </section>

      <section className="card p-5">
        <h2 className="text-base font-semibold text-slate-900">Add manual time entry</h2>
        <p className="mt-1 text-xs text-slate-500">
          {isSelf ? "For yourself." : `For ${users.find((user) => user.id === selectedUserId)?.name ?? "the selected user"}.`}
        </p>
        <form onSubmit={addManual} className="mt-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label htmlFor="manual-date" className="label">Date</label>
            <input
              id="manual-date"
              type="date"
              className="input py-2"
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
              className="input py-2"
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
              className="input py-2"
              value={manualEnd}
              onChange={(event) => setManualEnd(event.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="manual-break" className="label">Break min</label>
            <input
              id="manual-break"
              className="input py-2"
              inputMode="numeric"
              value={manualBreak}
              onChange={(event) => setManualBreak(event.target.value.replace(/\D/g, ""))}
            />
          </div>
          <div>
            <label htmlFor="manual-notes-field" className="label">Notes</label>
            <input
              id="manual-notes-field"
              className="input py-2"
              value={manualNotes}
              onChange={(event) => setManualNotes(event.target.value)}
            />
          </div>
          <button type="submit" className="btn-primary" disabled={busy}>
            Add Entry
          </button>
        </form>
      </section>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">History</h2>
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
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                              <label className="label" htmlFor={`edit-in-${entry.id}`}>Clock in</label>
                              <input
                                id={`edit-in-${entry.id}`}
                                type="datetime-local"
                                className="input py-2"
                                value={editIn}
                                onChange={(event) => setEditIn(event.target.value)}
                              />
                            </div>
                            <div>
                              <label className="label" htmlFor={`edit-out-${entry.id}`}>Clock out (blank = open)</label>
                              <input
                                id={`edit-out-${entry.id}`}
                                type="datetime-local"
                                className="input py-2"
                                value={editOut}
                                onChange={(event) => setEditOut(event.target.value)}
                              />
                            </div>
                            <div>
                              <label className="label" htmlFor={`edit-break-${entry.id}`}>Break min</label>
                              <input
                                id={`edit-break-${entry.id}`}
                                className="input py-2"
                                inputMode="numeric"
                                value={editBreak}
                                onChange={(event) => setEditBreak(event.target.value.replace(/\D/g, ""))}
                              />
                            </div>
                            <div>
                              <label className="label" htmlFor={`edit-reason-${entry.id}`}>Reason for correction</label>
                              <input
                                id={`edit-reason-${entry.id}`}
                                className="input py-2"
                                value={editReason}
                                onChange={(event) => setEditReason(event.target.value)}
                                placeholder="Required"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="label" htmlFor={`edit-notes-${entry.id}`}>Notes</label>
                            <input
                              id={`edit-notes-${entry.id}`}
                              className="input py-2"
                              value={editNotes}
                              onChange={(event) => setEditNotes(event.target.value)}
                            />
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
                            </p>
                            <p className="mt-0.5 text-xs text-slate-500">
                              Break {entry.break_minutes} min · Total{" "}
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
                          {canSupervise ? (
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                className="icon-button"
                                onClick={() => startEdit(entry)}
                                aria-label="Correct time entry"
                                title="Correct entry"
                              >
                                <PencilIcon className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                className="icon-button hover:text-red-600"
                                onClick={() => removeEntry(entry)}
                                aria-label="Delete time entry"
                                title="Delete entry"
                              >
                                <TrashIcon className="h-4 w-4" />
                              </button>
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
  );
}
