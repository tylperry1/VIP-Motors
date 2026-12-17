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
  created_at: string;
  updated_at: string;
  usage_count?: number;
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
};

export async function listBmvLocations(
  options: { search?: string; includeInactive?: boolean } = {},
): Promise<BmvLocation[]> {
  const search = (options.search ?? "").trim().slice(0, 100);
  const includeInactive = options.includeInactive === true;
  return query<BmvLocation>(
    `SELECT b.*,
            (SELECT COUNT(*)::int FROM title_transactions t WHERE t.bmv_location_id = b.id) AS usage_count
       FROM bmv_locations b
      WHERE ($1 = ''
        OR b.name ILIKE $1
        OR COALESCE(b.state, '') ILIKE $1
        OR COALESCE(b.street_address, '') ILIKE $1
        OR COALESCE(b.city, '') ILIKE $1
        OR COALESCE(b.zip, '') ILIKE $1
        OR COALESCE(b.phone, '') ILIKE $1)
        AND ($2 = true OR b.active = true)
      ORDER BY b.active DESC, lower(b.name)`,
    [search ? `%${search}%` : "", includeInactive],
  );
}

export function validateBmvLocationInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: BmvLocationInput;
} {
  const errors: Record<string, string> = {};
  const name = text(body.name);
  if (!name) errors.name = "Location name is required.";
  else if (name.length > 200) errors.name = "Location name must be 200 characters or fewer.";

  const limit = (value: unknown, field: string, label: string, max: number): string | null => {
    const result = optionalText(value);
    if (result && result.length > max) errors[field] = `${label} must be ${max} characters or fewer.`;
    return result;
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

  let active = true;
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") errors.active = "Active must be true or false.";
    else active = body.active;
  }

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: { name, state, street_address, city, zip, phone, notes, active },
  };
}

export async function createBmvLocation(
  values: BmvLocationInput,
  userId: string | null,
): Promise<{ location: BmvLocation; created: boolean }> {
  try {
    return await withTransaction(async (client) => {
      const existing = await client.query<BmvLocation>(
        "SELECT * FROM bmv_locations WHERE lower(name) = lower($1) LIMIT 1 FOR UPDATE",
        [values.name],
      );
      if (existing.rows[0]) {
        const row = existing.rows[0];
        if (!row.active) {
          const reactivated = await client.query<BmvLocation>(
            "UPDATE bmv_locations SET active = true WHERE id = $1 RETURNING *",
            [row.id],
          );
          return { location: reactivated.rows[0], created: false };
        }
        return { location: row, created: false };
      }

      const inserted = await client.query<BmvLocation>(
        `INSERT INTO bmv_locations
           (name, state, street_address, city, zip, phone, notes, active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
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
        ],
      );
      return { location: inserted.rows[0], created: true };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "A BMV location with this name already exists.", {
        name: "This BMV location name already exists.",
      });
    }
    throw error;
  }
}

export async function updateBmvLocation(id: string, values: BmvLocationInput): Promise<BmvLocation> {
  if (!isUuid(id)) throw new ApiError(404, "BMV location not found.");
  try {
    const rows = await query<BmvLocation>(
      `UPDATE bmv_locations
          SET name = $2, state = $3, street_address = $4, city = $5, zip = $6,
              phone = $7, notes = $8, active = $9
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
      ],
    );
    if (!rows[0]) throw new ApiError(404, "BMV location not found.");
    return rows[0];
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "A BMV location with this name already exists.", {
        name: "This BMV location name already exists.",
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
