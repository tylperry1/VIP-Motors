import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { listAttachmentsForDealer, type Attachment } from "./attachments";
import { STATE_CODES } from "./constants";
import { query, withTransaction } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { isEmail, isUuid, optionalText, text } from "./validation";

export type ContactRole = "customer" | "dealer" | "contact" | "dealer_rep" | "bmv_clerk" | "employee" | "other";
export const CONTACT_ROLE_VALUES: ContactRole[] = ["customer", "dealer", "contact", "dealer_rep", "bmv_clerk", "employee", "other"];

export type Contact = {
  id: string;
  contact_number: string;
  first_name: string;
  last_name: string;
  name: string;
  business_name: string | null;
  phone: string | null;
  email: string | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
  job_title: string | null;
  preferred_contact_method: string | null;
  mailing_address_line1: string | null;
  mailing_city: string | null;
  mailing_state: string | null;
  mailing_zip: string | null;
  is_active: boolean;
  dealership_location_id: string | null;
  dealership_location: string | null;
  merged_into_contact_id: string | null;
  created_at: string;
  updated_at: string;
  roles: ContactRole[];
  customer_profile_id: string | null;
  customer_archived_at: string | null;
  dealer_profile_id: string | null;
};

export type ContactActivity = {
  id: string;
  contact_id: string;
  activity_type: string;
  description: string;
  actor_id: string | null;
  actor_name: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export type ContactValues = {
  first_name: string;
  last_name: string;
  business_name: string | null;
  phone: string | null;
  email: string | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
  dealership_location: string | null;
  is_active: boolean;
  job_title?: string | null;
  preferred_contact_method?: string | null;
  mailing_address_line1?: string | null;
  mailing_city?: string | null;
  mailing_state?: string | null;
  mailing_zip?: string | null;
};

const CONTACT_SELECT = `
  SELECT ct.*,
         COALESCE(l.name, ct.dealership_location) AS dealership_location,
         COALESCE(
           (SELECT array_agg(cr.role::text ORDER BY cr.role) FROM public.contact_roles cr WHERE cr.contact_id = ct.id),
           ARRAY[]::text[]
         ) AS roles,
         (SELECT c.id FROM public.customers c WHERE c.contact_id = ct.id LIMIT 1) AS customer_profile_id,
         (SELECT c.archived_at FROM public.customers c WHERE c.contact_id = ct.id LIMIT 1) AS customer_archived_at,
         (SELECT d.id FROM public.dealers d WHERE d.contact_id = ct.id LIMIT 1) AS dealer_profile_id
    FROM public.contacts ct
    LEFT JOIN public.locations l ON l.id = ct.dealership_location_id
`;

function normalizeContact(row: Contact & { dealership_location_resolved?: string | null }): Contact {
  const roles = (Array.isArray(row.roles) ? row.roles : []).filter(
    (role): role is ContactRole => (CONTACT_ROLE_VALUES as string[]).includes(role),
  );
  return {
    ...row,
    roles,
    name:
      (row.business_name ?? "").trim() ||
      [row.first_name, row.last_name].filter(Boolean).join(" ").trim() ||
      row.contact_number,
  };
}

export function normalizeContactPhone(phone: string | null | undefined): string {
  let digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  return digits;
}

export function contactFullName(contact: { first_name?: string | null; last_name?: string | null }): string {
  return [contact.first_name, contact.last_name].filter((part) => (part ?? "").trim()).join(" ").trim();
}

export type ContactFilters = {
  search?: string;
  role?: string;
  state?: string;
  location?: string;
  active?: string;
  locationScope?: LocationScope;
  limit?: number;
};

export async function listContacts(filters: ContactFilters = {}): Promise<Contact[]> {
  const term = (filters.search ?? "").trim().slice(0, 100);
  const role = filters.role === "customer" || filters.role === "dealer" ? filters.role : "";
  const state = (filters.state ?? "").trim().toUpperCase().slice(0, 2);
  const location = (filters.location ?? "").trim().slice(0, 120);
  const active = filters.active === "inactive" || filters.active === "all" ? filters.active : "active";
  const limit = Math.min(Math.max(filters.limit ?? 300, 1), 500);
  const phonePattern = /^[\d\s()+\-.]{3,}$/.test(term) ? `%${term.replace(/\D/g, "")}%` : "";
  const params: unknown[] = [`%${term}%`, role, state, `%${location}%`, active, limit, phonePattern];
  let scopeClause = "";
  if (filters.locationScope) {
    const scope = locationScopeClause("ct.dealership_location_id", filters.locationScope, params.length + 1);
    params.push(...scope.params);
    scopeClause = `AND ${scope.sql}`;
  }
  const rows = await query<Contact>(
    `${CONTACT_SELECT}
      WHERE ct.merged_into_contact_id IS NULL
        AND ($1 = '%%'
          OR lower(trim(concat_ws(' ', ct.first_name, ct.last_name))) ILIKE $1
          OR COALESCE(ct.business_name, '') ILIKE $1
          OR COALESCE(ct.phone, '') ILIKE $1
          OR ($7 <> '' AND regexp_replace(COALESCE(ct.phone, ''), '\\D', '', 'g') LIKE $7)
          OR COALESCE(ct.email, '') ILIKE $1
          OR ct.contact_number ILIKE $1)
        AND ($2 = '' OR EXISTS (SELECT 1 FROM public.contact_roles cr WHERE cr.contact_id = ct.id AND cr.role = $2))
        AND ($3 = '' OR ct.state = $3)
        AND ($4 = '%%' OR COALESCE(l.name, ct.dealership_location, '') ILIKE $4)
        AND ($5 = 'all'
          OR ($5 = 'active' AND ct.is_active = true)
          OR ($5 = 'inactive' AND ct.is_active = false))
        ${scopeClause}
      ORDER BY ct.is_active DESC, lower(COALESCE(NULLIF(ct.business_name, ''), concat_ws(' ', ct.first_name, ct.last_name))), ct.contact_number
      LIMIT $6`,
    params,
  );
  return rows.map(normalizeContact);
}

export async function getContact(id: string): Promise<Contact | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Contact>(`${CONTACT_SELECT} WHERE ct.id = $1 LIMIT 1`, [id]);
  return rows[0] ? normalizeContact(rows[0]) : null;
}

export async function listContactActivities(contactId: string): Promise<ContactActivity[]> {
  if (!isUuid(contactId)) return [];
  return query<ContactActivity>(
    `SELECT ca.*, u.name AS actor_name
       FROM public.contact_activities ca
       LEFT JOIN public.users u ON u.id = ca.actor_id
      WHERE ca.contact_id = $1
      ORDER BY ca.created_at DESC
      LIMIT 100`,
    [contactId],
  );
}

export async function logContactActivity(
  input: {
    contactId: string;
    actorId: string | null;
    activityType: string;
    description: string;
    metadata?: Record<string, unknown> | null;
  },
  client?: PoolClient,
): Promise<void> {
  const sql = `INSERT INTO public.contact_activities
      (contact_id, activity_type, description, actor_id, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)`;
  const params = [
    input.contactId,
    input.activityType,
    input.description,
    input.actorId,
    input.metadata ? JSON.stringify(input.metadata) : null,
  ];
  if (client) await client.query(sql, params);
  else await query(sql, params);
}

export function validateContactInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: ContactValues;
} {
  const errors: Record<string, string> = {};
  const first_name = text(body.first_name ?? body.firstName).slice(0, 100);
  const last_name = text(body.last_name ?? body.lastName).slice(0, 100);
  const business_name = optionalText(body.business_name ?? body.businessName);
  if (business_name && business_name.length > 200) errors.business_name = "Business name must be 200 characters or fewer.";
  const personName = `${first_name} ${last_name}`.trim();
  if (!personName && !business_name) {
    errors.first_name = "Enter a person name or a business name.";
  }

  const phone = optionalText(body.phone);
  if (phone && phone.length > 50) errors.phone = "Phone must be 50 characters or fewer.";
  const email = optionalText(body.email);
  if (email && (email.length > 200 || !isEmail(email))) errors.email = "Enter a valid email address.";
  const address_line1 = optionalText(body.address_line1 ?? body.address ?? body.street_address);
  if (address_line1 && address_line1.length > 200) errors.address_line1 = "Street address must be 200 characters or fewer.";
  const city = optionalText(body.city);
  if (city && city.length > 100) errors.city = "City must be 100 characters or fewer.";
  let state = optionalText(body.state);
  if (state) {
    state = state.toUpperCase();
    if (!STATE_CODES.includes(state)) errors.state = "Select a valid US state.";
  }
  const zip = optionalText(body.zip);
  if (zip && zip.length > 20) errors.zip = "ZIP code must be 20 characters or fewer.";
  const notes = optionalText(body.notes);
  if (notes && notes.length > 5000) errors.notes = "Notes must be 5000 characters or fewer.";
  const dealership_location = optionalText(body.dealership_location);
  if (dealership_location && dealership_location.length > 200) {
    errors.dealership_location = "Dealership location must be 200 characters or fewer.";
  }
  const is_active = body.is_active === undefined ? true : body.is_active === true || body.is_active === "true";

  const job_title = optionalText(body.job_title ?? body.jobTitle);
  if (job_title && job_title.length > 120) errors.job_title = "Job title must be 120 characters or fewer.";
  const rawPreferred = optionalText(body.preferred_contact_method ?? body.preferredContactMethod);
  const preferredMethods = ["phone", "email", "mail", "text", "any"];
  if (rawPreferred && !preferredMethods.includes(rawPreferred)) {
    errors.preferred_contact_method = "Select a valid preferred contact method.";
  }
  const mailing_address_line1 = optionalText(body.mailing_address_line1 ?? body.mailingAddress);
  if (mailing_address_line1 && mailing_address_line1.length > 200) errors.mailing_address_line1 = "Mailing address must be 200 characters or fewer.";
  const mailing_city = optionalText(body.mailing_city);
  if (mailing_city && mailing_city.length > 100) errors.mailing_city = "Mailing city must be 100 characters or fewer.";
  let mailing_state = optionalText(body.mailing_state);
  if (mailing_state) {
    mailing_state = mailing_state.toUpperCase();
    if (!STATE_CODES.includes(mailing_state)) errors.mailing_state = "Select a valid US state.";
  }
  const mailing_zip = optionalText(body.mailing_zip);
  if (mailing_zip && mailing_zip.length > 20) errors.mailing_zip = "Mailing ZIP code must be 20 characters or fewer.";

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      first_name,
      last_name,
      business_name,
      phone,
      email,
      address_line1,
      city,
      state,
      zip,
      notes,
      dealership_location,
      is_active,
      job_title,
      preferred_contact_method: rawPreferred || null,
      mailing_address_line1,
      mailing_city,
      mailing_state,
      mailing_zip,
    },
  };
}

async function resolveContactLocation(
  client: PoolClient,
  rawName: string | null,
  existingName: string | null = null,
): Promise<{ id: string | null; name: string | null }> {
  const name = (rawName ?? "").trim();
  if (!name) return { id: null, name: null };
  const found = await client.query<{ id: string; name: string; active: boolean }>(
    "SELECT id, name, active FROM public.locations WHERE lower(name) = lower($1) LIMIT 1",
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

/** Inserts a contact record and its initial role. Used by customer/dealer creation. */
export async function createContactForRole(
  client: PoolClient,
  role: ContactRole,
  values: ContactValues,
  userId: string | null,
): Promise<{ contactId: string; locationId: string | null; locationName: string | null }> {
  const location = await resolveContactLocation(client, values.dealership_location);
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO public.contacts
       (first_name, last_name, business_name, phone, email, address_line1, city, state, zip, notes,
        is_active, dealership_location_id, dealership_location, created_by,
        job_title, preferred_contact_method, mailing_address_line1, mailing_city, mailing_state, mailing_zip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
     RETURNING id`,
    [
      values.first_name,
      values.last_name,
      values.business_name,
      values.phone,
      values.email,
      values.address_line1,
      values.city,
      values.state,
      values.zip,
      values.notes,
      values.is_active,
      location.id,
      location.name,
      userId,
      values.job_title ?? null,
      values.preferred_contact_method ?? null,
      values.mailing_address_line1 ?? null,
      values.mailing_city ?? null,
      values.mailing_state ?? null,
      values.mailing_zip ?? null,
    ],
  );
  const contactId = inserted.rows[0].id;
  await client.query(
    "INSERT INTO public.contact_roles (contact_id, role, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
    [contactId, role, userId],
  );
  await logContactActivity(
    {
      contactId,
      actorId: userId,
      activityType: "contact.created",
      description: `Contact created with the ${role} role.`,
      metadata: { role },
    },
    client,
  );
  return { contactId, locationId: location.id, locationName: location.name };
}

export async function createDirectoryContact(
  values: ContactValues,
  userId: string | null,
  role: ContactRole = "contact",
): Promise<Contact> {
  const contactId = await withTransaction(async (client) => {
    const created = await createContactForRole(client, role, values, userId);
    return created.contactId;
  });
  const contact = await getContact(contactId);
  if (!contact) throw new ApiError(500, "Unable to load the new contact.");
  return contact;
}

export async function updateContact(
  id: string,
  values: ContactValues,
  userId: string | null,
  options: { syncProfiles?: boolean } = {},
): Promise<Contact> {
  if (!isUuid(id)) throw new ApiError(404, "Contact not found.");
  await withTransaction(async (client) => {
    const existingRows = await client.query<{ id: string; is_active: boolean; contact_number: string }>(
      "SELECT id, is_active, contact_number FROM public.contacts WHERE id = $1 AND merged_into_contact_id IS NULL FOR UPDATE",
      [id],
    );
    const existing = existingRows.rows[0];
    if (!existing) throw new ApiError(404, "Contact not found.");
    const location = await resolveContactLocation(client, values.dealership_location);
    await client.query(
      `UPDATE public.contacts
          SET first_name = $2, last_name = $3, business_name = $4, phone = $5, email = $6,
              address_line1 = $7, city = $8, state = $9, zip = $10, notes = $11,
              is_active = $12, dealership_location_id = $13, dealership_location = $14,
              job_title = $15, preferred_contact_method = $16,
              mailing_address_line1 = $17, mailing_city = $18, mailing_state = $19, mailing_zip = $20
        WHERE id = $1`,
      [
        id,
        values.first_name,
        values.last_name,
        values.business_name,
        values.phone,
        values.email,
        values.address_line1,
        values.city,
        values.state,
        values.zip,
        values.notes,
        values.is_active,
        location.id,
        location.name,
        values.job_title ?? null,
        values.preferred_contact_method ?? null,
        values.mailing_address_line1 ?? null,
        values.mailing_city ?? null,
        values.mailing_state ?? null,
        values.mailing_zip ?? null,
      ],
    );

    // Shared contact fields stay in sync on both role profiles.
    if (options.syncProfiles !== false) {
      const fullName = contactFullName(values);
      await client.query(
        `UPDATE public.customers
            SET first_name = $3, last_name = $4, phone = $5, email = $6,
                address_line1 = $7, city = $8, state = $9, zip = $10, notes = $11,
                dealership_location_id = $12, dealership_location = $13
          WHERE contact_id = $1 AND $2::boolean IS NOT NULL`,
        [
          id,
          true,
          values.first_name,
          values.last_name,
          values.phone,
          values.email,
          values.address_line1,
          values.city,
          values.state,
          values.zip,
          values.notes,
          location.id,
          location.name,
        ],
      );
      await client.query(
        `UPDATE public.dealers
            SET name = COALESCE(NULLIF($3, ''), name),
                contact_name = COALESCE(NULLIF($4, ''), contact_name),
                phone = $5, email = $6, address = $7, city = $8, state = $9, zip = $10, notes = $11,
                dealership_location_id = $12, dealership_location = $13
          WHERE contact_id = $1 AND $2::text IS NOT NULL`,
        [
          id,
          null,
          values.business_name ?? fullName,
          fullName,
          values.phone,
          values.email,
          values.address_line1,
          values.city,
          values.state,
          values.zip,
          values.notes,
          location.id,
          location.name,
        ],
      );
    }

    if (existing.is_active !== values.is_active) {
      if (values.is_active) {
        await client.query(
          "UPDATE public.customers SET archived_at = NULL, archived_by = NULL WHERE contact_id = $1",
          [id],
        );
        await client.query("UPDATE public.dealers SET deleted_at = NULL WHERE contact_id = $1", [id]);
      } else {
        await client.query(
          "UPDATE public.customers SET archived_at = COALESCE(archived_at, now()), archived_by = COALESCE(archived_by, $2::uuid) WHERE contact_id = $1",
          [id, userId],
        );
        await client.query("UPDATE public.dealers SET deleted_at = COALESCE(deleted_at, now()) WHERE contact_id = $1", [id]);
      }
    }

    await logContactActivity(
      {
        contactId: id,
        actorId: userId,
        activityType: existing.is_active !== values.is_active ? "contact.status_changed" : "contact.updated",
        description:
          existing.is_active !== values.is_active
            ? `Contact marked ${values.is_active ? "active" : "inactive"}.`
            : "Contact details updated.",
      },
      client,
    );
  });
  const updated = await getContact(id);
  if (!updated) throw new ApiError(404, "Contact not found.");
  return updated;
}

/** Keeps the shared contact row in sync when a customer or dealer edits shared fields. */
export async function syncContactForCustomer(
  client: PoolClient,
  contactId: string | null,
  input: {
    first_name: string;
    last_name: string;
    phone: string | null;
    email: string | null;
    address_line1: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    notes: string | null;
    dealership_location_id: string | null;
    dealership_location: string | null;
  },
): Promise<void> {
  if (!contactId) return;
  await client.query(
    `UPDATE public.contacts
        SET first_name = $2, last_name = $3, phone = $4, email = $5, address_line1 = $6,
            city = $7, state = $8, zip = $9, notes = $10,
            dealership_location_id = $11, dealership_location = $12
      WHERE id = $1`,
    [
      contactId,
      input.first_name,
      input.last_name,
      input.phone,
      input.email,
      input.address_line1,
      input.city,
      input.state,
      input.zip,
      input.notes,
      input.dealership_location_id,
      input.dealership_location,
    ],
  );
}

export async function syncContactForDealer(
  client: PoolClient,
  contactId: string | null,
  input: {
    name: string;
    contact_name: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    notes: string | null;
    dealership_location_id?: string | null;
    dealership_location?: string | null;
  },
): Promise<void> {
  if (!contactId) return;
  const parts = (input.contact_name ?? "").trim().split(/\s+/).filter(Boolean);
  const firstName = parts[0] ?? "";
  const lastName = parts.slice(1).join(" ");
  await client.query(
    `UPDATE public.contacts
        SET first_name = CASE WHEN $2 <> '' THEN $2 ELSE first_name END,
            last_name = CASE WHEN $2 <> '' THEN $3 ELSE last_name END,
            business_name = $4, phone = $5, email = $6, address_line1 = $7,
            city = $8, state = $9, zip = $10, notes = $11,
            dealership_location_id = COALESCE($12, dealership_location_id),
            dealership_location = COALESCE($13, dealership_location)
      WHERE id = $1`,
    [
      contactId,
      firstName,
      lastName,
      input.name,
      input.phone,
      input.email,
      input.address,
      input.city,
      input.state,
      input.zip,
      input.notes,
      input.dealership_location_id ?? null,
      input.dealership_location ?? null,
    ],
  );
}

export type ContactDuplicate = {
  contact_id: string;
  contact_number: string;
  name: string;
  business_name: string | null;
  phone: string | null;
  email: string | null;
  roles: ContactRole[];
  customer_profile_id: string | null;
  customer_archived_at: string | null;
  dealer_profile_id: string | null;
  is_active: boolean;
  reasons: string[];
};

export async function checkContactDuplicates(input: {
  first_name?: string | null;
  last_name?: string | null;
  business_name?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  excludeContactId?: string | null;
  excludeCustomerId?: string | null;
  excludeDealerId?: string | null;
  role?: string | null;
}): Promise<ContactDuplicate[]> {
  let first = (input.first_name ?? "").trim();
  let last = (input.last_name ?? "").trim();
  if (!first && !last && (input.name ?? "").trim()) {
    const parts = (input.name ?? "").trim().split(/\s+/);
    first = parts[0] ?? "";
    last = parts.slice(1).join(" ");
  }
  const personName = `${first} ${last}`.replace(/\s+/g, " ").trim().toLowerCase();
  const business = (input.business_name ?? "").trim().toLowerCase();
  const nameTerm = personName || business;
  const email = (input.email ?? "").trim().toLowerCase();
  const phone = normalizeContactPhone(input.phone);
  if (!nameTerm && !email && phone.length < 7) return [];

  const excludeContact = isUuid(input.excludeContactId ?? "") ? input.excludeContactId! : null;
  const excludeCustomer = isUuid(input.excludeCustomerId ?? "") ? input.excludeCustomerId! : null;
  const excludeDealer = isUuid(input.excludeDealerId ?? "") ? input.excludeDealerId! : null;
  const role = input.role === "customer" || input.role === "dealer" ? input.role : "";

  const rows = await query<Contact>(
    `${CONTACT_SELECT}
      WHERE ct.merged_into_contact_id IS NULL
        AND ($4::uuid IS NULL OR ct.id <> $4::uuid)
        AND ($5::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.contact_id = ct.id AND c.id = $5::uuid))
        AND ($6::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM public.dealers d WHERE d.contact_id = ct.id AND d.id = $6::uuid))
        AND ($7 = '' OR EXISTS (SELECT 1 FROM public.contact_roles cr WHERE cr.contact_id = ct.id AND cr.role = $7))
        AND (
          ($1 <> '' AND lower(btrim(COALESCE(ct.email, ''))) = $1)
          OR ($2 <> '' AND CASE
                WHEN length(regexp_replace(COALESCE(ct.phone, ''), '\\D', '', 'g')) = 11
                     AND left(regexp_replace(COALESCE(ct.phone, ''), '\\D', '', 'g'), 1) = '1'
                THEN right(regexp_replace(COALESCE(ct.phone, ''), '\\D', '', 'g'), 10)
                ELSE regexp_replace(COALESCE(ct.phone, ''), '\\D', '', 'g')
              END = $2)
          OR ($3 <> '' AND (
                lower(btrim(COALESCE(ct.business_name, ''))) = $3
                OR lower(btrim(concat_ws(' ', ct.first_name, ct.last_name))) = $3
                OR lower(btrim(COALESCE(ct.business_name, ''))) LIKE '%' || $3 || '%'
                OR lower(btrim(concat_ws(' ', ct.first_name, ct.last_name))) LIKE '%' || $3 || '%'
              ))
        )
      ORDER BY ct.is_active DESC,
               lower(COALESCE(NULLIF(ct.business_name, ''), concat_ws(' ', ct.first_name, ct.last_name)))
      LIMIT 10`,
    [email, phone, nameTerm, excludeContact, excludeCustomer, excludeDealer, role],
  );

  return rows.map((raw) => {
    const row = normalizeContact(raw);
    const rowName = `${row.first_name} ${row.last_name}`.replace(/\s+/g, " ").trim().toLowerCase();
    const rowBusiness = (row.business_name ?? "").trim().toLowerCase();
    const rowEmail = (row.email ?? "").trim().toLowerCase();
    const rowPhone = normalizeContactPhone(row.phone);
    const reasons: string[] = [];
    if (email && email === rowEmail) reasons.push("Email matches");
    if (phone.length >= 7 && phone === rowPhone) reasons.push("Phone matches");
    if (nameTerm && (nameTerm === rowName || nameTerm === rowBusiness)) reasons.push(business && business === rowBusiness ? "Business name matches" : "Name matches");
    else if (nameTerm && (rowName.includes(nameTerm) || rowBusiness.includes(nameTerm))) reasons.push("Similar name or business name");
    return {
      contact_id: row.id,
      contact_number: row.contact_number,
      name: row.name,
      business_name: row.business_name,
      phone: row.phone,
      email: row.email,
      roles: row.roles,
      customer_profile_id: row.customer_profile_id,
      customer_archived_at: row.customer_archived_at ?? null,
      dealer_profile_id: row.dealer_profile_id,
      is_active: row.is_active,
      reasons: reasons.length > 0 ? reasons : ["Possible match"],
    };
  });
}

/** Adds a role to an existing contact. Never creates another contact copy. */
export async function addContactRole(
  contactId: string,
  role: ContactRole,
  userId: string | null,
): Promise<{
  contact: Contact;
  created: boolean;
  customerId: string | null;
  dealerId: string | null;
}> {
  if (!isUuid(contactId)) throw new ApiError(404, "Contact not found.");
  const result = await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      first_name: string;
      last_name: string;
      business_name: string | null;
      phone: string | null;
      email: string | null;
      address_line1: string | null;
      city: string | null;
      state: string | null;
      zip: string | null;
      notes: string | null;
      is_active: boolean;
      dealership_location_id: string | null;
      dealership_location_resolved: string | null;
      merged_into_contact_id: string | null;
      customer_profile_id: string | null;
      dealer_profile_id: string | null;
    }>(
      `SELECT ct.id, ct.first_name, ct.last_name, ct.business_name, ct.phone, ct.email, ct.address_line1,
              ct.city, ct.state, ct.zip, ct.notes, ct.is_active, ct.dealership_location_id,
              COALESCE(l.name, ct.dealership_location) AS dealership_location_resolved,
              ct.merged_into_contact_id,
              (SELECT c.id FROM public.customers c WHERE c.contact_id = ct.id LIMIT 1) AS customer_profile_id,
              (SELECT d.id FROM public.dealers d WHERE d.contact_id = ct.id LIMIT 1) AS dealer_profile_id
         FROM public.contacts ct
         LEFT JOIN public.locations l ON l.id = ct.dealership_location_id
        WHERE ct.id = $1
        FOR UPDATE OF ct`,
      [contactId],
    );
    const contact = rows.rows[0];
    if (!contact || contact.merged_into_contact_id) throw new ApiError(404, "Contact not found.");
    const fullName = contactFullName(contact);

    let customerId = contact.customer_profile_id;
    let dealerId = contact.dealer_profile_id;
    let created = false;

    if (role === "customer") {
      if (!customerId) {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO public.customers
             (first_name, last_name, phone, email, address_line1, city, state, zip, notes,
              dealership_location_id, dealership_location, contact_id, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           RETURNING id`,
          [
            contact.first_name,
            contact.last_name,
            contact.phone,
            contact.email,
            contact.address_line1,
            contact.city,
            contact.state,
            contact.zip,
            contact.notes,
            contact.dealership_location_id,
            contact.dealership_location_resolved,
            contactId,
            userId,
          ],
        );
        customerId = inserted.rows[0].id;
        created = true;
      }
    } else if (!dealerId) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO public.dealers
           (name, contact_name, phone, email, address, city, state, zip, notes,
            dealership_location_id, dealership_location, contact_id, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING id`,
        [
          contact.business_name ?? (fullName || "Dealer"),
          fullName || null,
          contact.phone,
          contact.email,
          contact.address_line1,
          contact.city,
          contact.state,
          contact.zip,
          contact.notes,
          contact.dealership_location_id,
          contact.dealership_location_resolved,
          contactId,
          userId,
        ],
      );
      dealerId = inserted.rows[0].id;
      created = true;
    }

    const insertedRole = await client.query(
      "INSERT INTO public.contact_roles (contact_id, role, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [contactId, role, userId],
    );
    if (created || (insertedRole.rowCount ?? 0) > 0) {
      await logContactActivity(
        {
          contactId,
          actorId: userId,
          activityType: "contact.role_added",
          description:
            role === "customer"
              ? "Customer role added. Existing contact details and history were preserved."
              : "Dealer role added. Existing contact details and history were preserved.",
          metadata: { role, created_profile: created },
        },
        client,
      );
    }
    return { customerId, dealerId, created };
  });
  const contact = await getContact(contactId);
  if (!contact) throw new ApiError(404, "Contact not found.");
  return { contact, ...result };
}

/* ------------------------------------------------------------------ merge */

async function reassignCustomerReferences(
  client: PoolClient,
  sourceCustomerId: string,
  targetCustomerId: string,
  actor: { id: string; name: string },
): Promise<void> {
  await client.query("UPDATE public.vehicles SET customer_id = $2 WHERE customer_id = $1", [sourceCustomerId, targetCustomerId]);
  await client.query("UPDATE public.deals SET customer_id = $2 WHERE customer_id = $1", [sourceCustomerId, targetCustomerId]);
  await client.query(
    `DELETE FROM public.customer_deal_numbers a
      USING public.customer_deal_numbers b
      WHERE a.customer_id = $1 AND b.customer_id = $2
        AND lower(btrim(a.deal_number)) = lower(btrim(b.deal_number))
        AND ((a.dealership_location_id IS NULL AND b.dealership_location_id IS NULL)
          OR a.dealership_location_id = b.dealership_location_id)`,
    [sourceCustomerId, targetCustomerId],
  );
  await client.query("UPDATE public.customer_deal_numbers SET customer_id = $2 WHERE customer_id = $1", [sourceCustomerId, targetCustomerId]);
  await client.query("UPDATE public.expenses SET customer_id = $2 WHERE customer_id = $1", [sourceCustomerId, targetCustomerId]);
  await client.query("UPDATE public.customer_transfers SET customer_id = $2 WHERE customer_id = $1", [sourceCustomerId, targetCustomerId]);
  await client.query("UPDATE public.title_transactions SET customer_id = $2 WHERE customer_id = $1", [sourceCustomerId, targetCustomerId]);
  await client.query("UPDATE public.bmv_workflows SET customer_id = $2 WHERE customer_id = $1", [sourceCustomerId, targetCustomerId]);
  await client.query(
    `DO $$
     BEGIN
       IF to_regclass('public.record_notes') IS NOT NULL THEN
         UPDATE public.record_notes SET record_id = '${targetCustomerId}' WHERE record_type = 'customer' AND record_id = '${sourceCustomerId}';
       END IF;
     END $$;`,
  );
  await client.query("UPDATE public.customer_activities SET customer_id = $2 WHERE customer_id = $1", [sourceCustomerId, targetCustomerId]);
  await client.query(
    `UPDATE public.attachments SET entity_id = $2
      WHERE entity_type = 'customer' AND entity_id = $1`,
    [sourceCustomerId, targetCustomerId],
  );
  await client.query(
    `DO $$
     BEGIN
       IF to_regclass('public.documents') IS NOT NULL THEN
         UPDATE public.documents SET customer_id = '${targetCustomerId}' WHERE customer_id = '${sourceCustomerId}';
       END IF;
     END $$;`,
  );
  // customer_vehicles has a unique (customer_id, vehicle_id) pair.
  await client.query(
    `INSERT INTO public.customer_vehicles (customer_id, vehicle_id, relationship, is_current, start_date, end_date)
     SELECT $2, vehicle_id, relationship, is_current, start_date, end_date
       FROM public.customer_vehicles WHERE customer_id = $1
     ON CONFLICT (customer_id, vehicle_id) DO NOTHING`,
    [sourceCustomerId, targetCustomerId],
  );
  await client.query("DELETE FROM public.customer_vehicles WHERE customer_id = $1", [sourceCustomerId]);
  await client.query(
    `UPDATE public.customers
        SET archived_at = COALESCE(archived_at, now()), archived_by = COALESCE(archived_by, $2::uuid)
      WHERE id = $1`,
    [sourceCustomerId, actor.id],
  );
  await client.query(
    `INSERT INTO public.customer_activities (customer_id, activity_type, description, actor_id, actor_name)
     VALUES ($1, 'customer.merged', $2, $3, $4)`,
    [targetCustomerId, `Duplicate customer profile merged from customer ${sourceCustomerId}. All linked records were preserved.`, actor.id, actor.name],
  );
}

async function reassignDealerReferences(
  client: PoolClient,
  sourceDealerId: string,
  targetDealerId: string,
): Promise<void> {
  await client.query("UPDATE public.title_transactions SET dealer_id = $2 WHERE dealer_id = $1", [sourceDealerId, targetDealerId]);
  await client.query("UPDATE public.expenses SET dealer_id = $2 WHERE dealer_id = $1", [sourceDealerId, targetDealerId]);
  await client.query(
    `UPDATE public.attachments SET entity_id = $2
      WHERE entity_type = 'dealer' AND entity_id = $1`,
    [sourceDealerId, targetDealerId],
  );
  await client.query("UPDATE public.dealers SET deleted_at = COALESCE(deleted_at, now()) WHERE id = $1", [sourceDealerId]);
}

export async function mergeContacts(
  targetContactId: string,
  sourceContactId: string,
  actor: { id: string; name: string; email?: string | null },
  reason?: string | null,
): Promise<Contact> {
  if (!isUuid(targetContactId) || !isUuid(sourceContactId)) throw new ApiError(404, "Contact not found.");
  if (targetContactId === sourceContactId) {
    throw new ApiError(400, "Choose two different contacts to merge.");
  }
  const sourceNumber = await withTransaction(async (client) => {
    const locked = await client.query<{
      id: string;
      contact_number: string;
      merged_into_contact_id: string | null;
      first_name: string;
      last_name: string;
      business_name: string | null;
      phone: string | null;
      email: string | null;
      address_line1: string | null;
      city: string | null;
      state: string | null;
      zip: string | null;
      notes: string | null;
      dealership_location_id: string | null;
    }>(
      `SELECT id, contact_number, merged_into_contact_id, first_name, last_name, business_name,
              phone, email, address_line1, city, state, zip, notes, dealership_location_id
         FROM public.contacts
        WHERE id = ANY($1::uuid[])
        ORDER BY id
        FOR UPDATE`,
      [[targetContactId, sourceContactId]],
    );
    const target = locked.rows.find((row) => row.id === targetContactId);
    const source = locked.rows.find((row) => row.id === sourceContactId);
    if (!target || !source) throw new ApiError(404, "Contact not found.");
    if (target.merged_into_contact_id || source.merged_into_contact_id) {
      throw new ApiError(409, "One of these contacts was already merged.");
    }

    const roles = await client.query<{ contact_id: string; role: ContactRole }>(
      "SELECT contact_id, role FROM public.contact_roles WHERE contact_id = ANY($1::uuid[])",
      [[targetContactId, sourceContactId]],
    );
    const sourceRoles = roles.rows.filter((row) => row.contact_id === sourceContactId).map((row) => row.role);
    const targetRoles = new Set(roles.rows.filter((row) => row.contact_id === targetContactId).map((row) => row.role));

    const targetCustomer = await client.query<{ id: string }>(
      "SELECT id FROM public.customers WHERE contact_id = $1 LIMIT 1 FOR UPDATE",
      [targetContactId],
    );
    const sourceCustomer = await client.query<{ id: string }>(
      "SELECT id FROM public.customers WHERE contact_id = $1 LIMIT 1 FOR UPDATE",
      [sourceContactId],
    );
    const targetDealer = await client.query<{ id: string }>(
      "SELECT id FROM public.dealers WHERE contact_id = $1 LIMIT 1 FOR UPDATE",
      [targetContactId],
    );
    const sourceDealer = await client.query<{ id: string }>(
      "SELECT id FROM public.dealers WHERE contact_id = $1 LIMIT 1 FOR UPDATE",
      [sourceContactId],
    );

    if (sourceCustomer.rows[0]) {
      if (targetCustomer.rows[0]) {
        await reassignCustomerReferences(client, sourceCustomer.rows[0].id, targetCustomer.rows[0].id, actor);
      } else {
        await client.query("UPDATE public.customers SET contact_id = $2 WHERE id = $1", [
          sourceCustomer.rows[0].id,
          targetContactId,
        ]);
      }
      targetRoles.add("customer");
    }
    if (sourceDealer.rows[0]) {
      if (targetDealer.rows[0]) {
        await reassignDealerReferences(client, sourceDealer.rows[0].id, targetDealer.rows[0].id);
      } else {
        await client.query("UPDATE public.dealers SET contact_id = $2 WHERE id = $1", [
          sourceDealer.rows[0].id,
          targetContactId,
        ]);
      }
      targetRoles.add("dealer");
    }
    for (const role of sourceRoles) targetRoles.add(role);

    await client.query("DELETE FROM public.contact_roles WHERE contact_id = $1", [sourceContactId]);
    for (const role of targetRoles) {
      await client.query(
        "INSERT INTO public.contact_roles (contact_id, role, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        [targetContactId, role, actor.id],
      );
    }

    // Fill blank shared fields on the surviving contact from the duplicate.
    await client.query(
      `UPDATE public.contacts
          SET first_name = COALESCE(NULLIF(first_name, ''), $2),
              last_name = COALESCE(NULLIF(last_name, ''), $3),
              business_name = COALESCE(NULLIF(business_name, ''), $4),
              phone = COALESCE(NULLIF(phone, ''), $5),
              email = COALESCE(NULLIF(email, ''), $6),
              address_line1 = COALESCE(NULLIF(address_line1, ''), $7),
              city = COALESCE(NULLIF(city, ''), $8),
              state = COALESCE(state, $9),
              zip = COALESCE(NULLIF(zip, ''), $10),
              notes = COALESCE(NULLIF(notes, ''), $11),
              dealership_location_id = COALESCE(dealership_location_id, $12)
        WHERE id = $1`,
      [
        targetContactId,
        source.first_name,
        source.last_name,
        source.business_name,
        source.phone,
        source.email,
        source.address_line1,
        source.city,
        source.state,
        source.zip,
        source.notes,
        source.dealership_location_id,
      ],
    );
    // Move organization affiliations to the surviving contact without duplicating them.
    await client.query(
      `INSERT INTO public.contact_affiliations
         (contact_id, organization_type, organization_id, organization_name, job_title, role_label, is_primary, notes, created_by, updated_by)
       SELECT $2, organization_type, organization_id, organization_name, job_title, role_label, is_primary, notes, created_by, updated_by
         FROM public.contact_affiliations WHERE contact_id = $1
       ON CONFLICT DO NOTHING`,
      [sourceContactId, targetContactId],
    );
    await client.query("DELETE FROM public.contact_affiliations WHERE contact_id = $1", [sourceContactId]);

    await client.query(
      `UPDATE public.contacts
          SET merged_into_contact_id = $2, is_active = false
        WHERE id = $1`,
      [sourceContactId, targetContactId],
    );

    await client.query(
      `INSERT INTO public.directory_merge_log
         (record_type, source_id, target_id, reason, details, actor_id, actor_name)
       VALUES ('contact', $1, $2, $3, $4::jsonb, $5, $6)`,
      [
        sourceContactId,
        targetContactId,
        reason ?? null,
        JSON.stringify({ source_contact_number: source.contact_number, target_contact_number: target.contact_number }),
        actor.id,
        actor.name,
      ],
    );
    await client.query(
      `INSERT INTO public.contact_activities (contact_id, activity_type, description, actor_id, metadata)
       VALUES ($1, 'contact.merged', $2, $3, $4::jsonb), ($5, 'contact.merged', $6, $3, $4::jsonb)`,
      [
        targetContactId,
        `Merged duplicate contact ${source.contact_number} into this contact. All linked records were preserved.`,
        actor.id,
        JSON.stringify({ source_contact_id: sourceContactId, source_contact_number: source.contact_number, reason: reason ?? null }),
        sourceContactId,
        `This contact was merged into ${target.contact_number}.`,
      ],
    );
    return source.contact_number;
  });

  await recordAuditEvent({
    event_type: "contacts.merged",
    actorId: actor.id,
    actorEmail: actor.email ?? "",
    details: { targetContactId, sourceContactId, sourceContactNumber: sourceNumber, reason: reason ?? null },
  });

  const merged = await getContact(targetContactId);
  if (!merged) throw new ApiError(404, "Contact not found.");
  return merged;
}

export type DuplicatePair = {
  reason: string;
  left: Contact;
  right: Contact;
};

/** Lists possible duplicate contacts for administrator review. Never merges automatically. */
export async function listDuplicatePairs(): Promise<DuplicatePair[]> {
  const rows = await query<{
    reason: string;
    left_id: string;
    right_id: string;
  }>(
    `WITH candidates AS (
       SELECT a.id AS left_id, b.id AS right_id,
              CASE
                WHEN lower(btrim(COALESCE(a.email, ''))) <> ''
                 AND lower(btrim(COALESCE(a.email, ''))) = lower(btrim(COALESCE(b.email, ''))) THEN 'Email matches'
                WHEN length(regexp_replace(COALESCE(a.phone, ''), '\\D', '', 'g')) >= 7
                 AND CASE WHEN length(regexp_replace(COALESCE(a.phone, ''), '\\D', '', 'g')) = 11
                            AND left(regexp_replace(COALESCE(a.phone, ''), '\\D', '', 'g'), 1) = '1'
                          THEN right(regexp_replace(COALESCE(a.phone, ''), '\\D', '', 'g'), 10)
                          ELSE regexp_replace(COALESCE(a.phone, ''), '\\D', '', 'g') END
                   = CASE WHEN length(regexp_replace(COALESCE(b.phone, ''), '\\D', '', 'g')) = 11
                            AND left(regexp_replace(COALESCE(b.phone, ''), '\\D', '', 'g'), 1) = '1'
                          THEN right(regexp_replace(COALESCE(b.phone, ''), '\\D', '', 'g'), 10)
                          ELSE regexp_replace(COALESCE(b.phone, ''), '\\D', '', 'g') END THEN 'Phone matches'
                WHEN COALESCE(NULLIF(btrim(a.business_name), ''), '') <> ''
                 AND lower(btrim(a.business_name)) = lower(btrim(COALESCE(b.business_name, ''))) THEN 'Business name matches'
                ELSE 'Name matches'
              END AS reason
         FROM public.contacts a
         JOIN public.contacts b ON a.id < b.id
        WHERE a.merged_into_contact_id IS NULL AND b.merged_into_contact_id IS NULL
          AND (
            (lower(btrim(COALESCE(a.email, ''))) <> '' AND lower(btrim(COALESCE(a.email, ''))) = lower(btrim(COALESCE(b.email, ''))))
            OR (length(regexp_replace(COALESCE(a.phone, ''), '\\D', '', 'g')) >= 7
                AND regexp_replace(COALESCE(a.phone, ''), '\\D', '', 'g') = regexp_replace(COALESCE(b.phone, ''), '\\D', '', 'g'))
            OR (lower(btrim(COALESCE(a.business_name, ''))) <> '' AND lower(btrim(COALESCE(a.business_name, ''))) = lower(btrim(COALESCE(b.business_name, ''))))
            OR (lower(btrim(concat_ws(' ', a.first_name, a.last_name))) <> ''
                AND lower(btrim(concat_ws(' ', a.first_name, a.last_name))) = lower(btrim(concat_ws(' ', b.first_name, b.last_name))))
          )
        LIMIT 100
     )
     SELECT DISTINCT ON (left_id, right_id) reason, left_id, right_id FROM candidates
      ORDER BY left_id, right_id
      LIMIT 50`,
  );
  if (rows.length === 0) return [];
  const ids = Array.from(new Set(rows.flatMap((row) => [row.left_id, row.right_id])));
  const contacts = await query<Contact>(`${CONTACT_SELECT} WHERE ct.id = ANY($1::uuid[])`, [ids]);
  const byId = new Map(contacts.map((raw) => [raw.id, normalizeContact(raw)]));
  const pairs: DuplicatePair[] = [];
  for (const row of rows) {
    const left = byId.get(row.left_id);
    const right = byId.get(row.right_id);
    if (left && right) pairs.push({ reason: row.reason, left, right });
  }
  return pairs;
}

export type DealerProfile = {
  dealer: {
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
    mailing_address_line1: string | null;
    mailing_city: string | null;
    mailing_state: string | null;
    mailing_zip: string | null;
    license_state: string | null;
    license_expiration: string | null;
    dealership_location_id: string | null;
    dealership_location: string | null;
    contact_id: string | null;
    created_at: string;
    updated_at: string;
  };
  contact: Contact | null;
  roles: ContactRole[];
  customer_profile_id: string | null;
  handoffs: Array<{
    id: string;
    vehicle_id: string;
    vin: string;
    vehicle_label: string;
    transaction_type: string;
    transaction_date: string;
    notes: string | null;
    vehicle_status: string;
    dealership_location: string | null;
  }>;
  vehicles: Array<{
    id: string;
    vin: string;
    vehicle_label: string;
    status: string;
    deal_number: string | null;
    last_transaction_date: string;
    transaction_count: number;
  }>;
  wholesale: Array<{
    id: string;
    vehicle_id: string;
    vin: string;
    vehicle_label: string;
    transaction_date: string;
    notes: string | null;
  }>;
  documents: Attachment[];
  activities: ContactActivity[];
};

export async function getDealerProfile(dealerId: string): Promise<DealerProfile | null> {
  if (!isUuid(dealerId)) return null;
  const dealers = await query<DealerProfile["dealer"]>(
    `SELECT d.id, d.name, d.dba_name, d.contact_name, d.phone, d.email, d.address, d.city, d.state, d.zip, d.notes,
            d.license_number, d.license_number AS dealer_number, d.fi_number, d.vendor_number,
            d.license_state, d.license_expiration::text AS license_expiration,
            d.dealership_location_id, COALESCE(l.name, d.dealership_location) AS dealership_location,
            d.contact_id, d.mailing_address_line1, d.mailing_city, d.mailing_state, d.mailing_zip,
            d.created_at, d.updated_at
       FROM public.dealers d
       LEFT JOIN public.locations l ON l.id = d.dealership_location_id
      WHERE d.id = $1 AND d.deleted_at IS NULL
      LIMIT 1`,
    [dealerId],
  );
  const dealer = dealers[0];
  if (!dealer) return null;

  const [contact, handoffs, vehicles, documents] = await Promise.all([
    dealer.contact_id ? getContact(dealer.contact_id) : Promise.resolve(null),
    query<DealerProfile["handoffs"][number]>(
      `SELECT t.id, t.vehicle_id, v.vin,
              concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
              t.transaction_type, t.transaction_date::text AS transaction_date, t.notes,
              v.status AS vehicle_status,
              COALESCE(l.name, v.dealership_location) AS dealership_location
         FROM public.title_transactions t
         JOIN public.vehicles v ON v.id = t.vehicle_id AND v.deleted_at IS NULL
         LEFT JOIN public.locations l ON l.id = COALESCE(t.dealership_location_id, v.dealership_location_id)
        WHERE t.dealer_id = $1 AND t.deleted_at IS NULL
        ORDER BY t.transaction_date DESC, t.created_at DESC
        LIMIT 200`,
      [dealerId],
    ),
    query<DealerProfile["vehicles"][number]>(
      `SELECT v.id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
              v.status, v.deal_number,
              MAX(t.transaction_date)::text AS last_transaction_date,
              COUNT(*)::int AS transaction_count
         FROM public.title_transactions t
         JOIN public.vehicles v ON v.id = t.vehicle_id AND v.deleted_at IS NULL
        WHERE t.dealer_id = $1 AND t.deleted_at IS NULL
        GROUP BY v.id, v.vin, v.year, v.make, v.model, v.status, v.deal_number
        ORDER BY MAX(t.transaction_date) DESC`,
      [dealerId],
    ),
    listAttachmentsForDealer(dealerId),
  ]);

  const wholesale = handoffs
    .filter((row) => row.vehicle_status === "wholesale")
    .map((row) => ({
      id: row.id,
      vehicle_id: row.vehicle_id,
      vin: row.vin,
      vehicle_label: row.vehicle_label,
      transaction_date: row.transaction_date,
      notes: row.notes,
    }));

  const activities = dealer.contact_id ? await listContactActivities(dealer.contact_id) : [];
  if (activities.length === 0) {
    activities.push({
      id: `created-${dealer.id}`,
      contact_id: dealer.contact_id ?? "",
      activity_type: "dealer.created",
      description: "Dealer record created.",
      actor_id: null,
      actor_name: null,
      metadata: null,
      created_at: dealer.created_at,
    });
  }

  return {
    dealer,
    contact,
    roles: contact?.roles ?? ["dealer"],
    customer_profile_id: contact?.customer_profile_id ?? null,
    handoffs,
    vehicles,
    wholesale,
    documents,
    activities,
  };
}
