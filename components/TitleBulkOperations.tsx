"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useBulkSelection } from "./BulkSelection";
import { TITLE_PROCESSING_STATUSES } from "@/lib/constants";

export function TitleBulkOperations({
  employees,
  custodyLocations,
  exportQuery = "",
}: {
  employees: Array<{ id: string; name: string }>;
  custodyLocations: Array<{ id: string; name: string }>;
  exportQuery?: string;
}) {
  const router = useRouter();
  const ctx = useBulkSelection();
  const [action, setAction] = useState("processing_stage");
  const [stage, setStage] = useState("in_progress");
  const [employeeId, setEmployeeId] = useState("");
  const [location, setLocation] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [batch, setBatch] = useState<{ batch_number: string; items: Array<Record<string, unknown>> } | null>(null);

  if (!ctx || !ctx.enabled || ctx.selectedCount === 0) return null;
  const selectedIds = ctx.selectedIds;

  async function run() {
    setBusy(true);
    setMessage(null);
    setBatch(null);
    try {
      const payload: Record<string, unknown> = {
        action,
        vehicleIds: selectedIds,
        reason: reason || undefined,
      };
      if (action === "processing_stage") payload.processing_status = stage;
      if (action === "assign_employee") payload.assigned_employee_id = employeeId || null;
      if (action === "physical_location") payload.new_location = location;
      const response = await fetch("/api/title-operations/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        succeeded?: number;
        failed?: Array<{ error: string }>;
        batch_number?: string | null;
        items?: Array<Record<string, unknown>>;
      };
      if (!response.ok) {
        setMessage(data.error || "Bulk operation failed.");
        return;
      }
      setMessage(`${data.succeeded ?? 0} title(s) updated${data.failed && data.failed.length > 0 ? `; ${data.failed.length} failed (${data.failed[0]?.error ?? "not permitted"})` : ""}.`);
      if (action === "generate_batch" && data.batch_number) {
        setBatch({ batch_number: data.batch_number, items: data.items ?? [] });
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-3 rounded-xl border border-slate-200 bg-white p-3" aria-label="Bulk title operations">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-700">Bulk title operations · {selectedIds.length} selected</p>
        <div className="flex flex-wrap gap-1.5">
          <a href={`/api/title-operations/export?${exportQuery}${exportQuery ? "&" : ""}format=csv`} className="btn-secondary px-2.5 py-1.5 text-xs">Export filtered CSV</a>
          <a href={`/api/title-operations/export?${exportQuery}${exportQuery ? "&" : ""}format=tracking`} target="_blank" rel="noreferrer" className="btn-secondary px-2.5 py-1.5 text-xs">Print tracking sheets</a>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <label htmlFor="bulk-title-action" className="label">Action</label>
          <select id="bulk-title-action" className="input" value={action} onChange={(event) => setAction(event.target.value)}>
            <option value="processing_stage">Update processing stage</option>
            <option value="assign_employee">Assign employee</option>
            <option value="physical_location">Change physical location</option>
            <option value="generate_batch">Generate submission batch</option>
          </select>
        </div>
        {action === "processing_stage" ? (
          <div>
            <label htmlFor="bulk-stage" className="label">Processing stage</label>
            <select id="bulk-stage" className="input" value={stage} onChange={(event) => setStage(event.target.value)}>
              {TITLE_PROCESSING_STATUSES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </div>
        ) : null}
        {action === "assign_employee" ? (
          <div>
            <label htmlFor="bulk-employee" className="label">Employee</label>
            <select id="bulk-employee" className="input" value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
              <option value="">Unassigned</option>
              {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
            </select>
          </div>
        ) : null}
        {action === "physical_location" ? (
          <div>
            <label htmlFor="bulk-location" className="label">New physical location</label>
            <select id="bulk-location" className="input" value={location} onChange={(event) => setLocation(event.target.value)}>
              <option value="">Select location…</option>
              {custodyLocations.map((loc) => <option key={loc.id} value={loc.name}>{loc.name}</option>)}
            </select>
          </div>
        ) : null}
        <div className={action === "generate_batch" ? "sm:col-span-2 lg:col-span-3" : ""}>
          <label htmlFor="bulk-reason" className="label">Reason / note</label>
          <input id="bulk-reason" className="input" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Optional note for the history log" />
        </div>
        <div className="flex items-end">
          <button type="button" className="btn-primary w-full" onClick={() => void run()} disabled={busy || (action === "physical_location" && !location)}>
            {busy ? "Working…" : action === "generate_batch" ? "Generate batch" : "Apply to selected"}
          </button>
        </div>
      </div>
      {message ? <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">{message}</p> : null}
      {batch ? (
        <div className="mt-3 rounded-lg border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-slate-900">Submission batch {batch.batch_number}</p>
            <button type="button" className="btn-secondary px-2.5 py-1.5 text-xs" onClick={() => window.print()}>Print batch list</button>
          </div>
          <table className="mt-2 w-full text-left text-xs">
            <thead><tr className="border-b border-slate-200 text-slate-500"><th className="py-1 pr-2">VIN</th><th className="py-1 pr-2">Vehicle</th><th className="py-1 pr-2">Stage</th><th className="py-1 pr-2">Physical location</th><th className="py-1 pr-2">Employee</th><th className="py-1">Handoff</th></tr></thead>
            <tbody>
              {batch.items.map((item) => (
                <tr key={String(item.vehicle_id)} className="border-b border-slate-100">
                  <td className="py-1 pr-2 font-mono">{String(item.vin)}</td>
                  <td className="py-1 pr-2">{String(item.vehicle_label)}</td>
                  <td className="py-1 pr-2">{TITLE_PROCESSING_STATUSES.label(String(item.processing_status))}</td>
                  <td className="py-1 pr-2">{String(item.physical_location || "—")}</td>
                  <td className="py-1 pr-2">{String(item.assigned_employee_name || "—")}</td>
                  <td className="py-1">{item.unacknowledged_handoff ? "Needs acknowledgment" : "OK"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
