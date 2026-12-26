"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon, XIcon } from "./Icons";
import type { BulkOperationResult, BulkPreview, BulkRecordType } from "@/lib/bulk-action-types";

export type BulkSelectionItem = {
  id: string;
  label: string;
  detail?: string | null;
};

type BulkSelectionContextValue = {
  enabled: boolean;
  active: boolean;
  setActive: (value: boolean) => void;
  selected: Set<string>;
  selectedIds: string[];
  selectedCount: number;
  allSelected: boolean;
  toggle: (id: string) => void;
  toggleAll: () => void;
  clearSelection: () => void;
  openConfirm: (mode?: "archive" | "delete" | "both") => void;
  items: BulkSelectionItem[];
  recordType: BulkRecordType;
};

const BulkSelectionContext = createContext<BulkSelectionContextValue | null>(null);

export function useBulkSelection(): BulkSelectionContextValue | null {
  return useContext(BulkSelectionContext);
}

async function readResponse(response: Response): Promise<Record<string, unknown>> {
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "The bulk action could not be completed.");
  }
  return data;
}

export function BulkSelectionProvider({
  recordType,
  items,
  canArchive,
  canDeletePermanent,
  onCompleted,
  children,
}: {
  recordType: BulkRecordType;
  items: BulkSelectionItem[];
  canArchive: boolean;
  canDeletePermanent: boolean;
  onCompleted?: (ids: string[]) => void;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [active, setActiveState] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [preview, setPreview] = useState<BulkPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"archive" | "delete" | null>(null);
  const [dialogMode, setDialogMode] = useState<"archive" | "delete" | "both">("both");
  const [acknowledged, setAcknowledged] = useState(false);
  const [deleteText, setDeleteText] = useState("");

  const enabled = canArchive || canDeletePermanent;
  const itemIds = useMemo(() => items.map((item) => item.id), [items]);
  const selectedIds = useMemo(() => itemIds.filter((id) => selected.has(id)), [itemIds, selected]);
  const selectedCount = selectedIds.length;
  const allSelected = items.length > 0 && selectedCount === items.length;
  const busy = busyAction !== null;

  useEffect(() => {
    if (!active) return;
    const valid = new Set(itemIds);
    setSelected((current) => {
      const next = new Set(Array.from(current).filter((id) => valid.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [active, itemIds]);

  useEffect(() => {
    if (!dialogOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) {
        setDialogOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialogOpen, busy]);

  const setActive = useCallback((value: boolean) => {
    setActiveState(value);
    if (value) {
      setNotice(null);
    } else {
      setSelected(new Set());
    }
  }, []);

  const toggle = useCallback((id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    setSelected((current) => {
      const all = items.length > 0 && items.every((item) => current.has(item.id));
      return all ? new Set() : new Set(items.map((item) => item.id));
    });
  }, [items]);

  const clearSelection = useCallback(() => setSelected(new Set()), []);

  const openConfirm = useCallback(async (mode: "archive" | "delete" | "both" = "both") => {
    const ids = itemIds.filter((id) => selected.has(id));
    if (ids.length === 0) return;
    setDialogMode(recordType === "vehicle" ? "archive" : mode);
    setDialogOpen(true);
    setPreview(null);
    setPreviewError(null);
    setActionError(null);
    setAcknowledged(false);
    setDeleteText("");
    setPreviewLoading(true);
    try {
      const response = await fetch("/api/bulk-actions/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordType, ids }),
      });
      const data = await readResponse(response);
      setPreview(data.preview as BulkPreview);
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : "Unable to check the selected records.");
    } finally {
      setPreviewLoading(false);
    }
  }, [itemIds, recordType, selected]);

  const finishSuccess = useCallback(
    (result: BulkOperationResult, ids: string[]) => {
      setNotice(result.message);
      setDialogOpen(false);
      setActiveState(false);
      setSelected(new Set());
      setPreview(null);
      onCompleted?.(ids);
      router.refresh();
    },
    [onCompleted, router],
  );

  const runAction = useCallback(
    async (kind: "archive" | "delete") => {
      const ids = selectedIds;
      if (!acknowledged || ids.length === 0 || busy) return;
      if (kind === "delete" && deleteText !== "DELETE") return;
      setActionError(null);
      setBusyAction(kind);
      try {
        const response = await fetch(kind === "archive" ? "/api/bulk-actions/archive" : "/api/bulk-actions/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recordType,
            ids,
            ...(kind === "delete" ? { confirm: true } : {}),
          }),
        });
        const data = await readResponse(response);
        finishSuccess(data as unknown as BulkOperationResult, ids);
      } catch (error) {
        const message = error instanceof Error ? error.message : "The bulk action failed.";
        setActionError(`0 of ${ids.length} records processed. ${message} No records were changed.`);
      } finally {
        setBusyAction(null);
      }
    },
    [acknowledged, busy, deleteText, finishSuccess, recordType, selectedIds],
  );

  const closeDialog = useCallback(() => {
    if (busy) return;
    setDialogOpen(false);
    setPreview(null);
    setPreviewError(null);
    setActionError(null);
  }, [busy]);

  const value: BulkSelectionContextValue = {
    enabled,
    active: active && enabled,
    setActive,
    selected,
    selectedIds,
    selectedCount,
    allSelected,
    toggle,
    toggleAll,
    clearSelection,
    openConfirm,
    items,
    recordType,
  };

  const recordNoun = preview
    ? preview.count === 1
      ? preview.label.toLowerCase()
      : preview.pluralLabel.toLowerCase()
    : null;

  return (
    <BulkSelectionContext.Provider value={value}>
      {notice ? (
        <div
          role="status"
          className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900"
        >
          <div className="flex items-start gap-2">
            <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="icon-button"
            aria-label="Dismiss message"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {children}

      <BulkConfirmDialog open={dialogOpen} title="Confirm bulk action" onClose={closeDialog} busy={busy}>
        {previewLoading ? (
          <div className="space-y-2 py-4 text-sm text-slate-600" aria-live="polite">
            <p className="font-semibold text-slate-900">Checking selected records and connected information…</p>
            <p>No records have been changed yet.</p>
          </div>
        ) : previewError ? (
          <div className="space-y-4">
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span>0 records processed. {previewError} No records were changed.</span>
            </div>
            <div className="flex justify-end">
              <button type="button" className="btn-secondary w-full sm:w-auto" onClick={closeDialog}>
                Close
              </button>
            </div>
          </div>
        ) : preview ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-sm font-bold text-slate-900">
                {preview.count} {recordNoun} selected
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                Record type: {preview.pluralLabel}
                {preview.count > 1 ? ` · ${preview.count} records selected` : " · 1 record selected"}
              </p>
              <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto text-sm text-slate-700">
                {preview.items.slice(0, 8).map((item) => (
                  <li key={item.id} className="break-words">
                    • {item.label}
                    {item.detail ? <span className="text-slate-500"> — {item.detail}</span> : null}
                  </li>
                ))}
              </ul>
              {preview.items.length > 8 ? (
                <p className="mt-1 text-xs text-slate-500">+ {preview.items.length - 8} more selected records</p>
              ) : null}
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Related records that may be affected
              </p>
              {preview.dependencies.length === 0 ? (
                <p className="mt-1 text-sm text-slate-600">No linked records were detected for this selection.</p>
              ) : (
                <ul className="mt-2 grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
                  {preview.dependencies.map((dependency) => (
                    <li
                      key={dependency.label}
                      className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-slate-700"
                    >
                      <span>{dependency.label}</span>
                      <span className="font-semibold text-slate-900">{dependency.count}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1.5 text-xs text-slate-500">
                Archiving preserves linked records wherever possible. Permanent deletion is blocked when connected
                history must be kept.
              </p>
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">Deletion may affect connected information.</p>
                <p className="mt-0.5 text-xs">
                  Archived records move to Recently Deleted and can be restored by an administrator. Permanent
                  deletion cannot be undone.
                </p>
              </div>
            </div>

            {preview.warnings.length > 0 ? (
              <ul className="list-disc space-y-1 pl-5 text-xs text-slate-600">
                {preview.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}

            {preview.archiveBlockReasons.length > 0 ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
                <p className="font-semibold">Some records cannot be deleted until dependencies are resolved:</p>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
                  {preview.archiveBlockReasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {preview.adminCanDelete && preview.deleteBlockReasons.length > 0 ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
                <p className="font-semibold">Permanent deletion is blocked for some records:</p>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
                  {preview.deleteBlockReasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-800">
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
                disabled={busy}
              />
              <span>
                I understand this action applies to {preview.count} selected record{preview.count === 1 ? "" : "s"} and
                may affect connected information.
              </span>
            </label>

            {actionError ? (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            ) : null}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary w-full sm:w-auto" onClick={closeDialog} disabled={busy}>
                Cancel
              </button>
              {preview.canArchive && dialogMode !== "delete" ? (
                <button
                  type="button"
                  className="btn-primary w-full sm:w-auto"
                  onClick={() => void runAction("archive")}
                  disabled={!preview.canArchiveAll || !acknowledged || busy}
                >
                  {busyAction === "archive" ? "Archiving…" : `${preview.archiveLabel} (${preview.count})`}
                </button>
              ) : null}
            </div>

            {preview.adminCanDelete && dialogMode !== "archive" ? (
              <div className="rounded-lg border border-red-200 bg-red-50/60 p-3">
                <p className="text-sm font-bold text-red-900">Administrator: permanent deletion</p>
                <p className="mt-1 text-xs text-red-800">
                  Permanently remove these records from the database. This is only available when no linked records
                  block it, and it cannot be undone.
                </p>
                <label htmlFor="bulk-permanent-delete-confirm" className="label mt-3 text-red-900">
                  Type DELETE to confirm permanent deletion
                </label>
                <input
                  id="bulk-permanent-delete-confirm"
                  className="input"
                  value={deleteText}
                  onChange={(event) => setDeleteText(event.target.value)}
                  placeholder="DELETE"
                  autoComplete="off"
                  disabled={!preview.canDeleteAll || busy}
                />
                <button
                  type="button"
                  className="btn-danger mt-3 w-full"
                  onClick={() => void runAction("delete")}
                  disabled={!preview.canDeleteAll || !acknowledged || deleteText !== "DELETE" || busy}
                >
                  {busyAction === "delete" ? "Deleting…" : `Delete permanently (${preview.count})`}
                </button>
                {!preview.canDeleteAll ? (
                  <p className="mt-2 text-xs font-medium text-red-800">
                    Permanent deletion is unavailable because linked records must be preserved. Archive instead.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </BulkConfirmDialog>
    </BulkSelectionContext.Provider>
  );
}

export function BulkActionBar() {
  const router = useRouter();
  const ctx = useBulkSelection();
  if (!ctx || !ctx.enabled) return null;
  const { active, setActive, selectedCount, allSelected, toggleAll, clearSelection, openConfirm, items, selectedIds, recordType } =
    ctx;

  if (!active && items.length === 0) return null;

  if (!active) {
    return (
      <div className="mt-4 flex justify-end">
        <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setActive(true)}>
          {recordType === "vehicle" ? "Select Vehicles" : "Select Records"}
        </button>
      </div>
    );
  }

  if (recordType === "vehicle") {
    const mergeHref = `/vehicles/merge?ids=${encodeURIComponent(selectedIds.join(","))}`;
    return (
      <div
        className="z-30 mt-4 rounded-xl border border-brand-200 bg-white/95 p-3 shadow-lg backdrop-blur lg:sticky lg:top-[calc(4.5rem+env(safe-area-inset-top))]"
        role="region"
        aria-label="Vehicle bulk actions"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full bg-brand-600 px-2 text-sm font-bold text-white">
              {selectedCount}
            </span>
            <div>
              <p className="text-sm font-bold text-slate-900" aria-live="polite">
                {selectedCount} vehicle{selectedCount === 1 ? "" : "s"} selected
              </p>
              <p className="hidden text-xs text-slate-500 sm:block">
                Archive, review for duplicates, or start a controlled merge. Each action has its own confirmation.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 sm:flex sm:flex-wrap sm:justify-end">
            <button type="button" className="btn-secondary w-full sm:w-auto" onClick={toggleAll}>
              {allSelected ? "Clear all" : "Select All"}
            </button>
            <button
              type="button"
              className="btn-secondary w-full sm:w-auto"
              onClick={() => {
                clearSelection();
                setActive(false);
              }}
            >
              Cancel Selection
            </button>
            <button
              type="button"
              className="btn-secondary w-full sm:w-auto"
              onClick={() => router.push(mergeHref)}
              disabled={selectedCount === 0}
            >
              Review Potential Duplicates
            </button>
            <button
              type="button"
              className="btn-secondary w-full sm:w-auto"
              onClick={() => router.push(mergeHref)}
              disabled={selectedCount < 2}
            >
              Merge Duplicate Vehicles
            </button>
            <button
              type="button"
              className="btn-primary w-full sm:w-auto"
              onClick={() => void openConfirm("archive")}
              disabled={selectedCount === 0}
            >
              Archive Selected Vehicles
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="z-30 mt-4 rounded-xl border border-brand-200 bg-white/95 p-3 shadow-lg backdrop-blur lg:sticky lg:top-[calc(4.5rem+env(safe-area-inset-top))]"
      role="region"
      aria-label="Bulk actions"
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full bg-brand-600 px-2 text-sm font-bold text-white">
              {selectedCount}
            </span>
            <div>
              <p className="text-sm font-bold text-slate-900" aria-live="polite">
                {selectedCount} record{selectedCount === 1 ? "" : "s"} selected
              </p>
              <p className="hidden text-xs text-slate-500 sm:block">Use checkboxes to add or remove records.</p>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end">
          <button
            type="button"
            className="btn-secondary order-1 w-full whitespace-nowrap sm:w-auto"
            onClick={toggleAll}
            disabled={items.length === 0}
          >
            {allSelected ? "Clear all" : "Select All"}
          </button>
          <button
            type="button"
            className="btn-secondary order-2 w-full whitespace-nowrap sm:order-3 sm:w-auto"
            onClick={() => {
              clearSelection();
              setActive(false);
            }}
          >
            Cancel Selection
          </button>
          <button
            type="button"
            className="btn-danger order-3 col-span-2 w-full whitespace-nowrap sm:order-2 sm:w-auto"
            onClick={() => void openConfirm()}
            disabled={selectedCount === 0}
          >
            Delete Selected
          </button>
        </div>
        {selectedIds.length > 0 ? (
          <p className="hidden text-xs text-slate-500 sm:block">
            {selectedCount} of {items.length} listed record{items.length === 1 ? "" : "s"} selected.
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function BulkSelectCheckbox({ id, label }: { id: string; label: string }) {
  const ctx = useBulkSelection();
  if (!ctx?.active) return null;
  const checked = ctx.selected.has(id);
  return (
    <label className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        checked={checked}
        onChange={() => ctx.toggle(id)}
        aria-label={`Select ${label}`}
        className="h-5 w-5 cursor-pointer rounded border-slate-300 accent-blue-700"
      />
    </label>
  );
}

export function BulkSelectHeader() {
  const ctx = useBulkSelection();
  if (!ctx?.active) return null;
  return (
    <th scope="col" className="w-12 px-2 py-3">
      <label
        className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center"
        title={ctx.allSelected ? "Deselect all" : "Select all"}
      >
        <input
          type="checkbox"
          checked={ctx.allSelected}
          onChange={ctx.toggleAll}
          disabled={ctx.items.length === 0}
          aria-label={ctx.allSelected ? "Deselect all records" : "Select all records"}
          className="h-5 w-5 cursor-pointer rounded border-slate-300 accent-blue-700"
        />
      </label>
    </th>
  );
}

export function BulkSelectCell({
  id,
  label,
  disabled = false,
}: {
  id: string;
  label: string;
  disabled?: boolean;
}) {
  const ctx = useBulkSelection();
  if (!ctx?.active) return null;
  if (disabled) {
    return <td className="w-12 px-2 py-3 align-top" aria-label="Archived records cannot be selected" />;
  }
  return (
    <td className="w-12 px-2 py-3 align-top">
      <BulkSelectCheckbox id={id} label={label} />
    </td>
  );
}

export function BulkConfirmDialog({
  open,
  title,
  description,
  onClose,
  busy = false,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  busy?: boolean;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center overflow-y-auto sm:items-center sm:px-4 sm:py-6">
      <button
        type="button"
        aria-label="Close dialog"
        className="fixed inset-0 bg-slate-900/60"
        onClick={() => {
          if (!busy) onClose();
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-4 shadow-xl sm:rounded-xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">{title}</h2>
            {description ? <p className="mt-0.5 text-xs text-slate-500">{description}</p> : null}
          </div>
          <button
            type="button"
            className="icon-button shrink-0"
            onClick={onClose}
            disabled={busy}
            aria-label="Close dialog"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}
