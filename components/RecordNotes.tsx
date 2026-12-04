"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertIcon, PlusIcon, TrashIcon } from "./Icons";
import { ConfirmDialog } from "./ConfirmDialog";
import { CUSTOMER_NOTE_TYPES, RECORD_NOTE_LABELS } from "@/lib/constants";
import type { RecordNote, RecordNoteType } from "@/lib/record-notes";
import { formatDate, formatDateTime } from "@/lib/format";

type Props = {
  recordType: RecordNoteType;
  recordId: string;
  notes: RecordNote[];
};

const today = () => new Date().toISOString().slice(0, 10);

export function RecordNotes({ recordType, recordId, notes }: Props) {
  const router = useRouter();
  const isCustomer = recordType === "customer";
  const [body, setBody] = useState("");
  const [noteType, setNoteType] = useState("note");
  const [subject, setSubject] = useState("");
  const [contactedOn, setContactedOn] = useState(today());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<RecordNote | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          record_type: recordType,
          record_id: recordId,
          body,
          ...(isCustomer ? { note_type: noteType, subject, contacted_on: contactedOn } : {}),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Unable to add the note.");
        return;
      }
      setBody("");
      setSubject("");
      setNoteType("note");
      setContactedOn(today());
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
      const response = await fetch(`/api/notes/${target.id}`, { method: "DELETE" });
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
    <section className="card overflow-hidden">
      <div className="border-b border-slate-200 px-5 py-4">
        <h2 className="text-base font-semibold text-slate-900">Notes</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          {isCustomer
            ? "Calls, emails, texts and internal notes, newest first. Add a note or remove one that was added by mistake."
            : `Add a note to this ${RECORD_NOTE_LABELS[recordType].toLowerCase()} record or remove a note that was added by mistake.`}
        </p>
      </div>

      <form onSubmit={add} className="border-b border-slate-200 bg-slate-50/60 px-5 py-4">
        {isCustomer ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="record-note-type" className="label">
                Type
              </label>
              <select
                id="record-note-type"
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
              <label htmlFor="record-note-date" className="label">
                Contact Date
              </label>
              <input
                id="record-note-date"
                type="date"
                className="input"
                value={contactedOn}
                onChange={(event) => setContactedOn(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="record-note-subject" className="label">
                Subject
              </label>
              <input
                id="record-note-subject"
                className="input"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder="Optional"
                maxLength={200}
              />
            </div>
          </div>
        ) : null}

        <label htmlFor="record-note" className={`label ${isCustomer ? "mt-3" : ""}`}>
          {isCustomer ? "Details" : "Add Note"}
        </label>
        <textarea
          id="record-note"
          rows={2}
          className={`input ${error ? "input-error" : ""}`}
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
            if (error) setError(null);
          }}
          placeholder={
            isCustomer ? "What was discussed or agreed?" : "What should stay with this record?"
          }
          maxLength={5000}
        />
        {error ? (
          <p role="alert" className="mt-2 flex items-center gap-1.5 text-sm text-red-600">
            <AlertIcon className="h-4 w-4" /> {error}
          </p>
        ) : null}
        <div className="mt-2 flex justify-end">
          <button type="submit" className="btn-primary" disabled={saving || !body.trim()}>
            <PlusIcon className="h-4 w-4" />
            {saving ? "Saving…" : "Add Note"}
          </button>
        </div>
      </form>

      <ul className="divide-y divide-slate-100">
        {notes.map((note) => (
          <li key={note.id} className="flex items-start justify-between gap-3 px-5 py-3.5">
            <div className="min-w-0">
              {isCustomer ? (
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                    {CUSTOMER_NOTE_TYPES.find((type) => type.value === note.note_type)?.label ??
                      note.note_type}
                  </span>
                  {note.subject ? (
                    <span className="text-sm font-semibold text-slate-900">{note.subject}</span>
                  ) : null}
                </div>
              ) : null}
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{note.body}</p>
              <p className="mt-1 text-xs text-slate-500">
                {isCustomer && note.contacted_on ? `${formatDate(note.contacted_on)} · ` : ""}
                {note.created_by_name ?? "System"} · {formatDateTime(note.created_at)}
              </p>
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
          </li>
        ))}
        {notes.length === 0 ? (
          <li className="px-5 py-8 text-center text-sm text-slate-500">
            {isCustomer
              ? "No notes yet. Record a call, email or conversation so the history stays with the customer."
              : "No notes on this record yet."}
          </li>
        ) : null}
      </ul>

      <ConfirmDialog
        open={Boolean(target)}
        title="Delete note?"
        description="This permanently removes the note from this record. It cannot be undone."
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
    </section>
  );
}
