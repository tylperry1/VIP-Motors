import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { STATE_CODES } from "./constants";
import { query, withTransaction } from "./db";
import { isAdminRole } from "./roles";
import { isUuid, optionalText, text } from "./validation";

export function canManageLocations(role: string): boolean {
  return isAdminRole(role);
}

export const LOCATION_TYPES = ["dealership", "mailing", "internal_storage", "employee_custodian", "other"] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];

export const LOCATION_TYPE_LABELS: Record<LocationType, string> = {
  dealership: "Dealership",
  mailing: "Mailing location",
  internal_storage: "Internal storage",
  employee_custodian: "Employee / custodian",
  other: "Other / custom",
};

export type Location = {
  id: string;
  name: string;
  active: boolean;
  is_dealership: boolean;
  location_type: LocationType;
  organization_type: string | null;
  organization_id: string | null;
  organization_name: string | null;
  street_address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
  email: string | null;
  office_hours: string | null;
  mailing_instructions: string | null;
  notes: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  usage_count?: number;
};

export type LocationInput = {
  name: string;
  active: boolean;
  is_dealership: boolean;
  location_type: LocationType;
  organization_type: string | null;
  organization_id: string | null;
  organization_name: string | null;
  street_address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
  email: string | null;
  office_hours: string | null;
  mailing_instructions: string | null;
  notes: string | null;
};

export type LocationPatchInput = Partial<LocationInput>;

function cleanName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function limitedText(value: unknown, max: number): string | null {
  const result = optionalText(value);
  if (!result) return null;
  return result.replace(/\s+/g, " ").slice(0, max);
}

function multiLineText(value: unknown, max: number): string | null {
  const result = optionalText(value);
  if (!result) return null;
  return result.slice(0, max);
}

function normalizeLocationType(value: unknown): LocationType | "" {
  const raw = text(value);
  return (LOCATION_TYPES as readonly string[]).includes(raw) ? (raw as LocationType) : "";
}

function normalizeState(value: unknown): string | null {
  const raw = optionalText(value);
  return raw ? raw.toUpperCase() : null;
}

function validateCommonFields(
  body: Record<string, unknown>,
  errors: Record<string, string>,
  partial: boolean,
): Partial<LocationInput> {
  const values: Partial<LocationInput> = {};
  if (!partial || "name" in body) {
    const name = cleanName(text(body.name));
    if (!name) errors.name = "Location name is required.";
    else if (name.length > 200) errors.name = "Location name must be 200 characters or fewer.";
    else values.name = name;
  }
  if (!partial || "active" in body) {
    if ("active" in body && typeof body.active !== "boolean") {
      errors.active = "Active must be true or false.";
    } else {
      values.active = body.active === undefined ? true : body.active === true;
    }
  }
  if ("location_type" in body && body.location_type !== undefined && body.location_type !== "") {
    const type = normalizeLocationType(body.location_type);
    if (!type) errors.location_type = "Select a valid location type.";
    else {
      values.location_type = type;
      values.is_dealership = type === "dealership";
    }
  } else if (!partial || "is_dealership" in body) {
    if ("is_dealership" in body && typeof body.is_dealership !== "boolean") {
      errors.is_dealership = "Dealership flag must be true or false.";
    } else {
      const isDealership = body.is_dealership === undefined ? true : body.is_dealership === true;
      values.is_dealership = isDealership;
      values.location_type = isDealership ? "dealership" : "other";
    }
  }
  if ("organization_type" in body) {
    const raw = optionalText(body.organization_type);
    if (raw && !["dealer", "bmv_office", "other"].includes(raw)) {
      errors.organization_type = "Select dealer, BMV office or other organization.";
    } else {
      values.organization_type = raw ?? null;
    }
  }
  if ("organization_id" in body) {
    const raw = optionalText(body.organization_id);
    if (raw && !isUuid(raw)) errors.organization_id = "Select a valid organization.";
    else values.organization_id = raw ?? null;
  }
  if ("organization_name" in body) values.organization_name = limitedText(body.organization_name, 200);
  if ("street_address" in body) values.street_address = limitedText(body.street_address, 200);
  if ("city" in body) values.city = limitedText(body.city, 100);
  if ("state" in body) {
    const state = normalizeState(body.state);
    if (state && !STATE_CODES.includes(state)) errors.state = "Select a valid US state.";
    else values.state = state;
  }
  if ("zip" in body) values.zip = limitedText(body.zip, 20);
  if ("phone" in body) values.phone = limitedText(body.phone, 50);
  if ("email" in body) {
    const email = limitedText(body.email, 200);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid email address.";
    else values.email = email;
  }
  if ("office_hours" in body) values.office_hours = multiLineText(body.office_hours, 2000);
  if ("mailing_instructions" in body) values.mailing_instructions = multiLineText(body.mailing_instructions, 5000);
  if ("notes" in body) values.notes = multiLineText(body.notes, 5000);
  return values;
}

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
      WHERE ($1 = '' OR l.name ILIKE $1 OR COALESCE(l.city, '') ILIKE $1 OR COALESCE(l.state, '') ILIKE $1 OR COALESCE(l.organization_name, '') ILIKE $1)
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
  const values = validateCommonFields(body, errors, false) as LocationInput;
  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      name: values.name ?? "",
      active: values.active ?? true,
      is_dealership: values.is_dealership ?? true,
      location_type: values.location_type ?? "dealership",
      organization_type: values.organization_type ?? null,
      organization_id: values.organization_id ?? null,
      organization_name: values.organization_name ?? null,
      street_address: values.street_address ?? null,
      city: values.city ?? null,
      state: values.state ?? null,
      zip: values.zip ?? null,
      phone: values.phone ?? null,
      email: values.email ?? null,
      office_hours: values.office_hours ?? null,
      mailing_instructions: values.mailing_instructions ?? null,
      notes: values.notes ?? null,
    },
  };
}

export function validateLocationPatchInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: LocationPatchInput;
} {
  const errors: Record<string, string> = {};
  const values = validateCommonFields(body, errors, true);
  if (Object.keys(values).length === 0 && Object.keys(errors).length === 0) {
    errors.name = "Enter a location field to update.";
  }
  return { ok: Object.keys(errors).length === 0, errors, values };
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
    `INSERT INTO locations (name, is_dealership, location_type)
     VALUES ($1, true, 'dealership')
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
            "UPDATE locations SET active = true, updated_by = $2, updated_at = now() WHERE id = $1 RETURNING *",
            [row.id, userId],
          );
          return { location: reactivated.rows[0], created: false };
        }
        return { location: row, created: false };
      }

      const inserted = await client.query<Location>(
        `INSERT INTO locations
           (name, active, is_dealership, location_type, organization_type, organization_id, organization_name,
            street_address, city, state, zip, phone, email, office_hours, mailing_instructions, notes,
            created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$17)
         RETURNING *`,
        [
          values.name,
          values.active,
          values.is_dealership,
          values.location_type,
          values.organization_type,
          values.organization_id,
          values.organization_name,
          values.street_address,
          values.city,
          values.state,
          values.zip,
          values.phone,
          values.email,
          values.office_hours,
          values.mailing_instructions,
          values.notes,
          userId,
        ],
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

const LOCATION_COLUMNS: Array<keyof LocationPatchInput> = [
  "name",
  "active",
  "is_dealership",
  "location_type",
  "organization_type",
  "organization_id",
  "organization_name",
  "street_address",
  "city",
  "state",
  "zip",
  "phone",
  "email",
  "office_hours",
  "mailing_instructions",
  "notes",
];

export async function updateLocation(
  id: string,
  values: LocationPatchInput,
  userId: string | null = null,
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

      const sets: string[] = [];
      const params: unknown[] = [id];
      for (const column of LOCATION_COLUMNS) {
        if (values[column] !== undefined) {
          params.push(values[column]);
          sets.push(`${column} = $${params.length}`);
        }
      }
      params.push(userId);
      sets.push(`updated_by = $${params.length}`, "updated_at = now()");
      const updated = await client.query<Location>(
        `UPDATE locations SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
        params,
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
