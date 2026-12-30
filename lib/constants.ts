export const APP_NAME = "VIP Motors Title Tracker";

export type Tone = "slate" | "yellow" | "blue" | "green" | "red" | "purple";

type Option = { value: string; label: string; tone?: Tone };

function optionList<T extends readonly Option[]>(items: T) {
  return {
    items,
    values: items.map((item) => item.value) as string[],
    label(value: string | null | undefined): string {
      if (!value) return "—";
      return items.find((item) => item.value === value)?.label ?? value;
    },
    tone(value: string | null | undefined): Tone {
      return items.find((item) => item.value === value)?.tone ?? "slate";
    },
  };
}

/* ---------------------------------------------------------------- vehicles */

// Location options come from the central locations directory (lib/locations.ts).
export const TITLE_HOLDERS = ["VIP Motors", "Customer", "Another dealer", "BMV", "Other"];

export const VEHICLE_STATUSES = optionList([
  { value: "in_inventory", label: "In Inventory", tone: "blue" },
  { value: "pending", label: "Pending Sale", tone: "yellow" },
  { value: "sold", label: "Sold", tone: "green" },
  { value: "wholesale", label: "Wholesale", tone: "purple" },
  { value: "other", label: "Other", tone: "slate" },
] as const);

/* ---------------------------------------------------------------- titles */

export const TITLE_STATUSES = optionList([
  { value: "waiting_to_receive", label: "Waiting to Receive", tone: "yellow" },
  { value: "in_house", label: "Title in House", tone: "green" },
  { value: "sent_out", label: "Title Sent Out", tone: "blue" },
  { value: "at_bmv", label: "At BMV", tone: "blue" },
  { value: "with_dealer", label: "With Another Dealer", tone: "blue" },
  { value: "with_customer", label: "With Customer", tone: "green" },
  { value: "issue", label: "Issue", tone: "red" },
  { value: "completed", label: "Completed", tone: "green" },
] as const);

export const TITLE_TRANSACTION_TYPES = optionList([
  { value: "title_received", label: "Title Received", tone: "green" },
  { value: "title_sent", label: "Title Sent", tone: "blue" },
  { value: "dealer_handoff", label: "Dealer Handoff", tone: "blue" },
  { value: "bmv_submission", label: "BMV Submission", tone: "blue" },
  { value: "bmv_return", label: "BMV Return", tone: "green" },
  { value: "customer_title_transfer", label: "Title Transfer", tone: "green" },
  { value: "title_registration", label: "Title Registration", tone: "blue" },
  { value: "duplicate_title_application", label: "Duplicate Title Application", tone: "purple" },
  { value: "title_correction", label: "Title Correction", tone: "yellow" },
  { value: "repossession_title_processing", label: "Repossession Title Processing", tone: "yellow" },
  { value: "title_reassignment", label: "Title Reassignment", tone: "purple" },
  { value: "other_bmv", label: "Other BMV-related Activity", tone: "slate" },
  { value: "other", label: "Other (non-BMV)", tone: "slate" },
] as const);

/** Title activity types that require a BMV office and show the BMV fields. */
export const BMV_TITLE_TRANSACTION_TYPES = [
  "bmv_submission",
  "bmv_return",
  "customer_title_transfer",
  "title_registration",
  "duplicate_title_application",
  "title_correction",
  "repossession_title_processing",
  "other_bmv",
] as const;

export function isBmvTitleTransactionType(value: string | null | undefined): boolean {
  return Boolean(value && (BMV_TITLE_TRANSACTION_TYPES as readonly string[]).includes(value));
}

/** Activity types that change the current title holder/location/status. */
export const TITLE_STATE_CHANGING_TRANSACTION_TYPES = [
  "title_received",
  "title_sent",
  "dealer_handoff",
  "bmv_submission",
  "bmv_return",
  "customer_title_transfer",
  "title_reassignment",
] as const;

/** Title status that a saved transaction sets on the vehicle's title record. */
export const TRANSACTION_TITLE_STATUS: Record<string, string> = {
  title_received: "in_house",
  title_sent: "sent_out",
  dealer_handoff: "with_dealer",
  bmv_submission: "at_bmv",
  bmv_return: "in_house",
  customer_title_transfer: "with_customer",
};

/**
 * Required title transaction category. Every qualifying BMV submission uses one
 * of these values. All five categories qualify for per-title compensation.
 */
export const TITLE_TRANSACTION_CATEGORIES = optionList([
  { value: "customer_title_transaction", label: "Customer Title Transaction", tone: "green" },
  { value: "auction_dealer_acquisition", label: "Auction / Dealer Acquisition", tone: "blue" },
  { value: "dealer_to_dealer_transfer", label: "Dealer-to-Dealer Transfer", tone: "purple" },
  { value: "insurance_total_loss", label: "Insurance Total Loss", tone: "red" },
  { value: "duplicate_title_application", label: "Duplicate Title Application", tone: "yellow" },
  { value: "other_title_transaction", label: "Other Title Transaction", tone: "slate" },
] as const);

export const TITLE_TRANSACTION_CATEGORY_VALUES = TITLE_TRANSACTION_CATEGORIES.values;

export const INSURANCE_SETTLEMENT_STATUSES = optionList([
  { value: "pending", label: "Settlement Pending", tone: "yellow" },
  { value: "under_review", label: "Under Review", tone: "blue" },
  { value: "approved", label: "Settlement Approved", tone: "green" },
  { value: "paid", label: "Settlement Paid", tone: "green" },
  { value: "denied", label: "Denied", tone: "red" },
  { value: "not_applicable", label: "Not Applicable", tone: "slate" },
] as const);

export const INSURANCE_VEHICLE_DISPOSITIONS = optionList([
  { value: "owner_retains", label: "Owner Retains Vehicle", tone: "blue" },
  { value: "insurer_acquires", label: "Insurer Acquires Vehicle", tone: "purple" },
  { value: "salvage_yard", label: "Salvage Yard", tone: "yellow" },
  { value: "repair", label: "Repair", tone: "green" },
  { value: "other", label: "Other", tone: "slate" },
] as const);

export const TITLE_BRAND_VALUES = optionList([
  { value: "pending_determination", label: "Pending Determination", tone: "yellow" },
  { value: "clean", label: "Clean", tone: "green" },
  { value: "salvage", label: "Salvage", tone: "red" },
  { value: "rebuilt", label: "Rebuilt", tone: "blue" },
  { value: "nonrepairable", label: "Nonrepairable", tone: "red" },
  { value: "junk", label: "Junk", tone: "red" },
  { value: "other", label: "Other", tone: "slate" },
] as const);

export const TITLE_BRAND_VERIFICATION_STATUSES = optionList([
  { value: "unverified", label: "Unverified", tone: "red" },
  { value: "pending", label: "Pending Verification", tone: "yellow" },
  { value: "verified", label: "Verified", tone: "green" },
  { value: "rejected", label: "Rejected", tone: "red" },
] as const);

export const INSURANCE_DOCUMENT_TYPES = optionList([
  { value: "insurance_total_loss_determination", label: "Insurance Total-Loss Determination", tone: "red" },
  { value: "settlement_letter", label: "Settlement Letter", tone: "green" },
  { value: "claim_documentation", label: "Claim Documentation", tone: "blue" },
  { value: "original_title", label: "Original Title", tone: "green" },
  { value: "power_of_attorney", label: "Power of Attorney", tone: "purple" },
  { value: "title_assignment", label: "Title Assignment", tone: "blue" },
  { value: "odometer_disclosure", label: "Odometer Disclosure", tone: "blue" },
  { value: "bmv_application", label: "BMV Application", tone: "purple" },
  { value: "supporting_correspondence", label: "Supporting Correspondence", tone: "slate" },
  { value: "other", label: "Other Supporting Document", tone: "slate" },
] as const);

export const INSURANCE_VIEWS = optionList([
  { value: "all", label: "All Insurance Transactions" },
  { value: "open", label: "Open Claims" },
  { value: "settlement_pending", label: "Settlement Pending" },
  { value: "awaiting_original_title", label: "Awaiting Original Title" },
  { value: "awaiting_documents", label: "Awaiting Documents" },
  { value: "ready_for_bmv", label: "Ready for BMV" },
  { value: "submitted", label: "Submitted" },
  { value: "bmv_rejected", label: "BMV Rejected" },
  { value: "completed", label: "Completed" },
  { value: "exceptions", label: "Exceptions" },
] as const);

/** Internal title processing lifecycle. Public title_status remains supported. */
export const TITLE_PROCESSING_STATUSES = optionList([
  { value: "total_loss_reported", label: "Total Loss Reported", tone: "red" },
  { value: "insurance_claim_opened", label: "Insurance Claim Opened", tone: "blue" },
  { value: "settlement_pending", label: "Settlement Pending", tone: "yellow" },
  { value: "settlement_approved", label: "Settlement Approved", tone: "green" },
  { value: "disposition_confirmed", label: "Vehicle Disposition Confirmed", tone: "blue" },
  { value: "title_documents_requested", label: "Title Documentation Requested", tone: "yellow" },
  { value: "final_disposition_recorded", label: "Final Disposition Recorded", tone: "purple" },
  { value: "awaiting_original_title", label: "Awaiting Original Title", tone: "yellow" },
  { value: "title_received", label: "Title Received", tone: "green" },
  { value: "awaiting_documents", label: "Awaiting Documents", tone: "yellow" },
  { value: "ready_for_processing", label: "Ready for Processing", tone: "blue" },
  { value: "in_progress", label: "In Progress", tone: "blue" },
  { value: "ready_for_bmv", label: "Ready for BMV", tone: "purple" },
  { value: "submitted_to_bmv", label: "Submitted to BMV", tone: "blue" },
  { value: "bmv_pending", label: "BMV Pending", tone: "yellow" },
  { value: "bmv_rejected", label: "BMV Rejected", tone: "red" },
  { value: "bmv_approved", label: "BMV Approved / Processed", tone: "green" },
  { value: "awaiting_return", label: "Awaiting Return", tone: "yellow" },
  { value: "returned_to_dealership", label: "Returned to Dealership", tone: "blue" },
  { value: "ready_for_filing", label: "Ready for Filing", tone: "purple" },
  { value: "filed_stored", label: "Filed / Stored", tone: "green" },
  { value: "completed", label: "Completed", tone: "green" },
  { value: "exception_needs_attention", label: "Exception / Needs Attention", tone: "red" },
] as const);

export const TITLE_PROCESSING_STATUS_VALUES = TITLE_PROCESSING_STATUSES.values;

export const TITLE_CUSTODY_LOCATIONS = [
  "Auction",
  "In Transit",
  "Dealership Office",
  "Title Processing Desk",
  "Employee Possession",
  "Indiana BMV",
  "Ohio BMV",
  "Kentucky County Clerk",
  "Customer",
  "Dealer",
  "Filing Cabinet / Storage",
  "Unknown / Needs Verification",
] as const;

export const TITLE_EXCEPTION_TYPES = optionList([
  { value: "missing_original_title", label: "Missing Original Title", tone: "red" },
  { value: "incorrect_vin", label: "Incorrect VIN", tone: "red" },
  { value: "incorrect_ownership", label: "Incorrect Ownership Assignment", tone: "red" },
  { value: "bmv_rejection", label: "BMV Rejection", tone: "yellow" },
  { value: "missing_signature", label: "Missing Signature", tone: "yellow" },
  { value: "missing_documentation", label: "Missing Documentation", tone: "yellow" },
  { value: "incorrect_dealership_name", label: "Incorrect Dealership Name", tone: "yellow" },
  { value: "duplicate_title_issue", label: "Duplicate Title Issue", tone: "purple" },
  { value: "lost_title", label: "Lost Title", tone: "red" },
  { value: "shipping_delivery_problem", label: "Shipping or Delivery Problem", tone: "yellow" },
  { value: "missing_customer_documentation", label: "Missing Customer Documentation", tone: "yellow" },
  { value: "title_location_unknown", label: "Unknown Title Location", tone: "red" },
  { value: "repossession_review", label: "Repossession Review", tone: "yellow" },
  { value: "other", label: "Other", tone: "slate" },
] as const);

export const CHARGE_OFF_STATUSES = optionList([
  { value: "recorded", label: "Charge-off Recorded", tone: "red" },
  { value: "repossession_review_required", label: "Repossession Review Required", tone: "yellow" },
  { value: "repossession_approved", label: "Repossession Approved", tone: "blue" },
  { value: "repossession_referral_submitted", label: "Repossession Referral Submitted", tone: "purple" },
  { value: "vehicle_recovered", label: "Vehicle Recovered", tone: "green" },
  { value: "title_processing_completed", label: "Title Processing Completed", tone: "green" },
] as const);

export const TITLE_EXCEPTION_PRIORITIES = optionList([
  { value: "low", label: "Low", tone: "slate" },
  { value: "medium", label: "Medium", tone: "yellow" },
  { value: "high", label: "High", tone: "red" },
  { value: "urgent", label: "Urgent", tone: "red" },
] as const);

export const TITLE_WAITING_ON = optionList([
  { value: "auction", label: "Auction" },
  { value: "customer", label: "Customer" },
  { value: "dealership", label: "Dealership" },
  { value: "bmv", label: "BMV" },
  { value: "lienholder", label: "Lienholder" },
  { value: "shipping", label: "Shipping / Courier" },
  { value: "employee", label: "Employee" },
  { value: "missing_document", label: "Missing Document" },
  { value: "other", label: "Other" },
] as const);

export const BMV_SUBMISSION_STATUSES = optionList([
  { value: "submitted", label: "Submitted", tone: "blue" },
  { value: "pending", label: "Pending at BMV", tone: "yellow" },
  { value: "approved", label: "Approved by BMV", tone: "green" },
  { value: "rejected", label: "Rejected by BMV", tone: "red" },
] as const);

export const PARTY_TYPES = optionList([
  { value: "dealer", label: "Dealer" },
  { value: "customer", label: "Customer" },
  { value: "agency", label: "Agency (BMV)" },
  { value: "other", label: "Other" },
] as const);

/* ---------------------------------------------------------------- transfers */

export const TRANSFER_STATUSES = optionList([
  { value: "needs_transfer", label: "Needs Transfer", tone: "yellow" },
  { value: "ready_to_process", label: "Ready to Process", tone: "yellow" },
  { value: "submitted", label: "Submitted", tone: "blue" },
  { value: "waiting_on_bmv", label: "Waiting on BMV", tone: "blue" },
  { value: "issue", label: "Issue", tone: "red" },
  { value: "completed", label: "Completed", tone: "green" },
] as const);

/* ---------------------------------------------------------------- expenses */

export const EXPENSE_CATEGORIES = optionList([
  { value: "bmv_fees", label: "BMV Fees" },
  { value: "title_fees", label: "Title Fees" },
  { value: "gas", label: "Gas" },
  { value: "travel", label: "Travel" },
  { value: "parking", label: "Parking" },
  { value: "supplies", label: "Supplies" },
  { value: "other", label: "Other" },
] as const);

export const PAYMENT_METHODS = optionList([
  { value: "company_card", label: "Company Card" },
  { value: "personal_card", label: "Personal Card" },
  { value: "cash", label: "Cash" },
  { value: "check", label: "Check" },
  { value: "ach", label: "ACH / Bank Transfer" },
  { value: "other", label: "Other" },
] as const);

export const EXPENSE_STATUSES = optionList([
  { value: "draft", label: "Draft", tone: "slate" },
  { value: "submitted", label: "Submitted", tone: "blue" },
  { value: "pending_approval", label: "Pending Approval", tone: "yellow" },
  { value: "approved", label: "Approved", tone: "green" },
  { value: "rejected", label: "Rejected", tone: "red" },
  { value: "reimbursed", label: "Reimbursed", tone: "purple" },
] as const);

export const EXPENSE_REIMBURSEMENT_METHODS = optionList([
  { value: "cash", label: "Cash" },
  { value: "check", label: "Check" },
  { value: "direct_deposit", label: "Direct Deposit" },
  { value: "other", label: "Other" },
] as const);

/* ---------------------------------------------------------------- attachments */

export const ATTACHMENT_CATEGORIES = optionList([
  { value: "original_title", label: "Original Title" },
  { value: "bmv_application", label: "BMV Application" },
  { value: "title_application", label: "Title Application" },
  { value: "reassignment_form", label: "Reassignment Form" },
  { value: "odometer_disclosure", label: "Odometer Disclosure" },
  { value: "vin_inspection", label: "VIN Inspection" },
  { value: "power_of_attorney", label: "Power of Attorney" },
  { value: "lien_release", label: "Lien Release" },
  { value: "submission_receipt", label: "Submission Receipt" },
  { value: "registration", label: "Registration" },
  { value: "customer_paperwork", label: "Customer Paperwork" },
  { value: "dealer_paperwork", label: "Dealer Paperwork" },
  { value: "supporting_document", label: "Supporting Document" },
  { value: "customer_identification", label: "Customer Identification" },
  { value: "customer_agreement", label: "Customer Agreement" },
  { value: "deal_document", label: "Deal Document" },
  { value: "vehicle_document", label: "Vehicle Document" },
  { value: "title_document", label: "Title Document" },
  { value: "title", label: "Title" },
  { value: "bmv_receipt", label: "BMV Receipt" },
  { value: "bill_of_sale", label: "Bill of Sale" },
  { value: "id", label: "ID / License" },
  { value: "insurance", label: "Insurance" },
  { value: "receipt", label: "Receipt" },
  { value: "bmv_document", label: "BMV Document" },
  { value: "bmv_form", label: "BMV Blank Form" },
  { value: "payment_proof", label: "Payment Proof" },
  { value: "temp_tag", label: "Temporary Tag Photo" },
  { value: "title_completion", label: "Title Completion Document" },
  { value: "purchase_agreement", label: "Purchase Agreement" },
  { value: "buyers_order", label: "Buyer's Order / Signed Contract" },
  { value: "buyers_guide", label: "Buyer's Guide" },
  { value: "tax_document", label: "State Tax Form / Tax Receipt" },
  { value: "deal_jacket", label: "Deal Jacket" },
  { value: "smart_form", label: "Smart State Form" },
  { value: "other", label: "Other" },
] as const);

/** Restrictive browser-side allowlist. The server re-validates every upload. */
export const ALLOWED_DOCUMENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/heic",
  "image/heif",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
] as const;

export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

/** Receipt uploads accepted on expenses. */
export const RECEIPT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/heic",
  "image/heif",
] as const;

export const RECEIPT_EXTENSIONS = [".pdf", ".jpg", ".jpeg", ".png", ".heic", ".heif"] as const;
export const RECEIPT_INPUT_ACCEPT =
  ".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif";

/* ---------------------------------------------------------------- BMV Document Center */

export const BMV_WORKFLOW_STATUSES = optionList([
  { value: "not_started", label: "Not Started", tone: "slate" },
  { value: "in_progress", label: "In Progress", tone: "blue" },
  { value: "missing_documents", label: "Missing Documents", tone: "yellow" },
  { value: "ready_for_submission", label: "Ready for Submission", tone: "purple" },
  { value: "submitted", label: "Submitted", tone: "blue" },
  { value: "completed", label: "Completed", tone: "green" },
  { value: "on_hold", label: "On Hold", tone: "red" },
] as const);

export const BMV_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/heic",
  "image/heif",
] as const;

export const BMV_DOCUMENT_EXTENSIONS = [".pdf", ".jpg", ".jpeg", ".png", ".heic", ".heif"] as const;
export const BMV_DOCUMENT_INPUT_ACCEPT =
  ".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif";

/* ---------------------------------------------------------------- earnings & pay */

export const EARNINGS_PAYMENT_METHODS = optionList([
  { value: "cash", label: "Cash" },
  { value: "check", label: "Check" },
  { value: "direct_deposit", label: "Direct Deposit" },
  { value: "other", label: "Other" },
] as const);

export const EARNINGS_PAYMENT_STATUSES = optionList([
  { value: "unpaid", label: "Unpaid", tone: "red" },
  { value: "partially_paid", label: "Partially Paid", tone: "yellow" },
  { value: "paid", label: "Paid", tone: "green" },
  { value: "overpaid", label: "Overpaid", tone: "purple" },
] as const);

/* ---------------------------------------------------------------- customer title deadlines */

export const DEADLINE_PAYMENT_STATUSES = optionList([
  { value: "not_due", label: "Not Due", tone: "slate" },
  { value: "payment_due", label: "Payment Due", tone: "yellow" },
  { value: "partially_paid", label: "Partially Paid", tone: "blue" },
  { value: "paid", label: "Paid", tone: "green" },
  { value: "payment_arrangement", label: "Payment Arrangement", tone: "purple" },
  { value: "waived_other", label: "Waived / Other", tone: "slate" },
] as const);

/* ---------------------------------------------------------------- states */

export const US_STATES = [
  { code: "AL", name: "Alabama" },
  { code: "AK", name: "Alaska" },
  { code: "AZ", name: "Arizona" },
  { code: "AR", name: "Arkansas" },
  { code: "CA", name: "California" },
  { code: "CO", name: "Colorado" },
  { code: "CT", name: "Connecticut" },
  { code: "DE", name: "Delaware" },
  { code: "DC", name: "District of Columbia" },
  { code: "FL", name: "Florida" },
  { code: "GA", name: "Georgia" },
  { code: "HI", name: "Hawaii" },
  { code: "ID", name: "Idaho" },
  { code: "IL", name: "Illinois" },
  { code: "IN", name: "Indiana" },
  { code: "IA", name: "Iowa" },
  { code: "KS", name: "Kansas" },
  { code: "KY", name: "Kentucky" },
  { code: "LA", name: "Louisiana" },
  { code: "ME", name: "Maine" },
  { code: "MD", name: "Maryland" },
  { code: "MA", name: "Massachusetts" },
  { code: "MI", name: "Michigan" },
  { code: "MN", name: "Minnesota" },
  { code: "MS", name: "Mississippi" },
  { code: "MO", name: "Missouri" },
  { code: "MT", name: "Montana" },
  { code: "NE", name: "Nebraska" },
  { code: "NV", name: "Nevada" },
  { code: "NH", name: "New Hampshire" },
  { code: "NJ", name: "New Jersey" },
  { code: "NM", name: "New Mexico" },
  { code: "NY", name: "New York" },
  { code: "NC", name: "North Carolina" },
  { code: "ND", name: "North Dakota" },
  { code: "OH", name: "Ohio" },
  { code: "OK", name: "Oklahoma" },
  { code: "OR", name: "Oregon" },
  { code: "PA", name: "Pennsylvania" },
  { code: "RI", name: "Rhode Island" },
  { code: "SC", name: "South Carolina" },
  { code: "SD", name: "South Dakota" },
  { code: "TN", name: "Tennessee" },
  { code: "TX", name: "Texas" },
  { code: "UT", name: "Utah" },
  { code: "VT", name: "Vermont" },
  { code: "VA", name: "Virginia" },
  { code: "WA", name: "Washington" },
  { code: "WV", name: "West Virginia" },
  { code: "WI", name: "Wisconsin" },
  { code: "WY", name: "Wyoming" },
];

export const STATE_CODES = US_STATES.map((state) => state.code);

export function stateLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return `${code} — ${US_STATES.find((state) => state.code === code)?.name ?? code}`;
}
