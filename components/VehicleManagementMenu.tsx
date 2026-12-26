"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon, XIcon } from "./Icons";

type DialogMode = "archive" | "restore" | "permanent" | null;

export type VehicleManagementMenuProps = {
  vehicleId: string;
  vehicleLabel: string;
  vin: string;
  dealership: string | null;
  customerName: string | null;
  archived: boolean;
  archivedAt?: string | null;
  archivedByName?: string | null;
  archiveReason?: string | null;
  mergedIntoId?: string | null;
  mergedIntoLabel?: string | null;
  duplicateExceptionReason?: string | null;
  counts: {
    titleTransactions: number;
    documents: number;
    expenses: number;
  };
  related: Array<{ label: string; count: number }>;
  totalRelated: number;
  permissions: {
    canArchive: boolean;
    canRestore: boolean;
    canMerge: boolean;
    canPermanentDelete: boolean;
    canReviewMergeHistory: boolean;
    canPrintDealJacket?: boolean;
  };
};

export function VehicleManagementMenu(props: VehicleManagementMenuProps) {
  const router = useRouter();
  const [dialog, setDialog] = useState<DialogMode>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [reason, setReason] = useState("");
  const [deleteText, setDeleteText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<{
    id: string;
    label: string;
    vin: string;
    dealership_location: string | null;
    deleted_at: string | null;
  } | null>(null);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [archiveInstead, setArchiveInstead] = useState(false);

  const { permissions: can, archived } = props;
  const hasMenu =
    can.canPrintDealJacket || can.canArchive || can.canRestore || can.canMerge || can.canPermanentDelete || can.canReviewMergeHistory;
  if (!hasMenu) return null;

  function open(mode: DialogMode) {
    setDialog(mode);
    setAcknowledged(false);
    setReason("");
    setDeleteText("");
    setError(null);
    setNotice(null);
    setDuplicate(null);
    setAllowDuplicate(false);
    setArchiveInstead(false);
  }

  async function submitArchive() {
    if (!acknowledged || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/vehicles/management/archive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [props.vehicleId], confirm: true, reason }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!response.ok) throw new Error(data.error ?? "Unable to archive this vehicle.");
      setDialog(null);
      setNotice(data.message ?? "Vehicle archived.");
      router.push("/vehicles/archived");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to archive this vehicle.");
    } finally {
      setBusy(false);
    }
  }

  async function submitRestore(useDuplicateException: boolean) {
    if (!acknowledged || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/vehicles/management/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ids: [props.vehicleId],
          confirm: true,
          reason: useDuplicateException ? reason : reason || undefined,
          allowDuplicateException: useDuplicateException,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        code?: string;
        duplicateVehicle?: typeof duplicate;
      };
      if (!response.ok) {
        if (data.code === "restore_duplicate_vin" && data.duplicateVehicle) {
          setDuplicate(data.duplicateVehicle);
        }
        throw new Error(data.error ?? "Unable to restore this vehicle.");
      }
      setDialog(null);
      setNotice(data.message ?? "Vehicle restored.");
      router.push(`/vehicles/${props.vehicleId}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to restore this vehicle.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPermanentDelete() {
    if (!acknowledged || deleteText !== "DELETE" || reason.trim().length < 5 || busy) return;
    setBusy(true);
    setError(null);
    setArchiveInstead(false);
    try {
      const response = await fetch("/api/vehicles/management/permanent-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: props.vehicleId,
          confirm: true,
          confirmText: deleteText,
          reason,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        code?: string;
        canArchive?: boolean;
      };
      if (!response.ok) {
        if (data.code === "retention_block" && data.canArchive) setArchiveInstead(true);
        throw new Error(data.error ?? "Unable to permanently delete this vehicle.");
      }
      setDialog(null);
      router.push("/vehicles/archived");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to permanently delete this vehicle.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!dialog) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) setDialog(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialog, busy]);

  const summaryRows = [
    { label: "Vehicle", value: `${props.vehicleLabel}` },
    { label: "VIN", value: props.vin },
    { label: "Dealership", value: props.dealership || "Unassigned" },
    { label: "Associated customer", value: props.customerName || "—" },
    { label: "Title transactions", value: String(props.counts.titleTransactions) },
    { label: "Associated documents", value: String(props.counts.documents) },
    { label: "Associated expenses", value: String(props.counts.expenses) },
    { label: "Related records", value: String(props.totalRelated) },
  ];

  return (
    <div className="w-full min-[420px]:w-auto">
      {notice ? (
        <div role="status" className="mb-2 flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800">
          <CheckCircleIcon className="h-4 w-4 shrink-0" /> {notice}
        </div>
      ) : null}
      <details className="relative" data-vehicle-management-menu>
        <summary className="btn-secondary w-full cursor-pointer list-none min-[420px]:w-auto">More Actions</summary>
        <div className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 max-h-[70vh] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl lg:absolute lg:inset-x-auto lg:bottom-auto lg:right-0 lg:z-40 lg:mt-1 lg:max-h-none lg:w-64 lg:overflow-visible lg:shadow-xl">
          {can.canPrintDealJacket ? (
            <Link
              href={`/vehicles/${props.vehicleId}/deal-jacket`}
              className="flex min-h-[44px] items-center rounded-lg px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
              data-vehicle-action="print-deal-jacket"
            >
              Print Deal Jacket
            </Link>
          ) : null}
          {!archived && can.canMerge ? (
            <Link
              href={`/vehicles/merge?primary=${props.vehicleId}`}
              className="flex min-h-[44px] items-center rounded-lg px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
              data-vehicle-action="merge"
            >
              Merge Duplicate Vehicles
            </Link>
          ) : null}
          {!archived && can.canArchive ? (
            <button
              type="button"
              onClick={() => open("archive")}
              className="flex min-h-[44px] w-full items-center rounded-lg px-3 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
              data-vehicle-action="archive"
            >
              Archive Vehicle
            </button>
          ) : null}
          {archived && can.canRestore ? (
            <button
              type="button"
              onClick={() => open("restore")}
              className="flex min-h-[44px] w-full items-center rounded-lg px-3 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
              data-vehicle-action="restore"
            >
              Restore Vehicle
            </button>
          ) : null}
          {can.canPermanentDelete ? (
            <button
              type="button"
              onClick={() => open("permanent")}
              className="flex min-h-[44px] w-full items-center rounded-lg px-3 text-left text-sm font-medium text-red-700 hover:bg-red-50"
              data-vehicle-action="permanent-delete"
            >
              Permanently Delete Vehicle
            </button>
          ) : null}
          {can.canReviewMergeHistory ? (
            <Link
              href="/vehicles/merges"
              className="flex min-h-[44px] items-center rounded-lg px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Review Merge History
            </Link>
          ) : null}
          {archived && !archived ? null : null}
          {archived && !can.canRestore && !can.canPermanentDelete ? (
            <p className="px-3 py-2 text-xs text-slate-500">Archived records are read-only for your role.</p>
          ) : null}
        </div>
      </details>

      {dialog ? (
        <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto px-3 py-4 sm:py-8">
          <button type="button" aria-label="Close dialog" className="fixed inset-0 bg-slate-900/50" onClick={() => !busy && setDialog(null)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              dialog === "archive" ? "Archive vehicle" : dialog === "restore" ? "Restore vehicle" : "Permanently delete vehicle"
            }
            className="relative my-auto max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
            data-vehicle-management-dialog={dialog}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                  {dialog === "archive"
                    ? "Archive Vehicle"
                    : dialog === "restore"
                      ? "Restore Vehicle"
                      : "Permanently Delete Vehicle"}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {dialog === "archive"
                    ? "Remove this vehicle from active lists without deleting its history."
                    : dialog === "restore"
                      ? "Return this archived vehicle to active operations."
                      : "Restricted Master Admin operation. Retention and outstanding obligations are checked first."}
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" onClick={() => !busy && setDialog(null)} aria-label="Close">
                <XIcon className="h-4 w-4" />
              </button>
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm min-[420px]:grid-cols-2">
              {summaryRows.map((row) => (
                <div key={row.label} className="min-w-0">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{row.label}</dt>
                  <dd className="break-words font-medium text-slate-900">{row.value}</dd>
                </div>
              ))}
            </dl>

            {props.totalRelated > 0 ? (
              <div className="mt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Related records that stay preserved</p>
                <ul className="mt-1.5 grid grid-cols-1 gap-1 text-xs text-slate-700 min-[420px]:grid-cols-2">
                  {props.related.map((item) => (
                    <li key={item.label} className="flex justify-between gap-2 rounded border border-slate-200 bg-white px-2 py-1">
                      <span>{item.label}</span>
                      <span className="font-semibold">{item.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {dialog === "archive" ? (
              <>
                <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Archiving preserves all title transactions, documents, expenses, activity history, financial history and relationships. The vehicle stays recoverable by authorized users and remains identifiable as archived.
                </p>
                <label className="label mt-3" htmlFor="vehicle-archive-reason">Reason (optional)</label>
                <textarea id="vehicle-archive-reason" className="input min-h-[70px]" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Example: duplicate record or vehicle no longer in inventory" disabled={busy} />
                <label className="mt-3 flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 text-sm text-slate-800">
                  <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} disabled={busy} />
                  <span>I confirm that I want to archive this vehicle. This action does not delete historical records.</span>
                </label>
              </>
            ) : null}

            {dialog === "restore" ? (
              <>
                <p className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                  Restoring keeps the original vehicle identifier and relationships. The system checks for another active vehicle with the same VIN before restoring.
                </p>
                {props.duplicateExceptionReason ? (
                  <p className="mt-2 text-xs text-slate-600">Previous duplicate exception: {props.duplicateExceptionReason}</p>
                ) : null}
                <label className="label mt-3" htmlFor="vehicle-restore-reason">Review note (optional)</label>
                <textarea id="vehicle-restore-reason" className="input min-h-[70px]" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason for restoring this record" disabled={busy} />
                {duplicate ? (
                  <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
                    <p className="font-semibold">Another active vehicle has this VIN.</p>
                    <p className="mt-1 text-xs">
                      {duplicate.label} · VIN {duplicate.vin} · {duplicate.dealership_location || "Unassigned"}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Link href={`/vehicles/${duplicate.id}`} className="btn-secondary btn-sm">Review existing vehicle</Link>
                    </div>
                    <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs">
                      <input type="checkbox" className="mt-0.5 h-4 w-4" checked={allowDuplicate} onChange={(event) => setAllowDuplicate(event.target.checked)} />
                      <span>I reviewed the existing active vehicle and confirm restoring this record as a duplicate exception.</span>
                    </label>
                    {allowDuplicate ? (
                      <p className="mt-2 text-xs">Enter a review note above if the duplicate exception needs an explanation.</p>
                    ) : null}
                  </div>
                ) : null}
                <label className="mt-3 flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 text-sm text-slate-800">
                  <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} disabled={busy} />
                  <span>I confirm that I want to restore this archived vehicle.</span>
                </label>
              </>
            ) : null}

            {dialog === "permanent" ? (
              <>
                <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                  Permanent deletion is irreversible. It is blocked when title records, transactions, documents, expenses, payments, BMV submissions, audit history or other retention records exist. Archive instead when permanent deletion is blocked.
                </p>
                <label className="label mt-3" htmlFor="vehicle-delete-reason">Documented reason (required)</label>
                <textarea id="vehicle-delete-reason" className="input min-h-[70px]" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Enter the legal or operational reason for permanent deletion" disabled={busy} />
                <label className="label mt-3" htmlFor="vehicle-delete-confirm">Type DELETE to confirm</label>
                <input id="vehicle-delete-confirm" className="input font-mono" value={deleteText} onChange={(event) => setDeleteText(event.target.value)} placeholder="DELETE" autoComplete="off" disabled={busy} />
                <label className="mt-3 flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 text-sm text-slate-800">
                  <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} disabled={busy} />
                  <span>I understand this permanently removes the vehicle record when retention checks allow it.</span>
                </label>
              </>
            ) : null}

            {error ? (
              <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p>{error}</p>
                  {archiveInstead && !archived && can.canArchive ? (
                    <button type="button" className="btn-secondary btn-sm mt-2" onClick={() => open("archive")}>
                      Archive Vehicle Instead
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setDialog(null)} disabled={busy}>
                Cancel
              </button>
              {dialog === "archive" ? (
                <button type="button" className="btn-primary w-full sm:w-auto" onClick={() => void submitArchive()} disabled={!acknowledged || busy} data-confirm-archive>
                  {busy ? "Archiving…" : "Archive Vehicle"}
                </button>
              ) : null}
              {dialog === "restore" ? (
                <button
                  type="button"
                  className="btn-primary w-full sm:w-auto"
                  onClick={() => void submitRestore(Boolean(duplicate && allowDuplicate))}
                  disabled={!acknowledged || busy || (Boolean(duplicate) && !allowDuplicate)}
                  data-confirm-restore
                >
                  {busy ? "Restoring…" : "Restore Vehicle"}
                </button>
              ) : null}
              {dialog === "permanent" ? (
                <button
                  type="button"
                  className="btn-danger w-full sm:w-auto"
                  onClick={() => void submitPermanentDelete()}
                  disabled={!acknowledged || deleteText !== "DELETE" || reason.trim().length < 5 || busy}
                  data-confirm-permanent-delete
                >
                  {busy ? "Deleting…" : "Permanently Delete Vehicle"}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
