import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { query } from "./db";
import { isEmail, isUuid, optionalText, text } from "./validation";

export type Customer = {
  id: string;
  customer_number: string;
  first_name: string;
  last_name: string;
  name: string;
  phone: string | null;
  email: string | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
  created_at: string;
};

const SELECT = `
  SELECT id, customer_number, first_name, last_name,
         NULLIF(trim(concat_ws(' ', first_name, last_name)), '') AS name,
         phone, email, address_line1, city, state, zip, notes, created_at
    FROM customers
`;

export function splitName(name: string): { first_name: string; last_name: string } {
  const clean = name.trim().replace(/\s+/g, " ");
  const parts = clean.split(" ");
  return {
    first_name: parts[0] ?? "",
    last_name: parts.slice(1).join(" "),
  };
}

export async function listCustomers(search = ""): Promise<Customer[]> {
  const term = search.trim().slice(0, 100);
  return query<Customer>(
    `${SELECT}
      WHERE ($1 = ''
        OR lower(concat_ws(' ', first_name, last_name)) ILIKE $1
        OR COALESCE(phone, '') ILIKE $1
        OR COALESCE(email, '') ILIKE $1)
      ORDER BY lower(concat_ws(' ', first_name, last_name))
      LIMIT 100`,
    [term ? `%${term}%` : ""],
  );
}

export async function getCustomer(id: string): Promise<Customer | null> {
  const rows = await query<Customer>(`${SELECT} WHERE id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export function validateCustomerInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: { name: string; phone: string | null; email: string | null };
} {
  const errors: Record<string, string> = {};
  const name = text(body.name).replace(/\s+/g, " ");
  if (!name) errors.name = "Customer name is required.";
  else if (name.length > 200) errors.name = "Customer name must be 200 characters or fewer.";

  const phone = optionalText(body.phone);
  if (phone && phone.length > 50) errors.phone = "Phone must be 50 characters or fewer.";

  const email = optionalText(body.email);
  if (email && (email.length > 200 || !isEmail(email))) errors.email = "Enter a valid email address.";

  return { ok: Object.keys(errors).length === 0, errors, values: { name, phone, email } };
}

export async function createCustomer(
  values: { name: string; phone: string | null; email: string | null },
  userId: string | null,
): Promise<Customer> {
  const { first_name, last_name } = splitName(values.name);
  const rows = await query<Customer>(
    `INSERT INTO customers (first_name, last_name, phone, email, created_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, customer_number, first_name, last_name,
               NULLIF(trim(concat_ws(' ', first_name, last_name)), '') AS name,
               phone, email, address_line1, city, state, zip, notes, created_at`,
    [first_name, last_name, values.phone, values.email, userId],
  );
  return rows[0];
}

export type CustomerLinkInput = {
  customer_id?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
};

/**
 * Resolves a customer for a vehicle, transfer or transaction. Uses the chosen
 * customer id first, otherwise finds a matching name/phone, otherwise creates
 * one. Returns null when no customer information was supplied.
 */
export async function findOrCreateCustomer(
  client: PoolClient,
  input: CustomerLinkInput,
): Promise<string | null> {
  if (input.customer_id) {
    if (!isUuid(input.customer_id)) throw new ApiError(400, "Select a valid customer.");
    const existing = await client.query<{ id: string }>("SELECT id FROM customers WHERE id = $1 LIMIT 1", [
      input.customer_id,
    ]);
    if (!existing.rows[0]) throw new ApiError(400, "Selected customer not found.");
    return existing.rows[0].id;
  }

  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  const phone = (input.phone ?? "").trim() || null;
  const email = (input.email ?? "").trim() || null;
  if (!name) return null;

  const phoneDigits = (phone ?? "").replace(/\D/g, "");
  const match = await client.query<{ id: string }>(
    `SELECT id FROM customers
      WHERE lower(trim(concat_ws(' ', first_name, last_name))) = lower($1)
        AND ($2 = '' OR regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') = $2)
      ORDER BY created_at
      LIMIT 1`,
    [name, phoneDigits],
  );
  if (match.rows[0]) return match.rows[0].id;

  const { first_name, last_name } = splitName(name);
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO customers (first_name, last_name, phone, email)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [first_name, last_name, phone, email],
  );
  return inserted.rows[0].id;
}
