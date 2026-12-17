import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { STATE_CODES, TRANSFER_STATUSES } from "./constants";
import { query, withTransaction } from "./db";
import { logCustomerActivity } from "./customer-activity";
import { findOrCreateCustomer } from "./customers";
import { applyCustomerTransferCompletion } from "./titles";
import { locationScopeClause, type LocationScope } from "./location-filter";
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
  dealership_location_id?: string | null;
  dealership_location?: string | null;
};

export type TransferFilters = {
  status?: string;
  outstanding?: boolean;
  search?: string;
  locationScope?: LocationScope;
};

const SELECT = `
  SELECT ct.id, ct.vehicle_id, ct.customer_id, ct.customer_name, ct.customer_phone, ct.deal_number,
         ct.current_title_state, ct.destination_title_state, ct.date_requested, ct.date_submitted,
         ct.bmv_receipt, ct.date_completed, ct.status, ct.notes, ct.created_at, ct.updated_at,
         COALESCE(ct.dealership_location_id, v.dealership_location_id) AS dealership_location_id,
         COALESCE(l.name, v.dealership_location) AS dealership_location,
         v.vin,
         concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
         v.year AS vehicle_year, v.make AS vehicle_make, v.model AS vehicle_model,
         NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS linked_customer_name
    FROM customer_transfers ct
    JOIN vehicles v ON v.id = ct.vehicle_id
    LEFT JOIN locations l ON l.id = COALESCE(ct.dealership_location_id, v.dealership_location_id)
    LEFT JOIN customers c ON c.id = ct.customer_id
`;

export async function listTransfers(filters: TransferFilters = {}): Promise<CustomerTransfer[]> {
  const status = filters.status && TRANSFER_STATUSES.values.includes(filters.status) ? filters.status : "";
  const outstanding = filters.outstanding === true;
  const search = (filters.search ?? "").trim().slice(0, 100);
  const params: unknown[] = [status, outstanding, search ? `%${search}%` : ""];
  let scopeClause = "";
  if (filters.locationScope) {
    const scope = locationScopeClause(
      "COALESCE(ct.dealership_location_id, v.dealership_location_id)",
      filters.locationScope,
      params.length + 1,
    );
    params.push(...scope.params);
    scopeClause = `AND ${scope.sql}`;
  }
  return query<CustomerTransfer>(
    `${SELECT}
      WHERE ct.deleted_at IS NULL AND v.deleted_at IS NULL
        AND ($1 = '' OR ct.status = $1)
        AND ($2 = false OR ct.status <> 'completed')
        AND ($3 = ''
          OR v.vin ILIKE $3
          OR COALESCE(v.year::text || ' ' || v.make || ' ' || v.model, '') ILIKE $3
          OR COALESCE(ct.customer_name, '') ILIKE $3
          OR COALESCE(ct.customer_phone, '') ILIKE $3
          OR COALESCE(ct.deal_number, '') ILIKE $3
          OR COALESCE(ct.bmv_receipt, '') ILIKE $3
          OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $3)
        ${scopeClause}
      ORDER BY (ct.status = 'completed') ASC, ct.date_requested DESC, ct.created_at DESC
      LIMIT 300`,
    params,
  );
}

export async function getTransfer(id: string): Promise<CustomerTransfer | null> {
  if (!isUuid(id)) return null;
  const rows = await query<CustomerTransfer>(
    `${SELECT} WHERE ct.id = $1 AND ct.deleted_at IS NULL AND v.deleted_at IS NULL LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function listTransfersForVehicle(vehicleId: string): Promise<CustomerTransfer[]> {
  if (!isUuid(vehicleId)) return [];
  return query<CustomerTransfer>(
    `${SELECT} WHERE ct.vehicle_id = $1 AND ct.deleted_at IS NULL AND v.deleted_at IS NULL ORDER BY ct.created_at DESC`,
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
): Promise<{
  customerId: string | null;
  vehicle: {
    id: string;
    vin: string;
    deal_number: string | null;
    title_state: string | null;
    dealership_location_id: string | null;
  };
  customerName: string | null;
  customerPhone: string | null;
}> {
  const vehicleRows = await client.query<{
    id: string;
    vin: string;
    deal_number: string | null;
    title_state: string | null;
    dealership_location_id: string | null;
  }>(
    `SELECT v.id, v.vin, v.deal_number, t.title_state, v.dealership_location_id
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

  let customerName = values.customer_name;
  let customerPhone = values.customer_phone;
  if (customerId) {
    const customerRows = await client.query<{ first_name: string; last_name: string; phone: string | null }>(
      "SELECT first_name, last_name, phone FROM customers WHERE id = $1 LIMIT 1",
      [customerId],
    );
    const customer = customerRows.rows[0];
    if (customer) {
      const displayName = `${customer.first_name} ${customer.last_name}`.trim();
      if (!customerName) customerName = displayName || null;
      if (!customerPhone) customerPhone = customer.phone;
    }
  }

  return { customerId, vehicle, customerName, customerPhone };
}

export async function createTransfer(values: TransferValues, userId: string): Promise<string> {
  return withTransaction(async (client) => {
    const { customerId, vehicle, customerName, customerPhone } = await prepareLinks(client, values);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO customer_transfers
         (vehicle_id, customer_id, customer_name, customer_phone, deal_number,
          current_title_state, destination_title_state, date_requested, date_submitted,
          bmv_receipt, date_completed, status, notes, created_by, dealership_location_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING id`,
      [
        values.vehicle_id,
        customerId,
        customerName,
        customerPhone,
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
        vehicle.dealership_location_id,
      ],
    );
    const id = inserted.rows[0].id;
    if (customerId) {
      await logCustomerActivity(
        {
          customerId,
          actorId: userId,
          activityType: "transfer.created",
          description: `Customer title transfer created for VIN ${vehicle.vin}${
            values.deal_number ?? vehicle.deal_number ? ` — deal ${values.deal_number ?? vehicle.deal_number}` : ""
          }.`,
          metadata: { transferId: id, vehicleId: values.vehicle_id },
        },
        client,
      );
    }
    if (values.status === "completed") {
      await applyCustomerTransferCompletion(
        client,
        {
          id,
          vehicle_id: values.vehicle_id,
          customer_id: customerId,
          customer_name: customerName,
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

    const { customerId, vehicle, customerName, customerPhone } = await prepareLinks(client, values, existing.customer_id);

    await client.query(
      `UPDATE customer_transfers
          SET vehicle_id = $2, customer_id = $3, customer_name = $4, customer_phone = $5,
              deal_number = $6, current_title_state = $7, destination_title_state = $8,
              date_requested = $9, date_submitted = $10, bmv_receipt = $11,
              date_completed = $12, status = $13, notes = $14,
              dealership_location_id = CASE
                WHEN vehicle_id IS DISTINCT FROM $2 THEN $15
                ELSE dealership_location_id
              END
        WHERE id = $1`,
      [
        id,
        values.vehicle_id,
        customerId,
        customerName,
        customerPhone,
        values.deal_number ?? vehicle.deal_number,
        values.current_title_state ?? vehicle.title_state,
        values.destination_title_state,
        values.date_requested,
        values.date_submitted,
        values.bmv_receipt,
        values.date_completed,
        values.status,
        values.notes,
        vehicle.dealership_location_id,
      ],
    );

    if (customerId) {
      await logCustomerActivity(
        {
          customerId,
          actorId: userId,
          activityType: "transfer.updated",
          description: `Customer title transfer updated for VIN ${vehicle.vin} (${TRANSFER_STATUSES.label(values.status)}).`,
          metadata: { transferId: id, vehicleId: values.vehicle_id, status: values.status },
        },
        client,
      );
    }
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
          customer_name: customerName,
          date_completed: completed,
          destination_title_state: values.destination_title_state,
        },
        userId,
      );
    }
  });
}
