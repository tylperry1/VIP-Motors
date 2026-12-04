export const APP_NAME = "VIP Motors Title Tracker";

export type TitleStatus =
  | "ready_to_process"
  | "issue"
  | "not_completed"
  | "completed"
  | "waiting_on_bmv"
  | "title_out"
  | "waiting_on_documents"
  | "awaiting_title"
  | "title_received"
  | "needs_processing"
  | "submitted_bmv"
  | "issue_rejection"
  | "title_issued";

type StatusDefinition = {
  value: TitleStatus;
  label: string;
  tone: "yellow" | "blue" | "red" | "green";
  /** Statuses carried over from the previous version, kept so old records stay readable. */
  legacy?: boolean;
};

export const TITLE_STATUSES: StatusDefinition[] = [
  { value: "ready_to_process", label: "Ready To Process", tone: "yellow" },
  { value: "issue", label: "Issue", tone: "red" },
  { value: "not_completed", label: "NOT COMPLETED", tone: "red" },
  { value: "completed", label: "Completed", tone: "green" },
  { value: "waiting_on_bmv", label: "Waiting on BMV", tone: "blue" },
  { value: "title_out", label: "Title Out", tone: "blue" },
  { value: "waiting_on_documents", label: "Waiting on Documents", tone: "yellow" },
  { value: "awaiting_title", label: "Awaiting Title (legacy)", tone: "yellow", legacy: true },
  { value: "title_received", label: "Title Received (legacy)", tone: "blue", legacy: true },
  { value: "needs_processing", label: "Needs Processing (legacy)", tone: "blue", legacy: true },
  { value: "submitted_bmv", label: "Submitted to BMV (legacy)", tone: "blue", legacy: true },
  { value: "issue_rejection", label: "Issue / Rejection (legacy)", tone: "red", legacy: true },
  { value: "title_issued", label: "Title Issued (legacy)", tone: "green", legacy: true },
];

export const TITLE_STATUS_VALUES = TITLE_STATUSES.map((status) => status.value);

export function statusLabel(value: string): string {
  return TITLE_STATUSES.find((status) => status.value === value)?.label ?? value;
}

export function statusTone(value: string): StatusDefinition["tone"] {
  return TITLE_STATUSES.find((status) => status.value === value)?.tone ?? "blue";
}

export type TotalLossStatus =
  | "newly_reported"
  | "waiting_on_insurance"
  | "insurance_approved"
  | "awaiting_settlement_check"
  | "awaiting_lienholder_payoff"
  | "awaiting_title"
  | "title_received"
  | "completed";

export type TotalLossStatusDefinition = {
  value: TotalLossStatus;
  label: string;
  tone: "slate" | "yellow" | "blue" | "purple" | "green";
};

export const TOTAL_LOSS_STATUSES: TotalLossStatusDefinition[] = [
  { value: "newly_reported", label: "Newly Reported", tone: "yellow" },
  { value: "waiting_on_insurance", label: "Waiting on Insurance", tone: "blue" },
  { value: "insurance_approved", label: "Insurance Approved", tone: "purple" },
  { value: "awaiting_settlement_check", label: "Awaiting Settlement Check", tone: "yellow" },
  { value: "awaiting_lienholder_payoff", label: "Awaiting Lienholder Payoff", tone: "yellow" },
  { value: "awaiting_title", label: "Awaiting Title", tone: "blue" },
  { value: "title_received", label: "Title Received", tone: "purple" },
  { value: "completed", label: "Completed", tone: "green" },
];

export const TOTAL_LOSS_STATUS_VALUES: string[] = TOTAL_LOSS_STATUSES.map((status) => status.value);

export function totalLossStatusLabel(value: string): string {
  return TOTAL_LOSS_STATUSES.find((status) => status.value === value)?.label ?? value;
}

export function totalLossStatusTone(value: string): TotalLossStatusDefinition["tone"] {
  return TOTAL_LOSS_STATUSES.find((status) => status.value === value)?.tone ?? "blue";
}

export const TOTAL_LOSS_CONTACT_METHODS = [
  { value: "phone", label: "Phone" },
  { value: "email", label: "Email" },
  { value: "text", label: "Text Message" },
  { value: "mail", label: "Mail" },
  { value: "in_person", label: "In Person" },
  { value: "other", label: "Other" },
] as const;

export type TotalLossContactMethod = (typeof TOTAL_LOSS_CONTACT_METHODS)[number]["value"];

export const TOTAL_LOSS_CONTACT_METHOD_VALUES = TOTAL_LOSS_CONTACT_METHODS.map((method) => method.value);

export function totalLossContactMethodLabel(value: string): string {
  return TOTAL_LOSS_CONTACT_METHODS.find((method) => method.value === value)?.label ?? value;
}

export const RECORD_NOTE_LABELS = {
  vehicle: "Vehicle",
  deal: "Deal",
  total_loss: "Total-loss case",
  expense: "Expense",
  customer: "Customer",
} as const;

export const CUSTOMER_NOTE_TYPES = [
  { value: "note", label: "Note" },
  { value: "phone", label: "Phone Call" },
  { value: "email", label: "Email" },
  { value: "text", label: "Text Message" },
  { value: "meeting", label: "Meeting" },
  { value: "other", label: "Other" },
] as const;

export type SaleStatus = "in_inventory" | "sold";

export const SALE_STATUSES: { value: SaleStatus; label: string }[] = [
  { value: "in_inventory", label: "In Inventory" },
  { value: "sold", label: "Sold" },
];

export const SALE_STATUS_VALUES = SALE_STATUSES.map((status) => status.value);

export function saleStatusLabel(value: string): string {
  return SALE_STATUSES.find((status) => status.value === value)?.label ?? value;
}

export const TITLE_SOURCES = [
  { value: "auction", label: "Auction" },
  { value: "trade_in", label: "Trade-in" },
  { value: "customer", label: "Customer" },
  { value: "repossession", label: "Repossession" },
  { value: "other", label: "Other" },
] as const;

export type TitleSource = (typeof TITLE_SOURCES)[number]["value"];

export const TITLE_SOURCE_VALUES = TITLE_SOURCES.map((source) => source.value);

export function titleSourceLabel(value: string | null): string {
  if (!value) return "—";
  return TITLE_SOURCES.find((source) => source.value === value)?.label ?? value;
}

export const DOCUMENT_CATEGORIES = [
  { value: "bmv_receipt", label: "BMV Receipt" },
  { value: "title_application", label: "Title Application" },
  { value: "original_title", label: "Original Title" },
  { value: "returned_title", label: "Returned Title" },
  { value: "customer_paperwork", label: "Customer Paperwork" },
  { value: "power_of_attorney", label: "Power of Attorney" },
  { value: "tax_form", label: "Tax Form" },
  { value: "bill_of_sale", label: "Bill of Sale" },
  { value: "reassigned_title", label: "Reassigned Title" },
  { value: "purchase_documents", label: "Purchase Documents" },
  { value: "st_108", label: "ST-108" },
  { value: "st_921", label: "ST-921" },
  { value: "odometer_disclosure", label: "Odometer Disclosure" },
  { value: "vin_inspection", label: "VIN Inspection" },
  { value: "customer_id", label: "Customer ID" },
  { value: "receipt", label: "Receipt" },
  { value: "insurance_paperwork", label: "Insurance Paperwork" },
  { value: "settlement_letter", label: "Settlement Letter" },
  { value: "valuation_report", label: "Valuation Report" },
  { value: "payoff_statement", label: "Payoff Statement" },
  { value: "insurance_payment", label: "Insurance Payment Documentation" },
  { value: "title_document", label: "Title Documents" },
  { value: "customer_correspondence", label: "Customer Correspondence" },
  { value: "other", label: "Other" },
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number]["value"];

export const DOCUMENT_CATEGORY_VALUES = DOCUMENT_CATEGORIES.map((category) => category.value);

export const EXPENSE_DOCUMENT_CATEGORIES = [
  { value: "receipt", label: "Receipt" },
  { value: "bmv_receipt", label: "BMV Receipt" },
  { value: "tax_form", label: "Tax Form" },
  { value: "other", label: "Other" },
] as const;

export const TOTAL_LOSS_DOCUMENT_CATEGORIES = [
  { value: "insurance_paperwork", label: "Insurance Paperwork" },
  { value: "settlement_letter", label: "Settlement Letters" },
  { value: "valuation_report", label: "Valuation Reports" },
  { value: "payoff_statement", label: "Payoff Statements" },
  { value: "insurance_payment", label: "Insurance Payment Documentation" },
  { value: "title_document", label: "Title Documents" },
  { value: "bmv_receipt", label: "BMV Receipts" },
  { value: "customer_correspondence", label: "Customer Correspondence" },
  { value: "other", label: "Other" },
] as const;

export const TITLE_OUT_DOCUMENT_CATEGORIES = [
  { value: "bmv_receipt", label: "BMV Receipt" },
  { value: "title_application", label: "Title Application" },
  { value: "returned_title", label: "Returned Title" },
  { value: "customer_paperwork", label: "Customer Paperwork" },
  { value: "power_of_attorney", label: "Power of Attorney" },
  { value: "tax_form", label: "Tax Form" },
  { value: "other", label: "Other" },
] as const;

export function documentCategoryLabel(value: string): string {
  return DOCUMENT_CATEGORIES.find((category) => category.value === value)?.label ?? value;
}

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
] as const;

export const STATE_CODES = US_STATES.map((state) => state.code);

/** Indiana, Ohio and Kentucky are pinned first in pickers. */
export const PRIORITY_STATE_CODES = ["IN", "OH", "KY"] as const;

export const PAYMENT_METHODS = [
  { value: "company_card", label: "Company Card" },
  { value: "personal_card", label: "Personal Card" },
  { value: "cash", label: "Cash" },
  { value: "check", label: "Check" },
  { value: "ach", label: "ACH / Bank Transfer" },
  { value: "other", label: "Other" },
] as const;

export const PAYMENT_METHOD_VALUES = PAYMENT_METHODS.map((method) => method.value);

export function paymentMethodLabel(value: string | null): string {
  if (!value) return "—";
  return PAYMENT_METHODS.find((method) => method.value === value)?.label ?? value;
}

export const EXPENSE_CATEGORIES = [
  { value: "bmv_fees", label: "BMV Fees" },
  { value: "title_fees", label: "Title Fees" },
  { value: "registration", label: "Registration" },
  { value: "gas", label: "Gas" },
  { value: "parking", label: "Parking" },
  { value: "travel", label: "Travel" },
  { value: "general_dealership", label: "General Dealership Expense" },
  { value: "other", label: "Other" },
] as const;

export const EXPENSE_CATEGORY_VALUES = EXPENSE_CATEGORIES.map((category) => category.value);

export function expenseCategoryLabel(value: string): string {
  return EXPENSE_CATEGORIES.find((category) => category.value === value)?.label ?? value;
}

export const REIMBURSEMENT_STATUSES = [
  { value: "not_requested", label: "Not Submitted", tone: "slate" },
  { value: "pending", label: "Outstanding", tone: "yellow" },
  { value: "reimbursed", label: "Reimbursed", tone: "green" },
  { value: "denied", label: "Not Reimbursable", tone: "red" },
] as const;

export type ReimbursementStatus = (typeof REIMBURSEMENT_STATUSES)[number]["value"];

export const REIMBURSEMENT_STATUS_VALUES = REIMBURSEMENT_STATUSES.map((status) => status.value);

export function reimbursementStatusLabel(value: string): string {
  return REIMBURSEMENT_STATUSES.find((status) => status.value === value)?.label ?? value;
}

export const TITLE_SUBMISSION_STATUSES = [
  { value: "preparing", label: "Preparing", tone: "yellow" },
  { value: "submitted", label: "Submitted", tone: "blue" },
  { value: "waiting", label: "Waiting on BMV", tone: "blue" },
  { value: "received", label: "Received", tone: "green" },
  { value: "completed", label: "Completed", tone: "green" },
  { value: "issue", label: "Issue", tone: "red" },
] as const;

export type TitleSubmissionStatus = (typeof TITLE_SUBMISSION_STATUSES)[number]["value"];

export const TITLE_SUBMISSION_STATUS_VALUES = TITLE_SUBMISSION_STATUSES.map((status) => status.value);

export function titleSubmissionStatusLabel(value: string): string {
  return TITLE_SUBMISSION_STATUSES.find((status) => status.value === value)?.label ?? value;
}

export const TITLE_SUBMISSION_ORIGINS = [
  { value: "standard", label: "Standard Title" },
  { value: "repossession", label: "Repossession" },
] as const;

export type TitleSubmissionOrigin = (typeof TITLE_SUBMISSION_ORIGINS)[number]["value"];

export const TITLE_SUBMISSION_ORIGIN_VALUES: TitleSubmissionOrigin[] = TITLE_SUBMISSION_ORIGINS.map(
  (origin) => origin.value,
);

/** Narrows a request value before it reaches the origin check constraint. */
export function isTitleSubmissionOrigin(value: unknown): value is TitleSubmissionOrigin {
  return TITLE_SUBMISSION_ORIGIN_VALUES.some((origin) => origin === value);
}

export const PAGE_SIZE_DEFAULT = 10;
