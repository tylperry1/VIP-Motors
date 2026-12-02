export const APP_NAME = "VIP Motors Title Tracker";

export type TitleStatus =
  | "awaiting_title"
  | "title_received"
  | "needs_processing"
  | "submitted_bmv"
  | "issue_rejection"
  | "title_issued"
  | "completed";

type StatusDefinition = {
  value: TitleStatus;
  label: string;
  tone: "yellow" | "blue" | "red" | "green";
};

export const TITLE_STATUSES: StatusDefinition[] = [
  { value: "awaiting_title", label: "Awaiting Title", tone: "yellow" },
  { value: "title_received", label: "Title Received", tone: "blue" },
  { value: "needs_processing", label: "Needs Processing", tone: "blue" },
  { value: "submitted_bmv", label: "Submitted to BMV", tone: "blue" },
  { value: "issue_rejection", label: "Issue / Rejection", tone: "red" },
  { value: "title_issued", label: "Title Issued", tone: "green" },
  { value: "completed", label: "Completed", tone: "green" },
];

export const TITLE_STATUS_VALUES = TITLE_STATUSES.map((status) => status.value);

export function statusLabel(value: string): string {
  return TITLE_STATUSES.find((status) => status.value === value)?.label ?? value;
}

export function statusTone(value: string): StatusDefinition["tone"] {
  return TITLE_STATUSES.find((status) => status.value === value)?.tone ?? "blue";
}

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
  { value: "other", label: "Other" },
] as const;

export type TitleSource = (typeof TITLE_SOURCES)[number]["value"];

export const TITLE_SOURCE_VALUES = TITLE_SOURCES.map((source) => source.value);

export function titleSourceLabel(value: string | null): string {
  if (!value) return "—";
  return TITLE_SOURCES.find((source) => source.value === value)?.label ?? value;
}

export const DOCUMENT_CATEGORIES = [
  { value: "original_title", label: "Original Title" },
  { value: "reassigned_title", label: "Reassigned Title" },
  { value: "bill_of_sale", label: "Bill of Sale" },
  { value: "purchase_documents", label: "Purchase Documents" },
  { value: "st_108", label: "ST-108" },
  { value: "st_921", label: "ST-921" },
  { value: "power_of_attorney", label: "Power of Attorney" },
  { value: "odometer_disclosure", label: "Odometer Disclosure" },
  { value: "vin_inspection", label: "VIN Inspection" },
  { value: "customer_id", label: "Customer ID" },
  { value: "other", label: "Other" },
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number]["value"];

export const DOCUMENT_CATEGORY_VALUES = DOCUMENT_CATEGORIES.map((category) => category.value);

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

export const PAGE_SIZE_DEFAULT = 10;
