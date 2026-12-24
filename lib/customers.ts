import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { listAttachmentsForCustomer, type Attachment } from "./attachments";
import { logCustomerActivity, listCustomerActivities, type CustomerActivity } from "./customer-activity";
import { query, withTransaction } from "./db";
import { checkContactDuplicates, createContactForRole, syncContactForCustomer, type ContactRole } from "./contacts";
import { STATE_CODES } from "./constants";
import { locationScopeClause, type LocationScope } from "./location-filter";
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
  dealership_location_id: string | null;
  dealership_location: string | null;
  contact_id: string | null;
  archived_at: string | null;
  archived_by: string | null;
  created_at: string;
  updated_at: string;
};

export type CustomerListRow = Customer & {
  vehicle_count: number;
  open_title_count: number;
};

const SELECT = `
  SELECT c.id, c.customer_number, c.first_name, c.last_name,
         NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS name,
         c.phone, c.email, c.address_line1, c.city, c.state, c.zip, c.notes,
         c.dealership_location_id, COALESCE(l.name, c.dealership_location) AS dealership_location, c.contact_id,
         c.archived_at, c.archived_by, c.created_at, c.updated_at
    FROM customers c
    LEFT JOIN locations l ON l.id = c.dealership_location_id
`;

export function splitName(name: string): { first_name: string; last_name: string } {
  const clean = name.trim().replace(/\s+/g, " ");
  const parts = clean.split(" ");
  return {
    first_name: parts[0] ?? "",
    last_name: parts.slice(1).join(" "),
  };
}

export function normalizePhoneDigits(phone: string | null | undefined): string {
  let digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  return digits;
}

export type CustomerFilters = {
  search?: string;
  status?: string;
  location?: string;
  role?: string;
  createdFrom?: string;
  createdTo?: string;
  hasActiveTransfers?: boolean;
  hasOutstanding?: boolean;
  locationScope?: LocationScope;
  sort?: string;
  order?: string;
  limit?: number;
};

export async function listCustomers(filters: CustomerFilters | string = {}): Promise<CustomerListRow[]> {
  const options: CustomerFilters = typeof filters === "string" ? { search: filters } : filters;
  const term = (options.search ?? "").trim().slice(0, 100);
  const status = options.status === "archived" || options.status === "all" ? options.status : "active";
  const location = (options.location ?? "").trim().slice(0, 120);
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 500);
  const sortMap: Record<string, string> = {
    name: "lower(concat_ws(' ', c.first_name, c.last_name))",
    phone: "COALESCE(c.phone, '')",
    email: "lower(COALESCE(c.email, ''))",
    vehicles: "vehicle_count",
    open_title_records: "open_title_count",
    updated: "c.updated_at",
    created: "c.created_at",
  };
  const sortKey = Object.prototype.hasOwnProperty.call(sortMap, options.sort ?? "") ? options.sort! : "name";
  const direction = options.order === "desc" ? "DESC" : "ASC";
  const orderBy = `${sortMap[sortKey]} ${direction} NULLS LAST, lower(concat_ws(' ', c.first_name, c.last_name)) ASC`;

  const phonePattern = /^[\d\s()+\-.]{3,}$/.test(term) ? `%${term.replace(/\D/g, "")}%` : "";
  const vinPattern = /^[A-Za-z0-9\s-]{4,}$/.test(term) ? `%${term.replace(/[\s-]/g, "")}%` : "";
  const role = options.role === "customer" || options.role === "dealer" ? options.role : "";
  const createdFrom = /^\d{4}-\d{2}-\d{2}$/.test(options.createdFrom ?? "") ? options.createdFrom : "";
  const createdTo = /^\d{4}-\d{2}-\d{2}$/.test(options.createdTo ?? "") ? options.createdTo : "";
  const params: unknown[] = [
    term ? `%${term}%` : "",
    status,
    location ? `%${location}%` : "",
    limit,
    phonePattern,
    vinPattern,
    role,
    createdFrom,
    createdTo,
    options.hasActiveTransfers === true,
    options.hasOutstanding === true,
  ];
  let scopeClause = "";
  if (options.locationScope) {
    const scope = locationScopeClause("c.dealership_location_id", options.locationScope, params.length + 1);
    params.push(...scope.params);
    scopeClause = `AND ${scope.sql}`;
  }

  return query<CustomerListRow>(
    `SELECT c.id, c.customer_number, c.first_name, c.last_name,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS name,
            c.phone, c.email, c.address_line1, c.city, c.state, c.zip, c.notes,
            c.dealership_location_id, COALESCE(l.name, c.dealership_location) AS dealership_location, c.contact_id,
            c.archived_at, c.archived_by, c.created_at, c.updated_at,
            (
              SELECT COUNT(DISTINCT v.id)::int
                FROM vehicles v
               WHERE v.deleted_at IS NULL
                 AND (v.customer_id = c.id
                  OR EXISTS (
                    SELECT 1 FROM customer_vehicles cv
                     WHERE cv.customer_id = c.id AND cv.vehicle_id = v.id
                  ))
            ) AS vehicle_count,
            (
              SELECT COUNT(*)::int
                FROM title_records t
                JOIN vehicles v ON v.id = t.vehicle_id
               WHERE t.deleted_at IS NULL AND v.deleted_at IS NULL AND t.title_status <> 'completed'
                 AND (
                   v.customer_id = c.id
                   OR EXISTS (
                     SELECT 1 FROM customer_vehicles cv
                      WHERE cv.customer_id = c.id AND cv.vehicle_id = v.id
                   )
                 )
            ) AS open_title_count
       FROM customers c
       LEFT JOIN locations l ON l.id = c.dealership_location_id
      WHERE ($1 = ''
        OR lower(concat_ws(' ', c.first_name, c.last_name)) ILIKE $1
        OR COALESCE(c.phone, '') ILIKE $1
        OR ($5 <> '' AND regexp_replace(COALESCE(c.phone, ''), '\\D', '', 'g') LIKE $5)
        OR COALESCE(c.email, '') ILIKE $1
        OR c.customer_number ILIKE $1
        OR EXISTS (
          SELECT 1 FROM vehicles v
           WHERE v.deleted_at IS NULL
             AND (v.customer_id = c.id
             OR EXISTS (
               SELECT 1 FROM customer_vehicles cv
                WHERE cv.customer_id = c.id AND cv.vehicle_id = v.id
             ))
             AND (
               v.vin ILIKE $1
               OR ($6 <> '' AND regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE $6)
               OR COALESCE(v.deal_number, '') ILIKE $1
             )
        )
        OR EXISTS (SELECT 1 FROM deals d WHERE d.customer_id = c.id AND d.deal_number ILIKE $1)
        OR EXISTS (SELECT 1 FROM customer_deal_numbers cdn WHERE cdn.customer_id = c.id AND cdn.deal_number ILIKE $1))
        AND ($2 = 'all' OR ($2 = 'archived' AND c.archived_at IS NOT NULL) OR ($2 = 'active' AND c.archived_at IS NULL))
        AND ($3 = '' OR COALESCE(l.name, c.dealership_location, '') ILIKE $3)
        AND ($7 = '' OR ($7 = 'customer' AND c.id IS NOT NULL) OR ($7 = 'dealer' AND c.contact_id IS NOT NULL
             AND EXISTS (SELECT 1 FROM contact_roles cr WHERE cr.contact_id = c.contact_id AND cr.role = 'dealer')))
        AND ($8 = '' OR c.created_at >= NULLIF($8, '')::date)
        AND ($9 = '' OR c.created_at < (NULLIF($9, '')::date + interval '1 day'))
        AND ($10 = false OR EXISTS (
              SELECT 1 FROM customer_transfers ct
               WHERE ct.deleted_at IS NULL AND ct.status <> 'completed'
                 AND (ct.customer_id = c.id OR ct.vehicle_id IN (
                   SELECT v.id FROM vehicles v WHERE v.deleted_at IS NULL AND v.customer_id = c.id
                   UNION SELECT cv.vehicle_id FROM customer_vehicles cv WHERE cv.customer_id = c.id
                 ))
            ))
        AND ($11 = false OR EXISTS (
              SELECT 1 FROM title_records t JOIN vehicles v ON v.id = t.vehicle_id
               WHERE t.deleted_at IS NULL AND v.deleted_at IS NULL AND t.title_status <> 'completed'
                 AND (v.customer_id = c.id OR EXISTS (
                   SELECT 1 FROM customer_vehicles cv WHERE cv.customer_id = c.id AND cv.vehicle_id = v.id
                 ))
            ) OR EXISTS (
              SELECT 1 FROM customer_transfers ct
               WHERE ct.deleted_at IS NULL AND ct.status <> 'completed'
                 AND (ct.customer_id = c.id OR ct.vehicle_id IN (
                   SELECT v.id FROM vehicles v WHERE v.deleted_at IS NULL AND v.customer_id = c.id
                   UNION SELECT cv.vehicle_id FROM customer_vehicles cv WHERE cv.customer_id = c.id
                 ))
            ))
        ${scopeClause}
      ORDER BY ${orderBy}
      LIMIT $4`,
    params,
  );
}

export async function getCustomer(id: string): Promise<Customer | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Customer>(`${SELECT} WHERE c.id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export type CustomerValues = {
  first_name: string;
  last_name: string;
  phone: string | null;
  email: string | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
  dealership_location: string | null;
};

export function validateCustomerInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: CustomerValues;
} {
  const errors: Record<string, string> = {};

  let firstName = text(body.first_name);
  let lastName = text(body.last_name);
  if (!firstName && !lastName && text(body.name)) {
    const split = splitName(text(body.name));
    firstName = split.first_name;
    lastName = split.last_name;
  }
  if (!firstName && !lastName) {
    errors.first_name = "First name is required.";
  } else if (firstName.length > 100) {
    errors.first_name = "First name must be 100 characters or fewer.";
  }
  if (lastName.length > 100) errors.last_name = "Last name must be 100 characters or fewer.";

  const phone = optionalText(body.phone);
  if (phone && phone.length > 50) errors.phone = "Phone must be 50 characters or fewer.";

  const email = optionalText(body.email);
  if (email && (email.length > 200 || !isEmail(email))) errors.email = "Enter a valid email address.";

  const address_line1 = optionalText(body.address_line1 ?? body.street_address ?? body.address);
  if (address_line1 && address_line1.length > 200) {
    errors.address_line1 = "Street address must be 200 characters or fewer.";
  }

  const city = optionalText(body.city);
  if (city && city.length > 100) errors.city = "City must be 100 characters or fewer.";

  let state = optionalText(body.state);
  if (state) {
    state = state.toUpperCase();
    if (state.length > 2) {
      const found = STATE_CODES.find((code) => code === state) ?? null;
      if (!found) {
        // Allow full state names only if they map cleanly to a code.
        state = state.slice(0, 2);
      }
    }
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

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      first_name: firstName,
      last_name: lastName,
      phone,
      email,
      address_line1,
      city,
      state,
      zip,
      notes,
      dealership_location,
    },
  };
}

export type DuplicateMatch = {
  id: string;
  contact_id: string | null;
  customer_id: string | null;
  dealer_id: string | null;
  roles: ContactRole[];
  customer_number: string;
  name: string;
  phone: string | null;
  email: string | null;
  archived_at: string | null;
  reasons: string[];
};

export async function findDuplicateCustomers(input: {
  phone?: string | null;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  name?: string | null;
  business_name?: string | null;
  excludeId?: string | null;
  excludeContactId?: string | null;
}): Promise<DuplicateMatch[]> {
  const matches = await checkContactDuplicates({
    phone: input.phone,
    email: input.email,
    first_name: input.first_name,
    last_name: input.last_name,
    name: input.name,
    business_name: input.business_name,
    excludeCustomerId: input.excludeId,
    excludeContactId: input.excludeContactId,
  });
  return matches.map((match) => ({
    id: match.customer_profile_id ?? match.contact_id,
    contact_id: match.contact_id,
    customer_id: match.customer_profile_id,
    dealer_id: match.dealer_profile_id,
    roles: match.roles,
    customer_number: match.contact_number,
    name: match.name,
    phone: match.phone,
    email: match.email,
    archived_at: match.customer_archived_at ?? (match.is_active ? null : "inactive"),
    reasons: match.reasons,
  }));
}

export async function resolveCustomerDealership(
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

export async function createCustomer(
  values: CustomerValues,
  userId: string | null,
): Promise<Customer> {
  const id = await withTransaction(async (client) => {
    const dealership = await resolveCustomerDealership(client, values.dealership_location);
    const contact = await createContactForRole(
      client,
      "customer",
      {
        first_name: values.first_name,
        last_name: values.last_name,
        business_name: null,
        phone: values.phone,
        email: values.email,
        address_line1: values.address_line1,
        city: values.city,
        state: values.state,
        zip: values.zip,
        notes: values.notes,
        dealership_location: dealership.name,
        is_active: true,
      },
      userId,
    );
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO customers
         (first_name, last_name, phone, email, address_line1, city, state, zip, notes,
          dealership_location_id, dealership_location, created_by, contact_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id`,
      [
        values.first_name,
        values.last_name,
        values.phone,
        values.email,
        values.address_line1,
        values.city,
        values.state,
        values.zip,
        values.notes,
        dealership.id,
        dealership.name,
        userId,
        contact.contactId,
      ],
    );
    const customerId = inserted.rows[0].id;
    await logCustomerActivity(
      {
        customerId,
        actorId: userId,
        activityType: "customer.created",
        description: "Customer record created.",
      },
      client,
    );
    return customerId;
  });
  const customer = await getCustomer(id);
  if (!customer) throw new ApiError(500, "Unable to load the new customer.");
  return customer;
}

export async function updateCustomer(
  id: string,
  values: CustomerValues,
  userId: string | null,
): Promise<Customer> {
  if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
  await withTransaction(async (client) => {
    const existingRows = await client.query<Customer>(
      `${SELECT} WHERE c.id = $1 FOR UPDATE OF c`,
      [id],
    );
    const existing = existingRows.rows[0];
    if (!existing) throw new ApiError(404, "Customer not found.");

    const dealership = await resolveCustomerDealership(
      client,
      values.dealership_location,
      existing.dealership_location,
    );
    await client.query(
      `UPDATE customers
          SET first_name = $2, last_name = $3, phone = $4, email = $5,
              address_line1 = $6, city = $7, state = $8, zip = $9, notes = $10,
              dealership_location_id = $11, dealership_location = $12
        WHERE id = $1`,
      [
        id,
        values.first_name,
        values.last_name,
        values.phone,
        values.email,
        values.address_line1,
        values.city,
        values.state,
        values.zip,
        values.notes,
        dealership.id,
        dealership.name,
      ],
    );
    await syncContactForCustomer(client, existing.contact_id, {
      first_name: values.first_name,
      last_name: values.last_name,
      phone: values.phone,
      email: values.email,
      address_line1: values.address_line1,
      city: values.city,
      state: values.state,
      zip: values.zip,
      notes: values.notes,
      dealership_location_id: dealership.id,
      dealership_location: dealership.name,
    });

    const changes: string[] = [];
    if (existing.first_name !== values.first_name || existing.last_name !== values.last_name) changes.push("name");
    if ((existing.phone ?? null) !== values.phone) changes.push("phone");
    if ((existing.email ?? null) !== values.email) changes.push("email");
    if ((existing.address_line1 ?? null) !== values.address_line1) changes.push("address");
    if ((existing.city ?? null) !== values.city || (existing.state ?? null) !== values.state || (existing.zip ?? null) !== values.zip) {
      changes.push("city/state/ZIP");
    }
    if ((existing.notes ?? null) !== values.notes) changes.push("notes");
    if ((existing.dealership_location ?? null) !== (dealership.name ?? null)) changes.push("dealership location");
    await logCustomerActivity(
      {
        customerId: id,
        actorId: userId,
        activityType: "customer.updated",
        description: changes.length > 0 ? `Customer details updated (${changes.join(", ")}).` : "Customer record saved.",
        metadata: { changes },
      },
      client,
    );
  });
  const customer = await getCustomer(id);
  if (!customer) throw new ApiError(404, "Customer not found.");
  return customer;
}

export async function archiveCustomer(
  id: string,
  archived: boolean,
  userId: string | null,
): Promise<Customer> {
  if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
  await withTransaction(async (client) => {
    const existing = await client.query<{ id: string; contact_id: string | null }>(
      "SELECT id, contact_id FROM customers WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!existing.rows[0]) throw new ApiError(404, "Customer not found.");
    if (archived) {
      const dependencies = await client.query<{ active_vehicles: number; open_titles: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM vehicles v
             WHERE v.deleted_at IS NULL
               AND (v.customer_id = $1 OR EXISTS (
                 SELECT 1 FROM customer_vehicles cv
                  WHERE cv.customer_id = $1 AND cv.vehicle_id = v.id AND cv.is_current = true
               ))) AS active_vehicles,
           (SELECT COUNT(*)::int FROM title_records t
             JOIN vehicles v ON v.id = t.vehicle_id
             WHERE t.deleted_at IS NULL AND v.deleted_at IS NULL AND t.title_status <> 'completed'
               AND (v.customer_id = $1 OR EXISTS (
                 SELECT 1 FROM customer_vehicles cv
                  WHERE cv.customer_id = $1 AND cv.vehicle_id = v.id AND cv.is_current = true
               ))) AS open_titles`,
        [id],
      );
      const activeVehicles = Number(dependencies.rows[0]?.active_vehicles ?? 0);
      const openTitles = Number(dependencies.rows[0]?.open_titles ?? 0);
      if (activeVehicles > 0 || openTitles > 0) {
        throw new ApiError(
          409,
          `Customer has ${activeVehicles} active vehicle${activeVehicles === 1 ? "" : "s"} and ${openTitles} open title record${openTitles === 1 ? "" : "s"}. Reassign or archive those records before archiving this customer.`,
        );
      }
    }
    await client.query(
      `UPDATE customers
          SET archived_at = CASE WHEN $2 THEN now() ELSE NULL END,
              archived_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END
        WHERE id = $1`,
      [id, archived, archived ? userId : null],
    );
    if (existing.rows[0].contact_id) {
      const contactId = existing.rows[0].contact_id;
      if (archived) {
        await client.query(
          `UPDATE contacts SET is_active = false
            WHERE id = $1
              AND NOT EXISTS (
                SELECT 1 FROM dealers d WHERE d.contact_id = $1 AND d.deleted_at IS NULL
              )`,
          [contactId],
        );
      } else {
        await client.query("UPDATE contacts SET is_active = true WHERE id = $1", [contactId]);
      }
    }
    await logCustomerActivity(
      {
        customerId: id,
        actorId: userId,
        activityType: archived ? "customer.archived" : "customer.restored",
        description: archived ? "Customer archived. Linked records were preserved." : "Customer restored from archive.",
      },
      client,
    );
  });
  const customer = await getCustomer(id);
  if (!customer) throw new ApiError(404, "Customer not found.");
  return customer;
}

export type CustomerProfileVehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  deal_number: string | null;
  dealership_location: string;
  status: string;
  customer_id: string | null;
  is_current_customer: boolean;
  title_status: string | null;
  title_location: string | null;
  updated_at: string;
};

export type CustomerProfileDeal = {
  id: string;
  deal_number: string;
  vehicle_id: string | null;
  vin: string | null;
  vehicle_label: string | null;
  dealership_location: string | null;
  created_at: string;
};

export type CustomerDealNumber = {
  id: string;
  customer_id: string;
  deal_number: string;
  dealership_location_id: string | null;
  dealership_location: string | null;
  deal_date: string | null;
  vehicle_id: string | null;
  vehicle_label: string | null;
  vin: string | null;
  title_transaction_id: string | null;
  title_transaction_type: string | null;
  title_transaction_date: string | null;
  title_processing_status: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type CustomerDealNumberValues = {
  deal_number: string;
  dealership_location_id: string | null;
  deal_date: string | null;
  vehicle_id: string | null;
  title_transaction_id: string | null;
  notes: string | null;
};

export function validateCustomerDealNumberInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: CustomerDealNumberValues;
} {
  const errors: Record<string, string> = {};
  const dealNumber = text(body.deal_number).slice(0, 80);
  if (!dealNumber) errors.deal_number = "Deal number is required.";

  const locationId = optionalText(body.dealership_location_id);
  if (locationId && !isUuid(locationId)) {
    errors.dealership_location_id = "Select a valid dealership location.";
  }

  const dealDate = optionalText(body.deal_date);
  if (dealDate) {
    const parsed = new Date(`${dealDate}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dealDate) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dealDate) {
      errors.deal_date = "Enter a valid date.";
    }
  }

  const vehicleId = optionalText(body.vehicle_id);
  if (vehicleId && !isUuid(vehicleId)) {
    errors.vehicle_id = "Select a valid vehicle.";
  }
  const titleTransactionId = optionalText(body.title_transaction_id);
  if (titleTransactionId && !isUuid(titleTransactionId)) {
    errors.title_transaction_id = "Select a valid title transaction.";
  }
  const notes = optionalText(body.notes);
  if (notes && notes.length > 2000) errors.notes = "Notes must be 2000 characters or fewer.";

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      deal_number: dealNumber,
      dealership_location_id: locationId || null,
      deal_date: dealDate || null,
      vehicle_id: vehicleId || null,
      title_transaction_id: titleTransactionId || null,
      notes,
    },
  };
}

const CUSTOMER_DEAL_SELECT = `
  SELECT d.id, d.customer_id, d.deal_number, d.location_id AS dealership_location_id,
         COALESCE(l.name, d.dealership_location) AS dealership_location,
         d.deal_date::text AS deal_date,
         d.vehicle_id,
         CASE WHEN v.id IS NULL THEN NULL ELSE concat_ws(' ', v.year, v.make, v.model) END AS vehicle_label,
         v.vin,
         d.title_transaction_id,
         tt.transaction_type AS title_transaction_type,
         tt.transaction_date::text AS title_transaction_date,
         tt.processing_status AS title_processing_status,
         d.notes, d.created_at, d.updated_at
    FROM deals d
    LEFT JOIN locations l ON l.id = d.location_id
    LEFT JOIN vehicles v ON v.id = d.vehicle_id AND v.deleted_at IS NULL
    LEFT JOIN title_transactions tt ON tt.id = d.title_transaction_id AND tt.deleted_at IS NULL
`;

async function validateDealAssociations(
  client: PoolClient,
  customerId: string,
  values: CustomerDealNumberValues,
): Promise<{ vehicleId: string | null; vehicleLabel: string | null; vin: string | null }> {
  let vehicleId = values.vehicle_id;
  if (values.title_transaction_id) {
    const tx = await client.query<{ id: string; vehicle_id: string }>(
      `SELECT tt.id, tt.vehicle_id
         FROM title_transactions tt
         JOIN vehicles v ON v.id = tt.vehicle_id AND v.deleted_at IS NULL
        WHERE tt.id = $1 AND tt.deleted_at IS NULL
          AND (tt.customer_id = $2 OR v.customer_id = $2
            OR EXISTS (SELECT 1 FROM customer_vehicles cv WHERE cv.customer_id = $2 AND cv.vehicle_id = v.id))
        LIMIT 1`,
      [values.title_transaction_id, customerId],
    );
    if (!tx.rows[0]) {
      throw new ApiError(400, "Select a title transaction linked to this customer.", {
        title_transaction_id: "Select a valid title transaction for this customer.",
      });
    }
    if (!vehicleId) vehicleId = tx.rows[0].vehicle_id;
  }
  let vehicleLabel: string | null = null;
  let vin: string | null = null;
  if (vehicleId) {
    const vehicle = await client.query<{ id: string; label: string; vin: string }>(
      `SELECT v.id, concat_ws(' ', v.year, v.make, v.model) AS label, v.vin
         FROM vehicles v
        WHERE v.id = $1 AND v.deleted_at IS NULL
          AND (v.customer_id = $2 OR EXISTS (SELECT 1 FROM customer_vehicles cv WHERE cv.customer_id = $2 AND cv.vehicle_id = v.id))
        LIMIT 1`,
      [vehicleId, customerId],
    );
    if (!vehicle.rows[0]) {
      throw new ApiError(400, "Select a vehicle associated with this customer.", {
        vehicle_id: "Select a vehicle linked to this customer.",
      });
    }
    vehicleLabel = vehicle.rows[0].label;
    vin = vehicle.rows[0].vin;
  }
  return { vehicleId, vehicleLabel, vin };
}

async function resolveDealNumberLocation(
  client: PoolClient,
  locationId: string | null,
): Promise<{ id: string; name: string } | null> {
  if (!locationId) return null;
  const rows = await client.query<{ id: string; name: string; active: boolean }>(
    "SELECT id, name, active FROM locations WHERE id = $1 LIMIT 1",
    [locationId],
  );
  const location = rows.rows[0];
  if (!location) {
    throw new ApiError(400, "Select a valid dealership location.", {
      dealership_location_id: "Select a valid dealership location.",
    });
  }
  if (!location.active) {
    throw new ApiError(400, "Selected dealership location is inactive.", {
      dealership_location_id: "Select an active dealership location.",
    });
  }
  return { id: location.id, name: location.name };
}

export async function listCustomerDealNumbers(
  customerId: string,
  locationScope: LocationScope = { mode: "all" },
): Promise<CustomerDealNumber[]> {
  if (!isUuid(customerId)) return [];
  const scope = locationScopeClause("COALESCE(d.location_id, v.dealership_location_id)", locationScope, 2);
  return query<CustomerDealNumber>(
    `${CUSTOMER_DEAL_SELECT}
      WHERE d.customer_id = $1 AND ${scope.sql}
      ORDER BY d.deal_date DESC NULLS LAST, d.created_at DESC, d.id DESC`,
    [customerId, ...scope.params],
  );
}

export async function createCustomerDealNumber(
  customerId: string,
  values: CustomerDealNumberValues,
  actor: { id: string; name?: string | null },
): Promise<CustomerDealNumber> {
  if (!isUuid(customerId)) throw new ApiError(404, "Customer not found.");
  let dealId: string;
  try {
    dealId = await withTransaction(async (client) => {
      const customer = await client.query<{ id: string }>("SELECT id FROM customers WHERE id = $1 LIMIT 1", [customerId]);
      if (!customer.rows[0]) throw new ApiError(404, "Customer not found.");
      const location = await resolveDealNumberLocation(client, values.dealership_location_id);
      const duplicate = await client.query<{ id: string }>(
        `SELECT id FROM deals
          WHERE lower(btrim(deal_number)) = lower($1)
          LIMIT 1`,
        [values.deal_number],
      );
      if (duplicate.rows[0]) {
        throw new ApiError(409, "This deal number already exists. Open the existing deal instead of creating a duplicate.", {
          deal_number: "This deal number already exists.",
        });
      }
      const associations = await validateDealAssociations(client, customerId, values);
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO deals
           (deal_number, customer_id, vehicle_id, location_id, dealership_location,
            deal_date, title_transaction_id, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING id`,
        [values.deal_number, customerId, associations.vehicleId, location?.id ?? null, location?.name ?? null,
          values.deal_date, values.title_transaction_id, values.notes, actor.id],
      );
      const newDealId = inserted.rows[0].id;
      if (associations.vehicleId) {
        await client.query(
          `UPDATE vehicles SET deal_id = $2, deal_number = $3
            WHERE id = $1 AND deal_id IS NULL
              AND (customer_id IS NULL OR customer_id = $4)`,
          [associations.vehicleId, newDealId, values.deal_number, customerId],
        );
        await client.query(
          `UPDATE title_records tr SET deal_number = $2
             FROM vehicles v
            WHERE tr.vehicle_id = v.id AND v.id = $1 AND v.deal_id = $3`,
          [associations.vehicleId, values.deal_number, newDealId],
        );
      }
      await logCustomerActivity(
        {
          customerId,
          actorId: actor.id,
          activityType: "customer.deal_number_added",
          description: `Deal number ${values.deal_number} added${location ? ` (${location.name})` : ""}${associations.vin ? ` · ${associations.vin}` : ""}.`,
          metadata: {
            deal_number: values.deal_number,
            dealership_location: location?.name ?? null,
            deal_date: values.deal_date,
            vehicle_id: associations.vehicleId,
            title_transaction_id: values.title_transaction_id,
          },
        },
        client,
      );
      return newDealId;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "This deal number already exists. Open the existing deal instead of creating a duplicate.", {
        deal_number: "This deal number already exists.",
      });
    }
    throw error;
  }
  const rows = await query<CustomerDealNumber>(`${CUSTOMER_DEAL_SELECT} WHERE d.id = $1 AND d.customer_id = $2 LIMIT 1`, [dealId, customerId]);
  if (!rows[0]) throw new ApiError(500, "Unable to load the saved deal number.");
  return rows[0];
}

export async function updateCustomerDealNumber(
  customerId: string,
  dealId: string,
  values: CustomerDealNumberValues,
  actor: { id: string; name?: string | null },
): Promise<CustomerDealNumber> {
  if (!isUuid(customerId) || !isUuid(dealId)) throw new ApiError(404, "Deal number not found.");
  try {
    await withTransaction(async (client) => {
      const currentRows = await client.query<CustomerDealNumber>(
        `${CUSTOMER_DEAL_SELECT} WHERE d.id = $1 AND d.customer_id = $2 FOR UPDATE OF d`,
        [dealId, customerId],
      );
      const current = currentRows.rows[0];
      if (!current) throw new ApiError(404, "Deal number not found.");
      const location = await resolveDealNumberLocation(client, values.dealership_location_id);
      const duplicate = await client.query<{ id: string }>(
        `SELECT id FROM deals
          WHERE id <> $1
            AND lower(btrim(deal_number)) = lower($2)
          LIMIT 1`,
        [dealId, values.deal_number],
      );
      if (duplicate.rows[0]) {
        throw new ApiError(409, "This deal number already exists. Open the existing deal instead of creating a duplicate.", {
          deal_number: "This deal number already exists.",
        });
      }
      const associations = await validateDealAssociations(client, customerId, values);
      await client.query(
        `UPDATE deals
            SET deal_number = $3, location_id = $4, dealership_location = $5,
                deal_date = $6, vehicle_id = $7, title_transaction_id = $8, notes = $9,
                updated_at = now()
          WHERE id = $1 AND customer_id = $2`,
        [dealId, customerId, values.deal_number, location?.id ?? null, location?.name ?? null, values.deal_date,
          associations.vehicleId, values.title_transaction_id, values.notes],
      );
      // Keep the current vehicle/title deal number aligned when this deal is authoritative for that vehicle.
      if (current.vehicle_id && current.vehicle_id !== associations.vehicleId) {
        await client.query(
          `UPDATE vehicles SET deal_id = NULL, deal_number = NULL
            WHERE id = $1 AND deal_id = $2`,
          [current.vehicle_id, dealId],
        );
        await client.query(
          `UPDATE title_records tr SET deal_number = NULL
             FROM vehicles v
            WHERE tr.vehicle_id = v.id AND v.id = $1 AND v.deal_id IS NULL`,
          [current.vehicle_id],
        );
      }
      if (associations.vehicleId) {
        await client.query(
          `UPDATE vehicles SET deal_id = $2, deal_number = $3
            WHERE id = $1 AND deal_id IS NULL
              AND (customer_id IS NULL OR customer_id = $4)`,
          [associations.vehicleId, dealId, values.deal_number, customerId],
        );
        await client.query(
          `UPDATE vehicles v SET deal_number = $2
            WHERE v.id = $1 AND v.deal_id = $3`,
          [associations.vehicleId, values.deal_number, dealId],
        );
        await client.query(
          `UPDATE title_records tr SET deal_number = $2
             FROM vehicles v
            WHERE tr.vehicle_id = v.id AND v.id = $1 AND v.deal_id = $3`,
          [values.deal_number, associations.vehicleId, dealId],
        );
      }
      await logCustomerActivity(
        {
          customerId,
          actorId: actor.id,
          activityType: "customer.deal_number_updated",
          description: `Deal number ${current.deal_number} updated to ${values.deal_number}${location ? ` (${location.name})` : ""}${associations.vin ? ` · ${associations.vin}` : ""}.`,
          metadata: {
            previous: {
              deal_number: current.deal_number,
              dealership_location: current.dealership_location,
              deal_date: current.deal_date,
            },
            deal_number: values.deal_number,
            dealership_location: location?.name ?? null,
            deal_date: values.deal_date,
            vehicle_id: associations.vehicleId,
            title_transaction_id: values.title_transaction_id,
          },
        },
        client,
      );
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "This deal number already exists. Open the existing deal instead of creating a duplicate.", {
        deal_number: "This deal number already exists.",
      });
    }
    throw error;
  }
  const rows = await query<CustomerDealNumber>(`${CUSTOMER_DEAL_SELECT} WHERE d.id = $1 AND d.customer_id = $2 LIMIT 1`, [dealId, customerId]);
  if (!rows[0]) throw new ApiError(404, "Deal number not found.");
  return rows[0];
}

export async function deleteCustomerDealNumber(
  customerId: string,
  dealId: string,
  actor: { id: string; name?: string | null },
): Promise<void> {
  if (!isUuid(customerId) || !isUuid(dealId)) throw new ApiError(404, "Deal number not found.");
  await withTransaction(async (client) => {
    const currentRows = await client.query<CustomerDealNumber>(
      `${CUSTOMER_DEAL_SELECT} WHERE d.id = $1 AND d.customer_id = $2 FOR UPDATE OF d`,
      [dealId, customerId],
    );
    const current = currentRows.rows[0];
    if (!current) throw new ApiError(404, "Deal number not found.");
    const linked = await client.query<{ id: string }>(
      "SELECT id FROM vehicles WHERE deal_id = $1 LIMIT 1",
      [dealId],
    );
    if (linked.rows[0]) {
      throw new ApiError(409, "This deal number is the current deal for a vehicle. Change or clear the deal on that vehicle first.");
    }
    await client.query("DELETE FROM deals WHERE id = $1 AND customer_id = $2", [dealId, customerId]);
    await logCustomerActivity(
      {
        customerId,
        actorId: actor.id,
        activityType: "customer.deal_number_removed",
        description: `Deal number ${current.deal_number} removed${current.dealership_location ? ` (${current.dealership_location})` : ""}.`,
        metadata: {
          deal_number: current.deal_number,
          dealership_location: current.dealership_location,
          deal_date: current.deal_date,
        },
      },
      client,
    );
  });
}

export type CustomerProfileTitleRecord = {
  id: string;
  vehicle_id: string;
  title_status: string;
  title_state: string | null;
  title_number: string | null;
  title_holder: string | null;
  title_location: string | null;
  deal_number: string | null;
  vin: string;
  vehicle_label: string;
  vehicle_status: string;
  is_current_customer: boolean;
  updated_at: string;
};

export type CustomerProfileTransfer = {
  id: string;
  vehicle_id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  deal_number: string | null;
  current_title_state: string | null;
  destination_title_state: string | null;
  date_requested: string;
  date_submitted: string | null;
  bmv_receipt: string | null;
  date_completed: string | null;
  status: string;
  notes: string | null;
  vin: string;
  vehicle_label: string;
  linked_customer_name: string | null;
  purchase_state: string | null;
  purchase_date: string | null;
  delivery_date: string | null;
  customer_documents_missing: string | null;
  assigned_employee_id: string | null;
  assigned_employee_name: string | null;
  dealership_location: string | null;
  tag_type_label: string | null;
  tag_expiration_date: string | null;
  target_completion_date: string | null;
  payment_status: string | null;
  amount_due: string | number | null;
  amount_received: string | number | null;
  missing_tag_expiration: boolean | null;
  payment_window_conflict: boolean | null;
  created_at: string;
};

export type CustomerProfileExpense = {
  id: string;
  expense_date: string;
  description: string;
  category: string;
  amount: string;
  payment_method: string | null;
  vehicle_id: string | null;
  vin_text: string | null;
  dealer_name: string | null;
  notes: string | null;
  vehicle_vin: string | null;
  vehicle_label: string | null;
  receipt_count: number;
  receipt_id: string | null;
  dealership_location: string | null;
  employee_name: string | null;
  deal_number: string | null;
  created_at: string;
};

export type CustomerProfile = {
  customer: Customer;
  vehicles: CustomerProfileVehicle[];
  deals: CustomerProfileDeal[];
  dealNumbers: CustomerDealNumber[];
  titleRecords: CustomerProfileTitleRecord[];
  transfers: CustomerProfileTransfer[];
  expenses: CustomerProfileExpense[];
  documents: Attachment[];
  activities: CustomerActivity[];
};

export async function getCustomerProfile(
  id: string,
  locationScope: LocationScope = { mode: "all" },
): Promise<CustomerProfile | null> {
  const customer = await getCustomer(id);
  if (!customer || !isUuid(id)) return null;

  const vehicleScope = locationScopeClause("v.dealership_location_id", locationScope, 2);
  const dealScope = locationScopeClause("COALESCE(d.location_id, v.dealership_location_id)", locationScope, 2);
  const titleScope = locationScopeClause("v.dealership_location_id", locationScope, 2);
  const transferScope = locationScopeClause(
    "COALESCE(ct.dealership_location_id, v.dealership_location_id)",
    locationScope,
    2,
  );
  const expenseScope = locationScopeClause(
    "COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)",
    locationScope,
    2,
  );
  const dealNumberScope = locationScopeClause(
    "COALESCE(d.location_id, v.dealership_location_id)",
    locationScope,
    2,
  );

  const associatedVehicleIds = `
    SELECT v.id FROM vehicles v WHERE v.customer_id = $1 AND v.deleted_at IS NULL
    UNION
    SELECT cv.vehicle_id FROM customer_vehicles cv
    JOIN vehicles v ON v.id = cv.vehicle_id AND v.deleted_at IS NULL
    WHERE cv.customer_id = $1
  `;

  const [vehicles, deals, dealNumbers, titleRecords, transfers, expenses, documents, activities] = await Promise.all([
    query<CustomerProfileVehicle>(
      `SELECT v.id, v.vin, v.year, v.make, v.model,
              COALESCE(d.deal_number, v.deal_number) AS deal_number,
              v.dealership_location, v.status, v.customer_id,
              (v.customer_id = $1) AS is_current_customer,
              t.title_status, t.title_location, v.updated_at
         FROM vehicles v
         LEFT JOIN deals d ON d.id = v.deal_id
         LEFT JOIN title_records t ON t.vehicle_id = v.id AND t.deleted_at IS NULL
        WHERE v.id IN (${associatedVehicleIds})
          AND v.deleted_at IS NULL
          AND ${vehicleScope.sql}
        ORDER BY v.created_at DESC`,
      [id, ...vehicleScope.params],
    ),
    query<CustomerProfileDeal>(
      `SELECT d.id, d.deal_number, d.vehicle_id, v.vin,
              CASE WHEN v.id IS NULL THEN NULL ELSE concat_ws(' ', v.year, v.make, v.model) END AS vehicle_label,
              COALESCE(l.name, d.dealership_location) AS dealership_location,
              d.created_at
         FROM deals d
         LEFT JOIN vehicles v ON v.id = d.vehicle_id
         LEFT JOIN locations l ON l.id = d.location_id
        WHERE (d.customer_id = $1 OR d.vehicle_id IN (${associatedVehicleIds}))
          AND ${dealScope.sql}
        ORDER BY d.created_at DESC, d.id DESC`,
      [id, ...dealScope.params],
    ),
    query<CustomerDealNumber>(
      `${CUSTOMER_DEAL_SELECT}
        WHERE d.customer_id = $1 AND ${dealNumberScope.sql}
        ORDER BY d.deal_date DESC NULLS LAST, d.created_at DESC, d.id DESC`,
      [id, ...dealNumberScope.params],
    ),
    query<CustomerProfileTitleRecord>(
      `SELECT t.id, t.vehicle_id, t.title_status, t.title_state, t.title_number,
              t.title_holder, t.title_location,
              COALESCE(t.deal_number, v.deal_number) AS deal_number,
              v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
              v.status AS vehicle_status,
              (v.customer_id = $1) AS is_current_customer,
              t.updated_at
         FROM title_records t
         JOIN vehicles v ON v.id = t.vehicle_id
        WHERE t.vehicle_id IN (${associatedVehicleIds})
          AND t.deleted_at IS NULL AND v.deleted_at IS NULL
          AND ${titleScope.sql}
        ORDER BY t.updated_at DESC`,
      [id, ...titleScope.params],
    ),
    query<CustomerProfileTransfer>(
      `SELECT ct.id, ct.vehicle_id, ct.customer_id, ct.customer_name, ct.customer_phone,
              ct.deal_number, ct.current_title_state, ct.destination_title_state,
              ct.date_requested, ct.date_submitted, ct.bmv_receipt, ct.date_completed,
              ct.status, ct.notes, v.vin,
              concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
              NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS linked_customer_name,
              ct.purchase_state, ct.purchase_date::text, ct.delivery_date::text,
              ct.customer_documents_missing, ct.assigned_employee_id, u.name AS assigned_employee_name,
              COALESCE(l.name, ct.dealership_location_name_snapshot, v.dealership_location) AS dealership_location,
              ct.tag_type_label, ct.tag_expiration_date::text, ct.target_completion_date::text,
              ct.payment_status, ct.amount_due, ct.amount_received,
              ct.missing_tag_expiration, ct.payment_window_conflict, ct.created_at
         FROM customer_transfers ct
         JOIN vehicles v ON v.id = ct.vehicle_id
         LEFT JOIN customers c ON c.id = ct.customer_id
         LEFT JOIN users u ON u.id = ct.assigned_employee_id
         LEFT JOIN locations l ON l.id = COALESCE(ct.dealership_location_id, v.dealership_location_id)
        WHERE ct.deleted_at IS NULL AND v.deleted_at IS NULL
          AND (ct.customer_id = $1 OR ct.vehicle_id IN (${associatedVehicleIds}))
          AND ${transferScope.sql}
        ORDER BY ct.date_requested DESC, ct.created_at DESC`,
      [id, ...transferScope.params],
    ),
    query<CustomerProfileExpense>(
      `SELECT e.id, e.expense_date::text, e.description, e.category, e.amount, e.payment_method,
              e.vehicle_id, e.vin_text, e.notes,
              v.vin AS vehicle_vin,
              CASE WHEN v.id IS NULL THEN NULL ELSE concat_ws(' ', v.year, v.make, v.model) END AS vehicle_label,
              d.name AS dealer_name,
              (SELECT COUNT(*)::int FROM attachments a
                WHERE a.entity_type = 'expense' AND a.entity_id = e.id AND a.deleted_at IS NULL) AS receipt_count,
              (SELECT a.id FROM attachments a
                WHERE a.entity_type = 'expense' AND a.entity_id = e.id AND a.deleted_at IS NULL
                ORDER BY a.created_at DESC LIMIT 1) AS receipt_id,
              COALESCE(l.name, v.dealership_location, c.dealership_location) AS dealership_location,
              COALESCE(eu.name, cu.name) AS employee_name,
              COALESCE(v.deal_number, dl.deal_number) AS deal_number,
              e.created_at
         FROM expenses e
         LEFT JOIN vehicles v ON v.id = e.vehicle_id
         LEFT JOIN customers c ON c.id = COALESCE(e.customer_id, v.customer_id)
         LEFT JOIN dealers d ON d.id = e.dealer_id
         LEFT JOIN locations l ON l.id = COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)
         LEFT JOIN users eu ON eu.id = e.employee_id
         LEFT JOIN users cu ON cu.id = e.created_by
         LEFT JOIN deals dl ON dl.id = v.deal_id
        WHERE e.deleted_at IS NULL
          AND (e.customer_id = $1 OR e.vehicle_id IN (${associatedVehicleIds}))
          AND ${expenseScope.sql}
        ORDER BY e.expense_date DESC, e.created_at DESC`,
      [id, ...expenseScope.params],
    ),
    listAttachmentsForCustomer(id),
    listCustomerActivities(id),
  ]);

  const timeline = [...activities];
  if (!timeline.some((entry) => entry.activity_type === "customer.created")) {
    timeline.push({
      id: `created-${customer.id}`,
      customer_id: customer.id,
      activity_type: "customer.created",
      description: "Customer record created.",
      actor_id: null,
      actor_name: null,
      metadata: null,
      created_at: customer.created_at,
    });
  }
  timeline.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return {
    customer,
    vehicles,
    deals,
    dealNumbers,
    titleRecords,
    transfers,
    expenses,
    documents,
    activities: timeline,
  };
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

  const phoneDigits = normalizePhoneDigits(phone);
  const match = await client.query<{ id: string }>(
    `SELECT id FROM customers
      WHERE lower(trim(concat_ws(' ', first_name, last_name))) = lower($1)
        AND ($2 = '' OR CASE
              WHEN length(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')) = 11
                   AND left(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 1) = '1'
              THEN right(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10)
              ELSE regexp_replace(COALESCE(phone, ''), '\\D', '', 'g')
            END = $2)
      ORDER BY created_at
      LIMIT 1`,
    [name, phoneDigits],
  );
  if (match.rows[0]) return match.rows[0].id;

  const { first_name, last_name } = splitName(name);
  const contact = await createContactForRole(
    client,
    "customer",
    {
      first_name,
      last_name,
      business_name: null,
      phone,
      email,
      address_line1: null,
      city: null,
      state: null,
      zip: null,
      notes: null,
      dealership_location: null,
      is_active: true,
    },
    null,
  );
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO customers (first_name, last_name, phone, email, contact_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [first_name, last_name, phone, email, contact.contactId],
  );
  return inserted.rows[0].id;
}

export type CustomerTitleTransactionOption = {
  id: string;
  vehicle_id: string;
  transaction_type: string;
  transaction_date: string;
  processing_status: string | null;
  label: string;
};

export async function listCustomerTitleTransactionOptions(
  customerId: string,
  locationScope: LocationScope = { mode: "all" },
): Promise<CustomerTitleTransactionOption[]> {
  if (!isUuid(customerId)) return [];
  const scope = locationScopeClause("COALESCE(tt.dealership_location_id, v.dealership_location_id)", locationScope, 2);
  return query<CustomerTitleTransactionOption>(
    `SELECT tt.id, tt.vehicle_id, tt.transaction_type, tt.transaction_date::text,
            tt.processing_status,
            concat_ws(' · ', concat_ws(' ', v.year, v.make, v.model), v.vin, tt.transaction_date::text) AS label
       FROM title_transactions tt
       JOIN vehicles v ON v.id = tt.vehicle_id AND v.deleted_at IS NULL
      WHERE tt.deleted_at IS NULL
        AND (tt.customer_id = $1 OR v.customer_id = $1
          OR EXISTS (SELECT 1 FROM customer_vehicles cv WHERE cv.customer_id = $1 AND cv.vehicle_id = v.id))
        AND ${scope.sql}
      ORDER BY tt.transaction_date DESC, tt.created_at DESC
      LIMIT 300`,
    [customerId, ...scope.params],
  );
}
