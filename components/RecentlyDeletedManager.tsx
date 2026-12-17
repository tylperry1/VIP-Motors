"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { BulkConfirmDialog } from "./BulkSelection";
import {
  BULK_RECORD_META,
  BULK_RECORD_TYPES,
  type BulkOperationResult,
  type BulkRecordType,
  type DeletedRecordRow,
} from "@/lib/bulk-action-types";
import { formatDateTime } from "@/lib/format";

type PendingAction = {
  kind: "restore" | "delete";
  item: DeletedRecordRow;
};

export function RecentlyDeletedManager({ initialItems }: { initialItems: DeletedRecordRow[] }) {
  const router = useRouter();
  const [items, setItems] = useState<DeletedRecordRow[]>(initialItems);

  useEffect(() => {
    setItems(initialItems);
  }, [initialItems]);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const grouped = useMemo(() => {
    return BULK_RECORD_TYPES.map((type) => ({
      type,
      meta: BULK_RECORD_META[type],
      rows: items.filter((item) => item.recordType === type),
    })).filter((group) => group.rows.length > 0);
  }, [items]);

  function openAction(kind: "restore" | "delete", item: DeletedRecordRow) {
    setPending({ kind, item });
    setAcknowledged(false);
    setDeleteText("");
    setError(null);
  }

  async function runPending() {
    if (!pending || !acknowledged || busy) return;
    if (pending.kind === "delete" && deleteText !== "DELETE") return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(pending.kind === "restore" ? "/api/bulk-actions/restore" : "/api/bulk-actions/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recordType: pending.item.recordType,
          ids: [pending.item.id],
          ...(pending.kind === "delete" ? { confirm: true, deletedOnly: true } : {}),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as Partial<BulkOperationResult> & { error?: string };
      if (!response.ok) {
        setError(`0 of 1 records processed. ${data.error ?? "The action could not be completed."} No records were changed.`);
        return;
      }
      const message = data.message ?? (pending.kind === "restore" ? "Record restored." : "Record permanently deleted.");
      const affectedIds = Array.isArray(data.affectedIds) ? data.affectedIds : [pending.item.id];
      setItems((current) => current.filter((item) => !affectedIds.includes(item.id)));
      setNotice(message);
      setPending(null);
      router.refresh();
    } catch {
      setError("0 of 1 records processed. Network error. No records were changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {notice ? (
        <div
          role="status"
          className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900"
        >
          <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      {items.length === 0 ? (
        <div className="card p-8 text-center text-sm text-slate-500">
          Recently Deleted is empty. Archived records stay recoverable here until an administrator permanently deletes
          them.
        </div>
      ) : (
        <div className="space-y-6">
          {grouped.map((group) => (
            <section key={group.type} aria-labelledby={`deleted-group-${group.type}`}>
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 id={`deleted-group-${group.type}`} className="text-lg font-bold text-slate-900">
                    {group.meta.pluralLabel}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">{group.meta.deletedPageDetail}</p>
                </div>
                <span className="text-xs font-semibold text-slate-500">
                  {group.rows.length} record{group.rows.length === 1 ? "" : "s"}
                </span>
              </div>
              <ul className="mt-3 space-y-2">
                {group.rows.map((item) => (
                  <li key={`${item.recordType}-${item.id}`} className="card p-3 sm:p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-bold text-slate-900">{item.label}</p>
                        {item.detail ? <p className="mt-0.5 break-words text-xs text-slate-600">{item.detail}</p> : null}
                        <p className="mt-1 text-xs text-slate-500">
                          Deleted {formatDateTime(item.deletedAt)}
                          {item.deletedByName ? ` by ${item.deletedByName}` : ""}
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
                        <button
                          type="button"
                          className="btn-secondary min-h-[44px] w-full sm:w-auto"
                          onClick={() => openAction("restore", item)}
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          className="btn-danger min-h-[44px] w-full sm:w-auto"
                          onClick={() => openAction("delete", item)}
                        >
                          Delete Permanently
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <BulkConfirmDialog
        open={pending !== null}
        title={
          pending
            ? pending.kind === "restore"
              ? `Restore this ${BULK_RECORD_META[pending.item.recordType].label.toLowerCase()}?`
              : `Permanently delete this ${BULK_RECORD_META[pending.item.recordType].label.toLowerCase()}?`
            : ""
        }
        onClose={() => {
          if (!busy) setPending(null);
        }}
        busy={busy}
      >
        {pending ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-sm font-bold text-slate-900">{pending.item.label}</p>
              {pending.item.detail ? <p className="mt-0.5 text-xs text-slate-600">{pending.item.detail}</p> : null}
              <p className="mt-1 text-xs text-slate-500">
                {BULK_RECORD_META[pending.item.recordType].label} · deleted {formatDateTime(pending.item.deletedAt)}
                {pending.item.deletedByName ? ` by ${pending.item.deletedByName}` : ""}
              </p>
            </div>

            {pending.kind === "restore" ? (
              <p className="text-sm text-slate-700">
                {pending.item.recordType === "title_record"
                  ? "Restoring this title record also restores its linked vehicle. Linked history stays intact."
                  : "The record returns to its active list with its connected history preserved."}
              </p>
            ) : (
              <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2.5 text-sm text-red-900">
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">This action cannot be undone.</p>
                  <p className="mt-0.5 text-xs">
                    Permanent deletion may also remove related records. If connected history exists, the database will
                    block the deletion.
                  </p>
                </div>
              </div>
            )}

            <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-800">
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
                disabled={busy}
              />
              <span>
                {pending.kind === "restore"
                  ? "I confirm that I want to restore this record."
                  : "I understand that permanent deletion cannot be undone and may affect connected information."}
              </span>
            </label>

            {pending.kind === "delete" ? (
              <div>
                <label htmlFor="recently-deleted-delete-confirm" className="label">
                  Type DELETE to confirm permanent deletion
                </label>
                <input
                  id="recently-deleted-delete-confirm"
                  className="input"
                  value={deleteText}
                  onChange={(event) => setDeleteText(event.target.value)}
                  placeholder="DELETE"
                  autoComplete="off"
                  disabled={busy}
                />
              </div>
            ) : null}

            {error ? (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : null}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                className="btn-secondary w-full sm:w-auto"
                onClick={() => setPending(null)}
                disabled={busy}
              >
                Cancel
              </button>
              {pending.kind === "restore" ? (
                <button
                  type="button"
                  className="btn-primary min-h-[48px] w-full sm:w-auto"
                  onClick={() => void runPending()}
                  disabled={!acknowledged || busy}
                >
                  {busy ? "Restoring…" : "Restore Record"}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-danger min-h-[48px] w-full sm:w-auto"
                  onClick={() => void runPending()}
                  disabled={!acknowledged || deleteText !== "DELETE" || busy}
                >
                  {busy ? "Deleting…" : "Delete Permanently"}
                </button>
              )}
            </div>
          </div>
        ) : null}
      </BulkConfirmDialog>
    </div>
  );
}
