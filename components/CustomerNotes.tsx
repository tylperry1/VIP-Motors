"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertIcon, PlusIcon, TrashIcon } from "./Icons";
import { ConfirmDialog } from "./ConfirmDialog";
import { CUSTOMER_NOTE_TYPES } from "@/lib/constants";
import type { CustomerNote } from "@/lib/customers";
import { formatDate, formatDateTime } from "@/lib/format";

const today = () => new Date().toISOString().slice(0, 10);

export function CustomerNotes({ customerId, notes }: { customerId: string; notes: CustomerNote[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(notes.length === 0);
  const [noteType, setNoteType] = useState("note");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [contactedOn, setContactedOn] = useState(today());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<CustomerNote | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/customers/${customerId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note_type: noteType,
          subject,
          body,
          contacted_on: contactedOn,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Unable to save the note.");
        return;
      }
      setSubject("");
      setBody("");
      setNoteType("note");
      setContactedOn(today());
      setOpen(false);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!target) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const response = await fetch(`/api/customers/${customerId}/notes/${target.id}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setDeleteError(payload.error ?? "Unable to delete the note.");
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
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Notes & Communication</h2>
          <p className="text-xs text-slate-500">Calls, emails, texts and internal notes, newest first.</p>
        </div>
        {!open ? (
          <button type="button" className="btn-primary" onClick={() => setOpen(true)}>
            <PlusIcon className="h-4 w-4" />
            Add Note
          </button>
        ) : null}
      </div>

      {open ? (
        <form onSubmit={save} className="card p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="note-type" className="label">
                Type
              </label>
              <select
                id="note-type"
                className="input"
                value={noteType}
                onChange={(event) => setNoteType(event.target.value)}
              >
                {CUSTOMER_NOTE_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="note-date" className="label">
                Contact Date
              </label>
              <input
                id="note-date"
                type="date"
                className="input"
                value={contactedOn}
                onChange={(event) => setContactedOn(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="note-subject" className="label">
                Subject
              </label>
              <input
                id="note-subject"
                className="input"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder="Optional"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="note-body" className="label">
                Details <span className="text-red-500">*</span>
              </label>
              <textarea
                id="note-body"
                rows={3}
                className="input"
                value={body}
                onChange={(event) => setBody(event.target.value)}
                placeholder="What was discussed or agreed?"
              />
            </div>
          </div>
          {error ? (
            <p role="alert" className="mt-3 flex items-center gap-1.5 text-sm text-red-600">
              <AlertIcon className="h-4 w-4" /> {error}
            </p>
          ) : null}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={saving || !body.trim()}>
              {saving ? "Saving…" : "Save Note"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="card overflow-hidden">
        <ul className="divide-y divide-slate-100">
          {notes.map((note) => (
            <li key={note.id} className="px-5 py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                        {CUSTOMER_NOTE_TYPES.find((type) => type.value === note.note_type)?.label ?? note.note_type}
                      </span>
                      <span className="text-sm font-semibold text-slate-900">{note.subject ?? "No subject"}</span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {formatDate(note.contacted_on)} · {note.created_by_name ?? "System"} · {formatDateTime(note.created_at)}
                    </p>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{note.body}</p>
                </div>
                <button
                  type="button"
                  className="shrink-0 rounded-md p-1.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
                  aria-label="Delete note"
                  title="Delete note"
                  onClick={() => {
                    setDeleteError(null);
                    setTarget(note);
                  }}
                >
                  <TrashIcon className="h-4 w-4" />
                </button>
              </div>
            </li>
          ))}
          {notes.length === 0 ? (
            <li className="px-5 py-12 text-center">
              <p className="text-sm font-medium text-slate-700">No notes yet</p>
              <p className="mt-1 text-sm text-slate-500">Record a call, email or conversation so the history stays with the customer.</p>
            </li>
          ) : null}
        </ul>
      </div>

      <ConfirmDialog
        open={Boolean(target)}
        title="Delete note?"
        description="This permanently removes the note from the customer record. It cannot be undone."
        confirmLabel="Delete Note"
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          if (deleting) return;
          setTarget(null);
          setDeleteError(null);
        }}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
