"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useBulkSelection } from "./BulkSelection";
import { TITLE_PROCESSING_STATUSES } from "@/lib/constants";

export function TitleBulkOperations({
  employees,
  custodyLocations,
  bmvLocations,
  exportQuery = "",
}: {
  employees: Array<{ id: string; name: string }>;
  custodyLocations: Array<{ id: string; name: string }>;
  bmvLocations: Array<{ id: string; name: string }>;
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
  const [bmvLocationId, setBmvLocationId] = useState("");
  const [batch, setBatch] = useState<{ id: string; batch_number: string; status: string; bmv_location_name?: string | null; attachments_count?: number; items: Array<Record<string, unknown>> } | null>(null);
  const [batchFile, setBatchFile] = useState<File | null>(null);
  const [batchMessage, setBatchMessage] = useState<string | null>(null);

  if (!ctx || !ctx.enabled || ctx.selectedCount === 0) return null;
  const selectedIds = ctx.selectedIds;

  async function run() {
    setBusy(true);
    setMessage(null);
    setBatch(null);
    try {
      if (action === "generate_batch") {
        if (!bmvLocationId) {
          setMessage("Select the BMV location for this batch.");
          return;
        }
        const batchResponse = await fetch("/api/title-operations/batches", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ vehicle_ids: selectedIds, bmv_location_id: bmvLocationId, notes: reason || undefined }),
        });
        const batchData = (await batchResponse.json().catch(() => ({}))) as { error?: string; batch?: { id: string; batch_number: string; status: string; bmv_location_name?: string | null; attachments_count?: number; items: Array<Record<string, unknown>> } };
        if (!batchResponse.ok || !batchData.batch) {
          setMessage(batchData.error || "Unable to create submission batch.");
          return;
        }
        setBatch(batchData.batch);
        setMessage(`Batch ${batchData.batch.batch_number} created with ${batchData.batch.items.length} ready title(s). Record the batch submission when delivered to the BMV.`);
        router.refresh();
        return;
      }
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
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function recordBatchSubmission() {
    if (!batch) return;
    setBusy(true);
    setBatchMessage(null);
    try {
      const response = await fetch(`/api/title-operations/batches/${batch.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bmv_location_id: bmvLocationId || undefined, notes: reason || undefined }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; batch?: typeof batch };
      if (!response.ok || !data.batch) {
        setBatchMessage(data.error || "Unable to record batch submission.");
        return;
      }
      setBatch(data.batch);
      const submitted = data.batch.items.filter((item) => item.status === "submitted").length;
      const failed = data.batch.items.filter((item) => item.status !== "submitted").length;
      setBatchMessage(`${submitted} title(s) submitted to BMV${failed ? `; ${failed} failed and can be retried individually` : ""}. Each submitted title has its own submission and earning.`);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function uploadBatchDocument() {
    if (!batch || !batchFile) return;
    setBusy(true);
    setBatchMessage(null);
    try {
      const form = new FormData();
      form.set("entityType", "title_submission_batch");
      form.set("entityId", batch.id);
      form.set("category", "bmv_batch_manifest");
      form.append("file", batchFile);
      const response = await fetch("/api/attachments", { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setBatchMessage(data.error || "Unable to upload batch document.");
        return;
      }
      setBatchMessage("Batch-level document uploaded securely.");
      setBatchFile(null);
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
        {action === "generate_batch" ? (
          <div>
            <label htmlFor="bulk-bmv-location" className="label">BMV location</label>
            <select id="bulk-bmv-location" className="input" value={bmvLocationId} onChange={(event) => setBmvLocationId(event.target.value)}>
              <option value="">Select BMV office…</option>
              {bmvLocations.map((office) => <option key={office.id} value={office.id}>{office.name}</option>)}
            </select>
          </div>
        ) : null}
        <div className={action === "generate_batch" ? "sm:col-span-2 lg:col-span-2" : ""}>
          <label htmlFor="bulk-reason" className="label">Reason / note</label>
          <input id="bulk-reason" className="input" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Optional note for the history log" />
        </div>
        <div className="flex items-end">
          <button type="button" className="btn-primary w-full" onClick={() => void run()} disabled={busy || (action === "physical_location" && !location) || (action === "generate_batch" && !bmvLocationId)}>
            {busy ? "Working…" : action === "generate_batch" ? "Generate batch" : "Apply to selected"}
          </button>
        </div>
      </div>
      {message ? <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">{message}</p> : null}
      {batch ? (
        <div className="mt-3 rounded-lg border border-slate-200 p-3" data-submission-batch={batch.id}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-slate-900">Submission batch {batch.batch_number} · {batch.bmv_location_name || "BMV location not set"} · {batch.status}</p>
              <p className="text-[11px] text-slate-500">Each title receives its own submission, confirmation number and employee earning.</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {batch.status === "draft" || batch.status === "partially_completed" ? (
                <button type="button" className="btn-primary px-2.5 py-1.5 text-xs" disabled={busy} onClick={() => void recordBatchSubmission()}>
                  Record batch submission
                </button>
              ) : null}
              <button type="button" className="btn-secondary px-2.5 py-1.5 text-xs" onClick={() => window.print()}>Print batch list</button>
            </div>
          </div>
          {batchMessage ? <p className="mt-2 rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-700">{batchMessage}</p> : null}
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="batch-file" className="label">Batch-level document (BMV receipt, manifest)</label>
              <input id="batch-file" type="file" className="input max-w-xs" onChange={(event) => setBatchFile(event.target.files?.[0] ?? null)} />
            </div>
            <button type="button" className="btn-secondary px-2.5 py-1.5 text-xs" disabled={busy || !batchFile} onClick={() => void uploadBatchDocument()}>Upload batch document</button>
            <span className="text-[11px] text-slate-500">{batch.attachments_count ?? 0} batch document(s)</span>
          </div>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead><tr className="border-b border-slate-200 text-slate-500"><th className="py-1 pr-2">VIN</th><th className="py-1 pr-2">Vehicle</th><th className="py-1 pr-2">Item status</th><th className="py-1 pr-2">Submission</th><th className="py-1 pr-2">Earning</th><th className="py-1">Details</th></tr></thead>
              <tbody>
                {batch.items.map((item) => (
                  <tr key={String(item.id)} className="border-b border-slate-100">
                    <td className="py-1 pr-2 font-mono">{String(item.vin)}</td>
                    <td className="py-1 pr-2"><a className="font-semibold text-brand-700 hover:underline" href={`/vehicles/${String(item.vehicle_id)}#title-operations`}>{String(item.vehicle_label || "Vehicle")}</a></td>
                    <td className="py-1 pr-2">{String(item.status)}</td>
                    <td className="py-1 pr-2">{item.submission_id ? <span className="font-mono">{String(item.submission_id).slice(0, 8)}</span> : "—"}</td>
                    <td className="py-1 pr-2">{item.earnings_status ? `${String(item.earnings_status)}${item.earnings_id ? ` · ${String(item.earnings_id).slice(0, 8)}` : ""}` : "—"}</td>
                    <td className="py-1">{item.error ? <span className="text-red-700">{String(item.error)}</span> : item.status === "submitted" ? "Submitted individually" : "Pending"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}
