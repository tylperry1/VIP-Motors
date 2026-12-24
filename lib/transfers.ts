import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { STATE_CODES, TRANSFER_STATUSES } from "./constants";
import { businessDateIso } from "./timezone";
import { query, withTransaction } from "./db";
import { logCustomerActivity } from "./customer-activity";
import { findOrCreateCustomer } from "./customers";
import { applyCustomerTransferCompletion } from "./titles";
import { locationScopeClause, type LocationScope } from "./location-filter";
import {
  attachDeadlineSummaries,
  deadlineInputsChanged,
  getDeadlineSettings,
  logDeadlineActivity,
  persistDeadlineArtifacts,
  prepareDeadlineFields,
  type DeadlineInputValues,
  type DeadlineRecord,
  type ExistingDeadlineFields,
  type PreparedDeadlineColumns,
} from "./title-deadlines";
import { isUuid, optionalDate, optionalText, text, validDateString } from "./validation";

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
  payment_status: string;
  amount_due: number;
  amount_received: number;
  date_received: string | null;
  payment_method: string | null;
  payment_notes: string | null;
  has_completion_record?: boolean;
  assigned_employee_id: string | null;
  deadline?: DeadlineRecord | null;
} & ExistingDeadlineFields;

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
         ct.purchase_state, ct.purchase_date, ct.delivery_date, ct.tag_rule_id, ct.tag_rule_snapshot,
         ct.tag_type, ct.tag_type_label, ct.tag_start_event, ct.tag_start_date, ct.temp_tag_issue_date,
         ct.temp_tag_number, ct.tag_expiration_date, ct.tag_expiration_type, ct.tag_expiration_estimated_date,
         ct.tag_expiration_overridden, ct.tag_expiration_verified_at, ct.tag_expiration_verified_by, ct.tag_confirmed,
         ct.assigned_employee_id, ct.payment_window_days, ct.safety_buffer_days, ct.settings_snapshot,
         ct.preferred_completion_date, ct.latest_safe_completion_date, ct.target_completion_date,
         ct.target_completion_override_date, ct.target_completion_overridden, ct.safety_buffer_override_days,
         ct.payment_window_conflict, ct.missing_tag_expiration, ct.original_purchase_date, ct.original_tag_expiration_date,
         ct.payment_status, ct.amount_due::float AS amount_due, ct.amount_received::float AS amount_received,
         ct.date_received, ct.payment_method, ct.payment_notes, ct.customer_documents_missing,
         ct.dealership_location_name_snapshot, ct.deadline_initialized,
         EXISTS (SELECT 1 FROM title_completion_records tc WHERE tc.transfer_id = ct.id) AS has_completion_record,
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
  const rows = await query<CustomerTransfer>(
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
  return attachDeadlineSummaries(rows);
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

export function validateTransferInput(
  body: Record<string, unknown>,
  options: { requireDeadlineFields?: boolean } = {},
): {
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
    date_requested: string | null;
    date_submitted: string | null;
    bmv_receipt: string | null;
    date_completed: string | null;
    status: string;
    notes: string | null;
    purchase_state: string | null;
    purchase_date: string | null;
    delivery_date: string | null;
    tag_rule_id: string | null;
    tag_type: string | null;
    temp_tag_issue_date: string | null;
    temp_tag_number: string | null;
    actual_expiration_date: string | null;
    tag_confirmed: boolean;
    assigned_employee_id: string | null;
    customer_documents_missing: string | null;
    dealership_location_id: string | null;
    deadlineFieldsProvided: boolean;
    actual_expiration_date_provided: boolean;
    assigned_employee_id_provided: boolean;
    customer_documents_missing_provided: boolean;
    dealership_location_id_provided: boolean;
    completed_by_employee_id: string | null;
    completion_notes: string | null;
    date_submitted_provided: boolean;
    date_completed_provided: boolean;
  };
} {
  const errors: Record<string, string> = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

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
  const purchase_state = stateValue(body.purchase_state, "purchase_state", "Purchase state");
  if (options.requireDeadlineFields && !purchase_state && !errors.purchase_state) {
    errors.purchase_state = "Select the purchase state.";
  }

  const date_requested = optionalDate(body.date_requested, "date_requested", errors);
  const date_submitted_provided = has("date_submitted");
  const date_completed_provided = has("date_completed");
  const date_submitted = optionalDate(body.date_submitted, "date_submitted", errors);
  const date_completed = optionalDate(body.date_completed, "date_completed", errors);
  if (date_submitted && date_requested && date_submitted < date_requested && !errors.date_submitted) {
    errors.date_submitted = "Submitted date cannot be before the requested date.";
  }

  const bmv_receipt = limit(body.bmv_receipt, "bmv_receipt", "BMV receipt", 120);
  const status = text(body.status) || "needs_transfer";
  if (!TRANSFER_STATUSES.values.includes(status)) errors.status = "Select a valid status.";
  const notes = limit(body.notes, "notes", "Notes", 5000);

  const purchase_date = optionalDate(body.purchase_date, "purchase_date", errors);
  if (options.requireDeadlineFields && !purchase_date && !errors.purchase_date) {
    errors.purchase_date = "Enter the purchase date.";
  }
  const delivery_date = optionalDate(body.delivery_date, "delivery_date", errors);
  const temp_tag_issue_date = optionalDate(body.temp_tag_issue_date, "temp_tag_issue_date", errors);
  const actual_expiration_date = optionalDate(body.actual_expiration_date, "actual_expiration_date", errors);
  const tag_rule_id = optionalText(body.tag_rule_id);
  if (tag_rule_id && !isUuid(tag_rule_id)) errors.tag_rule_id = "Select a valid temporary tag type.";
  const tag_type = limit(body.tag_type, "tag_type", "Temporary tag type", 80);
  const temp_tag_number = limit(body.temp_tag_number, "temp_tag_number", "Temporary tag number", 80);
  const assigned_employee_id = optionalText(body.assigned_employee_id);
  if (assigned_employee_id && !isUuid(assigned_employee_id)) {
    errors.assigned_employee_id = "Select a valid assigned employee.";
  }
  const customer_documents_missing = limit(
    body.customer_documents_missing,
    "customer_documents_missing",
    "Missing customer documents",
    1000,
  );
  const dealership_location_id = optionalText(body.dealership_location_id);
  if (dealership_location_id && !isUuid(dealership_location_id)) {
    errors.dealership_location_id = "Select a valid dealership location.";
  }
  const tag_confirmed =
    body.tag_confirmed === true ||
    body.tag_confirmed === "true" ||
    body.tag_confirmed === "on" ||
    body.tag_confirmed === "1";

  const completed_by_employee_id = optionalText(body.completed_by_employee_id);
  if (completed_by_employee_id && !isUuid(completed_by_employee_id)) {
    errors.completed_by_employee_id = "Select a valid employee.";
  }
  const completion_notes = limit(body.completion_notes, "completion_notes", "Completion notes", 5000);

  const deadlineKeys = [
    "purchase_state",
    "purchase_date",
    "delivery_date",
    "tag_rule_id",
    "tag_type",
    "temp_tag_issue_date",
    "temp_tag_number",
    "actual_expiration_date",
    "tag_confirmed",
  ];
  const deadlineFieldsProvided = deadlineKeys.some((key) => has(key));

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
      purchase_state,
      purchase_date,
      delivery_date,
      tag_rule_id,
      tag_type,
      temp_tag_issue_date,
      temp_tag_number,
      actual_expiration_date,
      tag_confirmed,
      assigned_employee_id,
      customer_documents_missing,
      dealership_location_id,
      deadlineFieldsProvided,
      actual_expiration_date_provided: has("actual_expiration_date"),
      assigned_employee_id_provided: has("assigned_employee_id"),
      customer_documents_missing_provided: has("customer_documents_missing"),
      dealership_location_id_provided: has("dealership_location_id"),
      completed_by_employee_id,
      completion_notes,
      date_submitted_provided,
      date_completed_provided,
    },
  };
}

type TransferValues = ReturnType<typeof validateTransferInput>["values"];

function toDeadlineInput(values: TransferValues): DeadlineInputValues {
  return {
    purchase_state: values.purchase_state,
    purchase_date: values.purchase_date,
    delivery_date: values.delivery_date,
    tag_type: values.tag_type,
    tag_rule_id: values.tag_rule_id,
    temp_tag_issue_date: values.temp_tag_issue_date,
    temp_tag_number: values.temp_tag_number,
    actual_expiration_date: values.actual_expiration_date,
    tag_confirmed: values.tag_confirmed,
    assigned_employee_id: values.assigned_employee_id,
    customer_documents_missing: values.customer_documents_missing,
    actual_expiration_date_provided: values.actual_expiration_date_provided,
  };
}

async function verifyOptionalLinks(
  client: PoolClient,
  values: { assigned_employee_id: string | null; dealership_location_id: string | null },
): Promise<void> {
  if (values.assigned_employee_id) {
    const rows = await client.query<{ id: string }>(
      "SELECT id FROM users WHERE id = $1 AND is_active = true LIMIT 1",
      [values.assigned_employee_id],
    );
    if (!rows.rows[0]) {
      throw new ApiError(400, "Selected assigned employee was not found.", {
        assigned_employee_id: "Select an active employee.",
      });
    }
  }
  if (values.dealership_location_id) {
    const rows = await client.query<{ id: string }>("SELECT id FROM locations WHERE id = $1 LIMIT 1", [
      values.dealership_location_id,
    ]);
    if (!rows.rows[0]) {
      throw new ApiError(400, "Selected dealership location was not found.", {
        dealership_location_id: "Select a valid dealership location.",
      });
    }
  }
}

async function locationNameFor(client: PoolClient, locationId: string | null): Promise<string | null> {
  if (!locationId || !isUuid(locationId)) return null;
  const rows = await client.query<{ name: string }>("SELECT name FROM locations WHERE id = $1 LIMIT 1", [locationId]);
  return rows.rows[0]?.name ?? null;
}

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

async function assertSingleActiveTransfer(
  client: PoolClient,
  vehicleId: string,
  excludeId: string | null,
): Promise<void> {
  // Serialize transfer creation/updates for the same vehicle so two requests
  // cannot both pass the check. The partial unique index is the final guard.
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`customer-transfer:${vehicleId}`]);
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM customer_transfers
      WHERE vehicle_id = $1 AND deleted_at IS NULL
        AND status NOT IN ('completed', 'cancelled')
        AND ($2::uuid IS NULL OR id <> $2::uuid)
      LIMIT 1`,
    [vehicleId, excludeId],
  );
  if (existing.rows[0]) {
    throw new ApiError(
      409,
      "This vehicle already has an active customer title transfer. Update the existing transfer instead of creating a duplicate.",
      { vehicle_id: "An active customer title transfer already exists for this vehicle." },
    );
  }
}

export async function createTransfer(values: TransferValues, userId: string): Promise<string> {
  return withTransaction(async (client) => {
    const { customerId, vehicle, customerName, customerPhone } = await prepareLinks(client, values);
    await verifyOptionalLinks(client, values);
    await assertSingleActiveTransfer(client, values.vehicle_id, null);
    const locationId = values.dealership_location_id ?? vehicle.dealership_location_id ?? null;
    const locationName = await locationNameFor(client, locationId);
    const settings = await getDeadlineSettings(client);
    const deadline = await prepareDeadlineFields(client, toDeadlineInput(values), null, userId, settings);
    // Requested date is a system date. Submitted and completed dates follow the status
    // unless an API caller supplies an explicit historical event date.
    const requestedDate = values.date_requested ?? businessDateIso();
    const submittedStage = ["submitted", "waiting_on_bmv", "completed"].includes(values.status);
    const submittedDate =
      values.date_submitted_provided
        ? values.date_submitted
        : submittedStage
          ? businessDateIso()
          : null;
    const completedDate =
      values.date_completed_provided
        ? values.date_completed
        : values.status === "completed"
          ? businessDateIso()
          : null;

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO customer_transfers
         (vehicle_id, customer_id, customer_name, customer_phone, deal_number,
          current_title_state, destination_title_state, date_requested, date_submitted,
          bmv_receipt, date_completed, status, notes, created_by, dealership_location_id,
          purchase_state, purchase_date, delivery_date, tag_rule_id, tag_rule_snapshot,
          tag_type, tag_type_label, tag_start_event, tag_start_date, temp_tag_issue_date, temp_tag_number,
          tag_expiration_date, tag_expiration_type, tag_expiration_estimated_date, tag_expiration_overridden,
          tag_expiration_verified_at, tag_expiration_verified_by, tag_confirmed, assigned_employee_id,
          payment_window_days, safety_buffer_days, settings_snapshot, preferred_completion_date,
          latest_safe_completion_date, target_completion_date, target_completion_override_date,
          target_completion_overridden, safety_buffer_override_days, payment_window_conflict,
          missing_tag_expiration, original_purchase_date, original_tag_expiration_date,
          customer_documents_missing, dealership_location_name_snapshot, deadline_initialized)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
               $16,$17,$18,$19,$20::jsonb,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,
               $35,$36,$37::jsonb,$38,$39,$40,$41,$42,$43,$44,$45,$46,$47,$48,$49,$50)
       RETURNING id`,
      [
        values.vehicle_id,
        customerId,
        customerName,
        customerPhone,
        values.deal_number ?? vehicle.deal_number,
        values.current_title_state ?? vehicle.title_state,
        values.destination_title_state,
        requestedDate,
        submittedDate,
        values.bmv_receipt,
        completedDate,
        values.status,
        values.notes,
        userId,
        locationId,
        deadline.purchase_state,
        deadline.purchase_date,
        deadline.delivery_date,
        deadline.tag_rule_id,
        deadline.tag_rule_snapshot ? JSON.stringify(deadline.tag_rule_snapshot) : null,
        deadline.tag_type,
        deadline.tag_type_label,
        deadline.tag_start_event,
        deadline.tag_start_date,
        deadline.temp_tag_issue_date,
        deadline.temp_tag_number,
        deadline.tag_expiration_date,
        deadline.tag_expiration_type,
        deadline.tag_expiration_estimated_date,
        deadline.tag_expiration_overridden,
        deadline.tag_expiration_verified_at,
        deadline.tag_expiration_verified_by,
        deadline.tag_confirmed,
        deadline.assigned_employee_id,
        deadline.payment_window_days,
        deadline.safety_buffer_days,
        JSON.stringify(deadline.settings_snapshot),
        deadline.preferred_completion_date,
        deadline.latest_safe_completion_date,
        deadline.target_completion_date,
        deadline.target_completion_override_date,
        deadline.target_completion_overridden,
        deadline.safety_buffer_override_days,
        deadline.payment_window_conflict,
        deadline.missing_tag_expiration,
        deadline.original_purchase_date,
        deadline.original_tag_expiration_date,
        deadline.customer_documents_missing,
        locationName,
        deadline.deadline_initialized,
      ],
    );
    const id = inserted.rows[0].id;

    await persistDeadlineArtifacts(client, id, values.vehicle_id, deadline, userId, "create");
    await client.query(
      `INSERT INTO title_deadline_payment_records
         (transfer_id, payment_status, amount_due, amount_received, recorded_by)
       VALUES ($1, 'not_due', 0, 0, $2)`,
      [id, userId],
    );
    await logDeadlineActivity(
      client,
      id,
      "created",
      `Customer title transfer created for VIN ${vehicle.vin}. Requested date ${requestedDate}.${
        deadline.purchase_state ? ` Purchase state ${deadline.purchase_state}.` : ""
      }${submittedDate ? ` Submitted date ${submittedDate}.` : ""}${completedDate ? ` Completed date ${completedDate}.` : ""}`,
      userId,
      {
        vehicle_id: values.vehicle_id,
        date_requested: requestedDate,
        date_submitted: submittedDate,
        date_completed: completedDate,
        purchase_state: deadline.purchase_state,
        purchase_date: deadline.purchase_date,
        tag_expiration_date: deadline.tag_expiration_date,
        target_completion_date: deadline.target_completion_date,
      },
    );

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
      const completed = completedDate ?? businessDateIso();
      await client.query(
        `INSERT INTO title_completion_records
           (transfer_id, actual_completion_date, completed_by_employee_id, completion_notes, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$5)
         ON CONFLICT (transfer_id) DO NOTHING`,
        [id, completed, values.completed_by_employee_id ?? userId, values.completion_notes, userId],
      );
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
    return id;
  });
}

type LockedTransfer = ExistingDeadlineFields & {
  id: string;
  vehicle_id: string;
  customer_id: string | null;
  customer_name: string | null;
  date_requested: string;
  date_submitted: string | null;
  date_completed: string | null;
  status: string;
  dealership_location_id: string | null;
  assigned_employee_id: string | null;
  customer_documents_missing: string | null;
};

function preserveDeadlineColumns(existing: ExistingDeadlineFields): PreparedDeadlineColumns {
  // Only the database columns are used when deadline inputs did not change.
  return {
    purchase_state: existing.purchase_state,
    purchase_date: existing.purchase_date,
    delivery_date: existing.delivery_date,
    tag_rule_id: existing.tag_rule_id,
    tag_rule_snapshot: existing.tag_rule_snapshot,
    tag_type: existing.tag_type,
    tag_type_label: existing.tag_type_label,
    tag_start_event: existing.tag_start_event,
    tag_start_date: existing.tag_start_date,
    temp_tag_issue_date: existing.temp_tag_issue_date,
    temp_tag_number: existing.temp_tag_number,
    tag_expiration_date: existing.tag_expiration_date,
    tag_expiration_type: existing.tag_expiration_type,
    tag_expiration_estimated_date: existing.tag_expiration_estimated_date,
    tag_expiration_overridden: existing.tag_expiration_overridden,
    tag_expiration_verified_at: existing.tag_expiration_verified_at,
    tag_expiration_verified_by: existing.tag_expiration_verified_by,
    tag_confirmed: existing.tag_confirmed,
    payment_window_days: Number(existing.payment_window_days),
    safety_buffer_days: Number(existing.safety_buffer_days),
    settings_snapshot: existing.settings_snapshot ?? {},
    preferred_completion_date: existing.preferred_completion_date,
    latest_safe_completion_date: existing.latest_safe_completion_date,
    target_completion_date: existing.target_completion_date,
    target_completion_override_date: existing.target_completion_override_date,
    target_completion_overridden: existing.target_completion_overridden,
    safety_buffer_override_days: existing.safety_buffer_override_days,
    payment_window_conflict: existing.payment_window_conflict,
    missing_tag_expiration: existing.missing_tag_expiration,
    original_purchase_date: existing.original_purchase_date,
    original_tag_expiration_date: existing.original_tag_expiration_date,
    customer_documents_missing: existing.customer_documents_missing,
    assigned_employee_id: null,
    deadline_initialized: existing.deadline_initialized,
    computation: {
      preferredCompletionDate: existing.preferred_completion_date,
      latestSafeCompletionDate: existing.latest_safe_completion_date,
      computedTargetCompletionDate: existing.target_completion_override_date ?? existing.target_completion_date,
      targetCompletionDate: existing.target_completion_date,
      paymentWindowConflict: existing.payment_window_conflict,
      missingTagExpiration: existing.missing_tag_expiration,
      insufficientSafeTime: false,
      daysRemaining: null,
      daysUntilTagExpiration: null,
      tagExpired: false,
      targetPassed: false,
      usedSafetyBufferDays: Number(existing.safety_buffer_override_days ?? existing.safety_buffer_days),
      datePriority: existing.missing_tag_expiration ? "missing_tag" : "on_track",
    },
    actual_expiration_date: existing.tag_expiration_type === "actual" ? existing.tag_expiration_date : null,
    usedSettings: {
      payment_window_days: Number(existing.payment_window_days),
      safety_buffer_days: Number(existing.safety_buffer_days),
      due_soon_days: 7,
      urgent_days: 3,
    },
  };
}

export async function updateTransfer(id: string, values: TransferValues, userId: string): Promise<void> {
  if (!isUuid(id)) throw new ApiError(404, "Transfer not found.");
  await withTransaction(async (client) => {
    const existingRows = await client.query<LockedTransfer>(
      "SELECT * FROM customer_transfers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [id],
    );
    const existing = existingRows.rows[0];
    if (!existing) throw new ApiError(404, "Transfer not found.");

    const { customerId, vehicle, customerName, customerPhone } = await prepareLinks(client, values, existing.customer_id);
    await verifyOptionalLinks(client, values);
    if (!["completed", "cancelled"].includes(values.status)) {
      await assertSingleActiveTransfer(client, values.vehicle_id, id);
    }

    // Milestone dates follow status transitions. Moving backward clears the current
    // milestone date, but the previous value stays in the activity history.
    const priorStatus = existing.status;
    const nextStatus = values.status;
    const submittedStage = ["submitted", "waiting_on_bmv", "completed"];
    const nextDateRequested = values.date_requested ?? existing.date_requested;
    let nextDateSubmitted = existing.date_submitted;
    let nextDateCompleted = existing.date_completed;
    if (values.date_submitted_provided) {
      nextDateSubmitted = values.date_submitted;
    } else if (submittedStage.includes(nextStatus) && !submittedStage.includes(priorStatus)) {
      nextDateSubmitted = businessDateIso();
    } else if (!submittedStage.includes(nextStatus) && ["submitted", "waiting_on_bmv", "completed"].includes(priorStatus)) {
      nextDateSubmitted = null;
    }
    if (values.date_completed_provided) {
      nextDateCompleted = values.date_completed;
    } else if (nextStatus === "completed" && priorStatus !== "completed") {
      nextDateCompleted = businessDateIso();
    } else if (nextStatus !== "completed" && priorStatus === "completed") {
      nextDateCompleted = null;
    }
    if (nextDateRequested && nextDateSubmitted && nextDateSubmitted < nextDateRequested) {
      throw new ApiError(400, "Please correct the highlighted fields.", {
        date_submitted: "Submitted date cannot be before the requested date.",
      });
    }

    const nextLocationId =
      values.dealership_location_id !== null
        ? values.dealership_location_id
        : existing.vehicle_id !== values.vehicle_id
          ? vehicle.dealership_location_id ?? null
          : existing.dealership_location_id ?? vehicle.dealership_location_id ?? null;
    const locationName = await locationNameFor(client, nextLocationId);

    const nextAssigned = values.assigned_employee_id_provided
      ? values.assigned_employee_id
      : existing.assigned_employee_id ?? null;
    const nextMissingDocs = values.customer_documents_missing_provided
      ? values.customer_documents_missing
      : existing.customer_documents_missing ?? null;

    const mergedInput: DeadlineInputValues = {
      purchase_state: values.purchase_state ?? existing.purchase_state,
      purchase_date: values.purchase_date ?? existing.purchase_date,
      delivery_date: values.delivery_date ?? existing.delivery_date,
      tag_type: values.tag_type ?? existing.tag_type,
      tag_rule_id: values.tag_rule_id ?? existing.tag_rule_id,
      temp_tag_issue_date: values.temp_tag_issue_date ?? existing.temp_tag_issue_date,
      temp_tag_number: values.temp_tag_number ?? existing.temp_tag_number,
      actual_expiration_date: values.actual_expiration_date_provided
        ? values.actual_expiration_date
        : existing.tag_expiration_type === "actual"
          ? existing.tag_expiration_date
          : null,
      tag_confirmed: values.tag_confirmed,
      assigned_employee_id: nextAssigned,
      customer_documents_missing: nextMissingDocs,
      actual_expiration_date_provided: values.actual_expiration_date_provided,
    };

    const deadlineChanged = values.deadlineFieldsProvided
      ? deadlineInputsChanged(existing, mergedInput)
      : !existing.deadline_initialized && Boolean(mergedInput.purchase_state || mergedInput.purchase_date);

    const settings = await getDeadlineSettings(client);
    let deadline: PreparedDeadlineColumns;
    if (deadlineChanged) {
      deadline = await prepareDeadlineFields(client, mergedInput, existing, userId, settings);
      deadline.assigned_employee_id = nextAssigned;
      deadline.customer_documents_missing = nextMissingDocs;
    } else {
      deadline = preserveDeadlineColumns(existing);
      deadline.assigned_employee_id = nextAssigned;
      deadline.customer_documents_missing = nextMissingDocs;
    }

    await client.query(
      `UPDATE customer_transfers
          SET vehicle_id = $2, customer_id = $3, customer_name = $4, customer_phone = $5,
              deal_number = $6, current_title_state = $7, destination_title_state = $8,
              date_requested = $9, date_submitted = $10, bmv_receipt = $11,
              date_completed = $12, status = $13, notes = $14,
              dealership_location_id = $15, dealership_location_name_snapshot = $16,
              purchase_state = $17, purchase_date = $18, delivery_date = $19, tag_rule_id = $20,
              tag_rule_snapshot = $21::jsonb, tag_type = $22, tag_type_label = $23,
              tag_start_event = $24, tag_start_date = $25, temp_tag_issue_date = $26, temp_tag_number = $27,
              tag_expiration_date = $28, tag_expiration_type = $29, tag_expiration_estimated_date = $30,
              tag_expiration_overridden = $31, tag_expiration_verified_at = $32, tag_expiration_verified_by = $33,
              tag_confirmed = $34, assigned_employee_id = $35, payment_window_days = $36,
              safety_buffer_days = $37, settings_snapshot = $38::jsonb,
              preferred_completion_date = $39, latest_safe_completion_date = $40,
              target_completion_date = $41, target_completion_override_date = $42,
              target_completion_overridden = $43, safety_buffer_override_days = $44,
              payment_window_conflict = $45, missing_tag_expiration = $46,
              original_purchase_date = $47, original_tag_expiration_date = $48,
              customer_documents_missing = $49, deadline_initialized = $50
        WHERE id = $1`,
      [
        id,
        values.vehicle_id,
        customerId,
        customerName ?? existing.customer_name ?? null,
        customerPhone,
        values.deal_number ?? vehicle.deal_number,
        values.current_title_state ?? vehicle.title_state,
        values.destination_title_state,
        nextDateRequested,
        nextDateSubmitted,
        values.bmv_receipt,
        nextDateCompleted,
        nextStatus,
        values.notes,
        nextLocationId,
        locationName,
        deadline.purchase_state,
        deadline.purchase_date,
        deadline.delivery_date,
        deadline.tag_rule_id,
        deadline.tag_rule_snapshot ? JSON.stringify(deadline.tag_rule_snapshot) : null,
        deadline.tag_type,
        deadline.tag_type_label,
        deadline.tag_start_event,
        deadline.tag_start_date,
        deadline.temp_tag_issue_date,
        deadline.temp_tag_number,
        deadline.tag_expiration_date,
        deadline.tag_expiration_type,
        deadline.tag_expiration_estimated_date,
        deadline.tag_expiration_overridden,
        deadline.tag_expiration_verified_at,
        deadline.tag_expiration_verified_by,
        deadline.tag_confirmed,
        nextAssigned,
        deadline.payment_window_days,
        deadline.safety_buffer_days,
        JSON.stringify(deadline.settings_snapshot ?? {}),
        deadline.preferred_completion_date,
        deadline.latest_safe_completion_date,
        deadline.target_completion_date,
        deadline.target_completion_override_date,
        deadline.target_completion_overridden,
        deadline.safety_buffer_override_days,
        deadline.payment_window_conflict,
        deadline.missing_tag_expiration,
        deadline.original_purchase_date,
        deadline.original_tag_expiration_date,
        nextMissingDocs,
        deadline.deadline_initialized,
      ].concat([]) as unknown[],
    );

    // The placeholder list above ends at $50; customerName fallback is re-read from customer_id if needed.
    if (deadlineChanged) {
      await persistDeadlineArtifacts(client, id, values.vehicle_id, deadline, userId, "update");
      await logDeadlineActivity(
        client,
        id,
        "deadline_recalculated",
        `Title deadline recalculated from updated purchase/temporary tag information. State: ${
          deadline.purchase_state ?? "—"
        }; Tag expiration: ${deadline.tag_expiration_date ?? "Missing"}; Target completion: ${
          deadline.target_completion_date ?? "Missing"
        }.`,
        userId,
        {
          purchase_state: deadline.purchase_state,
          tag_expiration_date: deadline.tag_expiration_date,
          tag_expiration_type: deadline.tag_expiration_type,
          target_completion_date: deadline.target_completion_date,
          payment_window_conflict: deadline.payment_window_conflict,
        },
      );
    }

    if (nextStatus !== priorStatus) {
      const milestoneParts: string[] = [];
      if (nextDateSubmitted !== existing.date_submitted) {
        milestoneParts.push(
          nextDateSubmitted
            ? `Submitted date set to ${nextDateSubmitted}${existing.date_submitted ? ` (was ${existing.date_submitted})` : ""}.`
            : `Submitted date cleared (was ${existing.date_submitted ?? "blank"}).`,
        );
      }
      if (nextDateCompleted !== existing.date_completed) {
        milestoneParts.push(
          nextDateCompleted
            ? `Completed date set to ${nextDateCompleted}${existing.date_completed ? ` (was ${existing.date_completed})` : ""}.`
            : `Completed date cleared (was ${existing.date_completed ?? "blank"}).`,
        );
      }
      await logDeadlineActivity(
        client,
        id,
        nextStatus === "completed" ? "status_completed" : nextStatus === "submitted" ? "submitted" : "status_changed",
        `Status changed from ${TRANSFER_STATUSES.label(priorStatus)} to ${TRANSFER_STATUSES.label(nextStatus)}.${
          milestoneParts.length ? ` ${milestoneParts.join(" ")}` : ""
        }`,
        userId,
        {
          previous_status: priorStatus,
          status: nextStatus,
          previous_date_submitted: existing.date_submitted,
          date_submitted: nextDateSubmitted,
          previous_date_completed: existing.date_completed,
          date_completed: nextDateCompleted,
          changed_by: userId,
          changed_at: new Date().toISOString(),
        },
      );
    }
    if (customerId) {
      await logCustomerActivity(
        {
          customerId,
          actorId: userId,
          activityType: "transfer.updated",
          description: `Customer title transfer updated for VIN ${vehicle.vin} (${TRANSFER_STATUSES.label(nextStatus)}).`,
          metadata: { transferId: id, vehicleId: values.vehicle_id, status: nextStatus },
        },
        client,
      );
    }
    if (nextStatus === "completed") {
      const completed = nextDateCompleted ?? businessDateIso();
      if (completed !== existing.date_completed) {
        await client.query("UPDATE customer_transfers SET date_completed = $2 WHERE id = $1", [id, completed]);
      }
      const completionRows = await client.query<{ id: string }>(
        "SELECT id FROM title_completion_records WHERE transfer_id = $1 LIMIT 1",
        [id],
      );
      if (!completionRows.rows[0]) {
        await client.query(
          `INSERT INTO title_completion_records
             (transfer_id, actual_completion_date, completed_by_employee_id, completion_notes, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$5)
           ON CONFLICT (transfer_id) DO NOTHING`,
          [
            id,
            completed,
            values.completed_by_employee_id ?? userId,
            values.completion_notes,
            userId,
          ],
        );
        await logDeadlineActivity(
          client,
          id,
          "completed",
          `Title transfer marked completed on ${completed}.`,
          userId,
          { completion_date: completed },
        );
      }
      await applyCustomerTransferCompletion(
        client,
        {
          id,
          vehicle_id: values.vehicle_id,
          customer_id: customerId,
          customer_name: customerName ?? existing.customer_name ?? null,
          date_completed: completed,
          destination_title_state: values.destination_title_state,
        },
        userId,
      );
    }
  });
}
