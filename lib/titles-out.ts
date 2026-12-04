import { query, withTransaction } from "./db";
import {
  STATE_CODES,
  TITLE_SUBMISSION_ORIGIN_VALUES,
  TITLE_SUBMISSION_STATUS_VALUES,
} from "./constants";
import { isUuid, optionalDate, validDateParam } from "./validation";
import type { DocumentRecord } from "./vehicles";

export type TitleSubmission = {
  id: string;
  vehicle_id: string;
  bmv_state: string | null;
  bmv_date: string | null;
  receipt_date: string | null;
  party_type: string | null;
  party_name: string | null;
  notes: string | null;
  tracking_number: string | null;
  check_number: string | null;
  status: string;
  origin: string;
  repossession_date: string | null;
  repossessed_from: string | null;
  source_sheet: string | null;
  source_row: number | null;
  import_batch_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  customer_name: string | null;
  customer_phone: string | null;
  location_name: string;
  vehicle_status: string;
};

export type TitleSubmissionFilters = {
  search?: string;
  status?: string;
  bmvState?: string;
  origin?: string;
  locationId?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
};

export type TitleSubmissionListResult = {
  submissions: TitleSubmission[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export type TitleSubmissionValues = {
  bmv_state: string | null;
  bmv_date: string | null;
  receipt_date: string | null;
  party_type: string | null;
  party_name: string | null;
  notes: string | null;
  tracking_number: string | null;
  check_number: string | null;
  status: string;
  origin: string;
  repossession_date: string | null;
  repossessed_from: string | null;
};

const SELECT = `
  SELECT s.*, v.vin, v.year, v.make, v.model, v.customer_name, v.customer_phone,
         v.status AS vehicle_status, l.location_name
    FROM title_submissions s
    JOIN vehicles v ON v.id = s.vehicle_id
    JOIN locations l ON l.id = v.location_id
`;

export async function listTitleSubmissions(filters: TitleSubmissionFilters): Promise<TitleSubmissionListResult> {
  const search = (filters.search ?? "").trim().slice(0, 100);
  const status = filters.status ?? "";
  const bmvState = (filters.bmvState ?? "").trim().toUpperCase();
  const origin = TITLE_SUBMISSION_ORIGIN_VALUES.includes(
    (filters.origin ?? "") as (typeof TITLE_SUBMISSION_ORIGIN_VALUES)[number],
  )
    ? (filters.origin as string)
    : "";
  const locationId = isUuid(filters.locationId ?? "") ? (filters.locationId as string) : "";
  const from = validDateParam(filters.from);
  const to = validDateParam(filters.to);
  const page = Number.isFinite(filters.page ?? 1) ? Math.max(Math.floor(filters.page ?? 1), 1) : 1;
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
  const params = [search ? `%${search}%` : "", status, bmvState, locationId, from, to, origin];

  const where = `
    WHERE ($1 = '' OR (
      v.vin ILIKE $1 OR regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE $1 OR
      COALESCE(v.customer_name, '') ILIKE $1 OR
      COALESCE(s.tracking_number, '') ILIKE $1 OR COALESCE(s.check_number, '') ILIKE $1 OR
      COALESCE(s.repossessed_from, '') ILIKE $1 OR
      COALESCE(v.deal_number, '') ILIKE $1 OR l.location_name ILIKE $1
    ))
    AND ($2 = '' OR s.status = $2)
    AND ($3 = '' OR s.bmv_state = $3)
    AND (NULLIF($4, '') IS NULL OR v.location_id = NULLIF($4, '')::uuid)
    AND (NULLIF($5, '') IS NULL OR s.bmv_date >= NULLIF($5, '')::date)
    AND (NULLIF($6, '') IS NULL OR s.bmv_date <= NULLIF($6, '')::date)
    AND ($7 = '' OR s.origin = $7)
  `;

  const [submissions, countRows] = await Promise.all([
    query<TitleSubmission>(
      `${SELECT} ${where} ORDER BY COALESCE(s.bmv_date, s.created_at::date) DESC, s.created_at DESC LIMIT $8 OFFSET $9`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
         FROM title_submissions s
         JOIN vehicles v ON v.id = s.vehicle_id
         JOIN locations l ON l.id = v.location_id
        ${where}`,
      params,
    ),
  ]);

  const total = countRows[0]?.total ?? 0;
  return {
    submissions,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getSubmissionForVehicle(vehicleId: string): Promise<TitleSubmission | null> {
  const rows = await query<TitleSubmission>(`${SELECT} WHERE s.vehicle_id = $1 LIMIT 1`, [vehicleId]);
  return rows[0] ?? null;
}

export async function getSubmission(id: string): Promise<TitleSubmission | null> {
  const rows = await query<TitleSubmission>(`${SELECT} WHERE s.id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function getSubmissionDocuments(submissionId: string) {
  return query<DocumentRecord>(
    `SELECT d.*, u.name AS uploaded_by_name
       FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by
      WHERE d.title_submission_id = $1 ORDER BY d.created_at DESC`,
    [submissionId],
  );
}

export async function saveSubmission(
  vehicleId: string,
  values: TitleSubmissionValues,
  userId: string,
): Promise<TitleSubmission> {
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO title_submissions
         (vehicle_id, bmv_state, bmv_date, receipt_date, party_type, party_name, notes,
          tracking_number, check_number, status, origin, repossession_date,
          repossessed_from, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (vehicle_id) DO UPDATE SET
         bmv_state = EXCLUDED.bmv_state,
         bmv_date = EXCLUDED.bmv_date,
         receipt_date = EXCLUDED.receipt_date,
         party_type = EXCLUDED.party_type,
         party_name = EXCLUDED.party_name,
         notes = EXCLUDED.notes,
         tracking_number = EXCLUDED.tracking_number,
         check_number = EXCLUDED.check_number,
         status = EXCLUDED.status,
         origin = EXCLUDED.origin,
         repossession_date = EXCLUDED.repossession_date,
         repossessed_from = EXCLUDED.repossessed_from,
         updated_at = now()`,
      [
        vehicleId,
        values.bmv_state,
        values.bmv_date,
        values.receipt_date,
        values.party_type,
        values.party_name,
        values.notes,
        values.tracking_number,
        values.check_number,
        values.status,
        values.origin,
        values.repossession_date,
        values.repossessed_from,
        userId,
      ],
    );

    // Completing the Title Out submission is the final step of the Titles Out
    // workflow, so move a title that is still marked Title Out to Completed.
    if (values.status === "completed") {
      const current = await client.query<{ status: string }>(
        "SELECT status FROM vehicles WHERE id = $1 FOR UPDATE",
        [vehicleId],
      );
      if (current.rows[0]?.status === "title_out") {
        await client.query("UPDATE vehicles SET status = 'completed' WHERE id = $1", [vehicleId]);
        await client.query(
          `INSERT INTO status_history (vehicle_id, previous_status, new_status, changed_by)
           VALUES ($1, 'title_out', 'completed', $2)`,
          [vehicleId, userId],
        );
      }
    }
  });

  const submission = await getSubmissionForVehicle(vehicleId);
  if (!submission) throw new Error("Title submission could not be saved.");
  return submission;
}

type SubmissionValidation =
  | { ok: true; values: TitleSubmissionValues }
  | { ok: false; errors: Record<string, string> };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown): string | null {
  const value_ = text(value);
  return value_.length > 0 ? value_ : null;
}

export function validateTitleSubmission(body: Record<string, unknown>): SubmissionValidation {
  const errors: Record<string, string> = {};
  const status = text(body.status) || "submitted";
  if (!TITLE_SUBMISSION_STATUS_VALUES.includes(status as (typeof TITLE_SUBMISSION_STATUS_VALUES)[number])) {
    errors.status = "Select a valid submission status.";
  }

  const bmvState = text(body.bmv_state).toUpperCase();
  if (bmvState && !STATE_CODES.includes(bmvState as (typeof STATE_CODES)[number])) {
    errors.bmv_state = "Select a valid BMV state.";
  }

  const bmvDate = optionalDate(body.bmv_date, "bmv_date", errors);
  const receiptDate = optionalDate(body.receipt_date, "receipt_date", errors);
  if (bmvDate && receiptDate && receiptDate < bmvDate) {
    errors.receipt_date = "Receipt date cannot be before the BMV date.";
  }

  const tracking = optionalText(body.tracking_number);
  if (tracking && tracking.length > 120) errors.tracking_number = "Tracking number must be 120 characters or fewer.";
  const check = optionalText(body.check_number);
  if (check && check.length > 80) errors.check_number = "Check must be 80 characters or fewer.";
  const partyName = optionalText(body.party_name);
  if (partyName && partyName.length > 200) errors.party_name = "Name must be 200 characters or fewer.";
  const partyType = optionalText(body.party_type);
  if (partyType && partyType.length > 80) errors.party_type = "Type must be 80 characters or fewer.";
  const notes = optionalText(body.notes);
  if (notes && notes.length > 5000) errors.notes = "Notes must be 5000 characters or fewer.";

  const origin = text(body.origin) || "standard";
  if (!TITLE_SUBMISSION_ORIGIN_VALUES.includes(origin as (typeof TITLE_SUBMISSION_ORIGIN_VALUES)[number])) {
    errors.origin = "Select a valid title origin.";
  }
  const repossessionDate = optionalDate(body.repossession_date, "repossession_date", errors);
  const repossessedFrom = optionalText(body.repossessed_from);
  if (repossessedFrom && repossessedFrom.length > 200) {
    errors.repossessed_from = "Repossessed from must be 200 characters or fewer.";
  }
  if (origin === "repossession") {
    if (!repossessionDate) {
      errors.repossession_date = "Repossession date is required for a repossession title.";
    }
    if (!repossessedFrom) {
      errors.repossessed_from = "Enter the prior owner or lienholder.";
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    values: {
      bmv_state: bmvState || null,
      bmv_date: bmvDate,
      receipt_date: receiptDate,
      party_type: partyType,
      party_name: partyName,
      notes,
      tracking_number: tracking,
      check_number: check,
      status,
      origin,
      repossession_date: repossessionDate,
      repossessed_from: repossessedFrom,
    },
  };
}
