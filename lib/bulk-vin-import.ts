import { ApiError } from "./api";
import { query, withTransaction } from "./db";
import { normalizeVin, validateVin } from "./validation";
import { decodeVin } from "./vin-decode";

export const MAX_BULK_VIN_IMPORT = 200;

export type BulkVinRowStatus =
  | "ready"
  | "invalid"
  | "duplicate_in_list"
  | "already_exists"
  | "decode_failed"
  | "imported"
  | "failed";

export type BulkVinRow = {
  position: number;
  input: string;
  vin: string;
  status: BulkVinRowStatus;
  reason: string | null;
  decoded: boolean;
  year: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  bodyStyle: string | null;
  vehicleId: string | null;
};

export type BulkVinSummary = {
  totalSubmitted: number;
  decoded: number;
  imported: number;
  skippedExisting: number;
  skippedDuplicate: number;
  invalid: number;
  decodeFailed: number;
  failed: number;
};

export type BulkVinPreview = {
  summary: BulkVinSummary;
  rows: BulkVinRow[];
};

export type BulkVinImportResult = BulkVinPreview & {
  importedVehicles: Array<{
    id: string;
    vin: string;
    year: number;
    make: string;
    model: string;
  }>;
};

type ParsedEntry = { input: string };

/** Parse pasted/uploaded VIN lists. Supports one per line, comma/space lists and a CSV with a VIN column. */
export function parseVinList(input: string): ParsedEntry[] {
  const entries: ParsedEntry[] = [];
  let vinColumn: number | null = null;
  let firstLineChecked = false;

  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const cells = line.split(/[,;\t]/).map((cell) => cell.trim());
    const hasDelimiters = cells.length > 1;
    if (!firstLineChecked && hasDelimiters) {
      firstLineChecked = true;
      const headerIndex = cells.findIndex((cell) => cell.toUpperCase() === "VIN");
      if (headerIndex >= 0) {
        vinColumn = headerIndex;
        continue;
      }
    }
    firstLineChecked = true;

    if (vinColumn !== null) {
      const value = cells[vinColumn] ?? "";
      if (value) entries.push({ input: value });
      continue;
    }

    for (const token of line.split(/[\s,;]+/)) {
      const value = token.trim();
      if (!value) continue;
      if (entries.length === 0 && value.toUpperCase() === "VIN") continue;
      entries.push({ input: value });
    }
  }
  return entries;
}

function emptyRow(position: number, entry: ParsedEntry): BulkVinRow {
  const normalized = normalizeVin(entry.input);
  return {
    position,
    input: entry.input,
    vin: normalized || entry.input.trim().toUpperCase(),
    status: "ready",
    reason: null,
    decoded: false,
    year: null,
    make: null,
    model: null,
    trim: null,
    bodyStyle: null,
    vehicleId: null,
  };
}

export function summarizeBulkVinRows(rows: BulkVinRow[]): BulkVinSummary {
  const count = (status: BulkVinRowStatus) => rows.filter((row) => row.status === status).length;
  return {
    totalSubmitted: rows.length,
    decoded: rows.filter((row) => row.decoded).length,
    imported: count("imported"),
    skippedExisting: count("already_exists"),
    skippedDuplicate: count("duplicate_in_list"),
    invalid: count("invalid"),
    decodeFailed: count("decode_failed"),
    failed: count("failed"),
  };
}

async function decodeReadyRows(rows: BulkVinRow[], concurrency = 5): Promise<void> {
  let cursor = 0;
  async function worker() {
    while (cursor < rows.length) {
      const row = rows[cursor];
      cursor += 1;
      if (!row) continue;
      try {
        const { result } = await decodeVin(row.vin);
        const yearNumber = Number(result.year);
        if (
          !result.decoded ||
          !Number.isInteger(yearNumber) ||
          yearNumber < 1885 ||
          yearNumber > 2100 ||
          !result.make ||
          !result.model
        ) {
          row.status = "decode_failed";
          row.reason = result.decoded
            ? "The decoder did not return a usable year, make and model for this VIN."
            : result.message || "Could not decode this VIN.";
          continue;
        }
        row.decoded = true;
        row.year = yearNumber;
        row.make = result.make;
        row.model = result.model;
        row.trim = result.trim || null;
        row.bodyStyle = result.bodyStyle || null;
        row.status = "ready";
        row.reason = null;
      } catch (error) {
        row.status = "decode_failed";
        row.reason = error instanceof Error ? error.message : "The VIN decoder did not respond.";
      }
    }
  }
  if (rows.length === 0) return;
  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, () => worker()));
}

/**
 * Validate, de-duplicate and decode a list without writing anything.
 * VINs that already exist are never decoded and never modified.
 */
async function analyzeBulkVinInput(input: string): Promise<BulkVinRow[]> {
  if (typeof input !== "string" || !input.trim()) {
    throw new ApiError(400, "Paste or upload at least one VIN to import.");
  }
  const entries = parseVinList(input);
  if (entries.length === 0) {
    throw new ApiError(400, "Paste or upload at least one VIN to import.");
  }
  if (entries.length > MAX_BULK_VIN_IMPORT) {
    throw new ApiError(
      400,
      `Import up to ${MAX_BULK_VIN_IMPORT} VINs at a time. Split the list into smaller batches.`,
    );
  }

  const rows = entries.map((entry, index) => emptyRow(index + 1, entry));
  const seen = new Map<string, number>();
  const candidates: BulkVinRow[] = [];

  for (const row of rows) {
    if (!row.vin) {
      row.status = "invalid";
      row.reason = "VIN is required.";
      continue;
    }
    const validationProblem = validateVin(row.vin, false);
    if (validationProblem) {
      row.status = "invalid";
      row.reason = validationProblem;
      continue;
    }
    const firstPosition = seen.get(row.vin);
    if (firstPosition !== undefined) {
      row.status = "duplicate_in_list";
      row.reason = `Duplicate VIN in the import list (first seen at position ${firstPosition}).`;
      continue;
    }
    seen.set(row.vin, row.position);
    candidates.push(row);
  }

  const existingRows = candidates.length
    ? await query<{ id: string; vin: string }>(
        `SELECT id, vin FROM vehicles WHERE upper(btrim(vin)) = ANY($1::text[])`,
        [candidates.map((row) => row.vin)],
      )
    : [];
  const existingByVin = new Map(existingRows.map((row) => [normalizeVin(row.vin), row.id]));
  const toDecode: BulkVinRow[] = [];
  for (const row of candidates) {
    const existingId = existingByVin.get(row.vin);
    if (existingId) {
      row.status = "already_exists";
      row.reason = "Already exists in the VIP Motors database. Existing vehicle was not changed.";
      row.vehicleId = existingId;
      continue;
    }
    toDecode.push(row);
  }

  await decodeReadyRows(toDecode);
  return rows;
}

export async function previewBulkVinImport(input: string): Promise<BulkVinPreview> {
  const rows = await analyzeBulkVinInput(input);
  return { summary: summarizeBulkVinRows(rows), rows };
}

export async function importBulkVin(
  input: string,
  options: { locationId: string; locationName: string; userId: string | null },
): Promise<BulkVinImportResult> {
  const rows = await analyzeBulkVinInput(input);
  const importedVehicles: BulkVinImportResult["importedVehicles"] = [];

  await withTransaction(async (client) => {
    for (const row of rows) {
      if (row.status !== "ready" || row.year === null || !row.make || !row.model) continue;
      await client.query("SAVEPOINT bulk_vin_row");
      try {
        // Re-check inside the final transaction so a concurrent import or
        // another user cannot be imported twice. The unique index on
        // upper(vin) is the final guard in the INSERT below.
        const existing = await client.query<{ id: string }>(
          "SELECT id FROM vehicles WHERE upper(btrim(vin)) = $1 LIMIT 1",
          [row.vin],
        );
        if (existing.rows[0]) {
          row.status = "already_exists";
          row.reason = "Already exists in the VIP Motors database. Existing vehicle was not changed.";
          row.vehicleId = existing.rows[0].id;
          await client.query("RELEASE SAVEPOINT bulk_vin_row");
          continue;
        }

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO vehicles
             (vin, year, make, model, trim, body_style,
              dealership_location, vehicle_location, dealership_location_id, vehicle_location_id,
              status, notes, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $8, 'in_inventory', NULL, $9)
           ON CONFLICT (upper(vin)) WHERE deleted_at IS NULL AND duplicate_exception_reason IS NULL DO NOTHING
           RETURNING id`,
          [
            row.vin,
            row.year,
            row.make,
            row.model,
            row.trim,
            row.bodyStyle,
            options.locationName,
            options.locationId,
            options.userId,
          ],
        );

        if (!inserted.rows[0]) {
          const existingNow = await client.query<{ id: string }>(
            "SELECT id FROM vehicles WHERE upper(btrim(vin)) = $1 LIMIT 1",
            [row.vin],
          );
          row.status = "already_exists";
          row.reason = "Already exists in the VIP Motors database. Existing vehicle was not changed.";
          row.vehicleId = existingNow.rows[0]?.id ?? null;
          await client.query("RELEASE SAVEPOINT bulk_vin_row");
          continue;
        }

        const vehicleId = inserted.rows[0].id;
        await client.query(
          `INSERT INTO title_records (vehicle_id, title_status, title_location, title_location_id)
           VALUES ($1, 'waiting_to_receive', $2, $3)`,
          [vehicleId, options.locationName, options.locationId],
        );
        await client.query(
          `INSERT INTO title_transactions
             (vehicle_id, transaction_type, transaction_date, notes, created_by, dealership_location_id)
           VALUES ($1, 'other', CURRENT_DATE, 'Initial title record created', $2, $3)`,
          [vehicleId, options.userId ?? null, options.locationId],
        );

        row.status = "imported";
        row.reason = null;
        row.vehicleId = vehicleId;
        importedVehicles.push({
          id: vehicleId,
          vin: row.vin,
          year: row.year,
          make: row.make,
          model: row.model,
        });
        await client.query("RELEASE SAVEPOINT bulk_vin_row");
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT bulk_vin_row").catch(() => undefined);
        await client.query("RELEASE SAVEPOINT bulk_vin_row").catch(() => undefined);
        if ((error as { code?: string }).code === "23505") {
          row.status = "already_exists";
          row.reason = "Already exists in the VIP Motors database. Existing vehicle was not changed.";
        } else {
          console.error("[bulk-vin-import] row failed", row.vin, error);
          row.status = "failed";
          row.reason = "Failed to import this VIN. No vehicle record was created.";
        }
      }
    }
  });

  return { summary: summarizeBulkVinRows(rows), rows, importedVehicles };
}
