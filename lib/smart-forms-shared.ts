/** Client-safe Smart State Forms metadata and validation helpers. */

export type SmartFormCategory =
  | "physical_inspections"
  | "title_applications"
  | "dealer_reassignments"
  | "power_of_attorney"
  | "odometer_disclosures"
  | "tax_forms"
  | "registration"
  | "ownership_transfers"
  | "other";

export const SMART_FORM_CATEGORIES: Array<{ value: SmartFormCategory; label: string }> = [
  { value: "physical_inspections", label: "Physical Inspections" },
  { value: "title_applications", label: "Title Applications" },
  { value: "dealer_reassignments", label: "Dealer Reassignments" },
  { value: "power_of_attorney", label: "Power of Attorney" },
  { value: "odometer_disclosures", label: "Odometer Disclosures" },
  { value: "tax_forms", label: "Tax Forms" },
  { value: "registration", label: "Registration" },
  { value: "ownership_transfers", label: "Ownership Transfers" },
  { value: "other", label: "Other" },
];

export function smartFormCategoryLabel(value: string | null | undefined): string {
  return SMART_FORM_CATEGORIES.find((category) => category.value === value)?.label ?? "Other";
}

export const SMART_FORM_CATEGORY_VALUES = SMART_FORM_CATEGORIES.map((category) => category.value);

export const SMART_FORM_STATES: Array<{ code: string; name: string }> = [
  { code: "IN", name: "Indiana" },
  { code: "OH", name: "Ohio" },
  { code: "KY", name: "Kentucky" },
];

export function isSmartFormCategory(value: unknown): value is SmartFormCategory {
  return typeof value === "string" && (SMART_FORM_CATEGORY_VALUES as string[]).includes(value);
}

export type SmartFormFieldType = "text" | "checkbox" | "date" | "signature" | "textarea" | "confirm";

export type SmartFormOverlay = {
  /** 1-based PDF page number. Defaults to page 1. */
  page?: number;
  x: number;
  y: number;
  width: number;
  height?: number;
  fontSize?: number;
  align?: "left" | "center" | "right";
  /** Value is already preprinted on the official form (do not draw it again). */
  preprinted?: boolean;
};

export type SmartFormFieldDef = {
  key: string;
  label: string;
  type: SmartFormFieldType;
  /** Data source key, for example vehicle.vin or dealer.legalName. */
  source?: string | null;
  defaultValue?: string | boolean | null;
  /** Existing PDF AcroForm field name. */
  pdfField?: string | null;
  /** One value can populate more than one existing PDF field. */
  pdfFields?: string[];
  /** Non-fillable PDF field overlay coordinates. */
  overlay?: SmartFormOverlay | null;
  required?: boolean;
  sensitive?: boolean;
  help?: string;
  placeholder?: string;
  dateFormat?: "mmddyyyy" | "mm/dd/yyyy" | "mm-dd-yyyy";
  fontSize?: number;
  maxLength?: number;
  options?: string[];
  confirmationText?: string;
};

export type SmartFormVersionSummary = {
  id: string;
  template_id: string;
  revision: string | null;
  effective_date: string | null;
  original_filename: string;
  mime_type: string;
  file_size: number;
  content_sha256: string;
  pdf_field_names: string[];
  field_mapping: SmartFormFieldDef[];
  is_current: boolean;
  notes: string | null;
  uploaded_by: string | null;
  uploaded_by_name?: string | null;
  created_at: string;
};

export type SmartFormTemplateSummary = {
  id: string;
  state_code: string;
  state_name?: string;
  name: string;
  form_number: string;
  category: SmartFormCategory;
  category_label?: string;
  description: string | null;
  active: boolean;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  current_version: SmartFormVersionSummary | null;
  versions?: SmartFormVersionSummary[];
  version_count?: number;
  generation_count?: number;
};

export type SmartFormFieldStatus = "auto" | "manual" | "override" | "missing";

export const SMART_FORM_FIELD_STATUS_LABELS: Record<SmartFormFieldStatus, string> = {
  auto: "AUTO",
  manual: "MANUAL",
  override: "OVERRIDE",
  missing: "MISSING",
};

export const SMART_FORM_FIELD_STATUS_TONES: Record<SmartFormFieldStatus, "green" | "blue" | "purple" | "yellow"> = {
  auto: "green",
  manual: "blue",
  override: "purple",
  missing: "yellow",
};

export type SmartFormPreparedField = {
  key: string;
  label: string;
  type: SmartFormFieldType;
  value: string | boolean;
  source: string | null;
  /** Latest saved value from the source record, before any form edit. */
  source_value: string | null;
  status: SmartFormFieldStatus;
  auto: boolean;
  read_only: boolean;
  required: boolean;
  sensitive: boolean;
  help: string | null;
  placeholder: string | null;
  options: string[];
  confirmation_text: string | null;
  has_source_value: boolean;
  pdf_mapped: boolean;
  date_format: SmartFormFieldDef["dateFormat"] | null;
  max_length: number | null;
};

/**
 * Separates the saved record value from the value currently shown on the form.
 * A field can be MISSING only when the source record has no value and the
 * form also has no value. If the source record has a value, an empty or
 * different form value is an OVERRIDE, never a missing record value.
 */
export function smartFormFieldStatus(
  sourceValue: string | null | undefined,
  currentValue: string | boolean | null | undefined,
): SmartFormFieldStatus {
  const source = String(sourceValue ?? "").trim();
  const current = typeof currentValue === "boolean" ? (currentValue ? "true" : "") : String(currentValue ?? "").trim();
  if (source) return current === source ? "auto" : "override";
  return current ? "manual" : "missing";
}

export type SmartFormMissingField = {
  key: string;
  label: string;
  reason: "missing" | "confirmation_required";
};

export type SmartFormPrepareResponse = {
  template: SmartFormTemplateSummary;
  version: SmartFormVersionSummary;
  vehicle: {
    id: string;
    label: string;
    vin: string;
    year: number;
    make: string;
    model: string;
    body_style: string | null;
    exterior_color: string | null;
    dealership_location_id: string | null;
    dealership_location: string | null;
    customer_id: string | null;
    deal_id: string | null;
  };
  dealership_location: {
    id: string | null;
    name: string | null;
    street_address: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    phone: string | null;
    email: string | null;
  };
  licensed_dealer: {
    id: string;
    legal_name: string;
    dealer_number: string | null;
    fi_number: string | null;
    vendor_number: string | null;
    street_address: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    phone: string | null;
    email: string | null;
    match_reason: string;
  } | null;
  customer: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
  } | null;
  customer_info_restricted: boolean;
  employee: {
    id: string;
    name: string;
    title: string | null;
    phone: string | null;
    email: string | null;
  };
  transactions: Array<{ id: string; label: string }>;
  workflows: Array<{ id: string; label: string; state_code: string }>;
  fields: SmartFormPreparedField[];
  missing: SmartFormMissingField[];
  complete: boolean;
  issues: string[];
  file_name: string;
  generated_at: string;
};

export type SmartFormHistoryItem = {
  id: string;
  template_id: string | null;
  template_version_id: string | null;
  attachment_id: string | null;
  vehicle_id: string | null;
  vehicle_label: string | null;
  vin: string | null;
  customer_id: string | null;
  customer_name: string | null;
  deal_id: string | null;
  deal_number: string | null;
  title_transaction_id: string | null;
  bmv_workflow_id: string | null;
  state_code: string;
  form_number: string;
  form_name: string;
  category: string;
  file_name: string;
  template_revision: string | null;
  generated_by: string | null;
  generated_by_name: string | null;
  generated_at: string;
  attachment_original_filename?: string | null;
};

export function formatSmartFormDate(value: unknown, format: SmartFormFieldDef["dateFormat"] = "mmddyyyy"): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  let year = "";
  let month = "";
  let day = "";
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    year = iso[1];
    month = iso[2];
    day = iso[3];
  } else {
    const slash = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (!slash) return raw;
    month = slash[1].padStart(2, "0");
    day = slash[2].padStart(2, "0");
    year = slash[3];
  }
  const m = Number(month);
  const d = Number(day);
  const y = Number(year);
  if (!Number.isInteger(m) || !Number.isInteger(d) || !Number.isInteger(y) || m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2200) {
    return "";
  }
  if (format === "mm/dd/yyyy") return `${month}/${day}/${year}`;
  if (format === "mm-dd-yyyy") return `${month}-${day}-${year}`;
  return `${month}${day}${year}`;
}

export function smartFormFieldIsMissing(field: Pick<SmartFormFieldDef, "type" | "required" | "key" | "label">, value: unknown): boolean {
  if (!field.required) return false;
  if (field.type === "checkbox" || field.type === "confirm") {
    return !(value === true || value === "true" || value === "1" || value === "on");
  }
  return !String(value ?? "").trim();
}

export function smartFormMissingFields(
  mapping: SmartFormFieldDef[],
  values: Record<string, string | boolean>,
): SmartFormMissingField[] {
  const missing: SmartFormMissingField[] = [];
  for (const field of mapping) {
    if (!field.required) continue;
    if (smartFormFieldIsMissing(field, values[field.key])) {
      missing.push({
        key: field.key,
        label: field.label,
        reason: field.type === "checkbox" || field.type === "confirm" ? "confirmation_required" : "missing",
      });
    }
  }
  return missing;
}

export function safeSmartFormFilename(name: string, fallback = "State_Form.pdf"): string {
  const cleaned = String(name || fallback)
    .replace(/[^A-Za-z0-9._ -]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 140);
  return cleaned.toLowerCase().endsWith(".pdf") ? cleaned : `${cleaned || "State_Form"}.pdf`;
}
