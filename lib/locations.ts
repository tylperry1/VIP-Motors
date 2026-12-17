import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { query, withTransaction } from "./db";
import { isAdminRole } from "./roles";
import { isUuid, text } from "./validation";

export function canManageLocations(role: string): boolean {
  return isAdminRole(role);
}

export type Location = {
  id: string;
  name: string;
  active: boolean;
  is_dealership: boolean;
  created_at: string;
  updated_at: string;
  usage_count?: number;
};

export type LocationInput = {
  name: string;
  active: boolean;
  is_dealership: boolean;
};

export async function listLocations(
  options: { search?: string; includeInactive?: boolean } = {},
): Promise<Location[]> {
  const search = (options.search ?? "").trim().slice(0, 100);
  const includeInactive = options.includeInactive === true;
  return query<Location>(
    `SELECT l.*,
            (
              (SELECT COUNT(*)::int FROM vehicles v
                WHERE v.dealership_location_id = l.id OR v.vehicle_location_id = l.id)
              + (SELECT COUNT(*)::int FROM title_records t WHERE t.title_location_id = l.id)
              + (SELECT COUNT(*)::int FROM customers c WHERE c.dealership_location_id = l.id)
              + (SELECT COUNT(*)::int FROM deals d WHERE d.location_id = l.id)
            ) AS usage_count
       FROM locations l
      WHERE ($1 = '' OR l.name ILIKE $1)
        AND ($2 = true OR l.active = true)
      ORDER BY l.active DESC, lower(l.name)`,
    [search ? `%${search}%` : "", includeInactive],
  );
}

export function validateLocationInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: LocationInput;
} {
  const errors: Record<string, string> = {};
  const name = text(body.name);
  if (!name) errors.name = "Location name is required.";
  else if (name.length > 200) errors.name = "Location name must be 200 characters or fewer.";

  const active = body.active === undefined ? true : body.active === true;
  if (body.active !== undefined && typeof body.active !== "boolean") {
    errors.active = "Active must be true or false.";
  }
  const is_dealership = body.is_dealership === undefined ? true : body.is_dealership === true;
  if (body.is_dealership !== undefined && typeof body.is_dealership !== "boolean") {
    errors.is_dealership = "Dealership flag must be true or false.";
  }

  return { ok: Object.keys(errors).length === 0, errors, values: { name, active, is_dealership } };
}

export function validateLocationPatchInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: { name?: string; active?: boolean; is_dealership?: boolean };
} {
  const errors: Record<string, string> = {};
  let name: string | undefined;
  let active: boolean | undefined;
  let is_dealership: boolean | undefined;

  if ("name" in body) {
    const trimmed = text(body.name);
    if (!trimmed) errors.name = "Location name is required.";
    else if (trimmed.length > 200) errors.name = "Location name must be 200 characters or fewer.";
    else name = trimmed;
  }

  if ("active" in body) {
    if (typeof body.active !== "boolean") errors.active = "Active must be true or false.";
    else active = body.active;
  }

  if ("is_dealership" in body) {
    if (typeof body.is_dealership !== "boolean") errors.is_dealership = "Dealership flag must be true or false.";
    else is_dealership = body.is_dealership;
  }

  if (name === undefined && active === undefined && is_dealership === undefined && Object.keys(errors).length === 0) {
    errors.name = "Enter a location name, active status or dealership flag.";
  }

  return { ok: Object.keys(errors).length === 0, errors, values: { name, active, is_dealership } };
}

/** Finds a location by name, or adds it to the central directory. */
export async function ensureLocation(
  client: PoolClient,
  rawName: string | null | undefined,
): Promise<{ id: string; name: string } | null> {
  const name = text(rawName).slice(0, 200);
  if (!name) return null;

  const found = await client.query<{ id: string; name: string }>(
    "SELECT id, name FROM locations WHERE lower(name) = lower($1) LIMIT 1",
    [name],
  );
  if (found.rows[0]) return found.rows[0];

  const inserted = await client.query<{ id: string; name: string }>(
    `INSERT INTO locations (name)
     VALUES ($1)
     ON CONFLICT DO NOTHING
     RETURNING id, name`,
    [name],
  );
  if (inserted.rows[0]) return inserted.rows[0];

  const again = await client.query<{ id: string; name: string }>(
    "SELECT id, name FROM locations WHERE lower(name) = lower($1) LIMIT 1",
    [name],
  );
  return again.rows[0] ?? null;
}

/** Finds an existing location id by name without creating a new row. */
export async function findLocationIdByName(
  client: PoolClient,
  rawName: string | null | undefined,
): Promise<string | null> {
  const name = text(rawName);
  if (!name) return null;
  const found = await client.query<{ id: string }>(
    "SELECT id FROM locations WHERE lower(name) = lower($1) LIMIT 1",
    [name],
  );
  return found.rows[0]?.id ?? null;
}

export async function createLocation(
  values: LocationInput,
  userId: string | null,
): Promise<{ location: Location; created: boolean }> {
  try {
    return await withTransaction(async (client) => {
      const existing = await client.query<Location>(
        "SELECT * FROM locations WHERE lower(name) = lower($1) LIMIT 1 FOR UPDATE",
        [values.name],
      );
      if (existing.rows[0]) {
        const row = existing.rows[0];
        if (!row.active) {
          const reactivated = await client.query<Location>(
            "UPDATE locations SET active = true WHERE id = $1 RETURNING *",
            [row.id],
          );
          return { location: reactivated.rows[0], created: false };
        }
        return { location: row, created: false };
      }

      const inserted = await client.query<Location>(
        `INSERT INTO locations (name, active, is_dealership, created_by)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [values.name, values.active, values.is_dealership, userId],
      );
      return { location: inserted.rows[0], created: true };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "A location with this name already exists.", {
        name: "This location name already exists.",
      });
    }
    throw error;
  }
}

export async function updateLocation(
  id: string,
  values: { name?: string; active?: boolean; is_dealership?: boolean },
): Promise<Location> {
  if (!isUuid(id)) throw new ApiError(404, "Location not found.");
  try {
    return await withTransaction(async (client) => {
      const existingRows = await client.query<Location>(
        "SELECT * FROM locations WHERE id = $1 FOR UPDATE",
        [id],
      );
      const existing = existingRows.rows[0];
      if (!existing) throw new ApiError(404, "Location not found.");

      if (values.name !== undefined) {
        const duplicate = await client.query<{ id: string }>(
          "SELECT id FROM locations WHERE lower(name) = lower($1) AND id <> $2 LIMIT 1",
          [values.name, id],
        );
        if (duplicate.rows[0]) {
          throw new ApiError(409, "A location with this name already exists.", {
            name: "This location name already exists.",
          });
        }
      }

      const updated = await client.query<Location>(
        `UPDATE locations
            SET name = COALESCE($2, name),
                active = COALESCE($3, active),
                is_dealership = COALESCE($4, is_dealership)
          WHERE id = $1
          RETURNING *`,
        [id, values.name ?? null, values.active ?? null, values.is_dealership ?? null],
      );
      const location = updated.rows[0];

      // Current records follow a rename. Historical transactions keep their
      // original text snapshots.
      if (location.name !== existing.name) {
        await client.query(
          "UPDATE vehicles SET dealership_location = $2 WHERE dealership_location_id = $1",
          [id, location.name],
        );
        await client.query(
          "UPDATE vehicles SET vehicle_location = $2 WHERE vehicle_location_id = $1",
          [id, location.name],
        );
        await client.query(
          "UPDATE title_records SET title_location = $2 WHERE title_location_id = $1",
          [id, location.name],
        );
        await client.query(
          "UPDATE customers SET dealership_location = $2 WHERE dealership_location_id = $1",
          [id, location.name],
        );
        await client.query(
          "UPDATE deals SET dealership_location = $2 WHERE location_id = $1",
          [id, location.name],
        );
      }

      return location;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "A location with this name already exists.", {
        name: "This location name already exists.",
      });
    }
    throw error;
  }
}

