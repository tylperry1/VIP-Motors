import { createWorker, type Worker } from "tesseract.js";
import sharp from "sharp";
import { US_STATES } from "./constants";
import { query } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";

export type ScanFieldKey =
  | "vin"
  | "title_number"
  | "issuing_state"
  | "year"
  | "make"
  | "model"
  | "owner_name"
  | "previous_owner"
  | "dealer_name"
  | "lienholder"
  | "assignment_info"
  | "odometer"
  | "issue_date"
  | "body_type"
  | "color"
  | "plate";

export const SCAN_FIELD_KEYS: ScanFieldKey[] = [
  "vin",
  "title_number",
  "issuing_state",
  "year",
  "make",
  "model",
  "owner_name",
  "previous_owner",
  "dealer_name",
  "lienholder",
  "assignment_info",
  "odometer",
  "issue_date",
  "body_type",
  "color",
  "plate",
];

export type ScanFields = {
  vin: string | null;
  title_number: string | null;
  issuing_state: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  owner_name: string | null;
  previous_owner: string | null;
  dealer_name: string | null;
  lienholder: string | null;
  assignment_info: string | null;
  odometer: string | null;
  issue_date: string | null;
  body_type: string | null;
  color: string | null;
  plate: string | null;
  other_identifiers: Record<string, string>;
  /** Per-field confidence (0-100). Fields without a confident read are omitted. */
  field_confidence: Record<string, number>;
  /** Where each field came from: text = selectable PDF text, ocr = OCR, manual = user correction. */
  field_method: Record<string, "text" | "ocr" | "manual" | null>;
  raw_text: string;
  confidence: number;
  warnings: string[];
};

export type ScannedImageResult = {
  name: string;
  mime_type: string;
  size: number;
  text: string;
  confidence: number;
};

export type TitleScanPage = {
  index: number;
  file_name: string;
  file_index: number;
  /** text = selectable PDF text, ocr = OCR on a rendered/scanned page, image = uploaded image OCR, blank = empty page */
  source: "text" | "ocr" | "image" | "blank";
  text: string;
  confidence: number;
  blank: boolean;
  rotated: boolean;
  duplicate_of: number | null;
  extraction_note: string;
  preview: string | null;
};

export type ScanTitleCandidate = {
  id: string;
  index: number;
  label: string;
  page_numbers: number[];
  fields: ScanFields;
  warnings: string[];
};

export type RecognizeTitleFileResult = {
  images: ScannedImageResult[];
  fields: ScanFields;
  titles: ScanTitleCandidate[];
  pages: TitleScanPage[];
  file_count: number;
  pdf_count: number;
  page_count: number;
  warnings: string[];
};

export type ScanDifference = {
  field: string;
  label: string;
  scanned: string;
  stored: string;
  differs: boolean;
};

export type ScanMatch = {
  kind: "title_record" | "vehicle";
  id: string;
  vehicle_id: string;
  title_record_id: string | null;
  vin: string;
  label: string;
  vehicle_status: string;
  title_status: string | null;
  processing_status: string | null;
  title_number: string | null;
  title_state: string | null;
  title_holder: string | null;
  title_location: string | null;
  physical_location: string | null;
  physical_location_type: string | null;
  physical_custodian: string | null;
  physical_location_verified: boolean | null;
  dealership_location: string | null;
  exact: boolean;
  match_reason: string;
  differences: ScanDifference[];
  href: string;
};

export type ScanMatchResult = {
  scanned: ScanFields;
  exact: ScanMatch[];
  possible: ScanMatch[];
  matches: ScanMatch[];
  has_exact: boolean;
  no_match: boolean;
  message: string;
};

/** Error with an HTTP status that the title-scan routes return to the user. */
export class TitleScanError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = "title_scan_error") {
    super(message);
    this.name = "TitleScanError";
    this.status = status;
    this.code = code;
  }
}

export const TITLE_SCAN_LIMITS = {
  maxFiles: 6,
  maxImageBytes: 15 * 1024 * 1024,
  maxPdfBytes: 25 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
  maxPdfPages: 30,
};

const VIN_ALLOWED = /^[A-HJ-NPR-Z0-9]{17}$/;
const LABEL_PREFIX = "^(?:\\d+[.)]\\s*)?";
const PDF_MAGIC = "%PDF-";

function cleanLineValue(value: string | undefined | null, max = 160): string | null {
  if (!value) return null;
  const cleaned = value.replace(/\s+/g, " ").replace(/^[:\-#.\s]+/, "").trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

function normalizeOcrVin(raw: string): string | null {
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/O/g, "0").replace(/I/g, "1").replace(/Q/g, "0");
  if (compact.length === 17 && VIN_ALLOWED.test(compact)) return compact;
  const match = compact.match(/[A-HJ-NPR-Z0-9]{17}/);
  if (match && VIN_ALLOWED.test(match[0])) return match[0];
  return null;
}

function extractLabeledValue(lines: string[], labels: RegExp): string | null {
  for (const line of lines) {
    const match = line.match(labels);
    if (match && match[1]) {
      const value = cleanLineValue(match[1]);
      if (value) return value;
    }
  }
  return null;
}

function findUnlabeledVin(lines: string[]): string | null {
  // Accept a standalone 17-character VIN token, or one line of spaced single
  // characters (OCR sometimes splits a VIN). Never join whole words together:
  // that can turn title headers into a fake VIN on poor scans.
  for (const line of lines) {
    const tokens = line.toUpperCase().split(/\s+/).filter(Boolean);
    for (const token of tokens) {
      if (token.length === 17 && /[0-9]/.test(token)) {
        const candidate = normalizeOcrVin(token);
        if (candidate) return candidate;
      }
    }
    const compact = line.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (compact.length === 17 && tokens.length >= 8 && tokens.every((token) => token.length <= 2) && /[0-9]/.test(compact)) {
      const candidate = normalizeOcrVin(compact);
      if (candidate) return candidate;
    }
  }
  return null;
}

function parseYear(value: string | null): number | null {
  if (!value) return null;
  const match = value.match(/\b(19|20)\d{2}\b/);
  if (!match) return null;
  const year = Number(match[0]);
  return year >= 1900 && year <= 2100 ? year : null;
}

function parseDate(value: string | null): string | null {
  if (!value) return null;
  const cleaned = value.replace(/,/g, "").trim();
  let match = cleaned.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (match) {
    const month = match[1].padStart(2, "0");
    const day = match[2].padStart(2, "0");
    let year = match[3];
    if (year.length === 2) year = `20${year}`;
    return `${year}-${month}-${day}`;
  }
  match = cleaned.match(/^([A-Za-z]+)\s+(\d{1,2})\s+(\d{4})$/);
  if (match) {
    const monthNames = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    const monthIndex = monthNames.findIndex((name) => name.startsWith(match![1].toLowerCase().slice(0, 3)));
    if (monthIndex >= 0) return `${match[3]}-${String(monthIndex + 1).padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  }
  return null;
}

function stateCodeFromText(value: string | null): string | null {
  if (!value) return null;
  const cleaned = value.replace(/[^A-Za-z ]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();
  for (const state of US_STATES) {
    if (new RegExp(`\\b${state.name.replace(/\s+/g, "\\s+")}\\b`, "i").test(cleaned)) return state.code;
  }
  const code = upper.match(/\b([A-Z]{2})\b/);
  if (code && US_STATES.some((state) => state.code === code[1])) return code[1];
  return null;
}

function detectState(lines: string[]): string | null {
  const labeled = extractLabeledValue(
    lines,
    new RegExp(`${LABEL_PREFIX}(?:ISSUING\\s+STATE|STATE\\s+OF\\s+ISSU(?:ANCE|E)|ISSUED\\s+BY|JURISDICTION|STATE)\\s*[:#-]?\\s*(.+)$`, "i"),
  );
  const labeledCode = stateCodeFromText(labeled);
  if (labeledCode) return labeledCode;
  for (const line of lines) {
    const stateOf = line.match(/\bSTATE\s+OF\s+([A-Za-z ]{4,24})/i);
    if (stateOf) {
      const fromFull = stateCodeFromText(stateOf[1]);
      if (fromFull) return fromFull;
    }
  }
  for (const line of lines) {
    for (const state of US_STATES) {
      if (new RegExp(`^\\s*STATE\\s+OF\\s+${state.name}\\b`, "i").test(line)) return state.code;
    }
  }
  for (const line of lines) {
    const code = line.match(/\b(?:ISSUING\s+STATE|STATE\s+OF\s+ISSU(?:ANCE|E)|ISSUED\s+BY|JURISDICTION)\s*[:#-]?\s*([A-Z]{2})\b/i);
    if (code && US_STATES.some((state) => state.code === code[1].toUpperCase())) return code[1].toUpperCase();
  }
  // A standalone state name near the top of a title is a common header format.
  for (const line of lines.slice(0, 6)) {
    const trimmed = line.trim();
    const match = US_STATES.find((state) => new RegExp(`^${state.name}$`, "i").test(trimmed));
    if (match) return match.code;
  }
  return null;
}

function labelPattern(body: string): RegExp {
  return new RegExp(`${LABEL_PREFIX}(?:${body})\\s*[:#-]?\\s*(.+)$`, "i");
}

const FIELD_PATTERNS: Record<Exclude<ScanFieldKey, "vin" | "title_number" | "issuing_state" | "year">, RegExp> = {
  make: labelPattern("MAKE"),
  model: labelPattern("MODEL"),
  owner_name: labelPattern("OWNER(?:\\s+NAME)?|REGISTERED\\s+OWNER|TITLE\\s+HOLDER|NAME\\s+OF\\s+OWNER"),
  previous_owner: labelPattern("PREVIOUS\\s+OWNER(?:S)?|FORMER\\s+OWNER|PRIOR\\s+OWNER(?:S)?"),
  dealer_name: labelPattern("DEALER(?:\\s+(?:NAME|INFO(?:RMATION)?))?|DEALERSHIP|SELLING\\s+DEALER"),
  lienholder: labelPattern("LIEN\\s*HOLDER|FIRST\\s+LIEN(?:HOLDER)?|LIENHOLDER|SECURED\\s+PARTY|LIEN\\s+TO"),
  assignment_info: labelPattern("ASSIGNMENT(?:\\s+(?:INFO(?:RMATION)?|TO))?|REASSIGNMENT|ASSIGNED\\s+TO|TRANSFER(?:RED)?\\s+TO"),
  odometer: labelPattern("ODOMETER(?:\\s+(?:READING|DISCLOSURE))?|MILEAGE"),
  issue_date: labelPattern("ISSUE\\s+DATE|DATE\\s+ISSUED|ISSUED(?:\\s+DATE)?"),
  body_type: labelPattern("BODY\\s+TYPE|BODY\\s+STYLE|VEHICLE\\s+TYPE"),
  color: labelPattern("COLOR|COLOUR"),
  plate: labelPattern("PLATE|LICENSE\\s+PLATE|LICENSE\\s+NUMBER"),
};

/**
 * Turns OCR or selectable PDF text into suggested title fields. Extracted data
 * is never treated as verified legal data: callers must show it for review and
 * confirmation.
 */
export function parseTitleText(rawText: string, confidence = 0, method?: "text" | "ocr"): ScanFields {
  const textValue = (rawText ?? "").replace(/\r/g, "");
  // Tesseract often separates characters with ambiguous spaces; keep both a
  // line view and a compact view for identifiers.
  const lines = textValue.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const warnings: string[] = [];
  const resolvedMethod: "text" | "ocr" = method ?? (confidence >= 99 ? "text" : "ocr");
  const resolvedConfidence = confidence > 0 ? confidence : resolvedMethod === "text" ? 100 : 0;

  const vinLine = lines.find((line) => /\bVIN\b/i.test(line));
  const vin = vinLine ? normalizeOcrVin(vinLine.replace(/^.*?\bVIN\b/i, "").replace(/^[\s:.#-]+/, "")) : null;
  const finalVin = vin ?? findUnlabeledVin(lines);

  let titleNumber = extractLabeledValue(lines, labelPattern("TITLE\\s*(?:NUMBER|NO\\.?|#)"));
  if (!titleNumber) {
    titleNumber = extractLabeledValue(lines, labelPattern("(?:DOCUMENT|CERTIFICATE)\\s*(?:NUMBER|NO\\.?|#)"));
  }
  if (titleNumber) {
    // Strip trailing words if labels were printed on one line.
    titleNumber = titleNumber.replace(/\s+(?:VIN|YEAR|MAKE|MODEL|OWNER|DEALER|ISSUE DATE)\b.*$/i, "").replace(/^[^A-Z0-9]+/i, "").trim();
    titleNumber = titleNumber.split(/\s+/)[0] || null;
    if (titleNumber && titleNumber.length > 40) titleNumber = titleNumber.slice(0, 40);
  }

  const issuingState = detectState(lines);
  const year = parseYear(extractLabeledValue(lines, labelPattern("MODEL\\s+YEAR|YEAR")));
  const makeRaw = extractLabeledValue(lines, FIELD_PATTERNS.make);
  const modelRaw = extractLabeledValue(lines, FIELD_PATTERNS.model);
  const ownerRaw = extractLabeledValue(lines, FIELD_PATTERNS.owner_name);
  const previousOwnerRaw = extractLabeledValue(lines, FIELD_PATTERNS.previous_owner);
  const dealerRaw = extractLabeledValue(lines, FIELD_PATTERNS.dealer_name);
  const lienholderRaw = extractLabeledValue(lines, FIELD_PATTERNS.lienholder);
  const assignmentRaw = extractLabeledValue(lines, FIELD_PATTERNS.assignment_info);
  const odometerRaw = extractLabeledValue(lines, FIELD_PATTERNS.odometer);
  const bodyTypeRaw = extractLabeledValue(lines, FIELD_PATTERNS.body_type);
  const colorRaw = extractLabeledValue(lines, FIELD_PATTERNS.color);
  const plateRaw = extractLabeledValue(lines, FIELD_PATTERNS.plate);
  const issueDateRaw = extractLabeledValue(lines, FIELD_PATTERNS.issue_date);
  const issueDate = parseDate(issueDateRaw);

  const other: Record<string, string> = {};
  const otherPatterns: Array<[string, RegExp]> = [
    ["body_type", FIELD_PATTERNS.body_type],
    ["color", FIELD_PATTERNS.color],
    ["plate", FIELD_PATTERNS.plate],
    ["odometer", FIELD_PATTERNS.odometer],
    ["series", labelPattern("SERIES")],
    ["restrictions", labelPattern("RESTRICTIONS?")],
  ];
  for (const [key, pattern] of otherPatterns) {
    const value = extractLabeledValue(lines, pattern);
    if (value) other[key] = value.slice(0, 80);
  }

  const make = makeRaw ? makeRaw.replace(/\s+(?:MODEL|VIN|YEAR|BODY|COLOR|OWNER|DEALER)\b.*$/i, "").slice(0, 60) : null;
  const model = modelRaw ? modelRaw.replace(/\s+(?:BODY|VIN|YEAR|MAKE|COLOR|OWNER|DEALER)\b.*$/i, "").slice(0, 60) : null;
  const ownerName = ownerRaw ? ownerRaw.slice(0, 160) : null;
  const previousOwner = previousOwnerRaw ? previousOwnerRaw.slice(0, 160) : null;
  const dealerName = dealerRaw ? dealerRaw.slice(0, 160) : null;
  const lienholder = lienholderRaw ? lienholderRaw.slice(0, 160) : null;
  const assignmentInfo = assignmentRaw ? assignmentRaw.slice(0, 240) : null;
  const odometer = odometerRaw ? odometerRaw.slice(0, 60) : null;
  const bodyType = bodyTypeRaw ? bodyTypeRaw.slice(0, 80) : null;
  const color = colorRaw ? colorRaw.slice(0, 60) : null;
  const plate = plateRaw ? plateRaw.slice(0, 40) : null;

  if (!finalVin) warnings.push("VIN was not confidently read. Verify it from the title before matching.");
  if (!titleNumber) warnings.push("Title number was not read.");
  if (!issuingState) warnings.push("Issuing state was not read.");
  if (!year && !make && !model) warnings.push("Vehicle year, make and model were not read.");
  if (resolvedMethod === "ocr" && resolvedConfidence > 0 && resolvedConfidence < 70) {
    warnings.push("OCR confidence is low. Check every extracted field against the title image.");
  }
  if (lines.length === 0) warnings.push("No text was recognized in the uploaded file.");

  const fieldConfidence: Record<string, number> = {};
  const fieldMethod: Record<string, "text" | "ocr" | "manual" | null> = {};
  const assignConfidence = (key: ScanFieldKey, present: boolean) => {
    if (!present) return;
    fieldConfidence[key] = resolvedConfidence;
    fieldMethod[key] = resolvedMethod;
  };
  assignConfidence("vin", Boolean(finalVin));
  assignConfidence("title_number", Boolean(titleNumber));
  assignConfidence("issuing_state", Boolean(issuingState));
  assignConfidence("year", Boolean(year));
  assignConfidence("make", Boolean(make));
  assignConfidence("model", Boolean(model));
  assignConfidence("owner_name", Boolean(ownerName));
  assignConfidence("previous_owner", Boolean(previousOwner));
  assignConfidence("dealer_name", Boolean(dealerName));
  assignConfidence("lienholder", Boolean(lienholder));
  assignConfidence("assignment_info", Boolean(assignmentInfo));
  assignConfidence("odometer", Boolean(odometer));
  assignConfidence("issue_date", Boolean(issueDate));
  assignConfidence("body_type", Boolean(bodyType));
  assignConfidence("color", Boolean(color));
  assignConfidence("plate", Boolean(plate));

  return {
    vin: finalVin,
    title_number: titleNumber,
    issuing_state: issuingState,
    year,
    make,
    model,
    owner_name: ownerName,
    previous_owner: previousOwner,
    dealer_name: dealerName,
    lienholder,
    assignment_info: assignmentInfo,
    odometer,
    issue_date: issueDate,
    body_type: bodyType,
    color,
    plate,
    other_identifiers: other,
    field_confidence: fieldConfidence,
    field_method: fieldMethod,
    raw_text: textValue.slice(0, 20000),
    confidence: Math.max(0, Math.min(100, Math.round(resolvedConfidence))),
    warnings,
  };
}

function scanText(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

function sanitizeNumberMap(input: unknown, max = 100): Record<string, number> {
  if (!input || typeof input !== "object") return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>).slice(0, 24)) {
    const num = Number(value);
    if (Number.isFinite(num)) out[key.slice(0, 40)] = Math.max(0, Math.min(max, Math.round(num)));
  }
  return out;
}

function sanitizeMethodMap(input: unknown): Record<string, "text" | "ocr" | "manual" | null> {
  if (!input || typeof input !== "object") return {};
  const out: Record<string, "text" | "ocr" | "manual" | null> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>).slice(0, 24)) {
    out[key.slice(0, 40)] = value === "text" || value === "ocr" || value === "manual" ? value : null;
  }
  return out;
}

/** Accepts reviewed/edited OCR fields from the scan review screen. */
export function sanitizeScanFields(input: unknown): ScanFields {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const rawVin = scanText(body.vin, 40);
  const vin = rawVin ? normalizeOcrVin(rawVin) ?? (rawVin.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 17) || null) : null;
  const yearRaw = typeof body.year === "number" ? body.year : Number(scanText(body.year, 4) ?? 0);
  const year = Number.isFinite(yearRaw) && yearRaw >= 1900 && yearRaw <= 2100 ? Math.floor(yearRaw) : null;
  const stateRaw = scanText(body.issuing_state, 20)?.toUpperCase() ?? null;
  const issuingState = stateRaw && US_STATES.some((state) => state.code === stateRaw) ? stateRaw : null;
  const issueRaw = scanText(body.issue_date, 30);
  const otherRaw = body.other_identifiers && typeof body.other_identifiers === "object" ? (body.other_identifiers as Record<string, unknown>) : {};
  const other: Record<string, string> = {};
  for (const [key, value] of Object.entries(otherRaw).slice(0, 12)) {
    const cleaned = scanText(value, 80);
    if (cleaned) other[key.slice(0, 40)] = cleaned;
  }
  const confidenceRaw = Number(body.confidence ?? 0);
  return {
    vin,
    title_number: scanText(body.title_number, 60),
    issuing_state: issuingState,
    year,
    make: scanText(body.make, 60),
    model: scanText(body.model, 60),
    owner_name: scanText(body.owner_name, 160),
    previous_owner: scanText(body.previous_owner, 160),
    dealer_name: scanText(body.dealer_name, 160),
    lienholder: scanText(body.lienholder, 160),
    assignment_info: scanText(body.assignment_info, 240),
    odometer: scanText(body.odometer, 60),
    issue_date: parseDate(issueRaw) ?? issueRaw,
    body_type: scanText(body.body_type, 80),
    color: scanText(body.color, 60),
    plate: scanText(body.plate, 40),
    other_identifiers: other,
    field_confidence: sanitizeNumberMap(body.field_confidence),
    field_method: sanitizeMethodMap(body.field_method),
    raw_text: typeof body.raw_text === "string" ? body.raw_text.slice(0, 20000) : "",
    confidence: Number.isFinite(confidenceRaw) ? Math.max(0, Math.min(100, Math.round(confidenceRaw))) : 0,
    warnings: Array.isArray(body.warnings)
      ? body.warnings.filter((warning): warning is string => typeof warning === "string").slice(0, 20)
      : [],
  };
}

/* ------------------------------------------------------------------ PDF support */

type PDFiumLibraryType = import("@hyzyla/pdfium").PDFiumLibrary;
let pdfiumLibraryPromise: Promise<PDFiumLibraryType> | null = null;

async function getPdfium(): Promise<PDFiumLibraryType> {
  if (!pdfiumLibraryPromise) {
    pdfiumLibraryPromise = import("@hyzyla/pdfium")
      .then((mod) => mod.PDFiumLibrary.init())
      .catch((error) => {
        pdfiumLibraryPromise = null;
        throw error;
      });
  }
  return pdfiumLibraryPromise;
}

export function isPdfBuffer(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 1024).toString("latin1");
  return head.includes(PDF_MAGIC);
}

function normalizeForCompare(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
}

function tokenSimilarity(a: string, b: string): number {
  const setA = new Set(normalizeForCompare(a).split(" ").filter(Boolean));
  const setB = new Set(normalizeForCompare(b).split(" ").filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let common = 0;
  for (const token of setA) if (setB.has(token)) common += 1;
  return common / Math.max(setA.size, setB.size);
}

function isDuplicateText(previous: string, current: string, previousFields: ScanFields, currentFields: ScanFields): boolean {
  const a = normalizeForCompare(previous);
  const b = normalizeForCompare(current);
  if (a.length >= 30 && a === b) return true;
  const sameVin = Boolean(previousFields.vin && currentFields.vin && previousFields.vin === currentFields.vin);
  const sameTitle = Boolean(
    previousFields.title_number && currentFields.title_number && previousFields.title_number === currentFields.title_number,
  );
  if ((sameVin || sameTitle) && a.length >= 30 && tokenSimilarity(previous, current) >= 0.85) return true;
  return false;
}

/** Estimates the share of dark pixels to identify blank pages. */
function inkRatioFromRgba(data: Uint8Array, width: number, height: number): number {
  const pixelCount = width * height;
  if (pixelCount <= 0) return 0;
  const step = Math.max(1, Math.floor(pixelCount / 40000));
  let sampled = 0;
  let dark = 0;
  for (let pixel = 0; pixel < pixelCount; pixel += step) {
    const offset = pixel * 4;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    sampled += 1;
    if (r < 225 || g < 225 || b < 225) dark += 1;
  }
  return sampled === 0 ? 0 : dark / sampled;
}

async function renderPdfPage(
  page: import("@hyzyla/pdfium").PDFiumPage,
  mode: "ocr" | "preview",
): Promise<{ buffer: Buffer; preview: string | null; width: number; height: number; inkRatio: number }> {
  const size = page.getOriginalSize();
  // PDFium applies the page /Rotate value and renders pages upright.
  const maxWidth = mode === "ocr" ? 1800 : 1200;
  const targetScale = mode === "ocr" ? 2 : 1.2;
  const scale = Math.max(0.5, Math.min(targetScale, maxWidth / Math.max(1, size.originalWidth)));
  let inkRatio = 0;
  const rendered = await page.render({
    scale,
    render: async (options) => {
      inkRatio = inkRatioFromRgba(options.data, options.width, options.height);
      const image = sharp(Buffer.from(options.data), {
        raw: { width: options.width, height: options.height, channels: 4 },
      });
      if (mode === "ocr") return image.png().toBuffer();
      return image.removeAlpha().jpeg({ quality: 72 }).toBuffer();
    },
  });
  const buffer = Buffer.from(rendered.data);
  let preview: string | null = null;
  if (mode === "ocr") {
    const previewBuffer = await sharp(buffer).resize({ width: 1000, withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
    preview = `data:image/jpeg;base64,${previewBuffer.toString("base64")}`;
  } else {
    preview = `data:image/jpeg;base64,${buffer.toString("base64")}`;
  }
  return { buffer, preview, width: rendered.width, height: rendered.height, inkRatio };
}

async function processPdfFile(
  file: { name: string; mimeType: string; buffer: Buffer },
  fileIndex: number,
  worker: Worker,
): Promise<{ pages: TitleScanPage[]; pdfCount: number }> {
  if (!isPdfBuffer(file.buffer)) {
    throw new TitleScanError(400, `${file.name} is not a valid PDF file. Upload a PDF, JPG, PNG, WebP, TIFF or BMP file.`, "invalid_pdf");
  }
  let library: PDFiumLibraryType;
  try {
    library = await getPdfium();
  } catch (error) {
    console.error("[title-scan] PDF engine failed to start", error);
    throw new TitleScanError(503, "The PDF reader could not start. Try again or upload title images instead.", "pdf_engine_unavailable");
  }
  let document: import("@hyzyla/pdfium").PDFiumDocument;
  try {
    document = await library.loadDocument(new Uint8Array(file.buffer));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/password/i.test(message)) {
      throw new TitleScanError(
        422,
        `${file.name} is password protected. Remove the password from the PDF and upload it again.`,
        "pdf_password_protected",
      );
    }
    throw new TitleScanError(
      422,
      `${file.name} could not be read. The PDF may be corrupted or in an unsupported format. Save it again as a standard PDF and retry.`,
      "pdf_corrupted",
    );
  }
  try {
    const pageCount = document.getPageCount();
    if (pageCount <= 0) {
      throw new TitleScanError(422, `${file.name} has no pages.`, "pdf_empty");
    }
    if (pageCount > TITLE_SCAN_LIMITS.maxPdfPages) {
      throw new TitleScanError(
        413,
        `${file.name} has ${pageCount} pages. The limit is ${TITLE_SCAN_LIMITS.maxPdfPages} pages per PDF. Upload a smaller document or the relevant pages only.`,
        "pdf_too_many_pages",
      );
    }
    const pages: TitleScanPage[] = [];
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
      const page = document.getPage(pageIndex);
      try {
        let text = page.getText().replace(/\r/g, "").trim();
        const compact = text.replace(/\s+/g, "");
        const hasSelectableText = compact.length >= 24;
        if (hasSelectableText) {
          const previewResult = await renderPdfPage(page, "preview");
          pages.push({
            index: pages.length + 1,
            file_name: file.name,
            file_index: fileIndex,
            source: "text",
            text: text.slice(0, 20000),
            confidence: 100,
            blank: false,
            rotated: false,
            duplicate_of: null,
            extraction_note: "Selectable PDF text was extracted without OCR.",
            preview: previewResult.preview,
          });
        } else {
          const rendered = await renderPdfPage(page, "ocr");
          const blank = rendered.inkRatio < 0.002;
          if (blank) {
            pages.push({
              index: pages.length + 1,
              file_name: file.name,
              file_index: fileIndex,
              source: "blank",
              text: "",
              confidence: 0,
              blank: true,
              rotated: false,
              duplicate_of: null,
              extraction_note: "Page is blank and was skipped.",
              preview: rendered.preview,
            });
          } else {
            const ocr = await worker.recognize(rendered.buffer);
            text = (ocr.data.text ?? "").trim();
            const confidence = Math.round(Number(ocr.data.confidence ?? 0));
            pages.push({
              index: pages.length + 1,
              file_name: file.name,
              file_index: fileIndex,
              source: "ocr",
              text: text.slice(0, 20000),
              confidence,
              blank: false,
              rotated: false,
              duplicate_of: null,
              extraction_note: "This page had no selectable text, so it was rendered and read with OCR.",
              preview: rendered.preview,
            });
          }
        }
      } finally {
        page.close();
      }
    }
    return { pages, pdfCount: 1 };
  } finally {
    document.destroy();
  }
}

async function processImageFile(
  file: { name: string; mimeType: string; buffer: Buffer },
  fileIndex: number,
  worker: Worker,
): Promise<{ page: TitleScanPage; image: ScannedImageResult }> {
  const result = await worker.recognize(file.buffer);
  const text = result.data.text ?? "";
  const confidence = Math.round(Number(result.data.confidence ?? 0));
  const page: TitleScanPage = {
    index: 0,
    file_name: file.name,
    file_index: fileIndex,
    source: "image",
    text: text.slice(0, 20000),
    confidence,
    blank: text.trim().length === 0,
    rotated: false,
    duplicate_of: null,
    extraction_note: "Image file was read with OCR.",
    preview: null,
  };
  const image: ScannedImageResult = {
    name: file.name,
    mime_type: file.mimeType,
    size: file.buffer.length,
    text: text.slice(0, 20000),
    confidence,
  };
  return { page, image };
}

function fieldsHaveIdentity(fields: ScanFields): boolean {
  return Boolean(fields.vin || fields.title_number);
}

function fieldsConflict(a: ScanFields, b: ScanFields): boolean {
  if (a.vin && b.vin && a.vin !== b.vin) return true;
  if (a.title_number && b.title_number && a.title_number.toUpperCase() !== b.title_number.toUpperCase()) return true;
  return false;
}

/** Builds title candidates from processed pages, merging continuations and flagging duplicate pages. */
function buildTitles(pages: TitleScanPage[], fileNames: string[]): ScanTitleCandidate[] {
  const pageFields = pages.map((page) =>
    page.blank ? null : parseTitleText(page.text, page.confidence, page.source === "text" ? "text" : "ocr"),
  );
  const duplicateIds = new Map<number, number>();
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    const fields = pageFields[index];
    if (!page || !fields || page.blank) continue;
    const textLength = normalizeForCompare(page.text).length;
    if (textLength < 30) continue;
    for (let previous = 0; previous < index; previous += 1) {
      const priorPage = pages[previous];
      const priorFields = pageFields[previous];
      if (!priorPage || !priorFields || priorPage.blank || priorPage.duplicate_of !== null) continue;
      if (isDuplicateText(priorPage.text, page.text, priorFields, fields)) {
        page.duplicate_of = priorPage.index;
        duplicateIds.set(page.index, priorPage.index);
        break;
      }
    }
  }

  type Group = { pages: number[]; fields: ScanFields[] };
  const groups: Group[] = [];
  let current: Group | null = null;
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    const fields = pageFields[index];
    if (page.blank || page.duplicate_of !== null || !fields) continue;
    if (fieldsHaveIdentity(fields)) {
      if (current) {
        const groupFields = current.fields;
        const conflicts = groupFields.some((existing) => fieldsConflict(existing, fields));
        if (conflicts) {
          current = { pages: [], fields: [] };
          groups.push(current);
        }
      } else {
        current = { pages: [], fields: [] };
        groups.push(current);
      }
      current.pages.push(page.index);
      current.fields.push(fields);
    } else if (current) {
      // A continuation page (no VIN or title number) belongs to the current title.
      current.pages.push(page.index);
      current.fields.push(fields);
    } else {
      current = { pages: [], fields: [] };
      groups.push(current);
      current.pages.push(page.index);
      current.fields.push(fields);
    }
  }

  if (groups.length === 0) {
    // No readable title information: return one empty candidate so the user can enter it.
    const text = pages.map((page) => page.text).join("\n");
    const confidence = pages.length ? pages.reduce((sum, page) => sum + page.confidence, 0) / pages.length : 0;
    const fields = parseTitleText(text, confidence, pages.some((page) => page.source === "text") ? "text" : "ocr");
    groups.push({ pages: pages.filter((page) => !page.blank).map((page) => page.index), fields: [fields] });
  }

  return groups.map((group, groupIndex) => {
    const groupPages = group.pages.map((pageNumber) => pages[pageNumber - 1]).filter(Boolean) as TitleScanPage[];
    const combinedText = groupPages.map((page) => page.text).join("\n");
    const nonBlank = groupPages.filter((page) => !page.blank);
    const averageConfidence = nonBlank.length
      ? nonBlank.reduce((sum, page) => sum + page.confidence, 0) / nonBlank.length
      : 0;
    const hasTextPages = nonBlank.some((page) => page.source === "text");
    const fields = parseTitleText(combinedText, averageConfidence, hasTextPages && !nonBlank.some((page) => page.source !== "text") ? "text" : "ocr");
    // Set each field's confidence and source method from the page it was read from.
    // Selectable text pages are certain; OCR pages keep their own confidence so a
    // poor-quality continuation page highlights only the fields it supplied.
    for (const key of SCAN_FIELD_KEYS) {
      const value = fields[key];
      if (value === null || value === undefined || value === "") continue;
      const needle = String(value).toUpperCase().replace(/\s+/g, " ").trim();
      if (!needle) continue;
      const textPage = nonBlank.find((page) => page.source === "text" && page.text.toUpperCase().replace(/\s+/g, " ").includes(needle));
      if (textPage) {
        fields.field_confidence[key] = 100;
        fields.field_method[key] = "text";
        continue;
      }
      const ocrPage = nonBlank.find((page) => page.source !== "text" && page.text.toUpperCase().replace(/\s+/g, " ").includes(needle));
      if (ocrPage) {
        fields.field_confidence[key] = ocrPage.confidence;
        fields.field_method[key] = "ocr";
      }
    }
    const warnings = [...fields.warnings];
    for (const page of groupPages) {
      if (page.source === "ocr" && page.confidence > 0 && page.confidence < 70) {
        const fileName = fileNames[page.file_index] ?? page.file_name;
        warnings.push(`Low OCR confidence (${page.confidence}%) on ${fileName} page ${page.index}. Check every extracted field against the page preview.`);
      }
      if (page.source === "image" && page.confidence > 0 && page.confidence < 70) {
        warnings.push(`Low OCR confidence (${page.confidence}%) on ${page.file_name}. Retake this image if the text is not clear.`);
      }
      if (page.source === "ocr" && !page.text.trim()) {
        warnings.push(`OCR could not read page ${page.index}. The scan may be poor quality; review the page preview or enter the fields manually.`);
      }
    }
    const label =
      [fields.year, fields.make, fields.model].filter(Boolean).join(" ") ||
      fields.vin ||
      fields.title_number ||
      `Title ${groupIndex + 1}`;
    return {
      id: `title-${groupIndex + 1}`,
      index: groupIndex + 1,
      label: String(label),
      page_numbers: groupPages.map((page) => page.index),
      fields,
      warnings,
    };
  });
}

/**
 * Processes uploaded title images and PDFs. PDFs use selectable text when it
 * exists and OCR on rendered pages when it does not. Every page is processed
 * separately, continuation pages are merged into their title, and duplicate
 * pages are flagged.
 */
export async function recognizeTitleFiles(
  files: Array<{ name: string; mimeType: string; buffer: Buffer }>,
): Promise<RecognizeTitleFileResult> {
  const pages: TitleScanPage[] = [];
  const images: ScannedImageResult[] = [];
  const documentWarnings: string[] = [];
  let pdfCount = 0;
  const fileNames = files.map((file) => file.name);
  let worker: Worker | null = null;
  try {
    for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
      const file = files[fileIndex];
      const mime = (file.mimeType || "").toLowerCase();
      if (mime === "application/pdf" || /\.pdf$/i.test(file.name)) {
        pdfCount += 1;
        if (!worker) {
          worker = await createWorker("eng", 1, {
            cachePath: process.env.TESSERACT_CACHE_PATH || "/tmp/vip-tess-cache",
          });
        }
        const result = await processPdfFile(file, fileIndex, worker);
        pages.push(...result.pages);
      } else {
        if (mime === "image/heic" || mime === "image/heif" || /\.(heic|heif)$/i.test(file.name)) {
          throw new TitleScanError(
            400,
            `${file.name} is a HEIC image. The title scan OCR pipeline does not read HEIC. Upload a JPG, PNG, PDF, WebP, TIFF or BMP file.`,
            "heic_unsupported",
          );
        }
        if (!worker) {
          worker = await createWorker("eng", 1, {
            cachePath: process.env.TESSERACT_CACHE_PATH || "/tmp/vip-tess-cache",
          });
        }
        const result = await processImageFile(file, fileIndex, worker);
        images.push(result.image);
        pages.push(result.page);
      }
    }
  } finally {
    if (worker) await worker.terminate();
  }

  pages.forEach((page, index) => {
    page.index = index + 1;
  });

  const titles = buildTitles(pages, fileNames);
  const blankPages = pages.filter((page) => page.blank);
  const duplicatePages = pages.filter((page) => page.duplicate_of !== null);
  if (blankPages.length > 0) {
    documentWarnings.push(`Blank page${blankPages.length === 1 ? "" : "s"} skipped: page ${blankPages.map((page) => page.index).join(", ")}.`);
  }
  if (duplicatePages.length > 0) {
    documentWarnings.push(
      `Possible duplicate page${duplicatePages.length === 1 ? "" : "s"} skipped: ${duplicatePages
        .map((page) => `page ${page.index} (same as page ${page.duplicate_of})`)
        .join(", ")}.`,
    );
  }
  if (titles.length > 1) {
    documentWarnings.push(
      `This document contains ${titles.length} different vehicle titles. Each title is listed separately; choose the title to review and save.`,
    );
  }
  const lowPages = pages.filter((page) => page.source === "ocr" && page.confidence > 0 && page.confidence < 70);
  if (lowPages.length > 0) {
    documentWarnings.push(
      `Low OCR confidence on page${lowPages.length === 1 ? "" : "s"} ${lowPages.map((page) => page.index).join(", ")}. Check the highlighted fields against the page preview.`,
    );
  }

  const primary = titles[0];
  return {
    images,
    fields: primary.fields,
    titles,
    pages,
    file_count: files.length,
    pdf_count: pdfCount,
    page_count: pages.length,
    warnings: documentWarnings,
  };
}

/** Backward-compatible image-only helper used by older callers. */
export async function recognizeTitleImages(
  files: Array<{ name: string; mimeType: string; buffer: Buffer }>,
): Promise<{ images: ScannedImageResult[]; fields: ScanFields }> {
  const result = await recognizeTitleFiles(files);
  return { images: result.images, fields: result.fields };
}

/* ------------------------------------------------------------------ matching */

type MatchRow = {
  vehicle_id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  vehicle_status: string;
  dealership_location: string | null;
  customer_name: string | null;
  title_record_id: string | null;
  title_number: string | null;
  title_state: string | null;
  title_holder: string | null;
  title_location: string | null;
  title_status: string | null;
  processing_status: string | null;
  physical_location: string | null;
  physical_location_type: string | null;
  physical_custodian: string | null;
  physical_location_verified: boolean | null;
};

const MATCH_SELECT = `
  SELECT v.id AS vehicle_id, v.vin, v.year, v.make, v.model, v.status AS vehicle_status,
         v.dealership_location,
         NULLIF(btrim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
         t.id AS title_record_id, t.title_number, t.title_state, t.title_holder, t.title_location,
         t.title_status, t.processing_status, t.physical_location, t.physical_location_type,
         t.physical_custodian, t.physical_location_verified
    FROM public.vehicles v
    LEFT JOIN public.title_records t ON t.vehicle_id = v.id AND t.deleted_at IS NULL
    LEFT JOIN public.customers c ON c.id = v.customer_id
`;

function sameValue(a: string | number | null | undefined, b: string | number | null | undefined): boolean {
  return String(a ?? "").trim().toUpperCase() === String(b ?? "").trim().toUpperCase();
}

function buildDifferences(row: MatchRow, scanned: ScanFields): ScanDifference[] {
  const differences: ScanDifference[] = [];
  const add = (field: string, label: string, scannedValue: string | number | null, storedValue: string | number | null) => {
    if (scannedValue === null || scannedValue === undefined || String(scannedValue).trim() === "") return;
    const differs = !sameValue(scannedValue, storedValue);
    differences.push({
      field,
      label,
      scanned: String(scannedValue),
      stored: storedValue === null || storedValue === undefined || String(storedValue).trim() === "" ? "Not on file" : String(storedValue),
      differs,
    });
  };
  add("vin", "VIN", scanned.vin, row.vin);
  if (row.title_record_id) {
    add("title_number", "Title number", scanned.title_number, row.title_number);
    add("issuing_state", "Issuing state", scanned.issuing_state, row.title_state);
    add("owner_name", "Owner / title holder", scanned.owner_name, row.title_holder ?? row.customer_name);
  }
  add("year", "Year", scanned.year, row.year);
  add("make", "Make", scanned.make, row.make);
  add("model", "Model", scanned.model, row.model);
  return differences;
}

function toMatch(row: MatchRow, scanned: ScanFields, kind: ScanMatch["kind"], exact: boolean, reason: string): ScanMatch {
  return {
    kind,
    id: kind === "title_record" ? (row.title_record_id as string) : row.vehicle_id,
    vehicle_id: row.vehicle_id,
    title_record_id: row.title_record_id,
    vin: row.vin,
    label: [row.year, row.make, row.model].filter(Boolean).join(" ") || row.vin,
    vehicle_status: row.vehicle_status,
    title_status: row.title_status,
    processing_status: row.processing_status,
    title_number: row.title_number,
    title_state: row.title_state,
    title_holder: row.title_holder ?? row.customer_name,
    title_location: row.title_location,
    physical_location: row.physical_location,
    physical_location_type: row.physical_location_type,
    physical_custodian: row.physical_custodian,
    physical_location_verified: row.physical_location_verified,
    dealership_location: row.dealership_location,
    exact,
    match_reason: reason,
    differences: buildDifferences(row, scanned),
    href: row.title_record_id ? `/vehicles/${row.vehicle_id}` : `/vehicles/${row.vehicle_id}`,
  };
}

export async function matchTitleScan(
  scanned: ScanFields,
  scope: LocationScope = { mode: "all" },
): Promise<ScanMatchResult> {
  const map = new Map<string, ScanMatch>();
  const addMatch = (match: ScanMatch) => {
    const key = `${match.kind}:${match.id}`;
    const existing = map.get(key);
    if (!existing) map.set(key, match);
    else {
      // Keep the strongest match but preserve the reasons that found it.
      if (match.exact && !existing.exact) existing.exact = true;
      if (!existing.match_reason.includes(match.match_reason)) existing.match_reason += `; ${match.match_reason}`;
    }
  };

  const runQuery = async (where: string, params: unknown[]) => {
    const scopeClause = locationScopeClause("v.dealership_location_id", scope, params.length + 1);
    const rows = await query<MatchRow>(
      `${MATCH_SELECT} WHERE v.deleted_at IS NULL AND ${where} AND ${scopeClause.sql} ORDER BY t.updated_at DESC NULLS LAST, v.updated_at DESC LIMIT 30`,
      [...params, ...scopeClause.params],
    );
    return rows;
  };

  if (scanned.vin) {
    const rows = await runQuery("upper(v.vin) = upper($1)", [scanned.vin]);
    for (const row of rows) {
      if (row.title_record_id) addMatch(toMatch(row, scanned, "title_record", true, "VIN matched an existing title record"));
      addMatch(toMatch(row, scanned, "vehicle", true, "VIN matched an existing vehicle"));
    }
  }

  if (scanned.title_number) {
    const number = scanned.title_number.replace(/\s+/g, "").toUpperCase();
    if (scanned.issuing_state) {
      const rows = await runQuery(
        "upper(regexp_replace(COALESCE(t.title_number, ''), '\\s+', '', 'g')) = $1 AND upper(COALESCE(t.title_state, '')) = $2",
        [number, scanned.issuing_state.toUpperCase()],
      );
      for (const row of rows) {
        if (row.title_record_id) addMatch(toMatch(row, scanned, "title_record", true, "Title number and issuing state matched an existing title record"));
      }
    } else {
      const rows = await runQuery(
        "upper(regexp_replace(COALESCE(t.title_number, ''), '\\s+', '', 'g')) = $1",
        [number],
      );
      for (const row of rows) {
        if (row.title_record_id) addMatch(toMatch(row, scanned, "title_record", false, "Title number matched, but the issuing state was not read"));
      }
    }
  }

  const hasExact = [...map.values()].some((match) => match.exact);
  const hasYearMakeModel = Boolean(scanned.year && (scanned.make || scanned.model));
  if (hasYearMakeModel && !hasExact) {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (scanned.year) {
      params.push(scanned.year);
      conditions.push(`v.year = $${params.length}`);
    }
    if (scanned.make) {
      params.push(scanned.make);
      conditions.push(`upper(v.make) = upper($${params.length})`);
    }
    if (scanned.model) {
      params.push(scanned.model);
      conditions.push(`upper(v.model) = upper($${params.length})`);
    }
    const rows = await runQuery(conditions.join(" AND "), params);
    for (const row of rows) {
      if (row.title_record_id) addMatch(toMatch(row, scanned, "title_record", false, "Possible match: same year, make and model"));
      addMatch(toMatch(row, scanned, "vehicle", false, "Possible match: same year, make and model"));
    }
  }

  const matches = [...map.values()].sort((a, b) => Number(b.exact) - Number(a.exact) || a.label.localeCompare(b.label));
  const exact = matches.filter((match) => match.exact);
  const possible = matches.filter((match) => !match.exact);
  const message = exact.length
    ? "Existing records matched this scan. Review the differences before attaching or changing anything."
    : possible.length
      ? "No exact match was found. Possible matches are shown below; review them before creating a new record."
      : scanned.vin || scanned.title_number
        ? "No existing vehicle or title record matched this scan. Review the extracted information before creating a new record."
        : "The scan did not contain enough identifiers to search existing records. Review the extracted information.";

  return {
    scanned,
    exact,
    possible,
    matches,
    has_exact: exact.length > 0,
    no_match: matches.length === 0,
    message,
  };
}
