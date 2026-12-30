/**
 * Central next-action engine for title transactions.
 *
 * Pure logic only: it recommends the next action and describes the current
 * blocker. It never changes a status, title location, custodian, ownership or
 * any stored record. Callers must explicitly save an override with a reason.
 */

export type GuidedStageKey = "setup" | "documents" | "custody" | "bmv_prep" | "bmv_submission" | "completion";

export const GUIDED_STAGES: Array<{ key: GuidedStageKey; label: string; statuses: string[]; hint: string }> = [
  {
    key: "setup",
    label: "Transaction Setup",
    statuses: [
      "total_loss_reported",
      "insurance_claim_opened",
      "settlement_pending",
      "settlement_approved",
      "disposition_confirmed",
      "awaiting_original_title",
      "title_documents_requested",
    ],
    hint: "Confirm the transaction type, state, dealership, assignee, disposition and source of the original title.",
  },
  {
    key: "documents",
    label: "Document Collection",
    statuses: ["awaiting_documents", "ready_for_processing", "in_progress", "final_disposition_recorded"],
    hint: "Collect and verify the required documents and upload them to the transaction.",
  },
  {
    key: "custody",
    label: "Title Custody",
    statuses: ["title_received", "exception_needs_attention"],
    hint: "Verify the physical title location and custodian. Custody stays independent from processing status.",
  },
  {
    key: "bmv_prep",
    label: "BMV Preparation",
    statuses: ["ready_for_bmv"],
    hint: "Confirm the BMV office and required forms, then submit the title to the BMV.",
  },
  {
    key: "bmv_submission",
    label: "BMV Submission",
    statuses: ["submitted_to_bmv", "bmv_pending", "bmv_rejected", "bmv_approved", "awaiting_return"],
    hint: "Track the BMV result, upload submission proof and record the physical title return when it arrives.",
  },
  {
    key: "completion",
    label: "Completion",
    statuses: ["returned_to_dealership", "ready_for_filing", "filed_stored", "completed"],
    hint: "File or deliver the title, record the final location and confirm the transaction is complete.",
  },
];

export function workflowStageForStatus(status: string | null | undefined): GuidedStageKey {
  const found = GUIDED_STAGES.find((stage) => stage.statuses.includes(String(status ?? "")));
  return found?.key ?? "setup";
}

export function guidedStageLabel(key: GuidedStageKey): string {
  return GUIDED_STAGES.find((stage) => stage.key === key)?.label ?? "Transaction Setup";
}

export type NextActionException = {
  status?: string | null;
  exception_type?: string | null;
  description?: string | null;
  next_action?: string | null;
};

export type NextActionInput = {
  transactionType?: string | null;
  titleTransactionType?: string | null;
  processingStatus: string | null | undefined;
  originalTitleScanUploaded?: boolean;
  originalTitleReceiptConfirmed?: boolean;
  waitingOn?: string | null;
  waitingReason?: string | null;
  missingDocuments?: string[];
  exceptions?: NextActionException[];
  hasRejectedBmv?: boolean;
  titleLocation?: string | null;
  locationVerified?: boolean;
  assignedEmployeeId?: string | null;
  followUpDate?: string | null;
  actionDueDate?: string | null;
  overrideAction?: string | null;
  overrideReason?: string | null;
  insurance?: {
    stage?: string | null;
    settlementStatus?: string | null;
    originalTitleStatus?: string | null;
    vehicleDisposition?: string | null;
    nextRequiredAction?: string | null;
    followUpDate?: string | null;
    titleLocation?: string | null;
    documentsComplete?: boolean;
    missingDocuments?: string[];
  } | null;
  completed?: boolean;
};

export type NextActionRecommendation = {
  stage: GuidedStageKey;
  stageLabel: string;
  action: string;
  recommendedAction: string;
  isOverride: boolean;
  overrideReason: string | null;
  blocker: string | null;
  waitingOn: string | null;
  followUpDate: string | null;
  deadline: string | null;
  reason: string;
};

function clean(value: string | null | undefined): string {
  return String(value ?? "").trim();
}

function missingDocumentAction(documents: string[], isInsurance: boolean): string | null {
  const names = documents.map(clean).filter(Boolean);
  if (names.length === 0) return null;
  const lower = names.map((name) => name.toLowerCase());
  const hasWord = (...words: string[]) => lower.some((name) => words.some((word) => name.includes(word)));
  if (hasWord("poa", "power of attorney")) return "Obtain POA";
  if (hasWord("original title")) return "Obtain original title";
  if (hasWord("insurance", "settlement", "claim", "determination")) {
    return isInsurance ? "Contact insurer for missing documentation" : "Contact insurer";
  }
  return isInsurance ? `Contact insurer for missing documentation (${names.join(", ")})` : `Upload missing documents (${names.join(", ")})`;
}

function openExceptionBlocker(exceptions: NextActionException[]): NextActionException | null {
  return exceptions.find((item) => String(item.status ?? "open") === "open") ?? null;
}

function isUnknownLocation(location: string | null | undefined): boolean {
  const value = clean(location).toLowerCase();
  if (!value) return true;
  return value.includes("unknown") || value.includes("needs verification");
}

// Verification is required only before BMV submission. Once the title is at
// the BMV or returns from it, the pending BMV workflow is the next action.
export const LOCATION_VERIFICATION_STATUSES = [
  "title_received",
  "awaiting_documents",
  "ready_for_processing",
  "in_progress",
  "final_disposition_recorded",
  "exception_needs_attention",
  "ready_for_bmv",
];

export function recommendNextAction(input: NextActionInput): NextActionRecommendation {
  const isInsurance = input.titleTransactionType === "insurance_total_loss" || Boolean(input.insurance);
  const insurance = input.insurance ?? null;
  const effectiveStatus = clean(insurance?.stage || input.processingStatus) || "awaiting_original_title";
  const scanUploaded = input.originalTitleScanUploaded === true;
  const receiptConfirmed = input.originalTitleReceiptConfirmed === true;
  const overrideAction = clean(input.overrideAction || insurance?.nextRequiredAction);
  const overrideReason = clean(input.overrideReason) || null;
  const location = insurance?.titleLocation || input.titleLocation;
  const unknownLocation = isUnknownLocation(location);
  const locationUnverified = !unknownLocation && input.locationVerified === false;
  const missing = [...(input.missingDocuments ?? []), ...(insurance?.missingDocuments ?? [])]
    .map(clean)
    .filter(Boolean);
  const uniqueMissing = Array.from(new Set(missing));
  const actionableMissing = receiptConfirmed
    ? uniqueMissing.filter((name) => !/original\s+title/i.test(name))
    : uniqueMissing;
  const scanNeedsConfirmation =
    scanUploaded &&
    !receiptConfirmed &&
    (uniqueMissing.some((name) => /original\s+title/i.test(name)) ||
      ["awaiting_original_title", "title_documents_requested", "disposition_confirmed", "awaiting_documents"].includes(effectiveStatus));
  const receiptConfirmedInPreReceiptStatus =
    receiptConfirmed && ["awaiting_original_title", "title_documents_requested"].includes(effectiveStatus);
  const locationNeedsVerification =
    LOCATION_VERIFICATION_STATUSES.includes(effectiveStatus) && (unknownLocation || locationUnverified);
  const openException = openExceptionBlocker(input.exceptions ?? []);
  const waitingOn = clean(input.waitingOn) || null;
  const waitingReason = clean(input.waitingReason) || null;
  const settlementStatus = clean(insurance?.settlementStatus);
  const disposition = clean(insurance?.vehicleDisposition);
  const originalTitle = clean(insurance?.originalTitleStatus).toLowerCase();
  const stage = workflowStageForStatus(effectiveStatus);

  let recommendedAction = "";
  let reason = "";

  const completed = input.completed === true || ["completed"].includes(effectiveStatus);
  const filed = effectiveStatus === "filed_stored";

  if (completed) {
    recommendedAction = "No further action";
    reason = "The transaction is complete.";
  } else if (filed) {
    recommendedAction = "Confirm transaction completion";
    reason = "The title is filed or stored. Confirm and complete the transaction.";
  } else if (input.hasRejectedBmv || effectiveStatus === "bmv_rejected" || openException?.exception_type === "bmv_rejection") {
    recommendedAction = "Correct BMV rejection";
    reason = "The BMV rejected the submission. Review the rejection reason and correct it.";
  } else {
    const docAction = missingDocumentAction(actionableMissing, isInsurance);
    const originalTitleMissing =
      isInsurance &&
      !receiptConfirmed &&
      (originalTitle.includes("missing") ||
        originalTitle.includes("not received") ||
        originalTitle.includes("unavailable") ||
        originalTitle.includes("requested") ||
        originalTitle.includes("awaiting"));

    if (scanNeedsConfirmation) {
      recommendedAction = "Original title scan uploaded — confirm physical receipt";
      reason = "An original title scan is uploaded, but physical receipt of the original paper title is not confirmed.";
    } else if (docAction) {
      recommendedAction = docAction;
      reason = `Required documents are outstanding: ${actionableMissing.join(", ")}.`;
    } else if (receiptConfirmedInPreReceiptStatus) {
      const preBmvVerify = unknownLocation || locationUnverified;
      recommendedAction = preBmvVerify ? "Verify physical title location" : "Prepare BMV submission";
      reason = preBmvVerify
        ? unknownLocation
          ? "The original title receipt is confirmed, but the physical title location is unknown."
          : "The original title receipt is confirmed, but the physical title location is not verified."
        : "The original title receipt is confirmed and the physical title location is verified.";
    } else if (originalTitleMissing && !originalTitle.includes("received") && !originalTitle.includes("in hand") && !originalTitle.includes("available")) {
      recommendedAction = "Obtain original title";
      reason = `The original title status is ${clean(insurance?.originalTitleStatus) || "not recorded"}.`;
    } else if (waitingOn === "auction") {
      recommendedAction = "Follow up with auction";
      reason = waitingReason ? `Waiting on auction: ${waitingReason}` : "The transaction is waiting on the auction.";
    } else if (isInsurance && ["settlement_pending", "under_review", "pending"].includes(settlementStatus) && ["total_loss_reported", "insurance_claim_opened", "settlement_pending"].includes(effectiveStatus)) {
      recommendedAction = "Follow up with insurer on settlement";
      reason = "The insurance settlement is not final.";
    } else if (effectiveStatus === "settlement_pending") {
      recommendedAction = "Follow up with insurer on settlement";
      reason = "The claim is waiting on settlement.";
    } else if (effectiveStatus === "settlement_approved") {
      recommendedAction = "Confirm vehicle disposition";
      reason = "The settlement is approved. Confirm whether the owner retains the vehicle or the insurer acquires it.";
    } else if (isInsurance && !disposition && ["insurance_claim_opened", "total_loss_reported", "disposition_confirmed"].includes(effectiveStatus)) {
      recommendedAction = "Confirm vehicle disposition";
      reason = "Record whether the owner retains the vehicle, the insurer acquires it, or the disposition is pending.";
    } else if (["awaiting_original_title", "title_documents_requested"].includes(effectiveStatus)) {
      recommendedAction = isInsurance ? "Request original title from insurer or owner" : "Obtain original title";
      reason = "The original title is not yet with the dealership.";
    } else if (effectiveStatus === "disposition_confirmed") {
      recommendedAction = isInsurance ? "Request title documents" : "Collect title documents";
      reason = "The disposition is confirmed. Request the title documents needed for the next step.";
    } else if (effectiveStatus === "awaiting_documents") {
      if (receiptConfirmed && locationNeedsVerification) {
        recommendedAction = "Verify physical title location";
        reason = unknownLocation
          ? "The original title receipt is confirmed, but the physical title location is unknown."
          : "The original title receipt is confirmed, but the physical title location is not verified yet.";
      } else {
        recommendedAction = isInsurance ? "Contact insurer for missing documentation" : "Upload missing documents";
        reason = "The transaction is waiting on required documents.";
      }
    } else if (effectiveStatus === "title_received") {
      if (locationNeedsVerification) {
        recommendedAction = "Verify physical title location";
        reason = unknownLocation
          ? "The title receipt is recorded, but the physical title location is unknown."
          : "The title receipt is recorded, but the physical title location is not verified yet.";
      } else {
        recommendedAction = "Prepare BMV submission";
        reason = "The physical title is in custody and its location is verified. Prepare the required forms and BMV packet.";
      }
    } else if (["ready_for_processing", "in_progress", "final_disposition_recorded", "exception_needs_attention"].includes(effectiveStatus)) {
      if (locationNeedsVerification) {
        recommendedAction = "Verify physical title location";
        reason = unknownLocation
          ? "The physical title location is unknown."
          : "The physical title location is not verified yet.";
      } else if (openException) {
        recommendedAction = clean(openException.next_action) || "Resolve open exception";
        reason = clean(openException.description) || "An open exception must be resolved.";
      } else if (effectiveStatus === "final_disposition_recorded") {
        recommendedAction = "Complete transaction";
        reason = "The final disposition is recorded. Review the file and complete the transaction.";
      } else {
        recommendedAction = "Prepare BMV submission";
        reason = "The documents are complete. Prepare the BMV submission packet.";
      }
    } else if (effectiveStatus === "ready_for_bmv") {
      if (locationNeedsVerification) {
        recommendedAction = "Verify physical title location";
        reason = "Confirm and verify the physical title location before submitting the title to the BMV.";
      } else {
        recommendedAction = "Submit title to BMV";
        reason = "Required documents are complete and the transaction is ready for BMV.";
      }
    } else if (["submitted_to_bmv", "bmv_pending"].includes(effectiveStatus)) {
      recommendedAction = "Await BMV response";
      reason = "The title is at the BMV. Track the response and record it when received.";
    } else if (["bmv_approved", "awaiting_return"].includes(effectiveStatus)) {
      recommendedAction = "Record title receipt";
      reason = "The BMV approved or processed the title. Record the physical return when it arrives.";
    } else if (["returned_to_dealership", "ready_for_filing"].includes(effectiveStatus)) {
      recommendedAction = "Complete transaction";
      reason = "The title returned to the dealership. Record final disposition and complete the transaction.";
    } else if (locationNeedsVerification) {
      recommendedAction = "Verify physical title location";
      reason = unknownLocation ? "The physical title location is unknown." : "The physical title location is not verified yet.";
    } else if (openException) {
      recommendedAction = clean(openException.next_action) || "Resolve open exception";
      reason = clean(openException.description) || "An open exception must be resolved.";
    } else if (!clean(input.assignedEmployeeId)) {
      recommendedAction = "Assign responsible employee";
      reason = "No employee is assigned to the transaction.";
    } else {
      recommendedAction = "Review the title transaction and confirm the next step";
      reason = "No automatic recommendation applies. Review the transaction details.";
    }
  }

  const isOverride = Boolean(overrideAction) && overrideAction !== recommendedAction && Boolean(overrideReason);
  const action = isOverride ? overrideAction : recommendedAction;

  let blocker: string | null = null;
  if (completed) blocker = null;
  else if (scanNeedsConfirmation) blocker = "Physical receipt of the original title is not confirmed";
  else if (openException) blocker = clean(openException.description) || clean(openException.next_action) || "Open exception";
  else if (actionableMissing.length > 0) blocker = `Missing documents: ${actionableMissing.join(", ")}`;
  else if (input.hasRejectedBmv || effectiveStatus === "bmv_rejected") blocker = "BMV rejection needs correction";
  else if (isInsurance && ["settlement_pending", "under_review", "pending"].includes(settlementStatus) && stage !== "completion") blocker = "Insurance settlement is pending";
  else if (isInsurance && !disposition && !["completed", "filed_stored"].includes(effectiveStatus)) blocker = "Vehicle disposition is not confirmed";
  else if (locationNeedsVerification || (receiptConfirmedInPreReceiptStatus && (unknownLocation || locationUnverified))) {
    blocker = unknownLocation ? "Physical title location is unknown" : "Physical title location is not verified";
  }
  else if (waitingReason) blocker = waitingReason;
  else if (waitingOn) blocker = `Waiting on ${waitingOn.replace(/_/g, " ")}`;

  return {
    stage,
    stageLabel: guidedStageLabel(stage),
    action,
    recommendedAction,
    isOverride,
    overrideReason: isOverride ? overrideReason : null,
    blocker,
    waitingOn,
    followUpDate: clean(insurance?.followUpDate || input.followUpDate) || null,
    deadline: clean(input.actionDueDate) || null,
    reason,
  };
}
