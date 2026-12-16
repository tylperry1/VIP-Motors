import type { PoolClient } from "pg";
import { ApiError } from "./api";
import {
  PARTY_TYPES,
  STATE_CODES,
  TITLE_HOLDERS,
  TITLE_STATUSES,
  TITLE_TRANSACTION_TYPES,
  TRANSACTION_TITLE_STATUS,
} from "./constants";
import { query, withTransaction } from "./db";
import { findOrCreateCustomer } from "./customers";
import { findOrCreateDealer, type Dealer } from "./dealers";
import { isUuid, optionalDate, optionalText, text } from "./validation";

export type TitleRecord = {
  id: string;
  vehicle_id: string;
  title_status: string;
  title_state: string | null;
  title_number: string | null;
  title_holder: string | null;
  title_location: string | null;
  date_received: string | null;
  date_sent: string | null;
  date_returned: string | null;
  tracking_number: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type TransactionAttachment = {
  id: string;
  original_filename: string;
  category: string;
  mime_type: string;
  file_size: number;
  created_at: string;
};

export type TitleTransaction = {
  id: string;
  vehicle_id: string;
  transaction_type: string;
  transaction_date: string;
  previous_holder: string | null;
  new_holder: string | null;
  previous_location: string | null;
  new_location: string | null;
  given_by: string | null;
  received_by: string | null;
  party_type: string | null;
  party_name: string | null;
  dealer_id: string | null;
  dealer_name: string | null;
  customer_id: string | null;
  customer_transfer_id: string | null;
  tracking_number: string | null;
  receipt_date: string | null;
  return_date: string | null;
  notes: string | null;
  created_by_name: string | null;
  created_at: string;
  attachments: TransactionAttachment[];
};

export async function getTitleRecord(vehicleId: string): Promise<TitleRecord | null> {
  if (!isUuid(vehicleId)) return null;
  const rows = await query<TitleRecord>("SELECT * FROM title_records WHERE vehicle_id = $1 LIMIT 1", [vehicleId]);
  return rows[0] ?? null;
}

export function validateTitleRecordInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: Omit<TitleRecord, "id" | "vehicle_id" | "created_at" | "updated_at">;
} {
  const errors: Record<string, string> = {};

  const title_status = text(body.title_status) || "waiting_to_receive";
  if (!TITLE_STATUSES.values.includes(title_status)) errors.title_status = "Select a valid title status.";

  let title_state = optionalText(body.title_state);
  if (title_state) {
    title_state = title_state.toUpperCase();
    if (!STATE_CODES.includes(title_state)) errors.title_state = "Select a valid US state.";
  }

  const title_number = optionalText(body.title_number);
  if (title_number && title_number.length > 60) errors.title_number = "Title number must be 60 characters or fewer.";

  const title_holder = optionalText(body.title_holder);
  if (title_holder && !TITLE_HOLDERS.includes(title_holder)) errors.title_holder = "Select a valid title holder.";

  const title_location = optionalText(body.title_location);
  if (title_location && title_location.length > 200) {
    errors.title_location = "Title location must be 200 characters or fewer.";
  }

  const date_received = optionalDate(body.date_received, "date_received", errors);
  const date_sent = optionalDate(body.date_sent, "date_sent", errors);
  const date_returned = optionalDate(body.date_returned, "date_returned", errors);

  const tracking_number = optionalText(body.tracking_number);
  if (tracking_number && tracking_number.length > 120) {
    errors.tracking_number = "Tracking number must be 120 characters or fewer.";
  }

  const notes = optionalText(body.notes);
  if (notes && notes.length > 5000) errors.notes = "Notes must be 5000 characters or fewer.";

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      title_status,
      title_state,
      title_number,
      title_holder,
      title_location,
      date_received,
      date_sent,
      date_returned,
      tracking_number,
      notes,
    },
  };
}

export async function updateTitleRecord(
  vehicleId: string,
  values: ReturnType<typeof validateTitleRecordInput>["values"],
): Promise<TitleRecord> {
  if (!isUuid(vehicleId)) throw new ApiError(404, "Vehicle not found.");
  return withTransaction(async (client) => {
    const vehicle = await client.query<{ id: string; dealership_location: string }>(
      "SELECT id, dealership_location FROM vehicles WHERE id = $1 LIMIT 1",
      [vehicleId],
    );
    if (!vehicle.rows[0]) throw new ApiError(404, "Vehicle not found.");

    const existing = await client.query<{ id: string }>("SELECT id FROM title_records WHERE vehicle_id = $1 FOR UPDATE", [
      vehicleId,
    ]);

    if (!existing.rows[0]) {
      const inserted = await client.query<TitleRecord>(
        `INSERT INTO title_records
           (vehicle_id, title_status, title_state, title_number, title_holder, title_location,
            date_received, date_sent, date_returned, tracking_number, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING *`,
        [
          vehicleId,
          values.title_status,
          values.title_state,
          values.title_number,
          values.title_holder,
          values.title_location ?? vehicle.rows[0].dealership_location,
          values.date_received,
          values.date_sent,
          values.date_returned,
          values.tracking_number,
          values.notes,
        ],
      );
      return inserted.rows[0];
    }

    const updated = await client.query<TitleRecord>(
      `UPDATE title_records
          SET title_status = $2, title_state = $3, title_number = $4, title_holder = $5,
              title_location = $6, date_received = $7, date_sent = $8, date_returned = $9,
              tracking_number = $10, notes = $11
        WHERE vehicle_id = $1
        RETURNING *`,
      [
        vehicleId,
        values.title_status,
        values.title_state,
        values.title_number,
        values.title_holder,
        values.title_location,
        values.date_received,
        values.date_sent,
        values.date_returned,
        values.tracking_number,
        values.notes,
      ],
    );
    return updated.rows[0];
  });
}

export async function listTitleTransactions(vehicleId: string): Promise<TitleTransaction[]> {
  if (!isUuid(vehicleId)) return [];
  return query<TitleTransaction>(
    `SELECT t.*,
            d.name AS dealer_name,
            u.name AS created_by_name,
            COALESCE((
              SELECT json_agg(json_build_object(
                'id', a.id,
                'original_filename', a.original_filename,
                'category', a.category,
                'mime_type', a.mime_type,
                'file_size', a.file_size,
                'created_at', a.created_at
              ) ORDER BY a.created_at)
                FROM attachments a
               WHERE a.entity_type = 'title_transaction' AND a.entity_id = t.id
            ), '[]'::json) AS attachments
       FROM title_transactions t
       LEFT JOIN dealers d ON d.id = t.dealer_id
       LEFT JOIN users u ON u.id = t.created_by
      WHERE t.vehicle_id = $1
      ORDER BY t.transaction_date DESC, t.created_at DESC`,
    [vehicleId],
  );
}

function titleStatusFor(transactionType: string, newHolder: string | null): string | undefined {
  if (transactionType === "dealer_handoff") return "with_dealer";
  if (transactionType === "title_reassignment" && newHolder) {
    if (newHolder === "Customer") return "with_customer";
    if (newHolder === "BMV") return "at_bmv";
    if (newHolder === "Another dealer") return "with_dealer";
    if (newHolder === "VIP Motors") return "in_house";
  }
  return TRANSACTION_TITLE_STATUS[transactionType];
}

type TransactionInput = {
  transaction_type: string;
  transaction_date: string;
  new_holder: string | null;
  new_location: string | null;
  given_by: string | null;
  received_by: string | null;
  party_type: string | null;
  party_name: string | null;
  dealer_id: string | null;
  dealer: Partial<{
    name: string;
    contact_name: string;
    phone: string;
    email: string;
    address: string;
    city: string;
    state: string;
    zip: string;
    notes: string;
  }> | null;
  customer_id: string | null;
  tracking_number: string | null;
  receipt_date: string | null;
  return_date: string | null;
  notes: string | null;
};

function validateTransactionInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: TransactionInput;
} {
  const errors: Record<string, string> = {};

  const transaction_type = text(body.transaction_type);
  if (!TITLE_TRANSACTION_TYPES.values.includes(transaction_type)) {
    errors.transaction_type = "Select a transaction type.";
  }

  const today = new Date().toISOString().slice(0, 10);
  const transaction_date = optionalDate(body.transaction_date, "transaction_date", errors) ?? today;

  const new_holder = optionalText(body.new_holder);
  if (new_holder && !TITLE_HOLDERS.includes(new_holder)) errors.new_holder = "Select a valid title holder.";

  const limit = (value: unknown, field: string, label: string, max: number): string | null => {
    const result = optionalText(value);
    if (result && result.length > max) errors[field] = `${label} must be ${max} characters or fewer.`;
    return result;
  };

  const new_location = limit(body.new_location, "new_location", "Title location", 200);
  const given_by = limit(body.given_by, "given_by", "Given by", 120);
  const received_by = limit(body.received_by, "received_by", "Received by", 120);
  let party_type = optionalText(body.party_type);
  if (party_type && !PARTY_TYPES.values.includes(party_type)) errors.party_type = "Select a valid party type.";
  if (!party_type) party_type = null;
  const party_name = limit(body.party_name, "party_name", "Party name", 200);

  const dealer_id = optionalText(body.dealer_id);
  if (dealer_id && !isUuid(dealer_id)) errors.dealer_id = "Select a valid dealer.";

  const customer_id = optionalText(body.customer_id);
  if (customer_id && !isUuid(customer_id)) errors.customer_id = "Select a valid customer.";

  const rawDealer = body.dealer && typeof body.dealer === "object" ? (body.dealer as Record<string, unknown>) : null;
  const dealer = rawDealer
    ? {
        name: text(rawDealer.name),
        contact_name: text(rawDealer.contact_name),
        phone: text(rawDealer.phone),
        email: text(rawDealer.email),
        address: text(rawDealer.address),
        city: text(rawDealer.city),
        state: text(rawDealer.state),
        zip: text(rawDealer.zip),
        notes: text(rawDealer.notes),
      }
    : null;
  if (transaction_type === "dealer_handoff" && !dealer_id && !(dealer?.name ?? party_name)) {
    errors.party_name = "Select a dealer or enter the dealer business name.";
  }

  const tracking_number = limit(body.tracking_number, "tracking_number", "Tracking number", 120);
  const receipt_date = optionalDate(body.receipt_date, "receipt_date", errors);
  const return_date = optionalDate(body.return_date, "return_date", errors);
  const notes = limit(body.notes, "notes", "Notes", 5000);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      transaction_type,
      transaction_date,
      new_holder,
      new_location,
      given_by,
      received_by,
      party_type,
      party_name,
      dealer_id,
      dealer,
      customer_id,
      tracking_number,
      receipt_date,
      return_date,
      notes,
    },
  };
}

type LockedTitle = {
  vehicle_id: string;
  vin: string;
  dealership_location: string;
  title_holder: string | null;
  title_location: string | null;
};

async function lockTitleRecord(client: PoolClient, vehicleId: string): Promise<LockedTitle> {
  const rows = await client.query<LockedTitle>(
    `SELECT v.id AS vehicle_id, v.vin, v.dealership_location, t.title_holder, t.title_location
       FROM vehicles v
       JOIN title_records t ON t.vehicle_id = v.id
      WHERE v.id = $1
      FOR UPDATE OF t`,
    [vehicleId],
  );
  if (!rows.rows[0]) throw new ApiError(404, "Vehicle or title record not found.");
  return rows.rows[0];
}

export async function createTitleTransaction(
  vehicleId: string,
  body: Record<string, unknown>,
  userId: string,
): Promise<TitleTransaction> {
  if (!isUuid(vehicleId)) throw new ApiError(404, "Vehicle not found.");
  const validation = validateTransactionInput(body);
  if (!validation.ok) {
    throw new ApiError(400, "Please correct the highlighted fields.", validation.errors);
  }
  const values = validation.values;

  return withTransaction(async (client) => {
    const current = await lockTitleRecord(client, vehicleId);

    let dealer: Dealer | null = null;
    if (values.dealer_id || (values.dealer && values.dealer.name)) {
      dealer = await findOrCreateDealer(client, {
        dealer_id: values.dealer_id,
        name: values.dealer?.name,
        contact_name: values.dealer?.contact_name,
        phone: values.dealer?.phone,
        email: values.dealer?.email,
        address: values.dealer?.address,
        city: values.dealer?.city,
        state: values.dealer?.state,
        zip: values.dealer?.zip,
        notes: values.dealer?.notes,
      });
    }

    let customerId = values.customer_id;
    let customerName: string | null = null;
    if (customerId) {
      const found = await client.query<{ id: string; name: string | null }>(
        `SELECT id, NULLIF(trim(concat_ws(' ', first_name, last_name)), '') AS name
           FROM customers WHERE id = $1 LIMIT 1`,
        [customerId],
      );
      if (!found.rows[0]) throw new ApiError(400, "Selected customer not found.");
      customerName = found.rows[0].name;
    }

    const partyType =
      values.party_type ?? (dealer ? "dealer" : values.transaction_type === "customer_title_transfer" ? "customer" : null);
    const partyName = values.party_name ?? (dealer ? dealer.name : null) ?? customerName;

    let newHolder = values.new_holder;
    if (!newHolder) {
      if (values.transaction_type === "title_received" || values.transaction_type === "bmv_return") newHolder = "VIP Motors";
      else if (values.transaction_type === "bmv_submission") newHolder = "BMV";
      else if (values.transaction_type === "dealer_handoff") newHolder = "Another dealer";
      else if (values.transaction_type === "customer_title_transfer") newHolder = "Customer";
    }

    let newLocation = values.new_location;
    if (!newLocation) {
      if (values.transaction_type === "bmv_submission") newLocation = "BMV";
      else if (values.transaction_type === "bmv_return" || values.transaction_type === "title_received") {
        newLocation = current.dealership_location;
      } else if (values.transaction_type === "customer_title_transfer") newLocation = "Customer";
      else if (values.transaction_type === "dealer_handoff" && dealer) {
        newLocation = dealer.city
          ? `${dealer.name} — ${dealer.city}${dealer.state ? `, ${dealer.state}` : ""}`
          : dealer.name;
      }
    }

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO title_transactions
         (vehicle_id, transaction_type, transaction_date, previous_holder, new_holder,
          previous_location, new_location, given_by, received_by, party_type, party_name,
          dealer_id, customer_id, tracking_number, receipt_date, return_date, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       RETURNING id`,
      [
        vehicleId,
        values.transaction_type,
        values.transaction_date,
        current.title_holder,
        newHolder,
        current.title_location,
        newLocation,
        values.given_by,
        values.received_by,
        partyType,
        partyName,
        dealer?.id ?? null,
        customerId,
        values.tracking_number,
        values.receipt_date,
        values.return_date,
        values.notes,
        userId,
      ],
    );

    const mappedStatus = titleStatusFor(values.transaction_type, newHolder);
    await client.query(
      `UPDATE title_records
          SET title_holder = COALESCE($2, title_holder),
              title_location = COALESCE($3, title_location),
              title_status = COALESCE($4, title_status),
              date_received = CASE WHEN $5 = 'title_received'
                                   THEN COALESCE($6::date, $7::date) ELSE date_received END,
              date_sent = CASE WHEN $5 IN ('title_sent', 'dealer_handoff', 'bmv_submission', 'customer_title_transfer')
                               THEN $7::date ELSE date_sent END,
              date_returned = CASE WHEN $5 = 'bmv_return'
                                   THEN COALESCE($8::date, $7::date) ELSE date_returned END,
              tracking_number = COALESCE(NULLIF($9, ''), tracking_number)
        WHERE vehicle_id = $1`,
      [
        vehicleId,
        newHolder,
        newLocation,
        mappedStatus ?? null,
        values.transaction_type,
        values.receipt_date,
        values.transaction_date,
        values.return_date,
        values.tracking_number ?? "",
      ],
    );

    const created = await client.query<TitleTransaction>(
      `SELECT t.*, d.name AS dealer_name, u.name AS created_by_name, '[]'::json AS attachments
         FROM title_transactions t
         LEFT JOIN dealers d ON d.id = t.dealer_id
         LEFT JOIN users u ON u.id = t.created_by
        WHERE t.id = $1`,
      [inserted.rows[0].id],
    );
    return created.rows[0];
  });
}

/** Called when a customer title transfer becomes Completed. Idempotent. */
export async function applyCustomerTransferCompletion(
  client: PoolClient,
  transfer: {
    id: string;
    vehicle_id: string;
    customer_id: string | null;
    customer_name: string | null;
    date_completed: string | null;
    destination_title_state: string | null;
  },
  userId: string | null,
): Promise<void> {
  const existing = await client.query<{ id: string }>(
    "SELECT id FROM title_transactions WHERE customer_transfer_id = $1 LIMIT 1",
    [transfer.id],
  );
  if (existing.rows[0]) return;

  const current = await lockTitleRecord(client, transfer.vehicle_id);
  const record = await client.query<{ title_location: string | null; title_state: string | null }>(
    "SELECT title_location, title_state FROM title_records WHERE vehicle_id = $1",
    [transfer.vehicle_id],
  );
  const transactionDate = transfer.date_completed ?? new Date().toISOString().slice(0, 10);

  const partyName = transfer.customer_name ?? null;

  await client.query(
    `INSERT INTO title_transactions
       (vehicle_id, transaction_type, transaction_date, previous_holder, new_holder,
        previous_location, new_location, party_type, party_name, customer_id,
        customer_transfer_id, return_date, notes, created_by)
     VALUES ($1, 'customer_title_transfer', $2, $3, 'Customer', $4, 'Customer', 'customer', $5, $6, $7, $2, $8, $9)`,
    [
      transfer.vehicle_id,
      transactionDate,
      current.title_holder,
      record.rows[0]?.title_location ?? null,
      partyName,
      transfer.customer_id,
      transfer.id,
      "Customer title transfer completed.",
      userId,
    ],
  );

  await client.query(
    `UPDATE title_records
        SET title_holder = 'Customer',
            title_location = 'Customer',
            title_status = 'with_customer',
            title_state = COALESCE($2, title_state),
            date_returned = COALESCE(date_returned, $3::date)
      WHERE vehicle_id = $1`,
    [transfer.vehicle_id, transfer.destination_title_state, transactionDate],
  );
}
