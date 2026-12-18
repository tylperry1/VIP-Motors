"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Report = {
  generated_at: string;
  counts: Record<string, number>;
  missing_earnings: Array<Record<string, unknown>>;
  orphan_earnings: Array<Record<string, unknown>>;
  duplicate_attempts: Array<Record<string, unknown>>;
  unresolved_attribution: Array<Record<string, unknown>>;
  needs_review: Array<Record<string, unknown>>;
  calculation_review: Array<Record<string, unknown>>;
  failed_events: Array<Record<string, unknown>>;
  rate_mismatches: Array<Record<string, unknown>>;
  missing_from_payroll: Array<Record<string, unknown>>;
  payment_discrepancies: Array<Record<string, unknown>>;
  outstanding_discrepancies: Array<Record<string, unknown>>;
  unresolved_adjustments?: Array<Record<string, unknown>>;
};

const SECTIONS: Array<{ key: keyof Report; countKey: string; title: string; hint: string }> = [
  { key: "missing_earnings", countKey: "missing_earnings", title: "Submission with no earning", hint: "Qualifying BMV submissions with no earnings record. Retry is safe and idempotent." },
  { key: "failed_events", countKey: "failed_events", title: "Failed or pending earning events", hint: "Earning generation did not complete. Retry generates the missing earning once." },
  { key: "rate_mismatches", countKey: "rate_mismatches", title: "Incorrect compensation rate", hint: "Rate missing, belongs to another employee, type mismatch, or rate differs from earning snapshot." },
  { key: "unresolved_attribution", countKey: "unresolved_attribution", title: "Incorrect employee attribution", hint: "Submission or earning lacks the submitting employee." },
  { key: "missing_from_payroll", countKey: "missing_from_payroll", title: "Earning missing from weekly payroll", hint: "A submitted weekly payroll snapshot does not include this active earning." },
  { key: "duplicate_attempts", countKey: "duplicate_attempts", title: "Duplicate earning attempts", hint: "Multiple qualifying submissions for the same vehicle, transaction type and date." },
  { key: "payment_discrepancies", countKey: "payment_discrepancies", title: "Incorrect payment allocation", hint: "Recorded payment amount does not match active allocations." },
  { key: "outstanding_discrepancies", countKey: "outstanding_discrepancies", title: "Outstanding balance discrepancies", hint: "Weekly payroll snapshot outstanding differs from current earnings minus allocations." },
  { key: "needs_review", countKey: "needs_review", title: "Rejected submissions flagged for review", hint: "BMV rejections are flagged, not automatically reversed." },
  { key: "calculation_review", countKey: "calculation_review", title: "Calculation review", hint: "Active earnings with a missing rate or negative amount." },
  { key: "unresolved_adjustments", countKey: "unresolved_adjustments", title: "Unresolved adjustments", hint: "Earning adjustment total does not match audited adjustment records." },
  { key: "orphan_earnings", countKey: "orphan_earnings", title: "Orphan earnings", hint: "Earnings whose submission or vehicle no longer exists." },
];

export function EarningsReconciliationPanel() {
  const router = useRouter();
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string>("missing_earnings");

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch("/api/earnings/reconciliation", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as Report & { error?: string };
      if (!response.ok) {
        setError(data.error || "Unable to load reconciliation report.");
        return;
      }
      setReport(data);
    } catch {
      setError("Unable to load reconciliation report.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function retry(submissionId: string) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/earnings/reconciliation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry_generation", submissionId }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; created?: boolean; already_existed?: boolean };
      if (!response.ok) {
        setMessage(data.error || "Retry failed.");
        return;
      }
      setMessage(data.already_existed ? "Earning already existed; no duplicate created." : data.created ? "Earning generated safely." : "Reconciliation complete.");
      await load();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const totalIssues = report ? Object.values(report.counts).reduce((sum, value) => sum + value, 0) : 0;

  return (
    <section className="card mt-4 p-4 sm:p-5" aria-label="Payroll reconciliation">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Payroll reconciliation</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Compares qualifying BMV submissions, employee earnings, weekly payroll snapshots and recorded payments.
          </p>
        </div>
        <button type="button" className="btn-secondary min-h-[40px] px-3 text-xs" onClick={() => void load()} disabled={busy}>
          Refresh report
        </button>
      </div>
      {error ? <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      {message ? <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">{message}</p> : null}
      {!report && !error ? <p className="mt-3 text-sm text-slate-500">Loading reconciliation…</p> : null}
      {report ? (
        <>
          <div className="mt-3 grid auto-rows-fr grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
            {SECTIONS.map((section) => {
              const count = report.counts[section.countKey] ?? 0;
              return (
                <button
                  key={section.countKey}
                  type="button"
                  onClick={() => setOpenKey(section.countKey)}
                  className={`flex min-h-[64px] min-w-0 flex-col items-start justify-between gap-1 rounded-lg border p-2.5 text-left text-xs ${openKey === section.countKey ? "border-brand-400 bg-brand-50" : count > 0 ? "border-amber-200 bg-amber-50/60" : "border-slate-200 bg-slate-50"}`}
                >
                  <span className="break-words font-semibold leading-tight text-slate-700">{section.title}</span>
                  <span className="text-base font-extrabold leading-none text-slate-900">{count}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            {totalIssues === 0 ? "No discrepancies found." : `${totalIssues} discrepancy item(s) found.`} Report generated {new Date(report.generated_at).toLocaleString()}.
          </p>
          {SECTIONS.filter((section) => section.countKey === openKey).map((section) => {
            const rows = (report[section.key] as Array<Record<string, unknown>>) || [];
            return (
              <div key={section.countKey} className="mt-3 rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-semibold text-slate-900">{section.title}</p>
                <p className="mt-0.5 text-xs text-slate-500">{section.hint}</p>
                {rows.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">None found.</p>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[680px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          {Object.keys(rows[0]).slice(0, 7).map((key) => <th key={key} className="py-1.5 pr-3 font-semibold">{key.replace(/_/g, " ")}</th>)}
                          {section.countKey === "missing_earnings" || section.countKey === "failed_events" ? <th className="py-1.5 font-semibold">Action</th> : null}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.slice(0, 25).map((row, index) => (
                          <tr key={index} className="border-b border-slate-100">
                            {Object.keys(rows[0]).slice(0, 7).map((key) => (
                              <td key={key} className="max-w-[220px] truncate py-1.5 pr-3 text-slate-700" title={String(row[key] ?? "")}>
                                {row[key] === null || row[key] === undefined ? "—" : String(row[key])}
                              </td>
                            ))}
                            {section.countKey === "missing_earnings" || section.countKey === "failed_events" ? (
                              <td className="py-1.5">
                                {row.submission_id ? (
                                  <button type="button" className="btn-secondary px-2 py-1 text-[11px]" disabled={busy} onClick={() => void retry(String(row.submission_id))}>
                                    Safe retry
                                  </button>
                                ) : "—"}
                              </td>
                            ) : null}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </>
      ) : null}
    </section>
  );
}
