"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "./Badge";
import { TitleLocationResolver } from "./TitleLocationResolver";
import { AlertIcon, CheckCircleIcon, XIcon } from "./Icons";
import {
  BMV_SUBMISSION_STATUSES,
  TITLE_EXCEPTION_PRIORITIES,
  TITLE_EXCEPTION_TYPES,
  TITLE_PROCESSING_STATUSES,
  TITLE_WAITING_ON,
  TITLE_TRANSACTION_CATEGORIES,
} from "@/lib/constants";
import { formatDate, formatDateTime, formatMoney, todayIso } from "@/lib/format";
import {
  formatCustodyDetails,
  formatCustodyLocation,
  TITLE_LOCATION_VERIFICATION_LABELS,
  titleLocationVerificationStatus,
  titleLocationVerificationTone,
} from "@/lib/title-custody";
import { GUIDED_STAGES, workflowStageForStatus } from "@/lib/next-action-engine";
import type { TitleOperationsBundle } from "@/lib/title-operations";

type TabKey = "overview" | "documents" | "activity" | "earnings";
const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "overview", label: "Overview" },
  { key: "documents", label: "Documents" },
  { key: "activity", label: "Activity" },
  { key: "earnings", label: "Earnings" },
];

type EarningsRow = {
  submission_id: string;
  title_transaction_id: string;
  submission_date: string;
  submitted_by_name: string | null;
  title_transaction_type: string | null;
  bmv_status: string;
  earnings_id: string | null;
  earnings_user_name: string | null;
  pay_per_title: number | string | null;
  amount: number | string | null;
  adjustment_total: number | string | null;
  adjustment_count: number;
  earnings_status: string | null;
  week_start: string | null;
  week_end: string | null;
  paid_amount: number | string | null;
  earning_paid_amount?: number | string | null;
  review_flagged_at: string | null;
  review_flag_reason: string | null;
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-800">{children}</dd>
    </div>
  );
}

function Tabs({ active, onChange, showEarnings = true }: { active: TabKey; onChange: (tab: TabKey) => void; showEarnings?: boolean }) {
  return (
    <div role="tablist" aria-label="Title record sections" className="flex flex-wrap gap-1 border-b border-slate-200 pb-px">
      {TABS.filter((tab) => showEarnings || tab.key !== "earnings").map((tab) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={active === tab.key}
          aria-controls={`title-tab-${tab.key}`}
          id={`title-tab-button-${tab.key}`}
          onClick={() => onChange(tab.key)}
          className={`min-h-[44px] shrink-0 rounded-t-lg border-b-2 px-3 py-2 text-xs font-semibold transition-colors lg:min-h-[36px] ${
            active === tab.key
              ? "border-brand-600 bg-brand-50/60 text-brand-800"
              : "border-transparent text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function TitleOperationsPanel({
  vehicleId,
  initialBundle,
  earnings,
  canEdit,
  overviewExtra,
  documentsExtra,
  activityExtra,
  canViewCompensation = true,
}: {
  vehicleId: string;
  initialBundle: TitleOperationsBundle;
  earnings: EarningsRow[];
  canEdit: boolean;
  overviewExtra?: React.ReactNode;
  documentsExtra?: React.ReactNode;
  activityExtra?: React.ReactNode;
  canViewCompensation?: boolean;
}) {
  const router = useRouter();
  const [bundle, setBundle] = useState(initialBundle);
  const [tab, setTab] = useState<TabKey>("overview");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(initialBundle.vehicle.processing_status);
  const [transactionType, setTransactionType] = useState(initialBundle.vehicle.title_transaction_type ?? "");
  const [assignedId, setAssignedId] = useState(initialBundle.vehicle.assigned_employee_id ?? "");
  const [nextAction, setNextAction] = useState(initialBundle.vehicle.next_required_action ?? "");
  const [actionDueDate, setActionDueDate] = useState(initialBundle.vehicle.action_due_date ?? "");
  const [waitingOn, setWaitingOn] = useState(initialBundle.vehicle.waiting_on ?? "");
  const [waitingReason, setWaitingReason] = useState(initialBundle.vehicle.waiting_reason ?? "");
  const [followUpDate, setFollowUpDate] = useState(initialBundle.vehicle.follow_up_date ?? "");
  const [followUpNotes, setFollowUpNotes] = useState(initialBundle.vehicle.follow_up_notes ?? "");
  const [newCustodyLocation, setNewCustodyLocation] = useState("");
  const [fileInputKey, setFileInputKey] = useState(0);
  const [compositeAction, setCompositeAction] = useState<"receive" | "return" | "file" | null>(null);

  useEffect(() => {
    setBundle(initialBundle);
    setStage(initialBundle.vehicle.processing_status);
    setTransactionType(initialBundle.vehicle.title_transaction_type ?? "");
    setAssignedId(initialBundle.vehicle.assigned_employee_id ?? "");
    setNextAction(initialBundle.vehicle.next_required_action ?? "");
    setActionDueDate(initialBundle.vehicle.action_due_date ?? "");
    setWaitingOn(initialBundle.vehicle.waiting_on ?? "");
    setWaitingReason(initialBundle.vehicle.waiting_reason ?? "");
    setFollowUpDate(initialBundle.vehicle.follow_up_date ?? "");
    setFollowUpNotes(initialBundle.vehicle.follow_up_notes ?? "");
  }, [initialBundle]);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    if (!requested) return;
    if (requested === "movement" || requested === "bmv") {
      setTab("activity");
      return;
    }
    if (requested === "earnings" && !canViewCompensation) return;
    if (TABS.some((entry) => entry.key === requested)) setTab(requested as TabKey);
  }, [canViewCompensation]);

  function changeTab(next: TabKey) {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function scrollToElement(id: string, delay = 60) {
    window.setTimeout(() => {
      const element = document.getElementById(id);
      if (!element) return;
      element.scrollIntoView({ block: "center" });
      if (element instanceof HTMLElement) element.focus({ preventScroll: true });
    }, delay);
  }

  function openTitleActivity() {
    changeTab("overview");
    window.setTimeout(() => {
      const section = document.getElementById("title-management");
      section?.scrollIntoView({ block: "start" });
      const button = document.querySelector<HTMLButtonElement>("[data-title-activity-button]");
      button?.focus();
    }, 80);
  }

  function openTitleEdit() {
    changeTab("overview");
    window.setTimeout(() => {
      const section = document.getElementById("title-management");
      section?.scrollIntoView({ block: "start" });
      const button = document.querySelector<HTMLButtonElement>("[data-title-edit-button]");
      button?.focus();
    }, 80);
  }

  async function refreshBundle() {
    const response = await fetch(`/api/vehicles/${vehicleId}/title-operations`, { cache: "no-store" });
    if (response.ok) setBundle((await response.json()) as TitleOperationsBundle);
  }

  async function postAction(payload: Record<string, unknown>, okText: string) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/title-operations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as { bundle?: TitleOperationsBundle; error?: string; fields?: Record<string, string> };
      if (!response.ok) {
        setMessage({ kind: "error", text: data.error || Object.values(data.fields ?? {})[0] || "Unable to save." });
        return false;
      }
      if (data.bundle) setBundle(data.bundle);
      setMessage({ kind: "ok", text: okText });
      router.refresh();
      return true;
    } catch {
      setMessage({ kind: "error", text: "Network error. Try again." });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveOverview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/title-operations`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          processing_status: stage,
          title_transaction_type: transactionType || null,
          assigned_employee_id: assignedId || null,
          next_required_action: nextAction,
          action_due_date: actionDueDate || null,
          waiting_on: waitingOn || null,
          waiting_reason: waitingReason || null,
          follow_up_date: followUpDate || null,
          follow_up_notes: followUpNotes || null,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { bundle?: TitleOperationsBundle; error?: string };
      if (!response.ok) {
        setMessage({ kind: "error", text: data.error || "Unable to update title operations." });
        return;
      }
      if (data.bundle) setBundle(data.bundle);
      setMessage({ kind: "ok", text: "Title stages updated." });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function submitComposite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!compositeAction) return;
    const form = new FormData(event.currentTarget);
    const config =
      compositeAction === "receive"
        ? { action: "receive_title", ok: "Title received. Receipt date, custody, stage and history are updated." }
        : compositeAction === "return"
          ? { action: "record_title_return", ok: "Title return recorded. Return date, custody, stage and history are updated." }
          : { action: "file_title", ok: "Title filed. Filing date, final location, stage and history are updated." };
    const ok = await postAction(
      {
        action: config.action,
        date: form.get("date"),
        new_location: form.get("new_location"),
        received_by_user_id: form.get("received_by_user_id") || null,
        verify_location: form.get("verify_location") === "1",
        verification_date: form.get("verification_date") || null,
        verified_by_user_id: form.get("verified_by_user_id") || null,
        verification_notes: form.get("verification_notes") || null,
        notes: form.get("notes") || null,
        final_disposition: form.get("final_disposition") || null,
      },
      config.ok,
    );
    if (ok) setCompositeAction(null);
  }

  async function addException(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
          const ok = await postAction({
      action: "exception",
      exception_type: form.get("exception_type"),
      description: form.get("description"),
      priority: form.get("priority"),
      assigned_employee_id: form.get("assigned_employee_id") || null,
      next_action: form.get("next_action") || null,
      follow_up_date: form.get("follow_up_date") || null,
    }, "Exception opened.");
    if (ok) event.currentTarget.reset();
  }

  async function addMovement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const ok = await postAction({
      action: "movement",
      new_location: form.get("new_location"),
      new_custodian: form.get("new_custodian") || null,
      reason: form.get("reason"),
      notes: form.get("notes") || null,
      received_by_user_id: form.get("received_by_user_id") || null,
      received_by_name: form.get("received_by_name") || null,
      handoff_required: form.get("handoff_required") === "on",
    }, "Title movement recorded.");
    if (ok) event.currentTarget.reset();
  }

  async function verifyLocation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const ok = await postAction(
      {
        action: "verify_location",
        verification_notes: form.get("verification_notes") || null,
        attachment_id: form.get("attachment_id") || null,
      },
      "Physical title location verified.",
    );
    if (ok) event.currentTarget.reset();
  }

  async function uploadDocuments(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    setMessage(null);
    const failed: string[] = [];
    for (const file of Array.from(files)) {
      const form = new FormData();
      form.set("entityType", "vehicle");
      form.set("entityId", vehicleId);
      form.set("category", "title");
      form.set("file", file);
      const response = await fetch("/api/attachments", { method: "POST", body: form });
      if (!response.ok) failed.push(file.name);
    }
    await refreshBundle();
    setFileInputKey((key) => key + 1);
    setBusy(false);
    setMessage(failed.length ? { kind: "error", text: `Some files failed: ${failed.join(", ")}` } : { kind: "ok", text: "Documents uploaded." });
    router.refresh();
  }

  async function uploadProof(submissionId: string, transactionId: string, file: File | null) {
    if (!file) return;
    setBusy(true);
    setMessage(null);
    const form = new FormData();
    form.set("entityType", "title_transaction");
    form.set("entityId", transactionId);
    form.set("category", "bmv_receipt");
    form.set("file", file);
    const response = await fetch("/api/attachments", { method: "POST", body: form });
    setBusy(false);
    if (!response.ok) {
      setMessage({ kind: "error", text: "Unable to upload submission proof." });
      return;
    }
    await refreshBundle();
    setMessage({ kind: "ok", text: `Submission proof uploaded for ${submissionId.slice(0, 8)}.` });
    router.refresh();
  }

  const v = bundle.vehicle;

  type PrimaryAction = { label: string; hint: string; run: () => void };
  const writeActions: Record<string, PrimaryAction> = {
    awaiting_original_title: {
      label: "Record Title Received",
      hint: "Record receipt date, receiving employee, physical location and custody in one step.",
      run: () => setCompositeAction("receive"),
    },
    title_received: {
      label: "Verify Physical Location",
      hint: "Confirm where the physical title is and who holds it.",
      run: () => {
        changeTab("activity");
        scrollToElement("mv-location");
      },
    },
    awaiting_documents: {
      label: "Continue Processing",
      hint: "Update the workflow or collect the missing documents.",
      run: () => {
        changeTab("overview");
        scrollToElement("ops-stage");
      },
    },
    ready_for_processing: {
      label: "Continue Processing",
      hint: "Update the workflow and move the title to In Progress.",
      run: () => {
        changeTab("overview");
        scrollToElement("ops-stage");
      },
    },
    in_progress: {
      label: "Continue Processing",
      hint: "Update the workflow, documents or BMV submission.",
      run: () => {
        changeTab("overview");
        scrollToElement("ops-stage");
      },
    },
    exception_needs_attention: {
      label: "Continue Processing",
      hint: "Resolve the open exception, then continue the workflow.",
      run: () => {
        changeTab("overview");
        scrollToElement("ops-stage");
      },
    },
    ready_for_bmv: {
      label: "Submit to BMV",
      hint: "Open Record Title Activity to submit the title to the BMV.",
      run: openTitleActivity,
    },
    submitted_to_bmv: {
      label: "Record BMV Update",
      hint: "Record the BMV status, receipt or confirmation details.",
      run: () => {
        changeTab("activity");
        scrollToElement("title-tab-bmv", 80);
      },
    },
    bmv_pending: {
      label: "Record BMV Update",
      hint: "Record the BMV status, receipt or confirmation details.",
      run: () => {
        changeTab("activity");
        scrollToElement("title-tab-bmv", 80);
      },
    },
    bmv_rejected: {
      label: "Review BMV Rejection",
      hint: "Review the rejection and correct the submission.",
      run: () => {
        changeTab("activity");
        scrollToElement("title-tab-bmv", 80);
      },
    },
    bmv_approved: {
      label: "Record Title Returned",
      hint: "The BMV approved the title. Record the physical return when it arrives.",
      run: () => setCompositeAction("return"),
    },
    awaiting_return: {
      label: "Record Title Returned",
      hint: "Record the return date, receiving employee and physical location in one step.",
      run: () => setCompositeAction("return"),
    },
    returned_to_dealership: {
      label: "File Title",
      hint: "Record final storage location, filing date and disposition in one step.",
      run: () => setCompositeAction("file"),
    },
    ready_for_filing: {
      label: "File Title",
      hint: "Record final storage location, filing date and disposition in one step.",
      run: () => setCompositeAction("file"),
    },
    total_loss_reported: {
      label: "Record Total-Loss Intake",
      hint: "Confirm the insurance company, claim number, adjuster and vehicle disposition in the transaction workspace below.",
      run: () => { changeTab("overview"); scrollToElement("title-transaction-workspaces"); },
    },
    insurance_claim_opened: {
      label: "Update Insurance Claim",
      hint: "Track settlement, original title availability and documents in the transaction workspace below.",
      run: () => { changeTab("overview"); scrollToElement("title-transaction-workspaces"); },
    },
    settlement_pending: {
      label: "Follow up with insurer",
      hint: "Record the settlement update, follow-up date and next action in the transaction workspace below.",
      run: () => { changeTab("overview"); scrollToElement("title-transaction-workspaces"); },
    },
    settlement_approved: {
      label: "Confirm Disposition",
      hint: "Confirm whether the owner retains the vehicle or the insurer acquires it.",
      run: () => { changeTab("overview"); scrollToElement("title-transaction-workspaces"); },
    },
    disposition_confirmed: {
      label: "Request Title Documents",
      hint: "Request the title documents needed for the confirmed disposition.",
      run: () => { changeTab("overview"); scrollToElement("title-transaction-workspaces"); },
    },
    title_documents_requested: {
      label: "Obtain Original Title",
      hint: "Follow up for the original title and its supporting documents.",
      run: () => { changeTab("overview"); scrollToElement("title-transaction-workspaces"); },
    },
    final_disposition_recorded: {
      label: "Complete Transaction",
      hint: "Review the claim records, documents and final disposition, then complete the transaction.",
      run: () => { changeTab("overview"); scrollToElement("ops-stage"); },
    },
  };
  const insurancePrimary: PrimaryAction = {
    label: bundle.next_action.action,
    hint: bundle.next_action.reason,
    run: () => { changeTab("overview"); scrollToElement("title-transaction-workspaces"); },
  };
  const historyAction: PrimaryAction = {
    label: "View History",
    hint: "This title is complete. Review the full activity history.",
    run: () => {
      changeTab("activity");
      scrollToElement("title-activity-timeline", 80);
    },
  };
  const stagePrimary = writeActions[v.processing_status];
  const isInsuranceTransaction = v.title_transaction_type === "insurance_total_loss";
  const enginePrimary: PrimaryAction = { label: bundle.next_action.action, hint: bundle.next_action.reason, run: () => { changeTab("overview"); scrollToElement("ops-override"); } };
  const primaryAction = canEdit
    ? isInsuranceTransaction
      ? insurancePrimary
      : stagePrimary
        ? { ...stagePrimary, label: bundle.next_action.isOverride ? bundle.next_action.action : stagePrimary.label }
        : enginePrimary
    : historyAction;

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={TITLE_PROCESSING_STATUSES.tone(v.processing_status)}>{TITLE_PROCESSING_STATUSES.label(v.processing_status)}</Badge>
            <Badge tone={bundle.aging.level === "overdue" ? "red" : bundle.aging.level === "alert" ? "red" : bundle.aging.level === "warning" ? "yellow" : "green"}>
              {bundle.aging.days_in_stage} day{bundle.aging.days_in_stage === 1 ? "" : "s"} in stage · {bundle.aging.label}
            </Badge>
            <Badge tone={titleLocationVerificationTone(titleLocationVerificationStatus({ location: v.physical_location, verified: v.physical_location_verified, originalTitleReceived: v.original_title_received, hasLocationException: bundle.exceptions.some((item) => item.status === "open" && item.exception_type === "title_location_unknown") }))}>
              {TITLE_LOCATION_VERIFICATION_LABELS[titleLocationVerificationStatus({ location: v.physical_location, verified: v.physical_location_verified, originalTitleReceived: v.original_title_received, hasLocationException: bundle.exceptions.some((item) => item.status === "open" && item.exception_type === "title_location_unknown") })]}
            </Badge>
            {bundle.exceptions.some((item) => item.status === "open") ? <Badge tone="red">{bundle.exceptions.filter((item) => item.status === "open").length} open exception(s)</Badge> : null}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Physical custody: <span className="font-medium text-slate-700">{v.physical_location || "Unknown / Needs Verification"}</span>
            {" · "}Custodian: <span className="font-medium text-slate-700">{v.physical_custodian || "—"}</span>
            {" · "}Assigned: <span className="font-medium text-slate-700">{v.assigned_employee_name || "—"}</span>
          </p>
        </div>
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
          <p className="font-semibold">Next: {bundle.next_action.action}</p>
          {bundle.next_action.isOverride ? <p>Override active · recommended: {bundle.next_action.recommendedAction} · reason: {bundle.next_action.overrideReason || "—"}</p> : null}
          {bundle.next_action.blocker ? <p className="font-medium text-red-800">Blocker: {bundle.next_action.blocker}</p> : null}
        </div>
      </div>

      {(() => {
        const stageKey = workflowStageForStatus(v.processing_status);
        const stageIndex = Math.max(0, GUIDED_STAGES.findIndex((item) => item.key === stageKey));
        const stage = GUIDED_STAGES[stageIndex];
        return (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5" data-guided-workflow="1" data-current-stage={stage.key}>
            <ol className="flex gap-1 overflow-x-auto pb-1" aria-label="Guided title processing stages">
              {GUIDED_STAGES.map((item, index) => {
                const done = index < stageIndex || (v.processing_status === "completed" && index === stageIndex);
                const current = index === stageIndex;
                return (
                  <li
                    key={item.key}
                    aria-current={current ? "step" : undefined}
                    data-guided-stage={item.key}
                    className={`flex min-h-[32px] shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                      current
                        ? "border-brand-400 bg-brand-50 text-brand-800"
                        : done
                          ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                          : "border-slate-200 bg-white text-slate-500"
                    }`}
                  >
                    <span className="tabular-nums" aria-hidden="true">{done ? "✓" : index + 1}</span>
                    {item.label}
                  </li>
                );
              })}
            </ol>
            <p className="mt-1.5 text-[11px] text-slate-600">
              <span className="font-semibold text-slate-800">Current stage: {stage.label}.</span> {stage.hint}
              {v.title_transaction_type ? ` Transaction type: ${TITLE_TRANSACTION_CATEGORIES.label(v.title_transaction_type)}.` : " Set the transaction type to adapt the required steps."}
            </p>
          </div>
        );
      })()}

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2 min-[420px]:flex-row min-[420px]:items-center">
          <button
            type="button"
            className="btn-primary w-full min-[420px]:w-auto"
            onClick={primaryAction.run}
            data-primary-action={v.processing_status}
          >
            {primaryAction.label}
          </button>
          <details className="relative w-full min-[420px]:w-auto">
            <summary className="btn-secondary w-full cursor-pointer list-none min-[420px]:w-auto">More Actions</summary>
            <div className="mt-2 flex flex-col gap-1 rounded-lg border border-slate-200 bg-white p-2 shadow-lg sm:absolute sm:right-0 sm:z-20 sm:w-64">
              <button type="button" className="btn-tertiary justify-start" onClick={() => { changeTab("overview"); scrollToElement("ops-stage"); }}>Edit workflow</button>
              <button type="button" className="btn-tertiary justify-start" onClick={() => { changeTab("overview"); scrollToElement("ops-override"); }}>Override next action</button>
              <button type="button" className="btn-tertiary justify-start" onClick={() => { changeTab("activity"); scrollToElement("mv-location"); }}>Record movement</button>
              <button type="button" className="btn-tertiary justify-start" onClick={() => { changeTab("documents"); scrollToElement("ops-doc-upload"); }}>Upload document</button>
              <button type="button" className="btn-tertiary justify-start" onClick={openTitleActivity}>Record title activity</button>
              <button type="button" className="btn-tertiary justify-start" onClick={openTitleEdit}>Edit title details</button>
              <button type="button" className="btn-tertiary justify-start" onClick={() => { changeTab("activity"); scrollToElement("title-activity-timeline", 80); }}>Open activity timeline</button>
              {canViewCompensation ? (
                <button type="button" className="btn-tertiary justify-start" onClick={() => changeTab("earnings")}>Open earnings</button>
              ) : null}
            </div>
          </details>
        </div>
        <p className="text-[11px] text-slate-500">{primaryAction.hint}</p>
      </div>

      <div className="mt-3">
        <Tabs active={tab} onChange={changeTab} showEarnings={canViewCompensation} />
      </div>

      {message ? (
        <div role="status" className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${message.kind === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-700"}`}>
          {message.kind === "ok" ? <CheckCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
          <span>{message.text}</span>
        </div>
      ) : null}

      {compositeAction ? (
        <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto px-3 py-4 sm:py-8">
          <button
            type="button"
            aria-label="Close"
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => { if (!busy) setCompositeAction(null); }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={compositeAction === "receive" ? "Record title received" : compositeAction === "return" ? "Record title returned" : "File title"}
            className="relative my-auto w-full max-w-lg rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  {compositeAction === "receive" ? "Record Title Received" : compositeAction === "return" ? "Record Title Returned" : "File Title"}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {compositeAction === "receive"
                    ? "Saves the receipt date, receiving employee, physical location, custody, processing stage and movement history together."
                    : compositeAction === "return"
                      ? "Saves the return date, receiving employee, physical location, custody, processing stage and movement history together."
                      : "Saves final storage location, filing date, final disposition, processing stage and movement history together."}
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" onClick={() => setCompositeAction(null)} disabled={busy} aria-label="Close">
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={submitComposite} className="mt-4 space-y-3">
              <div>
                <label htmlFor="composite-date" className="label">
                  {compositeAction === "receive" ? "Date received" : compositeAction === "return" ? "Date returned" : "Filing date"}
                </label>
                <input id="composite-date" name="date" type="date" className="input" defaultValue={todayIso()} required disabled={busy} />
              </div>
              <div>
                <label htmlFor="composite-location" className="label">Physical title location</label>
                <select
                  id="composite-location"
                  name="new_location"
                  className="input"
                  defaultValue=""
                  required
                  disabled={busy}
                >
                  <option value="">Select location…</option>
                  {bundle.custody_locations.filter((location) => location.active).map((location) => (
                    <option key={location.id} value={location.name}>{location.name}</option>
                  ))}
                  {bundle.custody_locations.some((location) => location.name === "Filing Cabinet / Storage") ? null : (
                    <option value="Filing Cabinet / Storage">Filing Cabinet / Storage</option>
                  )}
                </select>
              </div>
              <div>
                <label htmlFor="composite-receiver" className="label">Received by employee</label>
                <select id="composite-receiver" name="received_by_user_id" className="input" defaultValue={assignedId || ""} disabled={busy}>
                  <option value="">Use my account</option>
                  {bundle.employees.map((employee) => (
                    <option key={employee.id} value={employee.id}>{employee.name}</option>
                  ))}
                </select>
              </div>
              {compositeAction === "file" ? (
                <div>
                  <label htmlFor="composite-disposition" className="label">Final disposition</label>
                  <input id="composite-disposition" name="final_disposition" className="input" placeholder="e.g. Filed for dealer inventory, sent to customer" disabled={busy} />
                </div>
              ) : null}
              <div>
                <label htmlFor="composite-verify" className="label">Physical location verification</label>
                <select id="composite-verify" name="verify_location" className="input" defaultValue="0" disabled={busy} data-composite-verification-status>
                  <option value="0">Unverified — verification required</option>
                  <option value="1">Verified</option>
                </select>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="composite-verified-date" className="label">Date verified (when verified)</label>
                  <input id="composite-verified-date" name="verification_date" type="date" className="input" defaultValue={todayIso()} disabled={busy} />
                </div>
                <div>
                  <label htmlFor="composite-verified-by" className="label">Verified by (when verified)</label>
                  <select id="composite-verified-by" name="verified_by_user_id" className="input" defaultValue="" disabled={busy}>
                    <option value="">My account</option>
                    {bundle.employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>{employee.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="composite-verification-notes" className="label">Verification notes (required when verified)</label>
                <input id="composite-verification-notes" name="verification_notes" className="input" maxLength={2000} disabled={busy} placeholder="How was the physical location confirmed?" />
              </div>
              <div>
                <label htmlFor="composite-notes" className="label">Movement / receipt notes</label>
                <textarea id="composite-notes" name="notes" className="input min-h-[70px]" rows={2} disabled={busy} />
              </div>
              <div className="flex flex-col-reverse gap-2 pt-1 min-[420px]:flex-row min-[420px]:justify-end">
                <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={() => setCompositeAction(null)} disabled={busy}>Cancel</button>
                <button type="submit" className="btn-primary w-full min-[420px]:w-auto" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <div
        id="title-tab-overview"
        role="tabpanel"
        aria-labelledby="title-tab-button-overview"
        className="mt-4 space-y-4"
        hidden={tab !== "overview"}
      >
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Vehicle"><span className="font-semibold">{v.vehicle_label}</span></Field>
            <Field label="VIN"><span className="font-mono text-xs">{v.vin}</span></Field>
            <Field label="Transaction type">{v.title_transaction_type ? TITLE_TRANSACTION_CATEGORIES.label(v.title_transaction_type) : "—"}</Field>
            <Field label="Dealership">{v.dealership_location || "—"}</Field>
            <Field label="Processing status">{TITLE_PROCESSING_STATUSES.label(v.processing_status)}</Field>
            <Field label="Physical location">{v.physical_location || "Unknown Location"}</Field>
            <Field label="Current custodian">{v.physical_custodian || "—"}</Field>
            <Field label="Assigned employee">{v.assigned_employee_name || "—"}</Field>
            <Field label="Last movement">{v.previous_physical_location ? `From ${v.previous_physical_location}` : "No movement yet"}</Field>
            <Field label="Next required action">
              {bundle.next_action.action}
              {bundle.next_action.isOverride ? <span className="block text-[11px] text-amber-700">Override · recommended: {bundle.next_action.recommendedAction}</span> : null}
            </Field>
            <Field label="Current blocker">{bundle.next_action.blocker || "None"}</Field>
            <Field label="Action due date">{v.action_due_date ? formatDate(String(v.action_due_date).slice(0, 10)) : "—"}</Field>
            <Field label="Waiting on">{v.waiting_on ? TITLE_WAITING_ON.label(v.waiting_on) : "—"}{v.waiting_reason ? ` · ${v.waiting_reason}` : ""}</Field>
            <Field label="Next follow-up">{(bundle.next_action.followUpDate || v.follow_up_date) ? formatDate(String(bundle.next_action.followUpDate || v.follow_up_date).slice(0, 10)) : "—"}{v.last_follow_up_at ? ` · last ${formatDate(String(v.last_follow_up_at).slice(0, 10))}` : ""}</Field>
            <Field label="Stage since">{formatDate(String(v.status_entered_at).slice(0, 10))}</Field>
            <Field label="Customer">{v.customer_name || "—"}</Field>
          </dl>

          {canEdit ? (
            <form onSubmit={saveOverview} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Update title workflow</p>
              <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label htmlFor="ops-stage" className="label">Processing status</label>
                  <select id="ops-stage" className="input" value={stage} onChange={(event) => setStage(event.target.value)}>
                    {TITLE_PROCESSING_STATUSES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="ops-type" className="label">Title Transaction Type</label>
                  <select id="ops-type" className="input" value={transactionType} onChange={(event) => setTransactionType(event.target.value)}>
                    <option value="">—</option>
                    {TITLE_TRANSACTION_CATEGORIES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="ops-employee" className="label">Assigned employee</label>
                  <select id="ops-employee" className="input" value={assignedId} onChange={(event) => setAssignedId(event.target.value)}>
                    <option value="">Unassigned</option>
                    {bundle.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="ops-next" className="label">Next required action</label>
                  <input id="ops-next" className="input" value={nextAction} onChange={(event) => setNextAction(event.target.value)} placeholder={bundle.next_actions[0] || "e.g. Collect signed title"} />
                </div>
                <div>
                  <label htmlFor="ops-due" className="label">Action due date</label>
                  <input id="ops-due" type="date" className="input" value={actionDueDate} onChange={(event) => setActionDueDate(event.target.value)} />
                </div>
                <div>
                  <label htmlFor="ops-waiting" className="label">Waiting on</label>
                  <select id="ops-waiting" className="input" value={waitingOn} onChange={(event) => setWaitingOn(event.target.value)}>
                    <option value="">Not waiting on anyone</option>
                    {TITLE_WAITING_ON.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="ops-followup" className="label">Next follow-up date</label>
                  <input id="ops-followup" type="date" className="input" value={followUpDate} onChange={(event) => setFollowUpDate(event.target.value)} />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="ops-waiting-reason" className="label">What is needed / who is providing it</label>
                  <input id="ops-waiting-reason" className="input" value={waitingReason} onChange={(event) => setWaitingReason(event.target.value)} placeholder="e.g. Auction is sending the original title" />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="ops-followup-notes" className="label">Follow-up notes</label>
                  <input id="ops-followup-notes" className="input" value={followUpNotes} onChange={(event) => setFollowUpNotes(event.target.value)} placeholder="Notes for the next follow-up" />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save workflow"}</button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => void postAction({ action: "follow_up", follow_up_date: followUpDate || null, follow_up_notes: followUpNotes || null, waiting_on: waitingOn || null, waiting_reason: waitingReason || null }, "Follow-up logged. Status was not changed.")}
                >
                  Log follow-up performed
                </button>
                <a href={`/api/vehicles/${vehicleId}/qr-label`} target="_blank" rel="noreferrer" className="btn-secondary">
                  Print QR folder label
                </a>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">Logging a follow-up records the date and notes only. It does not mark the title complete or change its status.</p>
            </form>
          ) : null}

          {canEdit ? (
            <details id="ops-override" className="scroll-mt-24 rounded-xl border border-slate-200 bg-slate-50/50 p-3" data-next-action-override>
              <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-slate-500">Override next action</summary>
              <p className="mt-1 text-[11px] text-slate-500">
                Recommended: <span className="font-semibold text-slate-700">{bundle.next_action.recommendedAction}</span>. An override records a reason and never changes processing status, title custody, ownership or legal records.
              </p>
              <form
                className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-4"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const ok = await postAction({ action: "override_next_action", action_label: form.get("action_label"), reason: form.get("reason") }, "Next-action override saved.");
                  if (ok) await refreshBundle();
                }}
              >
                <div className="sm:col-span-2">
                  <label htmlFor="override-action" className="label">Override action</label>
                  <input id="override-action" name="action_label" className="input" defaultValue={bundle.next_action.isOverride ? bundle.next_action.action : ""} placeholder={bundle.next_action.recommendedAction} />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="override-reason" className="label">Reason (required)</label>
                  <input id="override-reason" name="reason" className="input" required placeholder="Why this action is next" />
                </div>
                <div className="sm:col-span-4">
                  <button type="submit" className="btn-secondary" disabled={busy}>Save override</button>
                </div>
              </form>
            </details>
          ) : null}

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Exceptions</h4>
            {bundle.exceptions.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">No title exceptions recorded.</p>
            ) : (
              <div className="mt-2 space-y-2">
                {bundle.exceptions.map((exception) => (
                  <article key={exception.id} className={`rounded-lg border p-2.5 text-xs ${exception.status === "open" ? "border-red-200 bg-red-50/40" : "border-slate-200 bg-white"}`}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={exception.status === "open" ? "red" : "green"}>{exception.status === "open" ? "Open" : "Resolved"}</Badge>
                      <Badge tone={TITLE_EXCEPTION_PRIORITIES.tone(exception.priority)}>{TITLE_EXCEPTION_PRIORITIES.label(exception.priority)}</Badge>
                      <span className="font-semibold text-slate-900">{TITLE_EXCEPTION_TYPES.label(exception.exception_type)}</span>
                      <span className="text-slate-500">Opened {formatDate(String(exception.opened_at).slice(0, 10))}{exception.opened_by_name ? ` by ${exception.opened_by_name}` : ""}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-slate-700">{exception.description}</p>
                    {exception.assigned_employee_name ? <p className="mt-0.5 text-slate-500">Assigned to {exception.assigned_employee_name}</p> : null}
                    {exception.next_action ? <p className="mt-0.5 text-slate-700"><span className="font-semibold">Next action:</span> {exception.next_action}</p> : null}
                    {exception.follow_up_date ? <p className="mt-0.5 text-slate-600"><span className="font-semibold">Follow-up:</span> {formatDate(exception.follow_up_date)}</p> : null}
                    {exception.events && exception.events.length > 0 ? (
                      <ul className="mt-1.5 space-y-0.5 border-l-2 border-slate-200 pl-2 text-[11px] text-slate-500">
                        {exception.events.map((event) => (
                          <li key={event.id}>{formatDateTime(event.created_at)} · {event.event_type}{event.actor_name ? ` · ${event.actor_name}` : ""}{event.note ? ` · ${event.note}` : ""}</li>
                        ))}
                      </ul>
                    ) : null}
                    {exception.status === "resolved" ? (
                      <p className="mt-1 rounded bg-emerald-50 px-2 py-1 text-emerald-800">Resolved {formatDate(String(exception.resolved_at).slice(0, 10))} by {exception.resolved_by_name || "—"}: {exception.resolution_notes}</p>
                    ) : canEdit ? (
                      <form
                        className="mt-2 flex flex-col gap-2 sm:flex-row"
                        onSubmit={async (event) => {
                          event.preventDefault();
                          const form = new FormData(event.currentTarget);
                          const ok = await postAction({ action: "resolve_exception", exception_id: exception.id, resolution_notes: form.get("resolution_notes") }, "Exception resolved.");
                          if (ok) event.currentTarget.reset();
                        }}
                      >
                        <input name="resolution_notes" className="input flex-1" placeholder="Resolution notes (required)" required />
                        <button type="submit" className="btn-secondary shrink-0" disabled={busy}>Resolve</button>
                      </form>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
            {canEdit ? (
              <details className="mt-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3" data-exception-form>
                <summary className="cursor-pointer list-none text-xs font-semibold text-brand-700 marker:hidden">
                  + Add exception (select type, priority, assignee, next action and follow-up date)
                </summary>
              <form onSubmit={addException} className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label htmlFor="exc-type" className="label">Exception type</label>
                  <select id="exc-type" name="exception_type" className="input" required>
                    {TITLE_EXCEPTION_TYPES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="exc-priority" className="label">Priority</label>
                  <select id="exc-priority" name="priority" className="input" defaultValue="medium">
                    {TITLE_EXCEPTION_PRIORITIES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="exc-assignee" className="label">Assigned employee</label>
                  <select id="exc-assignee" name="assigned_employee_id" className="input" defaultValue="">
                    <option value="">Unassigned</option>
                    {bundle.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="exc-desc" className="label">Description</label>
                  <input id="exc-desc" name="description" className="input" required placeholder="Describe the title exception" />
                </div>
                <div>
                  <label htmlFor="exc-next" className="label">Next action</label>
                  <input id="exc-next" name="next_action" className="input" placeholder="e.g. Obtain corrected title application" />
                </div>
                <div>
                  <label htmlFor="exc-followup" className="label">Follow-up date</label>
                  <input id="exc-followup" name="follow_up_date" type="date" className="input" />
                </div>
                <button type="submit" className="btn-secondary sm:col-span-2 lg:col-span-4 lg:w-fit" disabled={busy}>Open exception</button>
              </form>
              </details>
            ) : null}
          </div>
          {overviewExtra ? <div className="border-t border-slate-200 pt-4">{overviewExtra}</div> : null}
      </div>

      <div
        id="title-tab-documents"
        role="tabpanel"
        aria-labelledby="title-tab-button-documents"
        className="mt-4 space-y-4"
        hidden={tab !== "documents"}
      >
          <div className={`rounded-lg border px-3 py-2 text-xs ${bundle.checklist.complete ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
            {bundle.checklist.required_count === 0
              ? `No configured document requirements for ${bundle.checklist.state_code || "this state"}${bundle.checklist.transaction_type ? ` / ${TITLE_TRANSACTION_CATEGORIES.label(bundle.checklist.transaction_type)}` : ""}.`
              : bundle.checklist.complete
                ? `Document checklist complete (${bundle.checklist.required_count} required item${bundle.checklist.required_count === 1 ? "" : "s"}).`
                : `Missing required documents: ${bundle.checklist.missing.join(", ")}.`}
          </div>

          {bundle.checklist.items.length > 0 ? (
            <div className="space-y-2">
              {bundle.checklist.items.map((item) => (
                <article key={item.key} className={`rounded-lg border p-2.5 text-xs ${item.satisfied ? "border-emerald-200 bg-white" : "border-amber-300 bg-amber-50/40"}`}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={item.satisfied ? "green" : "red"}>{item.satisfied ? (item.overridden ? "Override documented" : "Uploaded") : "Missing"}</Badge>
                    <span className="font-semibold text-slate-900">{item.name}</span>
                    {item.required ? <span className="text-[10px] uppercase tracking-wide text-slate-400">Required</span> : <span className="text-[10px] uppercase tracking-wide text-slate-400">Optional</span>}
                    <span className="text-slate-500">{item.state_code || "—"} · {item.transaction_type ? TITLE_TRANSACTION_CATEGORIES.label(item.transaction_type) : "All transaction types"} · {item.source === "bmv_workflow" ? "BMV workflow" : "Title requirement"}</span>
                  </div>
                  {item.description ? <p className="mt-1 text-slate-600">{item.description}</p> : null}
                  {item.matched_attachments.length > 0 ? (
                    <p className="mt-1 flex flex-wrap gap-2">
                      {item.matched_attachments.map((file) => (
                        <a key={file.id} href={`/api/attachments/${file.id}/file`} className="font-medium text-brand-700 hover:underline">{file.original_filename}</a>
                      ))}
                    </p>
                  ) : null}
                  {item.overridden && item.override_reason ? <p className="mt-1 text-slate-600">Override: {item.override_reason}</p> : null}
                  {!item.satisfied && item.requirement_id && canEdit ? (
                    <form
                      className="mt-2 flex flex-col gap-2 sm:flex-row"
                      onSubmit={async (event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        setBusy(true);
                        setMessage(null);
                        const response = await fetch(`/api/vehicles/${vehicleId}/title-operations`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "override_document", requirement_id: item.requirement_id, reason: form.get("reason") }),
                        });
                        const data = (await response.json().catch(() => ({}))) as { bundle?: TitleOperationsBundle; error?: string };
                        setBusy(false);
                        if (!response.ok) { setMessage({ kind: "error", text: data.error || "Unable to save override." }); return; }
                        if (data.bundle) setBundle(data.bundle);
                        setMessage({ kind: "ok", text: "Document exception documented." });
                        router.refresh();
                      }}
                    >
                      <input name="reason" className="input flex-1" required placeholder="Documented reason for exception / override" />
                      <button type="submit" className="btn-secondary shrink-0" disabled={busy}>Document override</button>
                    </form>
                  ) : null}
                </article>
              ))}
            </div>
          ) : null}

          {canEdit ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
              <label htmlFor="ops-doc-upload" className="label">Upload title documents, BMV forms or receipts</label>
              <input
                key={fileInputKey}
                id="ops-doc-upload"
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv"
                className="block w-full text-xs text-slate-600"
                onChange={(event) => void uploadDocuments(event.target.files)}
                disabled={busy}
              />
              <p className="mt-1 text-[11px] text-slate-500">Files are linked to this vehicle and appear in the checklist when their name matches the requirement.</p>
            </div>
          ) : null}

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Uploaded files ({bundle.attachments.length})</h4>
            {bundle.attachments.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">No files uploaded for this vehicle yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">
                {bundle.attachments.map((file) => (
                  <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                    <a href={`/api/attachments/${file.id}/file`} className="font-medium text-brand-700 hover:underline">{file.original_filename}</a>
                    <span className="text-slate-500">{file.category} · {formatDate(String(file.created_at).slice(0, 10))}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {documentsExtra ? <div className="border-t border-slate-200 pt-4">{documentsExtra}</div> : null}
      </div>

      <div
        id="title-tab-movement"
        role="tabpanel"
        aria-labelledby="title-tab-button-activity"
        className="mt-4 space-y-4"
        hidden={tab !== "activity"}
      >
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Location &amp; History</h4>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-3">
            <Field label="Current physical location">
              {formatCustodyLocation(v.physical_location, v.physical_location_type, v.physical_location_details)}
              {formatCustodyDetails(v.physical_location_details) ? (
                <span className="block text-[11px] text-slate-500">{formatCustodyDetails(v.physical_location_details)}</span>
              ) : null}
            </Field>
            <Field label="Current custodian">
              {v.physical_custodian || "—"}
              {formatCustodyDetails(v.physical_custodian_details) ? (
                <span className="block text-[11px] text-slate-500">{formatCustodyDetails(v.physical_custodian_details)}</span>
              ) : null}
            </Field>
            <Field label="Last movement">{v.physical_location_updated_at ? formatDateTime(String(v.physical_location_updated_at)) : "—"}</Field>
            <Field label="Previous location">{v.previous_physical_location || "—"}</Field>
            <Field label="Previous custodian">{v.previous_physical_custodian || "—"}</Field>
            <Field label="Verification">
              {v.physical_location_verified ? "Verified" : "Needs acknowledgment / verification"}
              {v.physical_location_verified ? (
                <span className="block text-[11px] text-slate-500">
                  {v.physical_location_verified_at ? formatDateTime(String(v.physical_location_verified_at)) : "Time not recorded"}
                  {v.physical_location_verified_by_name ? ` · ${v.physical_location_verified_by_name}` : ""}
                  {v.physical_location_verification_notes ? ` · ${v.physical_location_verification_notes}` : ""}
                </span>
              ) : null}
            </Field>
          </dl>

          {canEdit && !v.physical_location_verified ? (
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <h5 className="text-xs font-semibold text-slate-700">Verify physical title location</h5>
              {!v.physical_location || /unknown|needs verification/i.test(v.physical_location) ? (
                <p className="mt-1 text-xs text-slate-500">Record where the paper title physically is before you verify the location.</p>
              ) : (
                <form onSubmit={verifyLocation} className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="verify-notes" className="label">Verification evidence or notes</label>
                    <input id="verify-notes" name="verification_notes" className="input" required placeholder="e.g. Seen in Title Safe with Tyler on 12/23" />
                  </div>
                  <div>
                    <label htmlFor="verify-attachment" className="label">Evidence document (optional)</label>
                    <select id="verify-attachment" name="attachment_id" className="input" defaultValue="">
                      <option value="">No document</option>
                      {bundle.attachments.map((file) => (
                        <option key={file.id} value={file.id}>{file.original_filename}</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <button type="submit" className="btn-primary" disabled={busy}>
                      {busy ? "Saving…" : `Verify title is at ${formatCustodyLocation(v.physical_location, v.physical_location_type, v.physical_location_details)}`}
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : null}

          {canEdit ? (
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <TitleLocationResolver
                vehicleId={vehicleId}
                currentLocation={v.physical_location}
                currentCustodian={v.physical_custodian}
                currentLocationType={v.physical_location_type}
                currentLocationDetails={v.physical_location_details}
                currentVerified={v.physical_location_verified}
                originalTitleReceived={v.original_title_received === true}
                currentVerificationAttachmentId={v.physical_location_verification_attachment_id ?? null}
                unresolvedException={(() => {
                  const open = bundle.exceptions.find((item) => item.status === "open" && item.exception_type === "title_location_unknown");
                  return open ? { id: open.id, description: open.description } : null;
                })()}
                canEdit={canEdit}
              />
            </div>
          ) : null}

          {canEdit ? (
            <details className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
              <summary className="cursor-pointer text-xs font-semibold text-slate-700">Advanced movement form</summary>
            <form onSubmit={addMovement} className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="mv-location" className="label">New physical location</label>
                <select id="mv-location" name="new_location" className="input" required defaultValue="">
                  <option value="">Select location…</option>
                  {bundle.custody_locations.filter((location) => location.active).map((location) => (
                    <option key={location.id} value={location.name}>{location.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="mv-received" className="label">Received by employee</label>
                <select id="mv-received" name="received_by_user_id" className="input" defaultValue="">
                  <option value="">Not an employee handoff</option>
                  {bundle.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="mv-custodian" className="label">New custodian</label>
                <input id="mv-custodian" name="new_custodian" className="input" placeholder="Person or party holding the title" />
              </div>
              <div>
                <label htmlFor="mv-reason" className="label">Reason for movement</label>
                <input id="mv-reason" name="reason" className="input" required placeholder="e.g. Sent to BMV, filed, handed to processor" />
              </div>
              <div>
                <label htmlFor="mv-notes" className="label">Notes</label>
                <input id="mv-notes" name="notes" className="input" placeholder="Optional notes" />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 sm:col-span-2">
                <input type="checkbox" name="handoff_required" className="h-4 w-4 rounded border-slate-300" />
                Require receiving employee acknowledgment
              </label>
              <button type="submit" className="btn-primary sm:col-span-2 lg:col-span-2" disabled={busy}>{busy ? "Saving…" : "Record movement"}</button>

              <div className="sm:col-span-2 lg:col-span-4">
                <label htmlFor="mv-new-location" className="label">Add a custody location</label>
                <div className="flex gap-2">
                  <input id="mv-new-location" className="input flex-1" value={newCustodyLocation} onChange={(event) => setNewCustodyLocation(event.target.value)} placeholder="New location name" />
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy || !newCustodyLocation.trim()}
                    onClick={async () => {
                      setBusy(true);
                      setMessage(null);
                      const response = await fetch("/api/title-operations/locations", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ name: newCustodyLocation }),
                      });
                      const data = (await response.json().catch(() => ({}))) as { error?: string };
                      setBusy(false);
                      if (!response.ok) { setMessage({ kind: "error", text: data.error || "Unable to add location." }); return; }
                      setNewCustodyLocation("");
                      await refreshBundle();
                      setMessage({ kind: "ok", text: "Custody location added." });
                    }}
                  >
                    Add location
                  </button>
                </div>
              </div>
            </form>
            </details>
          ) : null}

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Movement and handoff history</h4>
            {bundle.movements.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">No title movements recorded yet.</p>
            ) : (
              <ol className="mt-2 space-y-2">
                {bundle.movements.map((movement) => (
                  <li key={movement.id} className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{movement.previous_location || "Unknown"} → {movement.new_location}</span>
                      <span className="text-slate-500">{formatDateTime(movement.moved_at)}</span>
                    </div>
                    <p className="mt-1 text-slate-600">
                      Released by {movement.released_by_name || "—"} · Received by {movement.received_by_name || movement.new_custodian || "—"} · Recorded by {movement.created_by_name || "—"}
                      {movement.vin ? ` · VIN ${movement.vin}` : ""}
                    </p>
                    <p className="mt-0.5 text-slate-700">Reason: {movement.reason}</p>
                    {movement.notes ? <p className="mt-0.5 whitespace-pre-wrap text-slate-600">{movement.notes}</p> : null}
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {movement.handoff_required ? (
                        movement.acknowledged_at ? (
                          <Badge tone="green">Received · acknowledged {formatDateTime(movement.acknowledged_at)} by {movement.acknowledged_by_name || "—"}</Badge>
                        ) : (
                          <>
                            <Badge tone="yellow">Awaiting receiving acknowledgment</Badge>
                            {canEdit ? (
                              <button type="button" className="btn-secondary px-2 py-1 text-[11px]" disabled={busy} onClick={() => void postAction({ action: "acknowledge_movement", movement_id: movement.id }, "Handoff acknowledged.")}>
                                Confirm receipt
                              </button>
                            ) : null}
                          </>
                        )
                      ) : null}
                      {movement.attachment_id ? (
                        <a href={`/api/attachments/${movement.attachment_id}/file`} className="font-medium text-brand-700 hover:underline">{movement.attachment_filename || "Supporting attachment"}</a>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
      </div>

      <div
        id="title-tab-bmv"
        role="tabpanel"
        aria-labelledby="title-tab-button-activity"
        className="mt-4 space-y-4"
        hidden={tab !== "activity"}
      >
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">BMV submissions and proof</h4>
            {bundle.submissions.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">No BMV submissions recorded for this vehicle.</p>
            ) : (
              <div className="mt-2 space-y-3">
                {bundle.submissions.map((submission) => {
                  const id = String(submission.id);
                  const txId = String(submission.title_transaction_id || "");
                  const confirmation = submission.confirmation_number ? String(submission.confirmation_number) : "";
                  const receipt = submission.receipt_number ? String(submission.receipt_number) : "";
                  const fees = submission.fees_amount !== null && submission.fees_amount !== undefined ? String(submission.fees_amount) : "";
                  const proofNotes = submission.proof_notes ? String(submission.proof_notes) : "";
                  const proofFiles = bundle.attachments.filter((file) => file.category === "bmv_receipt" || file.original_filename.toLowerCase().includes("receipt") || file.original_filename.toLowerCase().includes("confirmation"));
                  return (
                    <article key={id} className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={BMV_SUBMISSION_STATUSES.tone(String(submission.bmv_status || "submitted"))}>{BMV_SUBMISSION_STATUSES.label(String(submission.bmv_status || "submitted"))}</Badge>
                        {submission.title_transaction_type ? <Badge tone={TITLE_TRANSACTION_CATEGORIES.tone(String(submission.title_transaction_type))}>{TITLE_TRANSACTION_CATEGORIES.label(String(submission.title_transaction_type))}</Badge> : null}
                        <span className="font-semibold text-slate-900">{formatDate(String(submission.submission_date || "").slice(0, 10))}</span>
                        {submission.bmv_location_name ? <span className="text-slate-600">{String(submission.bmv_location_name)}</span> : null}
                        {submission.review_flagged_at ? <Badge tone="red">Flagged for review</Badge> : null}
                      </div>
                      <p className="mt-1 text-slate-600">
                        Submitted by {String(submission.submitted_by_name || "—")}
                        {submission.submitted_at ? ` · ${formatDateTime(String(submission.submitted_at))}` : ""}
                        {confirmation ? ` · Confirmation ${confirmation}` : ""}
                        {receipt ? ` · Receipt ${receipt}` : ""}
                        {fees ? ` · Fees ${formatMoney(Number(fees))}` : ""}
                      </p>
                      {proofNotes ? <p className="mt-1 whitespace-pre-wrap text-slate-600">Proof notes: {proofNotes}</p> : null}
                      {submission.review_flag_reason ? <p className="mt-1 text-red-700">Review reason: {String(submission.review_flag_reason)}</p> : null}
                      {canEdit ? (
                        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                          <form
                            className="contents"
                            onSubmit={async (event) => {
                              event.preventDefault();
                              const form = new FormData(event.currentTarget);
                              const ok = await postAction({
                                action: "submission_proof",
                                submission_id: id,
                                confirmation_number: form.get("confirmation_number"),
                                receipt_number: form.get("receipt_number"),
                                fees_amount: form.get("fees_amount"),
                                proof_notes: form.get("proof_notes"),
                              }, "Submission proof saved.");
                              if (ok) router.refresh();
                            }}
                          >
                            <input name="confirmation_number" className="input" defaultValue={confirmation} placeholder="Confirmation number" aria-label="Confirmation number" />
                            <input name="receipt_number" className="input" defaultValue={receipt} placeholder="BMV receipt number" aria-label="BMV receipt number" />
                            <input name="fees_amount" type="number" step="0.01" min="0" className="input" defaultValue={fees} placeholder="BMV fees" aria-label="BMV fees" />
                            <input name="proof_notes" className="input" defaultValue={proofNotes} placeholder="Proof notes" aria-label="Proof notes" />
                            <button type="submit" className="btn-secondary sm:col-span-2 lg:col-span-2 lg:w-fit" disabled={busy}>Save submission proof</button>
                          </form>
                          <div className="sm:col-span-2">
                            <label htmlFor={`proof-${id}`} className="label">Upload BMV receipt / confirmation</label>
                            <input
                              id={`proof-${id}`}
                              type="file"
                              accept=".pdf,.jpg,.jpeg,.png,.heic,.heif"
                              className="block w-full text-xs text-slate-600"
                              disabled={busy || !txId}
                              onChange={(event) => void uploadProof(id, txId, event.target.files?.[0] ?? null)}
                            />
                          </div>
                        </div>
                      ) : null}
                      {proofFiles.length > 0 ? (
                        <p className="mt-1 flex flex-wrap gap-2">
                          {proofFiles.map((file) => <a key={file.id} href={`/api/attachments/${file.id}/file`} className="font-medium text-brand-700 hover:underline">{file.original_filename}</a>)}
                        </p>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          <div id="title-activity-timeline" className="scroll-mt-24">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Complete activity timeline</h4>
            {bundle.history.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">No activity recorded yet.</p>
            ) : (
              <ol className="mt-2 space-y-2 border-l-2 border-slate-200 pl-3">
                {bundle.history.map((item) => (
                  <li key={`${item.kind}-${item.id}`} className="relative text-xs">
                    <span className="absolute -left-[17px] top-1.5 h-2 w-2 rounded-full bg-brand-500" aria-hidden="true" />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={item.kind === "bmv" ? "blue" : item.kind === "movement" ? "purple" : item.kind === "exception" ? "red" : item.kind === "stage" ? "yellow" : "slate"}>{item.kind}</Badge>
                      <span className="font-semibold text-slate-900">{item.title}</span>
                      <span className="text-slate-500">{formatDateTime(item.occurred_at)}</span>
                      {item.actor ? <span className="text-slate-500">· {item.actor}</span> : null}
                    </div>
                    {item.detail ? <p className="mt-0.5 whitespace-pre-wrap text-slate-600">{item.detail}</p> : null}
                  </li>
                ))}
              </ol>
            )}
          </div>
          {activityExtra ? <div className="border-t border-slate-200 pt-4">{activityExtra}</div> : null}
      </div>

      {canViewCompensation ? (
      <div
        id="title-tab-earnings"
        role="tabpanel"
        aria-labelledby="title-tab-button-earnings"
        className="mt-4 space-y-3"
        hidden={tab !== "earnings"}
      >
          {earnings.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">No compensation records are visible for this vehicle for your account.</p>
          ) : (
            earnings.map((row) => {
              const adjusted = Number(row.adjustment_total || 0) !== 0 || Number(row.adjustment_count || 0) > 0;
              const weekPaid = Number(row.paid_amount || 0);
              const paid = Number(row.earning_paid_amount ?? 0);
              const earnedAmount = Number(row.amount || 0) + Number(row.adjustment_total || 0);
              const remainingUnpaid = Math.max(0, Math.round((earnedAmount - paid) * 100) / 100);
              return (
                <article key={row.submission_id} className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={TITLE_TRANSACTION_CATEGORIES.tone(row.title_transaction_type)}>{row.title_transaction_type ? TITLE_TRANSACTION_CATEGORIES.label(row.title_transaction_type) : "Legacy submission"}</Badge>
                    <span className="font-semibold text-slate-900">{formatDate(row.submission_date)}</span>
                    {!row.earnings_id ? <Badge tone="slate">Not yet earned</Badge> : row.earnings_status === "reversed" ? <Badge tone="slate">Reversed</Badge> : <Badge tone="green">Earned</Badge>}
                    {row.week_start ? <Badge tone="blue">Payroll week {row.week_start} to {row.week_end}</Badge> : null}
                    {paid > 0 && remainingUnpaid <= 0.009 ? <Badge tone="green">Paid {formatMoney(paid)}</Badge> : paid > 0 ? <Badge tone="yellow">Partially paid · {formatMoney(remainingUnpaid)} left</Badge> : <Badge tone="yellow">Outstanding</Badge>}
                    {adjusted ? <Badge tone="purple">Adjusted</Badge> : null}
                    {row.review_flagged_at ? <Badge tone="red">Flagged for review</Badge> : null}
                  </div>
                  <dl className="mt-2 grid grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
                    <Field label="Responsible employee">{row.earnings_user_name || row.submitted_by_name || "—"}</Field>
                    <Field label="Compensation rate">{row.earnings_id && row.pay_per_title !== null ? `${formatMoney(Number(row.pay_per_title))}/title` : "—"}</Field>
                    <Field label="Earned amount">{row.earnings_id ? formatMoney(Number(row.amount || 0) + Number(row.adjustment_total || 0)) : "—"}{adjusted ? ` (original ${formatMoney(Number(row.amount || 0))}, adjustment ${formatMoney(Number(row.adjustment_total || 0))})` : ""}</Field>
                    <Field label="Adjustment history">{Number(row.adjustment_count || 0) === 0 ? "None" : `${row.adjustment_count} adjustment record(s) · total ${formatMoney(Number(row.adjustment_total || 0))}`}</Field>
                    <Field label="Allocated to this earning">{row.earnings_id ? formatMoney(paid) : "—"}</Field>
                    <Field label="Remaining unpaid">{row.earnings_id && row.earnings_status !== "reversed" ? formatMoney(remainingUnpaid) : "—"}</Field>
                    <Field label="Payroll week payments">{row.week_start ? formatMoney(weekPaid) : "—"}</Field>
                  </dl>
                  {row.review_flagged_at ? <p className="mt-1 text-red-700">Review: {row.review_flag_reason || "BMV status needs review."}</p> : null}
                  <p className="mt-1">
                    <Link href="/earnings" className="font-medium text-brand-700 hover:underline">Open Earnings &amp; Payroll</Link>
                  </p>
                </article>
              );
            })
          )}
      </div>
      ) : null}
    </div>
  );
}
