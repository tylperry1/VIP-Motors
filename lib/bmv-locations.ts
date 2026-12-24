import { ApiError } from "./api";
import { STATE_CODES } from "./constants";
import { query, withTransaction } from "./db";
import { isUuid, optionalText, text } from "./validation";

export type BmvLocation = {
  id: string;
  name: string;
  state: string | null;
  street_address: string | null;
  city: string | null;
  zip: string | null;
  phone: string | null;
  notes: string | null;
  active: boolean;
  branch_identifier: string | null;
  email: string | null;
  website: string | null;
  mailing_address_line1: string | null;
  mailing_city: string | null;
  mailing_state: string | null;
  mailing_zip: string | null;
  office_hours: string | null;
  submission_methods: string | null;
  mailing_instructions: string | null;
  appointment_info: string | null;
  internal_processing_notes: string | null;
  created_at: string;
  updated_at: string;
  usage_count?: number;
  title_transaction_count?: number;
  workflow_count?: number;
};

export type BmvLocationInput = {
  name: string;
  state: string | null;
  street_address: string | null;
  city: string | null;
  zip: string | null;
  phone: string | null;
  notes: string | null;
  active: boolean;
  branch_identifier?: string | null;
  email?: string | null;
  website?: string | null;
  mailing_address_line1?: string | null;
  mailing_city?: string | null;
  mailing_state?: string | null;
  mailing_zip?: string | null;
  office_hours?: string | null;
  submission_methods?: string | null;
  mailing_instructions?: string | null;
  appointment_info?: string | null;
  internal_processing_notes?: string | null;
};

export type BmvLocationUsage = {
  location: BmvLocation;
  title_transactions: Array<{
    id: string;
    vehicle_id: string;
    vehicle_label: string;
    vin: string;
    transaction_type: string;
    transaction_date: string;
    bmv_location_name_snapshot: string | null;
    created_at: string;
  }>;
  workflows: Array<{
    id: string;
    workflow_number: string;
    template_name: string;
    state_code: string;
    status: string;
    start_date: string;
  }>;
  title_transaction_count: number;
  workflow_count: number;
  total: number;
};

const USAGE_COUNTS = `
  (SELECT COUNT(*)::int FROM title_transactions t WHERE t.bmv_location_id = b.id) AS title_transaction_count,
  (SELECT COUNT(*)::int FROM bmv_workflows w WHERE w.bmv_location_id = b.id) AS workflow_count
`;

function normalizeDirectoryText(value: string | null | undefined): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeState(value: string | null | undefined): string {
  return String(value ?? "").trim().toUpperCase();
}

function cleanName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function sameAddress(
  a: Pick<BmvLocationInput, "street_address" | "city" | "zip">,
  b: Pick<BmvLocationInput, "street_address" | "city" | "zip">,
): boolean {
  const aStreet = normalizeDirectoryText(a.street_address);
  return (
    aStreet.length > 0 &&
    aStreet === normalizeDirectoryText(b.street_address) &&
    normalizeDirectoryText(a.city) === normalizeDirectoryText(b.city) &&
    normalizeDirectoryText(a.zip) === normalizeDirectoryText(b.zip)
  );
}

function isDuplicateOffice(existing: BmvLocation, incoming: BmvLocationInput): boolean {
  if (normalizeState(existing.state) !== normalizeState(incoming.state)) return false;
  if (normalizeDirectoryText(existing.name) === normalizeDirectoryText(incoming.name)) return true;
  return sameAddress(
    {
      street_address: existing.street_address,
      city: existing.city,
      zip: existing.zip,
    },
    incoming,
  );
}

export async function listBmvLocations(
  options: { search?: string; includeInactive?: boolean; state?: string } = {},
): Promise<BmvLocation[]> {
  const search = (options.search ?? "").trim().slice(0, 100);
  const includeInactive = options.includeInactive === true;
  const state = normalizeState(options.state);
  return query<BmvLocation>(
    `SELECT b.*,
            ${USAGE_COUNTS},
            ((SELECT COUNT(*)::int FROM title_transactions t WHERE t.bmv_location_id = b.id) +
             (SELECT COUNT(*)::int FROM bmv_workflows w WHERE w.bmv_location_id = b.id)) AS usage_count
       FROM bmv_locations b
      WHERE ($1 = ''
        OR b.name ILIKE $1
        OR COALESCE(b.state, '') ILIKE $1
        OR COALESCE(b.street_address, '') ILIKE $1
        OR COALESCE(b.city, '') ILIKE $1
        OR COALESCE(b.zip, '') ILIKE $1
        OR COALESCE(b.phone, '') ILIKE $1)
        AND ($2 = true OR b.active = true)
        AND ($3 = '' OR upper(coalesce(b.state, '')) = $3)
      ORDER BY b.active DESC, upper(coalesce(b.state, '')), lower(b.name)`,
    [search ? `%${search}%` : "", includeInactive, state],
  );
}

export async function getBmvLocationUsage(id: string): Promise<BmvLocationUsage | null> {
  if (!isUuid(id)) return null;
  const rows = await query<BmvLocation>(
    `SELECT b.*,
            ${USAGE_COUNTS},
            ((SELECT COUNT(*)::int FROM title_transactions t WHERE t.bmv_location_id = b.id) +
             (SELECT COUNT(*)::int FROM bmv_workflows w WHERE w.bmv_location_id = b.id)) AS usage_count
       FROM bmv_locations b
      WHERE b.id = $1
      LIMIT 1`,
    [id],
  );
  const location = rows[0];
  if (!location) return null;

  const [transactions, workflows] = await Promise.all([
    query<BmvLocationUsage["title_transactions"][number]>(
      `SELECT t.id, t.vehicle_id,
              concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
              v.vin, t.transaction_type, t.transaction_date,
              t.bmv_location_name_snapshot, t.created_at
         FROM title_transactions t
         JOIN vehicles v ON v.id = t.vehicle_id
        WHERE t.bmv_location_id = $1
        ORDER BY t.transaction_date DESC, t.created_at DESC
        LIMIT 100`,
      [id],
    ),
    query<BmvLocationUsage["workflows"][number]>(
      `SELECT id, workflow_number, template_name, state_code, status, start_date
         FROM bmv_workflows
        WHERE bmv_location_id = $1
        ORDER BY start_date DESC, created_at DESC
        LIMIT 100`,
      [id],
    ),
  ]);

  return {
    location,
    title_transactions: transactions,
    workflows,
    title_transaction_count: Number(location.title_transaction_count ?? 0),
    workflow_count: Number(location.workflow_count ?? 0),
    total: Number(location.usage_count ?? 0),
  };
}

export function validateBmvLocationInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: BmvLocationInput;
} {
  const errors: Record<string, string> = {};
  const name = cleanName(text(body.name));
  if (!name) errors.name = "Location name is required.";
  else if (name.length > 200) errors.name = "Location name must be 200 characters or fewer.";

  const limit = (value: unknown, field: string, label: string, max: number): string | null => {
    const result = optionalText(value);
    if (result && result.length > max) errors[field] = `${label} must be ${max} characters or fewer.`;
    return result ? result.replace(/\s+/g, " ") : result;
  };

  let state = limit(body.state, "state", "State", 2);
  if (state) {
    state = state.toUpperCase();
    if (!STATE_CODES.includes(state)) errors.state = "Select a valid US state.";
  }

  const street_address = limit(body.street_address, "street_address", "Street address", 200);
  const city = limit(body.city, "city", "City", 100);
  const zip = limit(body.zip, "zip", "ZIP code", 20);
  const phone = limit(body.phone, "phone", "Phone number", 50);
  const notes = limit(body.notes, "notes", "Notes", 5000);
  const branch_identifier = limit(body.branch_identifier ?? body.branchIdentifier, "branch_identifier", "Branch identifier", 120);
  const rawEmail = limit(body.email, "email", "Email", 200);
  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) errors.email = "Enter a valid email address.";
  const website = limit(body.website, "website", "Website", 300);
  const mailing_address_line1 = limit(body.mailing_address_line1, "mailing_address_line1", "Mailing address", 200);
  const mailing_city = limit(body.mailing_city, "mailing_city", "Mailing city", 100);
  let mailing_state = limit(body.mailing_state, "mailing_state", "Mailing state", 2);
  if (mailing_state) {
    mailing_state = mailing_state.toUpperCase();
    if (!STATE_CODES.includes(mailing_state)) errors.mailing_state = "Select a valid US state.";
  }
  const mailing_zip = limit(body.mailing_zip, "mailing_zip", "Mailing ZIP", 20);
  const office_hours = limit(body.office_hours, "office_hours", "Office hours", 2000);
  const submission_methods = limit(body.submission_methods, "submission_methods", "Submission methods", 2000);
  const mailing_instructions = limit(body.mailing_instructions, "mailing_instructions", "Mailing instructions", 5000);
  const appointment_info = limit(body.appointment_info, "appointment_info", "Appointment information", 2000);
  const internal_processing_notes = limit(body.internal_processing_notes, "internal_processing_notes", "Internal processing notes", 5000);

  let active = true;
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") errors.active = "Active must be true or false.";
    else active = body.active;
  }

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      name, state, street_address, city, zip, phone, notes, active,
      branch_identifier, email: rawEmail, website,
      mailing_address_line1, mailing_city, mailing_state, mailing_zip,
      office_hours, submission_methods, mailing_instructions, appointment_info, internal_processing_notes,
    },
  };
}

async function findDuplicateOfficeInState(
  rows: BmvLocation[],
  incoming: BmvLocationInput,
  excludeId?: string,
): Promise<BmvLocation | null> {
  return (
    rows.find(
      (row) =>
        row.id !== excludeId &&
        normalizeState(row.state) === normalizeState(incoming.state) &&
        (normalizeDirectoryText(row.name) === normalizeDirectoryText(incoming.name) ||
          sameAddress(
            { street_address: row.street_address, city: row.city, zip: row.zip },
            incoming,
          )),
    ) ?? null
  );
}

export async function createBmvLocation(
  values: BmvLocationInput,
  userId: string | null,
): Promise<{ location: BmvLocation; created: boolean }> {
  try {
    return await withTransaction(async (client) => {
      const stateRows = await client.query<BmvLocation>(
        `SELECT *, NULL::int AS title_transaction_count
           FROM bmv_locations
          WHERE upper(coalesce(state, '')) = $1
          FOR UPDATE`,
        [normalizeState(values.state)],
      );
      const existing = await findDuplicateOfficeInState(stateRows.rows, values);
      if (existing) {
        if (!existing.active) {
          const reactivated = await client.query<BmvLocation>(
            "UPDATE bmv_locations SET active = true WHERE id = $1 RETURNING *",
            [existing.id],
          );
          return { location: reactivated.rows[0], created: false };
        }
        return { location: existing, created: false };
      }

      const inserted = await client.query<BmvLocation>(
        `INSERT INTO bmv_locations
           (name, state, street_address, city, zip, phone, notes, active, created_by,
            branch_identifier, email, website, mailing_address_line1, mailing_city, mailing_state,
            mailing_zip, office_hours, submission_methods, mailing_instructions, appointment_info,
            internal_processing_notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
         RETURNING *`,
        [
          values.name,
          values.state,
          values.street_address,
          values.city,
          values.zip,
          values.phone,
          values.notes,
          values.active,
          userId,
          values.branch_identifier ?? null,
          values.email ?? null,
          values.website ?? null,
          values.mailing_address_line1 ?? null,
          values.mailing_city ?? null,
          values.mailing_state ?? null,
          values.mailing_zip ?? null,
          values.office_hours ?? null,
          values.submission_methods ?? null,
          values.mailing_instructions ?? null,
          values.appointment_info ?? null,
          values.internal_processing_notes ?? null,
        ],
      );
      return { location: inserted.rows[0], created: true };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      // A concurrent request created the same normalized office. Return that
      // shared directory entry instead of creating a duplicate.
      const stateRows = await query<BmvLocation>(
        "SELECT * FROM bmv_locations WHERE upper(coalesce(state, '')) = $1",
        [normalizeState(values.state)],
      );
      const existing = await findDuplicateOfficeInState(stateRows, values);
      if (existing) return { location: existing, created: false };
      throw new ApiError(409, "A BMV location with this name or address already exists.", {
        name: "This BMV location already exists in the directory.",
      });
    }
    throw error;
  }
}

export async function updateBmvLocation(id: string, values: BmvLocationInput): Promise<BmvLocation> {
  if (!isUuid(id)) throw new ApiError(404, "BMV location not found.");
  try {
    return await withTransaction(async (client) => {
      const stateRows = await client.query<BmvLocation>(
        `SELECT * FROM bmv_locations
          WHERE upper(coalesce(state, '')) = $1
          FOR UPDATE`,
        [normalizeState(values.state)],
      );
      if (!stateRows.rows.some((row) => row.id === id)) {
        const existing = await client.query("SELECT id FROM bmv_locations WHERE id = $1", [id]);
        if (!existing.rows[0]) throw new ApiError(404, "BMV location not found.");
      }
      const duplicate = await findDuplicateOfficeInState(stateRows.rows, values, id);
      if (duplicate) {
        throw new ApiError(
          409,
          `This BMV office already exists in ${values.state || "the directory"} as ${duplicate.name}. Edit that office instead of creating a duplicate.`,
          {
            name:
              normalizeDirectoryText(duplicate.name) === normalizeDirectoryText(values.name)
                ? "This BMV office name already exists in this state."
                : "This BMV office address already exists in this state.",
          },
        );
      }

      const rows = await client.query<BmvLocation>(
        `UPDATE bmv_locations
            SET name = $2, state = $3, street_address = $4, city = $5, zip = $6,
                phone = $7, notes = $8, active = $9,
                branch_identifier = $10, email = $11, website = $12,
                mailing_address_line1 = $13, mailing_city = $14, mailing_state = $15,
                mailing_zip = $16, office_hours = $17, submission_methods = $18,
                mailing_instructions = $19, appointment_info = $20,
                internal_processing_notes = COALESCE($21, internal_processing_notes)
          WHERE id = $1
          RETURNING *`,
        [
          id,
          values.name,
          values.state,
          values.street_address,
          values.city,
          values.zip,
          values.phone,
          values.notes,
          values.active,
          values.branch_identifier ?? null,
          values.email ?? null,
          values.website ?? null,
          values.mailing_address_line1 ?? null,
          values.mailing_city ?? null,
          values.mailing_state ?? null,
          values.mailing_zip ?? null,
          values.office_hours ?? null,
          values.submission_methods ?? null,
          values.mailing_instructions ?? null,
          values.appointment_info ?? null,
          values.internal_processing_notes ?? null,
        ],
      );
      if (!rows.rows[0]) throw new ApiError(404, "BMV location not found.");
      return rows.rows[0];
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "A BMV location with this name or address already exists in this state.", {
        name: "This BMV office already exists in this state.",
      });
    }
    throw error;
  }
}

export async function setBmvLocationActive(id: string, active: boolean): Promise<BmvLocation> {
  if (!isUuid(id)) throw new ApiError(404, "BMV location not found.");
  const rows = await query<BmvLocation>(
    "UPDATE bmv_locations SET active = $2 WHERE id = $1 RETURNING *",
    [id, active],
  );
  if (!rows[0]) throw new ApiError(404, "BMV location not found.");
  return rows[0];
}
