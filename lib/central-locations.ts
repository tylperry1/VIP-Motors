import { ApiError } from "./api";
import {
  createBmvLocation,
  updateBmvLocation,
  validateBmvLocationInput,
  type BmvLocation,
} from "./bmv-locations";
import { getDirectoryBmvProfile, getDirectoryLocationProfile, listContactOptions } from "./directory";
import { query, withTransaction } from "./db";
import type { Attachment } from "./attachments";
import { listAttachments } from "./attachments";
import {
  createLocation,
  updateLocation,
  validateLocationInput,
  validateLocationPatchInput,
  type Location,
} from "./locations";
import { isUuid, optionalText, text } from "./validation";

export type CentralLocationCategory =
  | "dealership"
  | "bmv"
  | "mailing"
  | "internal_storage"
  | "employee_custodian"
  | "other";

export type CentralLocationSource = "location" | "bmv";

export const CENTRAL_LOCATION_CATEGORY_LABELS: Record<CentralLocationCategory, string> = {
  dealership: "Dealership",
  bmv: "BMV office",
  mailing: "Mailing location",
  internal_storage: "Internal storage",
  employee_custodian: "Employee / custodian",
  other: "Other / custom",
};

export type CentralLocationRecord = {
  id: string;
  source: CentralLocationSource;
  category: CentralLocationCategory;
  name: string;
  active: boolean;
  is_dealership: boolean;
  organization_type: string | null;
  organization_id: string | null;
  organization_name: string | null;
  dealer_names: string;
  dealer_ids: string[];
  branch_identifier: string | null;
  state: string | null;
  street_address: string | null;
  city: string | null;
  zip: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  office_hours: string | null;
  mailing_instructions: string | null;
  submission_methods: string | null;
  appointment_info: string | null;
  internal_processing_notes: string | null;
  notes: string | null;
  title_count: number;
  updated_at: string;
  created_at: string;
};

export type CentralLocationFilters = {
  search?: string;
  category?: string;
  state?: string;
  dealer?: string;
  organization?: string;
  active?: string;
};

export type CentralLocationSummary = {
  total: number;
  dealerships: number;
  bmv: number;
  mailing: number;
  internal_storage: number;
  employee_custodian: number;
  other: number;
  titlesInTransit: number;
};

const UNIFIED_SQL = `
  WITH unified AS (
    SELECT l.id, 'location'::text AS source, l.location_type::text AS category, l.name, l.active, l.is_dealership,
           l.organization_type, l.organization_id,
           COALESCE(NULLIF(l.organization_name, ''), '') AS organization_name,
           COALESCE((
             SELECT string_agg(d.name, ' | ' ORDER BY d.name)
               FROM public.dealers d
              WHERE d.deleted_at IS NULL
                AND (d.dealership_location_id = l.id OR EXISTS (
                  SELECT 1 FROM public.dealer_locations dl WHERE dl.dealer_id = d.id AND dl.location_id = l.id
                ))
           ), '') AS dealer_names,
           COALESCE((
             SELECT array_agg(DISTINCT d.id::text)
               FROM public.dealers d
              WHERE d.deleted_at IS NULL
                AND (d.dealership_location_id = l.id OR EXISTS (
                  SELECT 1 FROM public.dealer_locations dl WHERE dl.dealer_id = d.id AND dl.location_id = l.id
                ))
           ), ARRAY[]::text[]) AS dealer_ids,
           NULL::text AS branch_identifier,
           l.street_address, l.city, l.state, l.zip, l.phone, l.email,
           NULL::text AS website, l.office_hours, l.mailing_instructions,
           NULL::text AS submission_methods, NULL::text AS appointment_info, NULL::text AS internal_processing_notes,
           l.notes, l.updated_at, l.created_at,
           (SELECT COUNT(*)::int FROM public.title_records t
             WHERE t.deleted_at IS NULL
               AND (
                 t.title_location_id = l.id
                 OR lower(btrim(COALESCE(t.physical_location, ''))) = lower(l.name)
                 OR t.physical_location_details->>'location_id' = l.id::text
               )) AS title_count
      FROM public.locations l
     UNION ALL
    SELECT b.id, 'bmv'::text AS source, 'bmv'::text AS category, b.name, b.active, false,
           'bmv_office'::text AS organization_type, b.id AS organization_id,
           'BMV'::text AS organization_name,
           ''::text AS dealer_names, ARRAY[]::text[] AS dealer_ids,
           b.branch_identifier,
           b.street_address, b.city, b.state, b.zip, b.phone, b.email,
           b.website, b.office_hours, b.mailing_instructions,
           b.submission_methods, b.appointment_info, b.internal_processing_notes,
           b.notes, b.updated_at, b.created_at,
           (SELECT COUNT(*)::int FROM public.title_records t
             WHERE t.deleted_at IS NULL
               AND (
                 t.physical_location_details->>'bmv_office_id' = b.id::text
                 OR lower(btrim(COALESCE(t.physical_location, ''))) = lower(b.name)
               )) AS title_count
      FROM public.bmv_locations b
  )
`;

export async function listCentralLocations(
  filters: CentralLocationFilters = {},
  options: { activeOnly?: boolean; limit?: number } = {},
): Promise<{ records: CentralLocationRecord[]; total: number; summary: CentralLocationSummary }> {
  const search = (filters.search ?? "").trim().slice(0, 120);
  const category = Object.prototype.hasOwnProperty.call(CENTRAL_LOCATION_CATEGORY_LABELS, filters.category ?? "")
    ? (filters.category as string)
    : "";
  let state = (filters.state ?? "").trim().toUpperCase();
  if (state.length !== 2) state = "";
  const dealer = (filters.dealer ?? "").trim();
  const organization = (filters.organization ?? "").trim().slice(0, 120);
  const activeMode = options.activeOnly ? "active" : ["active", "inactive", "all"].includes(filters.active ?? "") ? (filters.active as string) : "all";

  const params: unknown[] = [
    search ? `%${search}%` : "",
    category,
    state,
    dealer && isUuid(dealer) ? dealer : "",
    organization ? `%${organization}%` : "",
    activeMode,
  ];
  let limitClause = "";
  if (options.limit && options.limit > 0) {
    params.push(Math.min(500, options.limit));
    limitClause = `LIMIT $${params.length}`;
  }

  const rows = await query<CentralLocationRecord>(
    `${UNIFIED_SQL}
     SELECT * FROM unified
      WHERE ($1 = ''
             OR name ILIKE $1 OR COALESCE(organization_name, '') ILIKE $1 OR dealer_names ILIKE $1
             OR COALESCE(street_address, '') ILIKE $1 OR COALESCE(city, '') ILIKE $1
             OR COALESCE(state, '') ILIKE $1 OR COALESCE(zip, '') ILIKE $1
             OR COALESCE(phone, '') ILIKE $1 OR COALESCE(email, '') ILIKE $1
             OR COALESCE(branch_identifier, '') ILIKE $1 OR COALESCE(notes, '') ILIKE $1)
        AND ($2 = '' OR category = $2)
        AND ($3 = '' OR upper(COALESCE(state, '')) = $3)
        AND ($4 = '' OR $4 = ANY(dealer_ids))
        AND ($5 = '' OR COALESCE(organization_name, '') ILIKE $5 OR dealer_names ILIKE $5 OR name ILIKE $5)
        AND ($6 = 'all' OR ($6 = 'active' AND active) OR ($6 = 'inactive' AND NOT active))
      ORDER BY active DESC, lower(name)
      ${limitClause}`,
    params,
  );

  const summaryRows = await query<CentralLocationSummary>(
    `${UNIFIED_SQL}
     SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE category = 'dealership')::int AS dealerships,
       COUNT(*) FILTER (WHERE category = 'bmv')::int AS bmv,
       COUNT(*) FILTER (WHERE category = 'mailing')::int AS mailing,
       COUNT(*) FILTER (WHERE category = 'internal_storage')::int AS internal_storage,
       COUNT(*) FILTER (WHERE category = 'employee_custodian')::int AS employee_custodian,
       COUNT(*) FILTER (WHERE category = 'other')::int AS other,
       (SELECT COUNT(*)::int FROM public.title_records t
          JOIN public.vehicles v ON v.id = t.vehicle_id AND v.deleted_at IS NULL
         WHERE t.deleted_at IS NULL
           AND (
             t.physical_location_type = 'in_transit'
             OR lower(btrim(COALESCE(t.physical_location, ''))) LIKE '%in transit%'
           )) AS "titlesInTransit"
     FROM unified`,
  );
  const summary = summaryRows[0] ?? {
    total: 0,
    dealerships: 0,
    bmv: 0,
    mailing: 0,
    internal_storage: 0,
    employee_custodian: 0,
    other: 0,
    titlesInTransit: 0,
  };
  return { records: rows, total: rows.length, summary };
}

export async function listCentralLocationOptions(): Promise<Array<{
  id: string;
  source: CentralLocationSource;
  category: CentralLocationCategory;
  name: string;
  label: string;
  state: string | null;
  address: string | null;
}>> {
  const { records } = await listCentralLocations({ active: "active" }, { activeOnly: true, limit: 500 });
  return records.map((record) => ({
    id: record.id,
    source: record.source,
    category: record.category,
    name: record.name,
    label: `${record.name} · ${CENTRAL_LOCATION_CATEGORY_LABELS[record.category]}${record.state ? ` (${record.state})` : ""}`,
    state: record.state,
    address: [record.street_address, record.city, record.state, record.zip].filter(Boolean).join(", ") || null,
  }));
}

export type CentralLocationProfile = {
  record: CentralLocationRecord;
  location: Location | null;
  bmv: BmvLocation | null;
  dealers: Array<{ id: string; name: string; is_primary: boolean }>;
  customers: Array<{ id: string; name: string; customer_number: string; phone: string | null; email: string | null }>;
  vehicles: Array<{ id: string; vin: string; label: string; status: string }>;
  titleRecords: Array<{
    id: string;
    vehicle_id: string;
    vin: string;
    label: string;
    title_status: string;
    processing_status: string;
    title_number: string | null;
    title_state: string | null;
    physical_location: string | null;
    physical_custodian: string | null;
    physical_location_verified: boolean | null;
  }>;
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
  contactOptions: Array<{ id: string; contact_number: string; name: string; phone: string | null; email: string | null }>;
  documents: Attachment[];
  counts: { dealers: number; customers: number; vehicles: number; titleRecords: number };
};

export async function getCentralLocationProfile(
  source: CentralLocationSource,
  id: string,
): Promise<CentralLocationProfile | null> {
  if (!isUuid(id)) return null;
  const found = await query<CentralLocationRecord>(
    `${UNIFIED_SQL} SELECT * FROM unified WHERE id = $1 AND source = $2 LIMIT 1`,
    [id, source],
  );
  const record = found[0];
  if (!record) return null;

  const titleRecords = await query<CentralLocationProfile["titleRecords"][number]>(
    `SELECT t.id, t.vehicle_id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS label,
            t.title_status, t.processing_status, t.title_number, t.title_state,
            t.physical_location, t.physical_custodian, t.physical_location_verified
       FROM public.title_records t
       JOIN public.vehicles v ON v.id = t.vehicle_id AND v.deleted_at IS NULL
      WHERE t.deleted_at IS NULL
        AND (
          ($3 = 'location' AND (
            t.title_location_id = $1
            OR t.physical_location_details->>'location_id' = $1::text
            OR lower(btrim(COALESCE(t.physical_location, ''))) = lower($2)
          ))
          OR ($3 = 'bmv' AND (
            t.physical_location_details->>'bmv_office_id' = $1::text
            OR lower(btrim(COALESCE(t.physical_location, ''))) = lower($2)
          ))
        )
      ORDER BY t.updated_at DESC
      LIMIT 100`,
    [id, record.name, source],
  );

  const contactOptions = await listContactOptions();
  if (source === "bmv") {
    const bmvProfile = await getDirectoryBmvProfile(id);
    if (!bmvProfile) return null;
    return {
      record,
      location: null,
      bmv: bmvProfile.office,
      dealers: [],
      customers: [],
      vehicles: [],
      titleRecords,
      contacts: bmvProfile.contacts,
      contactOptions,
      documents: bmvProfile.documents,
      counts: {
        dealers: 0,
        customers: 0,
        vehicles: bmvProfile.usage.title_transaction_count ?? 0,
        titleRecords: titleRecords.length,
      },
    };
  }

  const base = await getDirectoryLocationProfile(id);
  if (!base) return null;
  const [contacts, documents] = await Promise.all([
    query<CentralLocationProfile["contacts"][number]>(
      `SELECT ca.id AS affiliation_id, ct.id AS contact_id, ct.contact_number,
              COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number) AS name,
              ct.phone, ct.email, COALESCE(ca.job_title, ct.job_title) AS job_title,
              ca.role_label, ca.is_primary, ct.is_active
         FROM public.contact_affiliations ca
         JOIN public.contacts ct ON ct.id = ca.contact_id AND ct.merged_into_contact_id IS NULL
        WHERE ca.organization_type = 'location' AND ca.organization_id = $1
        ORDER BY ca.is_primary DESC, lower(COALESCE(NULLIF(btrim(ct.business_name), ''), NULLIF(btrim(concat_ws(' ', ct.first_name, ct.last_name)), ''), ct.contact_number))`,
      [id],
    ),
    listAttachments("location", id),
  ]);
  return {
    record,
    location: base.location,
    bmv: null,
    dealers: base.dealers,
    customers: base.customers,
    vehicles: base.vehicles,
    titleRecords,
    contacts,
    contactOptions,
    documents,
    counts: {
      dealers: base.counts.dealers,
      customers: base.counts.customers,
      vehicles: base.counts.vehicles,
      titleRecords: titleRecords.length,
    },
  };
}

type DealerLinkInput = {
  dealer_id?: unknown;
  dealer_is_primary?: unknown;
};

async function linkDealerToLocation(
  client: import("pg").PoolClient,
  dealerIdInput: unknown,
  location: { id: string; name: string },
  actorId: string | null,
  primaryInput: unknown,
): Promise<void> {
  const dealerId = optionalText(dealerIdInput);
  if (!dealerId) return;
  if (!isUuid(dealerId)) throw new ApiError(400, "Select a valid dealer.");
  const dealer = await client.query<{ id: string; name: string }>(
    "SELECT id, name FROM public.dealers WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
    [dealerId],
  );
  if (!dealer.rows[0]) throw new ApiError(404, "Dealer not found.");
  const isPrimary = primaryInput === true || primaryInput === "true";
  if (isPrimary) {
    await client.query("UPDATE public.dealer_locations SET is_primary = false WHERE dealer_id = $1", [dealerId]);
    await client.query(
      "UPDATE public.dealers SET dealership_location_id = $2, dealership_location = $3 WHERE id = $1",
      [dealerId, location.id, location.name],
    );
  }
  await client.query(
    `INSERT INTO public.dealer_locations (dealer_id, location_id, is_primary, label, created_by)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (dealer_id, location_id)
     DO UPDATE SET is_primary = EXCLUDED.is_primary, label = EXCLUDED.label`,
    [dealerId, location.id, isPrimary, null, actorId],
  );
}

export async function createCentralLocation(
  sourceInput: unknown,
  body: Record<string, unknown>,
  actorId: string | null,
): Promise<{ source: CentralLocationSource; record: Record<string, unknown>; created: boolean }> {
  const source: CentralLocationSource = text(sourceInput) === "bmv" ? "bmv" : "location";
  if (source === "bmv") {
    const result = validateBmvLocationInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const { location, created } = await createBmvLocation(result.values, actorId);
    return { source, record: location as unknown as Record<string, unknown>, created };
  }

  const dealerId = optionalText((body as DealerLinkInput).dealer_id);
  let dealerName: string | null = null;
  if (dealerId) {
    if (!isUuid(dealerId)) throw new ApiError(400, "Select a valid dealer.");
    const dealer = await query<{ name: string }>(
      "SELECT name FROM public.dealers WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
      [dealerId],
    );
    if (!dealer[0]) throw new ApiError(404, "Dealer not found.");
    dealerName = dealer[0].name;
  }
  const withOrg = {
    ...body,
    ...(dealerId && !body.organization_type ? { organization_type: "dealer", organization_id: dealerId, organization_name: dealerName } : {}),
  };
  const result = validateLocationInput(withOrg);
  if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
  const { location, created } = await createLocation(result.values, actorId);
  if (dealerId && location) {
    await withTransaction((client) => linkDealerToLocation(client, dealerId, location, actorId, (body as DealerLinkInput).dealer_is_primary));
  }
  const saved = location ? await query<Location>("SELECT * FROM locations WHERE id = $1 LIMIT 1", [location.id]) : [];
  return { source, record: (saved[0] ?? location) as unknown as Record<string, unknown>, created };
}

export async function updateCentralLocation(
  sourceInput: unknown,
  id: string,
  body: Record<string, unknown>,
  actorId: string | null,
): Promise<{ source: CentralLocationSource; record: Record<string, unknown> }> {
  if (!isUuid(id)) throw new ApiError(404, "Location not found.");
  const source: CentralLocationSource = text(sourceInput) === "bmv" ? "bmv" : "location";
  if (source === "bmv") {
    if (!("name" in body) && typeof body.active === "boolean") {
      const current = await query<BmvLocation>("SELECT * FROM bmv_locations WHERE id = $1 LIMIT 1", [id]);
      if (!current[0]) throw new ApiError(404, "BMV location not found.");
      const result = validateBmvLocationInput({
        name: current[0].name,
        state: current[0].state,
        street_address: current[0].street_address,
        city: current[0].city,
        zip: current[0].zip,
        phone: current[0].phone,
        notes: current[0].notes,
        active: body.active,
        branch_identifier: current[0].branch_identifier,
        email: current[0].email,
        website: current[0].website,
        mailing_address_line1: current[0].mailing_address_line1,
        mailing_city: current[0].mailing_city,
        mailing_state: current[0].mailing_state,
        mailing_zip: current[0].mailing_zip,
        office_hours: current[0].office_hours,
        submission_methods: current[0].submission_methods,
        mailing_instructions: current[0].mailing_instructions,
        appointment_info: current[0].appointment_info,
        internal_processing_notes: current[0].internal_processing_notes,
      });
      if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
      const location = await updateBmvLocation(id, result.values);
      return { source, record: location as unknown as Record<string, unknown> };
    }
    const result = validateBmvLocationInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const location = await updateBmvLocation(id, result.values);
    return { source, record: location as unknown as Record<string, unknown> };
  }

  const result = validateLocationPatchInput(body);
  if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
  const location = await updateLocation(id, result.values, actorId);
  const dealerId = optionalText((body as DealerLinkInput).dealer_id);
  if (dealerId && location) {
    await withTransaction((client) => linkDealerToLocation(client, dealerId, location, actorId, (body as DealerLinkInput).dealer_is_primary));
  }
  const saved = location ? await query<Location>("SELECT * FROM locations WHERE id = $1 LIMIT 1", [location.id]) : [];
  return { source, record: (saved[0] ?? location) as unknown as Record<string, unknown> };
}

export function centralLocationHref(record: Pick<CentralLocationRecord, "id" | "source">): string {
  return record.source === "bmv" ? `/directory/bmv-offices/${record.id}` : `/directory/locations/${record.id}`;
}

export async function listCentralLocationDealers(): Promise<Array<{ id: string; name: string }>> {
  return query<{ id: string; name: string }>(
    "SELECT id, name FROM public.dealers WHERE deleted_at IS NULL ORDER BY lower(name) LIMIT 500",
  );
}
