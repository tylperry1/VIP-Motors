import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { query } from "./db";
import { isEmail, isUuid, optionalText, text } from "./validation";

export type Dealer = {
  id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
  handoff_count?: number;
  created_at: string;
  updated_at: string;
};

export type DealerInput = {
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
};

export async function listDealers(search = ""): Promise<Dealer[]> {
  const term = search.trim().slice(0, 100);
  return query<Dealer>(
    `SELECT d.*,
            (SELECT COUNT(*)::int FROM title_transactions t WHERE t.dealer_id = d.id) AS handoff_count
       FROM dealers d
      WHERE d.deleted_at IS NULL
        AND ($1 = ''
        OR d.name ILIKE $1
        OR COALESCE(d.contact_name, '') ILIKE $1
        OR COALESCE(d.phone, '') ILIKE $1
        OR COALESCE(d.email, '') ILIKE $1
        OR COALESCE(d.city, '') ILIKE $1)
      ORDER BY lower(d.name)
      LIMIT 200`,
    [term ? `%${term}%` : ""],
  );
}

export async function getDealer(id: string): Promise<Dealer | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Dealer>("SELECT * FROM dealers WHERE id = $1 AND deleted_at IS NULL LIMIT 1", [id]);
  return rows[0] ?? null;
}

export function validateDealerInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: DealerInput;
} {
  const errors: Record<string, string> = {};
  const name = text(body.name);
  if (!name) errors.name = "Dealer business name is required.";
  else if (name.length > 200) errors.name = "Dealer name must be 200 characters or fewer.";

  const limit = (value: unknown, field: string, label: string, max: number): string | null => {
    const result = optionalText(value);
    if (result && result.length > max) errors[field] = `${label} must be ${max} characters or fewer.`;
    return result;
  };

  const contact_name = limit(body.contact_name, "contact_name", "Contact name", 120);
  const phone = limit(body.phone, "phone", "Phone", 50);
  const email = limit(body.email, "email", "Email", 200);
  if (email && !isEmail(email)) errors.email = "Enter a valid email address.";
  const address = limit(body.address, "address", "Address", 200);
  const city = limit(body.city, "city", "City", 100);
  const rawState = limit(body.state, "state", "State", 2);
  const state = rawState ? rawState.toUpperCase() : null;
  const zip = limit(body.zip, "zip", "ZIP", 20);
  const notes = limit(body.notes, "notes", "Notes", 5000);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: { name, contact_name, phone, email, address, city, state, zip, notes },
  };
}

export async function createDealer(values: DealerInput, userId: string | null): Promise<Dealer> {
  const existing = await query<{ id: string; deleted_at: string | null }>(
    "SELECT id, deleted_at FROM dealers WHERE lower(name) = lower($1) LIMIT 1",
    [values.name],
  );
  if (existing[0]) {
    if (existing[0].deleted_at) {
      throw new ApiError(409, "A dealer with this name is archived. Restore it from Recently Deleted or use another name.");
    }
    const updated = await updateDealer(existing[0].id, values);
    return updated;
  }
  const rows = await query<Dealer>(
    `INSERT INTO dealers (name, contact_name, phone, email, address, city, state, zip, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      values.name,
      values.contact_name,
      values.phone,
      values.email,
      values.address,
      values.city,
      values.state,
      values.zip,
      values.notes,
      userId,
    ],
  );
  return rows[0];
}

export async function updateDealer(id: string, values: DealerInput): Promise<Dealer> {
  const rows = await query<Dealer>(
    `UPDATE dealers
        SET name = $2, contact_name = $3, phone = $4, email = $5, address = $6,
            city = $7, state = $8, zip = $9, notes = $10
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING *`,
    [
      id,
      values.name,
      values.contact_name,
      values.phone,
      values.email,
      values.address,
      values.city,
      values.state,
      values.zip,
      values.notes,
    ],
  );
  if (!rows[0]) throw new ApiError(404, "Dealer not found.");
  return rows[0];
}

/**
 * Resolves a dealer for a handoff: an existing dealer id, an existing dealer
 * matched by business name, or a new dealer that is saved to the directory.
 */
export async function findOrCreateDealer(
  client: PoolClient,
  input: Partial<DealerInput> & { dealer_id?: string | null },
): Promise<Dealer | null> {
  if (input.dealer_id) {
    if (!isUuid(input.dealer_id)) throw new ApiError(400, "Select a valid dealer.");
    const found = await client.query<Dealer>(
      "SELECT * FROM dealers WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
      [input.dealer_id],
    );
    if (!found.rows[0]) throw new ApiError(400, "Selected dealer not found.");
    return found.rows[0];
  }

  const name = (input.name ?? "").trim();
  if (!name) return null;

  const clean = {
    name,
    contact_name: (input.contact_name ?? "").trim() || null,
    phone: (input.phone ?? "").trim() || null,
    email: (input.email ?? "").trim() || null,
    address: (input.address ?? "").trim() || null,
    city: (input.city ?? "").trim() || null,
    state: (input.state ?? "").trim().toUpperCase() || null,
    zip: (input.zip ?? "").trim() || null,
    notes: (input.notes ?? "").trim() || null,
  };

  const existing = await client.query<Dealer & { deleted_at: string | null }>(
    "SELECT * FROM dealers WHERE lower(name) = lower($1) AND deleted_at IS NULL LIMIT 1",
    [name],
  );
  if (!existing.rows[0]) {
    const archived = await client.query<{ id: string }>(
      "SELECT id FROM dealers WHERE lower(name) = lower($1) AND deleted_at IS NOT NULL LIMIT 1",
      [name],
    );
    if (archived.rows[0]) {
      throw new ApiError(409, "This dealer is archived. Restore it from Recently Deleted or choose another dealer.");
    }
  }
  if (existing.rows[0]) {
    const current = existing.rows[0];
    const merged = {
      contact_name: clean.contact_name ?? current.contact_name,
      phone: clean.phone ?? current.phone,
      email: clean.email ?? current.email,
      address: clean.address ?? current.address,
      city: clean.city ?? current.city,
      state: clean.state ?? current.state,
      zip: clean.zip ?? current.zip,
      notes: clean.notes ?? current.notes,
    };
    const updated = await client.query<Dealer>(
      `UPDATE dealers
          SET contact_name = $2, phone = $3, email = $4, address = $5, city = $6,
              state = $7, zip = $8, notes = $9
        WHERE id = $1
        RETURNING *`,
      [
        current.id,
        merged.contact_name,
        merged.phone,
        merged.email,
        merged.address,
        merged.city,
        merged.state,
        merged.zip,
        merged.notes,
      ],
    );
    return updated.rows[0];
  }

  const inserted = await client.query<Dealer>(
    `INSERT INTO dealers (name, contact_name, phone, email, address, city, state, zip, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      clean.name,
      clean.contact_name,
      clean.phone,
      clean.email,
      clean.address,
      clean.city,
      clean.state,
      clean.zip,
      clean.notes,
    ],
  );
  return inserted.rows[0];
}
