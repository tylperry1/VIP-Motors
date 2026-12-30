import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFRadioGroup,
  PDFTextField,
} from "pdf-lib";
import { ApiError } from "./api";
import { accessHas, type AccessContext } from "./access";
import { createAttachment, linkAttachmentToTransaction, type Attachment } from "./attachments";
import type { SessionUser } from "./auth";
import { putStoredDocument, readStoredDocument } from "./blob";
import { MAX_DOCUMENT_BYTES, US_STATES } from "./constants";
import { query, withTransaction } from "./db";
import { accessLocationScope, locationScopeClause } from "./location-filter";
import { isUuid } from "./validation";
import { searchVehicleOptions } from "./vehicles";
import {
  SMART_FORM_CATEGORIES,
  SMART_FORM_CATEGORY_VALUES,
  SMART_FORM_STATES,
  formatSmartFormDate,
  isSmartFormCategory,
  safeSmartFormFilename,
  smartFormCategoryLabel,
  smartFormFieldStatus,
  smartFormMissingFields,
  type SmartFormCategory,
  type SmartFormFieldDef,
  type SmartFormHistoryItem,
  type SmartFormMissingField,
  type SmartFormPreparedField,
  type SmartFormPrepareResponse,
  type SmartFormTemplateSummary,
  type SmartFormVersionSummary,
} from "./smart-forms-shared";
import { fillSmartFormPdf } from "./smart-forms-pdf";

const ALLOWED_FIELD_TYPES = ["text", "checkbox", "date", "signature", "textarea", "confirm"] as const;
const ALLOWED_DATE_FORMATS = ["mmddyyyy", "mm/dd/yyyy", "mm-dd-yyyy"] as const;
const ALLOWED_ALIGN = ["left", "center", "right"] as const;

export const SMART_FORM_SOURCE_KEYS = [
  "vehicle.year",
  "vehicle.make",
  "vehicle.model",
  "vehicle.vin",
  "vehicle.mileage",
  "vehicle.color",
  "vehicle.licensePlate",
  "vehicle.bodyType",
  "customer.firstName",
  "customer.lastName",
  "customer.companyName",
  "customer.fullName",
  "customer.ownerName",
  "customer.address",
  "customer.city",
  "customer.state",
  "customer.zip",
  "customer.phone",
  "customer.email",
  "customer.idNumber",
  "dealer.legalName",
  "dealer.licenseNumber",
  "dealer.fiNumber",
  "dealer.vendorNumber",
  "dealer.address",
  "dealer.city",
  "dealer.state",
  "dealer.zip",
  "dealer.phone",
  "dealer.email",
  "employee.name",
  "employee.title",
  "employee.phone",
  "employee.email",
  "location.name",
  "location.address",
  "location.city",
  "location.state",
  "location.zip",
  "location.phone",
  "location.email",
] as const;

const SOURCE_KEY_SET = new Set<string>(SMART_FORM_SOURCE_KEYS);
const STATE_NAME_BY_CODE = new Map(US_STATES.map((state) => [state.code, state.name]));

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function textOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function parseJsonArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function storedMapping(value: unknown): SmartFormFieldDef[] {
  const list = parseJsonArray(value);
  return list.filter((item): item is SmartFormFieldDef => Boolean(item) && typeof item === "object" && typeof (item as SmartFormFieldDef).key === "string");
}

/** Validates administrator-supplied field mapping JSON before saving it. */
export function validateSmartFormMapping(input: unknown): SmartFormFieldDef[] {
  const raw = typeof input === "string" ? parseJsonArray(input) : input;
  if (!Array.isArray(raw)) throw new ApiError(400, "Field mapping must be a JSON array.");
  if (raw.length > 150) throw new ApiError(400, "Field mapping cannot contain more than 150 fields.");
  const seen = new Set<string>();
  const fields: SmartFormFieldDef[] = [];
  for (const [index, item] of raw.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ApiError(400, `Mapping row ${index + 1} must be an object.`);
    }
    const row = item as Record<string, unknown>;
    const key = String(row.key ?? "").trim();
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(key)) {
      throw new ApiError(400, `Mapping row ${index + 1} has an invalid key. Use lowercase letters, numbers and underscores.`);
    }
    if (seen.has(key)) throw new ApiError(400, `Mapping key "${key}" is duplicated.`);
    seen.add(key);
    const label = String(row.label ?? "").trim();
    if (!label || label.length > 140) throw new ApiError(400, `Mapping row ${index + 1} needs a label (140 characters max).`);
    const type = String(row.type ?? "text").trim();
    if (!(ALLOWED_FIELD_TYPES as readonly string[]).includes(type)) {
      throw new ApiError(400, `Mapping field "${key}" has an invalid type.`);
    }
    const source = textOrNull(row.source);
    if (source && !SOURCE_KEY_SET.has(source)) {
      throw new ApiError(400, `Mapping field "${key}" uses unknown source "${source}".`);
    }
    const pdfField = textOrNull(row.pdfField);
    const pdfFields = Array.isArray(row.pdfFields)
      ? row.pdfFields.map((value) => String(value ?? "").trim()).filter(Boolean)
      : [];
    let overlay: SmartFormFieldDef["overlay"] = null;
    if (row.overlay && typeof row.overlay === "object" && !Array.isArray(row.overlay)) {
      const ov = row.overlay as Record<string, unknown>;
      const x = Number(ov.x);
      const y = Number(ov.y);
      const width = Number(ov.width);
      if (![x, y, width].every(Number.isFinite) || width <= 0) {
        throw new ApiError(400, `Mapping field "${key}" has invalid overlay coordinates.`);
      }
      const page = ov.page === undefined ? 1 : Number(ov.page);
      if (!Number.isInteger(page) || page < 1) throw new ApiError(400, `Mapping field "${key}" has an invalid overlay page.`);
      const fontSize = ov.fontSize === undefined ? undefined : Number(ov.fontSize);
      if (fontSize !== undefined && (!Number.isFinite(fontSize) || fontSize < 4 || fontSize > 24)) {
        throw new ApiError(400, `Mapping field "${key}" has an invalid overlay font size.`);
      }
      const align = ov.align === undefined ? undefined : String(ov.align);
      if (align !== undefined && !(ALLOWED_ALIGN as readonly string[]).includes(align)) {
        throw new ApiError(400, `Mapping field "${key}" has an invalid overlay alignment.`);
      }
      overlay = {
        page,
        x,
        y,
        width,
        ...(ov.height !== undefined && Number.isFinite(Number(ov.height)) ? { height: Number(ov.height) } : {}),
        ...(fontSize !== undefined ? { fontSize } : {}),
        ...(align !== undefined ? { align: align as "left" | "center" | "right" } : {}),
        ...(ov.preprinted === true ? { preprinted: true } : {}),
      };
    }
    const dateFormat = textOrNull(row.dateFormat);
    if (dateFormat && !(ALLOWED_DATE_FORMATS as readonly string[]).includes(dateFormat)) {
      throw new ApiError(400, `Mapping field "${key}" has an invalid date format.`);
    }
    const fontSize = row.fontSize === undefined ? undefined : Number(row.fontSize);
    if (fontSize !== undefined && (!Number.isFinite(fontSize) || fontSize < 4 || fontSize > 24)) {
      throw new ApiError(400, `Mapping field "${key}" has an invalid font size.`);
    }
    const maxLength = row.maxLength === undefined ? undefined : Number(row.maxLength);
    if (maxLength !== undefined && (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > 1000)) {
      throw new ApiError(400, `Mapping field "${key}" has an invalid max length.`);
    }
    const defaultValue = row.defaultValue;
    if (defaultValue !== undefined && defaultValue !== null && typeof defaultValue !== "string" && typeof defaultValue !== "boolean") {
      throw new ApiError(400, `Mapping field "${key}" has an invalid default value.`);
    }
    fields.push({
      key,
      label,
      type: type as SmartFormFieldDef["type"],
      source,
      pdfField,
      pdfFields,
      overlay,
      required: row.required === true,
      sensitive: row.sensitive === true,
      help: textOrNull(row.help)?.slice(0, 300) ?? undefined,
      placeholder: textOrNull(row.placeholder)?.slice(0, 140) ?? undefined,
      dateFormat: dateFormat ? (dateFormat as SmartFormFieldDef["dateFormat"]) : undefined,
      fontSize: fontSize !== undefined ? fontSize : undefined,
      maxLength: maxLength !== undefined ? maxLength : undefined,
      options: Array.isArray(row.options) ? row.options.map((value) => String(value)).filter(Boolean) : undefined,
      confirmationText: textOrNull(row.confirmationText)?.slice(0, 500) ?? undefined,
      defaultValue: defaultValue === undefined ? null : (defaultValue as string | boolean | null),
    });
  }
  return fields;
}

const IN_OWNER_FIELDS: SmartFormFieldDef[] = [
  { key: "owner_name", label: "Owner / company name", type: "text", source: "customer.ownerName", pdfField: "Name last first middle initial or company name", required: true, fontSize: 10, help: "Use company name or last name, first name, middle initial." },
  { key: "owner_address", label: "Owner street address", type: "text", source: "customer.address", pdfField: "Address number and street", required: true, fontSize: 10 },
  { key: "owner_city", label: "Owner city", type: "text", source: "customer.city", pdfField: "City", required: true, fontSize: 10 },
  { key: "owner_state", label: "Owner state", type: "text", source: "customer.state", pdfField: "State", required: true, fontSize: 10, maxLength: 2 },
  { key: "owner_zip", label: "Owner ZIP code", type: "text", source: "customer.zip", pdfField: "ZIP Code", required: true, fontSize: 10 },
];

const OH_OWNER_FIELDS: SmartFormFieldDef[] = [
  { key: "owner_name", label: "Owner full name", type: "text", source: "customer.ownerName", pdfField: "Owner Name", required: true, fontSize: 9 },
  { key: "owner_id", label: "Driver license / ID number (optional)", type: "text", source: "customer.idNumber", pdfField: "Owner ID Optional", required: false, sensitive: true, fontSize: 9, help: "Only enter a driver license or ID number when it is available and authorized. VIP Motors does not store this on the vehicle or customer record." },
  { key: "owner_address", label: "Owner street address", type: "text", source: "customer.address", pdfField: "Owner Street Address", required: true, fontSize: 9 },
  { key: "owner_city", label: "Owner city", type: "text", source: "customer.city", pdfField: "Owner City", required: true, fontSize: 9 },
  { key: "owner_state", label: "Owner state", type: "text", source: "customer.state", pdfField: "Owner State", required: true, fontSize: 9, maxLength: 2 },
  { key: "owner_zip", label: "Owner ZIP code", type: "text", source: "customer.zip", pdfField: "Owner ZIP", required: true, fontSize: 9 },
];

const IN_MAPPING: SmartFormFieldDef[] = [
  ...IN_OWNER_FIELDS,
  { key: "vehicle_vin", label: "VIN / identification number", type: "text", source: "vehicle.vin", pdfField: "Identification Number_1", required: true, fontSize: 10, placeholder: "17-character VIN" },
  { key: "vehicle_year", label: "Vehicle year", type: "text", source: "vehicle.year", pdfField: "YearRow1", required: true, fontSize: 10 },
  { key: "vehicle_make", label: "Vehicle make", type: "text", source: "vehicle.make", pdfField: "MakeRow1", required: true, fontSize: 10 },
  { key: "vehicle_model", label: "Vehicle model", type: "text", source: "vehicle.model", pdfField: "ModelRow1", required: true, fontSize: 10 },
  { key: "vehicle_type", label: "Vehicle type / body style", type: "text", source: "vehicle.bodyType", pdfField: "TypeRow1", required: true, fontSize: 10, help: "Comes from the vehicle body style. Enter it if it is not recorded." },
  { key: "vehicle_plate", label: "Plate number / state (if available)", type: "text", source: "vehicle.licensePlate", pdfField: "Plate Number  StateRow1", required: false, fontSize: 10, help: "The current vehicle record does not store a license plate; enter it if shown on the vehicle." },
  { key: "watercraft_registration", label: "Watercraft registration number (if applicable)", type: "text", pdfField: "Watercraft Registration Number if applicableRow1", required: false, fontSize: 10 },
  { key: "finding_engine", label: "Inspection finding: engine / motor", type: "text", pdfField: "Engine  Motor", required: false, fontSize: 9 },
  { key: "finding_transmission", label: "Inspection finding: transmission", type: "text", pdfField: "Transmission", required: false, fontSize: 9 },
  { key: "finding_body", label: "Inspection finding: body / chassis", type: "text", pdfField: "Body Chassis", required: false, fontSize: 9 },
  { key: "finding_front", label: "Inspection finding: front assembly", type: "text", pdfField: "Front Assembly", required: false, fontSize: 9 },
  { key: "finding_rear", label: "Inspection finding: rear clip", type: "text", pdfField: "Rear Clip", required: false, fontSize: 9 },
  { key: "finding_frame", label: "Inspection finding: frame", type: "text", pdfField: "Frame", required: false, fontSize: 9 },
  { key: "finding_other", label: "Other inspection findings", type: "text", pdfField: "Other specify", required: false, fontSize: 9 },
  { key: "inspection_date", label: "Actual inspection date", type: "date", pdfFields: ["Date Check Performed mmddyyyy", "Date mmddyyyy"], required: true, dateFormat: "mmddyyyy", fontSize: 10, help: "Enter the actual date the physical inspection is performed. This is never filled automatically." },
  { key: "id_verified", label: "Identification number inspection performed", type: "checkbox", pdfField: "Identification Number", required: true, confirmationText: "I performed the identification number inspection and verified the VIN / identification number on the vehicle." },
  { key: "id_none", label: "No identification number found", type: "checkbox", pdfField: "NONE Select if no identification number found", required: false, confirmationText: "Select only if no identification number was found during the physical inspection." },
  { key: "comments", label: "Comments", type: "textarea", pdfField: "Comments", required: false, fontSize: 9 },
  { key: "inspector_name", label: "Inspector printed name", type: "text", source: "employee.name", pdfField: "Printed Name", required: true, fontSize: 10 },
  { key: "inspector_title", label: "Inspector title", type: "text", source: "employee.title", pdfField: "Title", required: false, fontSize: 10, help: "Comes from the employee profile job title when recorded." },
  { key: "inspector_signature", label: "Inspector signature", type: "signature", pdfField: "Signature of Inspector", required: true, fontSize: 10, placeholder: "Type your full name to sign", help: "Typed signature of the authorized inspector. The form is not signed automatically." },
  { key: "dealer_name", label: "Dealership / branch name", type: "text", source: "dealer.legalName", pdfField: "Police Department  Branch  Dealership", required: true, fontSize: 9 },
  { key: "dealer_number", label: "Dealer number", type: "text", source: "dealer.licenseNumber", pdfField: "Badge Branch Dealer Number", required: true, fontSize: 9 },
  { key: "dealer_city", label: "Dealership city", type: "text", source: "dealer.city", pdfField: "City_2", required: true, fontSize: 9 },
  { key: "dealer_state", label: "Dealership state", type: "text", source: "dealer.state", pdfField: "State_2", required: true, fontSize: 9, maxLength: 2 },
  { key: "dealer_zip", label: "Dealership ZIP code", type: "text", source: "dealer.zip", pdfField: "ZIP Code_2", required: true, fontSize: 9 },
  { key: "dealer_phone", label: "Dealership telephone", type: "text", source: "dealer.phone", pdfField: "Telephone Number", required: false, fontSize: 9 },
  { key: "dealer_email", label: "Dealership email", type: "text", source: "dealer.email", pdfField: "Email", required: false, fontSize: 9 },
  { key: "inspector_certification", label: "Inspector certification", type: "confirm", required: true, confirmationText: "I certify that I am authorized to perform this inspection and that the information entered on this form is true and complete. I understand this electronic confirmation is not a substitute for any required signature or legal declaration." },
];

const OH_MAPPING: SmartFormFieldDef[] = [
  { key: "vehicle_vin", label: "VIN", type: "text", source: "vehicle.vin", pdfField: "VIN", required: true, fontSize: 9 },
  { key: "vehicle_make", label: "Vehicle make", type: "text", source: "vehicle.make", pdfField: "Make", required: true, fontSize: 9 },
  { key: "vehicle_model", label: "Vehicle model", type: "text", source: "vehicle.model", pdfField: "Model", required: true, fontSize: 9 },
  { key: "vehicle_body_type", label: "Body type", type: "text", source: "vehicle.bodyType", pdfField: "Body Type", required: true, fontSize: 9 },
  { key: "vehicle_mileage", label: "Mileage", type: "text", source: "vehicle.mileage", pdfField: "Mileage", required: true, fontSize: 9, help: "Mileage is not stored on the current vehicle record. Enter the odometer reading from the vehicle." },
  ...OH_OWNER_FIELDS,
  { key: "dealer_name", label: "Dealership legal name", type: "text", source: "dealer.legalName", overlay: { page: 1, x: 32, y: 433, width: 318, fontSize: 9, align: "center" }, required: true, fontSize: 9 },
  { key: "dealer_number", label: "Dealer permit number", type: "text", source: "dealer.licenseNumber", overlay: { page: 1, x: 356, y: 430, width: 204, fontSize: 9, align: "center" }, required: true, fontSize: 9 },
  { key: "dealer_address", label: "Dealership street address", type: "text", source: "dealer.address", overlay: { page: 1, x: 36, y: 409, width: 314, fontSize: 9 }, required: true, fontSize: 9 },
  { key: "dealer_city", label: "Dealership city", type: "text", source: "dealer.city", overlay: { page: 1, x: 248, y: 409, width: 190, fontSize: 9, align: "center" }, required: true, fontSize: 9 },
  { key: "dealer_state", label: "Dealership state", type: "text", source: "dealer.state", overlay: { page: 1, x: 0, y: 0, width: 1, preprinted: true }, required: true, fontSize: 9, maxLength: 2, help: "The official Ohio form preprints OH. Validated against the linked dealer record." },
  { key: "dealer_zip", label: "Dealership ZIP code", type: "text", source: "dealer.zip", overlay: { page: 1, x: 486, y: 408, width: 54, fontSize: 9 }, required: true, fontSize: 9 },
  { key: "inspector_name", label: "Inspector name", type: "text", source: "employee.name", pdfField: "Inspector Name", required: true, fontSize: 9 },
  { key: "inspector_position", label: "Inspector position at dealership", type: "text", source: "employee.title", overlay: { page: 1, x: 420, y: 383.5, width: 120, fontSize: 9 }, required: true, fontSize: 9, help: "Position / job title of the person performing the inspection. Enter it if the employee profile has no job title." },
  { key: "inspection_date", label: "Actual inspection date", type: "date", pdfField: "Inspection Date", required: true, dateFormat: "mm/dd/yyyy", fontSize: 9, help: "Enter the actual date the inspection is performed. This is never filled automatically." },
  { key: "licensed_location_confirmed", label: "Licensed inspection location confirmation", type: "confirm", required: true, confirmationText: "I confirm this inspection will occur at the selected dealership's licensed location shown above, not at another dealership's default location." },
  { key: "inspector_certification", label: "Inspector certification", type: "confirm", required: true, confirmationText: "I certify that I am authorized to perform this inspection and that the information entered on this form is true and complete. I understand this electronic confirmation is not a substitute for any required signature or legal declaration." },
  { key: "inspector_signature", label: "Signature of person performing inspection (typed)", type: "signature", pdfField: "Inspector Signature Typed", required: true, fontSize: 9, placeholder: "Type your full name to sign", help: "Typed signature of the person performing the inspection. The form is not signed automatically." },
];

const DEFAULT_SMART_FORMS: Array<{
  state_code: string;
  name: string;
  form_number: string;
  category: SmartFormCategory;
  description: string;
  revision: string;
  file: string;
  notes: string;
  mapping: SmartFormFieldDef[];
}> = [
  {
    state_code: "IN",
    name: "Physical Inspection of a Vehicle or Watercraft",
    form_number: "39530",
    category: "physical_inspections",
    description: "Indiana State Form 39530 (R9 / 9-24). Physical inspection of a vehicle or watercraft.",
    revision: "R9 / 9-24",
    file: "IN OOS Inspection.pdf",
    notes: "Official Indiana State Form 39530 (R9 / 9-24) reference PDF. Stale sample values and the pre-checked identification box are cleared before every fill.",
    mapping: IN_MAPPING,
  },
  {
    state_code: "OH",
    name: "Out of State Motor Vehicle Physical Inspection",
    form_number: "4334",
    category: "physical_inspections",
    description: "Ohio BMV Form 4334. Out of state motor vehicle physical inspection.",
    revision: "BMV 4334",
    file: "OH_OOS_Fillable.pdf",
    notes: "Official Ohio BMV 4334 reference PDF. Scanned form background with AcroForm fields and coordinate overlays for the dealership and inspector position blocks. Stale FreeText annotations are removed before every fill.",
    mapping: OH_MAPPING,
  },
];

async function extractPdfInfo(bytes: Buffer): Promise<{ pageCount: number; fieldNames: string[] }> {
  if (bytes.length < 5 || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new ApiError(400, "The uploaded file is not a valid PDF.");
  }
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new ApiError(400, "File exceeds the 25 MB limit.");
  let pdf;
  try {
    pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch {
    throw new ApiError(400, "The PDF could not be read. Upload a valid official PDF template.");
  }
  if (pdf.getPageCount() < 1) throw new ApiError(400, "The PDF has no pages.");
  if (pdf.getPageCount() > 20) throw new ApiError(400, "Form templates cannot exceed 20 pages.");
  const form = pdf.getForm();
  return {
    pageCount: pdf.getPageCount(),
    fieldNames: form.getFields().map((field) => field.getName()).sort((a, b) => a.localeCompare(b)),
  };
}

async function storedBuffer(pathname: string): Promise<Buffer> {
  const response = await readStoredDocument(pathname);
  const reader = response.stream.getReader();
  const chunks: Buffer[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function mapTemplateRow(row: Record<string, unknown>, versions?: SmartFormVersionSummary[]): SmartFormTemplateSummary {
  const stateCode = String(row.state_code ?? "");
  const current = versions
    ? versions.find((version) => version.is_current) ?? versions[0] ?? null
    : row.version_id
      ? mapVersionRow(row, "version_")
      : null;
  return {
    id: String(row.id),
    state_code: stateCode,
    state_name: STATE_NAME_BY_CODE.get(stateCode) ?? (SMART_FORM_STATES.find((state) => state.code === stateCode)?.name ?? stateCode),
    name: String(row.name ?? ""),
    form_number: String(row.form_number ?? ""),
    category: row.category as SmartFormTemplateSummary["category"],
    category_label: smartFormCategoryLabel(String(row.category ?? "")),
    description: textOrNull(row.description),
    active: Boolean(row.active),
    created_by: textOrNull(row.created_by),
    updated_by: textOrNull(row.updated_by),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    current_version: current,
    ...(versions ? { versions } : {}),
    version_count: row.version_count !== undefined ? Number(row.version_count) : versions?.length,
    generation_count: row.generation_count !== undefined ? Number(row.generation_count) : undefined,
  };
}

function mapVersionRow(row: Record<string, unknown>, prefix = ""): SmartFormVersionSummary {
  const get = (key: string) => row[`${prefix}${key}`];
  return {
    id: String(get("id")),
    template_id: String(get("template_id")),
    revision: textOrNull(get("revision")),
    effective_date: textOrNull(get("effective_date")),
    original_filename: String(get("original_filename") ?? "template.pdf"),
    mime_type: String(get("mime_type") ?? "application/pdf"),
    file_size: Number(get("file_size") ?? 0),
    content_sha256: String(get("content_sha256") ?? ""),
    pdf_field_names: parseJsonArray(get("pdf_field_names")).map(String),
    field_mapping: storedMapping(get("field_mapping")),
    is_current: Boolean(get("is_current")),
    notes: textOrNull(get("notes")),
    uploaded_by: textOrNull(get("uploaded_by")),
    uploaded_by_name: textOrNull(get("uploaded_by_name")),
    created_at: String(get("created_at")),
  };
}

async function versionRowsForTemplate(templateId: string): Promise<SmartFormVersionSummary[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT v.*, u.name AS uploaded_by_name
       FROM smart_form_template_versions v
       LEFT JOIN users u ON u.id = v.uploaded_by
      WHERE v.template_id = $1
      ORDER BY v.is_current DESC, v.created_at DESC`,
    [templateId],
  );
  return rows.map((row) => mapVersionRow(row));
}

let seedPromise: Promise<void> | null = null;

/** Idempotently seeds the two provided official reference PDFs into private storage. */
export async function ensureDefaultSmartForms(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    for (const definition of DEFAULT_SMART_FORMS) {
      try {
        const existing = await query<{ id: string; current_version_id: string | null }>(
          `SELECT t.id,
                  (SELECT v.id FROM smart_form_template_versions v
                    WHERE v.template_id = t.id AND v.is_current = true LIMIT 1) AS current_version_id
             FROM smart_form_templates t
            WHERE t.state_code = $1 AND lower(t.form_number) = lower($2)
            LIMIT 1`,
          [definition.state_code, definition.form_number],
        );
        if (existing[0]?.current_version_id) continue;
        const filePath = path.join(process.cwd(), "form-templates", definition.file);
        const bytes = await fs.readFile(filePath);
        const info = await extractPdfInfo(bytes);
        const digest = sha256Hex(bytes);

        let templateId = existing[0]?.id;
        if (!templateId) {
          const inserted = await query<{ id: string }>(
            `INSERT INTO smart_form_templates (state_code, name, form_number, category, description, active)
             VALUES ($1,$2,$3,$4,$5,true)
             ON CONFLICT (state_code, lower(form_number)) DO NOTHING
             RETURNING id`,
            [definition.state_code, definition.name, definition.form_number, definition.category, definition.description],
          );
          templateId = inserted[0]?.id;
          if (!templateId) {
            const retry = await query<{ id: string }>(
              "SELECT id FROM smart_form_templates WHERE state_code = $1 AND lower(form_number) = lower($2) LIMIT 1",
              [definition.state_code, definition.form_number],
            );
            templateId = retry[0]?.id;
          }
        }
        if (!templateId) continue;

        const note = `${definition.notes} Seeded from the provided reference PDF.`;
        const stored = await putStoredDocument(
          `vip-motors/smart-form-templates/${templateId}/${definition.file.replace(/\s+/g, "_")}`,
          bytes,
          "application/pdf",
        );
        let insertedVersionId: string | null = null;
        await withTransaction(async (client) => {
          const lock = await client.query<{ id: string }>("SELECT id FROM smart_form_templates WHERE id = $1 FOR UPDATE", [templateId]);
          if (!lock.rows[0]) return;
          const current = await client.query("SELECT id FROM smart_form_template_versions WHERE template_id = $1 AND is_current = true LIMIT 1", [templateId]);
          if (current.rows[0]) return;
          await client.query("UPDATE smart_form_template_versions SET is_current = false WHERE template_id = $1", [templateId]);
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO smart_form_template_versions
               (template_id, revision, effective_date, original_filename, storage_path, mime_type, file_size,
                content_sha256, pdf_field_names, field_mapping, is_current, notes)
             VALUES ($1,$2,NULL,$3,$4,'application/pdf',$5,$6,$7::jsonb,$8::jsonb,true,$9)
             RETURNING id`,
            [templateId, definition.revision, definition.file, stored.pathname, bytes.length, digest, JSON.stringify(info.fieldNames), JSON.stringify(definition.mapping), note],
          );
          insertedVersionId = inserted.rows[0]?.id ?? null;
        });
        if (!insertedVersionId) {
          // Another request seeded this template first; leave the reference file intact.
        }
      } catch (error) {
        console.error("[smart-forms] seed failed", definition.state_code, definition.form_number, error);
      }
    }
  })().finally(() => {
    seedPromise = null;
  });
  return seedPromise;
}

export async function listSmartFormTemplates(options: {
  includeInactive?: boolean;
  state?: string | null;
  category?: string | null;
} = {}): Promise<SmartFormTemplateSummary[]> {
  await ensureDefaultSmartForms();
  const params: unknown[] = [];
  const where: string[] = ["TRUE"];
  if (!options.includeInactive) where.push("t.active = true");
  if (options.state) {
    params.push(options.state.toUpperCase());
    where.push(`t.state_code = $${params.length}`);
  }
  if (options.category) {
    params.push(options.category);
    where.push(`t.category = $${params.length}`);
  }
  const rows = await query<Record<string, unknown>>(
    `SELECT t.*,
            v.id AS version_id, v.template_id AS version_template_id, v.revision AS version_revision,
            v.effective_date AS version_effective_date, v.original_filename AS version_original_filename,
            v.mime_type AS version_mime_type, v.file_size AS version_file_size,
            v.content_sha256 AS version_content_sha256, v.pdf_field_names AS version_pdf_field_names,
            v.field_mapping AS version_field_mapping, v.is_current AS version_is_current,
            v.notes AS version_notes, v.uploaded_by AS version_uploaded_by,
            vu.name AS version_uploaded_by_name, v.created_at AS version_created_at,
            (SELECT COUNT(*)::int FROM smart_form_template_versions x WHERE x.template_id = t.id) AS version_count,
            (SELECT COUNT(*)::int FROM smart_form_generations g WHERE g.template_id = t.id) AS generation_count
       FROM smart_form_templates t
       LEFT JOIN smart_form_template_versions v ON v.template_id = t.id AND v.is_current = true
       LEFT JOIN users vu ON vu.id = v.uploaded_by
      WHERE ${where.join(" AND ")}
      ORDER BY t.state_code, t.category, t.name`,
    params,
  );
  const templates = rows
    .map((row) => mapTemplateRow(row))
    .filter((template) => options.includeInactive || Boolean(template.current_version));
  if (options.includeInactive) {
    // Administrators need each preserved version's revision, effective date and
    // file link so an old template is never mistaken for the current one.
    await Promise.all(templates.map(async (template) => {
      template.versions = await versionRowsForTemplate(template.id);
    }));
  }
  return templates;
}

export async function getSmartFormTemplate(id: string): Promise<SmartFormTemplateSummary | null> {
  if (!isUuid(id)) return null;
  await ensureDefaultSmartForms();
  const rows = await query<Record<string, unknown>>(
    `SELECT t.*,
            (SELECT COUNT(*)::int FROM smart_form_generations g WHERE g.template_id = t.id) AS generation_count
       FROM smart_form_templates t WHERE t.id = $1 LIMIT 1`,
    [id],
  );
  if (!rows[0]) return null;
  const versions = await versionRowsForTemplate(id);
  return mapTemplateRow(rows[0], versions);
}

export async function getSmartFormGenerationByAttachment(attachmentId: string): Promise<Record<string, unknown> | null> {
  if (!isUuid(attachmentId)) return null;
  const rows = await query<Record<string, unknown>>(
    "SELECT * FROM smart_form_generations WHERE attachment_id = $1 ORDER BY generated_at DESC LIMIT 1",
    [attachmentId],
  );
  return rows[0] ?? null;
}

function normalizeStateCode(input: unknown): string {
  const code = String(input ?? "").trim().toUpperCase();
  if (!STATE_NAME_BY_CODE.has(code)) throw new ApiError(400, "Select a valid state.");
  return code;
}

function normalizeCategory(input: unknown): string {
  const category = String(input ?? "").trim();
  if (!isSmartFormCategory(category)) throw new ApiError(400, "Select a valid form category.");
  return category;
}

function normalizeDateInput(input: unknown): string | null {
  const text = textOrNull(input);
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new ApiError(400, "Effective date must use YYYY-MM-DD.");
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new ApiError(400, "Effective date is not a valid calendar date.");
  }
  return text;
}

export type SmartFormFileInput = {
  buffer: Buffer;
  filename: string;
  size: number;
};

function validateTemplateFields(input: {
  state_code?: unknown;
  name?: unknown;
  form_number?: unknown;
  category?: unknown;
  description?: unknown;
  active?: unknown;
}) {
  const state = normalizeStateCode(input.state_code);
  const name = String(input.name ?? "").trim();
  if (!name || name.length > 160) throw new ApiError(400, "Form name is required (160 characters max).");
  const formNumber = String(input.form_number ?? "").trim();
  if (!formNumber || formNumber.length > 60) throw new ApiError(400, "Form number is required (60 characters max).");
  const category = normalizeCategory(input.category);
  const description = textOrNull(input.description);
  if (description && description.length > 1000) throw new ApiError(400, "Description is too long (1000 characters max).");
  return {
    state_code: state,
    name,
    form_number: formNumber,
    category,
    description,
    active: input.active === undefined ? true : input.active === true || input.active === "true" || input.active === "on",
  };
}

export async function createSmartFormTemplate(
  input: {
    state_code?: unknown;
    name?: unknown;
    form_number?: unknown;
    category?: unknown;
    description?: unknown;
    active?: unknown;
    revision?: unknown;
    effective_date?: unknown;
    notes?: unknown;
    field_mapping?: unknown;
    file: SmartFormFileInput;
  },
  user: SessionUser,
): Promise<SmartFormTemplateSummary> {
  const fields = validateTemplateFields(input);
  const mapping = input.field_mapping === undefined || input.field_mapping === "" || input.field_mapping === null
    ? []
    : validateSmartFormMapping(input.field_mapping);
  const revision = textOrNull(input.revision)?.slice(0, 80) ?? null;
  const effectiveDate = normalizeDateInput(input.effective_date);
  const notes = textOrNull(input.notes)?.slice(0, 1000) ?? null;
  if (input.file.size <= 0) throw new ApiError(400, "Choose a PDF template file.");
  if (input.file.size > MAX_DOCUMENT_BYTES) throw new ApiError(400, "File exceeds the 25 MB limit.");
  const pdfInfo = await extractPdfInfo(input.file.buffer);
  const duplicate = await query<{ id: string }>(
    "SELECT id FROM smart_form_templates WHERE state_code = $1 AND lower(form_number) = lower($2) LIMIT 1",
    [fields.state_code, fields.form_number],
  );
  if (duplicate[0]) {
    throw new ApiError(409, "A form with this state and form number already exists. Upload a revised version to preserve its history.");
  }

  const filename = safeSmartFormFilename(input.file.filename, `${fields.state_code}_${fields.form_number}.pdf`);
  const digest = sha256Hex(input.file.buffer);
  const created = await query<Record<string, unknown>>(
    `INSERT INTO smart_form_templates (state_code, name, form_number, category, description, active, created_by, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
     RETURNING *`,
    [fields.state_code, fields.name, fields.form_number, fields.category, fields.description, fields.active, user.id],
  );
  const templateId = String(created[0].id);
  const stored = await putStoredDocument(
    `vip-motors/smart-form-templates/${templateId}/${randomUUID().slice(0, 8)}-${filename}`,
    input.file.buffer,
    "application/pdf",
  );
  try {
    await withTransaction(async (client) => {
      await client.query("UPDATE smart_form_template_versions SET is_current = false WHERE template_id = $1", [templateId]);
      await client.query(
        `INSERT INTO smart_form_template_versions
           (template_id, revision, effective_date, original_filename, storage_path, mime_type, file_size,
            content_sha256, pdf_field_names, field_mapping, is_current, notes, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,'application/pdf',$6,$7,$8::jsonb,$9::jsonb,true,$10,$11)`,
        [templateId, revision, effectiveDate, filename, stored.pathname, input.file.size, digest, JSON.stringify(pdfInfo.fieldNames), JSON.stringify(mapping), notes, user.id],
      );
    });
  } catch (error) {
    await withTransaction(async (client) => {
      await client.query("DELETE FROM smart_form_templates WHERE id = $1", [templateId]).catch(() => undefined);
    });
    throw error;
  }
  const template = await getSmartFormTemplate(templateId);
  if (!template) throw new ApiError(500, "The form template could not be loaded.");
  return template;
}

export async function updateSmartFormTemplate(
  id: string,
  input: Record<string, unknown>,
  user: SessionUser,
): Promise<SmartFormTemplateSummary> {
  if (!isUuid(id)) throw new ApiError(404, "Form template not found.");
  const existingRows = await query<Record<string, unknown>>("SELECT * FROM smart_form_templates WHERE id = $1 LIMIT 1", [id]);
  const existing = existingRows[0];
  if (!existing) throw new ApiError(404, "Form template not found.");
  const fields = validateTemplateFields({
    state_code: input.state_code ?? existing.state_code,
    name: input.name ?? existing.name,
    form_number: input.form_number ?? existing.form_number,
    category: input.category ?? existing.category,
    description: input.description !== undefined ? input.description : existing.description,
    active: input.active !== undefined ? input.active : existing.active,
  });
  if (fields.state_code !== existing.state_code || fields.form_number !== existing.form_number) {
    const duplicate = await query<{ id: string }>(
      "SELECT id FROM smart_form_templates WHERE state_code = $1 AND lower(form_number) = lower($2) AND id <> $3 LIMIT 1",
      [fields.state_code, fields.form_number, id],
    );
    if (duplicate[0]) throw new ApiError(409, "Another form already uses this state and form number.");
  }
  await query(
    `UPDATE smart_form_templates
        SET state_code = $2, name = $3, form_number = $4, category = $5, description = $6,
            active = $7, updated_by = $8, updated_at = now()
      WHERE id = $1`,
    [id, fields.state_code, fields.name, fields.form_number, fields.category, fields.description, fields.active, user.id],
  );
  const template = await getSmartFormTemplate(id);
  if (!template) throw new ApiError(404, "Form template not found.");
  return template;
}

export async function addSmartFormTemplateVersion(
  templateId: string,
  input: {
    revision?: unknown;
    effective_date?: unknown;
    notes?: unknown;
    field_mapping?: unknown;
    file: SmartFormFileInput;
  },
  user: SessionUser,
): Promise<SmartFormTemplateSummary> {
  if (!isUuid(templateId)) throw new ApiError(404, "Form template not found.");
  const templates = await query<{ id: string }>("SELECT id FROM smart_form_templates WHERE id = $1 LIMIT 1", [templateId]);
  if (!templates[0]) throw new ApiError(404, "Form template not found.");
  if (input.file.size <= 0) throw new ApiError(400, "Choose a PDF template file.");
  if (input.file.size > MAX_DOCUMENT_BYTES) throw new ApiError(400, "File exceeds the 25 MB limit.");
  const pdfInfo = await extractPdfInfo(input.file.buffer);
  const digest = sha256Hex(input.file.buffer);
  const existingVersions = await versionRowsForTemplate(templateId);
  const matching = existingVersions.find((version) => version.content_sha256 === digest);
  if (matching) {
    throw new ApiError(409, matching.is_current
      ? "This PDF is identical to the current template version. The official template was not replaced."
      : "This PDF matches an earlier template version. Upload a different official revision to preserve a clear version history.");
  }
  const mapping = input.field_mapping === undefined || input.field_mapping === "" || input.field_mapping === null
    ? (existingVersions.find((version) => version.is_current)?.field_mapping ?? [])
    : validateSmartFormMapping(input.field_mapping);
  const revision = textOrNull(input.revision)?.slice(0, 80) ?? null;
  const effectiveDate = normalizeDateInput(input.effective_date);
  const notes = textOrNull(input.notes)?.slice(0, 1000) ?? null;
  const filename = safeSmartFormFilename(input.file.filename, `${templateId}.pdf`);
  const stored = await putStoredDocument(
    `vip-motors/smart-form-templates/${templateId}/${randomUUID().slice(0, 8)}-${filename}`,
    input.file.buffer,
    "application/pdf",
  );
  try {
    await withTransaction(async (client) => {
      const lock = await client.query("SELECT id FROM smart_form_templates WHERE id = $1 FOR UPDATE", [templateId]);
      if (!lock.rows[0]) throw new ApiError(404, "Form template not found.");
      await client.query("UPDATE smart_form_template_versions SET is_current = false WHERE template_id = $1 AND is_current = true", [templateId]);
      await client.query(
        `INSERT INTO smart_form_template_versions
           (template_id, revision, effective_date, original_filename, storage_path, mime_type, file_size,
            content_sha256, pdf_field_names, field_mapping, is_current, notes, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,'application/pdf',$6,$7,$8::jsonb,$9::jsonb,true,$10,$11)`,
        [templateId, revision, effectiveDate, filename, stored.pathname, input.file.size, digest, JSON.stringify(pdfInfo.fieldNames), JSON.stringify(mapping), notes, user.id],
      );
      await client.query("UPDATE smart_form_templates SET updated_by = $2, updated_at = now() WHERE id = $1", [templateId, user.id]);
    });
  } catch (error) {
    throw error;
  }
  const template = await getSmartFormTemplate(templateId);
  if (!template) throw new ApiError(500, "The form template could not be loaded.");
  return template;
}

export async function updateSmartFormTemplateVersionMapping(
  templateId: string,
  versionId: string,
  input: unknown,
  user: SessionUser,
): Promise<SmartFormTemplateSummary> {
  if (!isUuid(templateId) || !isUuid(versionId)) throw new ApiError(404, "Template version not found.");
  const mapping = validateSmartFormMapping(input);
  const rows = await query<{ id: string; is_current: boolean }>(
    "SELECT id, is_current FROM smart_form_template_versions WHERE id = $1 AND template_id = $2 LIMIT 1",
    [versionId, templateId],
  );
  if (!rows[0]) throw new ApiError(404, "Template version not found.");
  if (!rows[0].is_current) {
    throw new ApiError(409, "Only the current template version mapping can be edited. Previous versions stay preserved as they were.");
  }
  await query(
    "UPDATE smart_form_template_versions SET field_mapping = $2::jsonb WHERE id = $1",
    [versionId, JSON.stringify(mapping)],
  );
  await query("UPDATE smart_form_templates SET updated_by = $2, updated_at = now() WHERE id = $1", [templateId, user.id]);
  const template = await getSmartFormTemplate(templateId);
  if (!template) throw new ApiError(404, "Form template not found.");
  return template;
}

export async function readSmartFormTemplateVersionFile(versionId: string): Promise<{
  version: SmartFormVersionSummary;
  filename: string;
  buffer: Buffer;
} | null> {
  if (!isUuid(versionId)) return null;
  const rows = await query<Record<string, unknown>>(
    `SELECT v.*, u.name AS uploaded_by_name
       FROM smart_form_template_versions v
       LEFT JOIN users u ON u.id = v.uploaded_by
      WHERE v.id = $1 LIMIT 1`,
    [versionId],
  );
  if (!rows[0]) return null;
  const storage = await query<{ storage_path: string }>("SELECT storage_path FROM smart_form_template_versions WHERE id = $1 LIMIT 1", [versionId]);
  if (!storage[0]) return null;
  const buffer = await storedBuffer(storage[0].storage_path);
  return { version: mapVersionRow(rows[0]), filename: String(rows[0].original_filename ?? "template.pdf"), buffer };
}

type VehicleContextRow = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  body_style: string | null;
  exterior_color: string | null;
  customer_id: string | null;
  resolved_customer_id: string | null;
  deal_id: string | null;
  resolved_deal_id: string | null;
  dealership_location_id: string | null;
  resolved_location_id: string | null;
  dealership_location: string | null;
  location_name: string | null;
  location_street: string | null;
  location_city: string | null;
  location_state: string | null;
  location_zip: string | null;
  location_phone: string | null;
  location_email: string | null;
  customer_first_name: string | null;
  customer_last_name: string | null;
  customer_company_name: string | null;
  customer_contact_first: string | null;
  customer_contact_last: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  customer_address: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_zip: string | null;
};

type DealerContextRow = {
  id: string;
  name: string;
  license_number: string | null;
  fi_number: string | null;
  vendor_number: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  match_reason: string;
};

type RawDealerProfileRow = {
  id: string;
  name: string;
  license_number: string | null;
  fi_number: string | null;
  vendor_number: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  contact_address: string | null;
  contact_city: string | null;
  contact_state: string | null;
  contact_zip: string | null;
  contact_mailing_address: string | null;
  contact_mailing_city: string | null;
  contact_mailing_state: string | null;
  contact_mailing_zip: string | null;
};

function firstText(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const text = textOrNull(value);
    if (text) return text;
  }
  return null;
}

// Production locations and dealers are often linked only by their saved legal
// name. Older locations may omit the legal suffix (for example "VIP Motors IN"
// vs "VIP Motors IN, LLC"), so compare a normalized form as a last-resort fallback.
function normalizeDealerLocationName(name: string): string {
  const base = name.toLowerCase().replace(/\./g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const withoutSuffix = base.replace(/\s+(llc|inc|incorporated|corp|corporation|co|company|ltd|limited|lp|pllc)$/i, "").trim();
  return withoutSuffix || base;
}

const DEALER_MATCH_REASON_TEXT: Record<string, string> = {
  vehicle_location: "Dealer is the selected vehicle location's primary dealer record.",
  location_organization: "Dealer is the organization linked to the selected dealership location.",
  dealer_location_primary: "Dealer is the primary dealer linked to the selected dealership location.",
  dealer_location: "Dealer is linked to the selected dealership location.",
  dealer_name: "Dealer saved legal name matches the selected dealership location.",
  dealer_name_normalized: "Dealer saved legal name matches the selected dealership location after removing punctuation and legal suffix.",
};

function dealerMatchReasonText(reason: string): string {
  return DEALER_MATCH_REASON_TEXT[reason] ?? "Dealer saved location name matches the selected dealership location.";
}

async function loadVehicleContext(
  vehicleId: string,
  contextIds: { transactionId?: string | null; workflowId?: string | null } = {},
): Promise<{
  vehicle: VehicleContextRow;
  dealer: DealerContextRow | null;
  employee: { id: string; name: string; title: string | null; phone: string | null; email: string | null };
  transactions: Array<{ id: string; label: string }>;
  workflows: Array<{ id: string; label: string; state_code: string }>;
}> {
  const transactionId = textOrNull(contextIds.transactionId);
  const workflowId = textOrNull(contextIds.workflowId);
  const rows = await query<VehicleContextRow>(
    `WITH context AS (
       SELECT
         (SELECT t.customer_id FROM title_transactions t
           WHERE t.id = $2::uuid AND t.vehicle_id = $1::uuid AND t.deleted_at IS NULL LIMIT 1) AS transaction_customer_id,
         (SELECT t.dealership_location_id FROM title_transactions t
           WHERE t.id = $2::uuid AND t.vehicle_id = $1::uuid AND t.deleted_at IS NULL LIMIT 1) AS transaction_location_id,
         (SELECT w.customer_id FROM bmv_workflows w
           WHERE w.id = $3::uuid AND w.vehicle_id = $1::uuid AND w.archived_at IS NULL LIMIT 1) AS workflow_customer_id,
         (SELECT w.dealership_location_id FROM bmv_workflows w
           WHERE w.id = $3::uuid AND w.vehicle_id = $1::uuid AND w.archived_at IS NULL LIMIT 1) AS workflow_location_id,
         (SELECT NULLIF(btrim(w.dealership_location), '') FROM bmv_workflows w
           WHERE w.id = $3::uuid AND w.vehicle_id = $1::uuid AND w.archived_at IS NULL LIMIT 1) AS workflow_location_name
     ), resolved AS (
       SELECT v.*,
              COALESCE(
                context.transaction_customer_id,
                context.workflow_customer_id,
                v.customer_id,
                (SELECT d.customer_id FROM deals d WHERE d.id = v.deal_id AND d.customer_id IS NOT NULL LIMIT 1),
                (SELECT cv.customer_id FROM customer_vehicles cv
                  WHERE cv.vehicle_id = v.id AND cv.is_current = true ORDER BY cv.created_at DESC LIMIT 1),
                (SELECT d.customer_id FROM deals d WHERE d.vehicle_id = v.id AND d.customer_id IS NOT NULL ORDER BY d.created_at DESC LIMIT 1)
              ) AS resolved_customer_id,
              COALESCE(
                context.transaction_location_id,
                context.workflow_location_id,
                v.dealership_location_id,
                (SELECT l2.id FROM locations l2
                  WHERE lower(btrim(l2.name)) = lower(btrim(COALESCE(v.dealership_location, ''))) LIMIT 1),
                (SELECT l2.id FROM locations l2
                  WHERE lower(btrim(l2.name)) = lower(btrim(COALESCE(context.workflow_location_name, ''))) LIMIT 1)
              ) AS resolved_location_id,
              COALESCE(
                v.deal_id,
                (SELECT d.id FROM deals d WHERE d.vehicle_id = v.id ORDER BY d.created_at DESC LIMIT 1)
              ) AS resolved_deal_id
         FROM vehicles v
         CROSS JOIN context
        WHERE v.id = $1::uuid AND v.deleted_at IS NULL
        LIMIT 1
     )
     SELECT r.id, r.vin, r.year, r.make, r.model, r.body_style, r.exterior_color,
            r.customer_id, r.deal_id, r.dealership_location_id, r.dealership_location,
            r.resolved_location_id, r.resolved_deal_id, r.resolved_customer_id,
            l.name AS location_name, l.street_address AS location_street, l.city AS location_city,
            l.state AS location_state, l.zip AS location_zip, l.phone AS location_phone, l.email AS location_email,
            c.first_name AS customer_first_name, c.last_name AS customer_last_name,
            ct.business_name AS customer_company_name,
            ct.first_name AS customer_contact_first, ct.last_name AS customer_contact_last,
            COALESCE(NULLIF(btrim(c.phone), ''), NULLIF(btrim(ct.phone), '')) AS customer_phone,
            COALESCE(NULLIF(btrim(c.email), ''), NULLIF(btrim(ct.email), '')) AS customer_email,
            COALESCE(NULLIF(btrim(c.address_line1), ''), NULLIF(btrim(c.mailing_address_line1), ''), NULLIF(btrim(ct.address_line1), ''), NULLIF(btrim(ct.mailing_address_line1), '')) AS customer_address,
            COALESCE(NULLIF(btrim(c.city), ''), NULLIF(btrim(c.mailing_city), ''), NULLIF(btrim(ct.city), ''), NULLIF(btrim(ct.mailing_city), '')) AS customer_city,
            COALESCE(NULLIF(btrim(c.state), ''), NULLIF(btrim(c.mailing_state), ''), NULLIF(btrim(ct.state), ''), NULLIF(btrim(ct.mailing_state), '')) AS customer_state,
            COALESCE(NULLIF(btrim(c.zip), ''), NULLIF(btrim(c.mailing_zip), ''), NULLIF(btrim(ct.zip), ''), NULLIF(btrim(ct.mailing_zip), '')) AS customer_zip
       FROM resolved r
       LEFT JOIN locations l ON l.id = r.resolved_location_id
       LEFT JOIN customers c ON c.id = r.resolved_customer_id
       LEFT JOIN contacts ct ON ct.id = c.contact_id
      LIMIT 1`,
    [vehicleId, transactionId, workflowId],
  );
  const vehicle = rows[0];
  if (!vehicle) throw new ApiError(404, "Vehicle not found.");
  if (vehicle.resolved_location_id) {
    vehicle.dealership_location_id = vehicle.resolved_location_id;
  }
  const locationId = vehicle.dealership_location_id;
  // A dealership can be linked to its selected location in several supported
  // ways: the dealer's primary location, dealer_locations, the location's
  // organization link, or a matching saved location name. Dealer fields come
  // only from the saved dealer profile and its linked contact, never from the
  // location directory record.
  const dealerRows = locationId
    ? await query<DealerContextRow>(
        `SELECT d.id, d.name, d.license_number, d.fi_number, d.vendor_number,
                COALESCE(NULLIF(btrim(d.phone), ''), NULLIF(btrim(ct.phone), '')) AS phone,
                COALESCE(NULLIF(btrim(d.email), ''), NULLIF(btrim(ct.email), '')) AS email,
                COALESCE(NULLIF(btrim(d.address), ''), NULLIF(btrim(ct.address_line1), ''), NULLIF(btrim(ct.mailing_address_line1), '')) AS address,
                COALESCE(NULLIF(btrim(d.city), ''), NULLIF(btrim(ct.city), ''), NULLIF(btrim(ct.mailing_city), '')) AS city,
                COALESCE(NULLIF(btrim(d.state), ''), NULLIF(btrim(ct.state), ''), NULLIF(btrim(ct.mailing_state), '')) AS state,
                COALESCE(NULLIF(btrim(d.zip), ''), NULLIF(btrim(ct.zip), ''), NULLIF(btrim(ct.mailing_zip), '')) AS zip,
                CASE
                  WHEN d.dealership_location_id = $1 THEN 'vehicle_location'
                  WHEN l.organization_type = 'dealer' AND l.organization_id = d.id THEN 'location_organization'
                  WHEN (dl.dealer_id IS NOT NULL AND COALESCE(dl.is_primary, false)) THEN 'dealer_location_primary'
                  WHEN dl.dealer_id IS NOT NULL THEN 'dealer_location'
                  WHEN lower(btrim(d.name)) = lower(btrim(l.name)) THEN 'dealer_name'
                  ELSE 'location_name'
                END AS match_reason
           FROM dealers d
           JOIN locations l ON l.id = $1
           LEFT JOIN contacts ct ON ct.id = d.contact_id
           LEFT JOIN dealer_locations dl ON dl.dealer_id = d.id AND dl.location_id = $1
          WHERE d.deleted_at IS NULL
            AND (
              d.dealership_location_id = $1
              OR dl.dealer_id IS NOT NULL
              OR (l.organization_type = 'dealer' AND l.organization_id = d.id)
              OR lower(btrim(COALESCE(d.dealership_location, ''))) = lower(btrim(l.name))
              OR lower(btrim(d.name)) = lower(btrim(l.name))
            )
          ORDER BY
            (d.dealership_location_id = $1) DESC,
            (l.organization_type = 'dealer' AND l.organization_id = d.id) DESC,
            COALESCE(dl.is_primary, false) DESC,
            (lower(btrim(d.name)) = lower(btrim(l.name))) DESC,
            d.created_at ASC
          LIMIT 1`,
        [locationId],
      )
    : [];
  if (!dealerRows.length) {
    const locationName = firstText(vehicle.location_name, vehicle.dealership_location);
    const wantedName = locationName ? normalizeDealerLocationName(locationName) : "";
    if (wantedName) {
      const dealerProfiles = await query<RawDealerProfileRow>(
        `SELECT d.id, d.name, d.license_number, d.fi_number, d.vendor_number,
                d.phone, d.email, d.address, d.city, d.state, d.zip,
                ct.phone AS contact_phone, ct.email AS contact_email,
                ct.address_line1 AS contact_address, ct.city AS contact_city, ct.state AS contact_state, ct.zip AS contact_zip,
                ct.mailing_address_line1 AS contact_mailing_address, ct.mailing_city AS contact_mailing_city,
                ct.mailing_state AS contact_mailing_state, ct.mailing_zip AS contact_mailing_zip
           FROM dealers d
           LEFT JOIN contacts ct ON ct.id = d.contact_id
          WHERE d.deleted_at IS NULL
          ORDER BY d.created_at ASC, d.id ASC`,
      );
      const normalizedMatches = dealerProfiles.filter((row) => normalizeDealerLocationName(row.name) === wantedName);
      if (normalizedMatches.length === 1) {
        const match = normalizedMatches[0];
        dealerRows.push({
          id: match.id,
          name: match.name,
          license_number: match.license_number,
          fi_number: match.fi_number,
          vendor_number: match.vendor_number,
          phone: firstText(match.phone, match.contact_phone),
          email: firstText(match.email, match.contact_email),
          address: firstText(match.address, match.contact_address, match.contact_mailing_address),
          city: firstText(match.city, match.contact_city, match.contact_mailing_city),
          state: firstText(match.state, match.contact_state, match.contact_mailing_state),
          zip: firstText(match.zip, match.contact_zip, match.contact_mailing_zip),
          match_reason: "dealer_name_normalized",
        });
      }
    }
  }
  const transactions = await query<{ id: string; label: string }>(
    `SELECT t.id,
            concat_ws(' · ',
              COALESCE(NULLIF(t.title_transaction_type, ''), NULLIF(t.transaction_type, ''), 'Title transaction'),
              NULLIF(t.transaction_date::text, '')
            ) AS label
       FROM title_transactions t
      WHERE t.vehicle_id = $1 AND t.deleted_at IS NULL
      ORDER BY t.created_at DESC LIMIT 25`,
    [vehicle.id],
  );
  const workflows = await query<{ id: string; label: string; state_code: string }>(
    `SELECT w.id,
            concat_ws(' · ', COALESCE(NULLIF(w.workflow_number, ''), 'BMV workflow'), COALESCE(NULLIF(w.template_name, ''), NULLIF(w.state_code, '')))
              || COALESCE(' · ' || NULLIF(w.status, ''), '') AS label,
            w.state_code
       FROM bmv_workflows w
      WHERE w.vehicle_id = $1 AND w.archived_at IS NULL
      ORDER BY w.created_at DESC LIMIT 25`,
    [vehicle.id],
  );
  return { vehicle, dealer: dealerRows[0] ?? null, employee: { id: "", name: "", title: null, phone: null, email: null }, transactions, workflows };
}

function customerDisplayName(row: VehicleContextRow): string {
  const company = textOrNull(row.customer_company_name);
  if (company) return company;
  const full = [row.customer_first_name, row.customer_last_name].map((part) => part?.trim()).filter(Boolean).join(" ");
  if (full) return full;
  return [row.customer_contact_first, row.customer_contact_last].map((part) => part?.trim()).filter(Boolean).join(" ");
}

export type SmartFormPrepareOptions = {
  vehicleId: string;
  templateId: string;
  transactionId?: string | null;
  workflowId?: string | null;
  user: SessionUser;
  access: AccessContext;
  includeInactive?: boolean;
};

export async function prepareSmartForm(options: SmartFormPrepareOptions): Promise<SmartFormPrepareResponse> {
  if (!isUuid(options.vehicleId)) throw new ApiError(404, "Vehicle not found.");
  if (!isUuid(options.templateId)) throw new ApiError(404, "Form template not found.");
  await ensureDefaultSmartForms();
  const templateRows = await query<Record<string, unknown>>(
    `SELECT t.*, v.id AS version_id, v.template_id AS version_template_id, v.revision AS version_revision,
            v.effective_date AS version_effective_date, v.original_filename AS version_original_filename,
            v.mime_type AS version_mime_type, v.file_size AS version_file_size,
            v.content_sha256 AS version_content_sha256, v.pdf_field_names AS version_pdf_field_names,
            v.field_mapping AS version_field_mapping, v.is_current AS version_is_current,
            v.notes AS version_notes, v.uploaded_by AS version_uploaded_by,
            vu.name AS version_uploaded_by_name, v.created_at AS version_created_at
       FROM smart_form_templates t
       JOIN smart_form_template_versions v ON v.template_id = t.id AND v.is_current = true
       LEFT JOIN users vu ON vu.id = v.uploaded_by
      WHERE t.id = $1
      LIMIT 1`,
    [options.templateId],
  );
  if (!templateRows[0]) throw new ApiError(404, "Form template has no active version.");
  const template = mapTemplateRow(templateRows[0]);
  if (!template.current_version) throw new ApiError(404, "Form template has no current version.");
  if (!template.active && !options.includeInactive) throw new ApiError(404, "This form is inactive.");
  if (!options.includeInactive && templateRows[0].version_is_current !== true) {
    throw new ApiError(404, "This form template has no current version.");
  }
  const version = template.current_version;

  const transactionId = textOrNull(options.transactionId);
  if (transactionId) {
    if (!isUuid(transactionId)) throw new ApiError(404, "Title transaction not found.");
    const tx = await query<{ id: string }>("SELECT id FROM title_transactions WHERE id = $1 AND vehicle_id = $2 AND deleted_at IS NULL LIMIT 1", [transactionId, options.vehicleId]);
    if (!tx[0]) throw new ApiError(404, "Title transaction not found for this vehicle.");
  }
  const workflowId = textOrNull(options.workflowId);
  if (workflowId) {
    if (!isUuid(workflowId)) throw new ApiError(404, "BMV workflow not found.");
    const wf = await query<{ id: string }>("SELECT id FROM bmv_workflows WHERE id = $1 AND vehicle_id = $2 AND archived_at IS NULL LIMIT 1", [workflowId, options.vehicleId]);
    if (!wf[0]) throw new ApiError(404, "BMV workflow not found for this vehicle.");
  }

  const { vehicle, dealer, transactions, workflows } = await loadVehicleContext(options.vehicleId, { transactionId, workflowId });
  const employeeRows = await query<{ id: string; name: string | null; email: string | null; phone: string | null; job_title: string | null }>(
    "SELECT id, name, email, phone, job_title FROM users WHERE id = $1 LIMIT 1",
    [options.user.id],
  );
  const employeeRow = employeeRows[0];
  const employee = {
    id: options.user.id,
    name: textOrNull(employeeRow?.name) ?? options.user.name,
    title: textOrNull(employeeRow?.job_title),
    phone: textOrNull(employeeRow?.phone),
    email: textOrNull(employeeRow?.email) ?? options.user.email,
  };

  const customerRestricted = !accessHas(options.access, "customers:view");
  const displayName = customerDisplayName(vehicle);
  const hasCustomer = Boolean(vehicle.resolved_customer_id);
  const customer = customerRestricted || !hasCustomer
    ? null
    : {
        id: String(vehicle.resolved_customer_id),
        name: displayName,
        phone: textOrNull(vehicle.customer_phone),
        email: textOrNull(vehicle.customer_email),
        address: textOrNull(vehicle.customer_address),
        city: textOrNull(vehicle.customer_city),
        state: textOrNull(vehicle.customer_state),
        zip: textOrNull(vehicle.customer_zip),
      };
  const customerSourcesAllowed = !customerRestricted && hasCustomer;

  const location = {
    id: vehicle.dealership_location_id,
    name: textOrNull(vehicle.location_name) ?? textOrNull(vehicle.dealership_location),
    street_address: textOrNull(vehicle.location_street),
    city: textOrNull(vehicle.location_city),
    state: textOrNull(vehicle.location_state),
    zip: textOrNull(vehicle.location_zip),
    phone: textOrNull(vehicle.location_phone),
    email: textOrNull(vehicle.location_email),
  };
  const dealerData = dealer
    ? {
        id: dealer.id,
        legal_name: textOrNull(dealer.name) ?? "",
        dealer_number: textOrNull(dealer.license_number),
        fi_number: textOrNull(dealer.fi_number),
        vendor_number: textOrNull(dealer.vendor_number),
        street_address: textOrNull(dealer.address),
        city: textOrNull(dealer.city),
        state: textOrNull(dealer.state),
        zip: textOrNull(dealer.zip),
        phone: textOrNull(dealer.phone),
        email: textOrNull(dealer.email),
        match_reason: dealerMatchReasonText(dealer.match_reason),
      }
    : null;

  const sourceValues: Record<string, string | null> = {
    "vehicle.year": vehicle.year !== null && vehicle.year !== undefined ? String(vehicle.year) : null,
    "vehicle.make": textOrNull(vehicle.make),
    "vehicle.model": textOrNull(vehicle.model),
    "vehicle.vin": textOrNull(vehicle.vin),
    // The vehicles table has no mileage/odometer or license plate column. Keep
    // these source values empty so a typed value is correctly marked MANUAL.
    "vehicle.mileage": null,
    "vehicle.color": textOrNull(vehicle.exterior_color),
    "vehicle.licensePlate": null,
    "vehicle.bodyType": textOrNull(vehicle.body_style),
    "customer.firstName": customerSourcesAllowed ? textOrNull(vehicle.customer_first_name) : null,
    "customer.lastName": customerSourcesAllowed ? textOrNull(vehicle.customer_last_name) : null,
    "customer.companyName": customerSourcesAllowed ? textOrNull(vehicle.customer_company_name) : null,
    "customer.fullName": customerSourcesAllowed
      ? (textOrNull([vehicle.customer_first_name, vehicle.customer_last_name].filter(Boolean).join(" ")) ?? null)
      : null,
    "customer.ownerName": customerSourcesAllowed ? textOrNull(displayName) : null,
    "customer.address": customerSourcesAllowed ? textOrNull(vehicle.customer_address) : null,
    "customer.city": customerSourcesAllowed ? textOrNull(vehicle.customer_city) : null,
    "customer.state": customerSourcesAllowed ? textOrNull(vehicle.customer_state) : null,
    "customer.zip": customerSourcesAllowed ? textOrNull(vehicle.customer_zip) : null,
    "customer.phone": customerSourcesAllowed ? textOrNull(vehicle.customer_phone) : null,
    "customer.email": customerSourcesAllowed ? textOrNull(vehicle.customer_email) : null,
    "customer.idNumber": null,
    "dealer.legalName": dealerData?.legal_name ?? null,
    "dealer.licenseNumber": dealerData?.dealer_number ?? null,
    "dealer.fiNumber": dealerData?.fi_number ?? null,
    "dealer.vendorNumber": dealerData?.vendor_number ?? null,
    "dealer.address": dealerData?.street_address ?? null,
    "dealer.city": dealerData?.city ?? null,
    "dealer.state": dealerData?.state ?? null,
    "dealer.zip": dealerData?.zip ?? null,
    "dealer.phone": dealerData?.phone ?? null,
    "dealer.email": dealerData?.email ?? null,
    "employee.name": employee.name,
    "employee.title": employee.title,
    "employee.phone": employee.phone,
    "employee.email": employee.email,
    "location.name": location.name,
    "location.address": location.street_address,
    "location.city": location.city,
    "location.state": location.state,
    "location.zip": location.zip,
    "location.phone": location.phone,
    "location.email": location.email,
  };

  const preparedFields: SmartFormPreparedField[] = version.field_mapping.map((field) => {
    const sourceValue = field.source ? sourceValues[field.source] ?? null : null;
    const hasSource = sourceValue !== null && String(sourceValue).trim() !== "";
    const isConfirmation = field.type === "checkbox" || field.type === "confirm";
    let value: string | boolean;
    if (isConfirmation) {
      // Never auto-check an inspection confirmation or certification. Only an
      // explicit user action in the request may set these true.
      value = false;
    } else if (hasSource) {
      value = String(sourceValue).trim();
    } else {
      // Never display a mapping default as if it came from the record.
      value = "";
    }
    const resolvedSourceValue = hasSource ? String(sourceValue ?? "").trim() : null;
    const status = smartFormFieldStatus(isConfirmation ? null : resolvedSourceValue, value);
    const auto = !isConfirmation && status === "auto";
    const pdfMapped = Boolean(field.pdfField || field.pdfFields?.length || (field.overlay && !field.overlay.preprinted));
    return {
      key: field.key,
      label: field.label,
      type: field.type,
      value,
      source: field.source ?? null,
      source_value: resolvedSourceValue,
      status,
      auto,
      read_only: auto && !field.sensitive,
      required: field.required === true,
      sensitive: field.sensitive === true,
      help: field.help ?? null,
      placeholder: field.placeholder ?? null,
      options: field.options ?? [],
      confirmation_text: field.confirmationText ?? null,
      has_source_value: hasSource,
      pdf_mapped: pdfMapped,
      date_format: field.dateFormat ?? null,
      max_length: field.maxLength ?? null,
    };
  });

  const missing = smartFormMissingFields(version.field_mapping, Object.fromEntries(preparedFields.map((field) => [field.key, field.value])));
  const issues: string[] = [];
  if (!vehicle.dealership_location_id) {
    issues.push("This vehicle has no selected dealership location. Select or link a dealership location before generating a state inspection form.");
  }
  if (vehicle.dealership_location_id && !dealer) {
    issues.push(`No licensed dealer record is linked to the selected dealership location${location.name ? ` (${location.name})` : ""}. Dealership fields cannot be populated automatically.`);
  }
  if (dealerData?.state && template.state_code && dealerData.state.toUpperCase() !== template.state_code.toUpperCase()) {
    issues.push(`The linked dealer is licensed in ${dealerData.state.toUpperCase()}, not ${template.state_code}. Select the vehicle's correct ${template.state_code} dealership location; a different dealer's location will not be used.`);
  }
  if (location.state && template.state_code && location.state.toUpperCase() !== template.state_code.toUpperCase()) {
    issues.push(`The selected dealership location is in ${location.state.toUpperCase()}, not ${template.state_code}. Confirm the licensed inspection location before generating this form.`);
  }
  // Customer data is never fabricated. When a role cannot view customer records
  // or no customer is linked, owner fields simply remain blank for manual entry.

  const label = `${vehicle.year ?? ""} ${vehicle.make ?? ""} ${vehicle.model ?? ""}`.trim() || "Vehicle";
  const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const fileName = safeSmartFormFilename(
    `${template.state_code}_${template.form_number}_${vehicle.vin || vehicle.id.slice(0, 8)}_${dateStamp}.pdf`,
    "State_Form.pdf",
  );

  return {
    template,
    version,
    vehicle: {
      id: vehicle.id,
      label: `${label}${vehicle.vin ? ` · ${vehicle.vin}` : ""}`,
      vin: vehicle.vin,
      year: Number(vehicle.year),
      make: vehicle.make,
      model: vehicle.model,
      body_style: vehicle.body_style,
      exterior_color: vehicle.exterior_color,
      dealership_location_id: vehicle.dealership_location_id,
      dealership_location: location.name,
      customer_id: customerRestricted ? null : textOrNull(vehicle.resolved_customer_id),
      deal_id: textOrNull(vehicle.resolved_deal_id),
    },
    dealership_location: location,
    licensed_dealer: dealerData,
    customer,
    customer_info_restricted: customerRestricted,
    employee,
    transactions,
    workflows: workflows.map((workflow) => ({ ...workflow, state_code: String(workflow.state_code ?? "") })),
    fields: preparedFields,
    missing,
    complete: missing.length === 0 && issues.length === 0,
    issues,
    file_name: fileName,
    generated_at: new Date().toISOString(),
  };
}

function mergeRequestValues(
  prepared: SmartFormPrepareResponse,
  inputValues: unknown,
): { values: Record<string, string | boolean>; missing: SmartFormMissingField[] } {
  const mappingByKey = new Map(prepared.version.field_mapping.map((field) => [field.key, field]));
  const submitted = inputValues && typeof inputValues === "object" && !Array.isArray(inputValues)
    ? (inputValues as Record<string, unknown>)
    : {};
  const values: Record<string, string | boolean> = {};
  for (const field of prepared.fields) {
    const definition = mappingByKey.get(field.key);
    const hasSubmitted = Object.prototype.hasOwnProperty.call(submitted, field.key);
    let value: string | boolean = field.value;
    if (hasSubmitted) {
      const raw = submitted[field.key];
      if (definition?.type === "checkbox" || definition?.type === "confirm") {
        value = raw === true || raw === "true" || raw === "1" || raw === "on";
      } else {
        value = typeof raw === "string" ? raw.trim() : raw === null || raw === undefined ? "" : String(raw).trim();
      }
      if (typeof value === "string") {
        const max = definition?.maxLength ?? 500;
        if (value.length > max) value = value.slice(0, max);
      }
    }
    values[field.key] = value;
  }
  const missing = smartFormMissingFields(prepared.version.field_mapping, values);
  for (const field of prepared.version.field_mapping) {
    if (field.type !== "date") continue;
    const value = String(values[field.key] ?? "").trim();
    if (!value) continue;
    if (!formatSmartFormDate(value, field.dateFormat ?? "mmddyyyy")) {
      if (!missing.some((item) => item.key === field.key)) {
        missing.push({ key: field.key, label: field.label, reason: "missing" });
      }
    }
  }
  return { values, missing };
}

export type SmartFormGenerated = {
  buffer: Buffer;
  file_name: string;
  prepared: SmartFormPrepareResponse;
  values: Record<string, string | boolean>;
  warnings: string[];
  pageCount: number;
};

export async function buildSmartFormPdf(options: SmartFormPrepareOptions & { values?: unknown }): Promise<SmartFormGenerated> {
  const prepared = await prepareSmartForm(options);
  if (!prepared.version?.field_mapping.length) {
    throw new ApiError(409, "This form template has no field mapping yet. An administrator must configure the mapping before it can be generated.");
  }
  const { values, missing } = mergeRequestValues(prepared, options.values);
  if (prepared.issues.length > 0) {
    throw new ApiError(422, prepared.issues[0], undefined, {
      missing_fields: missing,
      issues: prepared.issues,
      fields: Object.fromEntries(missing.map((item) => [item.key, item.reason === "confirmation_required" ? "Confirmation is required." : "This field is required."])),
    });
  }
  if (missing.length > 0) {
    throw new ApiError(422, "Complete the required fields before generating the PDF.", undefined, {
      missing_fields: missing,
      issues: prepared.issues,
      fields: Object.fromEntries(missing.map((item) => [item.key, item.reason === "confirmation_required" ? "Confirmation is required." : "This field is required."])),
    });
  }
  const versionRow = await query<{ storage_path: string }>(
    "SELECT storage_path FROM smart_form_template_versions WHERE id = $1 LIMIT 1",
    [prepared.version.id],
  );
  if (!versionRow[0]) throw new ApiError(404, "Template file not found.");
  const templateBytes = await storedBuffer(versionRow[0].storage_path);
  const templatePdf = await PDFDocument.load(templateBytes, { updateMetadata: false });
  const templatePageCount = templatePdf.getPageCount();
  const result = await fillSmartFormPdf({ templateBytes, fieldMapping: prepared.version.field_mapping, values });
  if (result.pageCount !== templatePageCount) {
    throw new ApiError(500, "The generated PDF did not preserve the official page count.");
  }
  return {
    buffer: result.buffer,
    file_name: prepared.file_name,
    prepared,
    values,
    warnings: result.warnings,
    pageCount: result.pageCount,
  };
}

export async function saveSmartFormGeneration(
  options: SmartFormPrepareOptions & { values?: unknown },
): Promise<{
  generation: SmartFormHistoryItem;
  attachment: Attachment;
  duplicate: boolean;
  missing: SmartFormMissingField[];
  issues: string[];
}> {
  if (!accessHas(options.access, "documents:create")) {
    throw new ApiError(403, "You do not have permission to save forms to vehicle documents.");
  }
  const generated = await buildSmartFormPdf(options);
  const { prepared, buffer, file_name: fileName, values } = generated;
  const digest = sha256Hex(buffer);
  const transactionId = textOrNull(options.transactionId);
  const workflowId = textOrNull(options.workflowId);

  const existingAttachments = await query<Attachment & { uploaded_by_name?: string | null }>(
    `SELECT a.*, u.name AS uploaded_by_name
       FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by
      WHERE a.vehicle_id = $1 AND a.deleted_at IS NULL AND a.category = 'smart_form'
        AND a.content_sha256 = $2
      ORDER BY a.created_at DESC LIMIT 1`,
    [prepared.vehicle.id, digest],
  );
  let attachment = existingAttachments[0] ?? null;
  let duplicate = Boolean(attachment);

  if (attachment) {
    if (transactionId) {
      await linkAttachmentToTransaction(attachment.id, transactionId, options.user.id);
    }
    const existingGeneration = await query<Record<string, unknown>>(
      "SELECT * FROM smart_form_generations WHERE attachment_id = $1 ORDER BY generated_at DESC LIMIT 1",
      [attachment.id],
    );
    if (existingGeneration[0]) {
      if (transactionId || workflowId) {
        await query(
          `UPDATE smart_form_generations
              SET title_transaction_id = COALESCE(title_transaction_id, $2),
                  bmv_workflow_id = COALESCE(bmv_workflow_id, $3)
            WHERE id = $1`,
          [existingGeneration[0].id, transactionId, workflowId],
        );
      }
      const history = await getSmartFormHistoryById(String(existingGeneration[0].id), options.access);
      if (history) {
        return { generation: history, attachment, duplicate, missing: [], issues: [] };
      }
    }
  } else {
    const notes = `${prepared.template.state_code} Form ${prepared.template.form_number} — ${prepared.template.name}`
      + `${prepared.version.revision ? ` (rev ${prepared.version.revision})` : ""}. `
      + `Generated ${prepared.generated_at.slice(0, 10)} by ${options.user.name}. Template version ${prepared.version.id}.`;
    attachment = await createAttachment({
      entityType: "vehicle",
      entityId: prepared.vehicle.id,
      category: "smart_form",
      filename: fileName,
      mimeType: "application/pdf",
      data: buffer,
      size: buffer.length,
      userId: options.user.id,
      actorRole: options.user.role,
      documentType: "smart_form",
      documentNotes: notes,
    });
    if (transactionId) {
      await linkAttachmentToTransaction(attachment.id, transactionId, options.user.id);
    }
  }

  if (!attachment) throw new ApiError(500, "The form could not be saved to vehicle documents.");
  const confirmations = Object.fromEntries(
    prepared.version.field_mapping
      .filter((field) => field.type === "checkbox" || field.type === "confirm")
      .map((field) => [field.key, values[field.key] === true]),
  );
  let generationRows: Record<string, unknown>[];
  if (duplicate) {
    const existingGeneration = await query<Record<string, unknown>>(
      "SELECT * FROM smart_form_generations WHERE attachment_id = $1 ORDER BY generated_at DESC LIMIT 1",
      [attachment.id],
    );
    if (existingGeneration[0]) {
      if (transactionId || workflowId) {
        await query(
          `UPDATE smart_form_generations
              SET title_transaction_id = COALESCE(title_transaction_id, $2),
                  bmv_workflow_id = COALESCE(bmv_workflow_id, $3)
            WHERE id = $1`,
          [existingGeneration[0].id, transactionId, workflowId],
        );
      }
      generationRows = existingGeneration;
    } else {
      generationRows = await query<Record<string, unknown>>(
        `INSERT INTO smart_form_generations
           (template_id, template_version_id, attachment_id, vehicle_id, customer_id, deal_id,
            title_transaction_id, bmv_workflow_id, state_code, form_number, form_name, category,
            file_name, template_revision, field_values, missing_fields, confirmations,
            generated_by, generated_by_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,'[]'::jsonb,$16::jsonb,$17,$18)
         RETURNING *`,
        [prepared.template.id, prepared.version.id, attachment.id, prepared.vehicle.id, prepared.vehicle.customer_id,
          prepared.vehicle.deal_id, transactionId, workflowId, prepared.template.state_code, prepared.template.form_number,
          prepared.template.name, prepared.template.category, fileName, prepared.version.revision, JSON.stringify(values),
          JSON.stringify(confirmations), options.user.id, options.user.name],
      );
    }
  } else {
    generationRows = await query<Record<string, unknown>>(
      `INSERT INTO smart_form_generations
         (template_id, template_version_id, attachment_id, vehicle_id, customer_id, deal_id,
          title_transaction_id, bmv_workflow_id, state_code, form_number, form_name, category,
          file_name, template_revision, field_values, missing_fields, confirmations,
          generated_by, generated_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,'[]'::jsonb,$16::jsonb,$17,$18)
       RETURNING *`,
      [prepared.template.id, prepared.version.id, attachment.id, prepared.vehicle.id, prepared.vehicle.customer_id,
        prepared.vehicle.deal_id, transactionId, workflowId, prepared.template.state_code, prepared.template.form_number,
        prepared.template.name, prepared.template.category, fileName, prepared.version.revision, JSON.stringify(values),
        JSON.stringify(confirmations), options.user.id, options.user.name],
    );
  }
  const generationId = String(generationRows[0].id);
  const history = await getSmartFormHistoryById(generationId, options.access);
  if (!history) throw new ApiError(500, "The form record could not be loaded.");
  return { generation: history, attachment, duplicate, missing: [], issues: [] };
}

function mapHistoryRow(row: Record<string, unknown>, access?: AccessContext): SmartFormHistoryItem {
  const hideCustomer = access ? !accessHas(access, "customers:view") : false;
  return {
    id: String(row.id),
    template_id: textOrNull(row.template_id),
    template_version_id: textOrNull(row.template_version_id),
    attachment_id: textOrNull(row.attachment_id),
    vehicle_id: textOrNull(row.vehicle_id),
    vehicle_label: textOrNull(row.vehicle_label),
    vin: textOrNull(row.vin),
    customer_id: hideCustomer ? null : textOrNull(row.customer_id),
    customer_name: hideCustomer ? null : textOrNull(row.customer_name),
    deal_id: textOrNull(row.deal_id),
    deal_number: textOrNull(row.deal_number),
    title_transaction_id: textOrNull(row.title_transaction_id),
    bmv_workflow_id: textOrNull(row.bmv_workflow_id),
    state_code: String(row.state_code ?? ""),
    form_number: String(row.form_number ?? ""),
    form_name: String(row.form_name ?? ""),
    category: String(row.category ?? ""),
    file_name: String(row.file_name ?? ""),
    template_revision: textOrNull(row.template_revision),
    generated_by: textOrNull(row.generated_by),
    generated_by_name: textOrNull(row.generated_by_name),
    generated_at: String(row.generated_at),
    attachment_original_filename: textOrNull(row.attachment_original_filename),
  };
}

async function getSmartFormHistoryById(id: string, access: AccessContext): Promise<SmartFormHistoryItem | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Record<string, unknown>>(
    `SELECT g.*,
            concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin,
            COALESCE(NULLIF(ct.business_name, ''), NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '')) AS customer_name,
            d.deal_number, a.original_filename AS attachment_original_filename
       FROM smart_form_generations g
       LEFT JOIN vehicles v ON v.id = g.vehicle_id
       LEFT JOIN customers c ON c.id = g.customer_id
       LEFT JOIN contacts ct ON ct.id = c.contact_id
       LEFT JOIN deals d ON d.id = g.deal_id
       LEFT JOIN attachments a ON a.id = g.attachment_id
      WHERE g.id = $1 LIMIT 1`,
    [id],
  );
  if (!rows[0]) return null;
  if (!access.allLocations) {
    const rowsScope = await query<{ id: string }>(
      `SELECT g.id FROM smart_form_generations g
         LEFT JOIN vehicles v ON v.id = g.vehicle_id
        WHERE g.id = $1
          AND (v.dealership_location_id IS NULL OR v.dealership_location_id = ANY($2::uuid[]))`,
      [id, access.locationIds],
    );
    if (!rowsScope[0]) return null;
  }
  return mapHistoryRow(rows[0], access);
}

export async function listSmartFormHistory(
  filters: { vehicleId?: string | null; workflowId?: string | null; transactionId?: string | null; templateId?: string | null; limit?: number } = {},
  access?: AccessContext,
): Promise<SmartFormHistoryItem[]> {
  const params: unknown[] = [];
  const where: string[] = ["TRUE"];
  if (filters.vehicleId && isUuid(filters.vehicleId)) {
    params.push(filters.vehicleId);
    where.push(`g.vehicle_id = $${params.length}`);
  }
  if (filters.workflowId && isUuid(filters.workflowId)) {
    params.push(filters.workflowId);
    where.push(`g.bmv_workflow_id = $${params.length}`);
  }
  if (filters.transactionId && isUuid(filters.transactionId)) {
    params.push(filters.transactionId);
    where.push(`g.title_transaction_id = $${params.length}`);
  }
  if (filters.templateId && isUuid(filters.templateId)) {
    params.push(filters.templateId);
    where.push(`g.template_id = $${params.length}`);
  }
  if (access && !access.allLocations) {
    const scope = locationScopeClause("v.dealership_location_id", accessLocationScope(access), params.length + 1);
    params.push(...scope.params);
    where.push(`(${scope.sql})`);
  }
  const limit = Math.max(1, Math.min(200, filters.limit ?? 100));
  params.push(limit);
  const rows = await query<Record<string, unknown>>(
    `SELECT g.*,
            concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.vin,
            COALESCE(NULLIF(ct.business_name, ''), NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '')) AS customer_name,
            d.deal_number, a.original_filename AS attachment_original_filename
       FROM smart_form_generations g
       LEFT JOIN vehicles v ON v.id = g.vehicle_id
       LEFT JOIN customers c ON c.id = g.customer_id
       LEFT JOIN contacts ct ON ct.id = c.contact_id
       LEFT JOIN deals d ON d.id = g.deal_id
       LEFT JOIN attachments a ON a.id = g.attachment_id
      WHERE ${where.join(" AND ")}
      ORDER BY g.generated_at DESC
      LIMIT $${params.length}`,
    params,
  );
  return rows.map((row) => mapHistoryRow(row, access));
}

export async function listSmartFormVehicleOptions(
  search: string,
  access: AccessContext,
): Promise<Array<{ id: string; label: string; vin: string; year: number; make: string; model: string; dealership_location: string | null }>> {
  const options = await searchVehicleOptions(search, "", accessLocationScope(access));
  return options.map((option) => ({
    id: option.id,
    label: option.label,
    vin: option.vin,
    year: Number(option.year),
    make: option.make,
    model: option.model,
    dealership_location: option.dealership_location ?? null,
  }));
}

export function smartFormCatalogMeta() {
  return {
    categories: SMART_FORM_CATEGORIES,
    supported_states: SMART_FORM_STATES,
    states: US_STATES,
    source_keys: [...SMART_FORM_SOURCE_KEYS],
    
  };
}
