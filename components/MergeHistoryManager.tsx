"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon, XIcon } from "./Icons";

export type MergeHistoryItem = {
  id: string;
  primary_vehicle_id: string;
  primary_label: string;
  primary_vin: string;
  secondary_vehicle_ids: string[];
  secondary_labels: Array<{ id: string; label: string; vin: string }>;
  fields_reconciled: Array<{ field: string; from: unknown; to: unknown }>;
  conflicts_resolved: Array<{ field: string; values: Array<{ vehicleId: string; value: unknown }>; chosen: unknown }>;
  moved_record_counts: Record<string, number>;
  performed_by: string | null;
  performed_by_name: string | null;
  performed_by_email: string | null;
  performed_at: string;
  status: "completed" | "reversed";
  reversed_at: string | null;
  reversed_by_name: string | null;
  reversal_reason: string | null;
};

function formatWhen(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

export function MergeHistoryManager({ merges }: { merges: MergeHistoryItem[] }) {
  const router = useRouter();
  const [pending, setPending] = useState<MergeHistoryItem | null>(null);
  const [reason, setReason] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!pending) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) setPending(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pending, busy]);

  function open(item: MergeHistoryItem) {
    setPending(item);
    setReason("");
    setAcknowledged(false);
    setConfirmText("");
    setError(null);
    setNotice(null);
  }

  async function reverse() {
    if (!pending || busy || !acknowledged || confirmText !== "REVERSE" || reason.trim().length < 5) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/vehicles/management/merges/${pending.id}/reverse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, confirm: true, confirmText }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!response.ok) throw new Error(data.error ?? "Unable to reverse this merge.");
      setPending(null);
      setNotice(data.message ?? "Merge reversed.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to reverse this merge.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3" data-merge-history>
      {notice ? (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" /> <span>{notice}</span>
        </div>
      ) : null}

      {merges.length === 0 ? (
        <div className="card p-8 text-center text-sm text-slate-500">No vehicle merges have been recorded.</div>
      ) : (
        merges.map((merge) => (
          <article key={merge.id} className="card p-4" data-merge-record={merge.id}>
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                      merge.status === "reversed" ? "bg-slate-200 text-slate-700" : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {merge.status === "reversed" ? "Reversed" : "Completed"}
                  </span>
                  <span className="text-xs text-slate-500">{formatWhen(merge.performed_at)}</span>
                </div>
                <h2 className="mt-1.5 text-base font-bold text-slate-900">
                  Primary: {merge.primary_label}{" "}
                  <Link href={`/vehicles/${merge.primary_vehicle_id}`} className="text-xs font-medium text-brand-700 hover:underline">
                    open record
                  </Link>
                </h2>
                <p className="break-all font-mono text-xs text-slate-600">VIN {merge.primary_vin}</p>
                <p className="mt-1 text-xs text-slate-600">
                  Performed by {merge.performed_by_name || merge.performed_by_email || "—"}
                  {merge.performed_by_email && merge.performed_by_name ? ` (${merge.performed_by_email})` : ""}
                </p>
                <div className="mt-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Archived secondary records</p>
                  <ul className="mt-1 space-y-0.5 text-xs text-slate-700">
                    {merge.secondary_labels.map((secondary) => (
                      <li key={secondary.id}>
                        {secondary.label} · <span className="break-all font-mono">VIN {secondary.vin}</span> · <span className="break-all">{secondary.id}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-x-5 gap-y-1 text-xs text-slate-600 min-[420px]:grid-cols-2">
                  <p><span className="font-semibold text-slate-700">Fields reconciled:</span> {merge.fields_reconciled.length === 0 ? "None" : merge.fields_reconciled.map((entry) => `${entry.field}: ${formatValue(entry.from)} → ${formatValue(entry.to)}`).join("; ")}</p>
                  <p><span className="font-semibold text-slate-700">Conflicts resolved:</span> {merge.conflicts_resolved.length === 0 ? "None" : merge.conflicts_resolved.map((entry) => `${entry.field}: ${formatValue(entry.chosen)}`).join("; ")}</p>
                  <p><span className="font-semibold text-slate-700">Consolidated records:</span> {Object.keys(merge.moved_record_counts).length === 0 ? "None moved" : Object.entries(merge.moved_record_counts).map(([table, count]) => `${table.replace(/_/g, " ")} (${count})`).join(", ")}</p>
                  <p className="break-all"><span className="font-semibold text-slate-700">Merge ID:</span> {merge.id}</p>
                </div>
                {merge.status === "reversed" ? (
                  <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    Reversed {formatWhen(merge.reversed_at)}{merge.reversed_by_name ? ` by ${merge.reversed_by_name}` : ""}. Reason: {merge.reversal_reason || "—"}
                  </p>
                ) : null}
              </div>
              {merge.status === "completed" ? (
                <button type="button" className="btn-secondary btn-sm shrink-0" onClick={() => open(merge)} data-open-reversal>
                  Review Reversal
                </button>
              ) : null}
            </div>
          </article>
        ))
      )}

      {pending ? (
        <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto px-3 py-4 sm:py-8">
          <button type="button" aria-label="Close dialog" className="fixed inset-0 bg-slate-900/50" onClick={() => !busy && setPending(null)} />
          <div role="dialog" aria-modal="true" aria-label="Reverse vehicle merge" className="relative my-auto w-full max-w-lg rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6" data-reversal-dialog>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-900">Review Merge Reversal</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Restores original vehicle records and their relationships only when a safe automatic reversal is still possible. Subsequent activity blocks reversal and requires manual administrative review.
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" onClick={() => !busy && setPending(null)} aria-label="Close">
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="font-semibold text-slate-900">Primary: {pending.primary_label}</p>
              <p className="mt-0.5 break-all font-mono text-xs text-slate-600">VIN {pending.primary_vin}</p>
              <p className="mt-1 text-xs text-slate-600">
                Secondary records to restore: {pending.secondary_labels.map((entry) => `${entry.label} (${entry.vin})`).join(", ")}
              </p>
            </div>
            <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Automatic reversal is not promised if title transactions, documents, expenses, customer associations, deals or other activity happened after the merge. In that case the system blocks reversal and asks for administrative review.
            </p>
            <label className="label mt-3" htmlFor="reversal-reason">Documented reason (required)</label>
            <textarea
              id="reversal-reason"
              className="input min-h-[70px]"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Explain why this merge must be reversed"
              disabled={busy}
            />
            <label className="mt-3 flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 text-sm text-slate-800">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} disabled={busy} />
              <span>I confirm that I want to review and reverse this merge as Master Admin.</span>
            </label>
            <label className="label mt-3" htmlFor="reversal-confirm-text">Type REVERSE to confirm</label>
            <input
              id="reversal-confirm-text"
              className="input font-mono"
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              placeholder="REVERSE"
              autoComplete="off"
              disabled={busy}
            />
            {error ? (
              <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error}</span>
              </div>
            ) : null}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setPending(null)} disabled={busy}>Cancel</button>
              <button
                type="button"
                className="btn-danger w-full sm:w-auto"
                onClick={() => void reverse()}
                disabled={!acknowledged || confirmText !== "REVERSE" || reason.trim().length < 5 || busy}
                data-confirm-reversal
              >
                {busy ? "Reversing…" : "Reverse Merge"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
