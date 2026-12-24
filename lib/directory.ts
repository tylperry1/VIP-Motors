import { ApiError } from "./api";
import {
  listAttachments,
  listAttachmentsForDealer,
  type Attachment,
} from "./attachments";
import {
  getBmvLocationUsage,
  type BmvLocation,
  type BmvLocationUsage,
} from "./bmv-locations";
import {
  getContact,
  listContactActivities,
  listDuplicatePairs,
  getDealerProfile,
  type Contact,
  type ContactActivity,
  type DealerProfile,
} from "./contacts";
import {
  getCustomerProfile,
  type CustomerProfile,
} from "./customers";
import { query, withTransaction } from "./db";
import type { Location } from "./locations";
import {
  locationScopeClause,
  type LocationScope,
} from "./location-filter";
import { isUuid, optionalText, text } from "./validation";

export type DirectoryRecordType = "customer" | "contact" | "dealer" | "bmv_office" | "location";

export type DirectoryRecord = {
  record_type: DirectoryRecordType;
  id: string;
  title: string;
  reference: string;
  subtitle: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  dealership_location_id: string | null;
  dealership_location: string | null;
  is_active: boolean;
  updated_at: string;
  roles: string[];
  organization_names: string;
  href: string;
};

export type DirectoryFilters = {
  search?: string;
  type?: string;
  state?: string;
  dealership?: string;
  active?: string;
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
};

export const DIRECTORY_TYPES: DirectoryRecordType[] = ["customer", "contact", "dealer", "bmv_office", "location"];

export const DIRECTORY_TYPE_LABELS: Record<DirectoryRecordType, string> = {
  customer: "Customer",
  contact: "Contact",
  dealer: "Dealer",
  bmv_office: "BMV Office",
  location: "Location",
};

export function directoryHref(type: DirectoryRecordType, id: string): string {
  switch (type) {
    case "customer":
      return `/directory/customers/${id}`;
    case "contact":
      return `/directory/contacts/${id}`;
    case "dealer":
      return `/directory/dealers/${id}`;
    case "bmv_office":
      return `/directory/bmv-offices/${id}`;
    case "location":
      return `/directory/locations/${id}`;
  }
}

type BaseRow = {
  record_type: DirectoryRecordType;
  id: string;
  title: string;
  reference: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  dealership_location_id: string | null;
  dealership_location: string | null;
  is_active: boolean;
  updated_at: string;
  roles: string[] | null;
  organization_names: string | null;
  has_profile: boolean;
  total_count?: number;
};

const DIRECTORY_BASE = `
  SELECT 'customer'::text AS record_type, c.id,
         COALESCE(NULLIF(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.customer_number, 'Customer') AS title,
         c.customer_number AS reference, c.phone, c.email, c.address_line1 AS address,
         c.city, c.state, c.zip, c.dealership_location_id,
         COALESCE(l.name, c.dealership_location) AS dealership_location,
         (c.archived_at IS NULL) AS is_active, c.updated_at,
         ARRAY['customer']::text[] AS roles, ''::text AS organization_names, false AS has_profile
    FROM public.customers c
    LEFT JOIN public.locations l ON l.id = c.dealership_location_id
  UNION ALL
  SELECT 'dealer'::text AS record_type, d.id,
         d.name AS title, COALESCE(d.license_number, '') AS reference,
         d.phone, d.email, d.address, d.city, d.state, d.zip, d.dealership_location_id,
         COALESCE(l.name, d.dealership_location) AS dealership_location,
         true AS is_active, d.updated_at,
         ARRAY['dealer']::text[] AS roles,
         COALESCE(d.dba_name, '') || ' ' || COALESCE(d.license_number, '') || ' ' || COALESCE(d.license_state, '') AS organization_names,
         false AS has_profile
    FROM public.dealers d
    LEFT JOIN public.locations l ON l.id = d.dealership_location_id
   WHERE d.deleted_at IS NULL
  UNION ALL
  SELECT 'contact'::text AS record_type, ct.id,
         COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number, 'Contact') AS title,
         ct.contact_number AS reference, ct.phone, ct.email, ct.address_line1 AS address,
         ct.city, ct.state, ct.zip, ct.dealership_location_id,
         COALESCE(l.name, ct.dealership_location) AS dealership_location,
         ct.is_active, ct.updated_at,
         COALESCE((SELECT array_agg(cr.role::text ORDER BY cr.role) FROM public.contact_roles cr WHERE cr.contact_id = ct.id), ARRAY[]::text[]) AS roles,
         COALESCE((
           SELECT string_agg(COALESCE(d.name, b.name, loc.name, ca.organization_name, ''), ' | ')
             FROM public.contact_affiliations ca
             LEFT JOIN public.dealers d ON ca.organization_type = 'dealer' AND d.id = ca.organization_id AND d.deleted_at IS NULL
             LEFT JOIN public.bmv_locations b ON ca.organization_type = 'bmv_office' AND b.id = ca.organization_id
             LEFT JOIN public.locations loc ON ca.organization_type = 'location' AND loc.id = ca.organization_id
            WHERE ca.contact_id = ct.id
         ), '') || ' ' || COALESCE(ct.job_title, '') AS organization_names,
         (EXISTS (SELECT 1 FROM public.customers c2 WHERE c2.contact_id = ct.id)
          OR EXISTS (SELECT 1 FROM public.dealers d2 WHERE d2.contact_id = ct.id AND d2.deleted_at IS NULL)) AS has_profile
    FROM public.contacts ct
    LEFT JOIN public.locations l ON l.id = ct.dealership_location_id
   WHERE ct.merged_into_contact_id IS NULL
  UNION ALL
  SELECT 'bmv_office'::text AS record_type, b.id,
         b.name AS title, COALESCE(b.branch_identifier, '') AS reference,
         b.phone, b.email, b.street_address AS address, b.city, b.state, b.zip,
         NULL::uuid AS dealership_location_id, NULL::text AS dealership_location,
         b.active, b.updated_at, ARRAY['bmv_office']::text[] AS roles,
         COALESCE(b.branch_identifier, '') || ' ' || COALESCE(b.website, '') || ' ' || COALESCE(b.office_hours, '') AS organization_names,
         false AS has_profile
    FROM public.bmv_locations b
  UNION ALL
  SELECT 'location'::text AS record_type, l.id,
         l.name AS title, ''::text AS reference, NULL::text AS phone, NULL::text AS email,
         NULL::text AS address, NULL::text AS city, NULL::text AS state, NULL::text AS zip,
         l.id AS dealership_location_id, l.name AS dealership_location,
         l.active, l.updated_at, ARRAY['location']::text[] AS roles, ''::text AS organization_names,
         false AS has_profile
    FROM public.locations l
`;

export async function listDirectoryRecords(
  filters: DirectoryFilters,
  options: { allowedTypes?: DirectoryRecordType[]; locationScope?: LocationScope } = {},
): Promise<{ records: DirectoryRecord[]; total: number; page: number; pageSize: number; totalPages: number }> {
  const allowedTypes = options.allowedTypes && options.allowedTypes.length > 0 ? options.allowedTypes : DIRECTORY_TYPES;
  const search = (filters.search ?? "").trim().slice(0, 100);
  const type = DIRECTORY_TYPES.includes(filters.type as DirectoryRecordType) ? (filters.type as DirectoryRecordType) : "";
  if (type && !allowedTypes.includes(type)) {
    return { records: [], total: 0, page: 1, pageSize: 25, totalPages: 0 };
  }
  let state = (filters.state ?? "").trim().toUpperCase();
  if (state.length !== 2) state = "";
  const dealership = (filters.dealership ?? "").trim().slice(0, 200);
  const active = ["active", "inactive", "all"].includes(filters.active ?? "") ? (filters.active as string) : "active";
  const page = Math.max(1, Math.trunc(Number(filters.page ?? 1)) || 1);
  const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(filters.pageSize ?? 25)) || 25));
  const offset = (page - 1) * pageSize;

  const sortMap: Record<string, string> = {
    name: "lower(title) ASC, record_type ASC",
    updated: "updated_at DESC, lower(title) ASC",
    type: "record_type ASC, lower(title) ASC",
    state: "COALESCE(state, '') ASC, lower(title) ASC",
    status: "is_active DESC, lower(title) ASC",
  };
  const sortKey = Object.prototype.hasOwnProperty.call(sortMap, filters.sort ?? "") ? filters.sort! : "name";
  let orderBy = sortMap[sortKey];
  if (sortKey === "name" && filters.dir === "desc") orderBy = "lower(title) DESC, record_type ASC";

  const params: unknown[] = [
    search ? `%${search}%` : "",
    type,
    state,
    dealership,
    active,
    allowedTypes,
  ];
  let scopeClause = "TRUE";
  if (options.locationScope && options.locationScope.mode !== "all") {
    const scope = locationScopeClause("base.dealership_location_id", options.locationScope, params.length + 1);
    params.push(...scope.params);
    scopeClause = `(base.record_type = 'bmv_office' OR ${scope.sql})`;
  }
  params.push(pageSize, offset);

  const rows = await query<BaseRow>(
    `WITH base AS (${DIRECTORY_BASE})
     SELECT base.*, COUNT(*) OVER()::int AS total_count
       FROM base
      WHERE ($2 = '' OR base.record_type = $2)
        AND base.record_type = ANY($6::text[])
        AND ($1 = '' OR base.title ILIKE $1 OR COALESCE(base.reference, '') ILIKE $1
             OR COALESCE(base.phone, '') ILIKE $1 OR COALESCE(base.email, '') ILIKE $1
             OR COALESCE(base.address, '') ILIKE $1 OR COALESCE(base.city, '') ILIKE $1
             OR COALESCE(base.state, '') ILIKE $1 OR COALESCE(base.zip, '') ILIKE $1
             OR COALESCE(base.organization_names, '') ILIKE $1)
        AND ($3 = '' OR upper(COALESCE(base.state, '')) = $3)
        AND ($4 = '' OR base.dealership_location_id::text = $4 OR lower(COALESCE(base.dealership_location, '')) = lower($4))
        AND ($5 = 'all' OR ($5 = 'active' AND base.is_active) OR ($5 = 'inactive' AND NOT base.is_active))
        AND ($2 <> '' OR base.record_type <> 'contact' OR NOT base.has_profile)
        AND ${scopeClause}
      ORDER BY ${orderBy}
      LIMIT $7 OFFSET $8`,
    params,
  );
  const total = Number(rows[0]?.total_count ?? 0);
  const records: DirectoryRecord[] = rows.map((row) => ({
    record_type: row.record_type,
    id: row.id,
    title: row.title,
    reference: row.reference ?? "",
    subtitle: [row.reference, row.phone, row.email, row.city, row.state].filter(Boolean).join(" · "),
    phone: row.phone,
    email: row.email,
    address: row.address,
    city: row.city,
    state: row.state,
    zip: row.zip,
    dealership_location_id: row.dealership_location_id,
    dealership_location: row.dealership_location,
    is_active: row.is_active,
    updated_at: row.updated_at,
    roles: Array.isArray(row.roles) ? row.roles : [],
    organization_names: row.organization_names ?? "",
    href: directoryHref(row.record_type, row.id),
  }));
  return { records, total, page, pageSize, totalPages: total === 0 ? 0 : Math.ceil(total / pageSize) };
}

// ------------------------------------------------------------------ affiliations

export type ContactAffiliation = {
  id: string;
  contact_id: string;
  organization_type: "dealer" | "bmv_office" | "location" | "other";
  organization_id: string | null;
  organization_name: string | null;
  job_title: string | null;
  role_label: string | null;
  is_primary: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
  dealer_id?: string | null;
  bmv_office_id?: string | null;
  location_id?: string | null;
};

const AFFILIATION_SELECT = `
  SELECT ca.*, COALESCE(d.name, b.name, loc.name, ca.organization_name) AS resolved_name,
         d.id AS dealer_id, b.id AS bmv_office_id, loc.id AS location_id
    FROM public.contact_affiliations ca
    LEFT JOIN public.dealers d ON ca.organization_type = 'dealer' AND d.id = ca.organization_id AND d.deleted_at IS NULL
    LEFT JOIN public.bmv_locations b ON ca.organization_type = 'bmv_office' AND b.id = ca.organization_id
    LEFT JOIN public.locations loc ON ca.organization_type = 'location' AND loc.id = ca.organization_id
`;

export async function addContactAffiliation(
  contactId: string,
  body: Record<string, unknown>,
  userId: string | null,
): Promise<ContactAffiliation> {
  if (!isUuid(contactId)) throw new ApiError(404, "Contact not found.");
  const organizationType = text(body.organization_type ?? body.organizationType);
  if (!["dealer", "bmv_office", "location", "other"].includes(organizationType)) {
    throw new ApiError(400, "Select a valid organization type.", {
      organization_type: "Select dealer, BMV office, location or other organization.",
    });
  }
  const organizationId = optionalText(body.organization_id ?? body.organizationId);
  const organizationNameInput = optionalText(body.organization_name ?? body.organizationName);
  const jobTitle = optionalText(body.job_title ?? body.jobTitle);
  const roleLabel = optionalText(body.role_label ?? body.roleLabel);
  const notes = optionalText(body.notes);
  if (jobTitle && jobTitle.length > 120) throw new ApiError(400, "Job title must be 120 characters or fewer.");
  if (roleLabel && roleLabel.length > 120) throw new ApiError(400, "Role label must be 120 characters or fewer.");
  if (notes && notes.length > 2000) throw new ApiError(400, "Notes must be 2000 characters or fewer.");
  const isPrimary = body.is_primary === true || body.is_primary === "true";

  return withTransaction(async (client) => {
    const contact = await client.query<{ id: string }>(
      "SELECT id FROM public.contacts WHERE id = $1 AND merged_into_contact_id IS NULL LIMIT 1",
      [contactId],
    );
    if (!contact.rows[0]) throw new ApiError(404, "Contact not found.");

    let organizationName: string | null = organizationNameInput;
    if (organizationType === "dealer") {
      if (!organizationId || !isUuid(organizationId)) {
        throw new ApiError(400, "Select a dealer organization.", { organization_id: "Select a dealer." });
      }
      const found = await client.query<{ id: string; name: string }>(
        "SELECT id, name FROM public.dealers WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
        [organizationId],
      );
      if (!found.rows[0]) throw new ApiError(404, "Dealer not found.");
      organizationName = found.rows[0].name;
    } else if (organizationType === "bmv_office") {
      if (!organizationId || !isUuid(organizationId)) {
        throw new ApiError(400, "Select a BMV office.", { organization_id: "Select a BMV office." });
      }
      const found = await client.query<{ id: string; name: string }>(
        "SELECT id, name FROM public.bmv_locations WHERE id = $1 LIMIT 1",
        [organizationId],
      );
      if (!found.rows[0]) throw new ApiError(404, "BMV office not found.");
      organizationName = found.rows[0].name;
    } else if (organizationType === "location") {
      if (!organizationId || !isUuid(organizationId)) {
        throw new ApiError(400, "Select a location.", { organization_id: "Select a location." });
      }
      const found = await client.query<{ id: string; name: string }>(
        "SELECT id, name FROM public.locations WHERE id = $1 LIMIT 1",
        [organizationId],
      );
      if (!found.rows[0]) throw new ApiError(404, "Location not found.");
      organizationName = found.rows[0].name;
    } else if (!organizationName) {
      throw new ApiError(400, "Enter the organization name.", { organization_name: "Organization name is required." });
    }
    if (organizationName && organizationName.length > 200) {
      throw new ApiError(400, "Organization name must be 200 characters or fewer.");
    }

    if (isPrimary && organizationId) {
      await client.query(
        `UPDATE public.contact_affiliations
            SET is_primary = false
          WHERE organization_type = $1 AND organization_id = $2 AND is_primary = true`,
        [organizationType, organizationId],
      );
    }

    const existing = await client.query<ContactAffiliation>(
      `SELECT * FROM public.contact_affiliations
        WHERE contact_id = $1 AND organization_type = $2
          AND ((organization_id IS NOT NULL AND organization_id = $3::uuid)
               OR (organization_type = 'other' AND lower(COALESCE(organization_name, '')) = lower($4)))
        ORDER BY created_at
        LIMIT 1
        FOR UPDATE`,
      [contactId, organizationType, organizationId || null, organizationName ?? ""],
    );
    let saved: ContactAffiliation;
    if (existing.rows[0]) {
      const updated = await client.query<ContactAffiliation>(
        `UPDATE public.contact_affiliations
            SET organization_name = $2, job_title = $3, role_label = $4, is_primary = $5,
                notes = $6, updated_by = $7, updated_at = now()
          WHERE id = $1
          RETURNING *`,
        [existing.rows[0].id, organizationName, jobTitle, roleLabel, isPrimary, notes, userId],
      );
      saved = updated.rows[0];
    } else {
      const inserted = await client.query<ContactAffiliation>(
        `INSERT INTO public.contact_affiliations
           (contact_id, organization_type, organization_id, organization_name, job_title, role_label, is_primary, notes, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)
         RETURNING *`,
        [contactId, organizationType, organizationId || null, organizationName, jobTitle, roleLabel, isPrimary, notes, userId],
      );
      saved = inserted.rows[0];
    }

    if (isPrimary && organizationType === "dealer" && organizationId) {
      await client.query(
        "UPDATE public.dealers SET contact_id = $2 WHERE id = $1 AND deleted_at IS NULL",
        [organizationId, contactId],
      );
    }

    await client.query(
      `INSERT INTO public.contact_activities (contact_id, activity_type, description, actor_id, metadata)
       VALUES ($1, 'contact.affiliation_added', $2, $3, $4::jsonb)`,
      [
        contactId,
        `Affiliation saved: ${organizationName}${jobTitle ? ` (${jobTitle})` : ""}.`,
        userId,
        JSON.stringify({ organization_type: organizationType, organization_id: organizationId, organization_name: organizationName }),
      ],
    );
    return saved;
  });
}

export async function removeContactAffiliation(affiliationId: string, userId: string | null): Promise<void> {
  if (!isUuid(affiliationId)) throw new ApiError(404, "Affiliation not found.");
  await withTransaction(async (client) => {
    const rows = await client.query<ContactAffiliation>(
      "SELECT * FROM public.contact_affiliations WHERE id = $1 FOR UPDATE",
      [affiliationId],
    );
    const affiliation = rows.rows[0];
    if (!affiliation) throw new ApiError(404, "Affiliation not found.");
    if (affiliation.organization_type === "dealer" && affiliation.organization_id) {
      const dealer = await client.query<{ contact_id: string | null }>(
        "SELECT contact_id FROM public.dealers WHERE id = $1 LIMIT 1",
        [affiliation.organization_id],
      );
      if (dealer.rows[0]?.contact_id === affiliation.contact_id) {
        throw new ApiError(
          409,
          "This is the dealer's primary contact. Set another primary contact before removing this affiliation.",
        );
      }
    }
    await client.query("DELETE FROM public.contact_affiliations WHERE id = $1", [affiliationId]);
    await client.query(
      `INSERT INTO public.contact_activities (contact_id, activity_type, description, actor_id, metadata)
       VALUES ($1, 'contact.affiliation_removed', $2, $3, $4::jsonb)`,
      [
        affiliation.contact_id,
        `Affiliation removed: ${affiliation.organization_name ?? "organization"}.`,
        userId,
        JSON.stringify({ affiliation_id: affiliationId, organization_type: affiliation.organization_type }),
      ],
    );
  });
}

export async function listContactOptions(): Promise<Array<{
  id: string;
  contact_number: string;
  name: string;
  phone: string | null;
  email: string | null;
}>> {
  return query(
    `SELECT ct.id, ct.contact_number,
            COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number) AS name,
            ct.phone, ct.email
       FROM public.contacts ct
      WHERE ct.merged_into_contact_id IS NULL AND ct.is_active = true
      ORDER BY lower(COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number))
      LIMIT 1000`,
  );
}

export async function listAffiliationOptions(): Promise<{
  dealers: Array<{ id: string; name: string }>;
  bmv_offices: Array<{ id: string; name: string; state: string | null }>;
}> {
  const [dealers, offices] = await Promise.all([
    query<{ id: string; name: string }>(
      "SELECT id, name FROM public.dealers WHERE deleted_at IS NULL ORDER BY lower(name) LIMIT 500",
    ),
    query<{ id: string; name: string; state: string | null }>(
      "SELECT id, name, state FROM public.bmv_locations WHERE active = true ORDER BY upper(COALESCE(state, '')), lower(name) LIMIT 500",
    ),
  ]);
  return { dealers, bmv_offices: offices };
}

// ------------------------------------------------------------------ dealer locations

export type DealerLocationLink = {
  id: string;
  name: string;
  active: boolean;
  is_primary: boolean;
  label: string | null;
};

export async function addDealerLocation(
  dealerId: string,
  body: Record<string, unknown>,
  userId: string | null,
): Promise<DealerLocationLink> {
  if (!isUuid(dealerId)) throw new ApiError(404, "Dealer not found.");
  const locationId = optionalText(body.location_id ?? body.locationId);
  if (!locationId || !isUuid(locationId)) throw new ApiError(400, "Select a dealership location.");
  const label = optionalText(body.label);
  const isPrimary = body.is_primary === true || body.is_primary === "true";
  return withTransaction(async (client) => {
    const dealer = await client.query<{ id: string; name: string; contact_id: string | null }>(
      "SELECT id, name, contact_id FROM public.dealers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [dealerId],
    );
    if (!dealer.rows[0]) throw new ApiError(404, "Dealer not found.");
    const location = await client.query<{ id: string; name: string; active: boolean }>(
      "SELECT id, name, active FROM public.locations WHERE id = $1 LIMIT 1",
      [locationId],
    );
    if (!location.rows[0]) throw new ApiError(404, "Location not found.");
    if (isPrimary) {
      await client.query("UPDATE public.dealer_locations SET is_primary = false WHERE dealer_id = $1", [dealerId]);
      await client.query(
        "UPDATE public.dealers SET dealership_location_id = $2, dealership_location = $3 WHERE id = $1",
        [dealerId, location.rows[0].id, location.rows[0].name],
      );
    }
    await client.query(
      `INSERT INTO public.dealer_locations (dealer_id, location_id, is_primary, label, created_by)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (dealer_id, location_id)
       DO UPDATE SET is_primary = EXCLUDED.is_primary, label = EXCLUDED.label`,
      [dealerId, locationId, isPrimary, label, userId],
    );
    if (dealer.rows[0].contact_id) {
      await client.query(
        `INSERT INTO public.contact_activities (contact_id, activity_type, description, actor_id, metadata)
         VALUES ($1, 'dealer.location_added', $2, $3, $4::jsonb)`,
        [
          dealer.rows[0].contact_id,
          `Dealership location linked: ${location.rows[0].name}.`,
          userId,
          JSON.stringify({ dealer_id: dealerId, location_id: locationId, is_primary: isPrimary }),
        ],
      );
    }
    return {
      id: location.rows[0].id,
      name: location.rows[0].name,
      active: location.rows[0].active,
      is_primary: isPrimary,
      label,
    };
  });
}

export async function removeDealerLocation(dealerId: string, locationId: string, userId: string | null): Promise<void> {
  if (!isUuid(dealerId) || !isUuid(locationId)) throw new ApiError(404, "Dealer location not found.");
  await withTransaction(async (client) => {
    const dealer = await client.query<{ id: string; dealership_location_id: string | null; contact_id: string | null }>(
      "SELECT id, dealership_location_id, contact_id FROM public.dealers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [dealerId],
    );
    if (!dealer.rows[0]) throw new ApiError(404, "Dealer not found.");
    if (dealer.rows[0].dealership_location_id === locationId) {
      throw new ApiError(409, "Set another primary location before removing this dealership location.");
    }
    await client.query("DELETE FROM public.dealer_locations WHERE dealer_id = $1 AND location_id = $2", [dealerId, locationId]);
    if (dealer.rows[0].contact_id) {
      await client.query(
        `INSERT INTO public.contact_activities (contact_id, activity_type, description, actor_id, metadata)
         VALUES ($1, 'dealer.location_removed', 'Dealership location link removed.', $2, $3::jsonb)`,
        [dealer.rows[0].contact_id, userId, JSON.stringify({ dealer_id: dealerId, location_id: locationId })],
      );
    }
  });
}

// ------------------------------------------------------------------ profiles

export type DirectoryContactProfile = {
  contact: Contact;
  activities: ContactActivity[];
  affiliations: ContactAffiliation[];
  documents: Attachment[];
  mergeLog: DirectoryMergeLog[];
};

export type DirectoryMergeLog = {
  id: string;
  record_type: string;
  source_id: string;
  target_id: string;
  reason: string | null;
  details: Record<string, unknown>;
  actor_id: string | null;
  actor_name: string | null;
  created_at: string;
};

export async function listDirectoryMergeLogs(limit = 100): Promise<DirectoryMergeLog[]> {
  return query<DirectoryMergeLog>(
    `SELECT * FROM public.directory_merge_log ORDER BY created_at DESC LIMIT $1`,
    [Math.min(500, Math.max(1, limit))],
  );
}

export async function getDirectoryContactProfile(id: string, options: { locationScope?: LocationScope } = {}): Promise<DirectoryContactProfile | null> {
  const contact = await getContact(id);
  if (!contact) return null;
  if (options.locationScope && options.locationScope.mode !== "all") {
    const scope = locationScopeClause("dealership_location_id", options.locationScope, 2);
    const allowed = await query<{ id: string }>(
      `SELECT id FROM public.contacts WHERE id = $1 AND ${scope.sql} LIMIT 1`,
      [id, ...scope.params],
    );
    if (!allowed[0]) return null;
  }
  const [activities, affiliations, documents, mergeLog] = await Promise.all([
    listContactActivities(id),
    query<ContactAffiliation>(
      `${AFFILIATION_SELECT} WHERE ca.contact_id = $1 ORDER BY ca.is_primary DESC, lower(COALESCE(d.name, b.name, loc.name, ca.organization_name, ''))`,
      [id],
    ),
    listAttachments("contact", id),
    query<DirectoryMergeLog>(
      `SELECT * FROM public.directory_merge_log
        WHERE record_type = 'contact' AND (source_id = $1 OR target_id = $1)
        ORDER BY created_at DESC LIMIT 50`,
      [id],
    ),
  ]);
  return { contact, activities, affiliations, documents, mergeLog };
}

export type DirectoryDealerProfile = DealerProfile & {
  dealer: DealerProfile["dealer"] & {
    dba_name: string | null;
    mailing_address_line1: string | null;
    mailing_city: string | null;
    mailing_state: string | null;
    mailing_zip: string | null;
  };
  locations: DealerLocationLink[];
  contacts: Array<{
    affiliation_id: string | null;
    contact_id: string;
    contact_number: string;
    name: string;
    phone: string | null;
    email: string | null;
    job_title: string | null;
    role_label: string | null;
    is_primary: boolean;
    is_active: boolean;
  }>;
  deals: Array<{
    id: string;
    deal_number: string;
    deal_date: string | null;
    vehicle_id: string | null;
    vin: string | null;
    vehicle_label: string | null;
  }>;
  mergeLog: DirectoryMergeLog[];
};

export async function getDirectoryDealerProfile(id: string): Promise<DirectoryDealerProfile | null> {
  const base = await getDealerProfile(id);
  if (!base) return null;
  if (!isUuid(id)) return null;
  const [extra, locationRows, affiliationRows, dealRows, mergeLog] = await Promise.all([
    query<{
      dba_name: string | null;
      mailing_address_line1: string | null;
      mailing_city: string | null;
      mailing_state: string | null;
      mailing_zip: string | null;
    }>(
      `SELECT dba_name, mailing_address_line1, mailing_city, mailing_state, mailing_zip
         FROM public.dealers WHERE id = $1 LIMIT 1`,
      [id],
    ),
    query<DealerLocationLink>(
      `SELECT l.id, l.name, l.active, COALESCE(dl.is_primary, false) AS is_primary, dl.label
         FROM public.dealer_locations dl
         JOIN public.locations l ON l.id = dl.location_id
        WHERE dl.dealer_id = $1
        ORDER BY COALESCE(dl.is_primary, false) DESC, lower(l.name)`,
      [id],
    ),
    query<{
      affiliation_id: string;
      contact_id: string;
      contact_number: string;
      name: string;
      phone: string | null;
      email: string | null;
      job_title: string | null;
      role_label: string | null;
      is_primary: boolean;
      is_active: boolean;
    }>(
      `SELECT ca.id AS affiliation_id, ct.id AS contact_id, ct.contact_number,
              COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number) AS name,
              ct.phone, ct.email, COALESCE(ca.job_title, ct.job_title) AS job_title,
              ca.role_label, ca.is_primary, ct.is_active
         FROM public.contact_affiliations ca
         JOIN public.contacts ct ON ct.id = ca.contact_id AND ct.merged_into_contact_id IS NULL
        WHERE ca.organization_type = 'dealer' AND ca.organization_id = $1
        ORDER BY ca.is_primary DESC, lower(COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number))`,
      [id],
    ),
    query<DirectoryDealerProfile["deals"][number]>(
      `SELECT DISTINCT d.id, d.deal_number, d.deal_date::text AS deal_date, d.vehicle_id,
              v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label
         FROM public.deals d
         JOIN public.vehicles v ON v.id = d.vehicle_id AND v.deleted_at IS NULL
         JOIN public.title_transactions t ON t.vehicle_id = v.id AND t.deleted_at IS NULL
        WHERE t.dealer_id = $1
        ORDER BY deal_date DESC NULLS LAST, deal_number`,
      [id],
    ),
    query<DirectoryMergeLog>(
      `SELECT * FROM public.directory_merge_log
        WHERE record_type IN ('dealer', 'contact')
          AND (source_id = $1 OR target_id = $1 OR source_id = $2 OR target_id = $2)
        ORDER BY created_at DESC LIMIT 50`,
      [id, base.dealer.contact_id],
    ),
  ]);

  // Ensure the primary dealership location is listed even for dealers created before the join table existed.
  let locations = locationRows;
  if (base.dealer.dealership_location_id && !locations.some((item) => item.id === base.dealer.dealership_location_id)) {
    const primary = await query<{ id: string; name: string; active: boolean }>(
      "SELECT id, name, active FROM public.locations WHERE id = $1 LIMIT 1",
      [base.dealer.dealership_location_id],
    );
    if (primary[0]) {
      locations = [
        { ...primary[0], is_primary: true, label: null },
        ...locations,
      ];
    }
  }

  let contacts: DirectoryDealerProfile["contacts"] = affiliationRows;
  if (base.dealer.contact_id && !contacts.some((item) => item.contact_id === base.dealer.contact_id) && base.contact) {
    contacts = [
      {
        affiliation_id: null,
        contact_id: base.contact.id,
        contact_number: base.contact.contact_number,
        name: base.contact.name,
        phone: base.contact.phone,
        email: base.contact.email,
        job_title: base.contact.job_title,
        role_label: "Primary contact",
        is_primary: true,
        is_active: base.contact.is_active,
      },
      ...contacts,
    ];
  }

  return {
    ...base,
    dealer: { ...base.dealer, ...(extra[0] ?? {
      dba_name: null,
      mailing_address_line1: null,
      mailing_city: null,
      mailing_state: null,
      mailing_zip: null,
    }) },
    locations,
    contacts,
    deals: dealRows,
    mergeLog,
  };
}

export type DirectoryBmvProfile = {
  office: BmvLocation;
  usage: BmvLocationUsage;
  contacts: Array<{
    affiliation_id: string;
    contact_id: string;
    contact_number: string;
    name: string;
    phone: string | null;
    email: string | null;
    job_title: string | null;
    role_label: string | null;
    is_primary: boolean;
    is_active: boolean;
  }>;
  documents: Attachment[];
};

export async function getDirectoryBmvProfile(id: string): Promise<DirectoryBmvProfile | null> {
  if (!isUuid(id)) return null;
  const usage = await getBmvLocationUsage(id);
  if (!usage) return null;
  const [contacts, documents] = await Promise.all([
    query<DirectoryBmvProfile["contacts"][number]>(
      `SELECT ca.id AS affiliation_id, ct.id AS contact_id, ct.contact_number,
              COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number) AS name,
              ct.phone, ct.email, COALESCE(ca.job_title, ct.job_title) AS job_title,
              ca.role_label, ca.is_primary, ct.is_active
         FROM public.contact_affiliations ca
         JOIN public.contacts ct ON ct.id = ca.contact_id AND ct.merged_into_contact_id IS NULL
        WHERE ca.organization_type = 'bmv_office' AND ca.organization_id = $1
        ORDER BY ca.is_primary DESC, lower(COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number))`,
      [id],
    ),
    listAttachments("bmv_office", id),
  ]);
  return { office: usage.location, usage, contacts, documents };
}

export type DirectoryLocationProfile = {
  location: Location;
  dealers: Array<{ id: string; name: string; is_primary: boolean }>;
  customers: Array<{ id: string; name: string; customer_number: string; phone: string | null; email: string | null }>;
  vehicles: Array<{ id: string; vin: string; label: string; status: string }>;
  titleRecords: Array<{ id: string; vehicle_id: string; vin: string; label: string; title_status: string; title_number: string | null; physical_location: string | null; physical_custodian: string | null; title_location: string | null }>;
  counts: { dealers: number; customers: number; vehicles: number; titleRecords: number };
};

export async function getDirectoryLocationProfile(id: string): Promise<DirectoryLocationProfile | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Location>("SELECT * FROM public.locations WHERE id = $1 LIMIT 1", [id]);
  const location = rows[0];
  if (!location) return null;
  const [dealers, customers, vehicles, titleRecords, counts] = await Promise.all([
    query<{ id: string; name: string; is_primary: boolean }>(
      `SELECT d.id, d.name, (d.dealership_location_id = $1) AS is_primary
         FROM public.dealers d
        WHERE d.deleted_at IS NULL
          AND (d.dealership_location_id = $1 OR EXISTS (
            SELECT 1 FROM public.dealer_locations dl WHERE dl.dealer_id = d.id AND dl.location_id = $1
          ))
        ORDER BY (d.dealership_location_id = $1) DESC, lower(d.name)
        LIMIT 100`,
      [id],
    ),
    query<{ id: string; name: string; customer_number: string; phone: string | null; email: string | null }>(
      `SELECT c.id, COALESCE(NULLIF(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.customer_number) AS name,
              c.customer_number, c.phone, c.email
         FROM public.customers c
        WHERE c.dealership_location_id = $1 AND c.archived_at IS NULL
        ORDER BY lower(COALESCE(NULLIF(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.customer_number)) LIMIT 50`,
      [id],
    ),
    query<{ id: string; vin: string; label: string; status: string }>(
      `SELECT v.id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS label, v.status
         FROM public.vehicles v
        WHERE v.deleted_at IS NULL AND v.dealership_location_id = $1
        ORDER BY v.updated_at DESC LIMIT 50`,
      [id],
    ),
    query<{ id: string; vehicle_id: string; vin: string; label: string; title_status: string; title_number: string | null; physical_location: string | null; physical_custodian: string | null; title_location: string | null }>(
      `SELECT t.id, t.vehicle_id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS label,
              t.title_status, t.title_number, t.physical_location, t.physical_custodian, t.title_location
         FROM public.title_records t
         JOIN public.vehicles v ON v.id = t.vehicle_id AND v.deleted_at IS NULL
        WHERE t.deleted_at IS NULL
          AND (t.title_location_id = $1
               OR t.physical_location_details->>'location_id' = $1::text
               OR lower(btrim(COALESCE(t.physical_location, ''))) = lower($2))
        ORDER BY t.updated_at DESC LIMIT 50`,
      [id, location.name],
    ),
    query<{ dealers: number; customers: number; vehicles: number; title_records: number }>(
      `SELECT
         (SELECT COUNT(*)::int FROM public.dealers d WHERE d.deleted_at IS NULL AND (d.dealership_location_id = $1 OR EXISTS (SELECT 1 FROM public.dealer_locations dl WHERE dl.dealer_id = d.id AND dl.location_id = $1))) AS dealers,
         (SELECT COUNT(*)::int FROM public.customers c WHERE c.dealership_location_id = $1 AND c.archived_at IS NULL) AS customers,
         (SELECT COUNT(*)::int FROM public.vehicles v WHERE v.deleted_at IS NULL AND v.dealership_location_id = $1) AS vehicles,
         (SELECT COUNT(*)::int FROM public.title_records t WHERE t.deleted_at IS NULL AND (t.title_location_id = $1 OR t.physical_location_details->>'location_id' = $1::text OR lower(btrim(COALESCE(t.physical_location, ''))) = lower($2))) AS title_records`,
      [id, location.name],
    ),
  ]);
  return {
    location,
    dealers,
    customers,
    vehicles,
    titleRecords,
    counts: {
      dealers: Number(counts[0]?.dealers ?? 0),
      customers: Number(counts[0]?.customers ?? 0),
      vehicles: Number(counts[0]?.vehicles ?? 0),
      titleRecords: Number(counts[0]?.title_records ?? 0),
    },
  };
}

export type DirectoryCustomerProfile = CustomerProfile & {
  contact: Contact | null;
  affiliations: ContactAffiliation[];
};

export async function getDirectoryCustomerProfile(id: string, locationScope: LocationScope = { mode: "all" }): Promise<DirectoryCustomerProfile | null> {
  const profile = await getCustomerProfile(id, locationScope);
  if (!profile) return null;
  const contact = profile.customer.contact_id ? await getContact(profile.customer.contact_id) : null;
  const affiliations = contact
    ? await query<ContactAffiliation>(
        `${AFFILIATION_SELECT} WHERE ca.contact_id = $1 ORDER BY ca.is_primary DESC, lower(COALESCE(d.name, b.name, loc.name, ca.organization_name, ''))`,
        [contact.id],
      )
    : [];
  return { ...profile, contact, affiliations };
}

// ------------------------------------------------------------------ duplicate review

export type DuplicateRecordSummary = {
  id: string;
  title: string;
  subtitle: string;
  href: string;
};

export type DirectoryDuplicateGroup = {
  key: string;
  record_type: DirectoryRecordType;
  match_kind: "exact" | "possible";
  reason: string;
  records: [DuplicateRecordSummary, DuplicateRecordSummary];
};

function normalizeKey(value: string | null | undefined): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function phoneKey(value: string | null | undefined): string {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  return digits.length >= 7 ? digits : "";
}

function summary(
  type: DirectoryRecordType,
  row: { id: string; title: string; subtitle?: string | null },
): DuplicateRecordSummary {
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle ?? "",
    href: directoryHref(type, row.id),
  };
}

export async function listDirectoryDuplicateGroups(): Promise<DirectoryDuplicateGroup[]> {
  const groups = new Map<string, DirectoryDuplicateGroup>();
  function addGroup(
    type: DirectoryRecordType,
    kind: "exact" | "possible",
    reason: string,
    left: DuplicateRecordSummary,
    right: DuplicateRecordSummary,
  ) {
    if (left.id === right.id) return;
    const key = `${type}:${[left.id, right.id].sort().join(":")}`;
    const existing = groups.get(key);
    if (existing) {
      if (kind === "exact" && existing.match_kind !== "exact") {
        existing.match_kind = "exact";
        existing.reason = reason;
      }
      return;
    }
    groups.set(key, { key, record_type: type, match_kind: kind, reason, records: [left, right] });
  }

  type KeySpec = { label: string; value: string };
  function addByKeys<T extends { id: string; title: string; subtitle?: string | null }>(
    type: DirectoryRecordType,
    entries: Array<{ row: T; keys: KeySpec[] }>,
  ) {
    const summaries = new Map(entries.map((entry) => [entry.row.id, summary(type, entry.row)]));
    const buckets = new Map<string, Set<string>>();
    for (const entry of entries) {
      for (const key of entry.keys) {
        if (!key.value) continue;
        const bucketKey = `${key.label}:${key.value}`;
        const ids = buckets.get(bucketKey) ?? new Set<string>();
        ids.add(entry.row.id);
        buckets.set(bucketKey, ids);
      }
    }
    for (const [bucketKey, idSet] of buckets) {
      const ids = Array.from(idSet);
      if (ids.length < 2 || ids.length > 50) continue;
      const label = bucketKey.split(":")[0];
      const kind = label === "license" || label === "email" || label === "phone" || label === "website" ? "exact" : "possible";
      const reason =
        label === "license"
          ? "Dealer license number matches"
          : label === "email"
            ? "Email matches"
            : label === "phone"
              ? "Phone number matches"
              : label === "name"
                ? "Name matches"
                : label === "address"
                  ? "Address matches"
                  : label === "website"
                    ? "Website matches"
                    : "Name and city/state match";
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const left = summaries.get(ids[i]);
          const right = summaries.get(ids[j]);
          if (left && right) addGroup(type, kind, reason, left, right);
        }
      }
    }
  }
  function addressKey(street: string | null | undefined, city: string | null | undefined, state: string | null | undefined, zip: string | null | undefined): string {
    const streetPart = normalizeKey(street);
    if (!streetPart) return "";
    return `${streetPart}:${normalizeKey(city)}:${normalizeKey(state)}:${normalizeKey(zip)}`;
  }

  const [contactPairs, dealerRows, customerRows, officeRows, locationRows] = await Promise.all([
    listDuplicatePairs(),
    query<{ id: string; title: string; subtitle: string; name: string; phone: string | null; email: string | null; license_number: string | null; license_state: string | null; address: string | null; city: string | null; state: string | null; zip: string | null }>(
      `SELECT d.id, d.name AS title,
              concat_ws(' · ', NULLIF(d.phone, ''), NULLIF(d.email, ''), NULLIF(concat_ws(', ', NULLIF(d.city, ''), NULLIF(d.state, '')), '')) AS subtitle,
              d.name, d.phone, d.email, d.license_number, d.license_state, d.address, d.city, d.state, d.zip
         FROM public.dealers d WHERE d.deleted_at IS NULL LIMIT 1000`,
    ),
    query<{ id: string; title: string; subtitle: string; name: string; phone: string | null; email: string | null; city: string | null; state: string | null; zip: string | null }>(
      `SELECT c.id, COALESCE(NULLIF(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.customer_number) AS title,
              concat_ws(' · ', NULLIF(c.customer_number, ''), NULLIF(c.phone, ''), NULLIF(c.email, '')) AS subtitle,
              COALESCE(NULLIF(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.customer_number) AS name,
              c.phone, c.email, c.city, c.state, c.zip
         FROM public.customers c WHERE c.archived_at IS NULL LIMIT 1000`,
    ),
    query<{ id: string; title: string; subtitle: string; name: string; state: string | null; street_address: string | null; city: string | null; zip: string | null; phone: string | null; website: string | null }>(
      `SELECT b.id, b.name AS title,
              concat_ws(' · ', NULLIF(b.state, ''), NULLIF(b.city, ''), NULLIF(b.phone, '')) AS subtitle,
              b.name, b.state, b.street_address, b.city, b.zip, b.phone, b.website
         FROM public.bmv_locations b LIMIT 1000`,
    ),
    query<{ id: string; title: string; subtitle: string; name: string }>(
      `SELECT l.id, l.name AS title, CASE WHEN l.active THEN 'Active' ELSE 'Inactive' END AS subtitle, l.name
         FROM public.locations l LIMIT 1000`,
    ),
  ]);

  for (const pair of contactPairs) {
    const kind: "exact" | "possible" = /email|phone/i.test(pair.reason) ? "exact" : "possible";
    addGroup(
      "contact",
      kind,
      pair.reason,
      summary("contact", { id: pair.left.id, title: pair.left.name, subtitle: [pair.left.contact_number, pair.left.phone, pair.left.email].filter(Boolean).join(" · ") }),
      summary("contact", { id: pair.right.id, title: pair.right.name, subtitle: [pair.right.contact_number, pair.right.phone, pair.right.email].filter(Boolean).join(" · ") }),
    );
  }

  addByKeys(
    "dealer",
    dealerRows.map((row) => ({
      row: { id: row.id, title: row.title, subtitle: row.subtitle },
      keys: [
        { label: "license", value: row.license_number ? `${normalizeKey(row.license_state)}:${normalizeKey(row.license_number)}` : "" },
        { label: "email", value: normalizeKey(row.email) },
        { label: "phone", value: phoneKey(row.phone) },
        { label: "name", value: normalizeKey(row.name) },
        { label: "address", value: addressKey(row.address, row.city, row.state, row.zip) },
      ],
    })),
  );

  addByKeys(
    "customer",
    customerRows.map((row) => ({
      row: { id: row.id, title: row.title, subtitle: row.subtitle },
      keys: [
        { label: "email", value: normalizeKey(row.email) },
        { label: "phone", value: phoneKey(row.phone) },
        { label: "name", value: row.name ? `${normalizeKey(row.name)}:${normalizeKey(row.zip || row.city)}` : "" },
      ],
    })),
  );

  addByKeys(
    "bmv_office",
    officeRows.map((row) => ({
      row: { id: row.id, title: row.title, subtitle: row.subtitle },
      keys: [
        { label: "name", value: row.name ? `${normalizeKey(row.state)}:${normalizeKey(row.name)}` : "" },
        { label: "address", value: `${normalizeKey(row.state)}:${addressKey(row.street_address, row.city, row.state, row.zip)}` },
        { label: "phone", value: phoneKey(row.phone) },
        { label: "website", value: normalizeKey(row.website) },
      ],
    })),
  );

  addByKeys(
    "location",
    locationRows.map((row) => ({
      row: { id: row.id, title: row.title, subtitle: row.subtitle },
      keys: [{ label: "name", value: normalizeKey(row.name) }],
    })),
  );

  return Array.from(groups.values()).sort((a, b) => {
    if (a.match_kind !== b.match_kind) return a.match_kind === "exact" ? -1 : 1;
    return a.record_type.localeCompare(b.record_type) || a.reason.localeCompare(b.reason);
  });
}

export { listAttachmentsForDealer };
