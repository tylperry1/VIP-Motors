"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "./Badge";
import { formatDate, formatMoney } from "@/lib/format";
import type { ReconciliationResult } from "@/lib/earnings";

const ACTION_LABELS: Record<ReconciliationResult["items"][number]["action"], string> = {
  create: "Create earnings",
  skip_existing: "Already has earnings",
  skip_no_employee: "No submitting employee",
  skip_no_rate: "No rate on submission date",
};

export function ReconcilePanel() {
  const router = useRouter();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReconciliationResult | null>(null);

  async function run(apply: boolean) {
    if (busy) return;
    setError(null);
    if (apply && !reason.trim()) {
      setError("Enter a reason to apply the reconciliation.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/earnings/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reconcile",
          apply,
          dry_run: !apply,
          reason: apply ? reason : undefined,
          from: from || undefined,
          to: to || undefined,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as Partial<ReconciliationResult> & {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        throw new Error(
          (payload.fields && Object.values(payload.fields)[0]) ||
            payload.error ||
            "Could not run the earnings reconciliation.",
        );
      }
      setResult({
        dryRun: payload.dryRun ?? !apply,
        candidates: payload.candidates ?? 0,
        created: payload.created ?? 0,
        skippedNoEmployee: payload.skippedNoEmployee ?? 0,
        skippedNoRate: payload.skippedNoRate ?? 0,
        skippedExisting: payload.skippedExisting ?? 0,
        items: payload.items ?? [],
      });
      if (apply) router.refresh();
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : "Could not run the earnings reconciliation.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-4 sm:p-5" aria-label="Historical BMV submission reconciliation">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Historical Reconciliation</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Find qualifying BMV submissions without an earnings record and optionally create per-title earnings for them.
            Preview first. Applying needs a reason and writes an audit entry for each record created. Submitted weekly
            reports are never recalculated; affected weeks get a review flag.
          </p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label htmlFor="reconcile-from" className="label">
            From date (optional)
          </label>
          <input
            id="reconcile-from"
            type="date"
            className="input"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="reconcile-to" className="label">
            To date (optional)
          </label>
          <input
            id="reconcile-to"
            type="date"
            className="input"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="reconcile-reason" className="label">
            Reason (required to apply)
          </label>
          <input
            id="reconcile-reason"
            className="input"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={2000}
            placeholder="For example: historical BMV submissions before the earnings trigger"
          />
        </div>
      </div>
      <div className="mt-3 flex flex-col gap-2 min-[420px]:flex-row">
        <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={() => void run(false)} disabled={busy}>
          {busy ? "Working…" : "Preview Reconciliation"}
        </button>
        <button type="button" className="btn-primary w-full min-[420px]:w-auto" onClick={() => void run(true)} disabled={busy}>
          {busy ? "Working…" : "Apply Reconciliation"}
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
      {result ? (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={result.dryRun ? "blue" : "green"}>{result.dryRun ? "Preview only" : "Applied"}</Badge>
            <span className="text-sm font-semibold text-slate-900">
              {result.dryRun ? `${result.candidates} candidate${result.candidates === 1 ? "" : "s"}` : `${result.created} earnings record${result.created === 1 ? "" : "s"} created`}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Skipped: {result.skippedExisting} already has earnings · {result.skippedNoEmployee} no submitting employee ·{" "}
            {result.skippedNoRate} no rate on submission date
          </p>
          {result.items.length > 0 ? (
            <ul className="mt-3 max-h-72 space-y-1.5 overflow-y-auto text-xs">
              {result.items.slice(0, 100).map((item) => (
                <li key={item.submission_id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2 py-1.5">
                  <span className="min-w-0">
                    <span className="font-semibold text-slate-800">{item.vehicle_label}</span>{" "}
                    <span className="font-mono text-slate-500">{item.vin}</span> · {formatDate(item.submission_date)} ·{" "}
                    {item.submitted_by_name || "No employee"}
                    {item.pay_per_title !== null ? ` · ${formatMoney(item.pay_per_title)}/title` : ""}
                  </span>
                  <Badge tone={item.action === "create" ? "green" : "slate"}>{ACTION_LABELS[item.action]}</Badge>
                </li>
              ))}
            </ul>
          ) : null}
          {result.items.length > 100 ? (
            <p className="mt-2 text-[11px] text-slate-500">Showing the first 100 of {result.items.length} items.</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
