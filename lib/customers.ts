import type { PoolClient } from "pg";
import { query, withTransaction } from "./db";
import { lockDealGraph } from "./deal-locks";
import { CUSTOMER_NOTE_TYPES, STATE_CODES } from "./constants";
import { isUuid, optionalDate } from "./validation";
import type { Vehicle, DocumentRecord } from "./vehicles";
import type { Expense } from "./expenses";
import type { TotalLossCase } from "./total-loss";

export type Customer = {
  id: string;
  customer_number: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  email: string | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
  needs_review: boolean;
  review_note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  vehicle_count?: number;
  open_title_count?: number;
};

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
};

export type CustomerNote = {
  id: string;
  customer_id: string;
  note_type: string;
  subject: string | null;
  body: string;
  contacted_on: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

export type CustomerVehicle = Vehicle & {
  ownership_relationship: string;
  ownership_current: boolean;
};

export type CustomerDeal = {
  id: string;
  deal_number: string;
  customer_id: string | null;
  vehicle_id: string | null;
  location_id: string | null;
  purchase_date: string | null;
  sale_date: string | null;
  needs_review: boolean;
  review_note: string | null;
  created_at: string;
  updated_at: string;
  location_name: string | null;
  vin: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
};

export type CustomerActivity = {
  id: string;
  kind: string;
  title: string;
  detail: string;
  date: string;
  href: string;
};

export type CustomerListFilters = {
  search?: string;
  page?: number;
  pageSize?: number;
};

export type CustomerListResult = {
  customers: Customer[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export { CUSTOMER_NOTE_TYPES };

export function customerDisplayName(customer: Pick<Customer, "first_name" | "last_name">): string {
  return `${customer.first_name} ${customer.last_name}`.trim();
}

export function normalizeCustomerName(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`.trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeCustomerPhone(phone: string | null): string {
  return (phone ?? "").replace(/\D/g, "").slice(-10);
}

export function normalizeCustomerEmail(email: string | null): string {
  return (email ?? "").trim().toLowerCase();
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown): string | null {
  const result = text(value);
  return result.length > 0 ? result : null;
}

type Validation =
  | { ok: true; values: CustomerValues }
  | { ok: false; errors: Record<string, string> };

export function validateCustomer(body: Record<string, unknown>): Validation {
  const errors: Record<string, string> = {};

  const firstName = text(body.first_name);
  if (!firstName) errors.first_name = "First name is required.";
  else if (firstName.length > 100) errors.first_name = "First name must be 100 characters or fewer.";

  const lastName = text(body.last_name);
  if (lastName.length > 100) errors.last_name = "Last name must be 100 characters or fewer.";

  const phone = optionalText(body.phone);
  if (phone && phone.length > 40) errors.phone = "Phone must be 40 characters or fewer.";

  const email = optionalText(body.email);
  if (email && email.length > 200) errors.email = "Email must be 200 characters or fewer.";
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid email address.";

  const addressLine1 = optionalText(body.address_line1);
  if (addressLine1 && addressLine1.length > 200) errors.address_line1 = "Address must be 200 characters or fewer.";

  const city = optionalText(body.city);
  if (city && city.length > 100) errors.city = "City must be 100 characters or fewer.";

  const state = optionalText(body.state)?.toUpperCase() ?? null;
  if (state && !STATE_CODES.includes(state as (typeof STATE_CODES)[number])) {
    errors.state = "Select a valid US state.";
  }

  const zip = optionalText(body.zip);
  if (zip && zip.length > 12) errors.zip = "ZIP must be 12 characters or fewer.";

  const notes = optionalText(body.notes);
  if (notes && notes.length > 5000) errors.notes = "Notes must be 5000 characters or fewer.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    values: {
      first_name: firstName,
      last_name: lastName,
      phone,
      email,
      address_line1: addressLine1,
      city,
      state,
      zip,
      notes,
    },
  };
}

export async function listCustomers(filters: CustomerListFilters = {}): Promise<CustomerListResult> {
  const search = (filters.search ?? "").trim().slice(0, 120);
  const requestedPage = filters.page ?? 1;
  const requestedPageSize = filters.pageSize ?? 25;
  const page = Number.isFinite(requestedPage) ? Math.max(Math.floor(requestedPage), 1) : 1;
  const pageSize = Number.isFinite(requestedPageSize)
    ? Math.min(Math.max(Math.floor(requestedPageSize), 1), 100)
    : 25;
  const phoneSearch = search.replace(/\D/g, "");
  const params = [search ? `%${search}%` : "", phoneSearch ? `%${phoneSearch}%` : ""];
  const where = `
    WHERE ($1 = '' OR (
      lower(first_name || ' ' || last_name) ILIKE $1 OR
      lower(coalesce(email, '')) ILIKE $1 OR
      regexp_replace(coalesce(phone, ''), '\\D', '', 'g') ILIKE $2 OR
      customer_number ILIKE $1 OR
      lower(coalesce(city, '')) ILIKE $1
    ))
  `;

  const [customers, countRows] = await Promise.all([
    query<Customer>(
      `SELECT c.*,
              (SELECT COUNT(*)::int FROM vehicles v WHERE v.customer_id = c.id) AS vehicle_count,
              (SELECT COUNT(*)::int FROM vehicles v
                WHERE v.customer_id = c.id AND v.status <> 'completed') AS open_title_count
         FROM customers c ${where}
        ORDER BY c.updated_at DESC, c.created_at DESC
        LIMIT $3 OFFSET $4`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM customers ${where}`, params),
  ]);

  const total = countRows[0]?.total ?? 0;
  return {
    customers,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getCustomer(id: string): Promise<Customer | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Customer>("SELECT * FROM customers WHERE id = $1 LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function findCustomerDuplicates(values: CustomerValues): Promise<Customer[]> {
  const name = normalizeCustomerName(values.first_name, values.last_name);
  const phone = normalizeCustomerPhone(values.phone);
  const email = normalizeCustomerEmail(values.email);
  const state = (values.state ?? "").toUpperCase();
  if (!name && !phone && !email) return [];

  return query<Customer>(
    `SELECT * FROM customers
      WHERE ($1 <> '' AND lower(coalesce(email, '')) = $1)
         OR ($2 <> '' AND right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = $2)
         OR ($3 <> '' AND lower(regexp_replace(trim(first_name || ' ' || last_name), '\\s+', ' ', 'g')) = $3
             AND ($4 = '' OR upper(coalesce(state, '')) = $4))
      ORDER BY created_at ASC
      LIMIT 5`,
    [email, phone, name, state],
  );
}

export async function createCustomer(values: CustomerValues, userId: string): Promise<Customer> {
  const inserted = await query<Customer>(
    `INSERT INTO customers
       (first_name, last_name, phone, email, address_line1, city, state, zip, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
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
      userId,
    ],
  );
  return inserted[0];
}

export async function updateCustomer(id: string, values: CustomerValues): Promise<Customer | null> {
  return withTransaction(async (client) => {
    const updated = await client.query<Customer>(
      `UPDATE customers SET
         first_name = $2, last_name = $3, phone = $4, email = $5,
         address_line1 = $6, city = $7, state = $8, zip = $9, notes = $10
       WHERE id = $1
       RETURNING *`,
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
      ],
    );
    const customer = updated.rows[0];
    if (!customer) return null;

    // Keep the legacy display fields on linked records in sync. The vehicle's
    // title state is separate from the customer's address state, so leave it alone.
    const displayName = `${values.first_name} ${values.last_name}`.trim();
    await client.query(
      `UPDATE vehicles
          SET customer_name = $2, customer_phone = $3, customer_email = $4
        WHERE customer_id = $1`,
      [id, displayName, values.phone, values.email],
    );
    await client.query("UPDATE expenses SET customer_name = $2 WHERE customer_id = $1", [id, displayName]);
    return customer;
  });
}

export async function deleteCustomer(id: string): Promise<boolean> {
  return withTransaction(async (client) => {
    await lockDealGraph(client);
    const existing = await client.query<{ id: string }>(
      "SELECT id FROM customers WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!existing.rows[0]) return false;

    // Clear the legacy display copies before the customer link disappears, so a
    // later vehicle save does not recreate the deleted customer from its name.
    await client.query(
      `UPDATE vehicles
          SET customer_name = NULL, customer_phone = NULL, customer_email = NULL
        WHERE customer_id = $1`,
      [id],
    );
    await client.query(
      `UPDATE expenses e
          SET customer_name = NULL
        WHERE e.customer_id = $1
           OR (
             e.customer_id IS NULL
             AND e.customer_name IS NOT NULL
             AND EXISTS (
               SELECT 1
                 FROM expense_vehicles ev
                 JOIN vehicles v ON v.id = ev.vehicle_id
                WHERE ev.expense_id = e.id AND v.customer_id = $1
             )
             AND lower(trim(e.customer_name)) = (
               SELECT lower(trim(first_name || ' ' || last_name))
                 FROM customers
                WHERE id = $1
             )
           )`,
      [id],
    );

    // Customer notes and ownership links cascade. Vehicles, deals, expenses and
    // documents keep their records; their customer link is cleared instead.
    await client.query("DELETE FROM customers WHERE id = $1", [id]);
    return true;
  });
}

export function validateCustomerNote(body: Record<string, unknown>):
  | { ok: true; values: { note_type: string; subject: string | null; body: string; contacted_on: string } }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const noteType = text(body.note_type) || "note";
  if (!CUSTOMER_NOTE_TYPES.some((entry) => entry.value === noteType)) {
    errors.note_type = "Select a valid note type.";
  }
  const subject = optionalText(body.subject);
  if (subject && subject.length > 200) errors.subject = "Subject must be 200 characters or fewer.";
  const bodyText = text(body.body);
  if (!bodyText) errors.body = "Enter the note or communication details.";
  else if (bodyText.length > 5000) errors.body = "Details must be 5000 characters or fewer.";
  const contactedOn = optionalDate(body.contacted_on, "contacted_on", errors);
  if (!contactedOn && !errors.contacted_on) errors.contacted_on = "Contact date is required.";
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    values: {
      note_type: noteType,
      subject,
      body: bodyText,
      contacted_on: contactedOn as string,
    },
  };
}

export async function getCustomerNotes(customerId: string): Promise<CustomerNote[]> {
  return query<CustomerNote>(
    `SELECT n.*, u.name AS created_by_name
       FROM customer_notes n
       LEFT JOIN users u ON u.id = n.created_by
      WHERE n.customer_id = $1
      ORDER BY n.contacted_on DESC, n.created_at DESC`,
    [customerId],
  );
}

export async function addCustomerNote(
  customerId: string,
  values: {
    note_type: string;
    subject: string | null;
    body: string;
    contacted_on: string;
  },
  userId: string,
): Promise<CustomerNote> {
  const inserted = await query<CustomerNote>(
    `INSERT INTO customer_notes (customer_id, note_type, subject, body, contacted_on, created_by)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [customerId, values.note_type, values.subject, values.body, values.contacted_on, userId],
  );
  const user = await query<{ name: string }>("SELECT name FROM users WHERE id = $1", [userId]);
  return { ...inserted[0], created_by_name: user[0]?.name ?? null };
}

export async function getCustomerVehicles(customerId: string): Promise<CustomerVehicle[]> {
  return query<CustomerVehicle>(
    `SELECT v.*, l.location_name,
            COALESCE(cv.relationship, 'current_owner') AS ownership_relationship,
            COALESCE(cv.is_current, true) AS ownership_current
       FROM vehicles v
       JOIN locations l ON l.id = v.location_id
       LEFT JOIN customer_vehicles cv
         ON cv.vehicle_id = v.id AND cv.customer_id = $1
      WHERE v.customer_id = $1 OR cv.customer_id = $1
      ORDER BY COALESCE(cv.is_current, true) DESC, v.date_added DESC, v.created_at DESC`,
    [customerId],
  );
}

export async function getCustomerDeals(customerId: string): Promise<CustomerDeal[]> {
  return query<CustomerDeal>(
    `SELECT d.*, l.location_name, v.vin, v.year, v.make, v.model
       FROM deals d
       LEFT JOIN locations l ON l.id = d.location_id
       LEFT JOIN vehicles v ON v.id = d.vehicle_id
      WHERE (d.customer_id = $1
         OR d.vehicle_id IN (SELECT id FROM vehicles WHERE customer_id = $1)
         OR d.id IN (
           SELECT dv.deal_id FROM deal_vehicles dv
           JOIN vehicles v ON v.id = dv.vehicle_id
           WHERE v.customer_id = $1
         ))
        AND (d.vehicle_id IS NOT NULL OR EXISTS (SELECT 1 FROM deal_vehicles dv WHERE dv.deal_id = d.id))
      ORDER BY COALESCE(d.purchase_date, d.created_at::date) DESC, d.created_at DESC`,
    [customerId],
  );
}

export async function getDeal(id: string): Promise<CustomerDeal | null> {
  if (!isUuid(id)) return null;
  const rows = await query<CustomerDeal>(
    `SELECT d.*, l.location_name, v.vin, v.year, v.make, v.model
       FROM deals d
       LEFT JOIN locations l ON l.id = d.location_id
       LEFT JOIN vehicles v ON v.id = d.vehicle_id
      WHERE d.id = $1 LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function getDealForVehicle(vehicleId: string): Promise<CustomerDeal | null> {
  const rows = await query<CustomerDeal>(
    `SELECT d.*, l.location_name, v.vin, v.year, v.make, v.model
       FROM deals d
       LEFT JOIN locations l ON l.id = d.location_id
       LEFT JOIN vehicles v ON v.id = d.vehicle_id
      WHERE d.vehicle_id = $1
         OR d.id IN (SELECT deal_id FROM vehicles WHERE id = $1 AND deal_id IS NOT NULL)
      ORDER BY d.created_at DESC
      LIMIT 1`,
    [vehicleId],
  );
  return rows[0] ?? null;
}

export async function getCustomerTotalLossCases(customerId: string): Promise<TotalLossCase[]> {
  return query<TotalLossCase>(
    `SELECT c.*, v.vin, v.year, v.make, v.model, v.customer_name, v.customer_phone,
            v.customer_email, v.state AS customer_state, v.deal_number, v.location_id,
            v.status AS vehicle_status, v.title_number, v.purchase_date, v.bmv_state,
            l.location_name
       FROM total_loss_cases c
       JOIN vehicles v ON v.id = c.vehicle_id
       JOIN locations l ON l.id = v.location_id
      WHERE v.customer_id = $1
      ORDER BY c.updated_at DESC, c.created_at DESC`,
    [customerId],
  );
}

export async function getCustomerExpenses(customerId: string): Promise<Expense[]> {
  return query<Expense>(
    `SELECT e.*, l.location_name,
       COALESCE((
         SELECT json_agg(json_build_object(
           'id', v.id, 'vin', v.vin, 'year', v.year, 'make', v.make,
           'model', v.model, 'customer_name', v.customer_name
         ) ORDER BY v.created_at)
         FROM expense_vehicles ev2 JOIN vehicles v ON v.id = ev2.vehicle_id
         WHERE ev2.expense_id = e.id
       ), '[]'::json) AS vehicles,
       (SELECT COUNT(*)::int FROM documents d WHERE d.expense_id = e.id) AS receipt_count
     FROM expenses e
     LEFT JOIN locations l ON l.id = e.location_id
     WHERE e.customer_id = $1
        OR e.id IN (
          SELECT ev.expense_id
            FROM expense_vehicles ev
            JOIN vehicles v ON v.id = ev.vehicle_id
           WHERE v.customer_id = $1
        )
     ORDER BY e.expense_date DESC, e.created_at DESC`,
    [customerId],
  );
}

export async function getCustomerDocuments(customerId: string): Promise<DocumentRecord[]> {
  return query<DocumentRecord>(
    `SELECT d.*, u.name AS uploaded_by_name
       FROM documents d
       LEFT JOIN users u ON u.id = d.uploaded_by
             WHERE d.customer_id = $1
         OR d.deal_id IN (SELECT id FROM deals WHERE customer_id = $1)
         OR d.vehicle_id IN (SELECT id FROM vehicles WHERE customer_id = $1)
         OR d.expense_id IN (
           SELECT e.id FROM expenses e
            WHERE e.customer_id = $1
               OR e.id IN (
                 SELECT ev.expense_id FROM expense_vehicles ev
                 JOIN vehicles v ON v.id = ev.vehicle_id
                 WHERE v.customer_id = $1
               )
         )
         OR d.total_loss_id IN (
           SELECT c.id FROM total_loss_cases c
           JOIN vehicles v ON v.id = c.vehicle_id
           WHERE v.customer_id = $1
         )
      ORDER BY d.created_at DESC`,
    [customerId],
  );
}

export type CustomerProfile = {
  customer: Customer;
  vehicles: CustomerVehicle[];
  deals: CustomerDeal[];
  notes: CustomerNote[];
  totalLossCases: TotalLossCase[];
  documents: DocumentRecord[];
  expenses: Expense[];
};

/** Load every record shown on a customer profile in one round trip. */
export async function getCustomerProfile(customerId: string): Promise<CustomerProfile | null> {
  if (!isUuid(customerId)) return null;
  const customer = await getCustomer(customerId);
  if (!customer) return null;
  const [vehicles, deals, notes, totalLossCases, documents, expenses] = await Promise.all([
    getCustomerVehicles(customerId),
    getCustomerDeals(customerId),
    getCustomerNotes(customerId),
    getCustomerTotalLossCases(customerId),
    getCustomerDocuments(customerId),
    getCustomerExpenses(customerId),
  ]);
  return { customer, vehicles, deals, notes, totalLossCases, documents, expenses };
}

export function buildCustomerCounts(profile: CustomerProfile) {
  return {
    vehicles: profile.vehicles.length,
    deals: profile.deals.length,
    titles: profile.vehicles.filter((vehicle) => vehicle.title_number || vehicle.status !== "ready_to_process").length,
    totalLoss: profile.totalLossCases.length,
    documents: profile.documents.length,
    expenses: profile.expenses.length,
    notes: profile.notes.length,
  };
}

export function buildCustomerActivity(profile: CustomerProfile): CustomerActivity[] {
  const { customer, vehicles, deals, notes, totalLossCases, documents, expenses } = profile;
  const activity: CustomerActivity[] = [
    {
      id: `customer-${customer.id}`,
      kind: "customer",
      title: "Customer record created",
      detail: customer.customer_number,
      date: customer.created_at,
      href: `/customers/${customer.id}`,
    },
  ];

  for (const vehicle of vehicles) {
    activity.push({
      id: `vehicle-${vehicle.id}`,
      kind: "vehicle",
      title: `Vehicle ${vehicle.year} ${vehicle.make} ${vehicle.model}`,
      detail: `${vehicle.vin} · ${vehicle.location_name}`,
      date: vehicle.created_at,
      href: `/vehicles/${vehicle.id}`,
    });
  }
  for (const deal of deals) {
    activity.push({
      id: `deal-${deal.id}`,
      kind: "deal",
      title: `Deal ${deal.deal_number}`,
      detail: deal.vin ? `VIN ${deal.vin}` : "Deal record",
      date: deal.created_at,
      href: `/deals/${deal.id}`,
    });
  }
  for (const note of notes) {
    activity.push({
      id: `note-${note.id}`,
      kind: "note",
      title: `${CUSTOMER_NOTE_TYPES.find((entry) => entry.value === note.note_type)?.label ?? "Note"}${note.subject ? `: ${note.subject}` : ""}`,
      detail: note.body,
      date: note.created_at,
      href: `/customers/${customer.id}?tab=notes`,
    });
  }
  for (const totalLoss of totalLossCases) {
    activity.push({
      id: `total-loss-${totalLoss.id}`,
      kind: "total_loss",
      title: `Total-loss claim${totalLoss.claim_number ? ` ${totalLoss.claim_number}` : ""}`,
      detail: `${totalLoss.insurance_company} · ${totalLoss.vin}`,
      date: totalLoss.created_at,
      href: `/total-loss/${totalLoss.id}`,
    });
  }
  for (const document of documents) {
    activity.push({
      id: `document-${document.id}`,
      kind: "document",
      title: `Document uploaded: ${document.original_filename}`,
      detail: document.document_category.replaceAll("_", " "),
      date: document.created_at,
      href: `/documents?search=${encodeURIComponent(document.original_filename)}`,
    });
  }
  for (const expense of expenses) {
    activity.push({
      id: `expense-${expense.id}`,
      kind: "expense",
      title: `Expense: ${expense.description}`,
      detail: `$${Number(expense.amount).toFixed(2)} · ${expense.expense_date}`,
      date: expense.expense_date,
      href: `/expenses/${expense.id}`,
    });
  }

  return activity
    .sort((a, b) => {
      const aTime = new Date(a.date).getTime();
      const bTime = new Date(b.date).getTime();
      return (Number.isNaN(bTime) ? 0 : bTime) - (Number.isNaN(aTime) ? 0 : aTime);
    })
    .slice(0, 60);
}

function splitName(name: string): { first_name: string; last_name: string } {
  const cleaned = name.trim().replace(/\s+/g, " ");
  const firstSpace = cleaned.indexOf(" ");
  if (firstSpace === -1) return { first_name: cleaned, last_name: "" };
  return {
    first_name: cleaned.slice(0, firstSpace),
    last_name: cleaned.slice(firstSpace + 1),
  };
}

/**
 * Called inside vehicle and total-loss transactions. It first looks for an
 * exact email, phone or name+state match; otherwise it creates one customer and
 * links the vehicle. This is what prevents new records from bypassing the
 * central customer area.
 */
/**
 * Central ownership write. Demotes any other current owner before creating or
 * refreshing the selected customer's current-owner row. Call inside a
 * transaction whenever the caller is already updating the vehicle.
 */
export async function linkVehicleToCustomer(
  client: PoolClient,
  vehicleId: string,
  customerId: string,
  relationship = "current_owner",
  syncDisplay = false,
): Promise<void> {
  await client.query(
    `UPDATE customer_vehicles
        SET is_current = false,
            relationship = CASE WHEN relationship = 'current_owner' THEN 'previous_owner' ELSE relationship END,
            end_date = COALESCE(end_date, CURRENT_DATE)
      WHERE vehicle_id = $1
        AND customer_id <> $2
        AND is_current = true`,
    [vehicleId, customerId],
  );
  await client.query(
    `INSERT INTO customer_vehicles (customer_id, vehicle_id, relationship, is_current)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (customer_id, vehicle_id)
     DO UPDATE SET relationship = EXCLUDED.relationship,
                   is_current = EXCLUDED.is_current,
                   end_date = NULL`,
    [customerId, vehicleId, relationship, relationship === "current_owner"],
  );
  if (syncDisplay) {
    // A new sale replaces the legacy display fields too, so the title record
    // and the ownership history never show different owners.
    await client.query(
      `UPDATE vehicles v
          SET customer_id = $2,
              customer_name = trim(c.first_name || ' ' || c.last_name),
              customer_phone = c.phone,
              customer_email = c.email,
              sale_status = 'sold'
         FROM customers c
        WHERE v.id = $1 AND c.id = $2`,
      [vehicleId, customerId],
    );
    return;
  }
  await client.query("UPDATE vehicles SET customer_id = $2 WHERE id = $1", [vehicleId, customerId]);
}

/** Clear the current ownership row without deleting its history. */
export async function unlinkVehicleCustomer(client: PoolClient, vehicleId: string): Promise<void> {
  await client.query(
    `UPDATE customer_vehicles
        SET is_current = false,
            relationship = CASE WHEN relationship = 'current_owner' THEN 'previous_owner' ELSE relationship END,
            end_date = COALESCE(end_date, CURRENT_DATE)
      WHERE vehicle_id = $1
        AND is_current = true`,
    [vehicleId],
  );
  await client.query("UPDATE vehicles SET customer_id = NULL WHERE id = $1", [vehicleId]);
}

export async function ensureCustomerForVehicle(
  client: PoolClient,
  vehicle: {
    id: string;
    customer_name: string | null;
    customer_phone: string | null;
    customer_email: string | null;
    state: string | null;
  },
  userId: string | null,
): Promise<string | null> {
  const name = (vehicle.customer_name ?? "").trim();
  if (!name) {
    await unlinkVehicleCustomer(client, vehicle.id);
    return null;
  }

  const { first_name, last_name } = splitName(name);
  const phone = normalizeCustomerPhone(vehicle.customer_phone);
  const email = normalizeCustomerEmail(vehicle.customer_email);
  const state = (vehicle.state ?? "").toUpperCase() || null;
  const nameKey = normalizeCustomerName(first_name, last_name);

  const matches = await client.query<Customer>(
    `SELECT * FROM customers
      WHERE ($1 <> '' AND lower(coalesce(email, '')) = $1)
         OR ($2 <> '' AND right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = $2)
         OR ($3 <> '' AND lower(regexp_replace(trim(first_name || ' ' || last_name), '\\s+', ' ', 'g')) = $3
             AND ($4 = '' OR upper(coalesce(state, '')) = $4))
      ORDER BY created_at ASC
      LIMIT 1`,
    [email, phone, nameKey, state],
  );

  let customerId = matches.rows[0]?.id ?? null;
  if (!customerId) {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO customers
         (first_name, last_name, phone, email, state, needs_review, review_note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id`,
      [
        first_name,
        last_name,
        phone,
        email,
        state,
        !phone && !email,
        !phone && !email ? "Created from a vehicle record without an email or phone; verify the customer identity." : null,
        userId,
      ],
    );
    customerId = inserted.rows[0].id;
  }

  await linkVehicleToCustomer(client, vehicle.id, customerId);
  return customerId;
}

export async function linkCustomerVehicle(
  customerId: string,
  vehicleId: string,
  relationship = "current_owner",
): Promise<void> {
  await withTransaction((client) => linkVehicleToCustomer(client, vehicleId, customerId, relationship));
}
