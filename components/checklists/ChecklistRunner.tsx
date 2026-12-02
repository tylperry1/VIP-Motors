"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ChecklistDetail, ChecklistItem } from "@/lib/checklists";
import { AlertIcon, CheckCircleIcon, FileIcon, PencilIcon, PlusIcon, TrashIcon } from "@/components/Icons";
import { formatDate, formatDateTime } from "@/lib/format";

type Props = {
  checklist: ChecklistDetail;
  isAdmin: boolean;
};

type Feedback = { tone: "ok" | "error"; text: string } | null;

async function send(url: string, method: string, body: unknown): Promise<{ ok: boolean; error?: string; data?: unknown }> {
  try {
    const response = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) return { ok: false, error: payload.error ?? "Unable to save. Please try again." };
    return { ok: true, data: payload };
  } catch {
    return { ok: false, error: "Network error. Please try again." };
  }
}

export function ChecklistRunner({ checklist, isAdmin }: Props) {
  const [items, setItems] = useState<ChecklistItem[]>(checklist.items);
  const [notes, setNotes] = useState(checklist.notes ?? "");
  const [savedNotes, setSavedNotes] = useState(checklist.notes ?? "");
  const [notesSaving, setNotesSaving] = useState(false);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(checklist.items.map((item) => [item.id, item.note ?? ""])),
  );
  const [feedback, setFeedback] = useState<Feedback>(null);

  const [settings, setSettings] = useState({
    review_status: checklist.review_status,
    last_reviewed_at: checklist.last_reviewed_at ? checklist.last_reviewed_at.slice(0, 10) : "",
    instructions: checklist.instructions ?? "",
    disclaimer: checklist.disclaimer ?? "",
  });
  const [settingsSaving, setSettingsSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ label: "", detail: "", source_note: "" });
  const [newItem, setNewItem] = useState({ label: "", detail: "", source_note: "" });
  const [adding, setAdding] = useState(false);

  const completed = useMemo(() => items.filter((item) => item.is_complete).length, [items]);
  const percent = items.length === 0 ? 0 : Math.round((completed / items.length) * 100);

  function patchItemLocal(itemId: string, patch: Partial<ChecklistItem>) {
    setItems((current) => current.map((item) => (item.id === itemId ? { ...item, ...patch } : item)));
  }

  async function toggle(item: ChecklistItem) {
    const next = !item.is_complete;
    patchItemLocal(item.id, {
      is_complete: next,
      completed_at: next ? new Date().toISOString() : null,
      completed_by_name: next ? "Saving…" : null,
    });
    setPending((current) => ({ ...current, [item.id]: true }));
    const result = await send(`/api/checklists/${checklist.template_key}/items/${item.id}`, "PATCH", {
      is_complete: next,
    });
    setPending((current) => ({ ...current, [item.id]: false }));
    if (!result.ok) {
      patchItemLocal(item.id, {
        is_complete: item.is_complete,
        completed_at: item.completed_at,
        completed_by_name: item.completed_by_name,
      });
      setFeedback({ tone: "error", text: result.error ?? "Unable to save." });
      return;
    }
    const saved = (result.data as { item?: ChecklistItem } | undefined)?.item;
    if (saved) patchItemLocal(item.id, saved);
    setFeedback(null);
  }

  async function saveItemNote(item: ChecklistItem) {
    const draft = noteDrafts[item.id] ?? "";
    if (draft === (item.note ?? "")) return;
    const result = await send(`/api/checklists/${checklist.template_key}/items/${item.id}`, "PATCH", { note: draft });
    if (!result.ok) {
      setFeedback({ tone: "error", text: result.error ?? "Unable to save the note." });
      return;
    }
    patchItemLocal(item.id, { note: draft.trim() ? draft.trim() : null });
    setFeedback({ tone: "ok", text: "Item note saved." });
  }

  async function saveNotes() {
    setNotesSaving(true);
    const result = await send(`/api/checklists/${checklist.template_key}/notes`, "PUT", { notes });
    setNotesSaving(false);
    if (!result.ok) {
      setFeedback({ tone: "error", text: result.error ?? "Unable to save notes." });
      return;
    }
    setSavedNotes(notes);
    setFeedback({ tone: "ok", text: "Internal notes saved." });
  }

  async function saveSettings() {
    setSettingsSaving(true);
    const result = await send(`/api/checklists/${checklist.template_key}`, "PATCH", {
      review_status: settings.review_status,
      last_reviewed_at: settings.last_reviewed_at || null,
      instructions: settings.instructions,
      disclaimer: settings.disclaimer,
    });
    setSettingsSaving(false);
    if (!result.ok) {
      setFeedback({ tone: "error", text: result.error ?? "Unable to save settings." });
      return;
    }
    setFeedback({ tone: "ok", text: "Checklist settings saved." });
  }

  async function addItem() {
    if (!newItem.label.trim()) return;
    setAdding(true);
    const result = await send(`/api/checklists/${checklist.template_key}/items`, "POST", newItem);
    setAdding(false);
    if (!result.ok) {
      setFeedback({ tone: "error", text: result.error ?? "Unable to add the item." });
      return;
    }
    const created = (result.data as { item?: ChecklistItem } | undefined)?.item;
    if (created) {
      setItems((current) => [...current, created]);
      setNoteDrafts((current) => ({ ...current, [created.id]: "" }));
    }
    setNewItem({ label: "", detail: "", source_note: "" });
    setFeedback({ tone: "ok", text: "Checklist item added." });
  }

  async function saveItemEdit(item: ChecklistItem) {
    const result = await send(`/api/checklists/${checklist.template_key}/items/${item.id}`, "PATCH", editDraft);
    if (!result.ok) {
      setFeedback({ tone: "error", text: result.error ?? "Unable to save the item." });
      return;
    }
    const saved = (result.data as { item?: ChecklistItem } | undefined)?.item;
    if (saved) patchItemLocal(item.id, saved);
    setEditingId(null);
    setFeedback({ tone: "ok", text: "Item updated." });
  }

  async function removeItem(item: ChecklistItem) {
    if (!window.confirm(`Remove "${item.label}" from this checklist?`)) return;
    const result = await send(`/api/checklists/${checklist.template_key}/items/${item.id}`, "DELETE", {});
    if (!result.ok) {
      setFeedback({ tone: "error", text: result.error ?? "Unable to remove the item." });
      return;
    }
    setItems((current) => current.filter((entry) => entry.id !== item.id));
    setFeedback({ tone: "ok", text: "Item removed from the checklist." });
  }

  const needsReview = checklist.review_status === "needs_review";

  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/checklists" className="text-sm font-medium text-slate-500 hover:text-slate-700">
        ← All checklists
      </Link>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{checklist.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-medium">
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">
              {checklist.state_code ?? "Multi-state"}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 ring-1 ring-inset ${
                needsReview
                  ? "bg-amber-50 text-amber-800 ring-amber-200"
                  : "bg-emerald-50 text-emerald-700 ring-emerald-200"
              }`}
            >
              {needsReview ? <AlertIcon className="h-3.5 w-3.5" /> : <CheckCircleIcon className="h-3.5 w-3.5" />}
              {needsReview ? "Needs Review" : "Sourced"}
            </span>
            {checklist.last_reviewed_at ? (
              <span className="text-slate-500">Last reviewed {formatDate(checklist.last_reviewed_at)}</span>
            ) : null}
          </div>
        </div>
        <div className="w-full sm:w-48">
          <div className="flex items-baseline justify-between text-xs font-medium text-slate-500">
            <span>
              {completed} / {items.length}
            </span>
            <span>{percent}%</span>
          </div>
          <div
            className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Checklist completion"
          >
            <div
              className={`h-full rounded-full transition-all ${percent === 100 ? "bg-emerald-500" : "bg-brand-500"}`}
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      </div>

      {feedback ? (
        <p
          role="status"
          className={`mt-4 rounded-lg px-3 py-2 text-sm font-medium ${
            feedback.tone === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
          }`}
        >
          {feedback.text}
        </p>
      ) : null}

      {needsReview ? (
        <div className="mt-4 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="text-sm text-amber-900">
            <p className="font-semibold">Needs Review</p>
            <p className="mt-1 leading-relaxed">
              {checklist.disclaimer ??
                "This checklist is a working template. Confirm requirements with the relevant agency before relying on it."}
            </p>
          </div>
        </div>
      ) : null}

      {checklist.instructions ? (
        <section className="card mt-4 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Instructions</h2>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-600">{checklist.instructions}</p>
        </section>
      ) : null}

      <section className="card mt-4 overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Checklist</h2>
          <p className="mt-1 text-xs text-slate-500">
            Every item saves as it is ticked, so progress survives a refresh or signing out.
          </p>
        </div>

        <ul className="divide-y divide-slate-100">
          {items.map((item) => {
            const isEditing = editingId === item.id;
            return (
              <li key={item.id} className="px-4 py-4 sm:px-5">
                <div className="flex items-start gap-3">
                  <input
                    id={`item-${item.id}`}
                    type="checkbox"
                    checked={item.is_complete}
                    disabled={pending[item.id]}
                    onChange={() => toggle(item)}
                    className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />

                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <div className="space-y-2">
                        <input
                          className="input"
                          value={editDraft.label}
                          onChange={(event) => setEditDraft((draft) => ({ ...draft, label: event.target.value }))}
                          aria-label="Item label"
                        />
                        <textarea
                          className="input min-h-[70px]"
                          value={editDraft.detail}
                          onChange={(event) => setEditDraft((draft) => ({ ...draft, detail: event.target.value }))}
                          placeholder="Detail shown under the item (optional)"
                          aria-label="Item detail"
                        />
                        <input
                          className="input"
                          value={editDraft.source_note}
                          onChange={(event) => setEditDraft((draft) => ({ ...draft, source_note: event.target.value }))}
                          placeholder="Source note (optional)"
                          aria-label="Item source note"
                        />
                        <div className="flex gap-2">
                          <button type="button" className="btn-primary px-3 py-1.5 text-xs" onClick={() => saveItemEdit(item)}>
                            Save item
                          </button>
                          <button
                            type="button"
                            className="btn-secondary px-3 py-1.5 text-xs"
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <label
                          htmlFor={`item-${item.id}`}
                          className={`block cursor-pointer text-sm font-medium leading-snug ${
                            item.is_complete ? "text-slate-500 line-through" : "text-slate-900"
                          }`}
                        >
                          {item.label}
                        </label>
                        {item.detail ? (
                          <p className="mt-1 text-xs leading-relaxed text-slate-500">{item.detail}</p>
                        ) : null}
                        {item.source_note ? (
                          <p className="mt-1 text-[11px] italic leading-relaxed text-slate-400">{item.source_note}</p>
                        ) : null}
                        {item.is_complete && item.completed_by_name ? (
                          <p className="mt-1 text-[11px] text-emerald-700">
                            Completed by {item.completed_by_name}
                            {item.completed_at ? ` · ${formatDateTime(item.completed_at)}` : ""}
                          </p>
                        ) : null}

                        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                          <input
                            className="input max-w-md py-1.5 text-xs"
                            placeholder="Add a note for this item (optional)"
                            value={noteDrafts[item.id] ?? ""}
                            aria-label={`Note for ${item.label}`}
                            onChange={(event) =>
                              setNoteDrafts((current) => ({ ...current, [item.id]: event.target.value }))
                            }
                            onBlur={() => saveItemNote(item)}
                          />
                          {isAdmin ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                className="icon-button"
                                aria-label={`Edit ${item.label}`}
                                onClick={() => {
                                  setEditingId(item.id);
                                  setEditDraft({
                                    label: item.label,
                                    detail: item.detail ?? "",
                                    source_note: item.source_note ?? "",
                                  });
                                }}
                              >
                                <PencilIcon className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                className="icon-button hover:text-red-600"
                                aria-label={`Remove ${item.label}`}
                                onClick={() => removeItem(item)}
                              >
                                <TrashIcon className="h-4 w-4" />
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </li>
            );
          })}

          {items.length === 0 ? (
            <li className="px-5 py-8 text-center text-sm text-slate-500">This checklist has no items yet.</li>
          ) : null}
        </ul>

        {isAdmin ? (
          <div className="border-t border-slate-200 bg-slate-50/60 px-4 py-4 sm:px-5">
            <h3 className="text-sm font-semibold text-slate-900">Add a checklist item</h3>
            <div className="mt-2 space-y-2">
              <input
                className="input"
                placeholder="Task description"
                value={newItem.label}
                aria-label="New item label"
                onChange={(event) => setNewItem((draft) => ({ ...draft, label: event.target.value }))}
              />
              <input
                className="input"
                placeholder="Detail (optional)"
                value={newItem.detail}
                aria-label="New item detail"
                onChange={(event) => setNewItem((draft) => ({ ...draft, detail: event.target.value }))}
              />
              <input
                className="input"
                placeholder="Source or reason (optional)"
                value={newItem.source_note}
                aria-label="New item source note"
                onChange={(event) => setNewItem((draft) => ({ ...draft, source_note: event.target.value }))}
              />
              <button
                type="button"
                className="btn-primary px-3 py-2 text-xs"
                onClick={addItem}
                disabled={adding || !newItem.label.trim()}
              >
                <PlusIcon className="h-3.5 w-3.5" />
                {adding ? "Adding…" : "Add item"}
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="card mt-4">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Internal notes</h2>
            <p className="mt-1 text-xs text-slate-500">Shared with everyone working this checklist.</p>
          </div>
          <button
            type="button"
            className="btn-primary px-3 py-2 text-xs"
            onClick={saveNotes}
            disabled={notesSaving || notes === savedNotes}
          >
            {notesSaving ? "Saving…" : "Save notes"}
          </button>
        </div>
        <div className="px-5 py-4">
          <textarea
            className="input min-h-[110px]"
            placeholder="Deal-specific notes, missing paperwork, contact names…"
            value={notes}
            aria-label="Internal checklist notes"
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
      </section>

      {checklist.related.length > 0 ? (
        <section className="card mt-4">
          <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">Related documents</h2>
          <ul className="divide-y divide-slate-100">
            {checklist.related.map((resource) => (
              <li key={resource.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                    <FileIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <Link href={`/resources/${resource.id}`} className="block truncate text-sm font-medium text-slate-800 hover:text-brand-700">
                      {resource.title}
                    </Link>
                    <p className="truncate text-[11px] text-slate-500">{resource.original_filename}</p>
                  </div>
                </div>
                <Link href={`/resources/${resource.id}`} className="btn-secondary shrink-0 px-3 py-1.5 text-xs">
                  Open
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {checklist.source_note ? (
        <p className="mt-4 text-xs leading-relaxed text-slate-500">Source: {checklist.source_note}</p>
      ) : null}

      {isAdmin ? (
        <section className="card mt-4">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Checklist settings</h2>
            <p className="mt-1 text-xs text-slate-500">Administrator only. Changes apply to everyone.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2">
            <div>
              <label htmlFor="review-status" className="label">
                Review status
              </label>
              <select
                id="review-status"
                className="input"
                value={settings.review_status}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    review_status: event.target.value as "verified" | "needs_review",
                  }))
                }
              >
                <option value="verified">Sourced</option>
                <option value="needs_review">Needs Review</option>
              </select>
            </div>
            <div>
              <label htmlFor="reviewed-at" className="label">
                Last reviewed
              </label>
              <input
                id="reviewed-at"
                type="date"
                className="input"
                value={settings.last_reviewed_at}
                onChange={(event) => setSettings((current) => ({ ...current, last_reviewed_at: event.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="instructions" className="label">
                Instructions
              </label>
              <textarea
                id="instructions"
                className="input min-h-[90px]"
                value={settings.instructions}
                onChange={(event) => setSettings((current) => ({ ...current, instructions: event.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="disclaimer" className="label">
                Disclaimer
              </label>
              <textarea
                id="disclaimer"
                className="input min-h-[70px]"
                value={settings.disclaimer}
                onChange={(event) => setSettings((current) => ({ ...current, disclaimer: event.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <button type="button" className="btn-primary" onClick={saveSettings} disabled={settingsSaving}>
                {settingsSaving ? "Saving…" : "Save settings"}
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
