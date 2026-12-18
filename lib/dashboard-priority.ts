import { query } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { TITLE_PROCESSING_STATUSES, TITLE_STATUSES, TITLE_TRANSACTION_CATEGORIES } from "./constants";
import { businessDateIso } from "./timezone";
import type { DeadlineRecord } from "./title-deadlines";
import { recommendNextAction } from "./next-action-engine";

/*
 * Central dashboard priority service.
 * All dashboard work items and title-operation counts come from this module.
 * It is read-only and uses the existing title records, exceptions, document
 * rules, BMV submissions and customer title deadline records.
 */

export type WorkBucket = "urgent" | "awaiting" | "follow_up" | "exception";

export type DashboardWorkItem = {
  id: string;
  source: "title" | "deadline";
  bucket: WorkBucket;
  priorityRank: number;
  priorityLabel: "Critical" | "High" | "Medium" | "Routine";
  issue: string;
  vehicleId: string;
  vehicleLabel: string;
  vinMasked: string;
  transactionType: string;
  status: string;
  assignedEmployee: string;
  assignedEmployeeId: string | null;
  dealership: string;
  issueType: string;
  nextAction: string;
  dueDate: string | null;
  dueKind: "internal" | "follow_up" | "customer" | null;
  href: string;
};

export type OverviewCard = {
  key: string;
  label: string;
  count: number;
  href: string;
  tone: "slate" | "blue" | "yellow" | "red" | "green";
};

export type DashboardTitleRow = {
  id: string;
  vehicle_id: string;
  vin: string;
  vehicle_label: string | null;
  vehicle_created_at: string;
  processing_status: string;
  title_transaction_type: string | null;
  assigned_employee_id: string | null;
  assigned_employee_name: string | null;
  dealership: string | null;
  next_required_action: string | null;
  action_due_date: string | null;
  follow_up_date: string | null;
  waiting_on: string | null;
  waiting_reason: string | null;
  status_entered_at: string;
  physical_location: string | null;
  physical_location_verified: boolean;
  open_exceptions: number;
  urgent_exceptions: boolean;
  has_rejected_submission: boolean;
  missing_earning: boolean;
  missing_document: boolean;
  missing_document_names: string[];
  latest_transaction_id: string | null;
  next_action_override: string | null;
  next_action_override_reason: string | null;
  open_exception_description: string | null;
  open_exception_type: string | null;
  insurance_detail_id: string | null;
  insurance_stage: string | null;
  insurance_claim_number: string | null;
  insurance_settlement_status: string | null;
  insurance_original_title_status: string | null;
  insurance_disposition: string | null;
  insurance_follow_up_date: string | null;
  insurance_next_required_action: string | null;
  insurance_title_transaction_id: string | null;
  insurance_physical_title_location: string | null;
};

export type RecentTitleEarning = {
  id: string;
  vehicle_id: string;
  vehicle_label: string;
  vin: string;
  transaction_type: string | null;
  submission_date: string;
  amount: number;
  paid_amount: number;
  earnings_status: string;
  payment_status: "paid" | "partially_paid" | "unpaid" | "reversed";
};

export type DashboardPriorityResult = {
  workItems: DashboardWorkItem[];
  workCounts: Record<WorkBucket, number>;
  overview: { primary: OverviewCard[]; secondary: OverviewCard[] };
};

const COMPLETED = new Set(["completed", "filed_stored"]);

const PROCESSING_GROUP = [
  "total_loss_reported",
  "insurance_claim_opened",
  "settlement_pending",
  "settlement_approved",
  "disposition_confirmed",
  "title_documents_requested",
  "awaiting_original_title",
  "title_received",
  "awaiting_documents",
  "ready_for_processing",
  "in_progress",
  "final_disposition_recorded",
];
const SUBMITTED_GROUP = ["submitted_to_bmv", "bmv_pending", "bmv_approved"];
const AWAITING_RETURN_GROUP = ["awaiting_return", "returned_to_dealership", "ready_for_filing", "filed_stored"];

export function maskVin(vin: string): string {
  const clean = String(vin ?? "").trim();
  if (clean.length <= 4) return clean;
  return `${"•".repeat(Math.min(8, clean.length - 4))}${clean.slice(-4)}`;
}

function processingLabel(status: string): string {
  return TITLE_PROCESSING_STATUSES.label(status) || TITLE_STATUSES.label(status) || status;
}

function transactionTypeLabel(value: string | null): string {
  if (!value) return "Title transaction";
  return TITLE_TRANSACTION_CATEGORIES.label(value) || value;
}

export function mapDeadlineRecord(record: DeadlineRecord): DashboardWorkItem | null {
  if (record.isCompleted) return null;
  const priority = record.priority;
  if (!["overdue", "missing_tag", "urgent", "due_soon"].includes(priority)) return null;
  const critical = priority === "overdue" || priority === "missing_tag" || priority === "urgent";
  const dueDate = record.target_completion_date || record.tag_expiration_date || null;
  return {
    id: `deadline-${record.id}`,
    source: "deadline",
    bucket: critical ? "urgent" : "awaiting",
    priorityRank: priority === "overdue" || priority === "missing_tag" ? 100 : priority === "urgent" ? 92 : 46,
    priorityLabel: critical ? "Critical" : "Medium",
    issue:
      priority === "overdue" || priority === "missing_tag"
        ? "Customer title target overdue"
        : priority === "urgent"
          ? "Customer title target urgent"
          : "Customer title target due soon",
    vehicleId: record.vehicle_id,
    vehicleLabel: record.vehicle_label || "Vehicle",
    vinMasked: maskVin(record.vin),
    transactionType: "Customer title transfer",
    status: record.isWaitingOnCustomer ? "Waiting on customer" : record.priorityLabel,
    assignedEmployee: record.assigned_employee_name || "Unassigned",
    assignedEmployeeId: record.assigned_employee_id,
    dealership: record.dealership_location_name_snapshot || "Unassigned",
    issueType: priority === "overdue" || priority === "missing_tag" ? "Customer deadline overdue" : priority === "urgent" ? "Customer deadline urgent" : "Customer deadline due soon",
    nextAction:
      priority === "due_soon" || priority === "urgent"
        ? "Complete the customer title transfer before the target date"
        : "Review the overdue customer title transfer target",
    dueDate,
    dueKind: "customer",
    href: `/transfers/${record.id}#deadline`,
  };
}

function deadlineDaysLabel(dueDate: string | null, today: string): string {
  if (!dueDate) return "";
  const diff = Math.round((Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (diff < 0) return `${Math.abs(diff)} day${Math.abs(diff) === 1 ? "" : "s"} overdue`;
  if (diff === 0) return "Due today";
  return `${diff} day${diff === 1 ? "" : "s"} left`;
}

export function formatWorkDue(item: DashboardWorkItem, today: string): string {
  if (!item.dueDate) return "";
  const prefix =
    item.dueKind === "customer"
      ? "Customer target"
      : item.dueKind === "follow_up"
        ? "Follow up"
        : "Internal target";
  return `${prefix}: ${deadlineDaysLabel(item.dueDate, today)}`;
}

type Candidate = Omit<
  DashboardWorkItem,
  | "id"
  | "source"
  | "vehicleId"
  | "vehicleLabel"
  | "vinMasked"
  | "transactionType"
  | "status"
  | "assignedEmployee"
  | "assignedEmployeeId"
  | "dealership"
  | "issueType"
  | "href"
>;

export function buildDashboardPriority(params: {
  rows: DashboardTitleRow[];
  deadlines?: DeadlineRecord[];
  today?: string;
  now?: Date;
  overdueDays: number;
  onlyAssignedTo?: string | null;
}): DashboardPriorityResult {
  const today = params.today ?? businessDateIso();
  const nowMs = (params.now ?? new Date()).getTime();
  const rows = params.rows;
  const completed = (row: DashboardTitleRow) => COMPLETED.has(row.processing_status);
  const unknownLocation = (row: DashboardTitleRow) => {
    const location = String(row.physical_location ?? "").trim();
    return !location || location === "Unknown / Needs Verification" || row.physical_location_verified === false;
  };
  const missingDocument = (row: DashboardTitleRow) => row.missing_document || row.processing_status === "awaiting_documents";
  const overdueTitle = (row: DashboardTitleRow) => {
    if (completed(row)) return false;
    const entered = new Date(row.status_entered_at).getTime();
    return Number.isFinite(entered) && (nowMs - entered) / 86_400_000 >= params.overdueDays;
  };

  const primary: OverviewCard[] = [
    {
      key: "new",
      label: "New Titles",
      count: rows.filter((row) => nowMs - new Date(row.vehicle_created_at).getTime() <= 7 * 86_400_000).length,
      href: "/vehicles?newTitles=1",
      tone: "blue",
    },
    {
      key: "processing",
      label: "Processing",
      count: rows.filter((row) => PROCESSING_GROUP.includes(row.processing_status)).length,
      href: "/vehicles?processingGroup=processing",
      tone: "yellow",
    },
    {
      key: "ready_for_bmv",
      label: "Ready for BMV",
      count: rows.filter((row) => row.processing_status === "ready_for_bmv").length,
      href: "/vehicles?processingStatus=ready_for_bmv",
      tone: "blue",
    },
    {
      key: "submitted_to_bmv",
      label: "Submitted",
      count: rows.filter((row) => SUBMITTED_GROUP.includes(row.processing_status)).length,
      href: "/vehicles?processingGroup=submitted_to_bmv",
      tone: "blue",
    },
    {
      key: "awaiting_return",
      label: "Awaiting Return",
      count: rows.filter((row) => AWAITING_RETURN_GROUP.includes(row.processing_status)).length,
      href: "/vehicles?processingGroup=awaiting_return",
      tone: "yellow",
    },
    {
      key: "exceptions",
      label: "Exceptions",
      count: rows.filter((row) => row.open_exceptions > 0).length,
      href: "/vehicles?exception=1",
      tone: "red",
    },
  ];

  const secondary: OverviewCard[] = [
    {
      key: "unknown_location",
      label: "Unknown Physical Location",
      count: rows.filter(unknownLocation).length,
      href: "/vehicles?unverifiedLocation=1",
      tone: "yellow",
    },
    {
      key: "missing_documents",
      label: "Missing Documents",
      count: rows.filter(missingDocument).length,
      href: "/vehicles?missingDocuments=1",
      tone: "yellow",
    },
    {
      key: "overdue",
      label: "Overdue Titles",
      count: rows.filter(overdueTitle).length,
      href: "/vehicles?aging=overdue",
      tone: "red",
    },
    {
      key: "missing_earnings",
      label: "Missing Earnings",
      count: rows.filter((row) => row.missing_earning).length,
      href: "/vehicles?missingEarnings=1",
      tone: "blue",
    },
  ];

  const workItems: DashboardWorkItem[] = [];

  for (const row of rows) {
    if (params.onlyAssignedTo && row.assigned_employee_id !== params.onlyAssignedTo) continue;
    const isCompleted = completed(row);
    const isInsuranceRow = Boolean(row.insurance_detail_id) || row.title_transaction_type === "insurance_total_loss";
    const engine = recommendNextAction({
      titleTransactionType: row.title_transaction_type,
      processingStatus: row.insurance_stage || row.processing_status,
      waitingOn: row.waiting_on,
      waitingReason: row.waiting_reason,
      missingDocuments: row.missing_document_names,
      exceptions: row.open_exception_description
        ? [{ status: "open", exception_type: row.open_exception_type, description: row.open_exception_description }]
        : [],
      hasRejectedBmv: row.has_rejected_submission,
      titleLocation: row.insurance_physical_title_location || row.physical_location,
      locationVerified: row.insurance_physical_title_location
        ? !/unknown|needs verification/i.test(row.insurance_physical_title_location)
        : row.physical_location_verified,
      assignedEmployeeId: row.assigned_employee_id,
      followUpDate: row.insurance_follow_up_date || row.follow_up_date,
      actionDueDate: row.action_due_date,
      overrideAction: row.next_action_override,
      overrideReason: row.next_action_override_reason,
      insurance: isInsuranceRow
        ? {
            stage: row.insurance_stage,
            settlementStatus: row.insurance_settlement_status,
            originalTitleStatus: row.insurance_original_title_status,
            vehicleDisposition: row.insurance_disposition,
            nextRequiredAction: null,
            followUpDate: row.insurance_follow_up_date,
            titleLocation: row.insurance_physical_title_location,
            missingDocuments: row.missing_document_names,
          }
        : null,
    });
    const candidateNextAction = engine.action === "No further action" ? "Review the title record and confirm the next step" : engine.action;
    const candidates: Candidate[] = [];
    const add = (candidate: Candidate) => candidates.push(candidate);

    if (row.open_exceptions > 0) {
      add({
        bucket: row.urgent_exceptions ? "urgent" : "exception",
        priorityRank: row.urgent_exceptions ? 96 : 75,
        priorityLabel: row.urgent_exceptions ? "Critical" : "High",
        issue: row.urgent_exceptions ? "Urgent exception" : "Unresolved exception",
        nextAction: row.open_exception_type === "title_location_unknown" ? "Verify physical title location" : candidateNextAction,
        dueDate: null,
        dueKind: null,
      });
    }
    if (row.has_rejected_submission) {
      add({
        bucket: "urgent",
        priorityRank: 90,
        priorityLabel: "Critical",
        issue: row.insurance_stage === "bmv_rejected" ? "Insurance claim BMV rejection" : "BMV rejection",
        nextAction: "Correct BMV rejection",
        dueDate: null,
        dueKind: null,
      });
    }
    if (missingDocument(row)) {
      add({
        bucket: "awaiting",
        priorityRank: 80,
        priorityLabel: "High",
        issue: "Missing documents",
        nextAction: candidateNextAction,
        dueDate: row.action_due_date,
        dueKind: row.action_due_date ? "internal" : null,
      });
    }
    if (unknownLocation(row) && !isCompleted) {
      add({
        bucket: "awaiting",
        priorityRank: 70,
        priorityLabel: "High",
        issue: "Unverified physical location",
        nextAction: "Verify physical title location",
        dueDate: null,
        dueKind: null,
      });
    }
    if (row.missing_earning) {
      add({
        bucket: "exception",
        priorityRank: 68,
        priorityLabel: "High",
        issue: "Missing qualifying earning",
        nextAction: "Review the qualifying BMV submission and missing earning",
        dueDate: null,
        dueKind: null,
      });
    }
    if (!isCompleted && row.follow_up_date && row.follow_up_date < today) {
      add({
        bucket: "follow_up",
        priorityRank: 60,
        priorityLabel: "Medium",
        issue: isInsuranceRow ? "Insurance claim follow-up overdue" : "Overdue follow-up",
        nextAction: candidateNextAction,
        dueDate: row.follow_up_date,
        dueKind: "follow_up",
      });
    } else if (!isCompleted && row.follow_up_date && row.follow_up_date <= today) {
      add({
        bucket: "follow_up",
        priorityRank: 45,
        priorityLabel: "Medium",
        issue: isInsuranceRow ? "Insurance claim follow-up due today" : "Follow-up due today",
        nextAction: candidateNextAction,
        dueDate: row.follow_up_date,
        dueKind: "follow_up",
      });
    }
    // Do not flag external waiting periods as employee failures.
    if (!isCompleted && !row.waiting_on && row.action_due_date && row.action_due_date < today) {
      add({
        bucket: "follow_up",
        priorityRank: 58,
        priorityLabel: "Medium",
        issue: "Internal target overdue",
        nextAction: candidateNextAction,
        dueDate: row.action_due_date,
        dueKind: "internal",
      });
    }
    if (!isCompleted && row.processing_status === "ready_for_bmv") {
      add({
        bucket: "awaiting",
        priorityRank: 50,
        priorityLabel: "Medium",
        issue: "Ready for BMV",
        nextAction: "Submit title to BMV",
        dueDate: row.action_due_date,
        dueKind: row.action_due_date ? "internal" : null,
      });
    } else if (!isCompleted && !row.waiting_on && row.action_due_date && row.action_due_date >= today) {
      const soon = row.action_due_date <= addDaysIso(today, 7);
      if (soon) {
        add({
          bucket: "awaiting",
          priorityRank: 44,
          priorityLabel: "Medium",
          issue: "Upcoming internal target",
          nextAction: candidateNextAction,
          dueDate: row.action_due_date,
          dueKind: "internal",
        });
      }
    }
    if (!isCompleted && row.processing_status === "awaiting_original_title") {
      add({
        bucket: "awaiting",
        priorityRank: 40,
        priorityLabel: "Routine",
        issue: isInsuranceRow ? "Insurance awaiting original title" : "Awaiting original title",
        nextAction: isInsuranceRow ? candidateNextAction : "Obtain original title",
        dueDate: row.action_due_date,
        dueKind: row.action_due_date ? "internal" : null,
      });
    } else if (!isCompleted && !row.waiting_on && ["title_received", "awaiting_documents", "ready_for_processing", "in_progress"].includes(row.processing_status)) {
      add({
        bucket: "awaiting",
        priorityRank: 30,
        priorityLabel: "Routine",
        issue: "Title requires processing",
        nextAction: candidateNextAction,
        dueDate: row.action_due_date,
        dueKind: row.action_due_date ? "internal" : null,
      });
    }

    if (isInsuranceRow && !isCompleted) {
      const insuranceException =
        row.insurance_stage === "exception_needs_attention" ||
        row.insurance_stage === "bmv_rejected" ||
        row.urgent_exceptions ||
        Boolean(row.insurance_follow_up_date && row.insurance_follow_up_date < today);
      if (insuranceException) {
        add({
          bucket: row.urgent_exceptions || row.insurance_stage === "bmv_rejected" ? "urgent" : "exception",
          priorityRank: row.urgent_exceptions || row.insurance_stage === "bmv_rejected" ? 88 : 72,
          priorityLabel: row.urgent_exceptions || row.insurance_stage === "bmv_rejected" ? "Critical" : "High",
          issue: "Insurance claim exception",
          nextAction: candidateNextAction,
          dueDate: row.insurance_follow_up_date || row.action_due_date,
          dueKind: row.insurance_follow_up_date ? "follow_up" : row.action_due_date ? "internal" : null,
        });
      }
    }

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => b.priorityRank - a.priorityRank);
    const best = candidates[0];
    const transactionId = row.insurance_title_transaction_id || row.latest_transaction_id;
    workItems.push({
      ...best,
      id: `title-${row.id}`,
      source: "title",
      vehicleId: row.vehicle_id,
      vehicleLabel: row.vehicle_label || row.vin || "Vehicle",
      vinMasked: maskVin(row.vin),
      transactionType: isInsuranceRow ? "Insurance Total Loss" : transactionTypeLabel(row.title_transaction_type),
      status: row.insurance_stage ? processingLabel(row.insurance_stage) : processingLabel(row.processing_status),
      assignedEmployee: row.assigned_employee_name || "Unassigned",
      assignedEmployeeId: row.assigned_employee_id,
      dealership: row.dealership || "Unassigned",
      issueType: best.issue,
      href: transactionId
        ? `/vehicles/${row.vehicle_id}?tab=title-transactions&tx=${transactionId}#title-transaction-workspaces`
        : `/vehicles/${row.vehicle_id}?tab=title-transactions#title-operations`,
    });
  }

  for (const record of params.deadlines ?? []) {
    if (params.onlyAssignedTo && record.assigned_employee_id !== params.onlyAssignedTo) continue;
    const item = mapDeadlineRecord(record);
    if (item) workItems.push(item);
  }

  workItems.sort((a, b) => {
    if (b.priorityRank !== a.priorityRank) return b.priorityRank - a.priorityRank;
    const dueA = a.dueDate || "9999-12-31";
    const dueB = b.dueDate || "9999-12-31";
    if (dueA !== dueB) return dueA.localeCompare(dueB);
    return a.vehicleLabel.localeCompare(b.vehicleLabel);
  });

  const workCounts: Record<WorkBucket, number> = {
    urgent: workItems.filter((item) => item.bucket === "urgent").length,
    awaiting: workItems.filter((item) => item.bucket === "awaiting").length,
    follow_up: workItems.filter((item) => item.bucket === "follow_up").length,
    exception: workItems.filter((item) => item.bucket === "exception").length,
  };

  return { workItems, workCounts, overview: { primary, secondary } };
}

function addDaysIso(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export async function getDashboardTitleRows(scope: LocationScope = { mode: "all" }): Promise<DashboardTitleRow[]> {
  const scoped = locationScopeClause("v.dealership_location_id", scope, 1);
  const rows = await query<Record<string, unknown>>(
    `SELECT tr.id, tr.vehicle_id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            v.created_at AS vehicle_created_at, tr.processing_status, tr.title_transaction_type,
            tr.assigned_employee_id, COALESCE(u.name, '') AS assigned_employee_name,
            COALESCE(l.name, v.dealership_location, 'Unassigned') AS dealership,
            tr.next_required_action, tr.action_due_date::text AS action_due_date,
            tr.follow_up_date::text AS follow_up_date, tr.waiting_on, tr.waiting_reason,
            tr.next_action_override, tr.next_action_override_reason,
            tr.status_entered_at, tr.physical_location, tr.physical_location_verified,
            (SELECT t.id FROM title_transactions t
              WHERE t.vehicle_id = v.id AND t.deleted_at IS NULL
              ORDER BY t.created_at DESC, t.id DESC LIMIT 1) AS latest_transaction_id,
            (SELECT x.exception_type FROM title_exceptions x
              WHERE x.vehicle_id = v.id AND x.status = 'open'
              ORDER BY CASE x.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, x.opened_at DESC LIMIT 1) AS open_exception_type,
            (SELECT x.description FROM title_exceptions x
              WHERE x.vehicle_id = v.id AND x.status = 'open'
              ORDER BY CASE x.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, x.opened_at DESC LIMIT 1) AS open_exception_description,
            i.id AS insurance_detail_id, i.stage AS insurance_stage, i.claim_number AS insurance_claim_number,
            i.settlement_status AS insurance_settlement_status, i.original_title_status AS insurance_original_title_status,
            i.vehicle_disposition AS insurance_disposition, i.follow_up_date::text AS insurance_follow_up_date,
            i.next_required_action AS insurance_next_required_action, i.title_transaction_id AS insurance_title_transaction_id,
            i.physical_title_location AS insurance_physical_title_location,
            COALESCE((
              SELECT array_agg(DISTINCT r.name) FROM title_document_requirements r
               WHERE r.active = true
                 AND (r.state_code = COALESCE(tr.title_state, '') OR r.state_code IN ('ALL','*'))
                 AND (r.transaction_type IS NULL OR r.transaction_type = tr.title_transaction_type)
                 AND NOT EXISTS (SELECT 1 FROM title_document_overrides o WHERE o.vehicle_id = v.id AND o.requirement_id = r.id)
                 AND NOT EXISTS (
                   SELECT 1 FROM attachments a
                    WHERE a.deleted_at IS NULL
                      AND ((a.entity_type = 'vehicle' AND a.entity_id = v.id)
                        OR (a.entity_type = 'title_transaction' AND a.entity_id IN (SELECT id FROM title_transactions WHERE vehicle_id = v.id AND deleted_at IS NULL)))
                      AND a.original_filename ILIKE '%' || r.name || '%'
                 )
            ), ARRAY[]::text[]) AS missing_document_names,
            (SELECT COUNT(*)::int FROM title_exceptions x WHERE x.vehicle_id = v.id AND x.status = 'open') AS open_exceptions,
            EXISTS (SELECT 1 FROM title_exceptions x WHERE x.vehicle_id = v.id AND x.status = 'open' AND x.priority IN ('urgent','high')) AS urgent_exceptions,
            (tr.processing_status = 'bmv_rejected' OR EXISTS (
               SELECT 1 FROM title_bmv_submissions s WHERE s.vehicle_id = v.id AND s.bmv_status = 'rejected'
             )) AS has_rejected_submission,
            EXISTS (
              SELECT 1 FROM title_bmv_submissions s
                LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
               WHERE s.vehicle_id = v.id AND s.status = 'qualifying' AND e.id IS NULL
            ) AS missing_earning,
            EXISTS (
              SELECT 1 FROM title_document_requirements r
               WHERE r.active = true
                 AND (r.state_code = COALESCE(tr.title_state, '') OR r.state_code IN ('ALL','*'))
                 AND (r.transaction_type IS NULL OR r.transaction_type = tr.title_transaction_type)
                 AND NOT EXISTS (SELECT 1 FROM title_document_overrides o WHERE o.vehicle_id = v.id AND o.requirement_id = r.id)
                 AND NOT EXISTS (
                   SELECT 1 FROM attachments a
                    WHERE a.deleted_at IS NULL AND a.entity_type = 'vehicle' AND a.entity_id = v.id
                      AND a.original_filename ILIKE '%' || r.name || '%'
                 )
            ) AS missing_document
       FROM title_records tr
       JOIN vehicles v ON v.id = tr.vehicle_id
       LEFT JOIN users u ON u.id = tr.assigned_employee_id
       LEFT JOIN locations l ON l.id = v.dealership_location_id
       LEFT JOIN LATERAL (
         SELECT i.id, i.stage, i.claim_number, i.settlement_status, i.original_title_status,
                i.vehicle_disposition, i.follow_up_date, i.next_required_action, i.title_transaction_id,
                i.physical_title_location
           FROM insurance_total_loss_details i
          WHERE i.vehicle_id = v.id ORDER BY i.created_at DESC LIMIT 1
       ) i ON true
      WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL AND ${scoped.sql}`,
    scoped.params,
  );

  return rows.map((row) => ({
    id: String(row.id),
    vehicle_id: String(row.vehicle_id),
    vin: String(row.vin ?? ""),
    vehicle_label: row.vehicle_label ? String(row.vehicle_label) : null,
    vehicle_created_at: new Date(String(row.vehicle_created_at)).toISOString(),
    processing_status: String(row.processing_status ?? "awaiting_original_title"),
    title_transaction_type: row.title_transaction_type ? String(row.title_transaction_type) : null,
    assigned_employee_id: row.assigned_employee_id ? String(row.assigned_employee_id) : null,
    assigned_employee_name: row.assigned_employee_name ? String(row.assigned_employee_name) : null,
    dealership: row.dealership ? String(row.dealership) : null,
    next_required_action: row.next_required_action ? String(row.next_required_action) : null,
    action_due_date: row.action_due_date ? String(row.action_due_date) : null,
    follow_up_date: row.follow_up_date ? String(row.follow_up_date) : null,
    waiting_on: row.waiting_on ? String(row.waiting_on) : null,
    waiting_reason: row.waiting_reason ? String(row.waiting_reason) : null,
    status_entered_at: new Date(String(row.status_entered_at)).toISOString(),
    physical_location: row.physical_location ? String(row.physical_location) : null,
    physical_location_verified: Boolean(row.physical_location_verified),
    open_exceptions: Number(row.open_exceptions ?? 0),
    urgent_exceptions: Boolean(row.urgent_exceptions),
    has_rejected_submission: Boolean(row.has_rejected_submission),
    missing_earning: Boolean(row.missing_earning),
    missing_document: Boolean(row.missing_document),
    missing_document_names: Array.isArray(row.missing_document_names) ? row.missing_document_names.map((name) => String(name)) : [],
    latest_transaction_id: row.latest_transaction_id ? String(row.latest_transaction_id) : null,
    next_action_override: row.next_action_override ? String(row.next_action_override) : null,
    next_action_override_reason: row.next_action_override_reason ? String(row.next_action_override_reason) : null,
    open_exception_description: row.open_exception_description ? String(row.open_exception_description) : null,
    open_exception_type: row.open_exception_type ? String(row.open_exception_type) : null,
    insurance_detail_id: row.insurance_detail_id ? String(row.insurance_detail_id) : null,
    insurance_stage: row.insurance_stage ? String(row.insurance_stage) : null,
    insurance_claim_number: row.insurance_claim_number ? String(row.insurance_claim_number) : null,
    insurance_settlement_status: row.insurance_settlement_status ? String(row.insurance_settlement_status) : null,
    insurance_original_title_status: row.insurance_original_title_status ? String(row.insurance_original_title_status) : null,
    insurance_disposition: row.insurance_disposition ? String(row.insurance_disposition) : null,
    insurance_follow_up_date: row.insurance_follow_up_date ? String(row.insurance_follow_up_date) : null,
    insurance_next_required_action: row.insurance_next_required_action ? String(row.insurance_next_required_action) : null,
    insurance_title_transaction_id: row.insurance_title_transaction_id ? String(row.insurance_title_transaction_id) : null,
    insurance_physical_title_location: row.insurance_physical_title_location ? String(row.insurance_physical_title_location) : null,
  }));
}

export async function listRecentTitleEarnings(
  userId: string,
  scope: LocationScope = { mode: "all" },
  limit = 5,
): Promise<RecentTitleEarning[]> {
  const scoped = locationScopeClause("COALESCE(e.dealership_location_id, v.dealership_location_id)", scope, 2);
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 20);
  const rows = await query<Record<string, unknown>>(
    `SELECT e.id, e.vehicle_id, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin,
            COALESCE(e.title_transaction_type, s.title_transaction_type) AS transaction_type,
            e.submission_date::text AS submission_date,
            (e.amount + COALESCE(e.adjustment_total, 0)) AS amount,
            COALESCE(SUM(pa.amount) FILTER (WHERE pa.voided_at IS NULL), 0) AS paid_amount,
            e.status AS earnings_status
       FROM employee_title_earnings e
       JOIN vehicles v ON v.id = e.vehicle_id
       LEFT JOIN title_bmv_submissions s ON s.id = e.submission_id
       LEFT JOIN payment_allocations pa ON pa.earning_id = e.id
      WHERE e.user_id = $1 AND ${scoped.sql}
      GROUP BY e.id, v.id, v.year, v.make, v.model, v.vin, s.title_transaction_type
      ORDER BY e.submission_date DESC, e.created_at DESC
      LIMIT ${safeLimit}`,
    [userId, ...scoped.params],
  );
  return rows.map((row) => {
    const amount = Number(row.amount ?? 0);
    const paid = Number(row.paid_amount ?? 0);
    const reversed = String(row.earnings_status ?? "") !== "active";
    const paymentStatus: RecentTitleEarning["payment_status"] = reversed
      ? "reversed"
      : amount > 0 && paid >= amount
        ? "paid"
        : paid > 0
          ? "partially_paid"
          : "unpaid";
    return {
      id: String(row.id),
      vehicle_id: String(row.vehicle_id),
      vehicle_label: row.vehicle_label ? String(row.vehicle_label) : "Vehicle",
      vin: String(row.vin ?? ""),
      transaction_type: row.transaction_type ? String(row.transaction_type) : null,
      submission_date: String(row.submission_date),
      amount,
      paid_amount: paid,
      earnings_status: String(row.earnings_status ?? "active"),
      payment_status: paymentStatus,
    };
  });
}
