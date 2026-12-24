import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { createContactForRole, syncContactForDealer } from "./contacts";
import { query, withTransaction } from "./db";
import { isEmail, isUuid, optionalText, text } from "./validation";

export type Dealer = {
  id: string;
  name: string;
  dba_name: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
  license_number: string | null;
  dealer_number?: string | null;
  fi_number: string | null;
  vendor_number: string | null;
  license_state: string | null;
  license_expiration: string | null;
  dealership_location_id: string | null;
  dealership_location: string | null;
  contact_id: string | null;
  mailing_address_line1: string | null;
  mailing_city: string | null;
  mailing_state: string | null;
  mailing_zip: string | null;
  handoff_count?: number;
  created_at: string;
  updated_at: string;
};

export type DealerInput = {
  name: string;
  dba_name?: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
  license_number: string | null;
  fi_number: string | null;
  vendor_number: string | null;
  license_state: string | null;
  license_expiration: string | null;
  dealership_location: string | null;
  mailing_address_line1?: string | null;
  mailing_city?: string | null;
  mailing_state?: string | null;
  mailing_zip?: string | null;
};

const DEALER_SELECT = `
  SELECT d.id, d.name, d.dba_name, d.contact_name, d.phone, d.email, d.address, d.city, d.state, d.zip, d.notes,
         d.license_number, d.license_number AS dealer_number, d.fi_number, d.vendor_number,
         d.license_state, d.license_expiration::text AS license_expiration,
         d.dealership_location_id, COALESCE(l.name, d.dealership_location) AS dealership_location,
         d.contact_id, d.mailing_address_line1, d.mailing_city, d.mailing_state, d.mailing_zip,
         d.created_at, d.updated_at,
         (SELECT COUNT(*)::int FROM title_transactions t WHERE t.dealer_id = d.id AND t.deleted_at IS NULL) AS handoff_count
    FROM dealers d
    LEFT JOIN locations l ON l.id = d.dealership_location_id
`;

export async function listDealers(search = ""): Promise<Dealer[]> {
  const term = search.trim().slice(0, 100);
  return query<Dealer>(
    `${DEALER_SELECT}
      WHERE d.deleted_at IS NULL
        AND ($1 = ''
        OR d.name ILIKE $1
        OR COALESCE(d.contact_name, '') ILIKE $1
        OR COALESCE(d.phone, '') ILIKE $1
        OR COALESCE(d.email, '') ILIKE $1
        OR COALESCE(d.license_number, '') ILIKE $1
        OR COALESCE(d.fi_number, '') ILIKE $1
        OR COALESCE(d.vendor_number, '') ILIKE $1
        OR COALESCE(d.city, '') ILIKE $1
        OR COALESCE(d.state, '') ILIKE $1)
      ORDER BY lower(d.name)
      LIMIT 200`,
    [term ? `%${term}%` : ""],
  );
}

export async function getDealer(id: string): Promise<Dealer | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Dealer>(`${DEALER_SELECT} WHERE d.id = $1 AND d.deleted_at IS NULL LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export function validateDealerInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: DealerInput;
} {
  const errors: Record<string, string> = {};
  const name = text(body.name ?? body.business_name);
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
  const address = limit(body.address ?? body.address_line1, "address", "Address", 200);
  const city = limit(body.city, "city", "City", 100);
  const rawState = limit(body.state, "state", "State", 2);
  const state = rawState ? rawState.toUpperCase() : null;
  const zip = limit(body.zip, "zip", "ZIP", 20);
  const notes = limit(body.notes, "notes", "Notes", 5000);
  const license_number = limit(body.license_number ?? body.dealer_number, "license_number", "Dealer number", 100);
  const fi_number = limit(body.fi_number, "fi_number", "FI number", 100);
  const vendor_number = limit(body.vendor_number, "vendor_number", "Vendor number", 100);
  const rawLicenseState = limit(body.license_state, "license_state", "Dealer license state", 2);
  const license_state = rawLicenseState ? rawLicenseState.toUpperCase() : null;
  const license_expiration = limit(body.license_expiration, "license_expiration", "License expiration", 10);
  const dealership_location = limit(body.dealership_location, "dealership_location", "Dealership location", 200);
  const dba_name = limit(body.dba_name ?? body.dba, "dba_name", "DBA / trade name", 200);
  const mailing_address_line1 = limit(body.mailing_address_line1, "mailing_address_line1", "Mailing address", 200);
  const mailing_city = limit(body.mailing_city, "mailing_city", "Mailing city", 100);
  const rawMailingState = limit(body.mailing_state, "mailing_state", "Mailing state", 2);
  const mailing_state = rawMailingState ? rawMailingState.toUpperCase() : null;
  const mailing_zip = limit(body.mailing_zip, "mailing_zip", "Mailing ZIP", 20);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      name,
      contact_name,
      phone,
      email,
      address,
      city,
      state,
      zip,
      notes,
      license_number,
      fi_number,
      vendor_number,
      license_state,
      license_expiration,
      dealership_location,
      dba_name,
      mailing_address_line1,
      mailing_city,
      mailing_state,
      mailing_zip,
    },
  };
}

async function resolveDealerLocation(
  client: PoolClient,
  rawName: string | null,
  existingName: string | null = null,
): Promise<{ id: string | null; name: string | null }> {
  const name = (rawName ?? "").trim();
  if (!name) return { id: null, name: null };
  const found = await client.query<{ id: string; name: string; active: boolean }>(
    "SELECT id, name, active FROM locations WHERE lower(name) = lower($1) LIMIT 1",
    [name],
  );
  const row = found.rows[0];
  if (!row) {
    throw new ApiError(400, "Select a dealership location from the directory.", {
      dealership_location: "Select a valid dealership location.",
    });
  }
  if (!row.active && existingName && row.name.toLowerCase() !== existingName.trim().toLowerCase()) {
    throw new ApiError(400, "Selected dealership location is inactive.", {
      dealership_location: "Select an active dealership location.",
    });
  }
  return { id: row.id, name: row.name };
}

export type DealerSmartFormFields = {
  legal_name: string;
  dba_name: string | null;
  dealer_number: string | null;
  fi_number: string | null;
  vendor_number: string | null;
  street_address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
  email: string | null;
  contact_name: string | null;
  dealership_location: string | null;
};

/** Stable field mapping for Smart Forms, dealer pickers and document generation. */
export function dealerFormFields(dealer: Dealer): DealerSmartFormFields {
  return {
    legal_name: dealer.name,
    dba_name: dealer.dba_name,
    dealer_number: dealer.dealer_number ?? dealer.license_number,
    fi_number: dealer.fi_number,
    vendor_number: dealer.vendor_number,
    street_address: dealer.address,
    city: dealer.city,
    state: dealer.state,
    zip: dealer.zip,
    phone: dealer.phone,
    email: dealer.email,
    contact_name: dealer.contact_name,
    dealership_location: dealer.dealership_location,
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
  const id = await withTransaction(async (client) => {
    const location = await resolveDealerLocation(client, values.dealership_location);
    const contact = await createContactForRole(
      client,
      "dealer",
      {
        first_name: "",
        last_name: "",
        business_name: values.name,
        phone: values.phone,
        email: values.email,
        address_line1: values.address,
        city: values.city,
        state: values.state,
        zip: values.zip,
        notes: values.notes,
        dealership_location: location.name,
        is_active: true,
      },
      userId,
    );
    const rows = await client.query<{ id: string }>(
      `INSERT INTO dealers
         (name, contact_name, phone, email, address, city, state, zip, notes,
          license_number, fi_number, vendor_number, license_state, license_expiration,
          dealership_location_id, dealership_location, contact_id, created_by,
          dba_name, mailing_address_line1, mailing_city, mailing_state, mailing_zip)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
       RETURNING id`,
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
        values.license_number,
        values.fi_number,
        values.vendor_number,
        values.license_state,
        values.license_expiration || null,
        location.id,
        location.name,
        contact.contactId,
        userId,
        values.dba_name ?? null,
        values.mailing_address_line1 ?? null,
        values.mailing_city ?? null,
        values.mailing_state ?? null,
        values.mailing_zip ?? null,
      ],
    );
    return rows.rows[0].id;
  });
  const dealer = await getDealer(id);
  if (!dealer) throw new ApiError(500, "Unable to load the new dealer.");
  return dealer;
}

export async function updateDealer(id: string, values: DealerInput): Promise<Dealer> {
  if (!isUuid(id)) throw new ApiError(404, "Dealer not found.");
  await withTransaction(async (client) => {
    const existingRows = await client.query<Dealer>(
      `${DEALER_SELECT} WHERE d.id = $1 AND d.deleted_at IS NULL FOR UPDATE OF d`,
      [id],
    );
    const existing = existingRows.rows[0];
    if (!existing) throw new ApiError(404, "Dealer not found.");
    const location = values.dealership_location
      ? await resolveDealerLocation(client, values.dealership_location, existing.dealership_location)
      : { id: existing.dealership_location_id, name: existing.dealership_location };
    await client.query(
      `UPDATE dealers
          SET name = $2, contact_name = $3, phone = $4, email = $5, address = $6,
              city = $7, state = $8, zip = $9, notes = $10,
              license_number = $11, license_state = $12, license_expiration = $13,
              dealership_location_id = $14, dealership_location = $15,
              dba_name = COALESCE($16, dba_name),
              mailing_address_line1 = COALESCE($17, mailing_address_line1),
              mailing_city = COALESCE($18, mailing_city),
              mailing_state = COALESCE($19, mailing_state),
              mailing_zip = COALESCE($20, mailing_zip),
              fi_number = COALESCE($21, fi_number),
              vendor_number = COALESCE($22, vendor_number)
        WHERE id = $1`,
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
        values.license_number,
        values.license_state,
        values.license_expiration || null,
        location.id,
        location.name,
        values.dba_name ?? null,
        values.mailing_address_line1 ?? null,
        values.mailing_city ?? null,
        values.mailing_state ?? null,
        values.mailing_zip ?? null,
        values.fi_number ?? null,
        values.vendor_number ?? null,
      ],
    );
    await syncContactForDealer(client, existing.contact_id, {
      name: values.name,
      contact_name: values.contact_name,
      phone: values.phone,
      email: values.email,
      address: values.address,
      city: values.city,
      state: values.state,
      zip: values.zip,
      notes: values.notes,
      dealership_location_id: location.id,
      dealership_location: location.name,
    });
  });
  const dealer = await getDealer(id);
  if (!dealer) throw new ApiError(404, "Dealer not found.");
  return dealer;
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
    license_number: (input.license_number ?? "").trim() || null,
    fi_number: (input.fi_number ?? "").trim() || null,
    vendor_number: (input.vendor_number ?? "").trim() || null,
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
    await syncContactForDealer(client, current.contact_id, {
      name: current.name,
      contact_name: merged.contact_name,
      phone: merged.phone,
      email: merged.email,
      address: merged.address,
      city: merged.city,
      state: merged.state,
      zip: merged.zip,
      notes: merged.notes,
    });
    return updated.rows[0];
  }

  const contact = await createContactForRole(
    client,
    "dealer",
    {
      first_name: "",
      last_name: "",
      business_name: clean.name,
      phone: clean.phone,
      email: clean.email,
      address_line1: clean.address,
      city: clean.city,
      state: clean.state,
      zip: clean.zip,
      notes: clean.notes,
      dealership_location: null,
      is_active: true,
    },
    null,
  );
  const inserted = await client.query<Dealer>(
    `INSERT INTO dealers
       (name, contact_name, phone, email, address, city, state, zip, notes, contact_id,
        license_number, fi_number, vendor_number)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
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
      contact.contactId,
      clean.license_number,
      clean.fi_number,
      clean.vendor_number,
    ],
  );
  return inserted.rows[0];
}
