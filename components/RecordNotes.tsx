"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertIcon, PlusIcon, TrashIcon } from "./Icons";
import { ConfirmDialog } from "./ConfirmDialog";
import { RECORD_NOTE_LABELS } from "@/lib/constants";
import type { RecordNote, RecordNoteType } from "@/lib/record-notes";
import { formatDateTime } from "@/lib/format";

type Props = {
  recordType: RecordNoteType;
  recordId: string;
  notes: RecordNote[];
};

export function RecordNotes({ recordType, recordId, notes }: Props) {
  const router = useRouter();
  const [body, setBody] = useState("");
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
        body: JSON.stringify({ record_type: recordType, record_id: recordId, body }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Unable to add the note.");
        return;
      }
      setBody("");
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
          Add a note to this {RECORD_NOTE_LABELS[recordType].toLowerCase()} record or remove a note that was added by mistake.
        </p>
      </div>

      <form onSubmit={add} className="border-b border-slate-200 bg-slate-50/60 px-5 py-4">
        <label htmlFor="record-note" className="label">
          Add Note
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
          placeholder="What should stay with this record?"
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
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{note.body}</p>
              <p className="mt-1 text-xs text-slate-500">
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
            No notes on this record yet.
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
