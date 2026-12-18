import { ApiError } from "./api";
import {
  INSURANCE_SETTLEMENT_STATUSES,
  INSURANCE_VEHICLE_DISPOSITIONS,
  TITLE_BRAND_VALUES,
  TITLE_BRAND_VERIFICATION_STATUSES,
  TITLE_PROCESSING_STATUSES,
  TITLE_TRANSACTION_CATEGORIES,
} from "./constants";
import { query, withTransaction } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { isUuid, optionalText, text, validDateString } from "./validation";

export type InsuranceActor = { id: string; name: string; role?: string | null };

const STAGE_KEYS = TITLE_PROCESSING_STATUSES.values;
const BRAND_STATES = ["IN", "OH", "KY"];

type DetailRow = {
  id: string;
  vehicle_id: string;
  title_record_id: string | null;
  title_transaction_id: string | null;
  insurance_company: string;
  adjuster_name: string | null;
  adjuster_phone: string | null;
  adjuster_email: string | null;
  claim_number: string | null;
  policyholder_name: string | null;
  policyholder_phone: string | null;
  policyholder_email: string | null;
  policyholder_address: string | null;
  date_of_loss: string | null;
  date_declared_total_loss: string | null;
  settlement_status: string;
  settlement_amount: string | number | null;
  settlement_approval_date: string | null;
  vehicle_disposition: string | null;
  owner_retains_vehicle: boolean | null;
  insurer_acquires_vehicle: boolean | null;
  original_title_status: string | null;
  current_title_holder: string | null;
  assigned_employee_id: string | null;
  dealership_location_id: string | null;
  physical_vehicle_location: string | null;
  physical_title_location: string | null;
  next_required_action: string | null;
  follow_up_date: string | null;
  notes: string | null;
  stage: string;
  stage_entered_at: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
};

function dateValue(value: unknown, field: string, label: string): string | null {
  const raw = optionalText(value);
  if (!raw) return null;
  if (!validDateString(raw)) throw new ApiError(400, `${label} must be a valid date (YYYY-MM-DD).`, { [field]: "Enter a valid date." });
  return raw;
}

function boolValue(value: unknown): boolean | null {
  if (value === true || value === "true" || value === "on" || value === "1") return true;
  if (value === false || value === "false" || value === "0") return false;
  if (value === "" || value === undefined) return null;
  return null;
}

function amountValue(value: unknown): number | null {
  if (value === "" || value === null || value === undefined) return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > 99_999_999) {
    throw new ApiError(400, "Settlement amount must be a positive number.", { settlement_amount: "Enter a valid amount." });
  }
  return Math.round(num * 100) / 100;
}

function selectEnum(value: unknown, allowed: string[], field: string, label: string): string | null {
  const raw = optionalText(value);
  if (!raw) return null;
  if (!allowed.includes(raw)) throw new ApiError(400, `Select a valid ${label}.`, { [field]: `Select a valid ${label}.` });
  return raw;
}

async function assertVehicleAccess(vehicleId: string, scope: LocationScope): Promise<{
  id: string; vin: string; vehicle_label: string; dealership_location_id: string | null; customer_name: string | null;
  title_record_id: string | null; processing_status: string | null;
}> {
  if (!isUuid(vehicleId)) throw new ApiError(400, "Select a valid vehicle.", { vehicle_id: "Vehicle is required." });
  const scoped = locationScopeClause("v.dealership_location_id", scope, 2);
  const rows = await query<{
    id: string; vin: string; vehicle_label: string; dealership_location_id: string | null; customer_name: string | null;
    title_record_id: string | null; processing_status: string | null;
  }>(
    `SELECT v.id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            v.dealership_location_id,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
            tr.id AS title_record_id, tr.processing_status
       FROM vehicles v
       LEFT JOIN customers c ON c.id = v.customer_id
       LEFT JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
      WHERE v.id = $1 AND v.deleted_at IS NULL AND ${scoped.sql}
      LIMIT 1`,
    [vehicleId, ...scoped.params],
  );
  if (!rows[0]) throw new ApiError(404, "Vehicle not found or outside your locations.");
  return rows[0];
}

async function insertActivity(
  client: import("pg").PoolClient,
  detail: { id: string; vehicle_id: string; title_transaction_id: string | null },
  eventType: string,
  description: string,
  actor: InsuranceActor,
): Promise<void> {
  await client.query(
    `INSERT INTO insurance_activity
       (insurance_detail_id, vehicle_id, title_transaction_id, event_type, description, actor_id, actor_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [detail.id, detail.vehicle_id, detail.title_transaction_id, eventType, description, actor.id, actor.name],
  );
}

async function appendStageHistory(
  client: import("pg").PoolClient,
  detail: { vehicle_id: string; title_record_id: string | null },
  fromStage: string,
  toStage: string,
  actor: InsuranceActor,
  note: string | null,
): Promise<void> {
  // Update through title_records so the trigger writes the standard history row.
  if (!detail.title_record_id) return;
  const before = await client.query<{ processing_status: string }>(
    "SELECT processing_status FROM title_records WHERE id = $1 FOR UPDATE",
    [detail.title_record_id],
  );
  if (!before.rows[0]) return;
  const current = before.rows[0].processing_status;
  if (current === toStage) return;
  await client.query("UPDATE title_records SET processing_status = $2 WHERE id = $1", [detail.title_record_id, toStage]);
  await client.query(
    `UPDATE title_processing_history
        SET changed_by = $4, changed_by_name = $5, note = COALESCE($6::text, note)
      WHERE id = (
        SELECT id FROM title_processing_history
         WHERE vehicle_id = $1 AND title_record_id = $2 AND from_status = $3 AND to_status = $7 AND changed_by IS NULL
         ORDER BY changed_at DESC LIMIT 1
      )`,
    [detail.vehicle_id, detail.title_record_id, current, actor.id, actor.name, note ?? `Insurance total-loss stage: ${TITLE_PROCESSING_STATUSES.label(fromStage)} → ${TITLE_PROCESSING_STATUSES.label(toStage)}`, toStage],
  );
}

function validateConditionalFields(input: {
  settlement_status: string;
  settlement_amount: number | null;
  settlement_approval_date: string | null;
  vehicle_disposition: string | null;
  owner_retains_vehicle: boolean | null;
  insurer_acquires_vehicle: boolean | null;
  policyholder_email: string | null;
}): void {
  const errors: Record<string, string> = {};
  if (input.policyholder_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.policyholder_email)) {
    errors.policyholder_email = "Enter a valid email address.";
  }
  if (["approved", "paid"].includes(input.settlement_status)) {
    if (input.settlement_amount === null) errors.settlement_amount = "Settlement amount is required after settlement approval.";
  }
  if (input.vehicle_disposition === "owner_retains" && input.insurer_acquires_vehicle === true) {
    errors.insurer_acquires_vehicle = "Owner retention and insurer acquisition cannot both apply.";
  }
  if (input.vehicle_disposition === "insurer_acquires" && input.owner_retains_vehicle === true) {
    errors.owner_retains_vehicle = "Insurer acquisition and owner retention cannot both apply.";
  }
  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, "Please correct the highlighted fields.", errors);
  }
}

function normalizeBooleanDefaults(
  disposition: string | null,
  owner: boolean | null,
  insurer: boolean | null,
): { owner_retains_vehicle: boolean | null; insurer_acquires_vehicle: boolean | null } {
  if (disposition === "owner_retains") return { owner_retains_vehicle: true, insurer_acquires_vehicle: false };
  if (disposition === "insurer_acquires") return { owner_retains_vehicle: false, insurer_acquires_vehicle: true };
  return { owner_retains_vehicle: owner, insurer_acquires_vehicle: insurer };
}

export async function createInsuranceIntake(
  input: Record<string, unknown>,
  actor: InsuranceActor,
  scope: LocationScope = { mode: "all" },
) {
  const vehicleId = optionalText(input.vehicle_id);
  if (!vehicleId) throw new ApiError(400, "Select a vehicle for this insurance total-loss transaction.", { vehicle_id: "Vehicle is required." });
  const vehicle = await assertVehicleAccess(vehicleId, scope);
  if (!vehicle.title_record_id) throw new ApiError(400, "This vehicle does not have a title record yet. Add it to Vehicles & Titles first.");

  const insuranceCompany = optionalText(input.insurance_company);
  const claimNumber = optionalText(input.claim_number);
  const errors: Record<string, string> = {};
  if (!insuranceCompany) errors.insurance_company = "Insurance company is required.";
  if (insuranceCompany && insuranceCompany.length > 160) errors.insurance_company = "Insurance company must be 160 characters or fewer.";
  const settlementStatus = selectEnum(input.settlement_status ?? "pending", INSURANCE_SETTLEMENT_STATUSES.values, "settlement_status", "settlement status") ?? "pending";
  const disposition = selectEnum(input.vehicle_disposition, INSURANCE_VEHICLE_DISPOSITIONS.values, "vehicle_disposition", "vehicle disposition");
  const initialStage = optionalText(input.stage) || (claimNumber ? "insurance_claim_opened" : "total_loss_reported");
  if (!STAGE_KEYS.includes(initialStage)) throw new ApiError(400, "Choose a valid insurance workflow stage.", { stage: "Choose a valid stage." });
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Please correct the highlighted fields.", errors);

  const dateOfLoss = dateValue(input.date_of_loss, "date_of_loss", "Date of loss");
  const declaredDate = dateValue(input.date_declared_total_loss, "date_declared_total_loss", "Date declared total loss");
  const approvalDate = dateValue(input.settlement_approval_date, "settlement_approval_date", "Settlement approval date");
  const followUpDate = dateValue(input.follow_up_date, "follow_up_date", "Follow-up date");
  const settlementAmount = amountValue(input.settlement_amount);
  const booleans = normalizeBooleanDefaults(disposition, boolValue(input.owner_retains_vehicle), boolValue(input.insurer_acquires_vehicle));
  const policyholderEmail = optionalText(input.policyholder_email);
  validateConditionalFields({
    settlement_status: settlementStatus,
    settlement_amount: settlementAmount,
    settlement_approval_date: approvalDate,
    vehicle_disposition: disposition,
    owner_retains_vehicle: booleans.owner_retains_vehicle,
    insurer_acquires_vehicle: booleans.insurer_acquires_vehicle,
    policyholder_email: policyholderEmail,
  });

  let assignedEmployeeId = optionalText(input.assigned_employee_id);
  if (assignedEmployeeId) {
    if (!isUuid(assignedEmployeeId)) throw new ApiError(400, "Select a valid employee.", { assigned_employee_id: "Employee not found." });
    const employee = await query<{ id: string }>("SELECT id FROM users WHERE id = $1 AND is_active = true LIMIT 1", [assignedEmployeeId]);
    if (!employee[0]) throw new ApiError(400, "Select a valid employee.", { assigned_employee_id: "Employee not found." });
  } else {
    assignedEmployeeId = null;
  }

  if (claimNumber) {
    const duplicate = await query<{ id: string }>(
      "SELECT id FROM insurance_total_loss_details WHERE vehicle_id = $1 AND lower(claim_number) = lower($2) LIMIT 1",
      [vehicleId, claimNumber],
    );
    if (duplicate[0]) throw new ApiError(409, "This claim number already exists for this vehicle.");
  }

  const detailId = await withTransaction(async (client) => {
    // Each claim gets its own title transaction row, preserving independent history
    // for multiple claims on the same VIN.
    const tx = await client.query<{ id: string }>(
      `INSERT INTO title_transactions
         (vehicle_id, transaction_type, transaction_date, notes, created_by, dealership_location_id, title_transaction_type)
       VALUES ($1, 'other', COALESCE($2::date, CURRENT_DATE), $3, $4, $5, 'insurance_total_loss')
       RETURNING id`,
      [
        vehicleId,
        dateOfLoss,
        `Insurance total loss intake${claimNumber ? ` · Claim ${claimNumber}` : ""} · ${insuranceCompany}`,
        actor.id,
        vehicle.dealership_location_id,
      ],
    );
    const titleTransactionId = tx.rows[0].id;

    const inserted = await client.query<DetailRow>(
      `INSERT INTO insurance_total_loss_details
         (vehicle_id, title_record_id, title_transaction_id, insurance_company, claim_number,
          policyholder_name, policyholder_phone, policyholder_email, policyholder_address,
          date_of_loss, date_declared_total_loss, settlement_status, settlement_amount, settlement_approval_date,
          vehicle_disposition, owner_retains_vehicle, insurer_acquires_vehicle,
          original_title_status, current_title_holder, assigned_employee_id, dealership_location_id,
          physical_vehicle_location, physical_title_location, next_required_action, follow_up_date, notes,
          stage, stage_entered_at, created_by, created_by_name, adjuster_name, adjuster_phone, adjuster_email)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,now(),$28,$29,$30,$31,$32)
       RETURNING *`,
      [
        vehicleId, vehicle.title_record_id, titleTransactionId, insuranceCompany, claimNumber,
        optionalText(input.policyholder_name), optionalText(input.policyholder_phone), policyholderEmail,
        optionalText(input.policyholder_address), dateOfLoss, declaredDate, settlementStatus, settlementAmount,
        approvalDate, disposition, booleans.owner_retains_vehicle, booleans.insurer_acquires_vehicle,
        optionalText(input.original_title_status), optionalText(input.current_title_holder) ?? vehicle.customer_name,
        assignedEmployeeId, vehicle.dealership_location_id,
        optionalText(input.physical_vehicle_location), optionalText(input.physical_title_location),
        optionalText(input.next_required_action), followUpDate, optionalText(input.notes),
        initialStage, actor.id, actor.name,
        optionalText(input.adjuster_name), optionalText(input.adjuster_phone), optionalText(input.adjuster_email),
      ],
    );
    const detail = inserted.rows[0];

    // Link the existing title record to the insurance category and current stage.
    await client.query(
      `UPDATE title_records
          SET title_transaction_type = 'insurance_total_loss',
              processing_status = $2,
              assigned_employee_id = COALESCE($3, assigned_employee_id),
              physical_location = COALESCE($4, physical_location),
              follow_up_date = COALESCE($5::date, follow_up_date),
              next_required_action = COALESCE($6, next_required_action)
        WHERE id = $1`,
      [
        vehicle.title_record_id, initialStage, assignedEmployeeId,
        optionalText(input.physical_title_location), followUpDate, optionalText(input.next_required_action),
      ],
    );
    // Ensure the initial stage appears once in shared history with actor and note.
    const historyRows = await client.query<{ id: string }>(
      `SELECT id FROM title_processing_history
        WHERE vehicle_id = $1 AND title_record_id = $2 AND to_status = $3 AND changed_by IS NULL
          AND changed_at >= now() - interval '1 minute'
        ORDER BY changed_at DESC LIMIT 1`,
      [vehicleId, vehicle.title_record_id, initialStage],
    );
    if (historyRows.rows[0]) {
      await client.query(
        "UPDATE title_processing_history SET changed_by = $2, changed_by_name = $3, note = $4 WHERE id = $1",
        [historyRows.rows[0].id, actor.id, actor.name, `Insurance total loss transaction opened · Claim ${claimNumber ?? "not yet assigned"}`],
      );
    } else {
      await client.query(
        `INSERT INTO title_processing_history (vehicle_id, title_record_id, from_status, to_status, changed_by, changed_by_name, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [vehicleId, vehicle.title_record_id, vehicle.processing_status ?? null, initialStage, actor.id, actor.name, `Insurance total loss transaction opened · Claim ${claimNumber ?? "not yet assigned"}`],
      );
    }
    await insertActivity(
      client, detail, "claim_opened",
      `Insurance total-loss transaction opened for claim ${claimNumber ?? "(not yet assigned)"} with ${insuranceCompany}.`,
      actor,
    );
    if (assignedEmployeeId) {
      await insertActivity(client, detail, "employee_assigned", "Employee assigned to insurance total-loss transaction.", actor);
    }
    return detail.id;
  });

  const result = await getInsuranceDetail(detailId, scope);
  if (result && assignedEmployeeId && assignedEmployeeId !== actor.id) {
    await queueInsuranceAssignmentNotice(result, assignedEmployeeId);
  }
  return result;
}

async function queueInsuranceAssignmentNotice(detail: NonNullable<Awaited<ReturnType<typeof getInsuranceDetail>>>, employeeId: string): Promise<void> {
  try {
    const { queueNotification } = await import("./email");
    const users = await query<{ id: string; name: string; email: string }>("SELECT id, name, email FROM users WHERE id = $1 AND is_active = true LIMIT 1", [employeeId]);
    const user = users[0];
    if (!user) return;
    const { appOriginFallback } = await import("./email");
    await queueNotification({
      type: "title_assigned",
      to: user.email,
      toName: user.name,
      userId: user.id,
      variables: {
        name: user.name,
        vehicle: detail.vehicle_label,
        vin: detail.vin ? `••••${detail.vin.slice(-4)}` : "—",
        status: TITLE_PROCESSING_STATUSES.label(detail.stage),
        next_action: detail.next_required_action || "Review insurance total-loss intake",
        action_url: `${appOriginFallback()}/insurance?claim=${detail.id}`,
      },
      idempotencyKey: `insurance-assigned:${detail.id}:${employeeId}`,
      notificationCategory: "title_assignments",
    });
  } catch (error) {
    console.error("[insurance] assignment notification failed", error instanceof Error ? error.message : "unknown");
  }
}

export async function updateInsuranceDetail(
  id: string,
  input: Record<string, unknown>,
  actor: InsuranceActor,
  scope: LocationScope = { mode: "all" },
) {
  if (!isUuid(id)) throw new ApiError(404, "Insurance transaction not found.");
  const existing = await getInsuranceDetail(id, scope);
  if (!existing) throw new ApiError(404, "Insurance transaction not found.");

  const field = <T>(key: string, current: T): T =>
    Object.prototype.hasOwnProperty.call(input, key) ? (input[key] as T) : current;
  const textField = (key: string, current: string | null): string | null =>
    Object.prototype.hasOwnProperty.call(input, key) ? optionalText(input[key]) : current;

  const settlementStatus = selectEnum(field("settlement_status", existing.settlement_status), INSURANCE_SETTLEMENT_STATUSES.values, "settlement_status", "settlement status") ?? existing.settlement_status;
  const disposition = selectEnum(field("vehicle_disposition", existing.vehicle_disposition), INSURANCE_VEHICLE_DISPOSITIONS.values, "vehicle_disposition", "vehicle disposition");
  const settlementAmount = Object.prototype.hasOwnProperty.call(input, "settlement_amount")
    ? amountValue(input.settlement_amount)
    : existing.settlement_amount === null ? null : Number(existing.settlement_amount);
  const approvalDate = Object.prototype.hasOwnProperty.call(input, "settlement_approval_date")
    ? dateValue(input.settlement_approval_date, "settlement_approval_date", "Settlement approval date")
    : existing.settlement_approval_date;
  const owner = Object.prototype.hasOwnProperty.call(input, "owner_retains_vehicle") ? boolValue(input.owner_retains_vehicle) : existing.owner_retains_vehicle;
  const insurer = Object.prototype.hasOwnProperty.call(input, "insurer_acquires_vehicle") ? boolValue(input.insurer_acquires_vehicle) : existing.insurer_acquires_vehicle;
  const booleans = normalizeBooleanDefaults(disposition, owner, insurer);
  const policyholderEmail = Object.prototype.hasOwnProperty.call(input, "policyholder_email") ? optionalText(input.policyholder_email) : existing.policyholder_email;
  validateConditionalFields({
    settlement_status: settlementStatus,
    settlement_amount: settlementAmount,
    settlement_approval_date: approvalDate,
    vehicle_disposition: disposition,
    owner_retains_vehicle: booleans.owner_retains_vehicle,
    insurer_acquires_vehicle: booleans.insurer_acquires_vehicle,
    policyholder_email: policyholderEmail,
  });

  const insuranceCompany = Object.prototype.hasOwnProperty.call(input, "insurance_company") ? optionalText(input.insurance_company) : existing.insurance_company;
  if (!insuranceCompany) throw new ApiError(400, "Insurance company is required.", { insurance_company: "Insurance company is required." });
  const claimNumber = Object.prototype.hasOwnProperty.call(input, "claim_number") ? optionalText(input.claim_number) : existing.claim_number;
  if (claimNumber && claimNumber !== existing.claim_number) {
    const duplicate = await query<{ id: string }>(
      "SELECT id FROM insurance_total_loss_details WHERE vehicle_id = $1 AND lower(claim_number) = lower($2) AND id <> $3 LIMIT 1",
      [existing.vehicle_id, claimNumber, id],
    );
    if (duplicate[0]) throw new ApiError(409, "This claim number already exists for this vehicle.");
  }

  const nextStage = Object.prototype.hasOwnProperty.call(input, "stage") ? optionalText(input.stage) : existing.stage;
  if (!nextStage || !STAGE_KEYS.includes(nextStage)) throw new ApiError(400, "Choose a valid insurance workflow stage.", { stage: "Choose a valid stage." });
  const assignedEmployeeId = Object.prototype.hasOwnProperty.call(input, "assigned_employee_id")
    ? optionalText(input.assigned_employee_id)
    : existing.assigned_employee_id;
  if (assignedEmployeeId && !isUuid(assignedEmployeeId)) throw new ApiError(400, "Select a valid employee.", { assigned_employee_id: "Employee not found." });
  if (assignedEmployeeId && assignedEmployeeId !== existing.assigned_employee_id) {
    const employee = await query<{ id: string }>("SELECT id FROM users WHERE id = $1 AND is_active = true LIMIT 1", [assignedEmployeeId]);
    if (!employee[0]) throw new ApiError(400, "Select a valid employee.", { assigned_employee_id: "Employee not found." });
  }

  const next = {
    insurance_company: insuranceCompany,
    adjuster_name: textField("adjuster_name", existing.adjuster_name),
    adjuster_phone: textField("adjuster_phone", existing.adjuster_phone),
    adjuster_email: textField("adjuster_email", existing.adjuster_email),
    claim_number: claimNumber,
    policyholder_name: textField("policyholder_name", existing.policyholder_name),
    policyholder_phone: textField("policyholder_phone", existing.policyholder_phone),
    policyholder_email: policyholderEmail,
    policyholder_address: textField("policyholder_address", existing.policyholder_address),
    date_of_loss: Object.prototype.hasOwnProperty.call(input, "date_of_loss") ? dateValue(input.date_of_loss, "date_of_loss", "Date of loss") : existing.date_of_loss,
    date_declared_total_loss: Object.prototype.hasOwnProperty.call(input, "date_declared_total_loss") ? dateValue(input.date_declared_total_loss, "date_declared_total_loss", "Date declared total loss") : existing.date_declared_total_loss,
    settlement_status: settlementStatus,
    settlement_amount: settlementAmount,
    settlement_approval_date: approvalDate,
    vehicle_disposition: disposition,
    owner_retains_vehicle: booleans.owner_retains_vehicle,
    insurer_acquires_vehicle: booleans.insurer_acquires_vehicle,
    original_title_status: textField("original_title_status", existing.original_title_status),
    current_title_holder: textField("current_title_holder", existing.current_title_holder),
    assigned_employee_id: assignedEmployeeId,
    physical_vehicle_location: textField("physical_vehicle_location", existing.physical_vehicle_location),
    physical_title_location: textField("physical_title_location", existing.physical_title_location),
    next_required_action: textField("next_required_action", existing.next_required_action),
    follow_up_date: Object.prototype.hasOwnProperty.call(input, "follow_up_date") ? dateValue(input.follow_up_date, "follow_up_date", "Follow-up date") : existing.follow_up_date,
    notes: textField("notes", existing.notes),
    stage: nextStage,
  };

  const stageChanged = nextStage !== existing.stage;
  const note = optionalText(input.note);
  const events: Array<{ type: string; description: string }> = [];
  if (settlementStatus !== existing.settlement_status) {
    events.push({
      type: settlementStatus === "approved" ? "settlement_approved" : "settlement_status_changed",
      description: `Settlement status changed from ${INSURANCE_SETTLEMENT_STATUSES.label(existing.settlement_status)} to ${INSURANCE_SETTLEMENT_STATUSES.label(settlementStatus)}${settlementAmount !== null ? ` ($${Number(settlementAmount).toFixed(2)})` : ""}.`,
    });
  }
  if (disposition !== existing.vehicle_disposition) {
    events.push({ type: "vehicle_disposition_recorded", description: `Vehicle disposition recorded: ${INSURANCE_VEHICLE_DISPOSITIONS.label(disposition)}.` });
  }
  if (assignedEmployeeId !== existing.assigned_employee_id) {
    events.push({ type: "employee_assigned", description: "Assigned employee changed." });
  }
  if (next.physical_vehicle_location !== existing.physical_vehicle_location || next.physical_title_location !== existing.physical_title_location) {
    events.push({ type: "physical_movement", description: `Locations updated · Vehicle: ${next.physical_vehicle_location || "—"} · Title: ${next.physical_title_location || "—"}.` });
  }
  if (stageChanged) events.push(...stageEvents(existing.stage, nextStage));
  if (events.length === 0 && note) events.push({ type: "note_added", description: note });

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE insurance_total_loss_details SET
         insurance_company = $2, claim_number = $3, policyholder_name = $4, policyholder_phone = $5,
         policyholder_email = $6, policyholder_address = $7, date_of_loss = $8, date_declared_total_loss = $9,
         settlement_status = $10, settlement_amount = $11, settlement_approval_date = $12,
         vehicle_disposition = $13, owner_retains_vehicle = $14, insurer_acquires_vehicle = $15,
         original_title_status = $16, current_title_holder = $17, assigned_employee_id = $18,
         physical_vehicle_location = $19, physical_title_location = $20, next_required_action = $21,
         follow_up_date = $22, notes = $23, stage = $24, stage_entered_at = CASE WHEN $24 <> stage THEN now() ELSE stage_entered_at END,
         adjuster_name = $25, adjuster_phone = $26, adjuster_email = $27,
         updated_at = now()
       WHERE id = $1`,
      [
        id, next.insurance_company, next.claim_number, next.policyholder_name, next.policyholder_phone,
        next.policyholder_email, next.policyholder_address, next.date_of_loss, next.date_declared_total_loss,
        next.settlement_status, next.settlement_amount, next.settlement_approval_date,
        next.vehicle_disposition, next.owner_retains_vehicle, next.insurer_acquires_vehicle,
        next.original_title_status, next.current_title_holder, next.assigned_employee_id,
        next.physical_vehicle_location, next.physical_title_location, next.next_required_action,
        next.follow_up_date, next.notes, next.stage,
        next.adjuster_name, next.adjuster_phone, next.adjuster_email,
      ],
    );
    const detailRef = { id, vehicle_id: existing.vehicle_id, title_transaction_id: existing.title_transaction_id };
    if (existing.title_record_id) {
      await client.query(
        `UPDATE title_records
            SET assigned_employee_id = $2,
                physical_location = COALESCE($3, physical_location),
                follow_up_date = $4,
                next_required_action = $5,
                title_transaction_type = 'insurance_total_loss'
          WHERE id = $1`,
        [existing.title_record_id, next.assigned_employee_id, next.physical_title_location ?? existing.physical_location, next.follow_up_date, next.next_required_action],
      );
    }
    if (stageChanged) {
      await appendStageHistory(
        client,
        { vehicle_id: existing.vehicle_id, title_record_id: existing.title_record_id },
        existing.stage,
        nextStage,
        actor,
        note,
      );
    }
    for (const event of events) {
      await insertActivity(client, detailRef, event.type, event.description, actor);
    }
  });

  const updated = await getInsuranceDetail(id, scope);
  if (updated && assignedEmployeeId && assignedEmployeeId !== existing.assigned_employee_id && assignedEmployeeId !== actor.id) {
    await queueInsuranceAssignmentNotice(updated, assignedEmployeeId);
  }
  return updated;
}

function stageEvents(from: string, to: string): Array<{ type: string; description: string }> {
  const label = `${TITLE_PROCESSING_STATUSES.label(from)} → ${TITLE_PROCESSING_STATUSES.label(to)}`;
  const events: Array<{ type: string; description: string }> = [{ type: "stage_changed", description: `Workflow stage changed: ${label}.` }];
  if (to === "title_documents_requested") events.push({ type: "title_requested", description: "Title documentation requested." });
  if (to === "title_received") events.push({ type: "title_received", description: "Title received." });
  if (to === "awaiting_return") events.push({ type: "title_returned", description: "Title returned." });
  if (to === "final_disposition_recorded") events.push({ type: "final_disposition", description: "Final disposition recorded." });
  if (to === "completed") events.push({ type: "completed", description: "Insurance total-loss transaction completed." });
  return events;
}

export async function recordTitleBrand(
  detailId: string,
  input: Record<string, unknown>,
  actor: InsuranceActor,
  scope: LocationScope = { mode: "all" },
) {
  const detail = await getInsuranceDetail(detailId, scope);
  if (!detail) throw new ApiError(404, "Insurance transaction not found.");
  const brand = selectEnum(input.brand, TITLE_BRAND_VALUES.values, "brand", "title brand");
  if (!brand) throw new ApiError(400, "Title brand is required.", { brand: "Select a title brand." });
  const stateCode = optionalText(input.issuing_state)?.toUpperCase() ?? null;
  if (stateCode && !BRAND_STATES.includes(stateCode)) throw new ApiError(400, "Issuing state must be IN, OH, or KY.", { issuing_state: "Select IN, OH, or KY." });
  const verificationStatus = selectEnum(input.verification_status ?? "unverified", TITLE_BRAND_VERIFICATION_STATUSES.values, "verification_status", "verification status") ?? "unverified";
  const effectiveDate = dateValue(input.effective_date, "effective_date", "Effective date");
  let supportingAttachmentId = optionalText(input.supporting_attachment_id);
  if (supportingAttachmentId) {
    if (!isUuid(supportingAttachmentId)) throw new ApiError(400, "Select a valid supporting document.");
    const docs = detail.documents as Array<{ id: string }>;
    if (!docs.some((doc) => doc.id === supportingAttachmentId)) throw new ApiError(400, "Supporting document must belong to this insurance transaction.");
  } else {
    supportingAttachmentId = null;
  }
  const notes = optionalText(input.notes);

  const brandId = await withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO title_brand_records
         (title_record_id, title_transaction_id, insurance_detail_id, brand, issuing_state, effective_date,
          verification_status, notes, supporting_attachment_id, created_by, created_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [
        detail.title_record_id, detail.title_transaction_id, detail.id, brand, stateCode, effectiveDate,
        verificationStatus, notes, supportingAttachmentId, actor.id, actor.name,
      ],
    );
    await insertActivity(
      client,
      { id: detail.id, vehicle_id: detail.vehicle_id, title_transaction_id: detail.title_transaction_id },
      "brand_recorded",
      `Title brand recorded: ${TITLE_BRAND_VALUES.label(brand)}${stateCode ? ` (${stateCode})` : ""} · ${TITLE_BRAND_VERIFICATION_STATUSES.label(verificationStatus)}.`,
      actor,
    );
    return inserted.rows[0].id;
  });
  void brandId;
  return (await getInsuranceDetail(detailId, scope))!;
}

const VIEW_CONDITIONS: Record<string, string> = {
  all: "true",
  open: "i.stage NOT IN ('completed')",
  settlement_pending: "(i.stage = 'settlement_pending' OR (i.settlement_status IN ('pending','under_review') AND i.stage <> 'completed'))",
  awaiting_original_title: "i.stage = 'awaiting_original_title'",
  awaiting_documents: "i.stage = 'awaiting_documents'",
  ready_for_bmv: "i.stage = 'ready_for_bmv'",
  submitted: "i.stage IN ('submitted_to_bmv','bmv_pending')",
  bmv_rejected: "i.stage = 'bmv_rejected'",
  completed: "i.stage = 'completed'",
  exceptions: "(i.stage = 'exception_needs_attention' OR EXISTS (SELECT 1 FROM title_exceptions x WHERE x.vehicle_id = i.vehicle_id AND x.status = 'open'))",
};

export type InsuranceFilters = {
  view?: string;
  search?: string;
  assignedEmployeeId?: string;
  company?: string;
  state?: string;
  scope?: LocationScope;
};

function insuranceWhere(filters: InsuranceFilters) {
  const scope = filters.scope ?? { mode: "all" as const };
  const viewCondition = filters.view && VIEW_CONDITIONS[filters.view] ? VIEW_CONDITIONS[filters.view] : "true";
  const params: unknown[] = [];
  const scoped = locationScopeClause("v.dealership_location_id", scope, 1);
  const clauses: string[] = ["v.deleted_at IS NULL", `(${viewCondition})`, scoped.sql];
  params.push(...scoped.params);
  const search = (filters.search ?? "").trim().slice(0, 120);
  params.push(search ? `%${search}%` : "");
  const searchParam = `$${params.length}`;
  clauses.push(`(${searchParam} = '' OR v.vin ILIKE ${searchParam} OR v.make ILIKE ${searchParam} OR v.model ILIKE ${searchParam} OR i.insurance_company ILIKE ${searchParam}
    OR COALESCE(i.claim_number, '') ILIKE ${searchParam} OR COALESCE(i.policyholder_name, '') ILIKE ${searchParam}
    OR COALESCE(u.name, '') ILIKE ${searchParam} OR v.year::text ILIKE ${searchParam})`);
  if (filters.assignedEmployeeId && isUuid(filters.assignedEmployeeId)) {
    params.push(filters.assignedEmployeeId);
    clauses.push(`i.assigned_employee_id = $${params.length}::uuid`);
  }
  if (filters.company) {
    params.push(`%${filters.company.trim().slice(0, 100)}%`);
    clauses.push(`i.insurance_company ILIKE $${params.length}`);
  }
  return { where: `WHERE ${clauses.join(" AND ")}`, params };
}

const DETAIL_SELECT_FIXED = `
  SELECT i.*, v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label, v.status AS vehicle_status,
         v.dealership_location AS vehicle_location_name, COALESCE(loc.name, v.dealership_location) AS dealership_location,
         u.name AS assigned_employee_name,
         NULLIF(trim(concat_ws(' ', cust.first_name, cust.last_name)), '') AS customer_name,
         tr.processing_status AS title_processing_status, tr.title_state, tr.title_holder, tr.title_number,
         tr.physical_location AS title_physical_location,
         b.brand AS latest_brand, b.verification_status AS latest_brand_verification, b.issuing_state AS latest_brand_state,
         (i.follow_up_date IS NOT NULL AND i.follow_up_date < CURRENT_DATE AND i.stage <> 'completed') AS follow_up_overdue,
         EXISTS (SELECT 1 FROM title_exceptions x WHERE x.vehicle_id = i.vehicle_id AND x.status = 'open') AS has_open_exception,
         (SELECT COUNT(*)::int FROM attachments a WHERE a.deleted_at IS NULL AND a.entity_type = 'title_transaction' AND a.entity_id = i.title_transaction_id) AS document_count
    FROM insurance_total_loss_details i
    JOIN vehicles v ON v.id = i.vehicle_id
    LEFT JOIN locations loc ON loc.id = i.dealership_location_id
    LEFT JOIN users u ON u.id = i.assigned_employee_id
    LEFT JOIN customers cust ON cust.id = v.customer_id
    LEFT JOIN title_records tr ON tr.id = i.title_record_id
    LEFT JOIN LATERAL (
      SELECT brand, verification_status, issuing_state FROM title_brand_records b
       WHERE b.insurance_detail_id = i.id ORDER BY b.created_at DESC LIMIT 1
    ) b ON true
`;

export async function listInsuranceTransactions(filters: InsuranceFilters = {}) {
  const { where, params } = insuranceWhere(filters);
  const rows = await query<Record<string, unknown>>(
    `${DETAIL_SELECT_FIXED} ${where} ORDER BY
       CASE WHEN i.stage = 'completed' THEN 1 ELSE 0 END,
       COALESCE(i.follow_up_date, CURRENT_DATE + 365),
       i.created_at DESC
     LIMIT 300`,
    params,
  );
  return rows.map((row) => ({
    ...row,
    settlement_amount: row.settlement_amount === null ? null : Number(row.settlement_amount),
    stage_label: TITLE_PROCESSING_STATUSES.label(String(row.stage)),
    settlement_status_label: INSURANCE_SETTLEMENT_STATUSES.label(String(row.settlement_status)),
    disposition_label: row.vehicle_disposition ? INSURANCE_VEHICLE_DISPOSITIONS.label(String(row.vehicle_disposition)) : null,
  }));
}

export async function getInsuranceSummary(scope: LocationScope = { mode: "all" }) {
  const scoped = locationScopeClause("v.dealership_location_id", scope, 1);
  const rows = await query<Record<string, number>>(
    `SELECT
       COUNT(*)::int AS all_transactions,
       COUNT(*) FILTER (WHERE i.stage <> 'completed')::int AS open_claims,
       COUNT(*) FILTER (WHERE i.stage = 'settlement_pending' OR (i.settlement_status IN ('pending','under_review') AND i.stage <> 'completed'))::int AS settlement_pending,
       COUNT(*) FILTER (WHERE i.stage = 'awaiting_original_title')::int AS awaiting_original_title,
       COUNT(*) FILTER (WHERE i.stage = 'awaiting_documents')::int AS awaiting_documents,
       COUNT(*) FILTER (WHERE i.stage = 'ready_for_bmv')::int AS ready_for_bmv,
       COUNT(*) FILTER (WHERE i.stage IN ('submitted_to_bmv','bmv_pending'))::int AS submitted,
       COUNT(*) FILTER (WHERE i.stage = 'bmv_rejected')::int AS bmv_rejected,
       COUNT(*) FILTER (WHERE i.stage = 'completed')::int AS completed,
       COUNT(*) FILTER (WHERE i.stage = 'exception_needs_attention' OR EXISTS (SELECT 1 FROM title_exceptions x WHERE x.vehicle_id = i.vehicle_id AND x.status = 'open'))::int AS exceptions
     FROM insurance_total_loss_details i
     JOIN vehicles v ON v.id = i.vehicle_id
    WHERE v.deleted_at IS NULL AND ${scoped.sql}`,
    scoped.params,
  );
  return rows[0] ?? {};
}

export type InsuranceDetail = DetailRow & Record<string, unknown> & {
  vehicle_label: string;
  vin: string;
  documents: Array<Record<string, unknown>>;
  brands: Array<Record<string, unknown>>;
  activity: Array<Record<string, unknown>>;
  state_checklist: Array<Record<string, unknown>>;
  state_rule: Record<string, unknown> | null;
  transactions: Array<Record<string, unknown>>;
  exceptions: Array<Record<string, unknown>>;
  documents_complete: boolean;
};

export async function getInsuranceDetail(id: string, scope: LocationScope = { mode: "all" }): Promise<InsuranceDetail | null> {
  if (!isUuid(id)) return null;
  const scoped = locationScopeClause("v.dealership_location_id", scope, 2);
  const rows = await query<Record<string, unknown>>(
    `${DETAIL_SELECT_FIXED} WHERE i.id = $1 AND v.deleted_at IS NULL AND ${scoped.sql} LIMIT 1`,
    [id, ...scoped.params],
  );
  const row = rows[0];
  if (!row) return null;
  const detailId = String(row.id);
  const vehicleId = String(row.vehicle_id);
  const titleTransactionId = (row.title_transaction_id as string | null) ?? null;

  const [activity, brands, docs, stages, stateRules, transactions, exceptions, attachmentsMissing] = await Promise.all([
    query<Record<string, unknown>>(
      `SELECT a.id, a.event_type, a.description, a.actor_name, a.created_at
         FROM insurance_activity a WHERE a.insurance_detail_id = $1 ORDER BY a.created_at DESC LIMIT 300`,
      [detailId],
    ),
    query<Record<string, unknown>>(
      "SELECT * FROM title_brand_records WHERE insurance_detail_id = $1 ORDER BY created_at DESC",
      [detailId],
    ),
    query<Record<string, unknown>>(
      `SELECT a.id, a.original_filename, a.category, a.document_type, a.version, a.document_notes,
              a.mime_type, a.file_size, a.created_at, u.name AS uploaded_by_name
         FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
        WHERE a.deleted_at IS NULL AND a.entity_type = 'title_transaction' AND a.entity_id = $1
        ORDER BY a.created_at DESC`,
      [titleTransactionId ?? "00000000-0000-0000-0000-000000000000"],
    ),
    query<{ key: string; label: string; active: boolean; sort_order: number; insurance_stage: boolean }>(
      "SELECT key, label, active, sort_order, insurance_stage FROM title_workflow_stages ORDER BY sort_order ASC, label ASC",
    ),
    query<{ state_code: string; state_name: string; brand_required: boolean; document_checklist: string[] | null; notes: string | null }>(
      "SELECT state_code, state_name, brand_required, document_checklist, notes FROM title_state_brand_rules ORDER BY state_code",
    ),
    query<Record<string, unknown>>(
      `SELECT t.id, t.transaction_type, t.transaction_date::text AS transaction_date, t.notes,
              t.title_transaction_type, t.created_at, u.name AS created_by_name
         FROM title_transactions t LEFT JOIN users u ON u.id = t.created_by
        WHERE t.vehicle_id = $1 AND t.deleted_at IS NULL ORDER BY t.transaction_date DESC, t.created_at DESC LIMIT 50`,
      [vehicleId],
    ),
    query<Record<string, unknown>>(
      "SELECT id, exception_type, description, priority, status, opened_at FROM title_exceptions WHERE vehicle_id = $1 ORDER BY opened_at DESC LIMIT 20",
      [vehicleId],
    ),
    query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM title_bmv_submissions WHERE vehicle_id = $1`,
      [vehicleId],
    ),
  ]);

  // State checklist uses the title record's state when it maps to a configured state.
  const titleState = typeof row.title_state === "string" ? row.title_state.toUpperCase().slice(0, 2) : "";
  const stateRule = stateRules.find((rule) => rule.state_code === titleState) ?? null;
  const uploadedTypes = new Set(docs.map((doc) => String(doc.document_type ?? "")).filter(Boolean));
  const checklist = (stateRule?.document_checklist ?? []).map((type) => ({
    document_type: type,
    label: type.split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" "),
    uploaded: uploadedTypes.has(type),
  }));

  return {
    ...(row as DetailRow),
    vehicle_id: vehicleId,
    settlement_amount: row.settlement_amount === null ? null : Number(row.settlement_amount),
    stage_label: TITLE_PROCESSING_STATUSES.label(String(row.stage)),
    settlement_status_label: INSURANCE_SETTLEMENT_STATUSES.label(String(row.settlement_status)),
    disposition_label: row.vehicle_disposition ? INSURANCE_VEHICLE_DISPOSITIONS.label(String(row.vehicle_disposition)) : null,
    category_label: TITLE_TRANSACTION_CATEGORIES.label("insurance_total_loss"),
    activity: activity.map((event) => ({ ...event, created_at: String(event.created_at) })),
    brands: brands.map((brand) => ({
      ...brand,
      brand_label: TITLE_BRAND_VALUES.label(String(brand.brand)),
      verification_label: TITLE_BRAND_VERIFICATION_STATUSES.label(String(brand.verification_status)),
    })),
    documents: docs,
    workflow_stages: stages,
    state_rules: stateRules,
    state_rule: stateRule,
    state_checklist: checklist,
    documents_complete: checklist.every((item) => item.uploaded),
    transactions,
    exceptions,
    bmv_submission_count: Number(attachmentsMissing[0]?.count ?? 0),
  } as unknown as InsuranceDetail;
}

export async function listInsuranceDetailsForVehicle(
  vehicleId: string,
  scope: LocationScope = { mode: "all" },
): Promise<InsuranceDetail[]> {
  if (!isUuid(vehicleId)) return [];
  const scoped = locationScopeClause("v.dealership_location_id", scope, 2);
  const rows = await query<{ id: string }>(
    `SELECT i.id FROM insurance_total_loss_details i
       JOIN vehicles v ON v.id = i.vehicle_id
      WHERE i.vehicle_id = $1 AND v.deleted_at IS NULL AND ${scoped.sql}
      ORDER BY i.created_at DESC`,
    [vehicleId, ...scoped.params],
  );
  const details = await Promise.all(rows.map((row) => getInsuranceDetail(row.id, scope)));
  return details.filter((item): item is InsuranceDetail => Boolean(item));
}

export async function listInsuranceStateRules() {
  return query<{ state_code: string; state_name: string; brand_required: boolean; document_checklist: string[]; notes: string | null; active: boolean; updated_by_name: string | null; updated_at: string }>(
    "SELECT state_code, state_name, brand_required, document_checklist, notes, active, updated_by_name, updated_at FROM title_state_brand_rules ORDER BY state_code",
  );
}

export async function updateInsuranceStateRule(input: Record<string, unknown>, actor: InsuranceActor) {
  const stateCode = optionalText(input.state_code)?.toUpperCase();
  if (!stateCode || !BRAND_STATES.includes(stateCode)) throw new ApiError(400, "Choose IN, OH, or KY.", { state_code: "Select IN, OH, or KY." });
  const existing = (await listInsuranceStateRules()).find((rule) => rule.state_code === stateCode);
  if (!existing) throw new ApiError(404, "State rule not found.");
  const rawChecklist = Array.isArray(input.document_checklist) ? input.document_checklist : existing.document_checklist;
  const validDocTypes = [
    "insurance_total_loss_determination", "settlement_letter", "claim_documentation", "original_title",
    "power_of_attorney", "title_assignment", "odometer_disclosure", "bmv_application",
    "supporting_correspondence", "other",
  ];
  const checklist = [...new Set(rawChecklist.map((item) => text(item)).filter((item) => validDocTypes.includes(item)))];
  const notes = optionalText(input.notes);
  const brandRequired = input.brand_required === undefined ? existing.brand_required : boolValue(input.brand_required) === true;
  const active = input.active === undefined ? existing.active : boolValue(input.active) !== false;
  const rows = await query(
    `UPDATE title_state_brand_rules
        SET brand_required = $2, document_checklist = $3::jsonb, notes = $4, active = $5,
            updated_by = $6, updated_by_name = $7, updated_at = now()
      WHERE state_code = $1 RETURNING *`,
    [stateCode, brandRequired, JSON.stringify(checklist), notes, active, actor.id, actor.name],
  );
  return rows[0];
}

export async function updateInsuranceWorkflowStage(input: Record<string, unknown>, actor: InsuranceActor) {
  const key = optionalText(input.key)?.toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 60);
  if (!key) throw new ApiError(400, "Stage key is required.", { key: "Enter a stage key." });
  const label = optionalText(input.label);
  if (!label) throw new ApiError(400, "Stage label is required.", { label: "Enter a stage label." });
  const sortOrder = Number.isFinite(Number(input.sort_order)) ? Math.trunc(Number(input.sort_order)) : 200;
  const active = input.active === undefined ? true : boolValue(input.active) !== false;
  const existing = await query<{ key: string }>("SELECT key FROM title_workflow_stages WHERE key = $1 LIMIT 1", [key]);
  if (existing[0]) {
    const rows = await query(
      `UPDATE title_workflow_stages SET label = $2, sort_order = $3, active = $4, insurance_stage = $5,
              updated_by = $6, updated_at = now() WHERE key = $1 RETURNING *`,
      [key, label.slice(0, 140), sortOrder, active, input.insurance_stage === undefined ? true : boolValue(input.insurance_stage) !== false, actor.id],
    );
    return rows[0];
  }
  // Custom stages are additive; historical title_processing_history rows are never rewritten.
  const rows = await query(
    `INSERT INTO title_workflow_stages (key, label, sort_order, active, insurance_stage, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [key, label.slice(0, 140), sortOrder, active, input.insurance_stage === undefined ? true : boolValue(input.insurance_stage) !== false, actor.id],
  );
  return rows[0];
}

