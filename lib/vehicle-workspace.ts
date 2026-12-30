import {
  BMV_SUBMISSION_STATUSES,
  INSURANCE_SETTLEMENT_STATUSES,
  INSURANCE_VEHICLE_DISPOSITIONS,
  TITLE_BRAND_VALUES,
  TITLE_BRAND_VERIFICATION_STATUSES,
  TITLE_PROCESSING_STATUSES,
  TITLE_TRANSACTION_CATEGORIES,
  TITLE_TRANSACTION_TYPES,
} from "./constants";
import type { InsuranceDetail } from "./insurance";
import type { TitleTransaction } from "./titles";
import type { TitleOperationsBundle } from "./title-operations";
import { isMissingCustodyLocation, titleLocationVerificationStatus, type TitleLocationVerificationStatus } from "./title-custody";
import { recommendNextAction } from "./next-action-engine";

export type WorkspaceEarningRow = {
  submission_id: string;
  title_transaction_id: string;
  submission_date?: string;
  submitted_by_name?: string | null;
  title_transaction_type?: string | null;
  amount?: number | string | null;
  adjustment_total?: number | string | null;
  adjustment_count?: number;
  pay_per_title?: number | string | null;
  earnings_id?: string | null;
  earnings_status?: string | null;
  earnings_user_name?: string | null;
  week_start?: string | null;
  week_end?: string | null;
  paid_amount?: number | string | null;
  earning_paid_amount?: number | string | null;
  review_flagged_at?: string | null;
  review_flag_reason?: string | null;
};

export type WorkspaceDeadline = {
  id: string;
  target_completion_date: string | null;
  priorityLabel?: string;
  priority?: string;
};

export type WorkspaceMovement = {
  id: string;
  previousLocation: string;
  newLocation: string;
  locationType: string | null;
  previousCustodian: string;
  newCustodian: string;
  custodianType: string | null;
  custodian: string;
  movedAt: string;
  reason: string;
  notes: string | null;
  releasedBy: string | null;
  receivedBy: string | null;
  recordingEmployee: string | null;
  handoffRequired: boolean;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  attachmentId: string | null;
  attachmentFilename: string | null;
  transactionId: string | null;
  verificationStatus: TitleLocationVerificationStatus | null;
  verifiedAt: string | null;
  verifiedByName: string | null;
  trackingNumber: string | null;
  deliveryMethod: string | null;
  recipientName: string | null;
};

export type WorkspaceInsurance = {
  id: string;
  titleTransactionId: string | null;
  insuranceCompany: string;
  adjusterName: string | null;
  adjusterPhone: string | null;
  adjusterEmail: string | null;
  claimNumber: string | null;
  policyholderName: string | null;
  policyholderPhone: string | null;
  policyholderEmail: string | null;
  policyholderAddress: string | null;
  dateOfLoss: string | null;
  dateDeclaredTotalLoss: string | null;
  settlementStatus: string;
  settlementStatusLabel: string;
  settlementAmount: number | null;
  settlementApprovalDate: string | null;
  vehicleDisposition: string | null;
  dispositionLabel: string | null;
  ownerRetainsVehicle: boolean | null;
  insurerAcquiresVehicle: boolean | null;
  originalTitleStatus: string | null;
  currentTitleHolder: string | null;
  assignedEmployeeId: string | null;
  assignedEmployeeName: string | null;
  physicalVehicleLocation: string | null;
  physicalTitleLocation: string | null;
  nextRequiredAction: string | null;
  followUpDate: string | null;
  notes: string | null;
  stage: string;
  stageLabel: string;
  stateRule: Record<string, unknown> | null;
  stateChecklist: Array<{ documentType: string; label: string; uploaded: boolean }>;
  documentsComplete: boolean;
  brands: Array<{ id: string; brand: string; brandLabel: string; issuingState: string | null; verificationLabel: string; notes: string | null }>;
  bmvSubmissionCount: number;
  updatedAt: string | null;
};

export type VehicleWorkspaceTransaction = {
  id: string;
  shortId: string;
  transactionType: string;
  categoryLabel: string;
  date: string;
  state: string | null;
  dealership: string;
  party: string;
  partyType: string | null;
  customerId: string | null;
  assignedEmployee: string;
  assignedEmployeeId: string | null;
  responsibleEmployee: string;
  status: string;
  /** Clear user-facing status mapped from the existing internal status. */
  displayStatus: string;
  /** Internal workflow value used by the transaction update control. */
  workflowStatus: string;
  processingStatusInternal: string | null;
  nextRequiredAction: string | null;
  completedAt: string | null;
  needsAttention: boolean;
  statusTone: "slate" | "blue" | "green" | "yellow" | "red" | "purple";
  currentStage: string;
  currentStageLabel: string;
  holder: string;
  physicalLocation: string;
  physicalLocationType: string | null;
  physicalLocationDetails: Record<string, unknown> | null;
  physicalLocationVerified: boolean;
  physicalLocationVerificationStatus: TitleLocationVerificationStatus;
  originalTitleReceived: boolean;
  physicalLocationVerificationAttachmentId: string | null;
  physicalLocationVerifiedAt: string | null;
  physicalLocationVerifiedBy: string | null;
  physicalLocationVerificationNotes: string | null;
  previousPhysicalLocation: string | null;
  previousPhysicalCustodian: string | null;
  custodian: string;
  custodianType: string | null;
  custodianDetails: Record<string, unknown> | null;
  nextAction: string;
  recommendedNextAction: string;
  nextActionIsOverride: boolean;
  nextActionOverrideReason: string | null;
  nextActionReason: string;
  blocker: string | null;
  waitingOn: string | null;
  waitingReason: string | null;
  actionDueDate: string | null;
  isLatest: boolean;
  followUpDate: string | null;
  deadline: string | null;
  deadlineLabel: string | null;
  lastActivity: string;
  lastMeaningfulActivity: string;
  notes: string | null;
  trackingNumber: string | null;
  receiptNumber: string | null;
  submissionReference: string | null;
  givenBy: string | null;
  receivedBy: string | null;
  receivedFrom: string | null;
  titleReceivedDate: string | null;
  documents: Array<{ id: string; original_filename: string; category: string; mime_type: string; file_size: number; created_at: string; uploaded_by_name?: string | null }>;
  bmv: {
    statusLabel: string;
    status: string;
    office: string | null;
    submissionDate: string | null;
    submittedBy: string | null;
    confirmationNumber: string | null;
    receiptNumber: string | null;
    feesAmount: number | null;
    reviewFlagReason: string | null;
  } | null;
  movements: WorkspaceMovement[];
  earnings: WorkspaceEarningRow[];
  insurance: WorkspaceInsurance | null;
  openExceptions: Array<{ id: string; type: string; description: string; priority: string; status: string; nextAction: string | null; followUpDate: string | null; assignedEmployee: string | null }>;
  checklist: Array<{ key: string; name: string; required: boolean; status: "Required" | "Uploaded" | "Missing" | "Rejected" | "Accepted"; files: Array<{ id: string; original_filename: string }>; detail: string | null }>;
  documentSummary: { required: number; uploaded: number; missing: number; rejected: number; accepted: number };
  activity: Array<{ id: string; label: string; detail: string; at: string; actor: string | null }>;
};

function transactionStatus(
  tx: TitleTransaction,
  bmvStatus: string | null,
  latestProcessing: string | null,
  isLatest: boolean,
): { label: string; tone: VehicleWorkspaceTransaction["statusTone"] } {
  if (bmvStatus) {
    const label = BMV_SUBMISSION_STATUSES.label(bmvStatus);
    if (bmvStatus === "rejected") return { label, tone: "red" };
    if (bmvStatus === "approved" || bmvStatus === "completed") return { label, tone: "green" };
    if (bmvStatus === "pending") return { label, tone: "yellow" };
    return { label, tone: "blue" };
  }
  if (tx.transaction_type === "customer_title_transfer") return { label: "Completed", tone: "green" };
  if (tx.transaction_type === "bmv_return") return { label: "Returned", tone: "green" };
  if (tx.transaction_type === "dealer_handoff" || tx.transaction_type === "title_sent") return { label: "Awaiting return", tone: "yellow" };
  if (tx.transaction_type === "title_received") return { label: "Received", tone: "blue" };
  if (isLatest && latestProcessing) {
    const label = TITLE_PROCESSING_STATUSES.label(latestProcessing);
    if (latestProcessing === "bmv_rejected" || latestProcessing === "exception_needs_attention" || latestProcessing === "total_loss_reported") return { label, tone: "red" };
    if (latestProcessing === "completed" || latestProcessing === "filed_stored") return { label, tone: "green" };
    if (["awaiting_original_title", "awaiting_documents", "awaiting_return", "settlement_pending"].includes(latestProcessing)) return { label, tone: "yellow" };
    return { label, tone: "blue" };
  }
  return { label: "Recorded", tone: "slate" };
}

function friendlyDisplayStatus(
  tx: TitleTransaction,
  bmvStatus: string | null,
  latestProcessing: string | null,
  isLatest: boolean,
  insuranceStage: string | null,
): string {
  if (insuranceStage) {
    if (["bmv_rejected", "exception_needs_attention"].includes(insuranceStage)) return "Correction Needed";
    if (["submitted_to_bmv", "bmv_pending"].includes(insuranceStage)) return insuranceStage === "bmv_pending" ? "Awaiting BMV" : "Submitted";
    if (["bmv_approved", "awaiting_return", "returned_to_dealership", "ready_for_filing", "filed_stored", "completed"].includes(insuranceStage)) {
      return ["filed_stored", "completed"].includes(insuranceStage) ? "Completed" : "Awaiting Title Return";
    }
    if (["awaiting_original_title", "title_documents_requested", "awaiting_documents", "disposition_confirmed", "final_disposition_recorded"].includes(insuranceStage)) return "Documents Needed";
    return "New";
  }
  if (bmvStatus === "rejected") return "Correction Needed";
  if (bmvStatus === "submitted") return "Submitted";
  if (bmvStatus === "pending") return "Awaiting BMV";
  if (bmvStatus === "approved" || bmvStatus === "completed") {
    return tx.transaction_type === "bmv_return" ? "Completed" : "Awaiting Title Return";
  }
  if (tx.transaction_type === "bmv_return") return "Completed";
  if (tx.transaction_type === "customer_title_transfer") return "Completed";
  if (!isLatest) return "Completed";
  if (["completed", "filed_stored"].includes(String(latestProcessing ?? ""))) return "Completed";
  if (["bmv_rejected", "exception_needs_attention"].includes(String(latestProcessing ?? ""))) return "Correction Needed";
  if (latestProcessing === "submitted_to_bmv") return "Submitted";
  if (latestProcessing === "bmv_pending") return "Awaiting BMV";
  if (["bmv_approved", "awaiting_return", "returned_to_dealership", "ready_for_filing"].includes(String(latestProcessing ?? ""))) return "Awaiting Title Return";
  if (["in_progress", "ready_for_processing"].includes(String(latestProcessing ?? ""))) return "In Progress";
  if (["ready_for_bmv", "title_received"].includes(String(latestProcessing ?? ""))) return "Ready for BMV";
  if (["awaiting_original_title", "awaiting_documents", "title_documents_requested"].includes(String(latestProcessing ?? ""))) return "Documents Needed";
  return "New";
}

function textOrNull(value: unknown): string | null {
  return value === null || value === undefined || String(value).trim() === "" ? null : String(value);
}

function mapInsurance(detail: InsuranceDetail): WorkspaceInsurance {
  const raw = detail as unknown as Record<string, unknown>;
  const checklist = (Array.isArray(raw.state_checklist) ? raw.state_checklist : []).map((item) => {
    const row = item as Record<string, unknown>;
    return {
      documentType: String(row.document_type ?? ""),
      label: String(row.label ?? row.document_type ?? "Document"),
      uploaded: Boolean(row.uploaded),
    };
  });
  const brands = (Array.isArray(raw.brands) ? raw.brands : []).map((item) => {
    const row = item as Record<string, unknown>;
    return {
      id: String(row.id ?? ""),
      brand: String(row.brand ?? ""),
      brandLabel: String(row.brand_label ?? TITLE_BRAND_VALUES.label(String(row.brand ?? ""))),
      issuingState: textOrNull(row.issuing_state),
      verificationLabel: String(row.verification_label ?? TITLE_BRAND_VERIFICATION_STATUSES.label(String(row.verification_status ?? "unverified"))),
      notes: textOrNull(row.notes),
    };
  });
  return {
    id: String(raw.id ?? ""),
    titleTransactionId: textOrNull(raw.title_transaction_id),
    insuranceCompany: String(raw.insurance_company ?? "Insurance company not recorded"),
    adjusterName: textOrNull(raw.adjuster_name),
    adjusterPhone: textOrNull(raw.adjuster_phone),
    adjusterEmail: textOrNull(raw.adjuster_email),
    claimNumber: textOrNull(raw.claim_number),
    policyholderName: textOrNull(raw.policyholder_name),
    policyholderPhone: textOrNull(raw.policyholder_phone),
    policyholderEmail: textOrNull(raw.policyholder_email),
    policyholderAddress: textOrNull(raw.policyholder_address),
    dateOfLoss: textOrNull(raw.date_of_loss),
    dateDeclaredTotalLoss: textOrNull(raw.date_declared_total_loss),
    settlementStatus: String(raw.settlement_status ?? "pending"),
    settlementStatusLabel: String(raw.settlement_status_label ?? INSURANCE_SETTLEMENT_STATUSES.label(String(raw.settlement_status ?? "pending"))),
    settlementAmount: raw.settlement_amount === null || raw.settlement_amount === undefined ? null : Number(raw.settlement_amount),
    settlementApprovalDate: textOrNull(raw.settlement_approval_date),
    vehicleDisposition: textOrNull(raw.vehicle_disposition),
    dispositionLabel: textOrNull(raw.disposition_label) ?? (raw.vehicle_disposition ? INSURANCE_VEHICLE_DISPOSITIONS.label(String(raw.vehicle_disposition)) : null),
    ownerRetainsVehicle: raw.owner_retains_vehicle === null || raw.owner_retains_vehicle === undefined ? null : Boolean(raw.owner_retains_vehicle),
    insurerAcquiresVehicle: raw.insurer_acquires_vehicle === null || raw.insurer_acquires_vehicle === undefined ? null : Boolean(raw.insurer_acquires_vehicle),
    originalTitleStatus: textOrNull(raw.original_title_status),
    currentTitleHolder: textOrNull(raw.current_title_holder),
    assignedEmployeeId: textOrNull(raw.assigned_employee_id),
    assignedEmployeeName: textOrNull(raw.assigned_employee_name),
    physicalVehicleLocation: textOrNull(raw.physical_vehicle_location),
    physicalTitleLocation: textOrNull(raw.physical_title_location),
    nextRequiredAction: textOrNull(raw.next_required_action),
    followUpDate: textOrNull(raw.follow_up_date),
    notes: textOrNull(raw.notes),
    stage: String(raw.stage ?? "insurance_claim_opened"),
    stageLabel: String(raw.stage_label ?? TITLE_PROCESSING_STATUSES.label(String(raw.stage ?? "insurance_claim_opened"))),
    stateRule: raw.state_rule && typeof raw.state_rule === "object" ? (raw.state_rule as Record<string, unknown>) : null,
    stateChecklist: checklist,
    documentsComplete: Boolean(raw.documents_complete),
    brands,
    bmvSubmissionCount: Number(raw.bmv_submission_count ?? 0),
    updatedAt: textOrNull(raw.updated_at),
  };
}

/**
 * Builds a read-only workspace view for each title transaction from the
 * existing transaction, movement, BMV submission, insurance claim and earnings
 * records. The transaction UUID is always the identity key; VIN is never used.
 */
function toneForDisplayStatus(status: string): VehicleWorkspaceTransaction["statusTone"] {
  if (status === "Completed") return "green";
  if (status === "Correction Needed") return "red";
  if (status === "Documents Needed" || status === "Awaiting Title Return") return "yellow";
  if (status === "In Progress" || status === "Ready for BMV" || status === "Submitted" || status === "Awaiting BMV") return "blue";
  return "slate";
}

type WorkspaceTransactionEvent = {
  id: string;
  transaction_id: string;
  event_type: string;
  description: string;
  actor_name: string | null;
  created_at: string;
};

export function buildVehicleWorkspaceTransactions(input: {
  transactions: TitleTransaction[];
  bundle: TitleOperationsBundle;
  deadlines: WorkspaceDeadline[];
  earnings: WorkspaceEarningRow[];
  canViewEarnings: boolean;
  insuranceDetails?: InsuranceDetail[];
  transactionEvents?: WorkspaceTransactionEvent[];
}): VehicleWorkspaceTransaction[] {
  const { transactions, bundle, deadlines, earnings, canViewEarnings, insuranceDetails = [], transactionEvents = [] } = input;
  const latestId = transactions.length > 0 ? transactions[transactions.length - 1].id : null;
  const submissions = bundle.submissions as Array<Record<string, unknown>>;
  const checklistItems = bundle.checklist.items;

  return [...transactions].reverse().map((tx) => {
    const isLatest = tx.id === latestId;
    const rawInsurance = insuranceDetails.find((item) => String((item as unknown as Record<string, unknown>).title_transaction_id ?? "") === tx.id) ?? null;
    const insurance = rawInsurance ? mapInsurance(rawInsurance) : null;
    const submission = submissions.find((row) => String(row.title_transaction_id || "") === tx.id) ?? null;
    const bmvStatus = submission ? String(submission.bmv_status || "submitted") : null;
    const perTxStatus = tx.processing_status ?? null;
    const workflowStatus = insurance?.stage ?? perTxStatus ?? bundle.vehicle.processing_status;
    const statusIsLatest = perTxStatus ? true : isLatest;
    const baseStatus = transactionStatus(tx, bmvStatus, workflowStatus, statusIsLatest);
    const status = insurance
      ? {
          label: insurance.stageLabel,
          tone: (TITLE_PROCESSING_STATUSES.tone(insurance.stage) || "blue") as VehicleWorkspaceTransaction["statusTone"],
        }
      : baseStatus;
    const displayStatus = friendlyDisplayStatus(
      tx,
      bmvStatus,
      workflowStatus,
      statusIsLatest,
      insurance?.stage ?? null,
    );
    const linkedDeadline = tx.customer_transfer_id ? deadlines.find((item) => item.id === tx.customer_transfer_id) ?? null : null;
    const deadline = linkedDeadline?.target_completion_date || (isLatest && !insurance ? bundle.vehicle.action_due_date : null);
    const deadlineLabel = linkedDeadline
      ? `Customer target${linkedDeadline.priorityLabel ? ` · ${linkedDeadline.priorityLabel}` : ""}`
      : isLatest && !insurance && bundle.vehicle.action_due_date
        ? "Internal target"
        : null;
    const txEarnings = canViewEarnings ? earnings.filter((row) => row.title_transaction_id === tx.id) : [];
    const movementRows = bundle.movements.filter(
      (movement) => movement.title_transaction_id === tx.id || (!movement.title_transaction_id && (isLatest || Boolean(insurance))),
    );
    const isRejected = bmvStatus === "rejected" || insurance?.stage === "bmv_rejected";
    const insuranceChecklist = insurance
      ? insurance.stateChecklist.map((item) => ({
          key: `insurance-${item.documentType || item.label}`,
          name: item.label,
          required: true,
          status: (item.uploaded ? "Uploaded" : "Missing") as "Uploaded" | "Missing",
          files: [] as Array<{ id: string; original_filename: string }>,
          detail: item.uploaded ? "Uploaded to this transaction." : `Awaiting ${item.label} from insurer, owner or customer.`,
        }))
      : [];
    const checklist = [
      ...checklistItems.map((item) => {
        let itemStatus: VehicleWorkspaceTransaction["checklist"][number]["status"];
        if (item.satisfied && item.matched_attachments.length > 0) itemStatus = "Uploaded";
        else if (item.satisfied && item.overridden) itemStatus = "Accepted";
        else if (isRejected) itemStatus = "Rejected";
        else itemStatus = item.required ? "Missing" : "Required";
        return {
          key: item.key,
          name: item.name,
          required: item.required,
          status: itemStatus,
          files: item.matched_attachments.map((file) => ({ id: file.id, original_filename: file.original_filename })),
          detail: item.description || item.override_reason,
        };
      }),
      ...insuranceChecklist.filter(
        (item) => !checklistItems.some((existing) => existing.name.toLowerCase() === item.name.toLowerCase()),
      ),
    ];

    const insuranceMissing = insuranceChecklist.filter((item) => item.status === "Missing").map((item) => item.name);
    const missingDocs = Array.from(
      new Set([
        ...checklist.filter((item) => item.required && (item.status === "Missing" || item.status === "Rejected")).map((item) => item.name),
        ...insuranceMissing,
      ]),
    );
    const effectiveStatus = insurance
      ? insurance.stage
      : perTxStatus
        ? perTxStatus
        : isLatest
          ? bundle.vehicle.processing_status
          : bmvStatus === "rejected"
            ? "bmv_rejected"
            : ["submitted", "pending"].includes(String(bmvStatus))
              ? "submitted_to_bmv"
              : bmvStatus === "approved"
                ? "awaiting_return"
                : "completed";
    const isCurrentLocationRecord = isLatest || Boolean(insurance);
    const openLocationException = bundle.exceptions.find(
      (item) => item.status === "open" && item.exception_type === "title_location_unknown",
    ) ?? null;
    // The current title record is authoritative for the latest transaction.
    // Historical transactions keep their own snapshot. Legacy new_location is
    // never treated as the paper title's physical location.
    const physicalLocation = insurance?.physicalTitleLocation
      ? insurance.physicalTitleLocation
      : isCurrentLocationRecord
        ? bundle.vehicle.physical_location || ""
        : tx.physical_location || "";
    const physicalLocationType = insurance
      ? null
      : isCurrentLocationRecord
        ? bundle.vehicle.physical_location_type ?? null
        : tx.physical_location_type ?? null;
    const physicalLocationDetails = insurance
      ? null
      : isCurrentLocationRecord
        ? bundle.vehicle.physical_location_details ?? null
        : tx.physical_location_details ?? null;
    const custodian = insurance
      ? bundle.vehicle.physical_custodian || "—"
      : isCurrentLocationRecord
        ? bundle.vehicle.physical_custodian || tx.physical_custodian || "—"
        : tx.physical_custodian || "—";
    const custodianType = insurance
      ? null
      : isCurrentLocationRecord
        ? bundle.vehicle.physical_custodian_type ?? null
        : tx.physical_custodian_type ?? null;
    const custodianDetails = insurance
      ? null
      : isCurrentLocationRecord
        ? bundle.vehicle.physical_custodian_details ?? null
        : tx.physical_custodian_details ?? null;
    const physicalLocationVerificationStatus = titleLocationVerificationStatus({
      location: physicalLocation,
      verified: isCurrentLocationRecord ? bundle.vehicle.physical_location_verified : false,
      originalTitleReceived: isCurrentLocationRecord ? bundle.vehicle.original_title_received === true : false,
      hasLocationException: isCurrentLocationRecord && Boolean(openLocationException),
    });
    const locationVerified = isCurrentLocationRecord && physicalLocationVerificationStatus === "verified";
    const assignedEmployeeId =
      insurance?.assignedEmployeeId ??
      tx.assigned_employee_id ??
      (isLatest && !perTxStatus ? bundle.vehicle.assigned_employee_id : null);
    const assignedEmployee =
      insurance?.assignedEmployeeName ||
      tx.assigned_employee_name ||
      (perTxStatus ? "Unassigned" : (isLatest ? bundle.vehicle.assigned_employee_name : tx.created_by_name)) ||
      "Unassigned";
    const engine = recommendNextAction({
      transactionType: tx.transaction_type,
      titleTransactionType: tx.title_transaction_type || bundle.vehicle.title_transaction_type,
      processingStatus: effectiveStatus,
      waitingOn: isLatest && !insurance ? bundle.vehicle.waiting_on : null,
      waitingReason: isLatest && !insurance ? bundle.vehicle.waiting_reason : null,
      missingDocuments: missingDocs,
      exceptions: bundle.exceptions.map((item) => ({
        status: item.status,
        exception_type: item.exception_type,
        description: item.description,
        next_action: item.next_action,
      })),
      hasRejectedBmv: bmvStatus === "rejected",
      originalTitleReceiptConfirmed: isCurrentLocationRecord && !insurance ? bundle.vehicle.original_title_received === true : undefined,
      titleLocation: physicalLocation,
      locationVerified,
      assignedEmployeeId,
      followUpDate: insurance?.followUpDate ?? (isLatest ? bundle.vehicle.follow_up_date : null),
      actionDueDate: insurance ? null : isLatest ? bundle.vehicle.action_due_date : deadline,
      overrideAction: isLatest && !insurance ? bundle.vehicle.next_action_override : null,
      overrideReason: isLatest && !insurance ? bundle.vehicle.next_action_override_reason : null,
      insurance: insurance
        ? {
            stage: insurance.stage,
            settlementStatus: insurance.settlementStatus,
            originalTitleStatus: insurance.originalTitleStatus,
            vehicleDisposition: insurance.vehicleDisposition,
            nextRequiredAction: insurance.nextRequiredAction,
            followUpDate: insurance.followUpDate,
            titleLocation: insurance.physicalTitleLocation,
            documentsComplete: insurance.documentsComplete,
            missingDocuments: insuranceMissing,
          }
        : null,
      completed:
        perTxStatus !== null
          ? ["completed", "filed_stored"].includes(perTxStatus)
          : !isLatest && !insurance && !bmvStatus,
    });

    const mappedMovements: WorkspaceMovement[] = movementRows.map((movement) => {
      const details = (movement.new_location_details ?? {}) as Record<string, unknown>;
      const rawVerification = typeof details.verification_status === "string" ? details.verification_status : "";
      const verificationStatus: TitleLocationVerificationStatus | null = ["verified", "unverified", "unknown", "verification_required"].includes(rawVerification)
        ? (rawVerification as TitleLocationVerificationStatus)
        : null;
      return {
      id: movement.id,
      previousLocation: movement.previous_location || "Unknown Location",
      newLocation: movement.new_location,
      locationType: movement.location_type || null,
      previousCustodian: movement.previous_custodian || "—",
      newCustodian: movement.new_custodian || movement.received_by_name || "—",
      custodianType: movement.custodian_type || null,
      custodian: movement.new_custodian || movement.received_by_name || "—",
      movedAt: movement.moved_at,
      reason: movement.reason,
      notes: movement.notes,
      releasedBy: movement.released_by_name || null,
      receivedBy: movement.received_by_name || null,
      recordingEmployee: movement.created_by_name || movement.released_by_name || null,
      handoffRequired: Boolean(movement.handoff_required),
      acknowledgedAt: movement.acknowledged_at,
      acknowledgedBy: movement.acknowledged_by_name || null,
      attachmentId: movement.attachment_id || null,
      attachmentFilename: movement.attachment_filename || null,
      transactionId: movement.title_transaction_id || null,
      verificationStatus,
      verifiedAt: typeof details.verified_at === "string" ? details.verified_at : null,
      verifiedByName: typeof details.verified_by_name === "string" ? details.verified_by_name : null,
      trackingNumber: typeof details.tracking_number === "string" ? details.tracking_number : null,
      deliveryMethod: typeof details.delivery_method === "string" ? details.delivery_method : null,
      recipientName: typeof details.recipient_name === "string" ? details.recipient_name : null,
      };
    });

    const insuranceActivity = insurance
      ? ((rawInsurance as unknown as Record<string, unknown>)?.activity as Array<Record<string, unknown>> | undefined ?? [])
          .filter((event) => String(event.title_transaction_id ?? "") === tx.id || !event.title_transaction_id)
          .map((event) => ({
            id: `insurance-${String(event.id ?? "")}`,
            label: `Insurance · ${String(event.event_type ?? "activity").replace(/_/g, " ")}`,
            detail: String(event.description ?? ""),
            at: String(event.created_at ?? new Date().toISOString()),
            actor: textOrNull(event.actor_name),
          }))
      : [];
    const activity: VehicleWorkspaceTransaction["activity"] = [
      {
        id: `tx-${tx.id}`,
        label: "Title transaction recorded",
        detail: `${TITLE_TRANSACTION_TYPES.label(tx.transaction_type)}${tx.notes ? ` · ${tx.notes}` : ""}`,
        at: tx.created_at || `${tx.transaction_date}T12:00:00.000Z`,
        actor: tx.created_by_name,
      },
      ...mappedMovements.map((movement) => ({
        id: `movement-${movement.id}`,
        label: "Physical title movement",
        detail: `${movement.previousLocation} → ${movement.newLocation} · ${movement.reason}${movement.notes ? ` · ${movement.notes}` : ""}`,
        at: movement.movedAt,
        actor: movement.recordingEmployee || movement.releasedBy,
      })),
      ...(submission
        ? [
            {
              id: `bmv-${String(submission.id)}`,
              label: "BMV submission",
              detail: `${String(submission.bmv_location_name || "BMV")} · ${BMV_SUBMISSION_STATUSES.label(bmvStatus || "submitted")}${submission.submitted_by_name ? ` · ${String(submission.submitted_by_name)}` : ""}${submission.confirmation_number ? ` · Conf ${String(submission.confirmation_number)}` : ""}`,
              at: String(submission.submitted_at || `${String(submission.submission_date || tx.transaction_date)}T12:00:00.000Z`),
              actor: submission.submitted_by_name ? String(submission.submitted_by_name) : null,
            },
          ]
        : []),
      ...insuranceActivity,
      ...transactionEvents
        .filter((event) => event.transaction_id === tx.id)
        .map((event) => ({
          id: `event-${event.id}`,
          label: event.event_type.replace(/_/g, " "),
          detail: event.description,
          at: event.created_at,
          actor: event.actor_name,
        })),
      ...txEarnings.map((row) => ({
        id: `earning-${row.submission_id}`,
        label: "Compensation record",
        detail: `${row.earnings_status === "reversed" ? "Reversed" : "Earned"} · ${row.earnings_user_name || row.submitted_by_name || "Employee"}`,
        at: row.submission_date || tx.created_at || `${tx.transaction_date}T12:00:00.000Z`,
        actor: row.earnings_user_name || row.submitted_by_name || null,
      })),
    ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

    const openExceptions = bundle.exceptions
      .filter((item) => item.status === "open")
      .map((item) => ({
        id: item.id,
        type: item.exception_type,
        description: item.description,
        priority: item.priority,
        status: item.status,
        nextAction: item.next_action,
        followUpDate: item.follow_up_date,
        assignedEmployee: item.assigned_employee_name,
      }));

    const useCategoryAsType =
      !insurance && Boolean(tx.title_transaction_type) &&
      ["title_registration", "title_reassignment", "repossession_title_processing"].includes(tx.transaction_type);
    const typeLabel = insurance
      ? "Insurance Total Loss"
      : TITLE_TRANSACTION_TYPES.label(tx.transaction_type);
    const rawCategoryLabel = insurance
      ? TITLE_TRANSACTION_CATEGORIES.label("insurance_total_loss")
      : tx.title_transaction_type
        ? TITLE_TRANSACTION_CATEGORIES.label(tx.title_transaction_type)
        : "Title transaction";
    const displayTypeLabel = useCategoryAsType ? rawCategoryLabel : typeLabel;
    return {
      id: tx.id,
      shortId: tx.id.slice(0, 8),
      transactionType: displayTypeLabel,
      categoryLabel: rawCategoryLabel === displayTypeLabel ? "" : rawCategoryLabel,
      date: tx.transaction_date,
      state: tx.destination_state || bundle.vehicle.title_state || null,
      dealership: tx.dealership_location_name || bundle.vehicle.dealership_location || "Unassigned",
      party: insurance?.policyholderName || tx.dealer_name || tx.customer_name || tx.party_name || "—",
      partyType: tx.party_type,
      customerId: tx.customer_id,
      assignedEmployee,
      assignedEmployeeId,
      responsibleEmployee: assignedEmployee,
      status: status.label,
      displayStatus,
      workflowStatus: String(workflowStatus ?? ""),
      processingStatusInternal: perTxStatus,
      nextRequiredAction: engine.action,
      completedAt: tx.completed_at ?? null,
      needsAttention: displayStatus === "Correction Needed" || openExceptions.length > 0 || Boolean(engine.blocker),
      statusTone: toneForDisplayStatus(displayStatus),
      currentStage: engine.stage,
      currentStageLabel: engine.stageLabel,
      holder: insurance?.currentTitleHolder || tx.new_holder || tx.previous_holder || bundle.vehicle.title_holder || "—",
      physicalLocation,
      physicalLocationType,
      physicalLocationDetails,
      physicalLocationVerified: locationVerified,
      physicalLocationVerificationStatus,
      originalTitleReceived: isCurrentLocationRecord && bundle.vehicle.original_title_received === true,
      physicalLocationVerificationAttachmentId:
        isCurrentLocationRecord && bundle.vehicle.physical_location_verification_attachment_id
          ? bundle.vehicle.physical_location_verification_attachment_id
          : null,
      physicalLocationVerifiedAt: locationVerified && isCurrentLocationRecord ? bundle.vehicle.physical_location_verified_at ?? null : null,
      physicalLocationVerifiedBy: locationVerified && isCurrentLocationRecord ? bundle.vehicle.physical_location_verified_by_name ?? null : null,
      physicalLocationVerificationNotes: locationVerified && isCurrentLocationRecord ? bundle.vehicle.physical_location_verification_notes ?? null : null,
      previousPhysicalLocation: bundle.vehicle.previous_physical_location ?? null,
      previousPhysicalCustodian: bundle.vehicle.previous_physical_custodian ?? null,
      custodian,
      custodianType,
      custodianDetails,
      nextAction: engine.action,
      recommendedNextAction: engine.recommendedAction,
      nextActionIsOverride: engine.isOverride,
      nextActionOverrideReason: engine.overrideReason,
      nextActionReason: engine.reason,
      blocker: engine.blocker,
      waitingOn: engine.waitingOn,
      waitingReason: isLatest && !insurance ? bundle.vehicle.waiting_reason : null,
      actionDueDate: engine.deadline,
      isLatest,
      followUpDate: tx.follow_up_date ?? engine.followUpDate,
      deadline,
      deadlineLabel,
      lastActivity: tx.created_at,
      lastMeaningfulActivity: activity[0]?.at || tx.created_at,
      notes: insurance?.notes || tx.notes,
      trackingNumber: tx.tracking_number,
      receiptNumber: tx.receipt_number,
      submissionReference: tx.submission_reference,
      givenBy: tx.given_by,
      receivedBy: tx.received_by,
      receivedFrom: tx.received_from,
      titleReceivedDate: tx.return_date ?? null,
      documents: tx.attachments,
      bmv: submission
        ? {
            statusLabel: BMV_SUBMISSION_STATUSES.label(bmvStatus || "submitted"),
            status: bmvStatus || "submitted",
            office: submission.bmv_location_name ? String(submission.bmv_location_name) : null,
            submissionDate: submission.submission_date ? String(submission.submission_date) : tx.submission_date,
            submittedBy: submission.submitted_by_name ? String(submission.submitted_by_name) : tx.given_by,
            confirmationNumber: submission.confirmation_number ? String(submission.confirmation_number) : null,
            receiptNumber: submission.receipt_number ? String(submission.receipt_number) : tx.receipt_number,
            feesAmount: submission.fees_amount === null || submission.fees_amount === undefined ? null : Number(submission.fees_amount),
            reviewFlagReason: submission.review_flag_reason ? String(submission.review_flag_reason) : null,
          }
        : null,
      movements: mappedMovements,
      earnings: txEarnings,
      insurance,
      openExceptions,
      checklist,
      documentSummary: {
        required: checklist.filter((item) => item.required).length,
        uploaded: checklist.filter((item) => item.status === "Uploaded").length,
        missing: checklist.filter((item) => item.status === "Missing").length,
        rejected: checklist.filter((item) => item.status === "Rejected").length,
        accepted: checklist.filter((item) => item.status === "Accepted").length,
      },
      activity,
    };
  });
}
