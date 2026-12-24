"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, XIcon } from "./Icons";

type DuplicateVehicle = {
  id: string;
  label: string;
  vin: string;
  dealership_location: string | null;
};

export function ArchivedVehicleActions({
  vehicleId,
  label,
  vin,
  mergedIntoId,
  canRestore,
}: {
  vehicleId: string;
  label: string;
  vin: string;
  mergedIntoId: string | null;
  canRestore: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<DuplicateVehicle | null>(null);
  const [allowDuplicate, setAllowDuplicate] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy]);

  if (!canRestore) return null;

  async function restore(useException: boolean) {
    if (!acknowledged || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/vehicles/management/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ids: [vehicleId],
          confirm: true,
          reason: useException ? reason : reason || undefined,
          allowDuplicateException: useException,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        code?: string;
        duplicateVehicle?: DuplicateVehicle;
      };
      if (!response.ok) {
        if (data.code === "restore_duplicate_vin" && data.duplicateVehicle) setDuplicate(data.duplicateVehicle);
        throw new Error(data.error ?? "Unable to restore this vehicle.");
      }
      setOpen(false);
      setNotice(data.message ?? "Vehicle restored.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to restore this vehicle.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {notice ? <p role="status" className="mb-1 text-xs font-medium text-emerald-700">{notice}</p> : null}
      {mergedIntoId ? (
        <span className="inline-flex min-h-[38px] items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-500">
          Restore through Merge History reversal
        </span>
      ) : (
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() => {
            setOpen(true);
            setAcknowledged(false);
            setReason("");
            setError(null);
            setDuplicate(null);
            setAllowDuplicate(false);
          }}
          data-archived-restore-open
        >
          Restore Vehicle
        </button>
      )}
      {open ? (
        <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto px-3 py-4 sm:py-8">
          <button type="button" aria-label="Close dialog" className="fixed inset-0 bg-slate-900/50" onClick={() => !busy && setOpen(false)} />
          <div role="dialog" aria-modal="true" aria-label="Restore vehicle" className="relative my-auto w-full max-w-lg rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6" data-restore-dialog>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-900">Restore Vehicle</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Return the archived record to active operations. Original identifiers and relationships stay intact.
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" onClick={() => !busy && setOpen(false)} aria-label="Close">
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="font-semibold text-slate-900">{label}</p>
              <p className="mt-0.5 break-all font-mono text-xs text-slate-600">VIN {vin}</p>
            </div>
            <label className="label mt-3" htmlFor={`restore-reason-${vehicleId}`}>Review note (optional)</label>
            <textarea
              id={`restore-reason-${vehicleId}`}
              className="input min-h-[70px]"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Reason for restoring this record"
              disabled={busy}
            />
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
              </div>
            ) : null}
            <label className="mt-3 flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 text-sm text-slate-800">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} disabled={busy} />
              <span>I confirm that I want to restore this archived vehicle.</span>
            </label>
            {error ? (
              <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error}</span>
              </div>
            ) : null}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
              <button
                type="button"
                className="btn-primary w-full sm:w-auto"
                onClick={() => void restore(Boolean(duplicate && allowDuplicate))}
                disabled={!acknowledged || busy || (Boolean(duplicate) && !allowDuplicate)}
                data-confirm-restore
              >
                {busy ? "Restoring…" : "Restore Vehicle"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
