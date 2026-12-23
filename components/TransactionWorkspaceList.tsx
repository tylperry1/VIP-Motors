"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "./Badge";
import {
  BMV_SUBMISSION_STATUSES,
  INSURANCE_SETTLEMENT_STATUSES,
  INSURANCE_VEHICLE_DISPOSITIONS,
  TITLE_PROCESSING_STATUSES,
} from "@/lib/constants";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import type { VehicleWorkspaceTransaction, WorkspaceInsurance } from "@/lib/vehicle-workspace";

type WorkspaceTab = "overview" | "documents" | "bmv" | "location" | "activity" | "earnings";
type TransactionFilter = "all" | "active" | "needs_attention" | "submitted" | "completed";

function openAdvancedControls(scrollId?: string) {
  const controls = document.getElementById("title-workflow-controls");
  if (controls instanceof HTMLDetailsElement) controls.open = true;
  const target = scrollId ? document.getElementById(scrollId) : document.getElementById("title-operations");
  if (target) window.setTimeout(() => target.scrollIntoView({ block: "start" }), 60);
}

function submissionValue(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return value === null || value === undefined ? "" : String(value);
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children}</dd>
    </div>
  );
}

function checklistLabel(status: VehicleWorkspaceTransaction["checklist"][number]["status"], required: boolean): string {
  if (status === "Uploaded") return "Received";
  if (status === "Accepted") return "Accepted";
  if (status === "Rejected") return "Rejected";
  if (status === "Missing") return "Needed";
  return required ? "Needed" : "Not Applicable";
}

function checklistBadgeTone(status: VehicleWorkspaceTransaction["checklist"][number]["status"], required: boolean): "green" | "red" | "yellow" | "blue" | "slate" {
  if (status === "Uploaded" || status === "Accepted") return "green";
  if (status === "Rejected") return "red";
  if (status === "Missing") return "yellow";
  return required ? "yellow" : "slate";
}

function InsuranceDetailsForm({
  insurance,
  employees,
  onSaved,
}: {
  insurance: WorkspaceInsurance;
  employees: Array<{ id: string; name: string }>;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {};
    form.forEach((value, key) => {
      body[key] = value;
    });
    try {
      const response = await fetch(`/api/insurance/${insurance.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error || "Unable to save the total-loss details.");
        return;
      }
      setNotice("Total-loss details saved. Incomplete claims can be saved and finished later.");
      onSaved();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="mt-3 rounded-lg border border-red-200 bg-red-50/30 p-3" data-insurance-details>
      <summary className="cursor-pointer text-xs font-bold uppercase tracking-wide text-red-800">
        Insurance total-loss details · {insurance.claimNumber ? `Claim ${insurance.claimNumber}` : "Progressive claim intake"}
      </summary>
      <p className="mt-2 text-[11px] text-slate-600">
        Save incomplete claims at any time. State checklists come from the existing state rules for {insurance.stateRule ? String(insurance.stateRule.state_name ?? "") : "this state"}. Total-loss status never assigns Salvage automatically.
      </p>
      {error ? <p role="alert" className="mt-2 rounded border border-red-200 bg-white px-2 py-1.5 text-xs text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="mt-2 rounded border border-emerald-200 bg-white px-2 py-1.5 text-xs text-emerald-800">{notice}</p> : null}
      <form onSubmit={save} className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label htmlFor="ins-company" className="label">Insurance company</label>
          <input id="ins-company" name="insurance_company" className="input" defaultValue={insurance.insuranceCompany} required />
        </div>
        <div>
          <label htmlFor="ins-claim" className="label">Claim number</label>
          <input id="ins-claim" name="claim_number" className="input" defaultValue={insurance.claimNumber ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-stage" className="label">Claim / title stage</label>
          <select id="ins-stage" name="stage" className="input" defaultValue={insurance.stage}>
            {TITLE_PROCESSING_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ins-adjuster" className="label">Adjuster</label>
          <input id="ins-adjuster" name="adjuster_name" className="input" defaultValue={insurance.adjusterName ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-adjuster-phone" className="label">Adjuster phone</label>
          <input id="ins-adjuster-phone" name="adjuster_phone" className="input" defaultValue={insurance.adjusterPhone ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-adjuster-email" className="label">Adjuster email</label>
          <input id="ins-adjuster-email" name="adjuster_email" type="email" className="input" defaultValue={insurance.adjusterEmail ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-policyholder" className="label">Policyholder</label>
          <input id="ins-policyholder" name="policyholder_name" className="input" defaultValue={insurance.policyholderName ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-policyholder-phone" className="label">Policyholder phone</label>
          <input id="ins-policyholder-phone" name="policyholder_phone" className="input" defaultValue={insurance.policyholderPhone ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-policyholder-email" className="label">Policyholder email</label>
          <input id="ins-policyholder-email" name="policyholder_email" type="email" className="input" defaultValue={insurance.policyholderEmail ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-loss" className="label">Date of loss</label>
          <input id="ins-loss" name="date_of_loss" type="date" className="input" defaultValue={insurance.dateOfLoss ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-declared" className="label">Total-loss declaration date</label>
          <input id="ins-declared" name="date_declared_total_loss" type="date" className="input" defaultValue={insurance.dateDeclaredTotalLoss ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-original-title" className="label">Original title availability</label>
          <input id="ins-original-title" name="original_title_status" className="input" defaultValue={insurance.originalTitleStatus ?? ""} placeholder="e.g. Original title with owner" />
        </div>
        <div>
          <label htmlFor="ins-settlement" className="label">Settlement status</label>
          <select id="ins-settlement" name="settlement_status" className="input" defaultValue={insurance.settlementStatus}>
            {INSURANCE_SETTLEMENT_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ins-amount" className="label">Settlement amount</label>
          <input id="ins-amount" name="settlement_amount" type="number" step="0.01" min="0" className="input" defaultValue={insurance.settlementAmount ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-approval" className="label">Settlement approval date</label>
          <input id="ins-approval" name="settlement_approval_date" type="date" className="input" defaultValue={insurance.settlementApprovalDate ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-disposition" className="label">Disposition</label>
          <select id="ins-disposition" name="vehicle_disposition" className="input" defaultValue={insurance.vehicleDisposition ?? ""}>
            <option value="">Pending disposition</option>
            {INSURANCE_VEHICLE_DISPOSITIONS.items.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ins-holder" className="label">Title holder</label>
          <input id="ins-holder" name="current_title_holder" className="input" defaultValue={insurance.currentTitleHolder ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-assignee" className="label">Assigned employee</label>
          <select id="ins-assignee" name="assigned_employee_id" className="input" defaultValue={insurance.assignedEmployeeId ?? ""}>
            <option value="">Unassigned</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>{employee.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ins-vehicle-location" className="label">Vehicle location</label>
          <input id="ins-vehicle-location" name="physical_vehicle_location" className="input" defaultValue={insurance.physicalVehicleLocation ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-title-location" className="label">Physical title location</label>
          <input id="ins-title-location" name="physical_title_location" className="input" defaultValue={insurance.physicalTitleLocation ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-followup" className="label">Follow-up date</label>
          <input id="ins-followup" name="follow_up_date" type="date" className="input" defaultValue={insurance.followUpDate ?? ""} />
        </div>
        <div>
          <label htmlFor="ins-next" className="label">Recorded next action (optional)</label>
          <input id="ins-next" name="next_required_action" className="input" defaultValue={insurance.nextRequiredAction ?? ""} />
        </div>
        <div className="sm:col-span-2 lg:col-span-3">
          <label htmlFor="ins-notes" className="label">Claim notes</label>
          <textarea id="ins-notes" name="notes" className="input min-h-[64px]" defaultValue={insurance.notes ?? ""} rows={2} />
        </div>
        <div className="sm:col-span-2 lg:col-span-3">
          <button type="submit" className="btn-primary w-full sm:w-auto" disabled={busy}>
            {busy ? "Saving…" : "Save Total-Loss Details"}
          </button>
        </div>
      </form>
    </details>
  );
}

function TransactionUpdateForm({
  vehicleId,
  transaction,
  employees,
  onSaved,
}: {
  vehicleId: string;
  transaction: VehicleWorkspaceTransaction;
  employees: Array<{ id: string; name: string }>;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {
      assigned_employee_id: String(form.get("assigned_employee_id") ?? "") || null,
      next_required_action: String(form.get("next_required_action") ?? ""),
      follow_up_date: String(form.get("follow_up_date") ?? "") || null,
      notes: String(form.get("notes") ?? ""),
    };
    const status = String(form.get("processing_status") ?? "");
    if (status) body.processing_status = status;
    const overrideReason = String(form.get("override_reason") ?? "").trim();
    if (overrideReason) body.override_reason = overrideReason;
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/transactions/${transaction.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error || "Unable to update the transaction.");
        return;
      }
      setNotice("Transaction updated. The change is recorded in activity history.");
      onSaved();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2" data-transaction-update>
      <summary className="cursor-pointer text-xs font-semibold text-slate-700">Update transaction</summary>
      <p className="mt-1 text-[11px] text-slate-500">
        These fields belong to this transaction only. Other transactions for the same vehicle keep their own status and assignment.
      </p>
      {error ? <p role="alert" className="mt-2 rounded border border-red-200 bg-white px-2 py-1.5 text-xs text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="mt-2 rounded border border-emerald-200 bg-white px-2 py-1.5 text-xs text-emerald-800">{notice}</p> : null}
      <form onSubmit={save} className="mt-3 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
        <div>
          <label htmlFor="tx-update-status" className="label">Processing status</label>
          <select id="tx-update-status" name="processing_status" className="input" defaultValue={transaction.processingStatusInternal ?? ""}>
            <option value="">Keep current stage</option>
            {TITLE_PROCESSING_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="tx-update-assignee" className="label">Assigned employee</label>
          <select id="tx-update-assignee" name="assigned_employee_id" className="input" defaultValue={transaction.assignedEmployeeId ?? ""}>
            <option value="">Unassigned</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>{employee.name}</option>
            ))}
          </select>
        </div>
        <div className="min-[420px]:col-span-2">
          <label htmlFor="tx-update-next" className="label">Next action</label>
          <input id="tx-update-next" name="next_required_action" className="input" defaultValue={transaction.nextRequiredAction ?? ""} placeholder={transaction.nextAction || "Describe the next action"} />
        </div>
        <div>
          <label htmlFor="tx-update-followup" className="label">Follow-up date</label>
          <input id="tx-update-followup" name="follow_up_date" type="date" className="input" defaultValue={transaction.followUpDate ?? ""} />
        </div>
        <div>
          <label htmlFor="tx-update-override" className="label">Override reason</label>
          <input id="tx-update-override" name="override_reason" className="input" placeholder="Only if completing with missing documents" />
        </div>
        <div className="min-[420px]:col-span-2">
          <label htmlFor="tx-update-notes" className="label">Transaction notes</label>
          <textarea id="tx-update-notes" name="notes" rows={2} className="input min-h-[64px]" defaultValue={transaction.notes ?? ""} />
        </div>
        <div className="min-[420px]:col-span-2">
          <button type="submit" className="btn-primary w-full min-[420px]:w-auto" disabled={busy}>
            {busy ? "Saving…" : "Save transaction update"}
          </button>
        </div>
      </form>
    </details>
  );
}

export function TransactionWorkspaceList({
  vehicleId,
  transactions,
  canEdit,
  canViewEarnings,
  initialTransactionId,
  employees = [],
  dealNumber = null,
  submissions = [],
}: {
  vehicleId: string;
  transactions: VehicleWorkspaceTransaction[];
  canEdit: boolean;
  canViewEarnings: boolean;
  initialTransactionId?: string;
  defaultInsuranceCompany?: string | null;
  employees?: Array<{ id: string; name: string }>;
  dealNumber?: string | null;
  submissions?: Array<Record<string, unknown>>;
}) {
  const router = useRouter();
  const initial =
    initialTransactionId && transactions.some((tx) => tx.id === initialTransactionId)
      ? initialTransactionId
      : transactions[0]?.id ?? "";
  const [selectedId, setSelectedId] = useState(initial);
  // Keep the open workspace in sync with deep links and post-create navigation.
  useEffect(() => {
    if (initialTransactionId && transactions.some((tx) => tx.id === initialTransactionId)) {
      setSelectedId(initialTransactionId);
    }
  }, [initialTransactionId, transactions]);
  const [tab, setTab] = useState<WorkspaceTab>("overview");
  const [filter, setFilter] = useState<TransactionFilter>("all");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadedDocs, setUploadedDocs] = useState<Record<string, NonNullable<VehicleWorkspaceTransaction["documents"]>>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(
    () => transactions.find((tx) => tx.id === selectedId) ?? transactions[0] ?? null,
    [transactions, selectedId],
  );

  const filterCounts = useMemo(() => {
    const count: Record<TransactionFilter, number> = { all: transactions.length, active: 0, needs_attention: 0, submitted: 0, completed: 0 };
    for (const tx of transactions) {
      const completed = tx.displayStatus === "Completed";
      if (!completed) count.active += 1;
      if (tx.needsAttention) count.needs_attention += 1;
      if (["Submitted", "Awaiting BMV", "Awaiting Title Return"].includes(tx.displayStatus)) count.submitted += 1;
      if (completed) count.completed += 1;
    }
    return count;
  }, [transactions]);

  const visibleTransactions = useMemo(() => {
    if (filter === "all") return transactions;
    if (filter === "completed") return transactions.filter((tx) => tx.displayStatus === "Completed");
    if (filter === "needs_attention") return transactions.filter((tx) => tx.needsAttention);
    if (filter === "submitted") return transactions.filter((tx) => ["Submitted", "Awaiting BMV", "Awaiting Title Return"].includes(tx.displayStatus));
    return transactions.filter((tx) => tx.displayStatus !== "Completed");
  }, [filter, transactions]);

  function openTransaction(id: string) {
    setSelectedId(id);
    setTab("overview");
    setUploadError(null);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "title-transactions");
    url.searchParams.set("tx", id);
    url.hash = "";
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  async function uploadDocument(file: File | undefined) {
    if (!file || !selected) return;
    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.set("entityType", "title_transaction");
      form.set("entityId", selected.id);
      form.set("category", selected.insurance ? "insurance" : file.name.toLowerCase().includes("bmv") ? "bmv_document" : "title");
      form.set("file", file);
      const response = await fetch("/api/attachments", { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as {
        attachment?: NonNullable<VehicleWorkspaceTransaction["documents"]>[number];
        error?: string;
      };
      if (!response.ok || !data.attachment) {
        setUploadError(data.error || "Unable to upload the document.");
        return;
      }
      const uploaded = data.attachment;
      setUploadedDocs((current) => ({
        ...current,
        [selected.id]: [uploaded, ...(current[selected.id] ?? [])],
      }));
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } catch {
      setUploadError("Network error. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  if (transactions.length === 0) {
    return (
      <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-white p-4 text-sm text-slate-500" data-transaction-workspaces="1">
        No title transactions have been recorded for this vehicle yet. Use <strong className="font-semibold text-slate-700">+ New Title Transaction</strong> to create the first transaction.
      </div>
    );
  }

  const workspaceTabs: Array<{ key: WorkspaceTab; label: string }> = [
    { key: "overview", label: "Overview" },
    { key: "documents", label: "Documents" },
    { key: "bmv", label: "BMV Submission" },
    { key: "location", label: "Location & History" },
    { key: "activity", label: "Activity" },
    ...(canViewEarnings ? [{ key: "earnings" as const, label: "Earnings" }] : []),
  ];
  const filterTabs: Array<{ key: TransactionFilter; label: string }> = [
    { key: "all", label: "All" },
    { key: "active", label: "Active" },
    { key: "needs_attention", label: "Needs Attention" },
    { key: "submitted", label: "Submitted" },
    { key: "completed", label: "Completed" },
  ];

  const current = selected ?? transactions[0];
  const documents = [...(uploadedDocs[current.id] ?? []), ...current.documents.filter((doc) => !(uploadedDocs[current.id] ?? []).some((item) => item.id === doc.id))];
  const activity = current.activity;
  const documentSummary = current.documentSummary;
  const insurance = current.insurance;

  return (
    <section id="title-transaction-workspaces" className="mt-4 scroll-mt-24" data-transaction-workspaces="1" data-workspace-vehicle-id={vehicleId}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-bold tracking-tight text-slate-900">Title Transactions</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Select one transaction to work on it. Each transaction keeps its own ID, status, documents, custody and history.
          </p>
        </div>
        <Badge tone="slate">{transactions.length} transaction{transactions.length === 1 ? "" : "s"}</Badge>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter title transactions" data-transaction-filters="1">
        {filterTabs.map((item) => {
          const active = filter === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setFilter(item.key)}
              aria-pressed={active}
              data-transaction-filter={item.key}
              className={`min-h-[36px] rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                active
                  ? "border-brand-300 bg-brand-50 text-brand-800"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {item.label} <span className="ml-0.5 tabular-nums text-slate-400">{filterCounts[item.key]}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-2 overflow-hidden rounded-xl border border-slate-200 bg-white" data-transaction-selector="1">
        {visibleTransactions.length === 0 ? (
          <p className="px-3 py-4 text-xs text-slate-500">No transactions match this filter.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {visibleTransactions.map((tx) => {
              const active = tx.id === current.id;
              return (
                <li key={tx.id}>
                  <button
                    type="button"
                    onClick={() => openTransaction(tx.id)}
                    aria-pressed={active}
                    data-transaction-select={tx.id}
                    className={`flex w-full min-w-0 flex-col gap-1.5 px-3 py-3 text-left transition-colors sm:flex-row sm:items-center sm:justify-between ${
                      active ? "bg-brand-50/50" : "bg-white hover:bg-slate-50"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="break-words text-sm font-semibold text-slate-900">{tx.transactionType}</span>
                        <span className="text-xs text-slate-500">
                          {formatDate(tx.date)} · {tx.dealership}
                          {dealNumber ? ` · Deal ${dealNumber}` : ""}
                        </span>
                      </div>
                      <p className="mt-0.5 break-words text-xs text-slate-600">
                        {tx.party}
                        {tx.categoryLabel ? ` · ${tx.categoryLabel}` : ""}
                        <span className="block text-[11px] text-slate-500">Next: {tx.nextAction}</span>
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end sm:gap-1">
                      <Badge tone={tx.statusTone}>{tx.displayStatus}</Badge>
                      <span className="font-mono text-[10px] text-slate-400">Tx {tx.shortId}{active ? " · open" : ""}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <article
        className="mt-4 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4"
        data-transaction-workspace={current.id}
        data-transaction-id={current.id}
        aria-label={`Transaction ${current.shortId} workspace`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Transaction workspace</p>
            <h3 className="mt-0.5 break-words text-base font-bold text-slate-900">
              Transaction {current.shortId} · {current.transactionType}
            </h3>
            <p className="mt-0.5 break-all font-mono text-[11px] text-slate-500">Transaction ID {current.id}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={current.statusTone}>{current.displayStatus}</Badge>
            {current.bmv ? <Badge tone="blue">BMV: {current.bmv.statusLabel}</Badge> : null}
            {current.categoryLabel ? <Badge tone="slate">{current.categoryLabel}</Badge> : null}
          </div>
        </div>

        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950" data-transaction-next-action>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wide text-amber-700">Next required action</p>
              <p className="mt-0.5 font-semibold">{current.nextAction}</p>
              <p className="mt-0.5">{current.nextActionReason}</p>
            </div>
            {canEdit ? (
              <button
                type="button"
                className="btn-primary btn-sm shrink-0"
                onClick={() => openAdvancedControls()}
                data-transaction-primary-action
              >
                {current.nextAction}
              </button>
            ) : null}
          </div>
          {current.nextActionIsOverride ? (
            <p className="mt-1 text-[11px] text-amber-800">
              Override active. Recommended: {current.recommendedNextAction}. Reason: {current.nextActionOverrideReason || "—"}
            </p>
          ) : null}
          <p className="mt-1">
            Status: <span className="font-semibold">{current.displayStatus}</span> · Physical title location:{" "}
            <span className="font-semibold">{current.physicalLocation}</span> · Custodian:{" "}
            <span className="font-semibold">{current.custodian}</span> · Assigned:{" "}
            <span className="font-semibold">{current.assignedEmployee}</span>
          </p>
          {current.blocker ? <p className="mt-0.5 font-semibold text-red-800">Current blocker: {current.blocker}</p> : null}
        </div>

        <div className="mt-3 flex gap-1 overflow-x-auto border-b border-slate-200 pb-px" role="tablist" aria-label="Transaction workspace sections">
          {workspaceTabs.map((item) => {
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                id={`transaction-tab-button-${item.key}`}
                aria-selected={active}
                aria-controls={`transaction-tab-${item.key}`}
                onClick={() => setTab(item.key)}
                data-transaction-tab={item.key}
                className={`min-h-[40px] shrink-0 rounded-t-lg border-b-2 px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "border-brand-600 bg-brand-50/60 text-brand-800"
                    : "border-transparent text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div id="transaction-tab-overview" role="tabpanel" aria-labelledby="transaction-tab-button-overview" hidden={tab !== "overview"} className="mt-3">
          <dl className="grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-4">
            <Field label="Transaction type">{current.transactionType}</Field>
            <Field label="Processing status">{current.displayStatus}</Field>
            <Field label="Dealership">{current.dealership}</Field>
            <Field label="Deal number">{dealNumber || "—"}</Field>
            <Field label="State">{current.state || "—"}</Field>
            <Field label="Assigned employee">{current.assignedEmployee}</Field>
            <Field label="Physical title location">{current.physicalLocation}</Field>
            <Field label="Current custodian">{current.custodian}</Field>
            <Field label="Customer / dealer">
              {current.customerId ? (
                <Link href={`/customers/${current.customerId}`} className="font-semibold text-brand-700 hover:underline">
                  {current.party}
                </Link>
              ) : (
                current.party
              )}
              {current.partyType ? <span className="text-slate-500"> ({current.partyType})</span> : null}
            </Field>
            <Field label="Current stage">{current.currentStageLabel}</Field>
            <Field label="Follow-up date">{current.followUpDate ? formatDate(current.followUpDate) : "—"}</Field>
            <Field label="Applicable deadline">
              {current.deadline ? (
                <>
                  {formatDate(current.deadline)}
                  {current.deadlineLabel ? <span className="block text-xs text-slate-500">{current.deadlineLabel}</span> : null}
                </>
              ) : current.actionDueDate ? (
                <>
                  {formatDate(current.actionDueDate)}
                  <span className="block text-xs text-slate-500">Internal target</span>
                </>
              ) : (
                "—"
              )}
            </Field>
          </dl>
          <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2" data-transaction-advanced>
            <summary className="cursor-pointer text-xs font-semibold text-slate-700">More transaction details</summary>
            <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-4">
              <Field label="Transaction ID"><span className="break-all font-mono text-xs">{current.id}</span></Field>
              <Field label="Responsible employee">{current.responsibleEmployee}</Field>
              <Field label="Current title holder">{current.holder}</Field>
              <Field label="Next required action">
                {current.nextAction}
                {current.nextActionIsOverride ? <span className="block text-[11px] text-amber-700">Override · recommended: {current.recommendedNextAction}</span> : null}
              </Field>
              <Field label="Current blocker">{current.blocker || "None"}</Field>
              <Field label="Waiting on">
                {current.waitingOn ? current.waitingOn.replace(/_/g, " ") : "Not waiting on anyone"}
                {current.waitingReason ? <span className="block text-xs text-slate-500">{current.waitingReason}</span> : null}
              </Field>
              <Field label="Last meaningful activity">{formatDateTime(current.lastMeaningfulActivity)}</Field>
            </dl>
          </details>
          {canEdit ? (
            <TransactionUpdateForm
              key={current.id}
              vehicleId={vehicleId}
              transaction={current}
              employees={employees}
              onSaved={() => router.refresh()}
            />
          ) : null}
          {current.notes ? (
            <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{current.notes}</p>
          ) : null}
          {current.openExceptions.length > 0 ? (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50/40 p-3">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-red-800">Open exceptions</h4>
              <ul className="mt-2 space-y-2 text-xs">
                {current.openExceptions.map((item) => (
                  <li key={item.id} className="rounded border border-red-100 bg-white px-2.5 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="red">{item.priority}</Badge>
                      <span className="font-semibold text-slate-900">{item.type.replace(/_/g, " ")}</span>
                      <span className="text-slate-500">Assigned {item.assignedEmployee || "Unassigned"}</span>
                    </div>
                    <p className="mt-1 text-slate-700">{item.description}</p>
                    {item.nextAction ? <p className="mt-0.5 text-slate-600">Next: {item.nextAction}</p> : null}
                    {item.followUpDate ? <p className="mt-0.5 text-slate-500">Follow-up {formatDate(item.followUpDate)}</p> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {insurance ? (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3" data-insurance-summary>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Insurance total-loss details</h4>
                <Badge tone="red">{insurance.stageLabel}</Badge>
              </div>
              <dl className="mt-2 grid grid-cols-1 gap-x-5 gap-y-2 min-[380px]:grid-cols-2 lg:grid-cols-4">
                <Field label="Insurance company">{insurance.insuranceCompany}</Field>
                <Field label="Claim number">{insurance.claimNumber || "—"}</Field>
                <Field label="Adjuster">{insurance.adjusterName || "—"}{insurance.adjusterPhone ? ` · ${insurance.adjusterPhone}` : ""}{insurance.adjusterEmail ? ` · ${insurance.adjusterEmail}` : ""}</Field>
                <Field label="Policyholder">{insurance.policyholderName || "—"}{insurance.policyholderPhone ? ` · ${insurance.policyholderPhone}` : ""}</Field>
                <Field label="Date of loss">{insurance.dateOfLoss ? formatDate(insurance.dateOfLoss) : "—"}</Field>
                <Field label="Total-loss declared">{insurance.dateDeclaredTotalLoss ? formatDate(insurance.dateDeclaredTotalLoss) : "—"}</Field>
                <Field label="Settlement status">{insurance.settlementStatusLabel}{insurance.settlementAmount !== null ? ` · ${formatMoney(insurance.settlementAmount)}` : ""}</Field>
                <Field label="Disposition">{insurance.dispositionLabel || "Pending disposition"}</Field>
                <Field label="Title holder">{insurance.currentTitleHolder || "—"}</Field>
                <Field label="Original title availability">{insurance.originalTitleStatus || "Not recorded"}</Field>
                <Field label="Title brand">{insurance.brands.length > 0 ? `${insurance.brands[0].brandLabel} · ${insurance.brands[0].verificationLabel}` : "Not assigned"}</Field>
                <Field label="State checklist">{insurance.stateChecklist.length > 0 ? (insurance.documentsComplete ? "Complete" : "Items outstanding") : "No state checklist configured"}</Field>
              </dl>
              {insurance.brands.length > 1 ? (
                <p className="mt-2 text-xs text-slate-600">Brand history: {insurance.brands.map((brand) => `${brand.brandLabel}${brand.issuingState ? ` (${brand.issuingState})` : ""}`).join(", ")}</p>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {insurance.stateChecklist.map((item) => (
                  <Badge key={item.documentType} tone={item.uploaded ? "green" : "yellow"}>{item.label}{item.uploaded ? " ✓" : " · Missing"}</Badge>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                Insurance activity is linked to this transaction and the vehicle timeline. Brand is recorded explicitly, never assigned automatically from total-loss status.
              </p>
              {canEdit ? (
                <InsuranceDetailsForm
                  key={`${insurance.id}-${insurance.updatedAt ?? ""}`}
                  insurance={insurance}
                  employees={employees}
                  onSaved={() => router.refresh()}
                />
              ) : null}
            </div>
          ) : null}
          <p className="mt-3 text-[11px] text-slate-500">
            Processing status, physical title location and custodian are independent. Use the Title Transactions controls above or record a movement to update custody.
          </p>
        </div>

        <div id="transaction-tab-documents" role="tabpanel" aria-labelledby="transaction-tab-button-documents" hidden={tab !== "documents"} className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-2 text-xs" data-transaction-document-summary>
            <Badge tone="slate">Required {documentSummary.required}</Badge>
            <Badge tone="green">Received {documentSummary.uploaded}</Badge>
            <Badge tone={documentSummary.missing > 0 ? "yellow" : "green"}>Needed {documentSummary.missing}</Badge>
            <Badge tone={documentSummary.rejected > 0 ? "red" : "slate"}>Rejected {documentSummary.rejected}</Badge>
            <Badge tone="green">Accepted {documentSummary.accepted}</Badge>
          </div>

          {current.checklist.length > 0 ? (
            <ul className="space-y-2">
              {current.checklist.map((item) => (
                <li key={item.key} className="rounded-lg border border-slate-200 p-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={checklistBadgeTone(item.status, item.required)}>{checklistLabel(item.status, item.required)}</Badge>
                    <span className="font-semibold text-slate-900">{item.name}</span>
                    <span className="text-[10px] uppercase tracking-wide text-slate-400">{item.required ? "Required" : "Optional"}</span>
                  </div>
                  {item.detail ? <p className="mt-1 text-slate-600">{item.detail}</p> : null}
                  {item.files.length > 0 ? (
                    <p className="mt-1 flex flex-wrap gap-2">
                      {item.files.map((file) => (
                        <a key={file.id} href={`/api/attachments/${file.id}/file`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                          {file.original_filename}
                        </a>
                      ))}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">
              No configured document requirements apply to this state and transaction type yet.
            </p>
          )}

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Transaction documents ({documents.length})</h4>
            {documents.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">No files are attached to this transaction yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">
                {documents.map((file) => (
                  <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                    <a href={`/api/attachments/${file.id}/file`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                      {file.original_filename}
                    </a>
                    <span className="text-slate-500">{file.category} · {formatDate(file.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {canEdit ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <label htmlFor="transaction-doc-upload" className="label">Upload document to this transaction</label>
              <input
                ref={fileRef}
                id="transaction-doc-upload"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv"
                className="block w-full text-xs text-slate-600"
                disabled={uploading}
                onChange={(event) => void uploadDocument(event.target.files?.[0])}
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Uses the existing private document storage and links the file to this transaction ID. {uploading ? "Uploading…" : ""}
              </p>
              {uploadError ? <p role="alert" className="mt-1 text-xs font-medium text-red-600">{uploadError}</p> : null}
            </div>
          ) : null}
        </div>

        <div id="transaction-tab-bmv" role="tabpanel" aria-labelledby="transaction-tab-button-bmv" hidden={tab !== "bmv"} className="mt-3 space-y-3" data-transaction-bmv="1">
          <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">BMV submission &amp; processing</h4>
              <Badge tone={current.bmv ? "blue" : "slate"}>{current.bmv?.statusLabel || "Not submitted"}</Badge>
            </div>
            {current.bmv ? (
              <dl className="mt-2 grid grid-cols-1 gap-x-5 gap-y-2 min-[380px]:grid-cols-2 lg:grid-cols-4">
                <Field label="BMV location">{current.bmv.office || "—"}</Field>
                <Field label="Submission date">{formatDate(current.bmv.submissionDate)}</Field>
                <Field label="Employee who submitted">{current.bmv.submittedBy || "—"}</Field>
                <Field label="Submission method">{current.bmv.receiptNumber || current.bmv.confirmationNumber ? "Receipt recorded" : "Not recorded"}</Field>
                <Field label="Receipt / reference">{current.bmv.confirmationNumber || current.bmv.receiptNumber || current.receiptNumber || current.submissionReference || "—"}</Field>
                <Field label="Fees">{current.bmv.feesAmount !== null ? formatMoney(current.bmv.feesAmount) : "—"}</Field>
                <Field label="BMV result">{current.bmv.statusLabel}</Field>
              </dl>
            ) : (
              <p className="mt-2 text-slate-600">No BMV submission is recorded for this transaction yet. Keep collecting documents, then record the submission when ready.</p>
            )}
            {current.bmv?.reviewFlagReason ? <p className="mt-2 font-medium text-red-700">Correction or review note: {current.bmv.reviewFlagReason}</p> : null}
            {canEdit ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" className="btn-secondary btn-sm" onClick={() => openAdvancedControls()} data-open-bmv-controls>
                  Record BMV response, receipt or proof
                </button>
                <span className="text-[11px] text-slate-500">Opens the existing BMV recording controls below.</span>
              </div>
            ) : null}
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              BMV submission history for this vehicle ({submissions.length})
            </h4>
            {submissions.length === 0 ? (
              <p className="mt-1 rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">No submission attempts have been recorded yet. Previous attempts are kept in history and never overwritten.</p>
            ) : (
              <ol className="mt-2 space-y-2">
                {submissions.map((row, index) => {
                  const id = submissionValue(row, "id") || `submission-${index}`;
                  const txId = submissionValue(row, "title_transaction_id");
                  const status = submissionValue(row, "bmv_status") || "submitted";
                  const reference = submissionValue(row, "confirmation_number") || submissionValue(row, "receipt_number");
                  const reason = submissionValue(row, "review_flag_reason") || submissionValue(row, "reversal_reason");
                  const canOpen = Boolean(txId) && transactions.some((tx) => tx.id === txId);
                  return (
                    <li key={id} className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs" data-bmv-submission={id}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={BMV_SUBMISSION_STATUSES.tone(status)}>{BMV_SUBMISSION_STATUSES.label(status)}</Badge>
                          <span className="font-semibold text-slate-900">{formatDate(submissionValue(row, "submission_date"))}</span>
                          <span className="text-slate-500">{submissionValue(row, "bmv_location_name") || "BMV office not recorded"}</span>
                        </div>
                        {canOpen ? (
                          <button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={() => { openTransaction(txId); setTab("bmv"); }}>
                            Open attempt
                          </button>
                        ) : null}
                      </div>
                      <p className="mt-1 text-slate-600">
                        Submitted by {submissionValue(row, "submitted_by_name") || "—"}
                        {reference ? ` · Reference ${reference}` : ""}
                        {submissionValue(row, "fees_amount") ? ` · Fees ${formatMoney(Number(submissionValue(row, "fees_amount")))}` : ""}
                      </p>
                      {reason ? <p className="mt-1 text-red-700">Reason: {reason}</p> : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>

        <div id="transaction-tab-location" role="tabpanel" aria-labelledby="transaction-tab-button-location" hidden={tab !== "location"} className="mt-3 space-y-3" data-transaction-location>
          <dl className="grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-4">
            <Field label="Physical title location">
              <span className={current.physicalLocationVerified ? "font-semibold text-slate-900" : "font-semibold text-red-700"}>
                {current.physicalLocationVerified ? current.physicalLocation : "Unknown Location"}
              </span>
              {!current.physicalLocationVerified ? <span className="block text-[11px] text-red-600">Needs verification · create or resolve a location exception</span> : null}
            </Field>
            <Field label="Custodian">{current.custodian}</Field>
            <Field label="Previous location">{current.movements[0]?.previousLocation || "—"}</Field>
            <Field label="Previous custodian">{current.movements[0]?.previousCustodian || "—"}</Field>
          </dl>
          {canEdit ? (
            <p className="text-xs text-slate-600">
              Custody changes separately from processing status.{" "}
              <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => openAdvancedControls("mv-location")}>
                Record a title movement →
              </button>
            </p>
          ) : null}

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Title movement, handoff and receipt history</h4>
            {current.movements.length === 0 ? (
              <p className="mt-1 rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">
                No physical movements are linked to this transaction yet. The current location is {current.physicalLocation}.
              </p>
            ) : (
              <ol className="mt-2 space-y-2">
                {current.movements.map((movement) => (
                  <li key={movement.id} className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs" data-title-movement={movement.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{movement.previousLocation} → {movement.newLocation}</span>
                      <span className="text-slate-500">{formatDateTime(movement.movedAt)}</span>
                    </div>
                    <p className="mt-1 text-slate-600">
                      Previous custodian: {movement.previousCustodian} · New custodian: {movement.newCustodian}
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Released by {movement.releasedBy || "—"} · Received by {movement.receivedBy || movement.newCustodian || "—"} · Recorded by {movement.recordingEmployee || "—"}
                    </p>
                    <p className="mt-0.5 text-slate-700">Reason: {movement.reason}</p>
                    {movement.notes ? <p className="mt-0.5 whitespace-pre-wrap text-slate-600">{movement.notes}</p> : null}
                    {movement.handoffRequired ? (
                      <div className="mt-1">
                        {movement.acknowledgedAt ? (
                          <Badge tone="green">Receipt confirmed {formatDateTime(movement.acknowledgedAt)} by {movement.acknowledgedBy || "—"}</Badge>
                        ) : (
                          <Badge tone="yellow">Awaiting receiving acknowledgment</Badge>
                        )}
                      </div>
                    ) : null}
                    {movement.attachmentId ? (
                      <a href={`/api/attachments/${movement.attachmentId}/file`} target="_blank" rel="noreferrer" className="mt-1 inline-flex font-medium text-brand-700 hover:underline">
                        {movement.attachmentFilename || "Movement attachment"}
                      </a>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>

        <div id="transaction-tab-activity" role="tabpanel" aria-labelledby="transaction-tab-button-activity" hidden={tab !== "activity"} className="mt-3">
          {activity.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">No activity is linked to this transaction yet.</p>
          ) : (
            <ol className="space-y-2 border-l-2 border-slate-200 pl-3">
              {activity.map((item) => (
                <li key={item.id} className="relative text-xs">
                  <span className="absolute -left-[17px] top-1.5 h-2 w-2 rounded-full bg-brand-500" aria-hidden="true" />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{item.label}</span>
                    <span className="text-slate-500">{formatDateTime(item.at)}</span>
                    {item.actor ? <span className="text-slate-500">· {item.actor}</span> : null}
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap text-slate-600">{item.detail}</p>
                </li>
              ))}
            </ol>
          )}

        </div>

        {canViewEarnings ? (
          <div id="transaction-tab-earnings" role="tabpanel" aria-labelledby="transaction-tab-button-earnings" hidden={tab !== "earnings"} className="mt-3 space-y-2">
            {current.earnings.length === 0 ? (
              <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
                No qualifying compensation is recorded for this transaction. Per-title pay starts only when a qualifying BMV submission is recorded.
              </p>
            ) : (
              current.earnings.map((row) => {
                const adjusted = Number(row.adjustment_total || 0) !== 0 || Number(row.adjustment_count || 0) > 0;
                const earned = Number(row.amount || 0) + Number(row.adjustment_total || 0);
                const paid = Number(row.earning_paid_amount ?? 0);
                const remaining = Math.max(0, Math.round((earned - paid) * 100) / 100);
                return (
                  <article key={row.submission_id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={row.earnings_id ? (row.earnings_status === "reversed" ? "slate" : "green") : "slate"}>
                        {!row.earnings_id ? "No earning" : row.earnings_status === "reversed" ? "Reversed" : "Earned"}
                      </Badge>
                      <span className="font-semibold text-slate-900">{formatDate(row.submission_date)}</span>
                      {row.week_start ? <Badge tone="blue">Payroll week {row.week_start} to {row.week_end}</Badge> : null}
                      {adjusted ? <Badge tone="purple">Adjusted</Badge> : null}
                      <span className="font-bold text-slate-900">{formatMoney(earned)}</span>
                    </div>
                    <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 min-[380px]:grid-cols-2">
                      <Field label="Employee performing submission">{row.earnings_user_name || row.submitted_by_name || "—"}</Field>
                      <Field label="Rate">{row.pay_per_title !== null && row.pay_per_title !== undefined ? `${formatMoney(Number(row.pay_per_title))}/title` : "—"}</Field>
                      <Field label="Amount">{formatMoney(Number(row.amount || 0))}</Field>
                      <Field label="Payment status">{paid <= 0 ? "Unpaid" : paid >= earned ? "Paid" : "Partially paid"}</Field>
                      <Field label="Paid to this earning">{formatMoney(paid)}</Field>
                      <Field label="Remaining unpaid">{formatMoney(remaining)}</Field>
                    </dl>
                    <Link href="/earnings" className="mt-2 inline-flex text-xs font-semibold text-brand-700 hover:underline">Open Earnings &amp; Pay →</Link>
                  </article>
                );
              })
            )}
          </div>
        ) : null}
      </article>
    </section>
  );
}
