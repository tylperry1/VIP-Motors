import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { VEHICLE_STATUSES } from "./constants";
import { query, withTransaction } from "./db";
import { isUuid, normalizeVin, optionalText, text, validateVin } from "./validation";

export type Vehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  body_style: string | null;
  exterior_color: string | null;
  deal_number: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  dealership_location: string;
  vehicle_location: string;
  status: string;
  notes: string | null;
  title_record_id: string;
  title_status: string;
  title_state: string | null;
  title_number: string | null;
  title_holder: string | null;
  title_location: string | null;
  date_received: string | null;
  date_sent: string | null;
  date_returned: string | null;
  title_tracking_number: string | null;
  title_notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type VehicleOption = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  label: string;
  deal_number?: string | null;
  title_state?: string | null;
};

export type VehicleValues = {
  vin: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  body_style: string | null;
  exterior_color: string | null;
  deal_number: string | null;
  customer_id: string | null;
  dealership_location: string;
  vehicle_location: string;
  status: string;
  notes: string | null;
};

const SELECT = `
  SELECT v.id, v.vin, v.year, v.make, v.model, v.trim, v.body_style, v.exterior_color,
         v.deal_number, v.customer_id,
         NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
         c.phone AS customer_phone,
         v.dealership_location, v.vehicle_location, v.status, v.notes,
         v.created_by, v.created_at, v.updated_at,
         t.id AS title_record_id, t.title_status, t.title_state, t.title_number,
         t.title_holder, t.title_location, t.date_received, t.date_sent, t.date_returned,
         t.tracking_number AS title_tracking_number, t.notes AS title_notes
    FROM vehicles v
    LEFT JOIN customers c ON c.id = v.customer_id
    JOIN title_records t ON t.vehicle_id = v.id
`;

export type VehicleFilters = {
  search?: string;
  status?: string;
  holder?: string;
  titleStatus?: string;
  location?: string;
  page?: number;
  pageSize?: number;
};

function buildWhere(filters: VehicleFilters) {
  const search = (filters.search ?? "").trim().slice(0, 100);
  const status = filters.status && VEHICLE_STATUSES.values.includes(filters.status) ? filters.status : "";
  const holder = (filters.holder ?? "").trim();
  const titleStatus = (filters.titleStatus ?? "").trim();
  const location = (filters.location ?? "").trim().slice(0, 100);
  const page = Number.isFinite(filters.page ?? 1) ? Math.max(Math.floor(filters.page ?? 1), 1) : 1;
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
  const params = [search ? `%${search}%` : "", status, holder, titleStatus, location ? `%${location}%` : ""];
  const where = `
    WHERE ($1 = '' OR
      v.vin ILIKE $1 OR regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE $1 OR
      v.make ILIKE $1 OR v.model ILIKE $1 OR COALESCE(v.trim, '') ILIKE $1 OR
      v.year::text ILIKE $1 OR COALESCE(v.deal_number, '') ILIKE $1 OR
      CONCAT(v.year, ' ', v.make, ' ', v.model) ILIKE $1 OR
      COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $1 OR
      COALESCE(c.phone, '') ILIKE $1 OR COALESCE(t.title_number, '') ILIKE $1 OR
      COALESCE(t.title_location, '') ILIKE $1 OR COALESCE(t.title_holder, '') ILIKE $1 OR
      COALESCE(v.notes, '') ILIKE $1)
    AND ($2 = '' OR v.status = $2)
    AND ($3 = '' OR t.title_holder = $3)
    AND ($4 = '' OR t.title_status = $4)
    AND ($5 = '' OR v.dealership_location ILIKE $5 OR v.vehicle_location ILIKE $5)
  `;
  return { params, where, page, pageSize };
}

export async function listVehicles(filters: VehicleFilters): Promise<{
  vehicles: Vehicle[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const { params, where, page, pageSize } = buildWhere(filters);
  const [rows, countRows] = await Promise.all([
    query<Vehicle>(
      `${SELECT} ${where} ORDER BY v.created_at DESC LIMIT $6 OFFSET $7`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
         FROM vehicles v
         LEFT JOIN customers c ON c.id = v.customer_id
         JOIN title_records t ON t.vehicle_id = v.id
         ${where}`,
      params,
    ),
  ]);
  const total = countRows[0]?.total ?? 0;
  return { vehicles: rows, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function getVehicle(id: string): Promise<Vehicle | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Vehicle>(`${SELECT} WHERE v.id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function searchVehicleOptions(search = ""): Promise<VehicleOption[]> {
  const term = search.trim().slice(0, 100);
  const rows = await query<VehicleOption>(
    `SELECT v.id, v.vin, v.year, v.make, v.model, concat_ws(' ', v.year, v.make, v.model) AS label,
            v.deal_number, t.title_state
       FROM vehicles v
       JOIN title_records t ON t.vehicle_id = v.id
      WHERE ($1 = ''
        OR v.vin ILIKE $1
        OR v.make ILIKE $1 OR v.model ILIKE $1 OR v.year::text ILIKE $1
        OR COALESCE(v.deal_number, '') ILIKE $1)
      ORDER BY v.created_at DESC
      LIMIT 100`,
    [term ? `%${term}%` : ""],
  );
  return rows;
}

export function validateVehicleInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: VehicleValues;
} {
  const errors: Record<string, string> = {};

  const rawVin = text(body.vin);
  const allowNonstandard = body.nonstandardVin === true || body.nonstandardVin === "true";
  const vinProblem = validateVin(rawVin, allowNonstandard);
  if (vinProblem) errors.vin = vinProblem;

  const yearNumber = Number(text(body.year));
  if (!text(body.year)) errors.year = "Year is required.";
  else if (!Number.isInteger(yearNumber) || yearNumber < 1885 || yearNumber > 2100) {
    errors.year = "Year must be a whole number between 1885 and 2100.";
  }

  const make = text(body.make);
  if (!make) errors.make = "Make is required.";
  else if (make.length > 80) errors.make = "Make must be 80 characters or fewer.";

  const model = text(body.model);
  if (!model) errors.model = "Model is required.";
  else if (model.length > 80) errors.model = "Model must be 80 characters or fewer.";

  const limit = (value: unknown, field: string, label: string, max: number): string | null => {
    const result = optionalText(value);
    if (result && result.length > max) errors[field] = `${label} must be ${max} characters or fewer.`;
    return result;
  };

  const trim = limit(body.trim, "trim", "Trim", 80);
  const body_style = limit(body.body_style, "body_style", "Body style", 80);
  const exterior_color = limit(body.exterior_color, "exterior_color", "Exterior color", 60);
  const deal_number = limit(body.deal_number, "deal_number", "Deal number", 60);

  const customer_id = optionalText(body.customer_id);
  if (customer_id && !isUuid(customer_id)) errors.customer_id = "Select a valid customer.";

  const dealership_location = text(body.dealership_location).slice(0, 120);
  if (!dealership_location) errors.dealership_location = "Dealership location is required.";

  const vehicle_location = text(body.vehicle_location).slice(0, 120);
  if (!vehicle_location) errors.vehicle_location = "Vehicle location is required.";

  const status = text(body.status) || "in_inventory";
  if (!VEHICLE_STATUSES.values.includes(status)) errors.status = "Select a valid vehicle status.";

  const notes = limit(body.notes, "notes", "Notes", 5000);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      vin: normalizeVin(rawVin),
      year: Number.isFinite(yearNumber) ? yearNumber : 0,
      make,
      model,
      trim,
      body_style,
      exterior_color,
      deal_number,
      customer_id,
      dealership_location,
      vehicle_location,
      status,
      notes,
    },
  };
}

async function assertCustomer(client: PoolClient, customerId: string | null) {
  if (!customerId) return;
  const found = await client.query<{ id: string }>("SELECT id FROM customers WHERE id = $1 LIMIT 1", [customerId]);
  if (!found.rows[0]) throw new ApiError(400, "Selected customer not found.", { customer_id: "Customer not found." });
}

export async function createVehicle(values: VehicleValues, userId: string): Promise<string> {
  try {
    return await withTransaction(async (client) => {
      await assertCustomer(client, values.customer_id);
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO vehicles
           (vin, year, make, model, trim, body_style, exterior_color, deal_number, customer_id,
            dealership_location, vehicle_location, status, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING id`,
        [
          values.vin,
          values.year,
          values.make,
          values.model,
          values.trim,
          values.body_style,
          values.exterior_color,
          values.deal_number,
          values.customer_id,
          values.dealership_location,
          values.vehicle_location,
          values.status,
          values.notes,
          userId,
        ],
      );
      const id = inserted.rows[0].id;
      await client.query(
        `INSERT INTO title_records (vehicle_id, title_status, title_location)
         VALUES ($1, 'waiting_to_receive', $2)`,
        [id, values.dealership_location],
      );
      return id;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "A vehicle with this VIN already exists.", { vin: "This VIN is already on file." });
    }
    throw error;
  }
}

export async function updateVehicle(id: string, values: VehicleValues): Promise<void> {
  if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
  try {
    await withTransaction(async (client) => {
      const existing = await client.query<{ id: string }>("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [id]);
      if (!existing.rows[0]) throw new ApiError(404, "Vehicle not found.");
      await assertCustomer(client, values.customer_id);
      await client.query(
        `UPDATE vehicles
            SET vin = $2, year = $3, make = $4, model = $5, trim = $6, body_style = $7,
                exterior_color = $8, deal_number = $9, customer_id = $10,
                dealership_location = $11, vehicle_location = $12, status = $13, notes = $14
          WHERE id = $1`,
        [
          id,
          values.vin,
          values.year,
          values.make,
          values.model,
          values.trim,
          values.body_style,
          values.exterior_color,
          values.deal_number,
          values.customer_id,
          values.dealership_location,
          values.vehicle_location,
          values.status,
          values.notes,
        ],
      );
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "Another vehicle already uses this VIN.", { vin: "This VIN is already on file." });
    }
    throw error;
  }
}
