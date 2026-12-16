import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { STATE_CODES, TRANSFER_STATUSES } from "./constants";
import { query, withTransaction } from "./db";
import { findOrCreateCustomer } from "./customers";
import { applyCustomerTransferCompletion } from "./titles";
import { isUuid, optionalDate, optionalText, text } from "./validation";

export type CustomerTransfer = {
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
  created_at: string;
  updated_at: string;
  vin?: string;
  vehicle_label?: string;
  vehicle_year?: number;
  vehicle_make?: string;
  vehicle_model?: string;
  linked_customer_name?: string | null;
};

export type TransferFilters = {
  status?: string;
  outstanding?: boolean;
  search?: string;
};

const SELECT = `
  SELECT ct.*,
         v.vin,
         concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
         v.year AS vehicle_year, v.make AS vehicle_make, v.model AS vehicle_model,
         NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS linked_customer_name
    FROM customer_transfers ct
    JOIN vehicles v ON v.id = ct.vehicle_id
    LEFT JOIN customers c ON c.id = ct.customer_id
`;

export async function listTransfers(filters: TransferFilters = {}): Promise<CustomerTransfer[]> {
  const status = filters.status && TRANSFER_STATUSES.values.includes(filters.status) ? filters.status : "";
  const outstanding = filters.outstanding === true;
  const search = (filters.search ?? "").trim().slice(0, 100);
  return query<CustomerTransfer>(
    `${SELECT}
      WHERE ($1 = '' OR ct.status = $1)
        AND ($2 = false OR ct.status <> 'completed')
        AND ($3 = ''
          OR v.vin ILIKE $3
          OR COALESCE(v.year::text || ' ' || v.make || ' ' || v.model, '') ILIKE $3
          OR COALESCE(ct.customer_name, '') ILIKE $3
          OR COALESCE(ct.customer_phone, '') ILIKE $3
          OR COALESCE(ct.deal_number, '') ILIKE $3
          OR COALESCE(ct.bmv_receipt, '') ILIKE $3
          OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $3)
      ORDER BY (ct.status = 'completed') ASC, ct.date_requested DESC, ct.created_at DESC
      LIMIT 300`,
    [status, outstanding, search ? `%${search}%` : ""],
  );
}

export async function getTransfer(id: string): Promise<CustomerTransfer | null> {
  if (!isUuid(id)) return null;
  const rows = await query<CustomerTransfer>(`${SELECT} WHERE ct.id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function listTransfersForVehicle(vehicleId: string): Promise<CustomerTransfer[]> {
  if (!isUuid(vehicleId)) return [];
  return query<CustomerTransfer>(
    `${SELECT} WHERE ct.vehicle_id = $1 ORDER BY ct.created_at DESC`,
    [vehicleId],
  );
}

export function validateTransferInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: {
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
  };
} {
  const errors: Record<string, string> = {};

  const vehicle_id = text(body.vehicle_id);
  if (!vehicle_id) errors.vehicle_id = "Select a vehicle.";
  else if (!isUuid(vehicle_id)) errors.vehicle_id = "Select a valid vehicle.";

  const customer_id = optionalText(body.customer_id);
  if (customer_id && !isUuid(customer_id)) errors.customer_id = "Select a valid customer.";

  const limit = (value: unknown, field: string, label: string, max: number): string | null => {
    const result = optionalText(value);
    if (result && result.length > max) errors[field] = `${label} must be ${max} characters or fewer.`;
    return result;
  };

  const customer_name = limit(body.customer_name, "customer_name", "Customer name", 200);
  const customer_phone = limit(body.customer_phone, "customer_phone", "Customer phone", 50);
  const deal_number = limit(body.deal_number, "deal_number", "Deal number", 60);

  const stateValue = (value: unknown, field: string, label: string): string | null => {
    const raw = optionalText(value);
    if (!raw) return null;
    const upper = raw.toUpperCase();
    if (!STATE_CODES.includes(upper)) {
      errors[field] = `${label} must be a 2-letter US state code.`;
      return null;
    }
    return upper;
  };
  const current_title_state = stateValue(body.current_title_state, "current_title_state", "Current title state");
  const destination_title_state = stateValue(
    body.destination_title_state,
    "destination_title_state",
    "Destination title state",
  );

  const today = new Date().toISOString().slice(0, 10);
  const date_requested = optionalDate(body.date_requested, "date_requested", errors) ?? today;
  const date_submitted = optionalDate(body.date_submitted, "date_submitted", errors);
  const date_completed = optionalDate(body.date_completed, "date_completed", errors);
  if (date_submitted && date_submitted < date_requested && !errors.date_submitted) {
    errors.date_submitted = "Submitted date cannot be before the requested date.";
  }

  const bmv_receipt = limit(body.bmv_receipt, "bmv_receipt", "BMV receipt", 120);

  const status = text(body.status) || "needs_transfer";
  if (!TRANSFER_STATUSES.values.includes(status)) errors.status = "Select a valid status.";

  const notes = limit(body.notes, "notes", "Notes", 5000);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      vehicle_id,
      customer_id,
      customer_name,
      customer_phone,
      deal_number,
      current_title_state,
      destination_title_state,
      date_requested,
      date_submitted,
      bmv_receipt,
      date_completed,
      status,
      notes,
    },
  };
}

type TransferValues = ReturnType<typeof validateTransferInput>["values"];

async function prepareLinks(
  client: PoolClient,
  values: TransferValues,
  existingCustomerId: string | null = null,
): Promise<{ customerId: string | null; vehicle: { id: string; deal_number: string | null; title_state: string | null } }> {
  const vehicleRows = await client.query<{
    id: string;
    deal_number: string | null;
    title_state: string | null;
  }>(
    `SELECT v.id, v.deal_number, t.title_state
       FROM vehicles v
       JOIN title_records t ON t.vehicle_id = v.id
      WHERE v.id = $1
      LIMIT 1`,
    [values.vehicle_id],
  );
  const vehicle = vehicleRows.rows[0];
  if (!vehicle) throw new ApiError(400, "Selected vehicle not found.", { vehicle_id: "Vehicle not found." });

  const customerId = await findOrCreateCustomer(client, {
    customer_id: values.customer_id ?? existingCustomerId,
    name: values.customer_name,
    phone: values.customer_phone,
  });

  return { customerId, vehicle };
}

export async function createTransfer(values: TransferValues, userId: string): Promise<string> {
  return withTransaction(async (client) => {
    const { customerId, vehicle } = await prepareLinks(client, values);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO customer_transfers
         (vehicle_id, customer_id, customer_name, customer_phone, deal_number,
          current_title_state, destination_title_state, date_requested, date_submitted,
          bmv_receipt, date_completed, status, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id`,
      [
        values.vehicle_id,
        customerId,
        values.customer_name,
        values.customer_phone,
        values.deal_number ?? vehicle.deal_number,
        values.current_title_state ?? vehicle.title_state,
        values.destination_title_state,
        values.date_requested,
        values.date_submitted,
        values.bmv_receipt,
        values.date_completed,
        values.status,
        values.notes,
        userId,
      ],
    );
    const id = inserted.rows[0].id;
    if (values.status === "completed") {
      await applyCustomerTransferCompletion(
        client,
        {
          id,
          vehicle_id: values.vehicle_id,
          customer_id: customerId,
          customer_name: values.customer_name,
          date_completed: values.date_completed ?? new Date().toISOString().slice(0, 10),
          destination_title_state: values.destination_title_state,
        },
        userId,
      );
    }
    return id;
  });
}

export async function updateTransfer(id: string, values: TransferValues, userId: string): Promise<void> {
  if (!isUuid(id)) throw new ApiError(404, "Transfer not found.");
  await withTransaction(async (client) => {
    const existingRows = await client.query<{
      id: string;
      customer_id: string | null;
      status: string;
      vehicle_id: string;
    }>("SELECT id, customer_id, status, vehicle_id FROM customer_transfers WHERE id = $1 FOR UPDATE", [id]);
    const existing = existingRows.rows[0];
    if (!existing) throw new ApiError(404, "Transfer not found.");

    const { customerId, vehicle } = await prepareLinks(client, values, existing.customer_id);

    await client.query(
      `UPDATE customer_transfers
          SET vehicle_id = $2, customer_id = $3, customer_name = $4, customer_phone = $5,
              deal_number = $6, current_title_state = $7, destination_title_state = $8,
              date_requested = $9, date_submitted = $10, bmv_receipt = $11,
              date_completed = $12, status = $13, notes = $14
        WHERE id = $1`,
      [
        id,
        values.vehicle_id,
        customerId,
        values.customer_name,
        values.customer_phone,
        values.deal_number ?? vehicle.deal_number,
        values.current_title_state ?? vehicle.title_state,
        values.destination_title_state,
        values.date_requested,
        values.date_submitted,
        values.bmv_receipt,
        values.date_completed,
        values.status,
        values.notes,
      ],
    );

    if (values.status === "completed") {
      const completed = values.date_completed ?? new Date().toISOString().slice(0, 10);
      if (!values.date_completed) {
        await client.query("UPDATE customer_transfers SET date_completed = $2 WHERE id = $1", [id, completed]);
      }
      await applyCustomerTransferCompletion(
        client,
        {
          id,
          vehicle_id: values.vehicle_id,
          customer_id: customerId,
          customer_name: values.customer_name,
          date_completed: completed,
          destination_title_state: values.destination_title_state,
        },
        userId,
      );
    }
  });
}
