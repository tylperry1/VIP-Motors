import ExcelJS from "exceljs";
import type { PoolClient } from "pg";
import { STATE_CODES, US_STATES } from "./constants";
import { query, withTransaction } from "./db";
import { normalizeVin } from "./validation";

type RawValue = string | number | Date | null;
type RowRecord = { rowNumber: number; cells: RawValue[]; byHeader: Map<string, RawValue> };
type ExistingVehicle = { id: string; deal_number: string | null };

export class WorkbookReadError extends Error {
  constructor() {
    super("The uploaded file is not a readable Excel workbook.");
    this.name = "WorkbookReadError";
  }
}

export type ImportIssue = { sheet: string; row: number; reason: string };

export type SheetSummary = {
  name: string;
  rows: number;
  importedVehicles: number;
  importedSubmissions: number;
  importedExpenses: number;
  skipped: number;
  note?: string;
};

export type ImportSummary = {
  fileName: string;
  sheets: SheetSummary[];
  imported: { titles: number; submissions: number; expenses: number };
  skipped: number;
  duplicates: number;
  missingVin: number;
  invalid: number;
  review: number;
  referenceSheets: string[];
  issues: ImportIssue[];
};

const MAX_ISSUES = 300;
const MAX_REFERENCE_ROWS = 5000;

const ALIASES = {
  title: {
    vin: ["vin", "vinnumber", "vehicleidentificationnumber"],
    deal: ["deal", "dealnumber", "dealno", "dealnum", "deal#"],
    customer: ["customer", "customername", "name", "buyer", "purchaser"],
    phone: ["phone", "phonenumber", "customerphone", "telephone", "cell", "mobile"],
    year: ["year", "vehicleyear", "yr"],
    make: ["make", "vehiclemake"],
    model: ["model", "vehiclemodel"],
    state: ["state", "customerstate", "st"],
    bmv: ["bmv", "bmvstate", "bmvoffice"],
    status: ["status", "titlestatus"],
    paid: ["paid", "paidvia", "payment", "paymentmethod", "paymethod"],
    notes: ["notes", "note", "comments", "comment"],
    purchase: ["purchasedate", "purchase", "datepurchased", "datebought", "bought", "acquisitiondate", "date"],
    complete: ["completeby", "completion", "completiondate", "complete", "dueby", "deadline"],
    contact: ["contactdate", "contact", "lastcontact", "called", "datecontacted"],
    location: ["location", "dealership", "dealershiplocation", "store", "lot"],
  },
  submission: {
    vin: ["vin", "vinnumber", "vehicleidentificationnumber"],
    bmv: ["bmv", "bmvstate", "bmvoffice"],
    bmvDate: ["bmvdate", "datesubmitted", "submitted", "submissiondate", "dateout"],
    receiptDate: ["receiptdate", "received", "datereturned", "returneddate", "dateback"],
    party: ["typecustomername", "type", "customer", "customername", "name", "party"],
    notes: ["notes", "note", "comments"],
    tracking: ["trackingnumber", "tracking", "trackingno", "ups", "fedex"],
    check: ["check", "checknumber", "checkno"],
    status: ["status", "titlestatus"],
  },
  expense: {
    date: ["expensedate", "date", "purchasedate", "transactiondate"],
    description: ["description", "expense", "item", "details", "memo"],
    category: ["category", "expensecategory", "type"],
    amount: ["amount", "cost", "total", "price", "expenseamount"],
    method: ["paymentmethod", "paidvia", "payment", "method", "paidby"],
    customer: ["customer", "customername", "associatedcustomer", "name"],
    vin: ["vin", "vinnumber", "associatedvin"],
    location: ["location", "dealership", "dealershiplocation", "store"],
    reimbursement: ["reimbursementstatus", "reimbursement", "reimbursed", "reimburse", "status"],
    reimbursementDate: ["reimbursementdate", "datereimbursed", "reimburseddate", "paiddate"],
    notes: ["notes", "note", "comments"],
    descriptionFallback: ["receipt", "receiptattachment"],
  },
} as const;

const TITLE_SHEETS = new Set(["vipin", "vipoh", "vipcincy"]);
const REVIEW_TITLE_SHEETS = new Set(["wholesale", "misc", "chargeoffs", "chargeoffrepos", "missing"]);
const SUBMISSION_SHEETS = new Set(["titlesout"]);
const EXPENSE_SHEETS = new Set(["reimburstments2026", "reimbursements2026", "reimburstments", "reimbursements"]);
const REFERENCE_SHEETS = new Set(["sheet24", "zzzz", "cvr"]);

function normalizeKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function cellValue(value: ExcelJS.CellValue): RawValue {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
    if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
    if (typeof value === "string" && value.trim().startsWith("=")) return null;
    return value;
  }
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("").trim() || null;
    }
    if ("text" in value && value.text !== undefined) return String(value.text).trim() || null;
    if ("result" in value) {
      // Formula cells use the cached result, never the formula text.
      const result = (value as { result?: unknown }).result;
      if (result === null || result === undefined) return null;
      if (result instanceof Date) return Number.isNaN(result.getTime()) ? null : result;
      if (typeof result === "object") {
        if ("error" in result) return null;
        return null;
      }
      if (typeof result === "boolean") return result ? "TRUE" : "FALSE";
      return typeof result === "number" || typeof result === "string" ? result : null;
    }
    if ("error" in value) return null;
  }
  return null;
}

function readSheet(sheet: ExcelJS.Worksheet): RowRecord[] {
  const rows: RowRecord[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells: RawValue[] = [];
    row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
      cells[columnNumber - 1] = cellValue(cell.value);
    });
    for (let index = 0; index < cells.length; index += 1) {
      if (cells[index] === undefined) cells[index] = null;
    }
    if (cells.every((value) => value === null || String(value).trim() === "")) return;
    rows.push({ rowNumber, cells, byHeader: new Map() });
  });
  return rows;
}

function matchAlias(header: string, aliases: readonly string[]): string | null {
  const key = normalizeKey(header);
  if (!key) return null;
  for (const alias of aliases) {
    if (key === normalizeKey(alias)) return alias;
  }
  for (const alias of aliases) {
    const normalized = normalizeKey(alias);
    if (normalized.length < 4 || key.length < 4) continue;
    if (key.startsWith(normalized) || normalized.startsWith(key)) return alias;
  }
  return null;
}

function detectHeader(
  rows: RowRecord[],
  profile: Record<string, readonly string[]>,
): { headerIndex: number; columns: Map<number, string> } | null {
  let bestIndex = -1;
  let bestColumns = new Map<number, string>();
  let bestScore = 0;
  const candidates = rows.slice(0, 15);

  for (let index = 0; index < candidates.length; index += 1) {
    const columns = new Map<number, string>();
    const seenKeys = new Set<string>();
    candidates[index].cells.forEach((cell, columnIndex) => {
      if (cell === null || cell instanceof Date) return;
      const header = String(cell).trim();
      if (!header || header.length > 80) return;
      for (const [canonical, aliases] of Object.entries(profile)) {
        if (seenKeys.has(canonical)) continue;
        if (matchAlias(header, aliases)) {
          columns.set(columnIndex, canonical);
          seenKeys.add(canonical);
          break;
        }
      }
    });
    if (columns.size > bestScore) {
      bestIndex = index;
      bestColumns = columns;
      bestScore = columns.size;
    }
  }

  if (bestIndex < 0 || bestScore < 2) return null;
  return { headerIndex: bestIndex, columns: bestColumns };
}

function headerObject(row: RowRecord, header: { columns: Map<number, string> }): Map<string, RawValue> {
  const map = new Map<string, RawValue>();
  header.columns.forEach((canonical, index) => {
    map.set(canonical, row.cells[index] ?? null);
  });
  return map;
}

function rawObject(row: RowRecord): Record<string, RawValue> {
  const data: Record<string, RawValue> = {};
  row.cells.forEach((value, index) => {
    if (value === null || String(value).trim() === "") return;
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) return;
      data[`col_${index + 1}`] = value.toISOString().slice(0, 10);
      return;
    }
    data[`col_${index + 1}`] = value;
  });
  return data;
}

function text(value: RawValue | undefined): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 10000) / 10000);
  }
  return value.trim();
}

function toDate(value: RawValue | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  if (typeof value === "number") {
    if (value < 20000 || value > 80000) return null;
    const ms = Math.round((value - 25569) * 86400 * 1000);
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }
  const raw = value.trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const date = new Date(`${raw.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw.slice(0, 10)) return null;
    return date.toISOString().slice(0, 10);
  }
  const usMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (usMatch) {
    let year = Number(usMatch[3]);
    if (year < 100) year += year < 30 ? 2000 : 1900;
    const month = Number(usMatch[1]);
    const day = Number(usMatch[2]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      Number.isNaN(date.getTime()) ||
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return date.toISOString().slice(0, 10);
  }
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function normalizeState(value: RawValue | undefined): string | null {
  const raw = text(value).toUpperCase().replace(/\./g, "").trim();
  if (!raw) return null;
  if (STATE_CODES.includes(raw as (typeof STATE_CODES)[number])) return raw;
  const match = US_STATES.find((state) => state.name.toUpperCase() === raw);
  return match?.code ?? null;
}

function mapVehicleStatus(value: RawValue | undefined): { status: string; known: boolean } {
  const raw = normalizeKey(text(value));
  if (!raw) return { status: "ready_to_process", known: false };
  if (raw.includes("notcomplete") || raw.includes("incomplete") || raw === "open") {
    return { status: "not_completed", known: true };
  }
  if (raw.includes("ready")) return { status: "ready_to_process", known: true };
  if (raw.includes("waitingondoc") || raw.includes("waitingfordoc") || raw.includes("docs")) {
    return { status: "waiting_on_documents", known: true };
  }
  if (raw.includes("waitingonbmv") || raw.includes("waitingforbmv") || raw === "bmv") {
    return { status: "waiting_on_bmv", known: true };
  }
  if (raw.includes("titleout") || raw === "out") return { status: "title_out", known: true };
  if (raw.includes("complete") || raw.includes("done") || raw.includes("closed")) {
    return { status: "completed", known: true };
  }
  if (raw.includes("issue") || raw.includes("problem") || raw.includes("reject") || raw.includes("error")) {
    return { status: "issue", known: true };
  }
  if (raw.includes("awaiting")) return { status: "awaiting_title", known: true };
  if (raw.includes("received")) return { status: "title_received", known: true };
  if (raw.includes("processing")) return { status: "needs_processing", known: true };
  if (raw.includes("submitted")) return { status: "submitted_bmv", known: true };
  return { status: "ready_to_process", known: false };
}

function mapSubmissionStatus(value: RawValue | undefined, hasReceipt: boolean): string {
  const raw = normalizeKey(text(value));
  if (raw.includes("complete")) return "completed";
  if (raw.includes("received") || raw.includes("back") || raw.includes("return")) return "received";
  if (raw.includes("issue") || raw.includes("reject")) return "issue";
  if (raw.includes("wait") || raw.includes("bmv") || raw.includes("pending")) return "waiting";
  if (raw.includes("prep")) return "preparing";
  if (hasReceipt) return "received";
  return "submitted";
}

function mapExpenseCategory(value: RawValue | undefined): { category: string; known: boolean } {
  const raw = normalizeKey(text(value));
  if (!raw) return { category: "other", known: false };
  if (raw.includes("bmv")) return { category: "bmv_fees", known: true };
  if (raw.includes("title")) return { category: "title_fees", known: true };
  if (raw.includes("regist")) return { category: "registration", known: true };
  if (raw.includes("gas") || raw.includes("fuel")) return { category: "gas", known: true };
  if (raw.includes("park")) return { category: "parking", known: true };
  if (raw.includes("travel") || raw.includes("mileage") || raw.includes("hotel")) {
    return { category: "travel", known: true };
  }
  if (raw.includes("general") || raw.includes("dealership") || raw.includes("office")) {
    return { category: "general_dealership", known: true };
  }
  if (raw === "other" || raw.includes("misc")) return { category: "other", known: true };
  return { category: "other", known: false };
}

function mapReimbursement(value: RawValue | undefined): { status: string; known: boolean } {
  const raw = normalizeKey(text(value));
  if (!raw) return { status: "not_requested", known: true };
  if (raw.includes("reimburse") && !raw.includes("not") && !raw.includes("no")) {
    return { status: "reimbursed", known: true };
  }
  if (raw.includes("pending") || raw.includes("outstanding") || raw.includes("owed") || raw === "yes") {
    return { status: "pending", known: true };
  }
  if (raw.includes("denied") || raw.includes("notreimburse") || raw.includes("no") || raw === "n/a") {
    return { status: "denied", known: true };
  }
  return { status: "not_requested", known: false };
}

function inferLocation(
  sheetName: string,
  rowLocation: RawValue | undefined,
  locations: { id: string; location_name: string }[],
): { locationId: string; inferred: boolean } | null {
  const candidates: string[] = [];
  const normalizedSheet = normalizeKey(sheetName);
  const normalizedRow = normalizeKey(text(rowLocation));
  if (normalizedSheet.includes("cincy") || normalizedRow.includes("cincy")) candidates.push("cincy");
  if (normalizedSheet.endsWith("oh") || normalizedRow.endsWith("oh") || normalizedRow.includes("ohio")) {
    candidates.push("oh");
  }
  if (normalizedSheet.endsWith("in") || normalizedRow.endsWith("in") || normalizedRow.includes("indiana")) {
    candidates.push("in");
  }
  if (normalizedRow) candidates.push(normalizedRow);

  for (const candidate of candidates) {
    const match = locations.find((location) => normalizeKey(location.location_name).includes(candidate));
    if (match) return { locationId: match.id, inferred: false };
  }
  return locations[0] ? { locationId: locations[0].id, inferred: true } : null;
}

function parseYear(value: RawValue | undefined): number | null {
  const raw = text(value);
  if (!raw) return null;
  const number = Number(raw.replace(/[^0-9]/g, ""));
  if (!Number.isFinite(number)) return null;
  const year = number < 100 ? (number < 30 ? 2000 + number : 1900 + number) : number;
  return year >= 1885 && year <= 2100 ? year : null;
}

function parseAmount(value: RawValue | undefined): number | null {
  const raw = text(value).replace(/[$,\s]/g, "");
  if (!raw) return null;
  const negative = /^\(.*\)$/.test(raw);
  const number = Number(raw.replace(/[()]/g, ""));
  if (!Number.isFinite(number)) return null;
  return negative ? -number : number;
}

function splitVins(value: RawValue | undefined): string[] {
  return text(value)
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .map((vin) => vin.trim())
    .filter((vin) => vin.length >= 4 && vin.length <= 20);
}

function clean(value: string, max = 5000): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

export async function importWorkbook(
  buffer: Buffer,
  fileName: string,
  userId: string,
): Promise<{ batchId: string; summary: ImportSummary }> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  } catch (error) {
    console.error("[import] workbook parse failed", error);
    throw new WorkbookReadError();
  }

  const summary: ImportSummary = {
    fileName,
    sheets: [],
    imported: { titles: 0, submissions: 0, expenses: 0 },
    skipped: 0,
    duplicates: 0,
    missingVin: 0,
    invalid: 0,
    review: 0,
    referenceSheets: [],
    issues: [],
  };

  const addIssue = (sheet: string, row: number, reason: string) => {
    if (summary.issues.length < MAX_ISSUES) summary.issues.push({ sheet, row, reason });
  };

  return withTransaction(async (client: PoolClient) => {
    // Run one import at a time so two workbooks cannot race each other's
    // duplicate checks. Individual title saves use a per-VIN lock.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('vehicle-import'))");

    const batch = await client.query<{ id: string }>(
      "INSERT INTO import_batches (filename, uploaded_by, summary) VALUES ($1, $2, '{}'::jsonb) RETURNING id",
      [fileName, userId],
    );
    const batchId = batch.rows[0].id;

    const locationsResult = await client.query<{ id: string; location_name: string }>(
      "SELECT id, location_name FROM locations ORDER BY created_at ASC, location_name ASC",
    );
    const locations = locationsResult.rows;

    const existingVehicles = new Map<string, ExistingVehicle[]>();
    const vehicleRows = await client.query<{ id: string; vin: string; deal_number: string | null }>(
      "SELECT id, vin, deal_number FROM vehicles",
    );
    for (const row of vehicleRows.rows) {
      const key = normalizeVin(row.vin);
      const list = existingVehicles.get(key) ?? [];
      list.push({ id: row.id, deal_number: row.deal_number });
      existingVehicles.set(key, list);
    }

    const existingExpenses = new Set<string>();
    const expenseRows = await client.query<{
      source_sheet: string;
      source_row: number | null;
      expense_date: string;
      amount: string;
      description: string;
    }>(
      `SELECT source_sheet, source_row, expense_date, amount::text, description
         FROM expenses WHERE source_sheet IS NOT NULL`,
    );
    for (const row of expenseRows.rows) {
      existingExpenses.add(`${row.source_sheet}|${row.source_row ?? ""}`);
      existingExpenses.add(
        `${normalizeKey(row.source_sheet)}|${String(row.expense_date).slice(0, 10)}|${row.amount}|${normalizeKey(row.description).slice(0, 80)}`,
      );
    }

    const submissionsByVehicle = new Map<string, { id: string; source_sheet: string | null }>();
    const submissionRows = await client.query<{ id: string; vehicle_id: string; source_sheet: string | null }>(
      "SELECT id, vehicle_id, source_sheet FROM title_submissions",
    );
    for (const row of submissionRows.rows) {
      submissionsByVehicle.set(row.vehicle_id, { id: row.id, source_sheet: row.source_sheet });
    }

    let referenceCount = 0;
    const addReference = async (sheetName: string, row: RowRecord, reason: string) => {
      if (referenceCount >= MAX_REFERENCE_ROWS) return;
      referenceCount += 1;
      await client.query(
        `INSERT INTO import_reference_rows (batch_id, sheet_name, row_number, reason, data)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [batchId, sheetName, row.rowNumber, reason, JSON.stringify(rawObject(row))],
      );
    };

    const addStatusHistory = async (vehicleId: string, status: string) => {
      await client.query(
        `INSERT INTO status_history (vehicle_id, previous_status, new_status, changed_by)
         VALUES ($1, NULL, $2, $3)`,
        [vehicleId, status, userId],
      );
    };

    const createVehicle = async (
      sheetName: string,
      row: RowRecord,
      header: { columns: Map<number, string> },
      summaryRow: SheetSummary,
      options: { defaultStatus?: string; forceReview?: boolean },
    ) => {
      const map = headerObject(row, header);
      const vinRaw = text(map.get("vin"));
      if (!vinRaw) {
        summary.missingVin += 1;
        summaryRow.skipped += 1;
        addIssue(sheetName, row.rowNumber, "Missing VIN");
        await addReference(sheetName, row, "Missing VIN");
        return;
      }
      const vin = normalizeVin(vinRaw);
      if (vin.length < 4) {
        summary.invalid += 1;
        summaryRow.skipped += 1;
        addIssue(sheetName, row.rowNumber, `Invalid VIN "${vinRaw}"`);
        await addReference(sheetName, row, "Invalid VIN");
        return;
      }

      const existing = existingVehicles.get(vin);
      if (existing && existing.length > 0) {
        summary.duplicates += 1;
        summaryRow.skipped += 1;
        addIssue(sheetName, row.rowNumber, `Duplicate VIN ${vin} already on file`);
        await addReference(sheetName, row, `Duplicate VIN ${vin}`);
        return;
      }

      // Recheck the database in case another save committed after the map was
      // loaded. Imports are serialized, so only a direct title save can race here.
      const concurrent = await client.query<{ id: string }>(
        "SELECT id FROM vehicles WHERE upper(regexp_replace(vin, '[[:space:]-]', '', 'g')) = upper($1) LIMIT 1",
        [vin],
      );
      if (concurrent.rows[0]) {
        summary.duplicates += 1;
        summaryRow.skipped += 1;
        addIssue(sheetName, row.rowNumber, `Duplicate VIN ${vin} already on file`);
        await addReference(sheetName, row, `Duplicate VIN ${vin}`);
        return;
      }

      const year = parseYear(map.get("year"));
      const make = text(map.get("make"));
      const model = text(map.get("model"));
      if (!year || !make || !model) {
        summary.invalid += 1;
        summaryRow.skipped += 1;
        addIssue(sheetName, row.rowNumber, "Missing vehicle year, make or model");
        await addReference(sheetName, row, "Missing vehicle year, make or model");
        return;
      }

      const customerState = normalizeState(map.get("state"));
      const bmvState = normalizeState(map.get("bmv"));
      const state = customerState ?? bmvState ?? "IN";
      const mappedStatus = mapVehicleStatus(map.get("status"));
      const status = options.defaultStatus ?? mappedStatus.status;
      const location = inferLocation(sheetName, map.get("location"), locations);
      if (!location) {
        summary.invalid += 1;
        summaryRow.skipped += 1;
        addIssue(sheetName, row.rowNumber, "No dealership location is configured");
        await addReference(sheetName, row, "No dealership location is configured");
        return;
      }

      const reviewReasons: string[] = [];
      if (!mappedStatus.known) {
        const rawStatus = text(map.get("status"));
        reviewReasons.push(rawStatus ? `Unrecognised status "${rawStatus}"` : "Missing title status");
      }
      if (!customerState) reviewReasons.push("Missing customer state");
      if (location.inferred) reviewReasons.push("Dealership location inferred");
      if (!normalizeState(map.get("bmv"))) reviewReasons.push("Missing BMV state");
      if (!text(map.get("deal"))) reviewReasons.push("Missing deal number");
      if (!text(map.get("customer"))) reviewReasons.push("Missing customer name");
      if (!text(map.get("phone"))) reviewReasons.push("Missing customer phone");
      if (!toDate(map.get("purchase"))) reviewReasons.push("Missing purchase date");

      const purchaseDate = toDate(map.get("purchase"));
      const reviewNote = reviewReasons.length > 0 ? reviewReasons.join("; ") : null;
      const needsReview = reviewReasons.length > 0 || options.forceReview === true;

      let insertedId = "";
      try {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO vehicles (
             vin, year, make, model, location_id, sale_status, customer_name, customer_phone,
             state, date_added, purchase_date, status, notes, created_by, deal_number,
             bmv_state, paid_via, contact_date, complete_by, source_sheet, source_row,
             import_batch_id, needs_review, review_note
           ) VALUES ($1,$2,$3,$4,$5,'sold',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
           RETURNING id`,
          [
            vin,
            year,
            make.slice(0, 80),
            model.slice(0, 80),
            location.locationId,
            clean(text(map.get("customer")), 200),
            clean(text(map.get("phone")), 40),
            state,
            purchaseDate ?? new Date().toISOString().slice(0, 10),
            purchaseDate,
            status,
            clean(text(map.get("notes"))),
            userId,
            clean(text(map.get("deal")), 60),
            bmvState,
            clean(text(map.get("paid")), 80),
            toDate(map.get("contact")),
            toDate(map.get("complete")),
            sheetName,
            row.rowNumber,
            batchId,
            needsReview,
            reviewNote,
          ],
        );
        insertedId = inserted.rows[0].id;
      } catch (error) {
        console.error("[import] vehicle insert failed", sheetName, row.rowNumber, error);
        summary.invalid += 1;
        summaryRow.skipped += 1;
        addIssue(sheetName, row.rowNumber, "Database rejected this row");
        await addReference(sheetName, row, "Database rejected this row");
        return;
      }

      await addStatusHistory(insertedId, status);
      existingVehicles.set(vin, [{ id: insertedId, deal_number: clean(text(map.get("deal")), 60) }]);
      summary.imported.titles += 1;
      summaryRow.importedVehicles += 1;
      if (needsReview) {
        summary.review += 1;
        await addReference(sheetName, row, `Needs review: ${reviewNote ?? "flagged"}`);
      }
    };

    const processTitleSheet = async (
      sheet: ExcelJS.Worksheet,
      sheetName: string,
      options: { defaultStatus?: string; forceReview?: boolean },
    ) => {
      const rows = readSheet(sheet);
      const summaryRow: SheetSummary = {
        name: sheetName,
        rows: rows.length,
        importedVehicles: 0,
        importedSubmissions: 0,
        importedExpenses: 0,
        skipped: 0,
      };
      const header = detectHeader(rows, ALIASES.title);
      if (!header) {
        summary.referenceSheets.push(sheetName);
        summaryRow.note = "No title header row found; preserved as reference data.";
        for (const row of rows) await addReference(sheetName, row, "Reference: unrecognised layout");
        summary.sheets.push(summaryRow);
        return;
      }
      const headerRow = rows[header.headerIndex];
      const dataRows = rows.slice(header.headerIndex + 1);
      for (const row of dataRows) {
        if (row.rowNumber === headerRow.rowNumber) continue;
        const map = headerObject(row, header);
        if (normalizeKey(text(map.get("vin"))) === "vin") continue;
        await createVehicle(sheetName, row, header, summaryRow, options);
      }
      summary.sheets.push(summaryRow);
    };

    const processSubmissionSheet = async (sheet: ExcelJS.Worksheet, sheetName: string) => {
      const rows = readSheet(sheet);
      const summaryRow: SheetSummary = {
        name: sheetName,
        rows: rows.length,
        importedVehicles: 0,
        importedSubmissions: 0,
        importedExpenses: 0,
        skipped: 0,
      };
      const header = detectHeader(rows, ALIASES.submission);
      if (!header) {
        summary.referenceSheets.push(sheetName);
        summaryRow.note = "No Titles Out header row found; preserved as reference data.";
        for (const row of rows) await addReference(sheetName, row, "Reference: unrecognised layout");
        summary.sheets.push(summaryRow);
        return;
      }
      const seen = new Set<string>();
      for (const row of rows.slice(header.headerIndex + 1)) {
        const map = headerObject(row, header);
        const vin = normalizeVin(text(map.get("vin")));
        if (!vin) {
          summary.missingVin += 1;
          addIssue(sheetName, row.rowNumber, "Titles Out row without a VIN");
          await addReference(sheetName, row, "Missing VIN");
          summaryRow.skipped += 1;
          continue;
        }
        if (seen.has(vin)) {
          summary.duplicates += 1;
          addIssue(sheetName, row.rowNumber, `Repeated VIN ${vin} in Titles Out`);
          await addReference(sheetName, row, "Repeated row in sheet");
          summaryRow.skipped += 1;
          continue;
        }
        seen.add(vin);
        const vehicle = existingVehicles.get(vin)?.[0];
        if (!vehicle) {
          summary.invalid += 1;
          addIssue(sheetName, row.rowNumber, `VIN ${vin} has no customer title record`);
          await addReference(sheetName, row, "VIN not found in imported title records");
          summaryRow.skipped += 1;
          continue;
        }
        const existing = submissionsByVehicle.get(vehicle.id);
        if (existing && !existing.source_sheet) {
          summary.duplicates += 1;
          addIssue(sheetName, row.rowNumber, `VIN ${vin} already has a manually managed submission`);
          summaryRow.skipped += 1;
          continue;
        }

        const bmvState = normalizeState(map.get("bmv"));
        const bmvDate = toDate(map.get("bmvDate"));
        const receiptDate = toDate(map.get("receiptDate"));
        const submissionStatus = mapSubmissionStatus(map.get("status"), Boolean(receiptDate));
        try {
          await client.query(
            `INSERT INTO title_submissions
               (vehicle_id, bmv_state, bmv_date, receipt_date, party_name, notes, tracking_number,
                check_number, status, source_sheet, source_row, import_batch_id, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
             ON CONFLICT (vehicle_id) DO UPDATE SET
               bmv_state = EXCLUDED.bmv_state,
               bmv_date = EXCLUDED.bmv_date,
               receipt_date = EXCLUDED.receipt_date,
               party_name = EXCLUDED.party_name,
               notes = EXCLUDED.notes,
               tracking_number = EXCLUDED.tracking_number,
               check_number = EXCLUDED.check_number,
               status = EXCLUDED.status,
               source_sheet = EXCLUDED.source_sheet,
               source_row = EXCLUDED.source_row,
               import_batch_id = EXCLUDED.import_batch_id,
               updated_at = now()`,
            [
              vehicle.id,
              bmvState,
              bmvDate,
              receiptDate,
              clean(text(map.get("party")), 200),
              clean(text(map.get("notes"))),
              clean(text(map.get("tracking")), 120),
              clean(text(map.get("check")), 80),
              submissionStatus,
              sheetName,
              row.rowNumber,
              batchId,
              userId,
            ],
          );
          submissionsByVehicle.set(vehicle.id, { id: existing?.id ?? "", source_sheet: sheetName });
          summary.imported.submissions += 1;
          summaryRow.importedSubmissions += 1;
        } catch (error) {
          console.error("[import] submission insert failed", sheetName, row.rowNumber, error);
          summary.invalid += 1;
          addIssue(sheetName, row.rowNumber, "Database rejected this Titles Out row");
          await addReference(sheetName, row, "Database rejected this Titles Out row");
          summaryRow.skipped += 1;
        }
      }
      summary.sheets.push(summaryRow);
    };

    const processExpenseSheet = async (sheet: ExcelJS.Worksheet, sheetName: string) => {
      const rows = readSheet(sheet);
      const summaryRow: SheetSummary = {
        name: sheetName,
        rows: rows.length,
        importedVehicles: 0,
        importedSubmissions: 0,
        importedExpenses: 0,
        skipped: 0,
      };
      const header = detectHeader(rows, ALIASES.expense);
      if (!header) {
        summary.referenceSheets.push(sheetName);
        summaryRow.note = "No expense header row found; preserved as reference data.";
        for (const row of rows) await addReference(sheetName, row, "Reference: unrecognised layout");
        summary.sheets.push(summaryRow);
        return;
      }
      for (const row of rows.slice(header.headerIndex + 1)) {
        const map = headerObject(row, header);
        const amount = parseAmount(map.get("amount"));
        const expenseDate = toDate(map.get("date"));
        const description = text(map.get("description"));
        if (!description && !amount) {
          summaryRow.skipped += 1;
          continue;
        }
        if (amount === null || amount < 0) {
          summary.invalid += 1;
          addIssue(sheetName, row.rowNumber, "Expense row without a valid amount");
          await addReference(sheetName, row, "Invalid amount");
          summaryRow.skipped += 1;
          continue;
        }
        if (!expenseDate) {
          summary.invalid += 1;
          addIssue(sheetName, row.rowNumber, "Expense row without a valid date");
          await addReference(sheetName, row, "Invalid date");
          summaryRow.skipped += 1;
          continue;
        }

        const contentKey = `${normalizeKey(sheetName)}|${expenseDate}|${amount.toFixed(2)}|${normalizeKey(description).slice(0, 80)}`;
        const rowKey = `${sheetName}|${row.rowNumber}`;
        if (existingExpenses.has(rowKey) || existingExpenses.has(contentKey)) {
          summary.duplicates += 1;
          addIssue(sheetName, row.rowNumber, "Expense already imported");
          await addReference(sheetName, row, "Duplicate expense");
          summaryRow.skipped += 1;
          continue;
        }

        const mappedCategory = mapExpenseCategory(map.get("category"));
        const mappedReimbursement = mapReimbursement(map.get("reimbursement"));
        const location = inferLocation(sheetName, map.get("location"), locations);
        const vins = splitVins(map.get("vin"));
        const reviewReasons: string[] = [];
        if (!mappedCategory.known) {
          const rawCategory = text(map.get("category"));
          reviewReasons.push(rawCategory ? `Unrecognised category "${rawCategory}"` : "Missing category");
        }
        if (!mappedReimbursement.known) {
          reviewReasons.push(`Unrecognised reimbursement status "${text(map.get("reimbursement"))}"`);
        }
        if (!text(map.get("description"))) reviewReasons.push("Missing description");
        if (!location) reviewReasons.push("Dealership location not matched");
        else if (location.inferred) reviewReasons.push("Dealership location inferred");
        if (vins.length > 0 && !vins.some((vin) => existingVehicles.has(vin))) {
          reviewReasons.push("VIN not matched to a title record");
        }

        try {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO expenses
               (expense_date, description, category, amount, payment_method, customer_name, vin_text,
                location_id, reimbursement_status, reimbursement_date, notes, source_sheet, source_row,
                import_batch_id, needs_review, review_note, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
             RETURNING id`,
            [
              expenseDate,
              clean(description) ?? `Imported expense — ${sheetName} row ${row.rowNumber}`,
              mappedCategory.category,
              amount.toFixed(2),
              clean(text(map.get("method")), 60),
              clean(text(map.get("customer")), 200),
              clean(text(map.get("vin")), 500),
              location?.locationId ?? null,
              mappedReimbursement.status,
              toDate(map.get("reimbursementDate")),
              clean(text(map.get("notes"))),
              sheetName,
              row.rowNumber,
              batchId,
              reviewReasons.length > 0,
              reviewReasons.length > 0 ? reviewReasons.join("; ") : null,
              userId,
            ],
          );
          const expenseId = inserted.rows[0].id;
          const matchedVehicleIds = vins
            .map((vin) => existingVehicles.get(vin)?.[0]?.id)
            .filter((id): id is string => Boolean(id));
          if (matchedVehicleIds.length > 0) {
            await client.query(
              `INSERT INTO expense_vehicles (expense_id, vehicle_id)
               SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
              [expenseId, matchedVehicleIds],
            );
          }
          existingExpenses.add(rowKey);
          existingExpenses.add(contentKey);
          summary.imported.expenses += 1;
          summaryRow.importedExpenses += 1;
          if (reviewReasons.length > 0) {
            summary.review += 1;
            await addReference(sheetName, row, `Needs review: ${reviewReasons.join("; ")}`);
          }
        } catch (error) {
          console.error("[import] expense insert failed", sheetName, row.rowNumber, error);
          summary.invalid += 1;
          addIssue(sheetName, row.rowNumber, "Database rejected this expense row");
          await addReference(sheetName, row, "Database rejected this expense row");
          summaryRow.skipped += 1;
        }
      }
      summary.sheets.push(summaryRow);
    };

    const processReferenceSheet = async (sheet: ExcelJS.Worksheet, sheetName: string) => {
      const rows = readSheet(sheet);
      for (const row of rows) await addReference(sheetName, row, "Reference sheet preserved for review");
      summary.referenceSheets.push(sheetName);
      summary.sheets.push({
        name: sheetName,
        rows: rows.length,
        importedVehicles: 0,
        importedSubmissions: 0,
        importedExpenses: 0,
        skipped: 0,
        note: "Preserved as reference data pending review.",
      });
    };

    const classify = (name: string) => {
      const key = normalizeKey(name);
      if (TITLE_SHEETS.has(key)) return "title";
      if (REVIEW_TITLE_SHEETS.has(key)) return "review-title";
      if (SUBMISSION_SHEETS.has(key)) return "submission";
      if (EXPENSE_SHEETS.has(key)) return "expense";
      if (REFERENCE_SHEETS.has(key)) return "reference";
      return "unknown";
    };

    const sheets = workbook.worksheets.map((sheet) => ({ sheet, name: sheet.name, kind: classify(sheet.name) }));

    for (const entry of sheets.filter((sheet) => sheet.kind === "title")) {
      await processTitleSheet(entry.sheet, entry.name, {});
    }
    for (const entry of sheets.filter((sheet) => sheet.kind === "review-title")) {
      await processTitleSheet(entry.sheet, entry.name, {
        defaultStatus: normalizeKey(entry.name).includes("missing") ? "waiting_on_documents" : undefined,
        forceReview: true,
      });
    }
    for (const entry of sheets.filter((sheet) => sheet.kind === "submission")) {
      await processSubmissionSheet(entry.sheet, entry.name);
    }
    for (const entry of sheets.filter((sheet) => sheet.kind === "expense")) {
      await processExpenseSheet(entry.sheet, entry.name);
    }
    for (const entry of sheets.filter((sheet) => sheet.kind === "reference" || sheet.kind === "unknown")) {
      await processReferenceSheet(entry.sheet, entry.name);
    }

    summary.skipped = summary.sheets.reduce((total, sheet) => total + sheet.skipped, 0);
    await client.query("UPDATE import_batches SET summary = $2::jsonb WHERE id = $1", [batchId, JSON.stringify(summary)]);
    return { batchId, summary };
  });
}

export type ImportBatch = {
  id: string;
  filename: string;
  summary: ImportSummary;
  uploaded_by_name: string | null;
  created_at: string;
};

export async function listImportBatches(limit = 10): Promise<ImportBatch[]> {
  return query<ImportBatch>(
    `SELECT b.id, b.filename, b.summary, b.created_at, u.name AS uploaded_by_name
       FROM import_batches b LEFT JOIN users u ON u.id = b.uploaded_by
      ORDER BY b.created_at DESC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 50)],
  );
}

export async function getImportBatch(id: string): Promise<ImportBatch | null> {
  const rows = await query<ImportBatch>(
    `SELECT b.id, b.filename, b.summary, b.created_at, u.name AS uploaded_by_name
       FROM import_batches b LEFT JOIN users u ON u.id = b.uploaded_by
      WHERE b.id = $1 LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

export type ImportReferenceRow = {
  id: string;
  sheet_name: string;
  row_number: number | null;
  reason: string | null;
  data: Record<string, RawValue>;
};

export async function listReferenceRows(batchId: string, limit = 300): Promise<ImportReferenceRow[]> {
  return query<ImportReferenceRow>(
    `SELECT id, sheet_name, row_number, reason, data
       FROM import_reference_rows
      WHERE batch_id = $1
      ORDER BY sheet_name, row_number NULLS LAST
      LIMIT $2`,
    [batchId, Math.min(Math.max(limit, 1), 1000)],
  );
}
