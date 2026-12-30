"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "./Badge";
import { OriginalTitleReceiptConfirm } from "./OriginalTitleReceiptConfirm";
import { SmartFormGenerator } from "./SmartFormGenerator";
import { TitleLocationResolver } from "./TitleLocationResolver";
import { ATTACHMENT_CATEGORIES } from "@/lib/constants";
import { categoryLabelOf, isTitleRelevantDocument, suggestDocumentCategory } from "@/lib/document-categories";
import { uploadDocumentWithProgress } from "@/lib/upload-client";
import type { VehicleDocument } from "@/lib/attachments";
import {
  BMV_SUBMISSION_STATUSES,
  INSURANCE_SETTLEMENT_STATUSES,
  INSURANCE_VEHICLE_DISPOSITIONS,
  TITLE_PROCESSING_STATUSES,
} from "@/lib/constants";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import {
  formatCustodyDetails,
  formatCustodyLocation,
  isMissingCustodyLocation,
  TITLE_LOCATION_VERIFICATION_LABELS,
  titleLocationVerificationTone,
} from "@/lib/title-custody";
import type { VehicleWorkspaceTransaction, WorkspaceInsurance } from "@/lib/vehicle-workspace";

type WorkspaceTab = "overview" | "documents" | "bmv" | "location" | "activity" | "earnings";
type TransactionDoc = VehicleWorkspaceTransaction["documents"][number] & Partial<VehicleDocument>;
type TransactionFilter = "all" | "active" | "needs_attention" | "submitted" | "completed";

const DOCUMENT_CATEGORY_ORDER = [
  "Original Title",
  "Dealer Reassignment",
  "Power of Attorney",
  "Bill of Sale",
  "Title Application",
  "Odometer Disclosure",
  "VIN Inspection",
  "Tax Documentation",
  "Customer Documents",
  "BMV Receipt",
  "BMV Forms",
  "Insurance Documents",
  "Other",
];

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

function previousPlaceLabel(value?: string | null): string {
  const place = (value ?? "").trim();
  if (!place || place === "—" || isMissingCustodyLocation(place)) return "Not recorded";
  return formatCustodyLocation(place);
}

function previousPersonLabel(value?: string | null): string {
  const person = (value ?? "").trim();
  if (!person || person === "—" || /^unknown$/i.test(person)) return "Not recorded";
  return person;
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

function documentCategory(file: VehicleWorkspaceTransaction["documents"][number]): string {
  const haystack = `${file.original_filename} ${file.category}`.toLowerCase();
  if (/poa|power of attorney/.test(haystack)) return "Power of Attorney";
  if (/reassign/.test(haystack)) return "Dealer Reassignment";
  if (/bill of sale/.test(haystack)) return "Bill of Sale";
  if (/odometer/.test(haystack)) return "Odometer Disclosure";
  if (/vin/.test(haystack) && /inspect/.test(haystack)) return "VIN Inspection";
  if (/tax|st-921/.test(haystack)) return "Tax Documentation";
  if (/receipt/.test(haystack)) return "BMV Receipt";
  if (/application|st-108|title app/.test(haystack)) return "Title Application";
  if (/bmv|st-108/.test(haystack)) return "BMV Forms";
  if (/customer|license|identification/.test(haystack)) return "Customer Documents";
  if (/title/.test(haystack)) return "Original Title";
  if (/insurance|claim/.test(haystack)) return "Insurance Documents";
  return "Other";
}

function groupDocuments(documents: VehicleWorkspaceTransaction["documents"]): Array<[string, VehicleWorkspaceTransaction["documents"]]> {
  const groups = new Map<string, VehicleWorkspaceTransaction["documents"]>();
  for (const file of documents) {
    const category = documentCategory(file);
    const list = groups.get(category) ?? [];
    list.push(file);
    groups.set(category, list);
  }
  return Array.from(groups.entries()).sort(
    (a, b) => DOCUMENT_CATEGORY_ORDER.indexOf(a[0]) - DOCUMENT_CATEGORY_ORDER.indexOf(b[0]),
  );
}

function activityLabel(label: string): string {
  const text = label.replace(/_/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Activity";
}

function primaryActionFor(current: VehicleWorkspaceTransaction): { label: string; kind: "documents" | "bmv" | "advanced" | "location" } | null {
  if (current.displayStatus === "Completed") return null;
  const action = current.nextAction.toLowerCase();
  if (/verify physical title location|physical title location/.test(action)) {
    return { label: "Update Physical Title Location", kind: "location" };
  }
  if (current.documentSummary.missing > 0 || /title|document|upload|signature|power of attorney|poa|inspection/.test(action)) {
    return { label: "Upload Document", kind: "documents" };
  }
  if (/submit|bmv|payment|receipt|await/.test(action)) {
    return { label: current.bmv ? "Record BMV Update" : "Record Submission", kind: "bmv" };
  }
  return { label: "Continue Processing", kind: "advanced" };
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
    <details className="mt-2 rounded-lg border border-red-200 bg-red-50/30 p-3" data-insurance-details>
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
  vehicleVin = null,
  transactions,
  canEdit,
  canViewEarnings,
  initialTransactionId,
  employees = [],
  dealNumber = null,
  submissions = [],
  vehicleDocuments = [],
  originalTitleReceipt = null,
  canGenerateForms = false,
}: {
  vehicleId: string;
  vehicleVin?: string | null;
  transactions: VehicleWorkspaceTransaction[];
  canEdit: boolean;
  canViewEarnings: boolean;
  initialTransactionId?: string;
  defaultInsuranceCompany?: string | null;
  employees?: Array<{ id: string; name: string }>;
  dealNumber?: string | null;
  submissions?: Array<Record<string, unknown>>;
  vehicleDocuments?: VehicleDocument[];
  originalTitleReceipt?: { attachmentId: string; confirmed: boolean; receiptDate: string | null } | null;
  canGenerateForms?: boolean;
}) {
  const router = useRouter();
  const initialOpen = Boolean(initialTransactionId && transactions.some((tx) => tx.id === initialTransactionId));
  const initial = initialOpen ? (initialTransactionId as string) : transactions[0]?.id ?? "";
  const [selectedId, setSelectedId] = useState(initial);
  const [panelOpen, setPanelOpen] = useState(initialOpen);
  const [tab, setTab] = useState<WorkspaceTab>("overview");
  const [filter, setFilter] = useState<TransactionFilter>("all");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("any");
  const [sort, setSort] = useState("recent");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [docCategory, setDocCategory] = useState("supporting_document");
  const [docSuggestion, setDocSuggestion] = useState<string | null>(null);
  const [uploadedDocs, setUploadedDocs] = useState<Record<string, TransactionDoc[]>>({});
  const [linkDocId, setLinkDocId] = useState("");
  const [linkingDocId, setLinkingDocId] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [physicalReceiptConfirmed, setPhysicalReceiptConfirmed] = useState(false);
  const [physicalReceiptDate, setPhysicalReceiptDate] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  // Keep the open workspace in sync with deep links and post-create navigation.
  useEffect(() => {
    if (initialTransactionId && transactions.some((tx) => tx.id === initialTransactionId)) {
      setSelectedId(initialTransactionId);
      setPanelOpen(true);
    }
  }, [initialTransactionId, transactions]);

  useEffect(() => {
    if (!panelOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeTransaction();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [panelOpen]);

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

  const statusOptions = useMemo(() => Array.from(new Set(transactions.map((tx) => tx.displayStatus))).sort(), [transactions]);
  const typeOptions = useMemo(() => Array.from(new Set(transactions.map((tx) => tx.transactionType))).sort(), [transactions]);
  const stateOptions = useMemo(
    () => Array.from(new Set(transactions.map((tx) => tx.state).filter((value): value is string => Boolean(value)))).sort(),
    [transactions],
  );
  const assigneeOptions = useMemo(
    () => Array.from(new Set(transactions.map((tx) => tx.assignedEmployee))).sort(),
    [transactions],
  );

  const toolbarFilterCount =
    [statusFilter, typeFilter, stateFilter, assigneeFilter, dateFilter === "any" ? "" : dateFilter].filter(Boolean).length +
    (filter === "all" ? 0 : 1);

  const visibleTransactions = useMemo(() => {
    let list = transactions;
    if (filter === "completed") list = list.filter((tx) => tx.displayStatus === "Completed");
    else if (filter === "needs_attention") list = list.filter((tx) => tx.needsAttention);
    else if (filter === "submitted") list = list.filter((tx) => ["Submitted", "Awaiting BMV", "Awaiting Title Return"].includes(tx.displayStatus));
    else if (filter === "active") list = list.filter((tx) => tx.displayStatus !== "Completed");

    const query = search.trim().toLowerCase();
    if (query) {
      list = list.filter((tx) =>
        [
          tx.id,
          tx.shortId,
          tx.transactionType,
          tx.categoryLabel,
          tx.party,
          tx.dealership,
          tx.state ?? "",
          tx.assignedEmployee,
          tx.nextAction,
          dealNumber ?? "",
          vehicleVin ?? "",
        ].some((value) => value.toLowerCase().includes(query)),
      );
    }
    if (statusFilter) list = list.filter((tx) => tx.displayStatus === statusFilter);
    if (typeFilter) list = list.filter((tx) => tx.transactionType === typeFilter);
    if (stateFilter) list = list.filter((tx) => tx.state === stateFilter);
    if (assigneeFilter) list = list.filter((tx) => tx.assignedEmployee === assigneeFilter);
    if (dateFilter !== "any") {
      const now = new Date();
      const cutoff =
        dateFilter === "year"
          ? `${now.getFullYear()}-01-01`
          : new Date(now.getTime() - Number(dateFilter) * 86400000).toISOString().slice(0, 10);
      list = list.filter((tx) => tx.date >= cutoff);
    }

    const sorted = [...list];
    if (sort === "oldest") {
      sorted.sort((a, b) => a.date.localeCompare(b.date) || Date.parse(a.lastMeaningfulActivity) - Date.parse(b.lastMeaningfulActivity));
    } else if (sort === "needs_attention") {
      sorted.sort(
        (a, b) =>
          Number(Boolean(b.needsAttention)) - Number(Boolean(a.needsAttention)) ||
          Date.parse(b.lastMeaningfulActivity) - Date.parse(a.lastMeaningfulActivity),
      );
    } else if (sort === "status") {
      sorted.sort((a, b) => a.displayStatus.localeCompare(b.displayStatus) || Date.parse(b.lastMeaningfulActivity) - Date.parse(a.lastMeaningfulActivity));
    } else if (sort === "assigned") {
      sorted.sort((a, b) => a.assignedEmployee.localeCompare(b.assignedEmployee) || Date.parse(b.lastMeaningfulActivity) - Date.parse(a.lastMeaningfulActivity));
    } else {
      sorted.sort((a, b) => Date.parse(b.lastMeaningfulActivity) - Date.parse(a.lastMeaningfulActivity));
    }
    return sorted;
  }, [assigneeFilter, dateFilter, dealNumber, filter, search, sort, stateFilter, statusFilter, transactions, typeFilter, vehicleVin]);

  function clearFilters() {
    setFilter("all");
    setSearch("");
    setStatusFilter("");
    setTypeFilter("");
    setStateFilter("");
    setAssigneeFilter("");
    setDateFilter("any");
  }

  function openTransaction(id: string, nextTab: WorkspaceTab = "overview") {
    setSelectedId(id);
    setPanelOpen(true);
    setTab(nextTab);
    setUploadError(null);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "title-transactions");
    url.searchParams.set("tx", id);
    url.hash = "";
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function closeTransaction() {
    setPanelOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("tx");
    url.hash = "";
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function goToAdvanced(scrollId?: string) {
    closeTransaction();
    window.setTimeout(() => openAdvancedControls(scrollId), 80);
  }

  function runMenuAction(event: React.MouseEvent<HTMLButtonElement>, action: () => void) {
    event.currentTarget.closest("details")?.removeAttribute("open");
    action();
  }

  function handleTransactionFileChosen(file: File | undefined) {
    if (!file || !selected) return;
    setSelectedFile(file);
    const suggestion = suggestDocumentCategory(file.name, "title_transaction");
    setDocSuggestion(suggestion);
    setDocCategory(suggestion === "other" && selected.insurance ? "insurance" : suggestion);
    setUploadError(null);
    setUploadNotice(`Suggested category: ${ATTACHMENT_CATEGORIES.label(suggestion)}. Confirm or change it before upload.`);
  }

  async function uploadDocument(file: File | undefined) {
    if (!file || !selected) {
      setUploadError("Choose a file first.");
      return;
    }
    setUploading(true);
    setUploadProgress(0);
    setUploadError(null);
    setUploadNotice(null);
    try {
      const form = new FormData();
      form.set("entityType", "title_transaction");
      form.set("entityId", selected.id);
      form.set("category", docCategory);
      form.set("documentType", docCategory);
      if (docCategory === "original_title") {
        form.set("physicalReceiptConfirmed", physicalReceiptConfirmed ? "1" : "0");
        if (physicalReceiptConfirmed && physicalReceiptDate) form.set("physicalReceiptDate", physicalReceiptDate);
      }
      form.set("file", file);
      const result = await uploadDocumentWithProgress<{ attachment?: TransactionDoc; error?: string }>(
        "/api/attachments",
        form,
        setUploadProgress,
      );
      if (!result.ok || !result.data.attachment) {
        setUploadError(result.data.error || "Unable to upload the document.");
        return;
      }
      const uploaded = result.data.attachment;
      setUploadedDocs((current) => ({
        ...current,
        [selected.id]: [uploaded, ...(current[selected.id] ?? []).filter((item) => item.id !== uploaded.id)],
      }));
      if (fileRef.current) fileRef.current.value = "";
      if (cameraRef.current) cameraRef.current.value = "";
      setSelectedFile(null);
      setUploadNotice(
        docCategory === "original_title"
          ? physicalReceiptConfirmed
            ? "Original title uploaded and physical receipt confirmed. The transaction and vehicle title status are updated."
            : "Original title scan uploaded. It is in this transaction and vehicle library. Physical receipt is still pending confirmation."
          : "Document uploaded. It is in this transaction and the vehicle document library.",
      );
      setDocSuggestion(null);
      router.refresh();
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Network error. Please try again.");
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }

  async function linkVehicleDocument(doc: TransactionDoc) {
    if (!selected) return;
    setLinkingDocId(doc.id);
    setUploadError(null);
    setUploadNotice(null);
    try {
      const response = await fetch(`/api/attachments/${doc.id}/links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ titleTransactionId: selected.id }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; alreadyDirect?: boolean };
      if (!response.ok) {
        setUploadError(data.error || "Unable to link the document to this transaction.");
        return;
      }
      const linkedDoc: TransactionDoc = {
        ...doc,
        linked_transactions: [
          ...(doc.linked_transactions ?? []).filter((link) => link.title_transaction_id !== selected.id),
          {
            id: `local-${doc.id}`,
            title_transaction_id: selected.id,
            transaction_type: selected.transactionType,
            transaction_date: selected.date,
            linked_at: new Date().toISOString(),
            unlinked_at: null,
          },
        ],
      };
      setUploadedDocs((current) => ({
        ...current,
        [selected.id]: [linkedDoc, ...(current[selected.id] ?? []).filter((item) => item.id !== doc.id)],
      }));
      setLinkDocId("");
      setUploadNotice(`${doc.original_filename} linked to this transaction. No new file copy was created.`);
      router.refresh();
    } catch {
      setUploadError("Network error. Please try again.");
    } finally {
      setLinkingDocId(null);
    }
  }

  async function unlinkDocument(doc: TransactionDoc) {
    if (!selected) return;
    if (!window.confirm(`Remove ${doc.original_filename} from this transaction only? The file stays in the vehicle library.`)) return;
    setLinkingDocId(doc.id);
    setUploadError(null);
    try {
      const response = await fetch(`/api/attachments/${doc.id}?transactionId=${selected.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setUploadError(data.error || "Unable to unlink the document.");
        return;
      }
      setUploadedDocs((current) => ({
        ...current,
        [selected.id]: (current[selected.id] ?? []).filter((item) => item.id !== doc.id),
      }));
      setUploadNotice(`${doc.original_filename} removed from this transaction. It remains in the vehicle library.`);
      router.refresh();
    } catch {
      setUploadError("Network error. Please try again.");
    } finally {
      setLinkingDocId(null);
    }
  }

  if (transactions.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-200 bg-white p-5 text-sm text-slate-500" data-transaction-workspaces="1">
        No title transactions have been recorded for this vehicle yet. Use <strong className="font-semibold text-slate-700">+ New Title Transaction</strong> to create the first transaction.
      </div>
    );
  }

  const workspaceTabs: Array<{ key: WorkspaceTab; label: string }> = [
    { key: "overview", label: "Overview" },
    { key: "documents", label: "Documents" },
    { key: "bmv", label: "BMV Submission" },
    { key: "location", label: "Location & Custody" },
    { key: "activity", label: "Activity" },
    ...(canViewEarnings ? [{ key: "earnings" as const, label: "Financials" }] : []),
  ];
  const filterTabs: Array<{ key: TransactionFilter; label: string }> = [
    { key: "all", label: "Total Transactions" },
    { key: "active", label: "Active" },
    { key: "needs_attention", label: "Needs Attention" },
    { key: "submitted", label: "Submitted" },
    { key: "completed", label: "Completed" },
  ];

  const current = selected ?? transactions[0];
  const fallbackDocuments: TransactionDoc[] = current.documents.map((doc) => ({
    ...doc,
    linked_transactions: [],
    status: "current",
    is_current_original_title: false,
  }));
  const libraryDocs: TransactionDoc[] = vehicleDocuments.length > 0 ? vehicleDocuments : fallbackDocuments;
  const localDocs = uploadedDocs[current.id] ?? [];
  const documents: TransactionDoc[] = [
    ...localDocs,
    ...libraryDocs.filter((doc) => !localDocs.some((item) => item.id === doc.id)),
  ];
  const activeDocuments = documents.filter((doc) => !doc.superseded_at);
  const transactionDocuments = activeDocuments.filter((doc) => {
    if (localDocs.some((item) => item.id === doc.id)) return true;
    if (doc.entity_type === "title_transaction" && doc.entity_id === current.id) return true;
    return (doc.linked_transactions ?? []).some((link) => link.title_transaction_id === current.id && !link.unlinked_at);
  });
  const transactionDocumentIds = new Set(transactionDocuments.map((doc) => doc.id));
  const sharedVehicleDocuments = activeDocuments.filter(
    (doc) =>
      !transactionDocumentIds.has(doc.id) &&
      doc.entity_type !== "title_transaction" &&
      isTitleRelevantDocument(doc),
  );
  const linkableVehicleDocuments = activeDocuments.filter(
    (doc) => !transactionDocumentIds.has(doc.id) && doc.entity_type !== "title_transaction",
  );
  const activity = current.activity;
  const documentSummary = current.documentSummary;
  const insurance = current.insurance;
  const hasRecordedLocation = !isMissingCustodyLocation(current.physicalLocation);
  const isCurrentLocationRecord = current.isLatest || Boolean(insurance);
  const currentLocationVerified = isCurrentLocationRecord && hasRecordedLocation && current.physicalLocationVerified;
  const openLocationException = current.openExceptions.find((item) => item.type === "title_location_unknown") ?? null;
  const previousLocationRaw = [current.movements[0]?.previousLocation, current.previousPhysicalLocation].find(
    (value) => value && value !== "—" && !isMissingCustodyLocation(value),
  );
  const previousCustodianRaw = [current.movements[0]?.previousCustodian, current.previousPhysicalCustodian].find(
    (value) => value && value !== "—" && !isMissingCustodyLocation(value),
  );
  const primaryAction = primaryActionFor(current);
  const hasToolbarFilters = Boolean(search || statusFilter || typeFilter || stateFilter || assigneeFilter || dateFilter !== "any" || filter !== "all");
  const bmvReturnDocuments = activeDocuments.filter((file) => /receipt|bmv/i.test(`${file.category} ${file.original_filename}`));

  function handlePrimaryAction() {
    if (!primaryAction) return;
    if (primaryAction.kind === "documents") {
      setTab("documents");
      return;
    }
    if (primaryAction.kind === "bmv") {
      setTab("bmv");
      return;
    }
    if (primaryAction.kind === "location") {
      setTab("location");
      window.setTimeout(() => document.getElementById("title-location-resolver")?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
      return;
    }
    goToAdvanced();
  }

  const actionMenuButtons = (tx: VehicleWorkspaceTransaction) => (
    <>
      {canEdit ? (
        <button type="button" onClick={(event) => runMenuAction(event, () => openTransaction(tx.id, "overview"))} className="block w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50">
          Update transaction
        </button>
      ) : null}
      <button type="button" onClick={(event) => runMenuAction(event, () => openTransaction(tx.id, "documents"))} className="block w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50">
        View documents
      </button>
      <button type="button" onClick={(event) => runMenuAction(event, () => openTransaction(tx.id, "bmv"))} className="block w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50">
        BMV submission
      </button>
      <button type="button" onClick={(event) => runMenuAction(event, () => openTransaction(tx.id, "activity"))} className="block w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50">
        View activity
      </button>
    </>
  );

  return (
    <>
      <section id="title-transaction-workspaces" className="scroll-mt-24 rounded-xl border border-slate-200 bg-white shadow-sm" data-transaction-workspaces="1" data-workspace-vehicle-id={vehicleId}>
        <div className="border-b border-slate-100 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter title transactions" data-transaction-filters="1">
            {filterTabs.map((item) => {
              const active = filter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setFilter(item.key)}
                  aria-pressed={active}
                  data-transaction-filter={item.key}
                  className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? "border-brand-300 bg-brand-50 text-brand-800"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {item.label} <span className="ml-0.5 tabular-nums font-normal text-slate-400">{filterCounts[item.key]}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center gap-2">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search transactions</span>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="input min-h-[36px] py-1.5 text-xs"
                placeholder="Search transaction ID, type, customer, dealership, deal #, VIN..."
                data-transaction-search
              />
            </label>
            <button
              type="button"
              className="btn-secondary btn-sm shrink-0 lg:hidden"
              aria-expanded={filtersOpen}
              aria-controls="transaction-filter-panel"
              onClick={() => setFiltersOpen((open) => !open)}
              data-transaction-filter-toggle
            >
              Filters{toolbarFilterCount > 0 ? ` (${toolbarFilterCount})` : ""}
            </button>
          </div>

          <div
            id="transaction-filter-panel"
            className={`${filtersOpen ? "grid" : "hidden"} mt-2 grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:grid lg:grid-cols-[1.05fr_1.35fr_0.7fr_1fr_0.85fr_1.45fr_auto] lg:items-center`}
            data-transaction-toolbar="1"
          >
            <select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="input min-h-[36px] py-1.5 text-xs">
              <option value="">All statuses</option>
              {statusOptions.map((status) => (
                <option key={status} value={status}>{status}</option>
              ))}
            </select>
            <select aria-label="Filter by transaction type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="input min-h-[36px] py-1.5 text-xs">
              <option value="">All transaction types</option>
              {typeOptions.map((type) => (
                <option key={type} value={type}>{type}</option>
              ))}
            </select>
            <select aria-label="Filter by state" value={stateFilter} onChange={(event) => setStateFilter(event.target.value)} className="input min-h-[36px] py-1.5 text-xs">
              <option value="">All states</option>
              {stateOptions.map((state) => (
                <option key={state} value={state}>{state}</option>
              ))}
            </select>
            <select aria-label="Filter by assigned employee" value={assigneeFilter} onChange={(event) => setAssigneeFilter(event.target.value)} className="input min-h-[36px] py-1.5 text-xs">
              <option value="">All employees</option>
              {assigneeOptions.map((employee) => (
                <option key={employee} value={employee}>{employee}</option>
              ))}
            </select>
            <select aria-label="Filter by transaction date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} className="input min-h-[36px] py-1.5 text-xs">
              <option value="any">Any date</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="year">This year</option>
            </select>
            <select aria-label="Sort transactions" value={sort} onChange={(event) => setSort(event.target.value)} className="input min-h-[36px] py-1.5 text-xs">
              <option value="recent">Most recently updated</option>
              <option value="oldest">Oldest first</option>
              <option value="needs_attention">Needs attention first</option>
              <option value="status">Status</option>
              <option value="assigned">Assigned employee</option>
            </select>
            <button type="button" onClick={clearFilters} disabled={!hasToolbarFilters} className="btn-secondary btn-sm w-full lg:w-auto" data-transaction-clear-filters>
              Clear filters
            </button>
          </div>
        </div>

        {visibleTransactions.length === 0 ? (
          <div className="px-4 py-9 text-center text-sm text-slate-500">
            <p>No transactions match these filters.</p>
            <button type="button" onClick={clearFilters} className="btn-secondary btn-sm mt-3">Clear filters</button>
          </div>
        ) : (
          <>
            <div className="hidden lg:block">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] text-left text-xs" data-transaction-table="1">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/70 text-[10px] uppercase tracking-wide text-slate-500">
                      <th className="px-4 py-2.5 font-semibold">Transaction</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Next action</th>
                      <th className="px-4 py-2.5 font-semibold">Assigned to</th>
                      <th className="px-4 py-2.5 font-semibold">State / Dealership</th>
                      <th className="px-4 py-2.5 font-semibold">Last updated</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleTransactions.map((tx) => {
                      const active = tx.id === current.id && panelOpen;
                      return (
                        <tr key={tx.id} data-transaction-select={tx.id} data-transaction-row={tx.id} className={active ? "bg-brand-50/40" : "hover:bg-slate-50/70"}>
                          <td className="px-4 py-2.5 align-top">
                            <div className="font-semibold text-slate-900">{tx.transactionType}</div>
                            {tx.categoryLabel ? <div className="text-[11px] text-slate-500">{tx.categoryLabel}</div> : null}
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                              <span className="font-mono">Tx {tx.shortId}</span>
                              <span>·</span>
                              <span>{formatDate(tx.date)}</span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5 align-top">
                            <Badge tone={tx.statusTone}>{tx.displayStatus}</Badge>
                          </td>
                          <td className="max-w-[230px] px-4 py-2.5 align-top">
                            <div className="font-medium text-slate-800">{tx.nextAction}</div>
                            {tx.blocker ? <div className="mt-0.5 text-[11px] font-medium text-red-700">{tx.blocker}</div> : null}
                          </td>
                          <td className="px-4 py-2.5 align-top">
                            {tx.assignedEmployee === "Unassigned" ? <span className="text-slate-500">Unassigned</span> : <span className="text-slate-700">{tx.assignedEmployee}</span>}
                          </td>
                          <td className="px-4 py-2.5 align-top">
                            <div className="font-medium text-slate-800">{tx.state || "—"}</div>
                            <div className="text-[11px] text-slate-500">{tx.dealership}</div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 align-top text-slate-600">{formatDate(tx.lastMeaningfulActivity)}</td>
                          <td className="px-4 py-2.5 align-top">
                            <div className="flex items-center justify-end gap-1.5">
                              <button type="button" onClick={() => openTransaction(tx.id)} className="btn-secondary btn-sm" data-open-transaction={tx.id}>
                                Open
                              </button>
                              <details className="relative" data-transaction-menu>
                                <summary className="flex h-8 w-8 cursor-pointer list-none items-center justify-center rounded-lg border border-slate-200 bg-white text-sm font-semibold leading-none text-slate-600 hover:bg-slate-50 [&::-webkit-details-marker]:hidden" aria-label={`More actions for transaction ${tx.shortId}`}>
                                  ⋯
                                </summary>
                                <div className="absolute right-0 z-30 mt-1 w-44 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                                  {actionMenuButtons(tx)}
                                </div>
                              </details>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="divide-y divide-slate-100 lg:hidden" data-transaction-cards="1">
              {visibleTransactions.map((tx) => {
                const active = tx.id === current.id && panelOpen;
                return (
                  <article key={tx.id} data-transaction-select={tx.id} data-transaction-row={tx.id} className={`p-3.5 ${active ? "bg-brand-50/40" : ""}`}>
                    <div className="flex items-start justify-between gap-2">
                      <button type="button" onClick={() => openTransaction(tx.id)} className="min-w-0 text-left">
                        <span className="block break-words text-sm font-semibold text-slate-900">{tx.transactionType}</span>
                        <span className="mt-0.5 block text-[11px] text-slate-500">Tx {tx.shortId} · {formatDate(tx.date)}</span>
                      </button>
                      <Badge tone={tx.statusTone}>{tx.displayStatus}</Badge>
                    </div>
                    <p className="mt-2 text-xs font-medium text-slate-800">{tx.nextAction}</p>
                    {tx.blocker ? <p className="mt-0.5 text-[11px] font-medium text-red-700">{tx.blocker}</p> : null}
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      <span>Assigned: <span className={tx.assignedEmployee === "Unassigned" ? "text-slate-500" : "text-slate-700"}>{tx.assignedEmployee}</span></span>
                      <span>{tx.state || "—"} · {tx.dealership}</span>
                      <span>Updated {formatDate(tx.lastMeaningfulActivity)}</span>
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      <button type="button" onClick={() => openTransaction(tx.id)} className="btn-secondary btn-sm" data-open-transaction={tx.id}>
                        Open transaction
                      </button>
                      <details className="relative" data-transaction-menu>
                        <summary className="flex h-8 w-8 cursor-pointer list-none items-center justify-center rounded-lg border border-slate-200 bg-white text-sm font-semibold leading-none text-slate-600 hover:bg-slate-50 [&::-webkit-details-marker]:hidden" aria-label={`More actions for transaction ${tx.shortId}`}>
                          ⋯
                        </summary>
                        <div className="absolute left-0 z-30 mt-1 w-44 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                          {actionMenuButtons(tx)}
                        </div>
                      </details>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>

      <div
        className={panelOpen ? "fixed inset-0 z-50 flex justify-end bg-slate-900/40 sm:p-2 lg:p-3" : "hidden"}
        style={panelOpen ? { display: "flex", flexWrap: "nowrap" } : undefined}
        data-transaction-panel={panelOpen ? "open" : "closed"}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeTransaction();
        }}
      >
        <div className="flex h-dvh w-full max-w-3xl flex-col overflow-hidden bg-white shadow-2xl sm:h-full sm:rounded-xl" style={{ maxWidth: "48rem", flexWrap: "nowrap" }} onClick={(event) => event.stopPropagation()}>
          <article
            className="flex h-full w-full min-h-0 min-w-0 flex-col"
            style={{ flexWrap: "nowrap" }}
            data-transaction-workspace={current.id}
            data-transaction-id={current.id}
            aria-label={`Transaction ${current.shortId} workspace`}
          >
            <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5" style={{ flexWrap: "nowrap" }}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="break-words text-base font-bold text-slate-900">{current.transactionType}</h3>
                  <Badge tone={current.statusTone}>{current.displayStatus}</Badge>
                  {current.bmv ? <Badge tone="blue">BMV: {current.bmv.statusLabel}</Badge> : null}
                </div>
                <p className="mt-1 break-all font-mono text-[10px] text-slate-500">Transaction ID {current.id}</p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Assigned {current.assignedEmployee} · Created {formatDate(current.date)} · Updated {formatDate(current.lastMeaningfulActivity)}
                </p>
              </div>
              <button type="button" onClick={closeTransaction} className="btn-secondary btn-sm shrink-0" data-close-transaction>
                Back to list
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-950" data-transaction-next-action>
                <div className="flex flex-col gap-2 min-[420px]:flex-row min-[420px]:items-start min-[420px]:justify-between">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-amber-700">Next required action</p>
                    <p className="mt-0.5 text-sm font-semibold">{current.nextAction}</p>
                    <p className="mt-0.5 text-[11px] text-amber-900/80">{current.nextActionReason}</p>
                    {current.nextActionIsOverride ? (
                      <p className="mt-1 text-[11px] text-amber-800">
                        Override active. Recommended: {current.recommendedNextAction}. Reason: {current.nextActionOverrideReason || "—"}
                      </p>
                    ) : null}
                    {current.blocker ? <p className="mt-1 text-[11px] font-semibold text-red-800">Blocker: {current.blocker}</p> : null}
                  </div>
                  {canEdit && primaryAction ? (
                    <button type="button" className="btn-primary btn-sm shrink-0" onClick={handlePrimaryAction} data-transaction-primary-action>
                      {primaryAction.label}
                    </button>
                  ) : null}
                </div>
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
                      title={item.key === "location" ? "Location & History" : undefined}
                      onClick={() => setTab(item.key)}
                      data-transaction-tab={item.key}
                      className={`min-h-[38px] shrink-0 rounded-t-lg border-b-2 px-3 py-1.5 text-xs font-semibold transition-colors ${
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
                <dl className="grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-2">
                  <Field label="Transaction type">{current.transactionType}</Field>
                  <Field label="Processing status">{current.displayStatus}</Field>
                  <Field label="Applicable state">{current.state || "—"}</Field>
                  <Field label="Assigned employee">{current.assignedEmployee}</Field>
                  <Field label="Dealership">{current.dealership}</Field>
                  <Field label="Deal number">{dealNumber || "—"}</Field>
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
                  <Field label="Physical title location">
                    {formatCustodyLocation(current.physicalLocation, current.physicalLocationType, current.physicalLocationDetails)}
                    {formatCustodyDetails(current.physicalLocationDetails) ? (
                      <span className="block text-[11px] text-slate-500">{formatCustodyDetails(current.physicalLocationDetails)}</span>
                    ) : null}
                  </Field>
                  <Field label="Current custodian">
                    {current.custodian}
                    {formatCustodyDetails(current.custodianDetails) ? (
                      <span className="block text-[11px] text-slate-500">{formatCustodyDetails(current.custodianDetails)}</span>
                    ) : null}
                  </Field>
                  <Field label="Verification status">
                    <Badge tone={titleLocationVerificationTone(current.physicalLocationVerificationStatus)}>
                      {TITLE_LOCATION_VERIFICATION_LABELS[current.physicalLocationVerificationStatus]}
                    </Badge>
                    {current.physicalLocationVerificationStatus === "verified" && current.physicalLocationVerifiedAt ? (
                      <span className="block text-[11px] text-slate-500">
                        {formatDateTime(current.physicalLocationVerifiedAt)}
                        {current.physicalLocationVerifiedBy ? ` by ${current.physicalLocationVerifiedBy}` : ""}
                      </span>
                    ) : null}
                  </Field>
                  <Field label="Current processing stage">{current.currentStageLabel}</Field>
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

                {current.notes ? (
                  <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{current.notes}</p>
                ) : null}

                {current.openExceptions.length > 0 ? (
                  <div className="mt-3 rounded-lg border border-red-200 bg-red-50/40 p-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-red-800">Open exceptions</h4>
                    <ul className="mt-2 space-y-1.5 text-xs">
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
                    <dl className="mt-2 grid grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2">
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

                <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2" data-transaction-advanced>
                  <summary className="cursor-pointer text-xs font-semibold text-slate-700">More transaction details</summary>
                  <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-2">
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
                    {current.completedAt ? <Field label="Completed">{formatDateTime(current.completedAt)}</Field> : null}
                  </dl>
                  {canEdit ? (
                    <button
                      type="button"
                      className="mt-2 text-xs font-semibold text-brand-700 hover:underline"
                      onClick={() => goToAdvanced()}
                    >
                      Open advanced processing controls →
                    </button>
                  ) : null}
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
              </div>

              <div id="transaction-tab-documents" role="tabpanel" aria-labelledby="transaction-tab-button-documents" hidden={tab !== "documents"} className="mt-3 space-y-3">
                <div className="flex flex-wrap gap-1.5 text-xs" data-transaction-document-summary>
                  <Badge tone="slate">Required {documentSummary.required}</Badge>
                  <Badge tone="green">Received {documentSummary.uploaded}</Badge>
                  <Badge tone={documentSummary.missing > 0 ? "yellow" : "green"}>Needed {documentSummary.missing}</Badge>
                  {documentSummary.rejected > 0 ? <Badge tone="red">Rejected {documentSummary.rejected}</Badge> : null}
                  {documentSummary.accepted > 0 ? <Badge tone="green">Accepted {documentSummary.accepted}</Badge> : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" data-transaction-generate-form>
                  <p className="min-w-0 text-[11px] text-slate-500">Generate an official state form for this vehicle. Saving stores the PDF once in Vehicle Documents and links it to this title transaction.</p>
                  <SmartFormGenerator
                    vehicleId={vehicleId}
                    transactionId={current.id}
                    triggerLabel="Generate Form"
                    triggerClassName="btn-secondary btn-sm shrink-0"
                    canGenerate={canGenerateForms}
                  />
                </div>

                {uploadError ? <p role="alert" className="rounded border border-red-200 bg-red-50 px-2 py-1.5 text-xs font-medium text-red-700">{uploadError}</p> : null}
                {uploadNotice ? <p role="status" className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-xs font-medium text-emerald-800">{uploadNotice}</p> : null}
                {originalTitleReceipt && !originalTitleReceipt.confirmed && canEdit ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-2.5" data-transaction-original-title-confirm="1">
                    <p className="mb-2 text-xs text-amber-900">
                      The current original title is a scan. Physical receipt of the original paper title is still pending confirmation.
                    </p>
                    <OriginalTitleReceiptConfirm vehicleId={vehicleId} attachmentId={originalTitleReceipt.attachmentId} />
                  </div>
                ) : null}

                {canEdit ? (
                  <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/50 p-3" data-transaction-doc-upload="1">
                    <p className="label">Upload transaction document</p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                      <div className="min-w-0">
                        <label htmlFor="transaction-doc-upload" className="sr-only">File</label>
                        <input
                          ref={fileRef}
                          id="transaction-doc-upload"
                          type="file"
                          accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv"
                          className="block w-full min-w-0 text-xs text-slate-600"
                          disabled={uploading}
                          onChange={(event) => handleTransactionFileChosen(event.target.files?.[0])}
                        />
                      </div>
                      <div className="min-w-0">
                        <label htmlFor="transaction-doc-category" className="sr-only">Document category</label>
                        <select
                          id="transaction-doc-category"
                          className="input py-1.5"
                          value={docCategory}
                          onChange={(event) => setDocCategory(event.target.value)}
                          disabled={uploading}
                          data-transaction-doc-category
                        >
                          {ATTACHMENT_CATEGORIES.items.map((item) => (
                            <option key={item.value} value={item.value}>{item.label}</option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        className="btn-primary btn-sm w-full sm:w-auto"
                        disabled={uploading}
                        onClick={() => void uploadDocument(selectedFile ?? fileRef.current?.files?.[0])}
                        data-transaction-doc-submit
                      >
                        {uploading ? `Uploading… ${uploadProgress}%` : "Upload"}
                      </button>
                    </div>
                    {docSuggestion ? (
                      <p className="mt-1 text-[11px] text-slate-600" data-transaction-category-suggestion>
                        Suggested category: <strong>{ATTACHMENT_CATEGORIES.label(docSuggestion)}</strong>. Confirm or change it before upload.
                      </p>
                    ) : null}
                    {docCategory === "original_title" ? (
                      <div className="mt-2 rounded-lg border border-emerald-200 bg-white p-2.5 text-xs" data-transaction-receipt-confirmation="1">
                        <label className="flex items-center gap-2 font-semibold text-slate-800">
                          <input
                            type="checkbox"
                            checked={physicalReceiptConfirmed}
                            onChange={(event) => setPhysicalReceiptConfirmed(event.target.checked)}
                            disabled={uploading}
                            data-transaction-physical-receipt-confirmed
                          />
                          Physical original paper title is received now
                        </label>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Leave unchecked if this is only a scanned copy. Physical receipt stays pending until confirmed.
                        </p>
                        {physicalReceiptConfirmed ? (
                          <div className="mt-2 max-w-[220px]">
                            <label htmlFor="transaction-original-title-receipt-date" className="label">Physical receipt date (optional)</label>
                            <input
                              id="transaction-original-title-receipt-date"
                              type="date"
                              className="input py-1.5"
                              value={physicalReceiptDate}
                              onChange={(event) => setPhysicalReceiptDate(event.target.value)}
                              disabled={uploading}
                              data-transaction-physical-receipt-date
                            />
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {uploading ? (
                      <div className="mt-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress}>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                          <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${uploadProgress}%` }} />
                        </div>
                      </div>
                    ) : null}
                    <label className="btn-secondary btn-sm mt-2 inline-flex w-full cursor-pointer justify-center sm:w-auto">
                      Take photo
                      <input
                        ref={cameraRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="sr-only"
                        disabled={uploading}
                        onChange={(event) => handleTransactionFileChosen(event.target.files?.[0])}
                      />
                    </label>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Stored once using private storage. The file is linked to this transaction and added to the vehicle document library. A scan does not confirm physical receipt or verify the physical title location.
                    </p>
                  </div>
                ) : null}

                <section>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Required documents</h4>
                    {documentSummary.missing > 0 ? <span className="text-[11px] font-semibold text-amber-700">{documentSummary.missing} missing</span> : null}
                  </div>
                  {current.checklist.length > 0 ? (
                    <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                      {current.checklist.map((item) => (
                        <li key={item.key} className="px-3 py-2">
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
                    <p className="mt-2 rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">
                      No configured document requirements apply to this state and transaction type yet.
                    </p>
                  )}
                </section>

                <section className="rounded-lg border border-brand-200 bg-brand-50/30 p-3" data-transaction-documents="1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-brand-900">A. Transaction Documents</h4>
                    <span className="text-[11px] text-slate-500">{transactionDocuments.length} file{transactionDocuments.length === 1 ? "" : "s"}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">Files uploaded to this transaction or explicitly linked from the vehicle library.</p>
                  {transactionDocuments.length === 0 ? (
                    <p className="mt-2 rounded-lg border border-dashed border-slate-200 bg-white px-3 py-3 text-xs text-slate-500">
                      No transaction-specific documents yet. Upload a file or link a relevant vehicle document below.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white text-xs">
                      {transactionDocuments.map((file) => (
                        <li key={file.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2" data-transaction-doc-id={file.id}>
                          <div className="min-w-0">
                            <a href={`/api/attachments/${file.id}/file`} target="_blank" rel="noreferrer" className="min-w-0 break-words font-medium text-brand-700 hover:underline">
                              {file.original_filename}
                            </a>
                            <p className="text-[11px] text-slate-500">
                              {categoryLabelOf(file)} · {formatDateTime(file.created_at)} · Uploaded by {file.uploaded_by_name || "—"}
                              {file.entity_type === "title_transaction" && file.entity_id === current.id ? " · Transaction upload" : " · Linked from vehicle library"}
                            </p>
                          </div>
                          <div className="flex items-center gap-1">
                            <a href={`/api/attachments/${file.id}/file`} target="_blank" rel="noreferrer" className="btn-secondary btn-sm">Preview</a>
                            <a href={`/api/attachments/${file.id}/file?download=1`} className="btn-secondary btn-sm">Download</a>
                            {canEdit ? (
                              <button type="button" className="btn-secondary btn-sm" disabled={linkingDocId === file.id} onClick={() => void unlinkDocument(file)} data-unlink-document={file.id}>
                                {linkingDocId === file.id ? "Unlinking…" : "Unlink"}
                              </button>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="rounded-lg border border-slate-200 bg-slate-50/50 p-3" data-shared-vehicle-documents="1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">B. Shared Vehicle Documents</h4>
                    <span className="text-[11px] text-slate-500">{sharedVehicleDocuments.length} relevant file{sharedVehicleDocuments.length === 1 ? "" : "s"}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">Relevant documents from the vehicle library, such as the original title, reassignment forms and inspections. Other vehicle files stay out until you link them.</p>
                  {sharedVehicleDocuments.length === 0 ? (
                    <p className="mt-2 rounded-lg border border-dashed border-slate-200 bg-white px-3 py-3 text-xs text-slate-500">
                      No relevant shared vehicle documents are available yet.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white text-xs">
                      {sharedVehicleDocuments.map((file) => (
                        <li key={file.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2" data-shared-vehicle-doc-id={file.id}>
                          <div className="min-w-0">
                            <a href={`/api/attachments/${file.id}/file`} target="_blank" rel="noreferrer" className="min-w-0 break-words font-medium text-brand-700 hover:underline">
                              {file.original_filename}
                            </a>
                            <p className="text-[11px] text-slate-500">
                              {categoryLabelOf(file)} · {formatDate(file.created_at)} · Uploaded by {file.uploaded_by_name || "—"}
                            </p>
                          </div>
                          <div className="flex items-center gap-1">
                            <a href={`/api/attachments/${file.id}/file`} target="_blank" rel="noreferrer" className="btn-secondary btn-sm">Preview</a>
                            <a href={`/api/attachments/${file.id}/file?download=1`} className="btn-secondary btn-sm">Download</a>
                            {canEdit ? (
                              <button type="button" className="btn-secondary btn-sm" disabled={linkingDocId === file.id} onClick={() => void linkVehicleDocument(file)} data-link-vehicle-doc={file.id}>
                                {linkingDocId === file.id ? "Linking…" : "Link to this transaction"}
                              </button>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  {canEdit && linkableVehicleDocuments.length > 0 ? (
                    <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-200 pt-3">
                      <div className="min-w-[14rem] flex-1">
                        <label htmlFor="transaction-link-document" className="label">Link an existing vehicle document</label>
                        <select
                          id="transaction-link-document"
                          className="input py-1.5"
                          value={linkDocId}
                          onChange={(event) => setLinkDocId(event.target.value)}
                          data-link-document-select
                        >
                          <option value="">Choose a vehicle document...</option>
                          {linkableVehicleDocuments.map((doc) => (
                            <option key={doc.id} value={doc.id}>{doc.original_filename} · {categoryLabelOf(doc)}</option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={!linkDocId || Boolean(linkingDocId)}
                        onClick={() => {
                          const doc = linkableVehicleDocuments.find((item) => item.id === linkDocId);
                          if (doc) void linkVehicleDocument(doc);
                        }}
                        data-link-document-submit
                      >
                        {linkingDocId ? "Linking…" : "Link selected document"}
                      </button>
                    </div>
                  ) : null}
                </section>
              </div>

              <div id="transaction-tab-bmv" role="tabpanel" aria-labelledby="transaction-tab-button-bmv" hidden={tab !== "bmv"} className="mt-3 space-y-3" data-transaction-bmv="1">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <section className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-semibold uppercase tracking-wide text-slate-500">Before submission</h4>
                      <Badge tone={documentSummary.missing > 0 ? "yellow" : current.checklist.length === 0 ? "slate" : "green"}>
                        {documentSummary.missing > 0 ? "Not ready" : current.checklist.length === 0 ? "No requirements configured" : "Ready"}
                      </Badge>
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
                      <Field label="Required">{documentSummary.required}</Field>
                      <Field label="Received">{documentSummary.uploaded}</Field>
                      <Field label="Needed">{documentSummary.missing}</Field>
                      <Field label="Accepted">{documentSummary.accepted}</Field>
                    </dl>
                    {documentSummary.missing > 0 ? (
                      <p className="mt-2 text-[11px] text-amber-800">Outstanding: {current.checklist.filter((item) => item.required && item.status === "Missing").map((item) => item.name).join(", ") || "Required documents"}</p>
                    ) : null}
                  </section>

                  <section className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-semibold uppercase tracking-wide text-slate-500">Submission</h4>
                      <Badge tone={current.bmv ? "blue" : "slate"}>{current.bmv?.statusLabel || "Not submitted"}</Badge>
                    </div>
                    {current.bmv ? (
                      <dl className="mt-2 grid grid-cols-1 gap-x-3 gap-y-1.5 min-[420px]:grid-cols-2">
                        <Field label="Submission date">{current.bmv.submissionDate ? formatDate(current.bmv.submissionDate) : "—"}</Field>
                        <Field label="BMV location">{current.bmv.office || "—"}</Field>
                        <Field label="Submission method">{current.bmv.receiptNumber || current.bmv.confirmationNumber ? "Receipt recorded" : "Not recorded"}</Field>
                        <Field label="Submitting employee">{current.bmv.submittedBy || "—"}</Field>
                        <Field label="Reference">{current.bmv.confirmationNumber || current.bmv.receiptNumber || current.receiptNumber || current.submissionReference || "—"}</Field>
                      </dl>
                    ) : (
                      <p className="mt-2 text-slate-600">No BMV submission recorded. Collect required documents and record the submission when ready.</p>
                    )}
                    {current.bmv?.reviewFlagReason ? <p className="mt-2 font-medium text-red-700">Correction or review note: {current.bmv.reviewFlagReason}</p> : null}
                  </section>

                  <section className="rounded-lg border border-slate-200 p-3 text-xs">
                    <h4 className="font-semibold uppercase tracking-wide text-slate-500">Payment</h4>
                    <dl className="mt-2 grid grid-cols-1 gap-x-3 gap-y-1.5 min-[420px]:grid-cols-2">
                      <Field label="Payment amount">{current.bmv?.feesAmount !== null && current.bmv?.feesAmount !== undefined ? formatMoney(current.bmv.feesAmount) : "—"}</Field>
                      <Field label="Payment date">Not recorded</Field>
                      <Field label="Payment method">Not recorded</Field>
                      <Field label="Receipt number">{current.bmv?.receiptNumber || current.receiptNumber || "—"}</Field>
                    </dl>
                    <p className="mt-2 text-[11px] text-slate-500">Submission, payment, and title receipt stay separate events.</p>
                  </section>

                  <section className="rounded-lg border border-slate-200 p-3 text-xs">
                    <h4 className="font-semibold uppercase tracking-wide text-slate-500">Title return</h4>
                    <dl className="mt-2 grid grid-cols-1 gap-x-3 gap-y-1.5">
                      <Field label="Date completed title received">{current.titleReceivedDate ? formatDate(current.titleReceivedDate) : "Not received yet"}</Field>
                      <Field label="Employee receiving title">{current.receivedBy || "—"}</Field>
                      <Field label="Supporting documentation">
                        {bmvReturnDocuments.length > 0 ? (
                          <span className="flex flex-wrap gap-2">
                            {bmvReturnDocuments.map((file) => (
                              <a key={file.id} href={`/api/attachments/${file.id}/file`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                                {file.original_filename}
                              </a>
                            ))}
                          </span>
                        ) : (
                          "No supporting file attached"
                        )}
                      </Field>
                    </dl>
                  </section>
                </div>

                {canEdit ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="btn-secondary btn-sm" onClick={() => goToAdvanced()} data-open-bmv-controls>
                      Record BMV response, receipt or proof
                    </button>
                    <span className="text-[11px] text-slate-500">Opens the existing BMV recording controls below the transaction list.</span>
                  </div>
                ) : null}

                <section>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    BMV submission history for this vehicle ({submissions.length})
                  </h4>
                  {submissions.length === 0 ? (
                    <p className="mt-2 rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">
                      No submission attempts have been recorded yet. Previous attempts are kept in history and never overwritten.
                    </p>
                  ) : (
                    <ol className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                      {submissions.map((row, index) => {
                        const id = submissionValue(row, "id") || `submission-${index}`;
                        const txId = submissionValue(row, "title_transaction_id");
                        const status = submissionValue(row, "bmv_status") || "submitted";
                        const reference = submissionValue(row, "confirmation_number") || submissionValue(row, "receipt_number");
                        const reason = submissionValue(row, "review_flag_reason") || submissionValue(row, "reversal_reason");
                        const canOpen = Boolean(txId) && transactions.some((tx) => tx.id === txId);
                        return (
                          <li key={id} className="px-3 py-2" data-bmv-submission={id}>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge tone={BMV_SUBMISSION_STATUSES.tone(status)}>{BMV_SUBMISSION_STATUSES.label(status)}</Badge>
                                <span className="font-semibold text-slate-900">{formatDate(submissionValue(row, "submission_date"))}</span>
                                <span className="text-slate-500">{submissionValue(row, "bmv_location_name") || "BMV office not recorded"}</span>
                              </div>
                              {canOpen ? (
                                <button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={() => openTransaction(txId, "bmv")}>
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
                </section>
              </div>

              <div id="transaction-tab-location" role="tabpanel" aria-labelledby="transaction-tab-button-location" hidden={tab !== "location"} className="mt-3 space-y-3" data-transaction-location>
                <dl className="grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-2">
                  <Field label="Physical title location">
                    <span className={currentLocationVerified ? "font-semibold text-emerald-800" : "font-semibold text-slate-900"}>
                      {formatCustodyLocation(current.physicalLocation, current.physicalLocationType, current.physicalLocationDetails)}
                    </span>
                    <Badge tone={titleLocationVerificationTone(current.physicalLocationVerificationStatus)}>
                      {TITLE_LOCATION_VERIFICATION_LABELS[current.physicalLocationVerificationStatus]}
                    </Badge>
                    {formatCustodyDetails(current.physicalLocationDetails) ? (
                      <span className="block text-[11px] text-slate-500">{formatCustodyDetails(current.physicalLocationDetails)}</span>
                    ) : null}
                    {isCurrentLocationRecord && currentLocationVerified ? (
                      <span className="block text-[11px] text-emerald-700" data-location-verified-status>
                        Verified{current.physicalLocationVerifiedAt ? ` ${formatDateTime(current.physicalLocationVerifiedAt)}` : ""}
                        {current.physicalLocationVerifiedBy ? ` by ${current.physicalLocationVerifiedBy}` : ""}.
                        {current.physicalLocationVerificationNotes ? ` ${current.physicalLocationVerificationNotes}` : ""}
                        {current.physicalLocationVerificationAttachmentId ? (
                          <a href={`/api/attachments/${current.physicalLocationVerificationAttachmentId}/file`} target="_blank" rel="noreferrer" className="ml-1 font-semibold text-brand-700 hover:underline">
                            Verification document
                          </a>
                        ) : null}
                      </span>
                    ) : null}
                    {isCurrentLocationRecord && current.physicalLocationVerificationStatus === "verification_required" ? (
                      <span className="block text-[11px] text-red-700" data-location-unverified-status>
                        Physical title location requires verification. Confirm where the paper title is and who has it.
                      </span>
                    ) : null}
                    {isCurrentLocationRecord && current.physicalLocationVerificationStatus === "unverified" ? (
                      <span className="block text-[11px] text-amber-700" data-location-unverified-status>
                        This location is recorded but not verified. Confirm the paper title is physically here to verify it.
                      </span>
                    ) : null}
                    {isCurrentLocationRecord && current.physicalLocationVerificationStatus === "unknown" ? (
                      <span className="block text-[11px] text-slate-600" data-location-unverified-status>
                        Physical title location is unknown. It is not assumed to be at the dealership.
                      </span>
                    ) : null}
                    {isCurrentLocationRecord && openLocationException ? (
                      <span className="block text-[11px] text-amber-700" data-open-location-exception>
                        Open exception: {openLocationException.description} Confirming the physical location resolves this exception.
                      </span>
                    ) : null}
                    {!isCurrentLocationRecord ? (
                      <span className="block text-[11px] text-slate-500">
                        This is the location recorded on this historical transaction. Current verification is shown on the latest transaction.
                      </span>
                    ) : null}
                  </Field>
                  <Field label="Current custodian">
                    {current.custodian && current.custodian !== "—" ? current.custodian : "Not recorded"}
                    {formatCustodyDetails(current.custodianDetails) ? (
                      <span className="block text-[11px] text-slate-500">{formatCustodyDetails(current.custodianDetails)}</span>
                    ) : null}
                  </Field>
                  <Field label="Previous location">{previousPlaceLabel(previousLocationRaw)}</Field>
                  <Field label="Previous custodian">{previousPersonLabel(previousCustodianRaw)}</Field>
                </dl>
                {openLocationException && isCurrentLocationRecord ? (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" data-location-exception-help>
                    An open Unknown Title Location exception is linked to this vehicle. Resolve the location and confirm it to close the exception.
                  </p>
                ) : null}
                {canEdit && isCurrentLocationRecord ? (
                  <div className="space-y-1.5">
                    <TitleLocationResolver
                      key={`${current.id}-${current.physicalLocation}-${current.custodian}-${currentLocationVerified ? "verified" : "unverified"}`}
                      vehicleId={vehicleId}
                      transactionId={current.id}
                      currentLocation={current.physicalLocation}
                      currentLocationType={current.physicalLocationType}
                      currentLocationDetails={current.physicalLocationDetails}
                      currentCustodian={current.custodian}
                      currentVerified={currentLocationVerified}
                      originalTitleReceived={current.originalTitleReceived}
                      currentVerificationAttachmentId={current.physicalLocationVerificationAttachmentId}
                      unresolvedException={openLocationException ? { id: openLocationException.id, description: openLocationException.description } : null}
                      canEdit={canEdit}
                    />
                    <p className="text-xs text-slate-600">
                      Location, custody and verification change together in this form and are saved to history.{" "}
                      <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => goToAdvanced("mv-location")}>
                        Advanced movement options →
                      </button>
                    </p>
                  </div>
                ) : null}

                <section>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Title movement, handoff and receipt history</h4>
                  {current.movements.length === 0 ? (
                    <p className="mt-2 rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">
                      No physical movements are linked to this transaction yet. The current physical location is {hasRecordedLocation ? formatCustodyLocation(current.physicalLocation, current.physicalLocationType, current.physicalLocationDetails) : "not recorded"}.
                    </p>
                  ) : (
                    <ol className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                      {current.movements.map((movement) => (
                        <li key={movement.id} className="px-3 py-2.5" data-title-movement={movement.id}>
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
                          {movement.verificationStatus ? (
                            <p className="mt-0.5 text-slate-600">
                              Verification: {TITLE_LOCATION_VERIFICATION_LABELS[movement.verificationStatus]}
                              {movement.verifiedAt ? ` on ${formatDate(movement.verifiedAt)}` : ""}
                              {movement.verifiedByName ? ` by ${movement.verifiedByName}` : ""}
                            </p>
                          ) : null}
                          {movement.trackingNumber ? <p className="mt-0.5 text-slate-600">Tracking: {movement.trackingNumber}</p> : null}
                          {movement.deliveryMethod || movement.recipientName ? (
                            <p className="mt-0.5 text-slate-600">
                              {movement.deliveryMethod ? `Delivery method: ${movement.deliveryMethod}` : ""}
                              {movement.deliveryMethod && movement.recipientName ? " · " : ""}
                              {movement.recipientName ? `Recipient: ${movement.recipientName}` : ""}
                            </p>
                          ) : null}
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
                </section>
              </div>

              <div id="transaction-tab-activity" role="tabpanel" aria-labelledby="transaction-tab-button-activity" hidden={tab !== "activity"} className="mt-3">
                {activity.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-500">No activity is linked to this transaction yet.</p>
                ) : (
                  <ol className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                    {activity.map((item) => (
                      <li key={item.id} className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-semibold text-slate-900">{activityLabel(item.label)}</span>
                          <span className="text-[11px] text-slate-500">{formatDateTime(item.at)}</span>
                          {item.actor ? <span className="text-[11px] text-slate-500">· {item.actor}</span> : null}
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
            </div>
          </article>
        </div>
      </div>
    </>
  );
}
