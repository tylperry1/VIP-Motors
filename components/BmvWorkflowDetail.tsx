"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertIcon, CheckCircleIcon, DownloadIcon, EyeIcon, FileIcon, TrashIcon, UploadIcon } from "./Icons";
import { Badge } from "./Badge";
import { BmvLocationSelect } from "./BmvLocationSelect";
import { SmartFormGenerator } from "./SmartFormGenerator";
import { BmvProgress } from "./BmvProgress";
import { BMV_DOCUMENT_INPUT_ACCEPT, BMV_WORKFLOW_STATUSES, MAX_DOCUMENT_BYTES } from "@/lib/constants";
import { bmvLocationAddressLine, bmvLocationLabel, bmvSnapshotToLocation } from "@/lib/bmv-location-format";
import { fileKind, formatBytes, formatDate, formatDateTime } from "@/lib/format";
import type { BmvDocument, BmvWorkflowDetail as BmvWorkflowDetailData } from "@/lib/bmv-documents";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium text-slate-800">{children}</dd>
    </div>
  );
}

export function BmvWorkflowDetail({
  initialDetail,
  canArchive,
  canGenerate = false,
}: {
  initialDetail: BmvWorkflowDetailData;
  canArchive: boolean;
  canGenerate?: boolean;
}) {
  const workflowId = initialDetail.workflow.id;
  const [detail, setDetail] = useState(initialDetail);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [uploadingReq, setUploadingReq] = useState<string | null>(null);
  const [originalTitlePhysicalReceipt, setOriginalTitlePhysicalReceipt] = useState(false);
  const [originalTitleReceiptDate, setOriginalTitleReceiptDate] = useState("");
  const [docBusy, setDocBusy] = useState<string | null>(null);
  const [noteBusy, setNoteBusy] = useState<string | null>(null);
  const [naBusy, setNaBusy] = useState<string | null>(null);

  const [statusValue, setStatusValue] = useState(initialDetail.workflow.status);
  const [bmvLocationId, setBmvLocationId] = useState(initialDetail.workflow.bmv_location_id ?? "");
  const [receiptNumber, setReceiptNumber] = useState(initialDetail.workflow.receipt_number ?? "");
  const [trackingNumber, setTrackingNumber] = useState(initialDetail.workflow.tracking_number ?? "");
  const [returnDate, setReturnDate] = useState(initialDetail.workflow.return_date ?? "");
  const [finalNotes, setFinalNotes] = useState(initialDetail.workflow.final_notes ?? "");

  const [workflowNote, setWorkflowNote] = useState("");
  const [documentNotes, setDocumentNotes] = useState<Record<string, string>>({});
  const [naReasons, setNaReasons] = useState<Record<string, string>>({});
  const [naOpen, setNaOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setDetail(initialDetail);
  }, [initialDetail]);

  useEffect(() => {
    setStatusValue(detail.workflow.status);
  }, [detail.workflow.status]);

  useEffect(() => {
    setBmvLocationId(detail.workflow.bmv_location_id ?? "");
    setReceiptNumber(detail.workflow.receipt_number ?? "");
    setTrackingNumber(detail.workflow.tracking_number ?? "");
    setReturnDate(detail.workflow.return_date ?? "");
    setFinalNotes(detail.workflow.final_notes ?? "");
  }, [
    detail.workflow.id,
    detail.workflow.bmv_location_id,
    detail.workflow.receipt_number,
    detail.workflow.tracking_number,
    detail.workflow.return_date,
    detail.workflow.final_notes,
  ]);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/bmv/workflows/${workflowId}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as BmvWorkflowDetailData & { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to refresh the workflow.");
        return false;
      }
      setDetail(data);
      return true;
    } catch {
      setError("Network error while refreshing the workflow.");
      return false;
    }
  }, [workflowId]);

  const workflow = detail.workflow;
  const archived = Boolean(workflow.archived_at);
  const canEdit = !archived;
  const snapshotBmvOffice = bmvSnapshotToLocation(workflow);
  const snapshotBmvLabel = snapshotBmvOffice ? bmvLocationLabel(snapshotBmvOffice) : null;
  const snapshotBmvAddress = snapshotBmvOffice ? bmvLocationAddressLine(snapshotBmvOffice) : "";
  const allRequiredComplete = detail.progress.required_completed >= detail.progress.required_total;

  function submissionPayload() {
    return {
      bmv_location_id: bmvLocationId || null,
      receipt_number: receiptNumber || null,
      tracking_number: trackingNumber || null,
      return_date: returnDate || null,
      final_notes: finalNotes || null,
    };
  }

  async function patchWorkflow(body: Record<string, unknown>, successNotice: string, busyKey: string) {
    setBusy(busyKey);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/bmv/workflows/${workflowId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as BmvWorkflowDetailData & { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to update the workflow.");
        return false;
      }
      setDetail(data);
      setNotice(successNotice);
      return true;
    } catch {
      setError("Network error. Please try again.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function updateStatus(nextStatus: string) {
    await patchWorkflow(
      { status: nextStatus, ...submissionPayload() },
      `Workflow status set to ${BMV_WORKFLOW_STATUSES.label(nextStatus)}.`,
      "status",
    );
  }

  async function saveSubmission() {
    await patchWorkflow(submissionPayload(), "Submission information saved.", "submission");
  }

  async function addWorkflowNote() {
    const note = workflowNote.trim();
    if (!note) {
      setError("Enter a workflow note.");
      return;
    }
    setNoteBusy("workflow");
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/bmv/workflows/${workflowId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to add the workflow note.");
        return;
      }
      setWorkflowNote("");
      await refresh();
      setNotice("Workflow note added.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setNoteBusy(null);
    }
  }

  async function addDocumentNote(requirementId: string) {
    const note = (documentNotes[requirementId] ?? "").trim();
    if (!note) {
      setError("Enter a document note.");
      return;
    }
    setNoteBusy(requirementId);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/bmv/workflows/${workflowId}/requirements/${requirementId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to add the document note.");
        return;
      }
      setDocumentNotes((current) => ({ ...current, [requirementId]: "" }));
      await refresh();
      setNotice("Document note added.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setNoteBusy(null);
    }
  }

  async function setNotApplicable(requirementId: string, notApplicable: boolean) {
    const reason = (naReasons[requirementId] ?? "").trim();
    if (notApplicable && !reason) {
      setError("Enter an explanation before marking this document Not Applicable.");
      return;
    }
    setNaBusy(requirementId);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/bmv/workflows/${workflowId}/requirements/${requirementId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ not_applicable: notApplicable, reason: notApplicable ? reason : null }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to update the requirement.");
        return;
      }
      setNaReasons((current) => ({ ...current, [requirementId]: "" }));
      setNaOpen((current) => ({ ...current, [requirementId]: false }));
      await refresh();
      setNotice(notApplicable ? "Requirement marked Not Applicable." : "Requirement reopened.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setNaBusy(null);
    }
  }

  async function uploadDocument(requirementId: string, file: File | undefined, isOriginalTitleRequirement = false) {
    if (!file) return;
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError("File exceeds the 25 MB limit.");
      return;
    }
    setUploadingReq(requirementId);
    setError(null);
    setNotice(null);
    try {
      const form = new FormData();
      if (isOriginalTitleRequirement) {
        form.set("physicalReceiptConfirmed", originalTitlePhysicalReceipt ? "1" : "0");
        if (originalTitlePhysicalReceipt && originalTitleReceiptDate) form.set("physicalReceiptDate", originalTitleReceiptDate);
      }
      form.set("file", file);
      const response = await fetch(`/api/bmv/workflows/${workflowId}/requirements/${requirementId}/documents`, {
        method: "POST",
        body: form,
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Upload failed.");
        return;
      }
      await refresh();
      setNotice(`${file.name} uploaded.`);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setUploadingReq(null);
    }
  }

  async function replaceDocument(attachment: BmvDocument, file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError("File exceeds the 25 MB limit.");
      return;
    }
    setDocBusy(attachment.id);
    setError(null);
    setNotice(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch(`/api/bmv/documents/${attachment.id}/replace`, {
        method: "POST",
        body: form,
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Replace failed.");
        return;
      }
      await refresh();
      setNotice(`${attachment.original_filename} replaced with ${file.name}.`);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setDocBusy(null);
    }
  }

  async function removeDocument(attachment: BmvDocument) {
    if (!window.confirm(`Remove ${attachment.original_filename} from this requirement?`)) return;
    setDocBusy(attachment.id);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/bmv/documents/${attachment.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to remove the document.");
        return;
      }
      await refresh();
      setNotice(`${attachment.original_filename} removed.`);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setDocBusy(null);
    }
  }

  async function toggleArchive() {
    const nextArchived = !archived;
    const message = nextArchived
      ? "Archive this workflow? It will be hidden from active lists and read-only until restored."
      : "Restore this workflow from the archive?";
    if (!window.confirm(message)) return;
    setBusy("archive");
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/bmv/workflows/${workflowId}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: nextArchived }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to update the archive state.");
        return;
      }
      await refresh();
      setNotice(nextArchived ? "Workflow archived." : "Workflow restored.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/bmv-documents/workflows"
          className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600"
        >
          ← Back to Active Workflows
        </Link>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:justify-end">
          {!archived && workflow.vehicle_id ? (
            <SmartFormGenerator
              vehicleId={workflow.vehicle_id}
              workflowId={workflowId}
              initialState={workflow.state_code}
              triggerLabel="Generate Form"
              triggerClassName="btn-secondary w-full sm:w-auto"
              canGenerate={canGenerate}
            />
          ) : null}
          {canArchive ? (
            <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => void toggleArchive()} disabled={busy === "archive"}>
              {busy === "archive" ? "Saving…" : archived ? "Restore Workflow" : "Archive Workflow"}
            </button>
          ) : null}
        </div>
      </div>

      {archived ? (
        <div className="rounded-lg border border-slate-300 bg-slate-100 px-4 py-3 text-sm text-slate-700">
          This workflow is archived. Files, notes and history are preserved. Restore it to make changes.
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{notice}</span>
        </div>
      ) : null}

      <section className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{workflow.workflow_number}</p>
            <h1 className="mt-1 break-words text-2xl font-bold tracking-tight text-slate-900">{workflow.template_name}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {workflow.state_name || workflow.state_code} · {workflow.transaction_type}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="slate">{workflow.state_code}</Badge>
            <Badge tone={BMV_WORKFLOW_STATUSES.tone(workflow.status)}>
              {BMV_WORKFLOW_STATUSES.label(workflow.status)}
            </Badge>
          </div>
        </div>

        <div className="mt-4">
          <BmvProgress
            completed={detail.progress.required_completed}
            total={detail.progress.required_total}
            percent={detail.progress.percent}
          />
          {detail.progress.optional_total > 0 ? (
            <p className="mt-1 text-xs text-slate-500">
              Optional documents: {detail.progress.optional_completed} of {detail.progress.optional_total} completed.
            </p>
          ) : null}
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-3">
          <Field label="State">{workflow.state_name || workflow.state_code}</Field>
          <Field label="Workflow name">{workflow.template_name}</Field>
          <Field label="VIN">
            {workflow.vin ? <span className="break-all font-mono text-xs">{workflow.vin}</span> : "—"}
          </Field>
          <Field label="Year, make, model">
            {[workflow.vehicle_year, workflow.vehicle_make, workflow.vehicle_model].filter(Boolean).join(" ") || "—"}
          </Field>
          <Field label="Customer">
            {workflow.customer_id ? (
              <Link href={`/customers/${workflow.customer_id}`} className="inline-flex min-h-[44px] items-center break-words text-brand-700 hover:text-brand-600">
                {workflow.customer_name || "Open customer"}
              </Link>
            ) : (
              workflow.customer_name || "—"
            )}
          </Field>
          <Field label="Deal number">{workflow.deal_number || "—"}</Field>
          <Field label="Dealership location">{workflow.dealership_location || "—"}</Field>
          <Field label="Assigned employee">{workflow.assigned_user_name || "Unassigned"}</Field>
          <Field label="Date started">{formatDate(workflow.start_date)}</Field>
          <Field label="Submitted">{workflow.submitted_at ? formatDateTime(workflow.submitted_at) : "—"}</Field>
          <Field label="Completed">{workflow.completed_at ? formatDateTime(workflow.completed_at) : "—"}</Field>
          <Field label="Current status">
            <Badge tone={BMV_WORKFLOW_STATUSES.tone(workflow.status)}>
              {BMV_WORKFLOW_STATUSES.label(workflow.status)}
            </Badge>
          </Field>
          <Field label="BMV location">
            {snapshotBmvLabel ? (
              <>
                <span className="block">{snapshotBmvLabel}</span>
                {snapshotBmvAddress ? (
                  <span className="block text-xs font-normal text-slate-500">{snapshotBmvAddress}</span>
                ) : null}
                {snapshotBmvOffice?.phone ? (
                  <span className="block text-xs font-normal text-slate-500">{snapshotBmvOffice.phone}</span>
                ) : null}
              </>
            ) : (
              "—"
            )}
          </Field>
          <Field label="Last updated">{formatDateTime(workflow.updated_at)}</Field>
        </dl>

        {workflow.template_description || workflow.template_instructions ? (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            {workflow.template_description ? (
              <p className="whitespace-pre-wrap break-words text-slate-700">{workflow.template_description}</p>
            ) : null}
            {workflow.template_instructions ? (
              <p className="mt-2 whitespace-pre-wrap break-words text-xs text-slate-600">
                <span className="font-semibold text-slate-700">Instructions: </span>
                {workflow.template_instructions}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="card p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Status &amp; Submission</h2>
        <p className="mt-1 text-xs text-slate-500">
          Uploading files never completes a workflow automatically. Mark Ready for Submission, Submitted or Completed only
          when the required documents are complete.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div>
            <label htmlFor="bmv-workflow-status" className="label">
              Workflow status
            </label>
            <select
              id="bmv-workflow-status"
              className="input"
              value={statusValue}
              onChange={(event) => setStatusValue(event.target.value)}
              disabled={!canEdit}
            >
              {BMV_WORKFLOW_STATUSES.items.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn-secondary w-full sm:w-auto"
            onClick={() => void updateStatus(statusValue)}
            disabled={!canEdit || busy === "status"}
          >
            {busy === "status" ? "Saving…" : "Update Status"}
          </button>
        </div>

        <div className="action-group mt-3">
          <button
            type="button"
            className="btn-secondary w-full min-[420px]:w-auto"
            onClick={() => void updateStatus("ready_for_submission")}
            disabled={!canEdit || busy === "status" || !allRequiredComplete}
            title={!allRequiredComplete ? "Complete all required documents first." : undefined}
          >
            Mark Ready for Submission
          </button>
          <button
            type="button"
            className="btn-primary w-full min-[420px]:w-auto"
            onClick={() => void updateStatus("submitted")}
            disabled={!canEdit || busy === "status" || !allRequiredComplete}
            title={!allRequiredComplete ? "Complete all required documents first." : undefined}
          >
            Mark as Submitted
          </button>
          <button
            type="button"
            className="btn-primary w-full min-[420px]:w-auto"
            onClick={() => void updateStatus("completed")}
            disabled={!canEdit || busy === "status" || !allRequiredComplete}
            title={!allRequiredComplete ? "Complete all required documents first." : undefined}
          >
            Mark as Completed
          </button>
          <button
            type="button"
            className="btn-secondary w-full min-[420px]:w-auto"
            onClick={() => void updateStatus("on_hold")}
            disabled={!canEdit || busy === "status"}
          >
            Put On Hold
          </button>
        </div>
        {!allRequiredComplete ? (
          <p className="mt-2 text-xs font-medium text-amber-700">
            {detail.progress.required_total - detail.progress.required_completed} required document
            {detail.progress.required_total - detail.progress.required_completed === 1 ? " is" : "s are"} still incomplete.
            Finish the checklist before marking Ready for Submission, Submitted or Completed.
          </p>
        ) : null}

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="bmv-submission-bmv-location" className="label">
              BMV office / location
            </label>
            <BmvLocationSelect
              id="bmv-submission-bmv-location"
              value={bmvLocationId}
              onChange={setBmvLocationId}
              locations={detail.bmv_locations}
              placeholder="Search BMV offices…"
              emptyLabel="Not recorded"
              selectedLabel={
                bmvLocationId === (workflow.bmv_location_id ?? "") ? snapshotBmvLabel : null
              }
              disabled={!canEdit}
            />
          </div>
          <div>
            <span className="label">Submission date</span>
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
              {workflow.submission_date ? formatDate(workflow.submission_date) : "Recorded automatically when the status becomes Submitted or Completed"}
            </p>
            <p className="mt-1 text-xs text-slate-500">Each status change and date is kept in the activity history.</p>
          </div>
          <div>
            <label htmlFor="bmv-receipt-number" className="label">
              Receipt or confirmation number
            </label>
            <input
              id="bmv-receipt-number"
              className="input"
              value={receiptNumber}
              onChange={(event) => setReceiptNumber(event.target.value)}
              disabled={!canEdit}
            />
          </div>
          <div>
            <label htmlFor="bmv-tracking-number" className="label">
              Tracking number
            </label>
            <input
              id="bmv-tracking-number"
              className="input"
              value={trackingNumber}
              onChange={(event) => setTrackingNumber(event.target.value)}
              disabled={!canEdit}
            />
          </div>
          <div>
            <label htmlFor="bmv-return-date" className="label">
              BMV return date (optional)
            </label>
            <input
              id="bmv-return-date"
              type="date"
              className="input"
              value={returnDate}
              onChange={(event) => setReturnDate(event.target.value)}
              disabled={!canEdit}
            />
            <p className="mt-1 text-xs text-slate-500">Date documents were returned or received from the BMV.</p>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="bmv-final-notes" className="label">
              Final notes
            </label>
            <textarea
              id="bmv-final-notes"
              className="input min-h-[80px]"
              value={finalNotes}
              onChange={(event) => setFinalNotes(event.target.value)}
              disabled={!canEdit}
            />
          </div>
        </div>
        <button
          type="button"
          className="btn-secondary mt-3 w-full sm:w-auto"
          onClick={() => void saveSubmission()}
          disabled={!canEdit || busy === "submission"}
        >
          {busy === "submission" ? "Saving…" : "Save Submission Information"}
        </button>
      </section>

      <section className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Document Checklist</h2>
            <p className="mt-1 text-xs text-slate-500">
              Upload PDF, JPG, JPEG, PNG or HEIC files up to 25 MB. Multiple files are allowed per requirement. A requirement
              is complete only after its file is saved, or when it is marked Not Applicable with an explanation.
            </p>
          </div>
          <span className="text-xs font-semibold text-slate-500">
            {detail.progress.required_completed} of {detail.progress.required_total} required complete
          </span>
        </div>

        <div className="mt-4 space-y-4">
          {detail.requirements.map((requirement, index) => {
            const isUploading = uploadingReq === requirement.id;
            const isNaBusy = naBusy === requirement.id;
            const isNoteBusy = noteBusy === requirement.id;
            const requirementComplete = requirement.completed;
            return (
              <article key={requirement.id} className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">
                        {index + 1}
                      </span>
                      <h3 className="break-words text-base font-bold text-slate-900">{requirement.name}</h3>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Badge tone={requirement.required ? "blue" : "slate"}>
                        {requirement.required ? "Required" : "Optional"}
                      </Badge>
                      {requirement.not_applicable ? (
                        <Badge tone="purple">Not Applicable</Badge>
                      ) : requirementComplete ? (
                        <Badge tone="green">Completed</Badge>
                      ) : (
                        <Badge tone="yellow">Missing</Badge>
                      )}
                    </div>
                  </div>
                  {requirement.not_applicable && canEdit ? (
                    <button
                      type="button"
                      className="btn-secondary w-full sm:w-auto"
                      onClick={() => void setNotApplicable(requirement.id, false)}
                      disabled={isNaBusy}
                    >
                      {isNaBusy ? "Saving…" : "Reopen Requirement"}
                    </button>
                  ) : null}
                </div>

                {requirement.description ? (
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-600">{requirement.description}</p>
                ) : null}
                {requirement.instructions ? (
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs text-slate-500">
                    <span className="font-semibold text-slate-600">Instructions: </span>
                    {requirement.instructions}
                  </p>
                ) : null}

                {requirement.not_applicable ? (
                  <div className="mt-3 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-900">
                    <p className="font-semibold">Not Applicable</p>
                    <p className="mt-0.5 whitespace-pre-wrap break-words">{requirement.not_applicable_reason || "—"}</p>
                    <p className="mt-1 text-violet-700">
                      {requirement.not_applicable_by_name || "Unknown user"}
                      {requirement.not_applicable_at ? ` · ${formatDateTime(requirement.not_applicable_at)}` : ""}
                    </p>
                  </div>
                ) : null}

                <div className="mt-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Uploaded files</h4>
                  {requirement.documents.length === 0 ? (
                    <p className="mt-1 text-sm text-slate-500">No files uploaded for this requirement yet.</p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {requirement.documents.map((document) => (
                        <li key={document.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                          <div className="flex min-w-0 items-start gap-2">
                            <FileIcon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                            <div className="min-w-0 flex-1">
                              <p className="break-all text-sm font-semibold text-slate-900">{document.original_filename}</p>
                              <p className="mt-0.5 text-xs text-slate-500">
                                {fileKind(document.mime_type)} · {formatBytes(document.file_size)} · Uploaded{" "}
                                {formatDate(document.created_at)}
                                {document.uploaded_by_name ? ` by ${document.uploaded_by_name}` : ""}
                              </p>
                            </div>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <a
                              href={`/api/attachments/${document.id}/file`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn-secondary btn-sm"
                            >
                              <EyeIcon className="h-4 w-4" /> View
                            </a>
                            <a
                              href={`/api/attachments/${document.id}/file?download=1`}
                              className="btn-secondary btn-sm"
                            >
                              <DownloadIcon className="h-4 w-4" /> Download
                            </a>
                            {canEdit ? (
                              <>
                                <label
                                  className={`btn-secondary btn-sm cursor-pointer ${
                                    docBusy === document.id ? "pointer-events-none opacity-60" : ""
                                  }`}
                                >
                                  <UploadIcon className="h-4 w-4" />
                                  {docBusy === document.id ? "Replacing…" : "Replace file"}
                                  <input
                                    type="file"
                                    accept={BMV_DOCUMENT_INPUT_ACCEPT}
                                    className="sr-only"
                                    disabled={docBusy === document.id}
                                    onChange={(event) => {
                                      const file = event.target.files?.[0];
                                      event.target.value = "";
                                      if (file) void replaceDocument(document, file);
                                    }}
                                  />
                                </label>
                                <button
                                  type="button"
                                  className="btn-danger btn-sm"
                                  onClick={() => void removeDocument(document)}
                                  disabled={docBusy === document.id}
                                >
                                  <TrashIcon className="h-4 w-4" /> Remove
                                </button>
                              </>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {canEdit ? (
                  <div className="mt-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      {requirement.documents.length > 0 ? "Upload additional file" : "Upload file"}
                    </h4>
                    {/original\s+title/i.test(requirement.name) ? (
                      <div className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-2.5 text-xs" data-bmv-original-title-receipt="1">
                        <label className="flex items-center gap-2 font-semibold text-slate-800">
                          <input
                            type="checkbox"
                            checked={originalTitlePhysicalReceipt}
                            onChange={(event) => setOriginalTitlePhysicalReceipt(event.target.checked)}
                            disabled={isUploading}
                            data-bmv-physical-receipt-confirmed
                          />
                          Physical original paper title is received now
                        </label>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Leave unchecked if this is only a scanned copy. The receipt stays pending until confirmed on the vehicle.
                        </p>
                        {originalTitlePhysicalReceipt ? (
                          <div className="mt-2 max-w-[220px]">
                            <label htmlFor={`bmv-receipt-date-${requirement.id}`} className="label">Physical receipt date (optional)</label>
                            <input
                              id={`bmv-receipt-date-${requirement.id}`}
                              type="date"
                              className="input py-1.5"
                              value={originalTitleReceiptDate}
                              onChange={(event) => setOriginalTitleReceiptDate(event.target.value)}
                              disabled={isUploading}
                            />
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <label
                        className={`btn-primary w-full cursor-pointer ${
                          isUploading ? "pointer-events-none opacity-60" : ""
                        }`}
                      >
                        <UploadIcon className="h-4 w-4" />
                        {isUploading ? "Uploading…" : "Upload file"}
                        <input
                          type="file"
                          accept={BMV_DOCUMENT_INPUT_ACCEPT}
                          className="sr-only"
                          disabled={isUploading}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file) void uploadDocument(requirement.id, file, /original\s+title/i.test(requirement.name));
                          }}
                        />
                      </label>
                      <label
                        className={`btn-secondary w-full cursor-pointer ${
                          isUploading ? "pointer-events-none opacity-60" : ""
                        }`}
                      >
                        <UploadIcon className="h-4 w-4" /> Take photo
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="sr-only"
                          disabled={isUploading}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file) void uploadDocument(requirement.id, file, /original\s+title/i.test(requirement.name));
                          }}
                        />
                      </label>
                      <label
                        className={`btn-secondary w-full cursor-pointer ${
                          isUploading ? "pointer-events-none opacity-60" : ""
                        }`}
                      >
                        <UploadIcon className="h-4 w-4" /> Photo library
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          disabled={isUploading}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file) void uploadDocument(requirement.id, file, /original\s+title/i.test(requirement.name));
                          }}
                        />
                      </label>
                    </div>
                  </div>
                ) : null}

                {canEdit && !requirement.not_applicable ? (
                  <div className="mt-3">
                    {naOpen[requirement.id] ? (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                        <label htmlFor={`bmv-na-reason-${requirement.id}`} className="label">
                          Explanation for Not Applicable
                        </label>
                        <textarea
                          id={`bmv-na-reason-${requirement.id}`}
                          className="input min-h-[70px]"
                          value={naReasons[requirement.id] ?? ""}
                          onChange={(event) =>
                            setNaReasons((current) => ({ ...current, [requirement.id]: event.target.value }))
                          }
                          placeholder="Explain why this document is not applicable to this transaction."
                        />
                        <div className="action-group mt-2">
                          <button
                            type="button"
                            className="btn-primary w-full min-[380px]:w-auto"
                            onClick={() => void setNotApplicable(requirement.id, true)}
                            disabled={isNaBusy}
                          >
                            {isNaBusy ? "Saving…" : "Confirm Not Applicable"}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary w-full min-[380px]:w-auto"
                            onClick={() => setNaOpen((current) => ({ ...current, [requirement.id]: false }))}
                            disabled={isNaBusy}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-secondary w-full sm:w-auto"
                        onClick={() => setNaOpen((current) => ({ ...current, [requirement.id]: true }))}
                      >
                        Mark Not Applicable
                      </button>
                    )}
                  </div>
                ) : null}

                <div className="mt-4 border-t border-slate-100 pt-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Document Notes</h4>
                  {requirement.notes.length === 0 ? (
                    <p className="mt-1 text-sm text-slate-500">No document notes yet.</p>
                  ) : (
                    <ol className="mt-2 space-y-2">
                      {requirement.notes.map((note) => (
                        <li key={note.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
                          <p className="whitespace-pre-wrap break-words text-slate-800">{note.note}</p>
                          <p className="mt-1 text-xs text-slate-500">
                            {note.created_by_name || "Unknown user"} · {formatDateTime(note.created_at)}
                          </p>
                        </li>
                      ))}
                    </ol>
                  )}
                  {canEdit ? (
                    <div className="mt-2">
                      <label htmlFor={`bmv-doc-note-${requirement.id}`} className="sr-only">
                        Add document note for {requirement.name}
                      </label>
                      <textarea
                        id={`bmv-doc-note-${requirement.id}`}
                        className="input min-h-[64px]"
                        value={documentNotes[requirement.id] ?? ""}
                        onChange={(event) =>
                          setDocumentNotes((current) => ({ ...current, [requirement.id]: event.target.value }))
                        }
                        placeholder="Add a note about this document…"
                      />
                      <button
                        type="button"
                        className="btn-secondary mt-2 w-full sm:w-auto"
                        onClick={() => void addDocumentNote(requirement.id)}
                        disabled={isNoteBusy}
                      >
                        {isNoteBusy ? "Saving…" : "Add Document Note"}
                      </button>
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="card p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Workflow Notes</h2>
        <p className="mt-1 text-xs text-slate-500">
          General notes about the entire transaction. Notes are appended in chronological order and previous notes are never
          overwritten.
        </p>
        {detail.workflow_notes.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No workflow notes yet.</p>
        ) : (
          <ol className="mt-3 space-y-2">
            {detail.workflow_notes.map((note) => (
              <li key={note.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <p className="whitespace-pre-wrap break-words text-slate-800">{note.note}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {note.created_by_name || "Unknown user"} · {formatDateTime(note.created_at)}
                </p>
              </li>
            ))}
          </ol>
        )}
        {canEdit ? (
          <div className="mt-3">
            <label htmlFor="bmv-workflow-note" className="label">
              Add workflow note
            </label>
            <textarea
              id="bmv-workflow-note"
              className="input min-h-[80px]"
              value={workflowNote}
              onChange={(event) => setWorkflowNote(event.target.value)}
              placeholder="Add a general note about this transaction…"
            />
            <button
              type="button"
              className="btn-primary mt-2 w-full sm:w-auto"
              onClick={() => void addWorkflowNote()}
              disabled={noteBusy === "workflow"}
            >
              {noteBusy === "workflow" ? "Saving…" : "Add Workflow Note"}
            </button>
          </div>
        ) : null}
      </section>

      <section className="card p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Activity History</h2>
        <p className="mt-1 text-xs text-slate-500">Chronological audit trail for this workflow.</p>
        {detail.activities.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No activity recorded yet.</p>
        ) : (
          <ol className="mt-3 space-y-3">
            {detail.activities.map((activity) => (
              <li key={activity.id} className="border-l-2 border-slate-200 pl-3">
                <p className="break-words text-sm text-slate-800">{activity.description}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {formatDateTime(activity.created_at)}
                  {activity.actor_name ? ` · ${activity.actor_name}` : ""}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
