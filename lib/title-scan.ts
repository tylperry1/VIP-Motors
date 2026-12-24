import { createWorker } from "tesseract.js";
import { US_STATES } from "./constants";
import { query } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";

export type ScanFields = {
  vin: string | null;
  title_number: string | null;
  issuing_state: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  owner_name: string | null;
  dealer_name: string | null;
  issue_date: string | null;
  other_identifiers: Record<string, string>;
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

const VIN_ALLOWED = /^[A-HJ-NPR-Z0-9]{17}$/;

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

function detectState(lines: string[]): string | null {
  const US = US_STATES;
  const labeled = extractLabeledValue(lines, /\b(?:ISSUING\s+STATE|STATE\s+OF\s+ISSUE|ISSUED\s+BY|JURISDICTION)\s*[:#-]?\s*(.+)$/i);
  const candidates = [...(labeled ? [labeled] : []), ...lines];
  for (const candidate of candidates) {
    for (const state of US) {
      if (new RegExp(`\\bSTATE OF ${state.name}\\b`, "i").test(candidate)) return state.code;
    }
    const code = candidate.match(/\b(?:ISSUING\s+STATE|STATE\s+OF\s+ISSUE|ISSUED\s+BY|JURISDICTION)\s*[:#-]?\s*([A-Z]{2})\b/i);
    if (code && US.some((state) => state.code === code[1].toUpperCase())) return code[1].toUpperCase();
  }
  for (const candidate of lines) {
    const stateOf = candidate.match(/\bSTATE OF\s+([A-Z]{2})\b/i);
    if (stateOf && US.some((state) => state.code === stateOf[1].toUpperCase())) return stateOf[1].toUpperCase();
  }
  return null;
}

/**
 * Turns OCR text into suggested title fields. OCR is never treated as verified
 * legal data: callers must show it for review and confirmation.
 */
export function parseTitleText(rawText: string, confidence = 0): ScanFields {
  const textValue = (rawText ?? "").replace(/\r/g, "");
  // Tesseract often separates characters with ambiguous spaces; keep both a
  // line view and a compact view for identifiers.
  const lines = textValue.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const warnings: string[] = [];

  const vinLine = lines.find((line) => /\bVIN\b/i.test(line));
  const vin = vinLine ? normalizeOcrVin(vinLine.replace(/^.*?\bVIN\b/i, "").replace(/^[\s:.#-]+/, "")) : null;
  const vinFallback = vin ?? normalizeOcrVin(textValue);
  const finalVin = vin ?? vinFallback;

  let titleNumber = extractLabeledValue(lines, /\bTITLE\s*(?:NUMBER|NO\.?|#)\s*[:.#-]?\s*(.+)$/i);
  if (!titleNumber) {
    titleNumber = extractLabeledValue(lines, /\b(?:DOCUMENT|CERTIFICATE)\s*(?:NUMBER|NO\.?|#)\s*[:.#-]?\s*(.+)$/i);
  }
  if (titleNumber) {
    // Strip trailing words if labels were printed on one line.
    titleNumber = titleNumber.replace(/\s+(?:VIN|YEAR|MAKE|MODEL|OWNER|DEALER|ISSUE DATE)\b.*$/i, "").replace(/^[^A-Z0-9]+/i, "").trim();
    titleNumber = titleNumber.split(/\s+/)[0] || null;
    if (titleNumber && titleNumber.length > 40) titleNumber = titleNumber.slice(0, 40);
  }

  const issuingState = detectState(lines);
  const year = parseYear(extractLabeledValue(lines, /\b(?:MODEL\s+YEAR|YEAR)\s*[:#-]?\s*(.+)$/i));
  const makeRaw = extractLabeledValue(lines, /\bMAKE\s*[:#-]?\s*(.+)$/i);
  const modelRaw = extractLabeledValue(lines, /\bMODEL\s*[:#-]?\s*(.+)$/i);
  const ownerName =
    extractLabeledValue(lines, /\b(?:OWNER(?:\s+NAME)?|REGISTERED\s+OWNER|TITLE\s+HOLDER)\s*[:#-]?\s*(.+)$/i) ??
    extractLabeledValue(lines, /\bNAME\s+OF\s+OWNER\s*[:#-]?\s*(.+)$/i);
  const dealerName =
    extractLabeledValue(lines, /\b(?:DEALER(?:\s+NAME)?|DEALERSHIP|LIEN\s+HOLDER)\s*[:#-]?\s*(.+)$/i) ??
    extractLabeledValue(lines, /\b(?:SELLING\s+DEALER|FIRST\s+LIEN)\s*[:#-]?\s*(.+)$/i);
  const issueDateRaw = extractLabeledValue(lines, /\b(?:ISSUE\s+DATE|DATE\s+ISSUED|ISSUED)\s*[:#-]?\s*(.+)$/i);
  const issueDate = parseDate(issueDateRaw);

  const other: Record<string, string> = {};
  const otherPatterns: Array<[string, RegExp]> = [
    ["body_type", /\b(?:BODY\s+TYPE|BODY\s+STYLE|VEHICLE\s+TYPE)\s*[:#-]?\s*(.+)$/i],
    ["color", /\b(?:COLOR|COLOUR)\s*[:#-]?\s*(.+)$/i],
    ["plate", /\b(?:PLATE|LICENSE\s+PLATE|LICENSE\s+NUMBER)\s*[:#-]?\s*(.+)$/i],
    ["odometer", /\b(?:ODOMETER|MILEAGE)\s*[:#-]?\s*(.+)$/i],
    ["series", /\bSERIES\s*[:#-]?\s*(.+)$/i],
    ["restrictions", /\bRESTRICTIONS?\s*[:#-]?\s*(.+)$/i],
  ];
  for (const [key, pattern] of otherPatterns) {
    const value = extractLabeledValue(lines, pattern);
    if (value) other[key] = value.slice(0, 80);
  }

  if (!finalVin) warnings.push("VIN was not confidently read. Verify it from the title before matching.");
  if (!titleNumber) warnings.push("Title number was not read.");
  if (!issuingState) warnings.push("Issuing state was not read.");
  if (!year && !makeRaw && !modelRaw) warnings.push("Vehicle year, make and model were not read.");
  if (confidence > 0 && confidence < 65) warnings.push("OCR confidence is low. Check every extracted field against the title image.");
  if (lines.length === 0) warnings.push("No text was recognized in the uploaded image.");

  return {
    vin: finalVin,
    title_number: titleNumber,
    issuing_state: issuingState,
    year,
    make: makeRaw ? makeRaw.replace(/\s+(?:MODEL|VIN|YEAR)\b.*$/i, "").slice(0, 60) : null,
    model: modelRaw ? modelRaw.replace(/\s+(?:BODY|VIN|YEAR|MAKE)\b.*$/i, "").slice(0, 60) : null,
    owner_name: ownerName ? ownerName.slice(0, 160) : null,
    dealer_name: dealerName ? dealerName.slice(0, 160) : null,
    issue_date: issueDate,
    other_identifiers: other,
    raw_text: textValue.slice(0, 20000),
    confidence: Math.max(0, Math.min(100, Math.round(confidence))),
    warnings,
  };
}

function scanText(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, max) : null;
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
    dealer_name: scanText(body.dealer_name, 160),
    issue_date: parseDate(issueRaw) ?? issueRaw,
    other_identifiers: other,
    raw_text: typeof body.raw_text === "string" ? body.raw_text.slice(0, 20000) : "",
    confidence: Number.isFinite(confidenceRaw) ? Math.max(0, Math.min(100, Math.round(confidenceRaw))) : 0,
    warnings: Array.isArray(body.warnings)
      ? body.warnings.filter((warning): warning is string => typeof warning === "string").slice(0, 20)
      : [],
  };
}

export async function recognizeTitleImages(
  files: Array<{ name: string; mimeType: string; buffer: Buffer }>,
): Promise<{ images: ScannedImageResult[]; fields: ScanFields }> {
  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  const images: ScannedImageResult[] = [];
  try {
    worker = await createWorker("eng", 1, {
      cachePath: process.env.TESSERACT_CACHE_PATH || "/tmp/vip-tess-cache",
    });
    for (const file of files) {
      const result = await worker.recognize(file.buffer);
      const text = result.data.text ?? "";
      const confidence = Number(result.data.confidence ?? 0);
      images.push({
        name: file.name,
        mime_type: file.mimeType,
        size: file.buffer.length,
        text: text.slice(0, 20000),
        confidence: Math.round(confidence),
      });
    }
  } finally {
    if (worker) await worker.terminate();
  }
  const combined = images.map((image) => image.text).join("\n");
  const averageConfidence = images.length
    ? images.reduce((sum, image) => sum + image.confidence, 0) / images.length
    : 0;
  const fields = parseTitleText(combined, averageConfidence);
  // Include extra warnings for unreadable multi-image scans.
  for (const image of images) {
    if (image.confidence < 45) {
      fields.warnings.push(`Low OCR confidence (${image.confidence}%) on ${image.name}. Retake this image if the text is not clear.`);
    }
  }
  return { images, fields };
}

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
