import { ApiError } from "./api";
import { accessHas, type AccessContext } from "./access";
import { recordAuditEvent } from "./audit";
import { CHARGE_OFF_STATUSES } from "./constants";
import { logCustomerActivity } from "./customer-activity";
import { query } from "./db";
import {
  notifyChargeOffStatusUpdated,
  notifyRepossessionApprovalRequired,
  notifyRepossessionReview,
  type ChargeOffNotice,
} from "./email-notifications";
import { accessLocationScope, locationScopeClause, type LocationScope } from "./location-filter";
import { recordVehicleRepossession } from "./repossessions";
import { createTitleException, resolveTitleException, type TitleOpsActor } from "./title-operations";
import { businessDateIso } from "./timezone";
import { isUuid, optionalDate, optionalText, text } from "./validation";

export type ChargeOffActor = {
  id: string;
  name: string;
  email: string;
  role: string;
};

export type ChargeOff = {
  id: string;
  charge_off_number: string;
  customer_id: string;
  customer_name: string | null;
  customer_number: string | null;
  vehicle_id: string;
  vehicle_label: string;
  vin: string;
  deal_id: string | null;
  deal_number: string | null;
  account_reference: string | null;
  dealership_location_id: string | null;
  dealership_location: string | null;
  charge_off_date: string;
  amount: number;
  reason: string;
  notes: string | null;
  status: string;
  repossession_review_requested: boolean;
  assigned_employee_id: string | null;
  assigned_employee_name: string | null;
  review_exception_id: string | null;
  review_exception_status: string | null;
  review_exception_assigned_employee_name: string | null;
  approved_by: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  referral_reference: string | null;
  referral_notes: string | null;
  referral_submitted_at: string | null;
  recovery_date: string | null;
  recovery_notes: string | null;
  title_transaction_id: string | null;
  title_transaction_type: string | null;
  title_transaction_date: string | null;
  title_processing_completed_at: string | null;
  title_processing_completed_by_name: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
};

const SELECT = `
  SELECT co.id, co.charge_off_number, co.customer_id,
         NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
         c.customer_number,
         co.vehicle_id,
         NULLIF(trim(concat_ws(' ', v.year, v.make, v.model)), '') AS vehicle_label,
         v.vin,
         co.deal_id, COALESCE(co.deal_number, d.deal_number) AS deal_number,
         co.account_reference, co.dealership_location_id,
         COALESCE(l.name, v.dealership_location, c.dealership_location) AS dealership_location,
         co.charge_off_date::text AS charge_off_date,
         co.amount::float AS amount,
         co.reason, co.notes, co.status, co.repossession_review_requested,
         co.assigned_employee_id, u.name AS assigned_employee_name,
         co.review_exception_id, x.status AS review_exception_status,
         x.assigned_employee_name AS review_exception_assigned_employee_name,
         co.approved_by, co.approved_by_name, co.approved_at,
         co.referral_reference, co.referral_notes, co.referral_submitted_at,
         co.recovery_date::text AS recovery_date, co.recovery_notes,
         co.title_transaction_id, tt.transaction_type AS title_transaction_type,
         tt.transaction_date::text AS title_transaction_date,
         co.title_processing_completed_at, co.title_processing_completed_by_name,
         co.created_by, co.created_by_name, co.created_at, co.updated_at
    FROM charge_offs co
    JOIN customers c ON c.id = co.customer_id
    JOIN vehicles v ON v.id = co.vehicle_id
    LEFT JOIN deals d ON d.id = co.deal_id
    LEFT JOIN locations l ON l.id = co.dealership_location_id
    LEFT JOIN users u ON u.id = co.assigned_employee_id
    LEFT JOIN title_exceptions x ON x.id = co.review_exception_id
    LEFT JOIN title_transactions tt ON tt.id = co.title_transaction_id
`;

function iso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function normalize(row: Record<string, unknown>): ChargeOff {
  return {
    ...(row as unknown as ChargeOff),
    amount: Number(row.amount ?? 0),
    approved_at: iso(row.approved_at),
    referral_submitted_at: iso(row.referral_submitted_at),
    title_processing_completed_at: iso(row.title_processing_completed_at),
    created_at: iso(row.created_at) ?? "",
    updated_at: iso(row.updated_at) ?? "",
  };
}

export async function listChargeOffs(filters: {
  customerId?: string | null;
  vehicleId?: string | null;
  locationScope?: LocationScope;
}): Promise<ChargeOff[]> {
  const params: unknown[] = [];
  const where: string[] = [];
  if (filters.customerId) {
    if (!isUuid(filters.customerId)) return [];
    params.push(filters.customerId);
    where.push(`co.customer_id = $${params.length}::uuid`);
  }
  if (filters.vehicleId) {
    if (!isUuid(filters.vehicleId)) return [];
    params.push(filters.vehicleId);
    where.push(`co.vehicle_id = $${params.length}::uuid`);
  }
  if (filters.locationScope) {
    const scope = locationScopeClause(
      "COALESCE(co.dealership_location_id, v.dealership_location_id, c.dealership_location_id)",
      filters.locationScope,
      params.length + 1,
    );
    params.push(...scope.params);
    where.push(scope.sql);
  }
  const rows = await query<Record<string, unknown>>(
    `${SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY co.created_at DESC, co.id DESC LIMIT 300`,
    params,
  );
  return rows.map(normalize);
}

export async function getChargeOff(id: string, scope?: LocationScope): Promise<ChargeOff | null> {
  if (!isUuid(id)) return null;
  const params: unknown[] = [id];
  let scopeSql = "";
  if (scope) {
    const clause = locationScopeClause(
      "COALESCE(co.dealership_location_id, v.dealership_location_id, c.dealership_location_id)",
      scope,
      2,
    );
    params.push(...clause.params);
    scopeSql = `AND ${clause.sql}`;
  }
  const rows = await query<Record<string, unknown>>(
    `${SELECT} WHERE co.id = $1::uuid ${scopeSql} LIMIT 1`,
    params,
  );
  return rows[0] ? normalize(rows[0]) : null;
}

/** Active employees with titles:edit who can own a repossession review task. */
export async function listChargeOffAssignees(locationId?: string | null): Promise<Array<{ id: string; name: string }>> {
  const rows = await query<{ id: string; name: string }>(
    `SELECT DISTINCT u.id, u.name
       FROM users u
       JOIN roles r ON r.key = COALESCE(NULLIF(u.role_key, ''), u.role)
       JOIN role_permissions rp ON rp.role_id = r.id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE u.is_active = true AND p.module = 'titles' AND p.action = 'edit'
        AND ($1::uuid IS NULL OR u.role = 'master_admin' OR u.all_locations = true
             OR EXISTS (SELECT 1 FROM user_locations ul WHERE ul.user_id = u.id AND ul.location_id = $1::uuid))
      ORDER BY u.name ASC`,
    [locationId ?? null],
  );
  return rows;
}

async function resolveAssignee(assignedId: string | null | undefined, vehicleId: string, locationId: string | null): Promise<{ id: string; name: string }> {
  if (assignedId) {
    if (!isUuid(assignedId)) throw new ApiError(400, "Select a valid employee.", { assigned_employee_id: "Employee not found." });
    const rows = await query<{ id: string; name: string }>(
      "SELECT id, name FROM users WHERE id = $1 AND is_active = true LIMIT 1",
      [assignedId],
    );
    if (!rows[0]) throw new ApiError(400, "Select a valid employee.", { assigned_employee_id: "Employee not found." });
    return rows[0];
  }
  const vehicleRows = await query<{ assigned_employee_id: string | null; name: string | null }>(
    `SELECT tr.assigned_employee_id, u.name
       FROM title_records tr
       LEFT JOIN users u ON u.id = tr.assigned_employee_id AND u.is_active = true
      WHERE tr.vehicle_id = $1 AND tr.deleted_at IS NULL
      ORDER BY tr.created_at DESC LIMIT 1`,
    [vehicleId],
  );
  if (vehicleRows[0]?.assigned_employee_id && vehicleRows[0]?.name) {
    return { id: vehicleRows[0].assigned_employee_id, name: vehicleRows[0].name };
  }
  const assignees = await listChargeOffAssignees(locationId);
  if (assignees[0]) return assignees[0];
  throw new ApiError(400, "Select the employee who will review the repossession.", {
    assigned_employee_id: "No active employee with title edit permission was found for this dealership.",
  });
}

function noticeFor(co: ChargeOff): ChargeOffNotice {
  return {
    chargeOffId: co.id,
    customerId: co.customer_id,
    chargeOffNumber: co.charge_off_number,
    customerName: co.customer_name || co.customer_number || "Customer",
    vehicleLabel: co.vehicle_label || "Vehicle",
    vin: co.vin,
    amount: co.amount,
    dealership: co.dealership_location,
    assignedEmployeeName: co.assigned_employee_name,
  };
}

async function addExceptionEvent(exceptionId: string | null, note: string, actor: ChargeOffActor): Promise<void> {
  if (!exceptionId) return;
  await query(
    "INSERT INTO title_exception_events (exception_id, event_type, note, actor_id, actor_name) VALUES ($1, 'note', $2, $3, $4)",
    [exceptionId, note, actor.id, actor.name],
  );
}

export async function createChargeOff(
  body: Record<string, unknown>,
  actor: ChargeOffActor,
  access: AccessContext,
): Promise<ChargeOff> {
  if (!accessHas(access, "customers:edit")) {
    throw new ApiError(403, "You do not have permission to record a charge-off.");
  }
  const errors: Record<string, string> = {};
  const customerId = optionalText(body.customer_id);
  if (!customerId || !isUuid(customerId)) errors.customer_id = "Select a customer.";
  const vehicleId = optionalText(body.vehicle_id);
  if (!vehicleId || !isUuid(vehicleId)) errors.vehicle_id = "Select a vehicle.";
  const dealId = optionalText(body.deal_id);
  if (dealId && !isUuid(dealId)) errors.deal_id = "Select a valid deal.";
  const dealNumberInput = optionalText(body.deal_number)?.slice(0, 80) ?? null;
  const accountReference = optionalText(body.account_reference)?.slice(0, 120) ?? null;
  const chargeOffDate = optionalDate(body.charge_off_date, "charge_off_date", errors) ?? businessDateIso();
  const rawAmount = text(body.amount).replace(/[$,\s]/g, "");
  const amount = Number(rawAmount);
  if (!rawAmount) errors.amount = "Enter the charge-off amount.";
  else if (!Number.isFinite(amount) || amount <= 0 || amount > 99_999_999) errors.amount = "Enter a valid amount greater than zero.";
  const reason = text(body.reason).slice(0, 1000);
  if (!reason) errors.reason = "Enter the reason for the charge-off.";
  const notes = optionalText(body.notes)?.slice(0, 5000) ?? null;
  const requestReview = body.request_repossession_review === true;
  const assignedInput = optionalText(body.assigned_employee_id);
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Please correct the highlighted fields.", errors);
  if (!customerId || !vehicleId) throw new ApiError(400, "Select a customer and vehicle.");

  const [customerRows, vehicleRows] = await Promise.all([
    query<{ id: string; name: string | null; customer_number: string; dealership_location_id: string | null }>(
      `SELECT id, NULLIF(trim(concat_ws(' ', first_name, last_name)), '') AS name, customer_number, dealership_location_id
         FROM customers WHERE id = $1 LIMIT 1`,
      [customerId],
    ),
    query<{ id: string; vin: string; label: string; customer_id: string | null; dealership_location_id: string | null; deal_id: string | null; deal_number: string | null }>(
      `SELECT v.id, v.vin, NULLIF(trim(concat_ws(' ', v.year, v.make, v.model)), '') AS label,
              v.customer_id, v.dealership_location_id, v.deal_id, d.deal_number
         FROM vehicles v LEFT JOIN deals d ON d.id = v.deal_id
        WHERE v.id = $1 AND v.deleted_at IS NULL LIMIT 1`,
      [vehicleId],
    ),
  ]);
  const customer = customerRows[0];
  const vehicle = vehicleRows[0];
  if (!customer) throw new ApiError(400, "Selected customer not found.", { customer_id: "Customer not found." });
  if (!vehicle) throw new ApiError(400, "Selected vehicle not found.", { vehicle_id: "Vehicle not found." });
  const association = await query<{ ok: boolean }>(
    `SELECT (v.customer_id = $1 OR EXISTS (
       SELECT 1 FROM customer_vehicles cv WHERE cv.customer_id = $1 AND cv.vehicle_id = v.id
     )) AS ok FROM vehicles v WHERE v.id = $2 LIMIT 1`,
    [customerId, vehicleId],
  );
  if (!association[0]?.ok) {
    throw new ApiError(400, "The selected vehicle is not associated with this customer.", {
      vehicle_id: "Select a vehicle associated with this customer.",
    });
  }

  let dealIdValue: string | null = null;
  let dealNumber: string | null = dealNumberInput;
  if (dealId) {
    const dealRows = await query<{ id: string; deal_number: string; customer_id: string | null; vehicle_id: string | null }>(
      "SELECT id, deal_number, customer_id, vehicle_id FROM deals WHERE id = $1 LIMIT 1",
      [dealId],
    );
    if (!dealRows[0]) throw new ApiError(400, "Selected deal not found.", { deal_id: "Deal not found." });
    if (
      (dealRows[0].customer_id && dealRows[0].customer_id !== customerId) ||
      (dealRows[0].vehicle_id && dealRows[0].vehicle_id !== vehicleId)
    ) {
      throw new ApiError(400, "The selected deal does not match this customer and vehicle.", { deal_id: "Select a deal for this customer and vehicle." });
    }
    dealIdValue = dealRows[0].id;
    dealNumber = dealRows[0].deal_number;
  } else if (vehicle.deal_id && vehicle.deal_number) {
    dealIdValue = vehicle.deal_id;
    dealNumber = vehicle.deal_number;
  }

  const requestedLocation = optionalText(body.dealership_location_id);
  if (requestedLocation && !isUuid(requestedLocation)) {
    throw new ApiError(400, "Select a valid dealership.", { dealership_location_id: "Dealership not found." });
  }
  const locationId = requestedLocation ?? vehicle.dealership_location_id ?? customer.dealership_location_id;
  if (locationId) {
    const locationRows = await query<{ id: string; name: string }>(
      "SELECT id, name FROM locations WHERE id = $1 AND active = true LIMIT 1",
      [locationId],
    );
    if (!locationRows[0]) throw new ApiError(400, "Selected dealership not found.", { dealership_location_id: "Dealership not found." });
    if (!access.allLocations && !access.locationIds.includes(locationId)) {
      throw new ApiError(403, "You can only record charge-offs for dealerships assigned to you.");
    }
  }

  const scope = accessLocationScope(access);
  let assignee: { id: string; name: string } | null = null;
  if (requestReview || assignedInput) {
    assignee = await resolveAssignee(assignedInput, vehicleId, locationId);
  }

  const nextNumber = await query<{ n: string }>("SELECT nextval('public.charge_off_number_seq')::text AS n");
  const chargeOffNumber = `CHG-${String(nextNumber[0]?.n ?? "0").padStart(6, "0")}`;
  let exceptionId: string | null = null;
  if (requestReview && assignee) {
    const exception = await createTitleException(
      vehicleId,
      actor as TitleOpsActor,
      {
        exception_type: "repossession_review",
        description: `Charge-off ${chargeOffNumber} requires repossession review. Customer: ${customer.name || customer.customer_number}. Amount: $${amount.toFixed(2)}. ${reason}`,
        priority: "high",
        assigned_employee_id: assignee.id,
        next_action: "Review the charge-off record and documents. Administrator approval is required before recovery.",
        follow_up_date: chargeOffDate,
      },
      scope,
      { notify: false },
    );
    exceptionId = exception.id;
  }

  const status = requestReview ? "repossession_review_required" : "recorded";
  const inserted = await query<{ id: string }>(
    `INSERT INTO charge_offs
       (charge_off_number, customer_id, vehicle_id, deal_id, deal_number, account_reference,
        dealership_location_id, charge_off_date, amount, reason, notes, status,
        repossession_review_requested, assigned_employee_id, review_exception_id, created_by, created_by_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     RETURNING id`,
    [
      chargeOffNumber, customerId, vehicleId, dealIdValue, dealNumber, accountReference,
      locationId, chargeOffDate, amount.toFixed(2), reason, notes, status,
      requestReview, assignee?.id ?? null, exceptionId, actor.id, actor.name,
    ],
  );
  const id = inserted[0].id;

  await logCustomerActivity({
    customerId,
    actorId: actor.id,
    activityType: "charge_off.recorded",
    description: `Charge-off ${chargeOffNumber} recorded for ${vehicle.label || "vehicle"} ${vehicle.vin} ($${amount.toFixed(2)}).`,
    metadata: { chargeOffId: id, vehicleId, dealId: dealIdValue, amount, status, exceptionId },
  });
  await recordAuditEvent({
    event_type: "charge_off.recorded",
    actorId: actor.id,
    actorEmail: actor.email,
    details: { charge_off_id: id, charge_off_number: chargeOffNumber, customer_id: customerId, vehicle_id: vehicleId, amount, request_review: requestReview, location_id: locationId },
  });

  const created = await getChargeOff(id);
  if (!created) throw new ApiError(500, "Charge-off could not be loaded.");
  if (requestReview && assignee) {
    await notifyRepossessionReview({ ...noticeFor(created), assigneeId: assignee.id, actorId: actor.id, key: "requested" });
    await notifyRepossessionApprovalRequired({ ...noticeFor(created), locationId, actorId: actor.id, key: "requested" });
  }
  return created;
}

export async function updateChargeOff(
  existing: ChargeOff,
  body: Record<string, unknown>,
  actor: ChargeOffActor,
  access: AccessContext,
): Promise<ChargeOff> {
  const action = text(body.action);
  const scope = accessLocationScope(access);
  const required = (permission: string, message: string) => {
    if (!accessHas(access, permission)) throw new ApiError(403, message);
  };
  const load = async () => {
    const updated = await getChargeOff(existing.id);
    if (!updated) throw new ApiError(404, "Charge-off not found.");
    return updated;
  };
  const audit = async (event: string, details: Record<string, unknown> = {}) => {
    await recordAuditEvent({
      event_type: event,
      actorId: actor.id,
      actorEmail: actor.email,
      details: { charge_off_id: existing.id, charge_off_number: existing.charge_off_number, ...details },
    });
  };
  const activity = async (description: string, metadata: Record<string, unknown> = {}) => {
    await logCustomerActivity({
      customerId: existing.customer_id,
      actorId: actor.id,
      activityType: `charge_off.${action}`,
      description,
      metadata: { chargeOffId: existing.id, vehicleId: existing.vehicle_id, status: existing.status, ...metadata },
    });
  };
  const notifyStatus = async (statusKey: string, statusLabel: string, update: string, recipientIds: Array<string | null | undefined>) => {
    await notifyChargeOffStatusUpdated({
      ...noticeFor(existing),
      statusKey,
      statusLabel,
      update,
      recipientIds,
      actorId: actor.id,
    }).catch(() => undefined);
  };

  if (action === "assign") {
    if (!accessHas(access, "customers:edit") && !accessHas(access, "titles:edit")) {
      throw new ApiError(403, "You do not have permission to assign this charge-off.");
    }
    if (existing.status === "title_processing_completed") throw new ApiError(409, "This charge-off is completed.");
    const assignee = await resolveAssignee(optionalText(body.assigned_employee_id) ?? undefined, existing.vehicle_id, existing.dealership_location_id);
    await query("UPDATE charge_offs SET assigned_employee_id = $2 WHERE id = $1", [existing.id, assignee.id]);
    if (existing.review_exception_id) {
      await query(
        "UPDATE title_exceptions SET assigned_employee_id = $2, assigned_employee_name = $3, updated_at = now() WHERE id = $1",
        [existing.review_exception_id, assignee.id, assignee.name],
      );
      await addExceptionEvent(existing.review_exception_id, `Reassigned to ${assignee.name}.`, actor);
    }
    await activity(`Charge-off ${existing.charge_off_number} reassigned to ${assignee.name}.`, { assigned_employee_id: assignee.id });
    await audit("charge_off.assigned", { assigned_employee_id: assignee.id });
    const updated = await load();
    if (updated.status === "repossession_review_required") {
      await notifyRepossessionReview({ ...noticeFor(updated), assigneeId: assignee.id, actorId: actor.id, key: `assigned:${assignee.id}:${updated.review_exception_id ?? "none"}` }).catch(() => undefined);
    }
    return updated;
  }

  if (action === "request_repossession_review") {
    required("customers:edit", "You do not have permission to request repossession review.");
    if (existing.status !== "recorded") throw new ApiError(409, "Repossession review can only be requested for a recorded charge-off.");
    const assignee = await resolveAssignee(optionalText(body.assigned_employee_id) ?? existing.assigned_employee_id, existing.vehicle_id, existing.dealership_location_id);
    const exception = await createTitleException(
      existing.vehicle_id,
      actor as TitleOpsActor,
      {
        exception_type: "repossession_review",
        description: `Charge-off ${existing.charge_off_number} requires repossession review. Customer: ${existing.customer_name || existing.customer_number || "Customer"}. Amount: $${existing.amount.toFixed(2)}. ${existing.reason}`,
        priority: "high",
        assigned_employee_id: assignee.id,
        next_action: "Review the charge-off record and documents. Administrator approval is required before recovery.",
        follow_up_date: existing.charge_off_date,
      },
      scope,
      { notify: false },
    );
    await query(
      `UPDATE charge_offs
          SET status = 'repossession_review_required', repossession_review_requested = true,
              assigned_employee_id = $2, review_exception_id = $3
        WHERE id = $1`,
      [existing.id, assignee.id, exception.id],
    );
    await activity(`Repossession review requested for charge-off ${existing.charge_off_number}; assigned to ${assignee.name}.`, { exception_id: exception.id, assigned_employee_id: assignee.id });
    await audit("charge_off.repossession_review_requested", { exception_id: exception.id, assigned_employee_id: assignee.id });
    const updated = await load();
    await notifyRepossessionReview({ ...noticeFor(updated), assigneeId: assignee.id, actorId: actor.id, key: "requested" }).catch(() => undefined);
    await notifyRepossessionApprovalRequired({ ...noticeFor(updated), locationId: existing.dealership_location_id, actorId: actor.id, key: "requested" }).catch(() => undefined);
    return updated;
  }

  if (action === "approve_repossession") {
    required("titles:approve", "Only an authorized administrator can approve a repossession.");
    if (existing.status !== "repossession_review_required") throw new ApiError(409, "Only a charge-off awaiting repossession review can be approved.");
    await query(
      `UPDATE charge_offs
          SET status = 'repossession_approved', approved_by = $2, approved_by_name = $3, approved_at = now()
        WHERE id = $1`,
      [existing.id, actor.id, actor.name],
    );
    await addExceptionEvent(existing.review_exception_id, `Repossession approved by ${actor.name}.`, actor);
    await activity(`Repossession approved for charge-off ${existing.charge_off_number} by ${actor.name}.`, { approved_by: actor.id });
    await audit("charge_off.repossession_approved", { approved_by: actor.id });
    const updated = await load();
    await notifyStatus("repossession_approved", "Repossession Approved", `Administrator ${actor.name} approved repossession review.`, [existing.created_by, existing.assigned_employee_id]);
    return updated;
  }

  if (action === "submit_referral") {
    required("titles:edit", "You do not have permission to update repossession referral details.");
    if (existing.status !== "repossession_approved") throw new ApiError(409, "Only an approved repossession can be referred.");
    const referralReference = optionalText(body.referral_reference)?.slice(0, 200) ?? null;
    const referralNotes = optionalText(body.referral_notes ?? body.notes)?.slice(0, 2000) ?? null;
    await query(
      `UPDATE charge_offs
          SET status = 'repossession_referral_submitted', referral_reference = $2, referral_notes = $3,
              referral_submitted_at = now()
        WHERE id = $1`,
      [existing.id, referralReference, referralNotes],
    );
    await addExceptionEvent(existing.review_exception_id, `Repossession referral submitted${referralReference ? ` (${referralReference})` : ""}.`, actor);
    await activity(`Repossession referral submitted for charge-off ${existing.charge_off_number}${referralReference ? ` (${referralReference})` : ""}.`, { referral_reference: referralReference });
    await audit("charge_off.repossession_referral_submitted", { referral_reference: referralReference });
    const updated = await load();
    await notifyStatus("repossession_referral_submitted", "Repossession Referral Submitted", `Referral submitted by ${actor.name}${referralReference ? ` (${referralReference})` : ""}.`, [existing.created_by, existing.assigned_employee_id, existing.approved_by]);
    return updated;
  }

  if (action === "record_recovery") {
    required("titles:edit", "You do not have permission to record a vehicle recovery.");
    if (!["repossession_approved", "repossession_referral_submitted"].includes(existing.status)) {
      throw new ApiError(409, "Repossession must be approved before a vehicle recovery can be recorded.");
    }
    const recoveryDate = optionalDate(body.recovery_date, "recovery_date", {}) ?? businessDateIso();
    const recoveryNotes = optionalText(body.recovery_notes ?? body.notes)?.slice(0, 2000) ?? null;
    const titleWorkRequired = body.title_work_required === true;
    const { transaction } = await recordVehicleRepossession(
      existing.vehicle_id,
      actor,
      {
        ...body,
        transaction_date: body.transaction_date ?? recoveryDate,
        title_work_required: titleWorkRequired,
        customer_id: body.customer_id ?? existing.customer_id,
        notes: optionalText(body.notes) ?? recoveryNotes ?? `Vehicle recovered for charge-off ${existing.charge_off_number}.`,
      },
      { charge_off_id: existing.id, charge_off_number: existing.charge_off_number, recovery_recorded_by_charge_off: true },
    );
    await query(
      `UPDATE charge_offs
          SET status = 'vehicle_recovered', recovery_date = $2::date, recovery_notes = $3, title_transaction_id = $4
        WHERE id = $1`,
      [existing.id, recoveryDate, recoveryNotes, transaction.id],
    );
    await addExceptionEvent(
      existing.review_exception_id,
      `Vehicle recovered on ${recoveryDate}. Title transaction ${transaction.id.slice(0, 8)} created.${titleWorkRequired ? " Repossession title work is required." : " No new title work required."}`,
      actor,
    );
    if (existing.review_exception_id && !titleWorkRequired) {
      const exceptionRows = await query<{ status: string }>("SELECT status FROM title_exceptions WHERE id = $1 LIMIT 1", [existing.review_exception_id]);
      if (exceptionRows[0]?.status === "open") {
        try {
          await resolveTitleException(existing.vehicle_id, existing.review_exception_id, actor as TitleOpsActor, { resolution_notes: `Vehicle recovered for charge-off ${existing.charge_off_number}. No additional repossession title work required.` }, scope);
        } catch {
          // The recovery is already recorded; an exception resolution failure must not roll it back.
        }
      }
    }
    await activity(`Vehicle recovery recorded for charge-off ${existing.charge_off_number} (${existing.vin}) on ${recoveryDate}.`, { recovery_date: recoveryDate, title_transaction_id: transaction.id, title_work_required: titleWorkRequired });
    await audit("charge_off.vehicle_recovered", { recovery_date: recoveryDate, title_transaction_id: transaction.id, title_work_required: titleWorkRequired });
    const updated = await load();
    await notifyStatus("vehicle_recovered", "Vehicle Recovered", `${actor.name} recorded vehicle recovery on ${recoveryDate}.`, [existing.created_by, existing.assigned_employee_id, existing.approved_by]);
    return updated;
  }

  if (action === "complete_title_processing") {
    required("titles:edit", "You do not have permission to complete title processing.");
    if (existing.status !== "vehicle_recovered") throw new ApiError(409, "Vehicle recovery must be recorded before title processing can be completed.");
    const note = optionalText(body.note ?? body.notes)?.slice(0, 2000) ?? null;
    if (existing.review_exception_id) {
      const exceptionRows = await query<{ status: string }>("SELECT status FROM title_exceptions WHERE id = $1 LIMIT 1", [existing.review_exception_id]);
      if (exceptionRows[0]?.status === "open") {
        await resolveTitleException(
          existing.vehicle_id,
          existing.review_exception_id,
          actor as TitleOpsActor,
          { resolution_notes: note || `Repossession title processing completed for charge-off ${existing.charge_off_number}.` },
          scope,
        );
      }
    }
    await query(
      `UPDATE charge_offs
          SET status = 'title_processing_completed', title_processing_completed_at = now(),
              title_processing_completed_by = $2, title_processing_completed_by_name = $3
        WHERE id = $1`,
      [existing.id, actor.id, actor.name],
    );
    await activity(`Title processing completed for charge-off ${existing.charge_off_number}.`, { note });
    await audit("charge_off.title_processing_completed", { note });
    const updated = await load();
    await notifyStatus("title_processing_completed", "Title Processing Completed", `${actor.name} completed repossession title processing.`, [existing.created_by, existing.assigned_employee_id, existing.approved_by]);
    return updated;
  }

  if (action === "update_task_note") {
    required("titles:edit", "You do not have permission to update the review task.");
    const note = optionalText(body.note ?? body.notes)?.slice(0, 2000);
    if (!note) throw new ApiError(400, "Enter a task note.");
    await addExceptionEvent(existing.review_exception_id, note, actor);
    await activity(`Task note added to charge-off ${existing.charge_off_number}: ${note}`, { note });
    await audit("charge_off.task_note", { note });
    return load();
  }

  throw new ApiError(400, "Choose a valid charge-off action.");
}

export function chargeOffStatusLabel(status: string): string {
  return CHARGE_OFF_STATUSES.label(status);
}

