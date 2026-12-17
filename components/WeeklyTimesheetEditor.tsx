"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, PencilIcon } from "./Icons";
import { formatDate, formatHours, formatTime, toLocalDateTimeInput } from "@/lib/format";
import { BUSINESS_TIMEZONE_LABEL, zonedDateTimeInputToIso } from "@/lib/timezone";

type EditorEntry = {
  id: string;
  clock_in: string;
  clock_out: string | null;
  break_minutes: number;
  notes: string | null;
  hours: number | null;
  is_incomplete: boolean;
  is_duplicate: boolean;
  counted: boolean;
};

type EditorDay = {
  date: string;
  weekday: string;
  short_label: string;
  entries: EditorEntry[];
  total_hours: number;
  has_incomplete: boolean;
  has_duplicates: boolean;
};

export function WeeklyTimesheetEditor({
  days,
  weekStart,
  weekEnd,
  targetUserId,
  canEdit,
}: {
  days: EditorDay[];
  weekStart: string;
  weekEnd: string;
  targetUserId: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editIn, setEditIn] = useState("");
  const [editOut, setEditOut] = useState("");
  const [editBreak, setEditBreak] = useState("0");
  const [editNotes, setEditNotes] = useState("");
  const [editReason, setEditReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const incompleteEntries = days.flatMap((day) => day.entries.filter((entry) => entry.is_incomplete));
  const duplicateEntries = days.flatMap((day) => day.entries.filter((entry) => entry.is_duplicate));
  const weeklyTotal = days.reduce((sum, day) => sum + day.total_hours, 0);
  const daysWorked = days.filter((day) => day.entries.some((entry) => entry.counted)).length;
  const columnCount = canEdit ? 7 : 6;

  function startEdit(entry: EditorEntry) {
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
    setError(null);
    setNotice(null);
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
    if (!editReason.trim()) {
      setError("Enter a reason for this correction.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/timesheet/entries/${entryId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clock_in: inIso,
          clock_out: outIso,
          break_minutes: Number(editBreak || 0),
          notes: editNotes,
          reason: editReason,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        entry?: { id: string };
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.entry || data.entry.id !== entryId) {
        setError(data.fields ? Object.values(data.fields)[0] : data.error ?? "Unable to save the correction.");
        return;
      }
      setEditingId(null);
      setNotice("Correction saved and recorded in the audit history.");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {notice ? (
        <div
          role="status"
          className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
        >
          {notice}
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="mb-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {incompleteEntries.length > 0 ? (
        <div
          role="alert"
          className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800"
        >
          <span className="font-semibold">
            {incompleteEntries.length} incomplete time {incompleteEntries.length === 1 ? "entry" : "entries"}:
          </span>{" "}
          missing clock-out or invalid times. These shifts are <strong>not counted</strong> in the weekly total. Correct
          them before submitting.
        </div>
      ) : null}
      {duplicateEntries.length > 0 ? (
        <div
          role="status"
          className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800"
        >
          {duplicateEntries.length} duplicate time {duplicateEntries.length === 1 ? "entry was" : "entries were"} found
          and not counted toward hours.
        </div>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Weekly Timesheet Report</h2>
          <p className="mt-1 text-xs text-slate-500">
            Monday through Sunday · {BUSINESS_TIMEZONE_LABEL}. Incomplete shifts are shown clearly and excluded from
            totals.
          </p>
        </div>
        <Link
          href={`/timesheet?userId=${encodeURIComponent(targetUserId)}&from=${weekStart}&to=${weekEnd}`}
          className="inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600"
        >
          Open full timesheet
        </Link>
      </div>

      <div className="mt-3 space-y-3 lg:hidden">
        {days.map((day) => {
          const dateLabel = `${day.short_label} · ${formatDate(day.date)}`;
          if (day.entries.length === 0) {
            return (
              <div key={day.date} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-800">{dateLabel}</p>
                  <span className="text-sm font-semibold text-slate-600">0.00 hrs</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">No time recorded</p>
              </div>
            );
          }
          return (
            <div key={day.date} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                <p className="text-sm font-semibold text-slate-800">{dateLabel}</p>
                <span className="text-sm font-semibold text-slate-700">{formatHours(day.total_hours)} hrs</span>
              </div>
              <div className="divide-y divide-slate-100">
                {day.entries.map((entry) => {
                  const editing = editingId === entry.id;
                  return (
                    <div key={entry.id} className="p-4">
                      {editing ? (
                        <div className="space-y-3">
                          <p className="text-xs text-slate-500">Times use {BUSINESS_TIMEZONE_LABEL}.</p>
                          <div className="grid grid-cols-1 gap-3">
                            <div>
                              <label htmlFor={`weekly-mobile-edit-in-${entry.id}`} className="label">
                                Clock in
                              </label>
                              <input
                                id={`weekly-mobile-edit-in-${entry.id}`}
                                type="datetime-local"
                                className="input"
                                value={editIn}
                                onChange={(event) => setEditIn(event.target.value)}
                              />
                            </div>
                            <div>
                              <label htmlFor={`weekly-mobile-edit-out-${entry.id}`} className="label">
                                Clock out (blank = open)
                              </label>
                              <input
                                id={`weekly-mobile-edit-out-${entry.id}`}
                                type="datetime-local"
                                className="input"
                                value={editOut}
                                onChange={(event) => setEditOut(event.target.value)}
                              />
                            </div>
                            <div>
                              <label htmlFor={`weekly-mobile-edit-break-${entry.id}`} className="label">
                                Break minutes
                              </label>
                              <input
                                id={`weekly-mobile-edit-break-${entry.id}`}
                                type="number"
                                inputMode="numeric"
                                className="input"
                                value={editBreak}
                                onChange={(event) => setEditBreak(event.target.value.replace(/\D/g, ""))}
                              />
                            </div>
                            <div>
                              <label htmlFor={`weekly-mobile-edit-reason-${entry.id}`} className="label">
                                Reason for correction
                              </label>
                              <input
                                id={`weekly-mobile-edit-reason-${entry.id}`}
                                className="input"
                                value={editReason}
                                onChange={(event) => setEditReason(event.target.value)}
                                placeholder="Required"
                              />
                            </div>
                            <div>
                              <label htmlFor={`weekly-mobile-edit-notes-${entry.id}`} className="label">
                                Notes
                              </label>
                              <input
                                id={`weekly-mobile-edit-notes-${entry.id}`}
                                className="input"
                                value={editNotes}
                                onChange={(event) => setEditNotes(event.target.value)}
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                            <button
                              type="button"
                              className="btn-primary w-full"
                              onClick={() => saveEdit(entry.id)}
                              disabled={busy}
                            >
                              Save Correction
                            </button>
                            <button
                              type="button"
                              className="btn-secondary w-full"
                              onClick={() => setEditingId(null)}
                              disabled={busy}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900">
                              {formatTime(entry.clock_in)} – {entry.clock_out ? formatTime(entry.clock_out) : "Missing clock-out"}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                              Break {entry.break_minutes} min ·{" "}
                              {entry.is_duplicate
                                ? "Duplicate — not counted"
                                : entry.is_incomplete
                                  ? "Incomplete — not counted"
                                  : `${formatHours(entry.hours ?? 0)} hrs`}
                            </p>
                            {entry.notes ? <p className="mt-1 break-words text-xs text-slate-600">{entry.notes}</p> : null}
                          </div>
                          {canEdit ? (
                            <button
                              type="button"
                              className="icon-button shrink-0"
                              onClick={() => startEdit(entry)}
                              aria-label="Correct time entry"
                              title="Correct entry"
                            >
                              <PencilIcon className="h-4 w-4" />
                            </button>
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
        <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-900">
          <span>Weekly total</span>
          <span>
            {formatHours(weeklyTotal)} hrs · {daysWorked} day{daysWorked === 1 ? "" : "s"} worked
          </span>
        </div>
      </div>

      <div className="mt-3 hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead>
            <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2.5 font-semibold">Date</th>
              <th className="px-3 py-2.5 font-semibold">Clock-in</th>
              <th className="px-3 py-2.5 font-semibold">Clock-out</th>
              <th className="px-3 py-2.5 font-semibold">Break duration</th>
              <th className="px-3 py-2.5 font-semibold">Total hours</th>
              <th className="px-3 py-2.5 font-semibold">Notes</th>
              {canEdit ? <th className="px-3 py-2.5 text-right font-semibold">Actions</th> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {days.map((day) => {
              const dateLabel = `${day.short_label} · ${formatDate(day.date)}`;
              if (day.entries.length === 0) {
                return (
                  <tr key={day.date}>
                    <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-700">{dateLabel}</td>
                    <td className="px-3 py-2.5 text-slate-400">—</td>
                    <td className="px-3 py-2.5 text-slate-400">—</td>
                    <td className="px-3 py-2.5 text-slate-400">—</td>
                    <td className="px-3 py-2.5 text-slate-500">0.00 hrs</td>
                    <td className="px-3 py-2.5 text-slate-400">No time recorded</td>
                    {canEdit ? <td className="px-3 py-2.5" /> : null}
                  </tr>
                );
              }
              return day.entries.map((entry) => {
                const editing = editingId === entry.id;
                return (
                  <FragmentRow
                    key={entry.id}
                    dateLabel={dateLabel}
                    entry={entry}
                    editing={editing}
                    canEdit={canEdit}
                    columnCount={columnCount}
                    busy={busy}
                    editIn={editIn}
                    editOut={editOut}
                    editBreak={editBreak}
                    editNotes={editNotes}
                    editReason={editReason}
                    setEditIn={setEditIn}
                    setEditOut={setEditOut}
                    setEditBreak={setEditBreak}
                    setEditNotes={setEditNotes}
                    setEditReason={setEditReason}
                    onStart={() => startEdit(entry)}
                    onCancel={() => setEditingId(null)}
                    onSave={() => saveEdit(entry.id)}
                  />
                );
              });
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold text-slate-900">
              <td className="px-3 py-2.5">Weekly total</td>
              <td className="px-3 py-2.5">—</td>
              <td className="px-3 py-2.5">—</td>
              <td className="px-3 py-2.5">—</td>
              <td className="px-3 py-2.5">{formatHours(weeklyTotal)} hrs</td>
              <td className="px-3 py-2.5">{daysWorked} day{daysWorked === 1 ? "" : "s"} worked</td>
              {canEdit ? <td className="px-3 py-2.5" /> : null}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function FragmentRow({
  dateLabel,
  entry,
  editing,
  canEdit,
  columnCount,
  busy,
  editIn,
  editOut,
  editBreak,
  editNotes,
  editReason,
  setEditIn,
  setEditOut,
  setEditBreak,
  setEditNotes,
  setEditReason,
  onStart,
  onCancel,
  onSave,
}: {
  dateLabel: string;
  entry: EditorEntry;
  editing: boolean;
  canEdit: boolean;
  columnCount: number;
  busy: boolean;
  editIn: string;
  editOut: string;
  editBreak: string;
  editNotes: string;
  editReason: string;
  setEditIn: (value: string) => void;
  setEditOut: (value: string) => void;
  setEditBreak: (value: string) => void;
  setEditNotes: (value: string) => void;
  setEditReason: (value: string) => void;
  onStart: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  return (
    <>
      <tr>
        <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-700">{dateLabel}</td>
        <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{formatTime(entry.clock_in)}</td>
        <td className="whitespace-nowrap px-3 py-2.5">
          {entry.clock_out ? (
            <span className="text-slate-700">{formatTime(entry.clock_out)}</span>
          ) : (
            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
              Missing clock-out
            </span>
          )}
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{entry.break_minutes} min</td>
        <td className="whitespace-nowrap px-3 py-2.5">
          {entry.is_duplicate ? (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              Duplicate — not counted
            </span>
          ) : entry.is_incomplete ? (
            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
              Incomplete
            </span>
          ) : (
            <span className="font-semibold text-slate-900">{formatHours(entry.hours ?? 0)} hrs</span>
          )}
        </td>
        <td className="px-3 py-2.5 text-xs text-slate-600">
          {entry.notes || "—"}
          {entry.is_incomplete && entry.clock_out ? " · Invalid times" : ""}
        </td>
        {canEdit ? (
          <td className="whitespace-nowrap px-3 py-2.5 text-right">
            <button
              type="button"
              className="icon-button"
              onClick={onStart}
              aria-label="Correct time entry"
              title="Correct entry"
            >
              <PencilIcon className="h-4 w-4" />
            </button>
          </td>
        ) : null}
      </tr>
      {editing ? (
        <tr className="bg-brand-50/40">
          <td colSpan={columnCount} className="px-3 py-3">
            <p className="mb-2 text-xs text-slate-600">
              Times use {BUSINESS_TIMEZONE_LABEL}. The original entry is kept in the audit history.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor={`weekly-edit-in-${entry.id}`} className="label">Clock in</label>
                <input
                  id={`weekly-edit-in-${entry.id}`}
                  type="datetime-local"
                  className="input py-2"
                  value={editIn}
                  onChange={(event) => setEditIn(event.target.value)}
                />
              </div>
              <div>
                <label htmlFor={`weekly-edit-out-${entry.id}`} className="label">Clock out (blank = open)</label>
                <input
                  id={`weekly-edit-out-${entry.id}`}
                  type="datetime-local"
                  className="input py-2"
                  value={editOut}
                  onChange={(event) => setEditOut(event.target.value)}
                />
              </div>
              <div>
                <label htmlFor={`weekly-edit-break-${entry.id}`} className="label">Break minutes</label>
                <input
                  id={`weekly-edit-break-${entry.id}`}
                  className="input py-2"
                  inputMode="numeric"
                  value={editBreak}
                  onChange={(event) => setEditBreak(event.target.value.replace(/\D/g, ""))}
                />
              </div>
              <div>
                <label htmlFor={`weekly-edit-reason-${entry.id}`} className="label">Reason for correction</label>
                <input
                  id={`weekly-edit-reason-${entry.id}`}
                  className="input py-2"
                  value={editReason}
                  onChange={(event) => setEditReason(event.target.value)}
                  placeholder="Required"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <label htmlFor={`weekly-edit-notes-${entry.id}`} className="label">Notes</label>
                <input
                  id={`weekly-edit-notes-${entry.id}`}
                  className="input py-2"
                  value={editNotes}
                  onChange={(event) => setEditNotes(event.target.value)}
                />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn-primary px-3 py-1.5 text-xs" onClick={onSave} disabled={busy}>
                Save Correction
              </button>
              <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={onCancel} disabled={busy}>
                Cancel
              </button>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
