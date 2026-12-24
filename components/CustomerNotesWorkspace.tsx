"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { PencilIcon, PlusIcon, TrashIcon, XIcon } from "./Icons";
import type { CustomerNote } from "@/lib/customer-notes";
import { formatDateTime } from "@/lib/format";

export function CustomerNotesWorkspace({
  customerId,
  legacyNotes,
  initialNotes,
  canEdit,
}: {
  customerId: string;
  legacyNotes: string | null;
  initialNotes: CustomerNote[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [notes, setNotes] = useState<CustomerNote[]>(initialNotes);
  const [search, setSearch] = useState("");
  const [body, setBody] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<CustomerNote | null>(null);
  const [editBody, setEditBody] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setNotes(initialNotes);
  }, [initialNotes]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return notes;
    return notes.filter((note) =>
      [note.body, note.created_by_name, note.updated_by_name].filter(Boolean).join(" ").toLowerCase().includes(term),
    );
  }, [notes, search]);

  async function addNote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim()) {
      setError("Enter a note.");
      return;
    }
    setAdding(true);
    setError(null);
    try {
      const response = await fetch(`/api/customers/${customerId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      const data = (await response.json().catch(() => ({}))) as { note?: CustomerNote; error?: string };
      if (!response.ok || !data.note) {
        setError(data.error ?? "Unable to save the note.");
        return;
      }
      setNotes((current) => [data.note!, ...current]);
      setBody("");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setAdding(false);
    }
  }

  async function saveEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    setError(null);
    try {
      const response = await fetch(`/api/customers/${customerId}/notes/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: editBody }),
      });
      const data = (await response.json().catch(() => ({}))) as { note?: CustomerNote; error?: string };
      if (!response.ok || !data.note) {
        setError(data.error ?? "Unable to update the note.");
        return;
      }
      setNotes((current) => current.map((note) => (note.id === data.note!.id ? data.note! : note)));
      setEditing(null);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function remove(note: CustomerNote) {
    if (!window.confirm("Remove this note? The activity history keeps a record that a note was removed.")) return;
    setRemovingId(note.id);
    setError(null);
    try {
      const response = await fetch(`/api/customers/${customerId}/notes/${note.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to remove the note.");
        return;
      }
      setNotes((current) => current.filter((item) => item.id !== note.id));
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <section className="mt-5" aria-label="Notes" data-customer-notes-workspace>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Notes</h2>
          <p className="mt-1 text-sm text-slate-500">Customer notes with timestamps and employee attribution. Use deal, vehicle and title workspaces for structured records.</p>
        </div>
      </div>

      {canEdit ? (
        <form onSubmit={(event) => void addNote(event)} className="card mt-4 p-3 sm:p-4">
          <label htmlFor="new-customer-note" className="label">Add a note</label>
          <textarea id="new-customer-note" className="input min-h-[90px]" value={body} onChange={(event) => setBody(event.target.value)} maxLength={5000} placeholder="Write a note about this customer…" />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-500">{body.length}/5000 characters</span>
            <button type="submit" className="btn-primary" disabled={adding}>
              <PlusIcon className="h-4 w-4" /> {adding ? "Saving…" : "Add Note"}
            </button>
          </div>
          {error && !editing ? <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
        </form>
      ) : null}

      {notes.length > 0 ? (
        <div className="card mt-4 p-3 sm:p-4">
          <label htmlFor="note-search" className="label">Search notes</label>
          <input id="note-search" className="input" placeholder="Search note text or employee…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
      ) : null}

      {legacyNotes ? (
        <article className="card mt-4 border-l-4 border-l-brand-500 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Customer profile note</h3>
              <p className="mt-0.5 text-xs text-slate-500">Existing note saved on the customer profile. Edit it with Edit Customer.</p>
            </div>
          </div>
          <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">{legacyNotes}</p>
        </article>
      ) : null}

      {notes.length === 0 && !legacyNotes ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No notes yet. Add a note to keep customer context with the team.</div>
      ) : notes.length > 0 && filtered.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No notes match this search.</div>
      ) : (
        <div className="mt-4 space-y-3" data-customer-note-list>
          {filtered.map((note) => (
            <article key={note.id} className="card p-4" data-customer-note={note.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="text-xs text-slate-500">
                  {formatDateTime(note.created_at)} · {note.created_by_name || "Unknown employee"}
                  {note.edited ? ` · Edited ${formatDateTime(note.updated_at)}${note.updated_by_name ? ` by ${note.updated_by_name}` : ""}` : ""}
                </p>
                {canEdit ? (
                  <div className="flex gap-1">
                    <button type="button" className="icon-button" aria-label="Edit note" title="Edit note" onClick={() => { setEditing(note); setEditBody(note.body); setError(null); }}>
                      <PencilIcon className="h-4 w-4" />
                    </button>
                    <button type="button" className="icon-button hover:text-red-600" aria-label="Remove note" title="Remove note" disabled={removingId === note.id} onClick={() => void remove(note)}>
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                ) : null}
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-800">{note.body}</p>
            </article>
          ))}
        </div>
      )}

      {editing ? (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/50 px-3 py-6 sm:px-4 sm:py-8">
          <button type="button" aria-label="Close" className="fixed inset-0 cursor-default" onClick={() => setEditing(null)} />
          <div role="dialog" aria-modal="true" aria-label="Edit Note" className="relative my-auto w-full max-w-lg rounded-xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-5" data-edit-note-dialog>
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-bold text-slate-900">Edit Note</h3>
              <button type="button" className="icon-button" onClick={() => setEditing(null)} aria-label="Close"><XIcon className="h-4 w-4" /></button>
            </div>
            <form onSubmit={(event) => void saveEdit(event)} className="mt-4 space-y-3">
              <div>
                <label htmlFor="edit-customer-note" className="label">Note</label>
                <textarea id="edit-customer-note" className="input min-h-[120px]" value={editBody} onChange={(event) => setEditBody(event.target.value)} maxLength={5000} />
              </div>
              {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={() => setEditing(null)} disabled={savingEdit}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={savingEdit}>{savingEdit ? "Saving…" : "Save Changes"}</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
