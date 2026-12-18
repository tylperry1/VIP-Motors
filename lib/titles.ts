import type { PoolClient } from "pg";
import { ApiError } from "./api";
import {
  isBmvTitleTransactionType,
  PARTY_TYPES,
  STATE_CODES,
  TITLE_HOLDERS,
  TITLE_STATUSES,
  TITLE_TRANSACTION_TYPES,
  TRANSACTION_TITLE_STATUS,
} from "./constants";
import { logCustomerActivity } from "./customer-activity";
import { query, withTransaction } from "./db";
import { findOrCreateDealer, type Dealer } from "./dealers";
import { ensureLocation, findLocationIdByName } from "./locations";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { isUuid, optionalDate, optionalText, text } from "./validation";

export type TitleRecord = {
  id: string;
  vehicle_id: string;
  title_status: string;
  title_state: string | null;
  title_number: string | null;
  title_holder: string | null;
  title_location: string | null;
  title_location_id: string | null;
  deal_number: string | null;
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
  previous_location_id: string | null;
  new_location_id: string | null;
  dealership_location_id?: string | null;
  bmv_location_id: string | null;
  bmv_location_name: string | null;
  bmv_location_city: string | null;
  bmv_location_state: string | null;
  bmv_location_street_address: string | null;
  bmv_location_zip: string | null;
  bmv_location_phone: string | null;
  submission_date: string | null;
  given_by: string | null;
  received_by: string | null;
  received_from: string | null;
  party_type: string | null;
  party_name: string | null;
  dealer_id: string | null;
  dealer_name: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_transfer_id: string | null;
  tracking_number: string | null;
  receipt_number: string | null;
  submission_reference: string | null;
  destination_state: string | null;
  receipt_date: string | null;
  return_date: string | null;
  notes: string | null;
  created_by_name: string | null;
  created_at: string;
  attachments: TransactionAttachment[];
};

export async function getTitleRecord(vehicleId: string): Promise<TitleRecord | null> {
  if (!isUuid(vehicleId)) return null;
  const rows = await query<TitleRecord>(
    "SELECT * FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL LIMIT 1",
    [vehicleId],
  );
  return rows[0] ?? null;
}

export function validateTitleRecordInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: Omit<TitleRecord, "id" | "vehicle_id" | "title_location_id" | "deal_number" | "created_at" | "updated_at">;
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
  actorId?: string | null,
): Promise<TitleRecord> {
  if (!isUuid(vehicleId)) throw new ApiError(404, "Vehicle not found.");
  return withTransaction(async (client) => {
    await client.query("SELECT set_config('app.actor_id', $1, true)", [actorId ?? ""]);
    const vehicle = await client.query<{ id: string; dealership_location: string }>(
      "SELECT id, dealership_location FROM vehicles WHERE id = $1 LIMIT 1",
      [vehicleId],
    );
    if (!vehicle.rows[0]) throw new ApiError(404, "Vehicle not found.");

    const existing = await client.query<{ id: string }>("SELECT id FROM title_records WHERE vehicle_id = $1 FOR UPDATE", [
      vehicleId,
    ]);

    if (!existing.rows[0]) {
      const location = await ensureLocation(
        client,
        values.title_location ?? vehicle.rows[0].dealership_location,
      );
      const inserted = await client.query<TitleRecord>(
        `INSERT INTO title_records
           (vehicle_id, title_status, title_state, title_number, title_holder, title_location,
            title_location_id, date_received, date_sent, date_returned, tracking_number, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         RETURNING *`,
        [
          vehicleId,
          values.title_status,
          values.title_state,
          values.title_number,
          values.title_holder,
          location?.name ?? values.title_location ?? vehicle.rows[0].dealership_location,
          location?.id ?? null,
          values.date_received,
          values.date_sent,
          values.date_returned,
          values.tracking_number,
          values.notes,
        ],
      );
      return inserted.rows[0];
    }

    const location = values.title_location ? await ensureLocation(client, values.title_location) : null;
    const updated = await client.query<TitleRecord>(
      `UPDATE title_records
          SET title_status = $2, title_state = $3, title_number = $4, title_holder = $5,
              title_location = $6, title_location_id = $7, date_received = $8, date_sent = $9,
              date_returned = $10, tracking_number = $11, notes = $12
        WHERE vehicle_id = $1
        RETURNING *`,
      [
        vehicleId,
        values.title_status,
        values.title_state,
        values.title_number,
        values.title_holder,
        location?.name ?? values.title_location,
        location?.id ?? null,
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

export async function listTitleTransactions(
  vehicleId: string,
  locationScope?: LocationScope,
): Promise<TitleTransaction[]> {
  if (!isUuid(vehicleId)) return [];
  const scope = locationScopeClause(
    "COALESCE(t.dealership_location_id, v.dealership_location_id)",
    locationScope ?? { mode: "all" },
    2,
  );
  return query<TitleTransaction>(
    `SELECT t.*,
            d.name AS dealer_name,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
            COALESCE(t.bmv_location_name_snapshot, b.name) AS bmv_location_name,
            COALESCE(t.bmv_location_city_snapshot, b.city) AS bmv_location_city,
            COALESCE(t.bmv_location_state_snapshot, b.state) AS bmv_location_state,
            COALESCE(t.bmv_location_street_address_snapshot, b.street_address) AS bmv_location_street_address,
            COALESCE(t.bmv_location_zip_snapshot, b.zip) AS bmv_location_zip,
            COALESCE(t.bmv_location_phone_snapshot, b.phone) AS bmv_location_phone,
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
               WHERE a.entity_type = 'title_transaction' AND a.entity_id = t.id AND a.deleted_at IS NULL
            ), '[]'::json) AS attachments
       FROM title_transactions t
       JOIN vehicles v ON v.id = t.vehicle_id
       LEFT JOIN dealers d ON d.id = t.dealer_id
       LEFT JOIN customers c ON c.id = t.customer_id
       LEFT JOIN bmv_locations b ON b.id = t.bmv_location_id
       LEFT JOIN users u ON u.id = t.created_by
      WHERE t.vehicle_id = $1 AND t.deleted_at IS NULL
        AND (t.excluded_at IS NULL OR t.transaction_type <> 'bmv_submission')
        AND ${scope.sql}
      ORDER BY t.transaction_date ASC, t.created_at ASC`,
    [vehicleId, ...scope.params],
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
  submitted_by?: string | null;
  new_holder: string | null;
  new_location: string | null;
  given_by: string | null;
  received_by: string | null;
  received_from: string | null;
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
  bmv_location_id: string | null;
  tracking_number: string | null;
  receipt_number: string | null;
  submission_reference: string | null;
  destination_state: string | null;
  receipt_date: string | null;
  submission_date: string | null;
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
  const received_from = limit(body.received_from, "received_from", "Received from", 200);
  let party_type = optionalText(body.party_type);
  if (party_type && !PARTY_TYPES.values.includes(party_type)) errors.party_type = "Select a valid party type.";
  if (!party_type) party_type = null;
  const party_name = limit(body.party_name, "party_name", "Party name", 200);

  const dealer_id = optionalText(body.dealer_id);
  if (dealer_id && !isUuid(dealer_id)) errors.dealer_id = "Select a valid dealer.";

  const customer_id = optionalText(body.customer_id);
  if (customer_id && !isUuid(customer_id)) errors.customer_id = "Select a valid customer.";

  const bmv_location_id = optionalText(body.bmv_location_id);
  if (bmv_location_id && !isUuid(bmv_location_id)) errors.bmv_location_id = "Select a valid BMV location.";
  if (isBmvTitleTransactionType(transaction_type) && !bmv_location_id) {
    errors.bmv_location_id = "Select a BMV location for this BMV-related activity.";
  }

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
  const receipt_number = limit(body.receipt_number, "receipt_number", "Receipt number", 120);
  const submission_reference = limit(body.submission_reference, "submission_reference", "Submission reference", 120);
  let destination_state = optionalText(body.destination_state);
  if (destination_state) {
    destination_state = destination_state.toUpperCase();
    if (!STATE_CODES.includes(destination_state)) errors.destination_state = "Select a valid destination state.";
  }
  // The employee who submitted the title. Defaults to the signed-in user when a
  // BMV submission is saved.
  let submitted_by = optionalText(body.submitted_by ?? body.submitted_by_user_id ?? body.submittedBy);
  if (submitted_by && !isUuid(submitted_by)) errors.submitted_by = "Select a valid employee.";
  if (transaction_type === "bmv_submission" && submitted_by && isUuid(submitted_by)) {
    // existence is checked in the transaction
  }
  const receipt_date = optionalDate(body.receipt_date, "receipt_date", errors);
  const submission_date = optionalDate(body.submission_date, "submission_date", errors);
  const return_date = optionalDate(body.return_date, "return_date", errors);
  const notes = limit(body.notes, "notes", "Notes", 5000);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      transaction_type,
      transaction_date,
      submitted_by: submitted_by || null,
      new_holder,
      new_location,
      given_by,
      received_by,
      received_from,
      party_type,
      party_name,
      dealer_id,
      dealer,
      customer_id,
      bmv_location_id,
      tracking_number,
      receipt_number,
      submission_reference,
      destination_state,
      receipt_date,
      submission_date,
      return_date,
      notes,
    },
  };
}

type LockedTitle = {
  vehicle_id: string;
  vin: string;
  dealership_location: string;
  dealership_location_id: string | null;
  title_holder: string | null;
  title_location: string | null;
  title_location_id: string | null;
};

async function lockTitleRecord(client: PoolClient, vehicleId: string): Promise<LockedTitle> {
  const rows = await client.query<LockedTitle>(
    `SELECT v.id AS vehicle_id, v.vin, v.dealership_location, v.dealership_location_id,
            t.title_holder, t.title_location, t.title_location_id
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
  options: { editingSubmissionId?: string | null } = {},
): Promise<TitleTransaction> {
  if (!isUuid(vehicleId)) throw new ApiError(404, "Vehicle not found.");
  const validation = validateTransactionInput(body);
  if (!validation.ok) {
    throw new ApiError(400, "Please correct the highlighted fields.", validation.errors);
  }
  const values = validation.values;

  return withTransaction(async (client) => {
    const current = await lockTitleRecord(client, vehicleId);
    const editingSubmissionId = options.editingSubmissionId && isUuid(options.editingSubmissionId) ? options.editingSubmissionId : null;
    if (editingSubmissionId) {
      const existingSubmission = await client.query<{ id: string; title_transaction_id: string; status: string }>(
        "SELECT id, title_transaction_id, status FROM title_bmv_submissions WHERE id = $1 AND vehicle_id = $2 LIMIT 1",
        [editingSubmissionId, vehicleId],
      );
      if (!existingSubmission.rows[0]) throw new ApiError(404, "BMV submission not found.");
      if (existingSubmission.rows[0].status === "reversed") {
        throw new ApiError(409, "Reversed BMV submissions cannot be edited.");
      }
      if (values.transaction_type !== "bmv_submission") {
        throw new ApiError(400, "Only a BMV submission can be edited through this action.");
      }
    }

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

    let bmvLocation: {
      id: string;
      name: string;
      active: boolean;
      state: string | null;
      street_address: string | null;
      city: string | null;
      zip: string | null;
      phone: string | null;
    } | null = null;
    if (values.bmv_location_id) {
      const found = await client.query<{
        id: string;
        name: string;
        active: boolean;
        state: string | null;
        street_address: string | null;
        city: string | null;
        zip: string | null;
        phone: string | null;
      }>(
        "SELECT id, name, active, state, street_address, city, zip, phone FROM bmv_locations WHERE id = $1 LIMIT 1",
        [values.bmv_location_id],
      );
      const row = found.rows[0];
      if (!row) {
        throw new ApiError(400, "Selected BMV location not found.", {
          bmv_location_id: "Select a valid BMV location.",
        });
      }
      if (!row.active) {
        throw new ApiError(400, "Selected BMV location is inactive.", {
          bmv_location_id: "Select an active BMV location.",
        });
      }
      bmvLocation = row;
    }

    const isBmvActivity = isBmvTitleTransactionType(values.transaction_type);
    const partyType =
      values.party_type ??
      (dealer
        ? "dealer"
        : values.transaction_type === "customer_title_transfer"
          ? "customer"
          : isBmvActivity
            ? "agency"
            : null);
    const partyName =
      values.party_name ??
      (dealer ? dealer.name : null) ??
      customerName ??
      (isBmvActivity && values.transaction_type !== "customer_title_transfer" ? bmvLocation?.name ?? null : null);

    let newHolder = values.new_holder;
    if (!newHolder) {
      if (values.transaction_type === "title_received" || values.transaction_type === "bmv_return") newHolder = "VIP Motors";
      else if (values.transaction_type === "bmv_submission") newHolder = "BMV";
      else if (values.transaction_type === "dealer_handoff") newHolder = "Another dealer";
      else if (values.transaction_type === "customer_title_transfer") newHolder = "Customer";
    }

    let rawNewLocation = values.new_location;
    if (!rawNewLocation) {
      if (values.transaction_type === "bmv_submission") rawNewLocation = "BMV";
      else if (values.transaction_type === "bmv_return" || values.transaction_type === "title_received") {
        rawNewLocation = current.dealership_location;
      } else if (values.transaction_type === "customer_title_transfer") rawNewLocation = "Customer";
      else if (values.transaction_type === "dealer_handoff" && dealer) {
        rawNewLocation = dealer.city
          ? `${dealer.name} — ${dealer.city}${dealer.state ? `, ${dealer.state}` : ""}`
          : dealer.name;
      }
    }
    const newLocation = rawNewLocation ? await ensureLocation(client, rawNewLocation) : null;
    const newLocationName = newLocation?.name ?? null;
    const previousLocationId =
      current.title_location_id ?? (await findLocationIdByName(client, current.title_location));

    const effectiveSubmissionDate =
      values.submission_date ??
      (values.transaction_type === "bmv_submission" ? values.transaction_date : null);
    const effectiveReturnDate =
      values.return_date ??
      (values.transaction_type === "bmv_return" ? values.transaction_date : null);

    // Employee who submitted the title to the BMV. Defaults to the signed-in user.
    let submittedById = values.transaction_type === "bmv_submission" ? values.submitted_by ?? userId : null;
    if (submittedById) {
      const employee = await client.query<{ id: string; name: string }>(
        "SELECT id, name FROM users WHERE id = $1 LIMIT 1",
        [submittedById],
      );
      if (!employee.rows[0]) {
        if (values.submitted_by) {
          throw new ApiError(400, "Select a valid employee.", { submitted_by: "Employee not found." });
        }
        submittedById = null;
      }
    }

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO title_transactions
         (vehicle_id, transaction_type, transaction_date, previous_holder, new_holder,
          previous_location, new_location, previous_location_id, new_location_id, bmv_location_id,
          given_by, received_by, party_type, party_name, dealer_id, customer_id,
          tracking_number, receipt_date, return_date, notes,
          receipt_number, submission_reference, destination_state, received_from, created_by,
          dealership_location_id, submission_date,
          bmv_location_name_snapshot, bmv_location_state_snapshot, bmv_location_street_address_snapshot,
          bmv_location_city_snapshot, bmv_location_zip_snapshot, bmv_location_phone_snapshot)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33)
       RETURNING id`,
      [
        vehicleId,
        values.transaction_type,
        values.transaction_date,
        current.title_holder,
        newHolder,
        current.title_location,
        newLocationName,
        previousLocationId,
        newLocation?.id ?? null,
        bmvLocation?.id ?? null,
        values.given_by,
        values.received_by,
        partyType,
        partyName,
        dealer?.id ?? null,
        customerId,
        values.tracking_number,
        values.receipt_date,
        effectiveReturnDate,
        values.notes,
        values.receipt_number,
        values.submission_reference,
        values.destination_state,
        values.received_from,
        userId,
        current.dealership_location_id,
        effectiveSubmissionDate,
        bmvLocation?.name ?? null,
        bmvLocation?.state ?? null,
        bmvLocation?.street_address ?? null,
        bmvLocation?.city ?? null,
        bmvLocation?.zip ?? null,
        bmvLocation?.phone ?? null,
      ],
    );

    const mappedStatus = titleStatusFor(values.transaction_type, newHolder);
    await client.query(
      `UPDATE title_records
          SET title_holder = COALESCE($2, title_holder),
              title_location = COALESCE($3, title_location),
              title_location_id = COALESCE($10::uuid, title_location_id),
              title_status = COALESCE($4, title_status),
              title_state = COALESCE($11::text, title_state),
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
        newLocationName,
        mappedStatus ?? null,
        values.transaction_type,
        values.receipt_date,
        values.transaction_date,
        values.return_date,
        values.tracking_number ?? "",
        newLocation?.id ?? null,
        values.destination_state ?? null,
      ],
    );

    // ---------------------------------------------------------------- BMV submission earnings trigger
    // Only a successfully saved BMV submission creates the single qualifying
    // earnings record. Other title activities never trigger per-title earnings.
    if (values.transaction_type === "bmv_submission") {
      if (!editingSubmissionId) {
        // One BMV submission per vehicle prevents duplicate per-title earnings
        // when the form is resubmitted. Corrections go through the existing
        // submission (edit) or the audited reverse/restore workflow.
        const existingSubmission = await client.query<{ id: string }>(
          "SELECT id FROM title_bmv_submissions WHERE vehicle_id = $1 ORDER BY created_at ASC LIMIT 1",
          [vehicleId],
        );
        if (existingSubmission.rows[0]) {
          throw new ApiError(
            409,
            "A BMV submission already exists for this vehicle. Edit the existing submission instead of resubmitting it.",
          );
        }
      }
      if (editingSubmissionId) {
        await updateBmvSubmission(client, {
          submissionId: editingSubmissionId,
          transactionId: inserted.rows[0].id,
          vehicleId,
          submittedById,
          bmvLocation,
          customerId,
          effectiveSubmissionDate,
        });
        const { syncEarningsForEditedSubmission } = await import("./earnings");
        await syncEarningsForEditedSubmission(client, { submissionId: editingSubmissionId, actorId: userId, actorName: null });
        await client.query(
          `UPDATE title_transactions
              SET excluded_at = now(), excluded_by = $2, exclusion_reason = 'Replaced by an edited BMV submission'
            WHERE id = (SELECT title_transaction_id FROM title_bmv_submissions WHERE id = $1)
              AND id <> $3 AND excluded_at IS NULL`,
          [editingSubmissionId, userId, inserted.rows[0].id],
        );
      } else {
        const { createEarningsForSubmission } = await import("./earnings");
        const actorRow = submittedById === userId ? await client.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [userId]) : { rows: [] as Array<{ name: string }> };
        const submission = await client.query<{ id: string }>(
          `INSERT INTO title_bmv_submissions
             (title_transaction_id, vehicle_id, vin, vehicle_label, customer_id, customer_name,
              deal_number, dealership_location_id, dealership_location_name, bmv_location_id,
              bmv_location_name, submission_date, submitted_by, submitted_by_name, rate_id,
              pay_per_title, status, source, created_by, created_by_name)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'qualifying','recorded',$17,$18)
           ON CONFLICT (title_transaction_id) DO NOTHING
           RETURNING id`,
          [
            inserted.rows[0].id,
            vehicleId,
            current.vin,
            await vehicleLabelFor(client, vehicleId),
            customerId,
            customerName,
            await dealNumberFor(client, vehicleId),
            current.dealership_location_id,
            current.dealership_location,
            bmvLocation?.id ?? null,
            bmvLocation?.name ?? null,
            effectiveSubmissionDate,
            submittedById,
            await employeeNameFor(client, submittedById),
            await applicableRateFor(client, submittedById, effectiveSubmissionDate ?? values.transaction_date),
            await applicablePayPerTitle(client, submittedById, effectiveSubmissionDate ?? values.transaction_date),
            userId,
            actorRow.rows[0]?.name ?? null,
          ],
        );
        if (submission.rows[0]) {
          await createEarningsForSubmission(client, { submissionId: submission.rows[0].id, actorId: userId, actorName: actorRow.rows[0]?.name ?? null });
        }
      }
    }

    const created = await client.query<TitleTransaction>(
      `SELECT t.*, d.name AS dealer_name,
              NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
              COALESCE(t.bmv_location_name_snapshot, b.name) AS bmv_location_name,
              COALESCE(t.bmv_location_city_snapshot, b.city) AS bmv_location_city,
              COALESCE(t.bmv_location_state_snapshot, b.state) AS bmv_location_state,
              COALESCE(t.bmv_location_street_address_snapshot, b.street_address) AS bmv_location_street_address,
              COALESCE(t.bmv_location_zip_snapshot, b.zip) AS bmv_location_zip,
              COALESCE(t.bmv_location_phone_snapshot, b.phone) AS bmv_location_phone,
              u.name AS created_by_name, '[]'::json AS attachments
         FROM title_transactions t
         LEFT JOIN dealers d ON d.id = t.dealer_id
         LEFT JOIN customers c ON c.id = t.customer_id
         LEFT JOIN bmv_locations b ON b.id = t.bmv_location_id
         LEFT JOIN users u ON u.id = t.created_by
        WHERE t.id = $1`,
      [inserted.rows[0].id],
    );
    if (customerId) {
      await logCustomerActivity(
        {
          customerId,
          actorId: userId,
          activityType: "title.activity",
          description: `${TITLE_TRANSACTION_TYPES.label(values.transaction_type)} recorded for VIN ${current.vin}.`,
          metadata: { vehicleId, transactionId: inserted.rows[0].id },
        },
        client,
      );
    }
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
  const transactionDate = transfer.date_completed ?? new Date().toISOString().slice(0, 10);
  const customerLocation = await ensureLocation(client, "Customer");
  const previousLocationId =
    current.title_location_id ?? (await findLocationIdByName(client, current.title_location));
  const partyName = transfer.customer_name ?? null;

  await client.query(
    `INSERT INTO title_transactions
       (vehicle_id, transaction_type, transaction_date, previous_holder, new_holder,
        previous_location, new_location, previous_location_id, new_location_id,
        party_type, party_name, customer_id, customer_transfer_id, return_date, notes, created_by,
        dealership_location_id)
     VALUES ($1, 'customer_title_transfer', $2, $3, 'Customer', $4, 'Customer', $5, $6,
             'customer', $7, $8, $9, $2, $10, $11, $12)`,
    [
      transfer.vehicle_id,
      transactionDate,
      current.title_holder,
      current.title_location,
      previousLocationId,
      customerLocation?.id ?? null,
      partyName,
      transfer.customer_id,
      transfer.id,
      "Customer title transfer completed.",
      userId,
      current.dealership_location_id,
    ],
  );

  await client.query(
    `UPDATE title_records
        SET title_holder = 'Customer',
            title_location = 'Customer',
            title_location_id = COALESCE($4::uuid, title_location_id),
            title_status = 'with_customer',
            title_state = COALESCE($2, title_state),
            date_returned = COALESCE(date_returned, $3::date)
      WHERE vehicle_id = $1`,
    [transfer.vehicle_id, transfer.destination_title_state, transactionDate, customerLocation?.id ?? null],
  );

  if (transfer.customer_id) {
    await logCustomerActivity(
      {
        customerId: transfer.customer_id,
        actorId: userId,
        activityType: "title_transfer.completed",
        description: `Customer title transfer completed for VIN ${current.vin}.`,
        metadata: { vehicleId: transfer.vehicle_id, transferId: transfer.id },
      },
      client,
    );
  }
}

export type TitleRecordListItem = {
  id: string;
  vehicle_id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  vehicle_label: string;
  customer_name: string | null;
  title_status: string;
  title_state: string | null;
  title_number: string | null;
  title_holder: string | null;
  title_location: string | null;
  dealership_location_id: string | null;
  dealership_location: string | null;
  deal_number: string | null;
  activity_count: number;
  updated_at: string;
};

export async function listTitleRecords(
  filters: {
    search?: string;
    titleStatus?: string;
    locationScope?: LocationScope;
    bmvLocationId?: string;
  } = {},
): Promise<TitleRecordListItem[]> {
  const term = (filters.search ?? "").trim().slice(0, 100);
  const titleStatus =
    filters.titleStatus && TITLE_STATUSES.values.includes(filters.titleStatus) ? filters.titleStatus : "";
  const params: unknown[] = [term ? `%${term}%` : "", titleStatus];
  let scopeClause = "";
  if (filters.locationScope) {
    const scope = locationScopeClause("v.dealership_location_id", filters.locationScope, params.length + 1);
    params.push(...scope.params);
    scopeClause = `AND ${scope.sql}`;
  }
  let bmvClause = "";
  if (filters.bmvLocationId && isUuid(filters.bmvLocationId)) {
    params.push(filters.bmvLocationId);
    bmvClause = `AND EXISTS (
      SELECT 1 FROM title_transactions btx
       WHERE btx.vehicle_id = v.id
         AND btx.deleted_at IS NULL
         AND btx.bmv_location_id = $${params.length}::uuid
    )`;
  }
  return query<TitleRecordListItem>(
    `SELECT tr.id, tr.vehicle_id, v.vin, v.year, v.make, v.model,
            concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
            tr.title_status, tr.title_state, tr.title_number, tr.title_holder, tr.title_location,
            v.dealership_location_id, COALESCE(l.name, v.dealership_location) AS dealership_location,
            COALESCE(tr.deal_number, v.deal_number) AS deal_number,
            (SELECT COUNT(*)::int FROM title_transactions tt
              WHERE tt.vehicle_id = v.id AND tt.deleted_at IS NULL) AS activity_count,
            tr.updated_at
       FROM title_records tr
       JOIN vehicles v ON v.id = tr.vehicle_id
       LEFT JOIN customers c ON c.id = v.customer_id
       LEFT JOIN locations l ON l.id = v.dealership_location_id
      WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL
        AND ($1 = ''
          OR v.vin ILIKE $1
          OR concat_ws(' ', v.year, v.make, v.model) ILIKE $1
          OR COALESCE(tr.title_number, '') ILIKE $1
          OR COALESCE(tr.title_holder, '') ILIKE $1
          OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $1)
        AND ($2 = '' OR tr.title_status = $2)
        ${scopeClause}
        ${bmvClause}
      ORDER BY v.created_at DESC
      LIMIT 300`,
    params,
  );
}


/* ------------------------------------------------------------------ BMV submission helpers */

async function vehicleLabelFor(client: PoolClient, vehicleId: string): Promise<string> {
  const rows = await client.query<{ label: string }>(
    "SELECT concat_ws(' ', year, make, model) AS label FROM vehicles WHERE id = $1 LIMIT 1",
    [vehicleId],
  );
  return rows.rows[0]?.label ?? "";
}

async function dealNumberFor(client: PoolClient, vehicleId: string): Promise<string | null> {
  const rows = await client.query<{ deal_number: string | null }>(
    "SELECT NULLIF(trim(COALESCE(deal_number, '')), '') AS deal_number FROM vehicles WHERE id = $1 LIMIT 1",
    [vehicleId],
  );
  return rows.rows[0]?.deal_number ?? null;
}

async function employeeNameFor(client: PoolClient, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const rows = await client.query<{ name: string }>("SELECT name FROM users WHERE id = $1 LIMIT 1", [userId]);
  return rows.rows[0]?.name ?? null;
}

async function applicableRateFor(client: PoolClient, userId: string | null, date: string): Promise<string | null> {
  if (!userId) return null;
  const rows = await client.query<{ id: string }>(
    `SELECT id FROM employee_compensation_rates
      WHERE user_id = $1 AND superseded_by_id IS NULL
        AND effective_start_date <= $2::date
        AND (effective_end_date IS NULL OR effective_end_date >= $2::date)
      ORDER BY effective_start_date DESC, created_at DESC, id DESC
      LIMIT 1`,
    [userId, date],
  );
  return rows.rows[0]?.id ?? null;
}

async function applicablePayPerTitle(client: PoolClient, userId: string | null, date: string): Promise<number | null> {
  if (!userId) return null;
  const rows = await client.query<{ pay_per_title: number | string }>(
    `SELECT pay_per_title FROM employee_compensation_rates
      WHERE user_id = $1 AND superseded_by_id IS NULL
        AND effective_start_date <= $2::date
        AND (effective_end_date IS NULL OR effective_end_date >= $2::date)
      ORDER BY effective_start_date DESC, created_at DESC, id DESC
      LIMIT 1`,
    [userId, date],
  );
  return rows.rows[0] ? Math.round(Number(rows.rows[0].pay_per_title) * 100) / 100 : null;
}

async function updateBmvSubmission(
  client: PoolClient,
  params: {
    submissionId: string;
    transactionId: string;
    vehicleId: string;
    submittedById: string | null;
    bmvLocation: { id: string; name: string } | null;
    customerId: string | null;
    effectiveSubmissionDate: string | null;
  },
): Promise<void> {
  const existing = await client.query<{ submitted_by: string | null; submission_date: string; pay_per_title: number | string | null; rate_id: string | null }>(
    "SELECT submitted_by, submission_date::text AS submission_date, pay_per_title, rate_id FROM title_bmv_submissions WHERE id = $1 FOR UPDATE",
    [params.submissionId],
  );
  const row = existing.rows[0];
  if (!row) return;
  const nextDate = params.effectiveSubmissionDate ?? row.submission_date;
  // The employee credited at submission is kept unless an administrator
  // corrects the attribution later. Keep the original rate and amount too.
  await client.query(
    `UPDATE title_bmv_submissions
        SET title_transaction_id = $2, bmv_location_id = $3, bmv_location_name = $4,
            customer_id = COALESCE($5, customer_id), submission_date = $6,
            vin = (SELECT vin FROM vehicles WHERE id = $7),
            vehicle_label = (SELECT concat_ws(' ', year, make, model) FROM vehicles WHERE id = $7),
            deal_number = (SELECT NULLIF(trim(COALESCE(deal_number, '')), '') FROM vehicles WHERE id = $7)
      WHERE id = $1`,
    [
      params.submissionId,
      params.transactionId,
      params.bmvLocation?.id ?? null,
      params.bmvLocation?.name ?? null,
      params.customerId,
      nextDate,
      params.vehicleId,
    ],
  );
}

/** Marks a submission's earnings as reversed when the title activity itself is excluded. */
export async function markSubmissionExcluded(
  client: PoolClient,
  transactionId: string,
  actorId: string | null,
  actorName: string | null,
  reason: string,
): Promise<string | null> {
  const rows = await client.query<{ id: string }>(
    "SELECT id FROM title_bmv_submissions WHERE title_transaction_id = $1 LIMIT 1",
    [transactionId],
  );
  if (!rows.rows[0]) return null;
  const submissionId = rows.rows[0].id;
  const earnings = await client.query<{ id: string; user_id: string; status: string; amount: number | string }>(
    "SELECT id, user_id, status, amount FROM employee_title_earnings WHERE submission_id = $1 FOR UPDATE",
    [submissionId],
  );
  await client.query(
    `UPDATE title_bmv_submissions
        SET status = 'reversed', reversed_at = now(), reversed_by = $2, reversal_reason = $3
      WHERE id = $1 AND status <> 'reversed'`,
    [submissionId, actorId, reason],
  );
  const earning = earnings.rows[0];
  if (earning && earning.status === "active") {
    await client.query(
      `UPDATE employee_title_earnings
          SET status = 'reversed', reversed_at = now(), reversed_by = $2, reversal_reason = $3
        WHERE id = $1`,
      [earning.id, actorId, reason],
    );
    await client.query(
      `INSERT INTO title_earnings_audits
         (submission_id, earnings_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
       VALUES ($1,$2,'reversed',$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [
        submissionId,
        earning.id,
        reason,
        actorId,
        actorName,
        JSON.stringify({ status: "active", user_id: earning.user_id, amount: Number(earning.amount) }),
        JSON.stringify({ status: "reversed" }),
      ],
    );
  }
  return submissionId;
}
