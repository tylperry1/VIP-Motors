import type { PoolClient } from "pg";
import { ApiError } from "./api";
import {
  BMV_SUBMISSION_STATUSES,
  TITLE_EXCEPTION_PRIORITIES,
  TITLE_EXCEPTION_TYPES,
  TITLE_PROCESSING_STATUSES,
  TITLE_PROCESSING_STATUS_VALUES,
  TITLE_TRANSACTION_CATEGORIES,
  TITLE_TRANSACTION_CATEGORY_VALUES,
} from "./constants";
import { query, withTransaction } from "./db";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { isAdminRole, type UserRole } from "./roles";
import { isUuid, optionalText, text, validDateString } from "./validation";
import { createTitleTransaction } from "./titles";
import { LOCATION_VERIFICATION_STATUSES, recommendNextAction, type NextActionRecommendation } from "./next-action-engine";
import { isMissingCustodyLocation, titleLocationVerificationStatus } from "./title-custody";
import { businessDateIso } from "./timezone";
import { emailDateTime, emailOrigin, employeeEmailData, sendTemplateEmail } from "./email/service";
import type { EmailDetail } from "./email/templates";

export type TitleOpsActor = {
  id: string;
  name: string;
  email?: string | null;
  role: UserRole | string;
};

export type TitleOpsVehicle = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  vehicle_label: string;
  status: string;
  deal_number: string | null;
  dealership_location_id: string | null;
  dealership_location: string | null;
  customer_name: string | null;
  title_record_id: string;
  title_status: string;
  title_state: string | null;
  title_number: string | null;
  title_holder: string | null;
  title_location: string | null;
  processing_status: string;
  title_transaction_type: string | null;
  assigned_employee_id: string | null;
  assigned_employee_name: string | null;
  status_entered_at: string;
  next_required_action: string | null;
  action_due_date: string | null;
  waiting_on: string | null;
  waiting_reason: string | null;
  follow_up_date: string | null;
  last_follow_up_at: string | null;
  follow_up_notes: string | null;
  physical_location: string | null;
  physical_location_type?: string | null;
  physical_location_details?: Record<string, unknown> | null;
  physical_custodian: string | null;
  physical_custodian_type?: string | null;
  physical_custodian_contact_id?: string | null;
  physical_custodian_details?: Record<string, unknown> | null;
  physical_custodian_user_id: string | null;
  physical_location_verified: boolean;
  physical_location_updated_at: string | null;
  physical_location_verified_at?: string | null;
  physical_location_verified_by?: string | null;
  physical_location_verified_by_name?: string | null;
  physical_location_verification_notes?: string | null;
  physical_location_verification_attachment_id?: string | null;
  previous_physical_location: string | null;
  previous_physical_custodian: string | null;
  original_title_received?: boolean;
  original_title_receipt_date?: string | null;
  original_title_received_by?: string | null;
  original_title_received_by_name?: string | null;
  original_title_received_at?: string | null;
  original_title_attachment_id?: string | null;
  next_action_override?: string | null;
  next_action_override_reason?: string | null;
  next_action_overridden_at?: string | null;
  next_action_overridden_by_name?: string | null;
  created_at: string;
};

export type TitleMovement = {
  id: string;
  vehicle_id: string;
  vin: string | null;
  title_record_id: string | null;
  title_transaction_id: string | null;
  previous_location: string | null;
  new_location: string;
  location_type?: string | null;
  new_location_details?: Record<string, unknown> | null;
  previous_custodian: string | null;
  new_custodian: string | null;
  custodian_type?: string | null;
  new_custodian_details?: Record<string, unknown> | null;
  released_by_user_id: string | null;
  released_by_name: string | null;
  received_by_user_id: string | null;
  received_by_name: string | null;
  moved_at: string;
  reason: string;
  notes: string | null;
  attachment_id: string | null;
  attachment_filename?: string | null;
  handoff_required: boolean;
  acknowledged_at: string | null;
  acknowledged_by_name: string | null;
  acknowledgment_note: string | null;
  created_by_name: string | null;
};

export type TitleException = {
  id: string;
  vehicle_id: string;
  exception_type: string;
  description: string;
  priority: string;
  status: string;
  assigned_employee_id: string | null;
  assigned_employee_name: string | null;
  opened_at: string;
  opened_by_name: string | null;
  next_action: string | null;
  follow_up_date: string | null;
  resolution_notes: string | null;
  resolved_at: string | null;
  resolved_by_name: string | null;
  events: Array<{ id: string; event_type: string; note: string | null; actor_name: string | null; created_at: string }>;
};

export type TitleChecklistItem = {
  key: string;
  requirement_id: string | null;
  source: "title_requirement" | "bmv_workflow";
  name: string;
  description: string | null;
  required: boolean;
  state_code: string | null;
  transaction_type: string | null;
  satisfied: boolean;
  overridden: boolean;
  override_reason: string | null;
  matched_attachments: Array<{ id: string; original_filename: string; category: string }>;
  not_applicable?: boolean;
};

export type TitleOperationHistoryItem = {
  id: string;
  kind: "transaction" | "movement" | "exception" | "stage" | "bmv" | "insurance";
  title: string;
  detail: string;
  occurred_at: string;
  actor: string | null;
};

export type TitleOperationsBundle = {
  vehicle: TitleOpsVehicle;
  aging: { days_in_stage: number; level: "ok" | "warning" | "alert" | "overdue"; label: string; thresholds: AgingSettings };
  employees: Array<{ id: string; name: string }>;
  custody_locations: Array<{ id: string; name: string; active: boolean }>;
  movements: TitleMovement[];
  exceptions: TitleException[];
  history: TitleOperationHistoryItem[];
  checklist: {
    state_code: string | null;
    transaction_type: string | null;
    items: TitleChecklistItem[];
    required_count: number;
    missing_count: number;
    complete: boolean;
    missing: string[];
  };
  outstanding_required_documents: string[];
  submissions: Array<Record<string, unknown>>;
  attachments: Array<{ id: string; original_filename: string; category: string; document_type?: string | null; mime_type: string; file_size: number; created_at: string; uploaded_by_name?: string | null; superseded_at?: string | null; vehicle_id?: string | null }>;
  aging_settings: AgingSettings;
  next_actions: string[];
  next_action: NextActionRecommendation;
};

export type AgingSettings = { warning_days: number; alert_days: number; overdue_days: number };

export const PROCESSING_STAGE_LEGACY_STATUS: Record<string, string> = {
  awaiting_original_title: "waiting_to_receive",
  title_received: "in_house",
  awaiting_documents: "in_house",
  ready_for_processing: "in_house",
  in_progress: "in_house",
  ready_for_bmv: "in_house",
  submitted_to_bmv: "at_bmv",
  bmv_pending: "at_bmv",
  bmv_rejected: "issue",
  bmv_approved: "at_bmv",
  awaiting_return: "sent_out",
  returned_to_dealership: "in_house",
  ready_for_filing: "in_house",
  filed_stored: "in_house",
  completed: "completed",
  exception_needs_attention: "issue",
};

function daysBetween(fromIso: string | Date, to = new Date()): number {
  const from = new Date(fromIso).getTime();
  if (!Number.isFinite(from)) return 0;
  return Math.max(0, Math.floor((to.getTime() - from) / 86_400_000));
}

function iso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export async function getAgingSettings(): Promise<AgingSettings> {
  const rows = await query<AgingSettings>(
    "SELECT warning_days, alert_days, overdue_days FROM title_aging_settings WHERE id = 1 LIMIT 1",
  );
  return rows[0] ?? { warning_days: 3, alert_days: 7, overdue_days: 14 };
}

export async function updateAgingSettings(
  actor: TitleOpsActor,
  input: Record<string, unknown>,
): Promise<AgingSettings> {
  if (!isAdminRole(actor.role)) throw new ApiError(403, "Only administrators can change title aging settings.");
  const warning = Math.max(1, Math.min(365, Number(input.warning_days ?? 3) || 3));
  const alert = Math.max(warning, Math.min(365, Number(input.alert_days ?? 7) || 7));
  const overdue = Math.max(alert, Math.min(730, Number(input.overdue_days ?? 14) || 14));
  const rows = await query<AgingSettings>(
    `INSERT INTO title_aging_settings (id, warning_days, alert_days, overdue_days, updated_by, updated_at)
     VALUES (1, $1, $2, $3, $4, now())
     ON CONFLICT (id) DO UPDATE SET warning_days = EXCLUDED.warning_days, alert_days = EXCLUDED.alert_days,
       overdue_days = EXCLUDED.overdue_days, updated_by = EXCLUDED.updated_by, updated_at = now()
     RETURNING warning_days, alert_days, overdue_days`,
    [warning, alert, overdue, actor.id],
  );
  return rows[0];
}

export function agingFor(statusEnteredAt: string | Date, settings: AgingSettings) {
  const days = daysBetween(statusEnteredAt);
  let level: "ok" | "warning" | "alert" | "overdue" = "ok";
  if (days >= settings.overdue_days) level = "overdue";
  else if (days >= settings.alert_days) level = "alert";
  else if (days >= settings.warning_days) level = "warning";
  return {
    days_in_stage: days,
    level,
    label: level === "overdue" ? "Overdue" : level === "alert" ? "Alert" : level === "warning" ? "Watch" : "On track",
    thresholds: settings,
  };
}

export function legacyTitleStatusForStage(stage: string): string {
  return PROCESSING_STAGE_LEGACY_STATUS[stage] ?? "in_house";
}

export async function listCustodyLocations(): Promise<Array<{ id: string; name: string; active: boolean }>> {
  return query<{ id: string; name: string; active: boolean }>(
    "SELECT id, name, active FROM title_custody_locations ORDER BY active DESC, sort_order ASC, lower(name) ASC",
  );
}

export async function createCustodyLocation(
  actor: TitleOpsActor,
  input: Record<string, unknown>,
): Promise<{ id: string; name: string; active: boolean }> {
  if (!isAdminRole(actor.role)) throw new ApiError(403, "Only administrators can add custody locations.");
  const name = text(input.name).slice(0, 120);
  if (!name) throw new ApiError(400, "Enter a location name.", { name: "Location name is required." });
  const existing = await query<{ id: string }>(
    "SELECT id FROM title_custody_locations WHERE lower(name) = lower($1) LIMIT 1",
    [name],
  );
  if (existing[0]) throw new ApiError(409, "That custody location already exists.");
  const rows = await query<{ id: string; name: string; active: boolean }>(
    "INSERT INTO title_custody_locations (name, active, sort_order, created_by) VALUES ($1, true, 100, $2) RETURNING id, name, active",
    [name, actor.id],
  );
  return rows[0];
}

async function resolveCustodyLocation(
  name: string,
  client?: PoolClient,
): Promise<{ name: string; type: "registered" | "dealership" | "bmv" }> {
  const sql = `SELECT name, 'registered'::text AS type FROM title_custody_locations WHERE lower(name) = lower($1::text) AND active = true
    UNION ALL SELECT name, 'dealership'::text AS type FROM locations WHERE lower(name) = lower($1::text) AND active = true AND location_type = 'dealership'
    UNION ALL SELECT name, 'bmv'::text AS type FROM bmv_locations WHERE lower(name) = lower($1::text) AND active = true
    LIMIT 1`;
  const found = client
    ? (await client.query<{ name: string; type: "registered" | "dealership" | "bmv" }>(sql, [name])).rows[0]
    : (await query<{ name: string; type: "registered" | "dealership" | "bmv" }>(sql, [name]))[0];
  if (!found) throw new ApiError(400, "Choose an active physical custody location.", { new_location: "Select a valid custody location." });
  return found;
}

export async function getTitleOperationsBundle(
  vehicleId: string,
  scope: LocationScope = { mode: "all" },
  options: { maskCompensation?: boolean; viewerId?: string } = {},
): Promise<TitleOperationsBundle> {
  if (!isUuid(vehicleId)) throw new ApiError(404, "Vehicle not found.");
  const scoped = locationScopeClause("v.dealership_location_id", scope, 2);
  const vehicleRows = await query<TitleOpsVehicle>(
    `SELECT v.id, v.vin, v.year, v.make, v.model, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            v.status, COALESCE(tr.deal_number, v.deal_number) AS deal_number,
            v.dealership_location_id, COALESCE(l.name, v.dealership_location) AS dealership_location,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
            tr.id AS title_record_id, tr.title_status, tr.title_state, tr.title_number, tr.title_holder, tr.title_location,
            tr.processing_status, tr.title_transaction_type, tr.assigned_employee_id, u.name AS assigned_employee_name,
            tr.status_entered_at, tr.next_required_action, tr.action_due_date::text AS action_due_date,
            tr.waiting_on, tr.waiting_reason, tr.follow_up_date::text AS follow_up_date,
            tr.last_follow_up_at, tr.follow_up_notes,             tr.physical_location, tr.physical_location_type, tr.physical_location_details,
            tr.physical_custodian, tr.physical_custodian_type, tr.physical_custodian_contact_id,
            tr.physical_custodian_details, tr.physical_custodian_user_id, tr.physical_location_verified,
            tr.physical_location_verified_at, tr.physical_location_verified_by, tr.physical_location_verified_by_name,
            tr.physical_location_verification_notes, tr.physical_location_verification_attachment_id,
            tr.physical_location_updated_at, tr.previous_physical_location, tr.previous_physical_custodian,
            tr.original_title_received, tr.original_title_receipt_date::text AS original_title_receipt_date,
            tr.original_title_received_by, tr.original_title_received_by_name, tr.original_title_received_at,
            tr.original_title_attachment_id,
            tr.next_action_override, tr.next_action_override_reason,
            tr.next_action_overridden_at, tr.next_action_overridden_by_name,
            v.created_at
       FROM vehicles v
       JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
       LEFT JOIN locations l ON l.id = v.dealership_location_id
       LEFT JOIN customers c ON c.id = v.customer_id
       LEFT JOIN users u ON u.id = tr.assigned_employee_id
      WHERE v.id = $1 AND v.deleted_at IS NULL AND ${scoped.sql}
      LIMIT 1`,
    [vehicleId, ...scoped.params],
  );
  const vehicle = vehicleRows[0];
  if (!vehicle) throw new ApiError(404, "Vehicle not found or outside your locations.");

  const [aging_settings, custody_locations, employees, movementRows, exceptionRows, attachments, submissions, requirements, workflows] =
    await Promise.all([
      getAgingSettings(),
      listCustodyLocations(),
      query<{ id: string; name: string }>(
        "SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name) ASC LIMIT 500",
      ),
      query<TitleMovement>(
        `SELECT m.id, m.vehicle_id, m.vin, m.title_record_id, m.title_transaction_id, m.previous_location,
                m.new_location, m.location_type, m.new_location_details,
                m.previous_custodian, m.new_custodian, m.custodian_type, m.new_custodian_details,
                m.released_by_user_id, m.released_by_name,
                m.received_by_user_id, m.received_by_name, m.moved_at, m.reason, m.notes, m.attachment_id,
                a.original_filename AS attachment_filename, m.handoff_required, m.acknowledged_at,
                m.acknowledged_by_name, m.acknowledgment_note, m.created_by_name
           FROM title_movements m
           LEFT JOIN attachments a ON a.id = m.attachment_id
          WHERE m.vehicle_id = $1 ORDER BY m.moved_at DESC, m.created_at DESC`,
        [vehicleId],
      ),
      query<Omit<TitleException, "events">>(
        `SELECT x.id, x.vehicle_id, x.exception_type, x.description, x.priority, x.status,
                x.assigned_employee_id, COALESCE(x.assigned_employee_name, u.name) AS assigned_employee_name,
                x.opened_at, x.opened_by_name, x.next_action, x.follow_up_date::text AS follow_up_date,
                x.resolution_notes, x.resolved_at, x.resolved_by_name
           FROM title_exceptions x LEFT JOIN users u ON u.id = x.assigned_employee_id
          WHERE x.vehicle_id = $1 ORDER BY (x.status = 'open') DESC, x.opened_at DESC`,
        [vehicleId],
      ),
      query<{ id: string; original_filename: string; category: string; document_type: string | null; mime_type: string; file_size: number; created_at: string; uploaded_by_name: string | null; superseded_at: string | null; vehicle_id: string | null }>(
        `SELECT a.id, a.original_filename, a.category, a.document_type, a.mime_type, a.file_size, a.created_at,
                u.name AS uploaded_by_name, a.superseded_at, a.vehicle_id
           FROM attachments a
           LEFT JOIN users u ON u.id = a.uploaded_by
          WHERE a.deleted_at IS NULL
            AND (a.vehicle_id = $1
              OR (a.entity_type = 'vehicle' AND a.entity_id = $1)
              OR (a.entity_type = 'title_record' AND a.entity_id = $2)
              OR (a.entity_type = 'title_transaction' AND a.entity_id IN (
                    SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL)))
          ORDER BY a.created_at DESC`,
        [vehicleId, vehicle.title_record_id],
      ),
      query<Record<string, unknown>>(
        `SELECT s.id, s.title_transaction_id, s.submission_date::text AS submission_date, s.submitted_at,
                s.submitted_by, COALESCE(s.submitted_by_name, u.name) AS submitted_by_name,
                s.bmv_location_id, s.bmv_location_name, s.title_transaction_type, s.transaction_description,
                s.bmv_status, s.review_flagged_at, s.review_flag_reason, s.pay_per_title, s.rate_id,
                s.confirmation_number, s.receipt_number, s.fees_amount, s.proof_notes, s.proof_updated_at,
                e.id AS earnings_id, e.amount, e.adjustment_total, e.status AS earnings_status,
                e.week_start::text AS week_start, e.week_end::text AS week_end, e.user_id AS earnings_user_id,
                eu.name AS earnings_user_name
           FROM title_bmv_submissions s
           LEFT JOIN users u ON u.id = s.submitted_by
           LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
           LEFT JOIN users eu ON eu.id = e.user_id
          WHERE s.vehicle_id = $1 ORDER BY s.submission_date DESC, s.created_at DESC`,
        [vehicleId],
      ),
      query<Record<string, unknown>>(
        `SELECT r.id, r.state_code, r.transaction_type, r.vehicle_type, r.name, r.description, r.required, r.display_order
           FROM title_document_requirements r
          WHERE r.active = true
            AND (r.state_code = COALESCE($1::text, '') OR r.state_code = 'ALL' OR r.state_code = '*')
            AND (r.transaction_type IS NULL OR r.transaction_type = $2::text)
            AND (r.vehicle_type IS NULL OR r.vehicle_type = '')
          ORDER BY r.display_order ASC, r.name ASC`,
        [vehicle.title_state, vehicle.title_transaction_type],
      ),
      query<Record<string, unknown>>(
        `SELECT w.id AS workflow_id, w.state_code, w.transaction_type, w.status AS workflow_status,
                w.bmv_location_name_snapshot, w.submission_date::text AS submission_date, w.receipt_number,
                req.id AS requirement_id, req.name, req.description, req.required, req.not_applicable,
                req.not_applicable_reason, req.display_order
           FROM bmv_workflows w
           JOIN bmv_workflow_requirements req ON req.workflow_id = w.id
          WHERE w.archived_at IS NULL AND w.vehicle_id = $1
          ORDER BY w.created_at DESC, req.display_order ASC`,
        [vehicleId],
      ),
    ]);

  const exceptionEvents = exceptionRows.length
    ? await query<{ id: string; exception_id: string; event_type: string; note: string | null; actor_name: string | null; created_at: string }>(
        `SELECT id, exception_id, event_type, note, actor_name, created_at
           FROM title_exception_events WHERE exception_id = ANY($1::uuid[]) ORDER BY created_at ASC`,
        [exceptionRows.map((row) => row.id)],
      )
    : [];
  const exceptions: TitleException[] = exceptionRows.map((row) => ({
    ...row,
    opened_at: iso(row.opened_at) as string,
    resolved_at: iso(row.resolved_at),
    events: exceptionEvents
      .filter((event) => event.exception_id === row.id)
      .map((event) => ({ ...event, created_at: iso(event.created_at) as string })),
  }));

  const overrideRows = await query<{ requirement_id: string; reason: string }>(
    "SELECT requirement_id, reason FROM title_document_overrides WHERE vehicle_id = $1",
    [vehicleId],
  );
  const overrides = new Map(overrideRows.map((row) => [row.requirement_id, row.reason]));
  const attachmentsList = attachments.map((row) => ({
    id: row.id,
    original_filename: row.original_filename,
    category: row.category,
    document_type: row.document_type ?? null,
    mime_type: row.mime_type,
    file_size: Number(row.file_size),
    created_at: iso(row.created_at) as string,
    uploaded_by_name: row.uploaded_by_name ?? null,
    superseded_at: iso(row.superseded_at),
    vehicle_id: row.vehicle_id ?? null,
  }));
  const currentOriginalTitleScan =
    attachmentsList.find(
      (file) =>
        !file.superseded_at &&
        (file.category === "original_title" ||
          file.document_type === "original_title" ||
          file.category === "title" ||
          file.category === "title_document"),
    ) ?? null;

  const matchAttachments = (name: string) => {
    const needle = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!needle) return [];
    const tokens = needle.split(" ").filter((token) => token.length >= 3 && !["the", "and", "for", "with", "document", "form", "copy"].includes(token));
    return attachmentsList.filter((file) => {
      const haystack = `${file.original_filename} ${file.category}`.toLowerCase().replace(/[^a-z0-9]+/g, " ");
      return haystack.includes(needle) || (tokens.length > 0 && tokens.every((token) => haystack.includes(token)));
    });
  };

  const checklistItems: TitleChecklistItem[] = [];
  for (const row of requirements) {
    const name = String(row.name);
    const matched = matchAttachments(name);
    const override = overrides.get(String(row.id)) ?? null;
    checklistItems.push({
      key: `req:${row.id}`,
      requirement_id: String(row.id),
      source: "title_requirement",
      name,
      description: (row.description as string | null) ?? null,
      required: Boolean(row.required),
      state_code: (row.state_code as string | null) ?? null,
      transaction_type: (row.transaction_type as string | null) ?? null,
      satisfied: matched.length > 0 || Boolean(override),
      overridden: Boolean(override),
      override_reason: override,
      matched_attachments: matched.map((file) => ({ id: file.id, original_filename: file.original_filename, category: file.category })),
    });
  }
  const seenWorkflowReq = new Set<string>();
  for (const row of workflows) {
    const key = `wf:${row.requirement_id}`;
    if (seenWorkflowReq.has(key)) continue;
    seenWorkflowReq.add(key);
    const name = String(row.name);
    const matched = matchAttachments(name);
    const overridden = Boolean(row.not_applicable);
    checklistItems.push({
      key,
      requirement_id: null,
      source: "bmv_workflow",
      name,
      description: (row.description as string | null) ?? null,
      required: Boolean(row.required),
      state_code: (row.state_code as string | null) ?? null,
      transaction_type: (row.transaction_type as string | null) ?? null,
      satisfied: matched.length > 0 || overridden,
      overridden,
      override_reason: (row.not_applicable_reason as string | null) ?? null,
      matched_attachments: matched.map((file) => ({ id: file.id, original_filename: file.original_filename, category: file.category })),
      not_applicable: overridden,
    });
  }
  const requiredItems = checklistItems.filter((item) => item.required);
  const missing = requiredItems.filter((item) => !item.satisfied).map((item) => item.name);

  const transactions = await query<Record<string, unknown>>(
    `SELECT t.id, t.transaction_type, t.transaction_date::text AS transaction_date, t.created_at, t.notes,
            t.previous_location, t.new_location, t.given_by, t.received_by, t.previous_holder, t.new_holder,
            t.receipt_number, t.submission_reference, t.title_transaction_type, u.name AS created_by_name
       FROM title_transactions t LEFT JOIN users u ON u.id = t.created_by
      WHERE t.vehicle_id = $1 AND t.deleted_at IS NULL AND t.excluded_at IS NULL
      ORDER BY t.transaction_date DESC, t.created_at DESC LIMIT 200`,
    [vehicleId],
  );
  const stageHistory = await query<{ id: string; from_status: string | null; to_status: string; changed_by_name: string | null; changed_at: string; note: string | null }>(
    "SELECT id, from_status, to_status, changed_by_name, changed_at, note FROM title_processing_history WHERE vehicle_id = $1 ORDER BY changed_at DESC LIMIT 100",
    [vehicleId],
  );
  const insuranceHistory = await query<{ id: string; event_type: string; description: string; actor_name: string | null; created_at: string }>(
    "SELECT id, event_type, description, actor_name, created_at FROM insurance_activity WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 150",
    [vehicleId],
  ).catch(() => []);

  const history: TitleOperationHistoryItem[] = [
    ...transactions.map((row) => ({
      id: String(row.id),
      kind: "transaction" as const,
      title: String(row.transaction_type),
      detail: [
        row.title_transaction_type ? TITLE_TRANSACTION_CATEGORIES.label(String(row.title_transaction_type)) : null,
        row.previous_location && row.new_location ? `${row.previous_location} → ${row.new_location}` : null,
        row.notes ? String(row.notes) : null,
      ].filter(Boolean).join(" · "),
      occurred_at: iso(row.created_at) as string,
      actor: (row.created_by_name as string | null) ?? null,
    })),
    ...movementRows.map((movement) => ({
      id: movement.id,
      kind: "movement" as const,
      title: "Title movement",
      detail: `${movement.previous_location || "Unknown"} → ${movement.new_location} · ${movement.reason}`,
      occurred_at: iso(movement.moved_at) as string,
      actor: movement.released_by_name || movement.created_by_name || null,
    })),
    ...exceptions.flatMap((exception) =>
      exception.events.map((event) => ({
        id: event.id,
        kind: "exception" as const,
        title: `${TITLE_EXCEPTION_TYPES.label(exception.exception_type)} · ${event.event_type}`,
        detail: event.note || exception.description,
        occurred_at: event.created_at,
        actor: event.actor_name,
      })),
    ),
    ...stageHistory.map((row) => ({
      id: row.id,
      kind: "stage" as const,
      title: "Processing stage",
      detail: `${TITLE_PROCESSING_STATUSES.label(row.from_status)} → ${TITLE_PROCESSING_STATUSES.label(row.to_status)}${row.note ? ` · ${row.note}` : ""}`,
      occurred_at: iso(row.changed_at) as string,
      actor: row.changed_by_name,
    })),
    ...insuranceHistory.map((row) => ({
      id: row.id,
      kind: "insurance" as const,
      title: `Insurance total loss · ${row.event_type.replace(/_/g, " ")}`,
      detail: row.description,
      occurred_at: iso(row.created_at) as string,
      actor: row.actor_name,
    })),
    ...submissions.map((row) => ({
      id: String(row.id),
      kind: "bmv" as const,
      title: "BMV submission",
      detail: `${row.bmv_location_name || "BMV"} · ${BMV_SUBMISSION_STATUSES.label(String(row.bmv_status || "submitted"))}${row.confirmation_number ? ` · Conf ${row.confirmation_number}` : ""}`,
      occurred_at: iso(row.submitted_at || row.submission_date) as string,
      actor: (row.submitted_by_name as string | null) ?? null,
    })),
  ].sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));

  const insuranceContextRows = vehicle.title_transaction_type === "insurance_total_loss"
    ? await query<{
        stage: string; settlement_status: string; original_title_status: string | null;
        vehicle_disposition: string | null; next_required_action: string | null; follow_up_date: string | null;
        physical_title_location: string | null;
      }>(
        `SELECT i.stage, i.settlement_status, i.original_title_status, i.vehicle_disposition,
                i.next_required_action, i.follow_up_date::text AS follow_up_date, i.physical_title_location
           FROM insurance_total_loss_details i
          WHERE i.vehicle_id = $1 ORDER BY i.created_at DESC LIMIT 1`,
        [vehicleId],
      )
    : [];
  const insuranceContext = insuranceContextRows[0] ?? null;
  const rejectedSubmission = submissions.some((row) => String(row.bmv_status || "") === "rejected");
  const nextAction = recommendNextAction({
    titleTransactionType: vehicle.title_transaction_type,
    processingStatus: insuranceContext?.stage || vehicle.processing_status,
    originalTitleScanUploaded: Boolean(currentOriginalTitleScan),
    originalTitleReceiptConfirmed: vehicle.original_title_received === true,
    waitingOn: vehicle.waiting_on,
    waitingReason: vehicle.waiting_reason,
    missingDocuments: missing,
    exceptions: exceptions.map((item) => ({
      status: item.status, exception_type: item.exception_type, description: item.description, next_action: item.next_action,
    })),
    hasRejectedBmv: rejectedSubmission,
    titleLocation: insuranceContext?.physical_title_location || vehicle.physical_location,
    locationVerified: vehicle.physical_location_verified,
    assignedEmployeeId: vehicle.assigned_employee_id,
    followUpDate: vehicle.follow_up_date,
    actionDueDate: vehicle.action_due_date,
    overrideAction: vehicle.next_action_override,
    overrideReason: vehicle.next_action_override_reason,
    insurance: insuranceContext
      ? {
          stage: insuranceContext.stage,
          settlementStatus: insuranceContext.settlement_status,
          originalTitleStatus: insuranceContext.original_title_status,
          vehicleDisposition: insuranceContext.vehicle_disposition,
          followUpDate: insuranceContext.follow_up_date,
          titleLocation: insuranceContext.physical_title_location,
          nextRequiredAction: null,
        }
      : null,
  });

  return {
    vehicle,
    aging: agingFor(vehicle.status_entered_at, aging_settings),
    employees,
    custody_locations,
    movements: movementRows.map((row) => ({ ...row, moved_at: iso(row.moved_at) as string, acknowledged_at: iso(row.acknowledged_at) })),
    exceptions,
    history,
    checklist: {
      state_code: vehicle.title_state,
      transaction_type: vehicle.title_transaction_type,
      items: checklistItems,
      required_count: requiredItems.length,
      missing_count: missing.length,
      complete: missing.length === 0,
      missing,
    },
    submissions: submissions.map((row) => ({
      ...row,
      submitted_at: iso(row.submitted_at),
      proof_updated_at: iso(row.proof_updated_at),
      review_flagged_at: iso(row.review_flagged_at),
      ...(options.maskCompensation && (!options.viewerId || row.earnings_user_id !== options.viewerId)
        ? {
            earnings_id: null,
            amount: null,
            adjustment_total: null,
            earnings_status: null,
            week_start: null,
            week_end: null,
            earnings_user_id: null,
            earnings_user_name: null,
            pay_per_title: null,
            rate_id: null,
          }
        : {}),
    })),
    outstanding_required_documents: checklistItems
      .filter((item) => item.required && !item.satisfied && !item.not_applicable)
      .map((item) => item.name),
    attachments: attachmentsList,
    aging_settings,
    next_actions: Array.from(new Set([nextAction.action, ...buildingNextActions(vehicle, checklistItems, exceptions, submissions)])),
    next_action: nextAction,
  };
}

function buildingNextActions(
  vehicle: TitleOpsVehicle,
  checklist: TitleChecklistItem[],
  exceptions: TitleException[],
  submissions: Array<Record<string, unknown>>,
): string[] {
  const actions: string[] = [];
  if (exceptions.some((exception) => exception.status === "open")) actions.push("Resolve open exceptions");
  if (!vehicle.title_transaction_type) actions.push("Set Title Transaction Type");
  if (!vehicle.assigned_employee_id) actions.push("Assign responsible employee");
  const beforeBmv = LOCATION_VERIFICATION_STATUSES.includes(vehicle.processing_status);
  if (vehicle.original_title_received === true && beforeBmv && (!vehicle.physical_location || isMissingCustodyLocation(vehicle.physical_location) || !vehicle.physical_location_verified)) {
    actions.push("Verify physical title location");
  }
  const missing = checklist.filter((item) => item.required && !item.satisfied);
  if (missing.length > 0) actions.push(`Collect missing documents (${missing.length})`);
  if (["ready_for_bmv"].includes(vehicle.processing_status) && missing.length > 0) actions.push("Verify required documents before BMV submission");
  if (vehicle.processing_status === "ready_for_bmv" && missing.length === 0) actions.push("Submit title to BMV");
  if (["submitted_to_bmv", "bmv_pending"].includes(vehicle.processing_status)) actions.push("Track BMV status and upload submission proof");
  if (vehicle.processing_status === "bmv_rejected") actions.push("Review BMV rejection and correct the submission");
  if (["bmv_approved", "awaiting_return"].includes(vehicle.processing_status)) actions.push("Record title return from BMV");
  if (["returned_to_dealership", "ready_for_filing"].includes(vehicle.processing_status)) actions.push("File or store the returned title");
  if (vehicle.processing_status === "completed" && submissions.length === 0) actions.push("Confirm whether a qualifying BMV submission exists");
  return Array.from(new Set(actions));
}

async function assertVehicleOps(vehicleId: string, scope: LocationScope = { mode: "all" }) {
  if (!isUuid(vehicleId)) throw new ApiError(404, "Vehicle not found.");
  const scoped = locationScopeClause("v.dealership_location_id", scope, 2);
  const rows = await query<{
    id: string;
    vin: string;
    title_record_id: string;
    title_status: string;
    processing_status: string;
    title_state: string | null;
    title_transaction_type: string | null;
    assigned_employee_id: string | null;
    physical_location: string | null;
    physical_location_type: string | null;
    physical_location_verified: boolean;
    physical_custodian: string | null;
    physical_custodian_user_id: string | null;
    dealership_location_id: string | null;
  }>(
    `SELECT v.id, v.vin, tr.id AS title_record_id, tr.title_status, tr.processing_status,
            tr.title_state, tr.title_transaction_type,
            tr.assigned_employee_id, tr.physical_location, tr.physical_location_type, tr.physical_location_verified, tr.physical_custodian,
            tr.physical_custodian_user_id, v.dealership_location_id
       FROM vehicles v
       JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
      WHERE v.id = $1 AND v.deleted_at IS NULL AND ${scoped.sql} LIMIT 1`,
    [vehicleId, ...scoped.params],
  );
  if (!rows[0]) throw new ApiError(404, "Vehicle not found or outside your locations.");
  return rows[0];
}

async function userById(id: unknown): Promise<{ id: string; name: string } | null> {
  if (typeof id !== "string" || !isUuid(id)) return null;
  const rows = await query<{ id: string; name: string }>("SELECT id, name FROM users WHERE id = $1 AND is_active = true LIMIT 1", [id]);
  return rows[0] ?? null;
}

type TitleEmailContext = {
  year: number | string;
  make: string;
  model: string;
  vin: string;
  user_id: string | null;
  user_name: string | null;
  user_email: string | null;
  next_required_action: string | null;
};

async function titleEmailContext(vehicleId: string, recipientId?: string | null): Promise<TitleEmailContext | null> {
  const rows = await query<TitleEmailContext>(
    `SELECT v.year, v.make, v.model, v.vin,
            u.id AS user_id, u.name AS user_name, u.email AS user_email,
            tr.next_required_action
       FROM vehicles v
       LEFT JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
       LEFT JOIN users u ON u.id = COALESCE($2::uuid, tr.assigned_employee_id)
      WHERE v.id = $1 AND v.deleted_at IS NULL
      LIMIT 1`,
    [vehicleId, recipientId ?? null],
  );
  return rows[0] ?? null;
}

async function sendTitleEmail(input: {
  key: string;
  vehicleId: string;
  recipientId?: string | null;
  actorId?: string | null;
  nextAction: string;
  extraDetails?: EmailDetail[];
  extraValues?: Record<string, string>;
}): Promise<void> {
  try {
    const ctx = await titleEmailContext(input.vehicleId, input.recipientId);
    if (!ctx?.user_email) return;
    const vehicleLabel = `${ctx.year} ${ctx.make} ${ctx.model}`;
    const details: EmailDetail[] = [
      { label: "Vehicle", value: vehicleLabel },
      { label: "VIN", value: ctx.vin },
      ...(input.extraDetails ?? []),
    ];
    const values: Record<string, string> = {
      year: String(ctx.year),
      make: ctx.make,
      model: ctx.model,
      vin: ctx.vin,
      next_action: input.nextAction,
      ...(input.extraValues ?? {}),
    };
    await sendTemplateEmail({
      key: input.key,
      to: { email: ctx.user_email, name: ctx.user_name },
      origin: emailOrigin(),
      actorId: input.actorId ?? null,
      data: employeeEmailData({
        recipientName: ctx.user_name,
        actionUrl: `${emailOrigin()}/vehicles/${input.vehicleId}`,
        details,
        values,
      }),
    });
  } catch (error) {
    console.error("[title-email] failed", input.key, error instanceof Error ? error.message : "error");
  }
}

async function outstandingRequiredDocuments(
  vehicleId: string,
  titleState: string | null,
  transactionType: string | null,
): Promise<string[]> {
  const rows = await query<{ name: string }>(
    `SELECT DISTINCT r.name
       FROM title_document_requirements r
      WHERE r.active = true AND r.required = true
        AND (r.state_code = COALESCE($2::text, '') OR r.state_code IN ('ALL', '*'))
        AND (r.transaction_type IS NULL OR r.transaction_type = $3::text)
        AND NOT EXISTS (SELECT 1 FROM title_document_overrides o WHERE o.vehicle_id = $1 AND o.requirement_id = r.id)
        AND NOT EXISTS (
          SELECT 1 FROM attachments a
           WHERE a.deleted_at IS NULL
             AND ((a.entity_type = 'vehicle' AND a.entity_id = $1)
               OR (a.entity_type = 'title_record' AND a.entity_id IN (SELECT id FROM title_records WHERE vehicle_id = $1))
               OR (a.entity_type = 'title_transaction'
                   AND a.entity_id IN (SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL)))
             AND (a.original_filename ILIKE '%' || r.name || '%' OR LOWER(r.name) = ANY(ARRAY['poa','power of attorney']))
        )
     UNION
     SELECT DISTINCT req.name
       FROM bmv_workflows w
       JOIN bmv_workflow_requirements req ON req.workflow_id = w.id
      WHERE w.archived_at IS NULL AND w.vehicle_id = $1
        AND req.required = true AND req.not_applicable = false
        AND NOT EXISTS (
          SELECT 1 FROM attachments a
           WHERE a.deleted_at IS NULL
             AND ((a.entity_type = 'vehicle' AND a.entity_id = $1)
               OR (a.entity_type = 'title_record' AND a.entity_id IN (SELECT id FROM title_records WHERE vehicle_id = $1))
               OR (a.entity_type = 'title_transaction'
                   AND a.entity_id IN (SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL)))
             AND a.original_filename ILIKE '%' || req.name || '%'
        )
      ORDER BY name`,
    [vehicleId, titleState, transactionType],
  );
  return rows.map((row) => row.name);
}

export async function updateTitleOperations(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleOperationsBundle> {
  const current = await assertVehicleOps(vehicleId, scope);
  const stage = optionalText(input.processing_status);
  if (stage && !TITLE_PROCESSING_STATUS_VALUES.includes(stage)) {
    throw new ApiError(400, "Select a valid processing status.", { processing_status: "Select a valid status." });
  }
  const transactionType = input.title_transaction_type === undefined
    ? undefined
    : optionalText(input.title_transaction_type);
  if (transactionType && !TITLE_TRANSACTION_CATEGORY_VALUES.includes(transactionType)) {
    throw new ApiError(400, "Select a valid Title Transaction Type.", { title_transaction_type: "Select a valid transaction type." });
  }
  let assignedId: string | null | undefined;
  if (input.assigned_employee_id !== undefined) {
    if (input.assigned_employee_id === null || input.assigned_employee_id === "") assignedId = null;
    else {
      const employee = await userById(input.assigned_employee_id);
      if (!employee) throw new ApiError(400, "Select a valid employee.", { assigned_employee_id: "Employee not found." });
      assignedId = employee.id;
    }
  }
  const nextAction = input.next_required_action === undefined ? undefined : (optionalText(input.next_required_action)?.slice(0, 500) ?? null);
  const dateField = (value: unknown): string | null | undefined => {
    if (value === undefined) return undefined;
    if (value === null || value === "") return null;
    const raw = text(value);
    if (!validDateString(raw)) throw new ApiError(400, "Select a valid date.", { follow_up_date: "Enter a valid date." });
    return raw;
  };
  const actionDueDate = dateField(input.action_due_date);
  const followUpDate = dateField(input.follow_up_date);
  const waitingOnRaw = input.waiting_on === undefined ? undefined : optionalText(input.waiting_on);
  if (waitingOnRaw && !["auction","customer","dealership","bmv","lienholder","shipping","employee","missing_document","other"].includes(waitingOnRaw)) {
    throw new ApiError(400, "Select a valid waiting-on category.");
  }
  const waitingReason = input.waiting_reason === undefined ? undefined : (optionalText(input.waiting_reason)?.slice(0, 1000) ?? null);
  const followUpNotes = input.follow_up_notes === undefined ? undefined : (optionalText(input.follow_up_notes)?.slice(0, 1000) ?? null);
  const logFollowUp = input.log_follow_up === true || input.log_follow_up === "true" || input.log_follow_up === "1";
  const effectiveStage = stage || current.processing_status;
  const effectiveType = transactionType === undefined ? current.title_transaction_type : transactionType;
  if (effectiveStage === "ready_for_bmv") {
    const missingRequired = await outstandingRequiredDocuments(vehicleId, current.title_state, effectiveType);
    if (missingRequired.length > 0) {
      throw new ApiError(
        400,
        `Required documents are still outstanding: ${missingRequired.join(", ")}. Upload them or record a documented document override before marking Ready for BMV.`,
        { processing_status: "Required documents are outstanding. Upload them or document an override first." },
      );
    }
  }

  await withTransaction(async (client) => {
    const nextStage = stage || current.processing_status;
    const nextLegacy = stage ? legacyTitleStatusForStage(stage) : current.title_status;
    await client.query(
      `UPDATE title_records
          SET processing_status = $2, title_status = $3,
              title_transaction_type = COALESCE($4::text, title_transaction_type),
              assigned_employee_id = CASE WHEN $5::boolean THEN $6::uuid ELSE assigned_employee_id END,
              next_required_action = CASE WHEN $7::boolean THEN $8::text ELSE next_required_action END,
              action_due_date = CASE WHEN $9::boolean THEN $10::date ELSE action_due_date END,
              waiting_on = CASE WHEN $11::boolean THEN $12::text ELSE waiting_on END,
              waiting_reason = CASE WHEN $13::boolean THEN $14::text ELSE waiting_reason END,
              follow_up_date = CASE WHEN $15::boolean THEN $16::date ELSE follow_up_date END,
              follow_up_notes = CASE WHEN $17::boolean THEN $18::text ELSE follow_up_notes END,
              last_follow_up_at = CASE WHEN $19::boolean THEN now() ELSE last_follow_up_at END,
              updated_at = now()
        WHERE id = $1`,
      [
        current.title_record_id,
        nextStage,
        nextLegacy,
        transactionType === undefined ? null : transactionType,
        assignedId !== undefined,
        assignedId ?? null,
        nextAction !== undefined,
        nextAction ?? null,
        actionDueDate !== undefined,
        actionDueDate ?? null,
        waitingOnRaw !== undefined,
        waitingOnRaw ?? null,
        waitingReason !== undefined,
        waitingReason ?? null,
        followUpDate !== undefined,
        followUpDate ?? null,
        followUpNotes !== undefined,
        followUpNotes ?? null,
        logFollowUp,
      ],
    );
    if (logFollowUp) {
      await client.query(
        `INSERT INTO title_processing_history (vehicle_id, title_record_id, from_status, to_status, changed_by, changed_by_name, note)
         VALUES ($1,$2,$3,$3,$4,$5,$6)`,
        [vehicleId, current.title_record_id, current.processing_status, actor.id, actor.name, `Follow-up logged${followUpNotes ? `: ${followUpNotes}` : ""}${followUpDate ? ` · next follow-up ${followUpDate}` : ""}`],
      );
    }
    if (assignedId && assignedId !== current.assigned_employee_id) {
      const assignedUser = await client.query<{ name: string }>("SELECT name FROM users WHERE id = $1 LIMIT 1", [assignedId]);
      const label = assignedUser.rows[0]?.name || "Team member";
      await client.query(
        `INSERT INTO title_processing_history (vehicle_id, title_record_id, from_status, to_status, changed_by, changed_by_name, note)
         VALUES ($1,$2,$3,$3,$4,$5,$6)`,
        [
          vehicleId,
          current.title_record_id,
          nextStage,
          actor.id,
          actor.name,
          `${current.assigned_employee_id ? "Reassigned" : "Assigned"} to ${label}`,
        ],
      );
    }
    if (stage && stage !== current.processing_status) {
      // The trigger writes the stage row; enrich it with the actor and note.
      const note = optionalText(input.note) || optionalText(input.reason) || null;
      await client.query(
        `UPDATE title_processing_history
            SET changed_by = $4, changed_by_name = $5, note = COALESCE($6::text, note)
          WHERE id = (
            SELECT id FROM title_processing_history
             WHERE vehicle_id = $1 AND from_status = $2 AND to_status = $3 AND changed_by IS NULL
             ORDER BY changed_at DESC LIMIT 1
          )`,
        [vehicleId, current.processing_status, stage, actor.id, actor.name, note],
      );
    }
  });
  if (assignedId && assignedId !== current.assigned_employee_id) {
    const info = await query<{ previous_name: string | null }>(
      `SELECT (SELECT name FROM users WHERE id = $1) AS previous_name`,
      [current.assigned_employee_id],
    );
    const requiredAction = nextAction || "Review the title transaction and complete the next required action.";
    const employeeName = (await userById(assignedId))?.name ?? "Team member";
    const isReassignment = Boolean(current.assigned_employee_id);
    const details: EmailDetail[] = [
      { label: isReassignment ? "New assigned employee" : "Assigned employee", value: employeeName },
      ...(isReassignment ? [{ label: "Previous assigned employee", value: info[0]?.previous_name ?? "Unassigned" }] : []),
      { label: isReassignment ? "Reassigned by" : "Assigned by", value: actor.name },
      { label: isReassignment ? "Reassignment date" : "Assignment date", value: emailDateTime(new Date().toISOString()) },
      { label: "Next required action", value: requiredAction },
    ];
    await sendTitleEmail({
      key: isReassignment ? "title_reassignment" : "title_assignment",
      vehicleId,
      recipientId: assignedId,
      actorId: actor.id,
      nextAction: requiredAction,
      extraDetails: details,
      extraValues: {
        assigned_employee_name: employeeName,
        assigned_by_name: actor.name,
        assigned_at: emailDateTime(new Date().toISOString()),
        previous_assignee_name: info[0]?.previous_name ?? "Unassigned",
      },
    });
  }
  return getTitleOperationsBundle(vehicleId, scope);
}

export async function overrideNextAction(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleOperationsBundle> {
  const current = await assertVehicleOps(vehicleId, scope);
  const reason = text(input.reason || input.override_reason).slice(0, 1000);
  if (!reason) throw new ApiError(400, "Enter a reason for the next-action override.", { reason: "Reason is required." });
  const rawAction = optionalText(input.action_label ?? input.next_action ?? input.override_action);
  const overrideAction = rawAction ? rawAction.slice(0, 500) : null;
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE title_records
          SET next_action_override = $2,
              next_action_override_reason = $3,
              next_action_overridden_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END,
              next_action_overridden_by = CASE WHEN $2::text IS NULL THEN NULL ELSE $4::uuid END,
              next_action_overridden_by_name = CASE WHEN $2::text IS NULL THEN NULL ELSE $5::text END,
              updated_at = now()
        WHERE id = $1`,
      [current.title_record_id, overrideAction, reason, actor.id, actor.name],
    );
    await client.query(
      `INSERT INTO title_processing_history (vehicle_id, title_record_id, from_status, to_status, changed_by, changed_by_name, note)
       VALUES ($1,$2,$3,$3,$4,$5,$6)`,
      [
        vehicleId,
        current.title_record_id,
        current.processing_status,
        actor.id,
        actor.name,
        overrideAction
          ? `Next required action overridden: ${overrideAction} · Reason: ${reason}`
          : `Next required action override cleared · Reason: ${reason}`,
      ],
    );
  });
  return getTitleOperationsBundle(vehicleId, scope);
}

function custodyObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string" && value.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

function custodyLimit(value: unknown, max: number): string | null {
  return optionalText(value)?.slice(0, max) ?? null;
}

export async function recordTitleMovement(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleMovement> {
  const current = await assertVehicleOps(vehicleId, scope);
  const structuredRequested = Boolean(optionalText(input.location_type));
  const rawLocation = text(input.new_location || input.location || input.location_name);
  if (!structuredRequested && !rawLocation) throw new ApiError(400, "Select the new physical location.", { new_location: "New location is required." });
  const reasonInput = text(input.reason).slice(0, 500);
  if (!structuredRequested && !reasonInput) throw new ApiError(400, "Enter the reason for the movement.", { reason: "Reason is required." });
  const reason = reasonInput || "Title custody transfer";
  const verifyRequested = input.verify_location === true || input.verify_location === "true" || input.verify_location === "1";
  const verificationNotes = optionalText(input.verification_notes || input.verification_note)?.slice(0, 2000) ?? null;
  let receivedByUser: { id: string; name: string } | null = null;
  if (input.received_by_user_id) {
    receivedByUser = await userById(input.received_by_user_id);
    if (!receivedByUser) throw new ApiError(400, "Select a valid receiving employee.", { received_by_user_id: "Employee not found." });
  }
  const attachmentId = optionalText(input.attachment_id);
  if (attachmentId && !isUuid(attachmentId)) throw new ApiError(400, "Select a valid attachment.");
  const handoffRequired = input.handoff_required === true || input.handoff_required === "true";
  const releaseName = optionalText(input.released_by_name) || actor.name;
  const receiveName = optionalText(input.received_by_name) || receivedByUser?.name || null;
  const legacyCustodian = optionalText(input.new_custodian) || receiveName || null;
  const movedAt = optionalText(input.moved_at);
  const notes = optionalText(input.notes || input.custody_notes);
  const rawTransactionId = optionalText(input.title_transaction_id);
  if (rawTransactionId && !isUuid(rawTransactionId)) throw new ApiError(400, "Select a valid title transaction.", { title_transaction_id: "Transaction not found." });
  const transactionId = rawTransactionId || null;
  if (verifyRequested) {
    if (handoffRequired) {
      throw new ApiError(400, "A handoff that needs receiving acknowledgment cannot be verified at the same time. Confirm receipt first.", { verify_location: "Confirm receipt before verifying." });
    }
    if (!verificationNotes && !attachmentId) {
      throw new ApiError(400, "Add verification notes or attach evidence before marking the physical title location verified.", { verification_notes: "Add verification notes or evidence." });
    }
  }

  const result = await withTransaction(async (client) => {
    let structured: {
      locationType: string;
      locationName: string;
      locationDetails: Record<string, unknown>;
      custodianType: string | null;
      custodianName: string;
      custodianContactId: string | null;
      custodianDetails: Record<string, unknown>;
    } | null = null;

    if (structuredRequested) {
      const locationType = text(input.location_type);
      if (!["dealership", "bmv", "person"].includes(locationType)) {
        throw new ApiError(400, "Choose Dealership, BMV or Person for the physical title location.", { location_type: "Choose a location type." });
      }
      const ld = custodyObject(input.location_details);
      let locationName = "";
      let locationDetails: Record<string, unknown> = {};
      if (locationType === "dealership") {
        const dealershipId = optionalText(ld.dealership_id);
        type DealershipRow = { id: string; name: string };
        let dealership: DealershipRow | null = null;
        if (dealershipId) {
          if (!isUuid(dealershipId)) throw new ApiError(400, "Select a valid dealership location.", { location_type: "Dealership not found." });
          dealership = (await client.query<DealershipRow>("SELECT id, name FROM locations WHERE id = $1 AND active = true LIMIT 1", [dealershipId])).rows[0] ?? null;
        } else {
          const dealershipName = custodyLimit(ld.dealership_name, 200) || custodyLimit(input.location_name || rawLocation, 200);
          if (dealershipName) {
            dealership = (await client.query<DealershipRow>("SELECT id, name FROM locations WHERE lower(name) = lower($1) AND active = true LIMIT 1", [dealershipName])).rows[0] ?? null;
          }
        }
        if (!dealership) throw new ApiError(400, "Select an existing dealership location.", { location_type: "Select a valid dealership location." });
        locationName = dealership.name;
        locationDetails = { dealership_id: dealership.id, office: custodyLimit(ld.office, 200) };
      } else if (locationType === "bmv") {
        const bmvOfficeId = optionalText(ld.bmv_office_id);
        type BmvRow = { id: string; name: string; state: string | null; street_address: string | null; city: string | null; zip: string | null };
        let bmv: BmvRow | null = null;
        if (bmvOfficeId) {
          if (!isUuid(bmvOfficeId)) throw new ApiError(400, "Select a valid BMV office.", { bmv_office_id: "BMV office not found." });
          bmv = (await client.query<BmvRow>("SELECT id, name, state, street_address, city, zip FROM bmv_locations WHERE id = $1 AND active = true LIMIT 1", [bmvOfficeId])).rows[0] ?? null;
          if (!bmv) throw new ApiError(400, "Select a valid BMV office.", { bmv_office_id: "BMV office not found." });
        }
        const office = custodyLimit(ld.office, 200) || bmv?.name || custodyLimit(input.location_name || rawLocation, 200);
        if (!office) throw new ApiError(400, "Enter or select the BMV office.", { bmv_office: "BMV office is required." });
        let state = (custodyLimit(ld.state, 2) || bmv?.state || "").toUpperCase();
        if (state && !/^[A-Z]{2}$/.test(state)) throw new ApiError(400, "Select a valid two-letter state code.", { bmv_state: "Enter a two-letter state code." });
        const fallbackAddress = bmv
          ? [bmv.street_address, [bmv.city, bmv.state].filter(Boolean).join(", "), bmv.zip].filter(Boolean).join(" ")
          : null;
        locationName = office;
        locationDetails = {
          bmv_office_id: bmv?.id ?? null,
          office,
          state: state || null,
          address: custodyLimit(ld.address, 300) || fallbackAddress,
          reference: custodyLimit(ld.reference, 200),
        };
      } else {
        const personName = custodyLimit(ld.name, 160) || custodyLimit(input.location_name || rawLocation, 160);
        if (!personName) throw new ApiError(400, "Enter the person's full name.", { person_name: "Full name is required." });
        let contactId = optionalText(ld.contact_id);
        if (contactId) {
          if (!isUuid(contactId)) contactId = null;
          else {
            const exists = await client.query<{ id: string }>("SELECT id FROM contacts WHERE id = $1 AND merged_into_contact_id IS NULL LIMIT 1", [contactId]);
            if (!exists.rows[0]) contactId = null;
          }
        }
        locationName = personName;
        locationDetails = {
          name: personName,
          phone: custodyLimit(ld.phone, 60),
          company: custodyLimit(ld.company, 160),
          notes: custodyLimit(ld.notes, 1000),
          contact_id: contactId,
          contact_source: custodyLimit(ld.contact_source, 30),
        };
      }

      const custodianDetailsRaw = custodyObject(input.custodian_details);
      const custodianName = custodyLimit(input.custodian_name, 160) || legacyCustodian;
      if (!custodianName) throw new ApiError(400, "Select or enter the new custodian.", { custodian_name: "Custodian is required." });
      let custodianContactId = optionalText(input.custodian_contact_id);
      if (custodianContactId) {
        if (!isUuid(custodianContactId)) throw new ApiError(400, "Select a valid saved contact.", { custodian_contact_id: "Contact not found." });
        const exists = await client.query<{ id: string }>("SELECT id FROM contacts WHERE id = $1 AND merged_into_contact_id IS NULL LIMIT 1", [custodianContactId]);
        if (!exists.rows[0]) throw new ApiError(400, "Select a valid saved contact.", { custodian_contact_id: "Contact not found." });
      } else {
        custodianContactId = null;
      }
      const rawEmployeeId = optionalText(custodianDetailsRaw.employee_id);
      const rawDealerId = optionalText(custodianDetailsRaw.dealer_id);
      const custodianDetails: Record<string, unknown> = {
        name: custodianName,
        phone: custodyLimit(custodianDetailsRaw.phone, 60),
        company: custodyLimit(custodianDetailsRaw.company, 160),
        notes: custodyLimit(custodianDetailsRaw.notes, 1000),
        employee_id: rawEmployeeId && isUuid(rawEmployeeId) ? rawEmployeeId : null,
        dealer_id: rawDealerId && isUuid(rawDealerId) ? rawDealerId : null,
        contact_source: custodyLimit(custodianDetailsRaw.contact_source, 30),
      };
      structured = {
        locationType,
        locationName,
        locationDetails,
        custodianType: custodyLimit(input.custodian_type, 40),
        custodianName,
        custodianContactId,
        custodianDetails,
      };
    }

    const resolvedLocation = structured ? null : await resolveCustodyLocation(rawLocation, client);
    const locationName = structured?.locationName ?? resolvedLocation!.name;
    const locationType = structured?.locationType ?? resolvedLocation?.type ?? null;
    const verifiedAtIso = handoffRequired ? null : new Date().toISOString();
    const verifyNow = verifyRequested && !handoffRequired;
    const newCustodian = structured?.custodianName ?? legacyCustodian;
    let previousLocation = current.physical_location || "Unknown / Needs Verification";
    let previousCustodian = current.physical_custodian;
    const latestTx = await client.query<{ id: string }>(
      `SELECT id FROM title_transactions
        WHERE vehicle_id = $1 AND deleted_at IS NULL
        ORDER BY transaction_date DESC, created_at DESC, id DESC
        LIMIT 1`,
      [vehicleId],
    );
    const latestTransactionId = latestTx.rows[0]?.id ?? null;
    if (transactionId && transactionId !== latestTransactionId) {
      throw new ApiError(400, "Update the active physical title location from the latest title transaction. Historical transaction locations are kept as history.", {
        title_transaction_id: "Select the latest transaction to update the active title location.",
      });
    }
    const targetTransactionId = transactionId ?? latestTransactionId;
    if (targetTransactionId) {
      const txRows = await client.query<{ id: string; physical_location: string | null; physical_custodian: string | null }>(
        `SELECT id, COALESCE(physical_location, new_location) AS physical_location,
                COALESCE(physical_custodian, received_by, new_holder) AS physical_custodian
           FROM title_transactions
          WHERE id = $1 AND vehicle_id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
        [targetTransactionId, vehicleId],
      );
      if (!txRows.rows[0]) throw new ApiError(400, "Select a valid title transaction for this vehicle.", { title_transaction_id: "Transaction not found." });
      if (structured) {
        previousLocation = txRows.rows[0].physical_location || previousLocation;
        previousCustodian = txRows.rows[0].physical_custodian || previousCustodian;
      }
    }
    const locationDetails = {
      ...(structured?.locationDetails ?? {}),
      ...(handoffRequired ? { handoff_destination: locationName } : {}),
    };
    const movementDetails = {
      ...(structured?.locationDetails ?? {}),
      ...(handoffRequired ? { handoff_destination: locationName } : {}),
      movement_event: handoffRequired ? "handoff_sent" : "location_update",
      verification_status: verifyNow ? "verified" : "unverified",
      verified_at: verifyNow ? verifiedAtIso : null,
      verified_by_name: verifyNow ? actor.name : null,
      verification_notes: verifyNow ? verificationNotes || notes || reason : null,
    };
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO title_movements
         (vehicle_id, title_record_id, title_transaction_id, vin, previous_location, new_location,
          previous_custodian, new_custodian, released_by_user_id, released_by_name, received_by_user_id,
          received_by_name, moved_at, reason, notes, attachment_id, handoff_required, dealership_location_id,
          created_by, created_by_name, location_type, new_location_details, custodian_type, new_custodian_details)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,COALESCE($13::timestamptz, now()),$14,$15,$16,$17,$18,$19,$20,$21,$22::jsonb,$23,$24::jsonb)
       RETURNING id`,
      [
        current.id,
        current.title_record_id,
        targetTransactionId,
        current.vin,
        previousLocation,
        handoffRequired ? "In Transit" : locationName,
        previousCustodian,
        newCustodian,
        actor.id,
        releaseName,
        receivedByUser?.id ?? null,
        receiveName,
        movedAt && /^\d{4}-\d{2}-\d{2}/.test(movedAt) ? movedAt : null,
        reason,
        notes,
        attachmentId || null,
        handoffRequired,
        current.dealership_location_id,
        actor.id,
        actor.name,
        locationType,
        JSON.stringify(movementDetails),
        structured?.custodianType ?? null,
        JSON.stringify(structured?.custodianDetails ?? {}),
      ],
    );
    // A pending handoff is in transit until the destination confirms receipt.
    const recordedLocation = handoffRequired && !verifyRequested ? "In Transit" : locationName;
    await client.query(
      `UPDATE title_records
          SET previous_physical_location = physical_location,
              previous_physical_custodian = physical_custodian,
              physical_location = $2,
              physical_location_type = $6,
              physical_location_details = $7::jsonb,
              physical_custodian = $3,
              physical_custodian_type = $8,
              physical_custodian_contact_id = $9::uuid,
              physical_custodian_details = $10::jsonb,
              physical_custodian_user_id = $4,
              physical_location_verified = $5,
              physical_location_verified_at = CASE WHEN $5::boolean THEN now() ELSE NULL END,
              physical_location_verified_by = CASE WHEN $5::boolean THEN $11::uuid ELSE NULL END,
              physical_location_verified_by_name = CASE WHEN $5::boolean THEN $12::text ELSE NULL END,
              physical_location_verification_notes = CASE WHEN $5::boolean THEN $13::text ELSE NULL END,
              physical_location_verification_attachment_id = CASE WHEN $5::boolean THEN $14::uuid ELSE NULL END,
              physical_location_updated_at = now(),
              updated_at = now()
        WHERE id = $1`,
      [
        current.title_record_id,
        recordedLocation,
        newCustodian,
        receivedByUser?.id ?? null,
        verifyRequested && !handoffRequired,
        locationType,
        JSON.stringify(locationDetails),
        structured?.custodianType ?? null,
        structured?.custodianContactId ?? null,
        JSON.stringify(structured?.custodianDetails ?? {}),
        actor.id,
        actor.name,
        verificationNotes || notes || reason,
        attachmentId || null,
      ],
    );
    if (targetTransactionId) {
      await client.query(
        `UPDATE title_transactions
            SET physical_location_type = $2,
                physical_location = $3,
                physical_location_details = $4::jsonb,
                physical_custodian_type = $5,
                physical_custodian = $6,
                physical_custodian_contact_id = $7::uuid,
                physical_custodian_details = $8::jsonb,
                physical_location_updated_at = now()
          WHERE id = $1 AND vehicle_id = $9`,
        [
          targetTransactionId,
          locationType,
          recordedLocation,
          JSON.stringify(locationDetails),
          structured?.custodianType ?? null,
          newCustodian,
          structured?.custodianContactId ?? null,
          JSON.stringify(structured?.custodianDetails ?? {}),
          vehicleId,
        ],
      );
    }
    if (/unknown|needs verification/i.test(locationName)) {
      const existing = await client.query<{ id: string }>(
        "SELECT id FROM title_exceptions WHERE vehicle_id = $1 AND exception_type = 'title_location_unknown' AND status = 'open' LIMIT 1",
        [vehicleId],
      );
      if (!existing.rows[0]) {
        const opened = await client.query<{ id: string }>(
          `INSERT INTO title_exceptions
             (vehicle_id, title_record_id, exception_type, description, priority, assigned_employee_id,
              assigned_employee_name, opened_by, opened_by_name, dealership_location_id, next_action)
           VALUES ($1,$2,'title_location_unknown','Physical title location is unknown or needs verification. Verify where the title is and who has custody.','high',$3,$4,$5,$6,$7,'Verify physical title location and record a title movement')
           RETURNING id`,
          [vehicleId, current.title_record_id, current.assigned_employee_id, null, actor.id, actor.name, current.dealership_location_id],
        );
        await client.query(
          "INSERT INTO title_exception_events (exception_id, event_type, note, actor_id, actor_name) VALUES ($1,'opened','Physical title location is unknown or needs verification.',$2,$3)",
          [opened.rows[0].id, actor.id, actor.name],
        );
      }
    }
    if (verifyNow) {
      await resolveOpenLocationExceptions(
        client,
        vehicleId,
        actor,
        `Physical title location verified at ${locationName}${verificationNotes || notes ? `: ${verificationNotes || notes}` : ""}`,
      );
    }
    return inserted.rows[0].id;
  });
  const rows = await query<TitleMovement>(
    `SELECT m.*, a.original_filename AS attachment_filename
       FROM title_movements m LEFT JOIN attachments a ON a.id = m.attachment_id WHERE m.id = $1`,
    [result],
  );
  return { ...rows[0], moved_at: iso(rows[0].moved_at) as string, acknowledged_at: iso(rows[0].acknowledged_at) };
}

type StageTransitionConfig = {
  stage: string;
  legacyStatus: string;
  dateColumn: "date_received" | "date_returned" | "filed_at";
  reason: string;
  defaultLocation?: string;
  recordFiling?: boolean;
};

/**
 * One transactional title-stage action: processing stage, legacy title status,
 * physical location and custodian, movement record and processing history are
 * committed together. A failure rolls back every part.
 */
async function completeTitleStageAction(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope,
  config: StageTransitionConfig,
): Promise<TitleOperationsBundle> {
  const current = await assertVehicleOps(vehicleId, scope);
  const rawLocation = optionalText(input.new_location ?? input.location ?? input.physical_location) || "";
  if (!rawLocation) throw new ApiError(400, "Select the actual physical title location. The vehicle dealership is not assumed.", { new_location: "Location is required." });
  const rawDate = optionalText(input.date ?? input.received_date ?? input.return_date ?? input.filing_date) || businessDateIso();
  if (!validDateString(rawDate)) throw new ApiError(400, "Enter a valid date.", { date: "Enter a valid date." });
  let receivedByUser: { id: string; name: string } | null = null;
  if (input.received_by_user_id) {
    receivedByUser = await userById(input.received_by_user_id);
    if (!receivedByUser) throw new ApiError(400, "Select a valid receiving employee.", { received_by_user_id: "Employee not found." });
  }
  const verifyRequested = input.verify_location === true || input.verify_location === "true" || input.verify_location === "1" || input.verified === true;
  const verificationDateRaw = optionalText(input.verification_date ?? input.verified_date) || rawDate;
  if (verifyRequested && !validDateString(verificationDateRaw)) {
    throw new ApiError(400, "Enter a valid verification date.", { verification_date: "Enter a valid date." });
  }
  let verifiedByUser: { id: string; name: string } | null = null;
  if (verifyRequested) {
    verifiedByUser = input.verified_by_user_id ? await userById(input.verified_by_user_id) : { id: actor.id, name: actor.name };
    if (!verifiedByUser) throw new ApiError(400, "Select a valid verifying employee.", { verified_by_user_id: "Employee not found." });
  }
  const rawCustodian = optionalText(input.new_custodian);
  const newCustodian = rawCustodian || receivedByUser?.name || actor.name;
  const notes = optionalText(input.notes)?.slice(0, 2000) ?? null;
  const verificationNotes = optionalText(input.verification_notes)?.slice(0, 2000) || (verifyRequested ? notes : null);
  if (verifyRequested && !verificationNotes) {
    throw new ApiError(400, "Add verification notes before marking the physical title location verified.", { verification_notes: "Add verification notes." });
  }
  const finalDisposition = optionalText(input.final_disposition)?.slice(0, 1000) ?? null;

  await withTransaction(async (client) => {
    const lockedRows = await client.query<{
      processing_status: string;
      title_status: string;
      physical_location: string | null;
      physical_custodian: string | null;
    }>(
      "SELECT processing_status, title_status, physical_location, physical_custodian FROM title_records WHERE id = $1 FOR UPDATE",
      [current.title_record_id],
    );
    const locked = lockedRows.rows[0];
    if (!locked) throw new ApiError(404, "Title record not found.");
    const resolvedLocation = await resolveCustodyLocation(rawLocation, client);
    const locationName = resolvedLocation.name;

    const filingSet = config.recordFiling
      ? `, filed_at = $5::date, final_disposition = COALESCE($14::text, final_disposition)`
      : config.dateColumn === "date_received"
        ? `, date_received = $5::date`
        : `, date_returned = $5::date`;
    const verificationDetails = {
      verification_status: verifyRequested ? "verified" : "unverified",
      verified_at: verifyRequested ? `${verificationDateRaw}T12:00:00.000Z` : null,
      verified_by_name: verifiedByUser?.name ?? null,
      verification_notes: verificationNotes,
      movement_event: config.stage,
      source: `title_${config.stage}`,
    };
    await client.query(
      `UPDATE title_records
          SET processing_status = $2,
              title_status = $3,
              previous_physical_location = physical_location,
              previous_physical_custodian = physical_custodian,
              physical_location = $4,
              physical_location_type = $13,
              physical_location_details = '{}'::jsonb,
              physical_custodian = $6,
              physical_custodian_type = NULL,
              physical_custodian_contact_id = NULL,
              physical_custodian_details = '{}'::jsonb,
              physical_custodian_user_id = $7,
              physical_location_verified = $8::boolean,
              physical_location_verified_at = $9::timestamptz,
              physical_location_verified_by = $10::uuid,
              physical_location_verified_by_name = $11::text,
              physical_location_verification_notes = $12::text,
              physical_location_verification_attachment_id = NULL,
              physical_location_updated_at = now(),
              updated_at = now()${filingSet}
        WHERE id = $1`,
      (() => {
        const params: unknown[] = [
          current.title_record_id,
          config.stage,
          config.legacyStatus,
          locationName,
          rawDate,
          newCustodian,
          receivedByUser?.id ?? null,
          verifyRequested,
          verifyRequested ? `${verificationDateRaw}T12:00:00.000Z` : null,
          verifiedByUser?.id ?? null,
          verifiedByUser?.name ?? null,
          verificationNotes,
          resolvedLocation.type,
        ];
        if (config.recordFiling) params.push(finalDisposition);
        return params;
      })(),
    );

    if (config.stage === "title_received") {
      const scanRows = await client.query<{ id: string }>(
        `SELECT a.id FROM attachments a
          WHERE a.deleted_at IS NULL AND a.superseded_at IS NULL
            AND (a.category IN ('original_title','title','title_document') OR a.document_type IN ('original_title','title','title_document'))
            AND (a.vehicle_id = $1
              OR (a.entity_type = 'vehicle' AND a.entity_id = $1)
              OR (a.entity_type = 'title_record' AND a.entity_id = $2)
              OR (a.entity_type = 'title_transaction' AND a.entity_id IN (
                    SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL)))
          ORDER BY a.created_at DESC LIMIT 1`,
        [vehicleId, current.title_record_id],
      );
      await client.query(
        `UPDATE title_records
            SET original_title_received = true,
                original_title_receipt_date = COALESCE(original_title_receipt_date, $2::date),
                original_title_received_by = COALESCE(original_title_received_by, $3::uuid),
                original_title_received_by_name = COALESCE(original_title_received_by_name, $4),
                original_title_received_at = COALESCE(original_title_received_at, now()),
                original_title_attachment_id = COALESCE($5::uuid, original_title_attachment_id)
          WHERE id = $1`,
        [current.title_record_id, rawDate, actor.id, actor.name, scanRows.rows[0]?.id ?? null],
      );
    }
    if (verifyRequested) {
      await resolveOpenLocationExceptions(
        client,
        vehicleId,
        actor,
        `Physical title location verified at ${locationName}: ${verificationNotes || notes || config.reason}`,
      );
    }

    const latestTx = await client.query<{ id: string }>(
      `SELECT id FROM title_transactions
        WHERE vehicle_id = $1 AND deleted_at IS NULL
        ORDER BY transaction_date DESC, created_at DESC, id DESC
        LIMIT 1 FOR UPDATE`,
      [vehicleId],
    );
    if (latestTx.rows[0]) {
      await client.query(
        `UPDATE title_transactions
            SET physical_location = $2,
                physical_location_type = $6,
                physical_location_details = $3::jsonb,
                physical_custodian = $4,
                physical_custodian_type = 'person',
                physical_location_updated_at = now(),
                processing_status = $5,
                status_entered_at = CASE WHEN processing_status IS DISTINCT FROM $5 THEN now() ELSE status_entered_at END,
                completed_at = CASE WHEN $5 IN ('completed', 'filed_stored') THEN now() ELSE completed_at END
          WHERE id = $1`,
        [latestTx.rows[0].id, locationName, JSON.stringify(verificationDetails), newCustodian, config.stage, resolvedLocation.type],
      );
    }
    if (locked.processing_status !== config.stage) {
      await client.query(
        `UPDATE title_processing_history
            SET changed_by = $4, changed_by_name = $5, note = COALESCE($6::text, note)
          WHERE id = (
            SELECT id FROM title_processing_history
             WHERE vehicle_id = $1 AND from_status = $2 AND to_status = $3 AND changed_by IS NULL
             ORDER BY changed_at DESC LIMIT 1
          )`,
        [vehicleId, locked.processing_status, config.stage, actor.id, actor.name, notes || config.reason],
      );
    }

    await client.query(
      `INSERT INTO title_movements
         (vehicle_id, title_record_id, vin, previous_location, new_location, previous_custodian,
          new_custodian, released_by_user_id, released_by_name, received_by_user_id, received_by_name,
          moved_at, reason, notes, dealership_location_id, created_by, created_by_name,
          location_type, new_location_details, custodian_type)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::date,$13,$14,$15,$16,$17,$19::text,$18::jsonb,'person')`,
      [
        vehicleId,
        current.title_record_id,
        current.vin,
        locked.physical_location || "Unknown / Needs Verification",
        locationName,
        locked.physical_custodian,
        newCustodian,
        actor.id,
        actor.name,
        receivedByUser?.id ?? null,
        receivedByUser?.name ?? newCustodian,
        rawDate,
        config.reason,
        notes,
        current.dealership_location_id,
        actor.id,
        actor.name,
        JSON.stringify(verificationDetails),
        resolvedLocation.type,
      ],
    );
  });
  if (config.stage === "returned_to_dealership") {
    const nextAction = "Review the title record and complete any remaining follow-up.";
    await sendTitleEmail({
      key: "title_returned",
      vehicleId,
      actorId: actor.id,
      nextAction,
      extraDetails: [
        { label: "Returned on", value: rawDate },
        { label: "Received by", value: newCustodian },
        { label: "Next required action", value: nextAction },
      ],
      extraValues: {
        returned_at: rawDate,
        received_by_name: newCustodian,
        next_action: nextAction,
      },
    });
  }
  return getTitleOperationsBundle(vehicleId, scope);
}

export async function receiveTitle(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleOperationsBundle> {
  return completeTitleStageAction(vehicleId, actor, input, scope, {
    stage: "title_received",
    legacyStatus: "in_house",
    dateColumn: "date_received",
    reason: "Title received",
  });
}

export async function recordTitleReturn(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleOperationsBundle> {
  const bundle = await completeTitleStageAction(vehicleId, actor, input, scope, {
    stage: "returned_to_dealership",
    legacyStatus: "in_house",
    dateColumn: "date_returned",
    reason: "Title returned from BMV",
  });
  return bundle;
}

export async function fileTitle(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleOperationsBundle> {
  return completeTitleStageAction(vehicleId, actor, input, scope, {
    stage: "filed_stored",
    legacyStatus: "in_house",
    dateColumn: "filed_at",
    reason: "Title filed",
    recordFiling: true,
  });
}

export async function acknowledgeTitleMovement(
  vehicleId: string,
  movementId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleMovement> {
  await assertVehicleOps(vehicleId, scope);
  if (!isUuid(movementId)) throw new ApiError(404, "Movement not found.");
  const note = optionalText(input.note || input.acknowledgment_note);
  await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      received_by_user_id: string | null;
      new_location: string;
      new_location_details: Record<string, unknown> | null;
      new_custodian: string | null;
      title_record_id: string;
      title_transaction_id: string | null;
      attachment_id: string | null;
      handoff_required: boolean;
      acknowledged_at: string | null;
    }>(
      `SELECT id, received_by_user_id, new_location, new_location_details, new_custodian, title_record_id,
              title_transaction_id, attachment_id, handoff_required, acknowledged_at
         FROM title_movements WHERE id = $1 AND vehicle_id = $2 FOR UPDATE`,
      [movementId, vehicleId],
    );
    const movement = rows.rows[0];
    if (!movement) throw new ApiError(404, "Movement not found.");
    if (!movement.handoff_required) throw new ApiError(400, "Only a movement with a pending handoff can be acknowledged.");
    if (movement.acknowledged_at) throw new ApiError(409, "This handoff is already acknowledged.");
    if (movement.received_by_user_id && movement.received_by_user_id !== actor.id && !isAdminRole(actor.role)) {
      throw new ApiError(403, "Only the receiving employee or an administrator can acknowledge this handoff.");
    }
    const handoffDetails = (movement.new_location_details ?? {}) as Record<string, unknown>;
    const confirmedDestination =
      typeof handoffDetails.handoff_destination === "string" && handoffDetails.handoff_destination.trim()
        ? handoffDetails.handoff_destination
        : movement.new_location;
    await client.query(
      `UPDATE title_movements SET acknowledged_at = now(), acknowledged_by = $2, acknowledged_by_name = $3,
              acknowledgment_note = COALESCE($4::text, acknowledgment_note)
        WHERE id = $1`,
      [movementId, actor.id, actor.name, note],
    );
    const beforeRows = await client.query<{ physical_location: string | null; physical_custodian: string | null }>(
      "SELECT physical_location, physical_custodian FROM title_records WHERE id = $1 FOR UPDATE",
      [movement.title_record_id],
    );
    const before = beforeRows.rows[0];
    const verificationNote = note || "Custody handoff acknowledged by receiving employee.";
    await client.query(
      `UPDATE title_records
          SET previous_physical_location = physical_location,
              previous_physical_custodian = physical_custodian,
              physical_location = $2,
              physical_location_verified = true,
              physical_location_verified_at = now(),
              physical_location_verified_by = $3,
              physical_location_verified_by_name = $4,
              physical_location_verification_notes = $5,
              physical_location_verification_attachment_id = $6,
              physical_location_updated_at = now(),
              updated_at = now()
        WHERE id = $1`,
      [
        movement.title_record_id,
        confirmedDestination,
        actor.id,
        actor.name,
        verificationNote,
        movement.attachment_id,
      ],
    );
    const ackDetails = {
      movement_event: "handoff_acknowledged",
      verification_status: "verified",
      verified_at: new Date().toISOString(),
      verified_by_name: actor.name,
      verification_notes: note || "Receipt confirmed at destination.",
    };
    await client.query(
      `INSERT INTO title_movements
         (vehicle_id, title_record_id, title_transaction_id, vin, previous_location, new_location,
          previous_custodian, new_custodian, released_by_user_id, released_by_name, received_by_user_id,
          received_by_name, moved_at, reason, notes, attachment_id, dealership_location_id,
          created_by, created_by_name, location_type, new_location_details, custodian_type)
       SELECT v.id, $2, $3, v.vin, $4, $5, $6, $7, $8, $9, $8, $9, now(),
              'Receiving handoff acknowledged', $10, $11, v.dealership_location_id, $8, $9, 'registered', $12::jsonb, 'person'
         FROM vehicles v WHERE v.id = $1`,
      [
        vehicleId,
        movement.title_record_id,
        movement.title_transaction_id,
        before?.physical_location || "In Transit",
        confirmedDestination,
        before?.physical_custodian || null,
        movement.new_custodian || actor.name,
        actor.id,
        actor.name,
        note || "Receipt confirmed at destination.",
        movement.attachment_id,
        JSON.stringify(ackDetails),
      ],
    );
    const latestTx = await client.query<{ id: string }>(
      `SELECT id FROM title_transactions
        WHERE vehicle_id = $1 AND deleted_at IS NULL
        ORDER BY transaction_date DESC, created_at DESC, id DESC
        LIMIT 1`,
      [vehicleId],
    );
    if (latestTx.rows[0] && (!movement.title_transaction_id || latestTx.rows[0].id === movement.title_transaction_id)) {
      await client.query(
        `UPDATE title_transactions
            SET physical_location = $2,
                physical_custodian = COALESCE($5, physical_custodian),
                physical_location_details = COALESCE(physical_location_details, '{}'::jsonb) || $3::jsonb,
                physical_location_updated_at = now()
          WHERE id = $1 AND vehicle_id = $4`,
        [latestTx.rows[0].id, confirmedDestination, JSON.stringify(ackDetails), vehicleId, movement.new_custodian],
      );
    }
    await resolveOpenLocationExceptions(
      client,
      vehicleId,
      actor,
      `Receiving handoff acknowledged at ${confirmedDestination}${note ? `: ${note}` : ""}`,
    );
  });
  const updated = await query<TitleMovement>(
    `SELECT m.*, a.original_filename AS attachment_filename
       FROM title_movements m LEFT JOIN attachments a ON a.id = m.attachment_id WHERE m.id = $1`,
    [movementId],
  );
  return { ...updated[0], moved_at: iso(updated[0].moved_at) as string, acknowledged_at: iso(updated[0].acknowledged_at) };
}

async function resolveOpenLocationExceptions(
  client: PoolClient,
  vehicleId: string,
  actor: TitleOpsActor,
  note: string,
): Promise<number> {
  const open = await client.query<{ id: string }>(
    "SELECT id FROM title_exceptions WHERE vehicle_id = $1 AND exception_type = 'title_location_unknown' AND status = 'open' FOR UPDATE",
    [vehicleId],
  );
  for (const row of open.rows) {
    await client.query(
      `UPDATE title_exceptions
          SET status = 'resolved', resolution_notes = $2, resolved_at = now(),
              resolved_by = $3, resolved_by_name = $4, updated_at = now()
        WHERE id = $1`,
      [row.id, note, actor.id, actor.name],
    );
    await client.query(
      "INSERT INTO title_exception_events (exception_id, event_type, note, actor_id, actor_name) VALUES ($1,'resolved',$2,$3,$4)",
      [row.id, note, actor.id, actor.name],
    );
  }
  return open.rows.length;
}

export async function verifyTitleLocation(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleOperationsBundle> {
  const current = await assertVehicleOps(vehicleId, scope);
  const notes = optionalText(input.verification_notes || input.notes)?.slice(0, 2000) ?? null;
  const attachmentId = optionalText(input.attachment_id);
  if (!notes && !attachmentId) {
    throw new ApiError(400, "Add verification notes or attach evidence before marking the physical title location verified.", {
      verification_notes: "Add verification notes or evidence.",
    });
  }
  if (attachmentId && !isUuid(attachmentId)) {
    throw new ApiError(400, "Select a valid evidence document.", { attachment_id: "Document not found." });
  }
  const location = (current.physical_location ?? "").trim();
  if (!location || /unknown|needs verification/i.test(location)) {
    throw new ApiError(400, "Record where the paper title physically is before you verify the location.", {
      physical_location: "Record the physical location first.",
    });
  }
  await withTransaction(async (client) => {
    if (attachmentId) {
      const attachment = await client.query<{ id: string }>(
        `SELECT a.id FROM attachments a
          WHERE a.id = $1 AND a.deleted_at IS NULL
            AND ((a.entity_type = 'vehicle' AND a.entity_id = $2)
              OR (a.entity_type = 'title_record' AND a.entity_id = $3)
              OR (a.entity_type = 'title_transaction' AND a.entity_id IN (
                    SELECT id FROM title_transactions WHERE vehicle_id = $2 AND deleted_at IS NULL)))`,
        [attachmentId, vehicleId, current.title_record_id],
      );
      if (!attachment.rows[0]) {
        throw new ApiError(400, "The evidence document must belong to this vehicle or its title records.", {
          attachment_id: "Select a document for this vehicle.",
        });
      }
    }
    await client.query(
      `UPDATE title_records
          SET physical_location_verified = true,
              physical_location_verified_at = now(),
              physical_location_verified_by = $2,
              physical_location_verified_by_name = $3,
              physical_location_verification_notes = $4,
              physical_location_verification_attachment_id = $5,
              updated_at = now()
        WHERE id = $1`,
      [current.title_record_id, actor.id, actor.name, notes, attachmentId || null],
    );
    const verificationNote = `Physical title location verified at ${location}: ${notes || "Evidence document attached."}`;
    await client.query(
      `INSERT INTO title_processing_history
         (vehicle_id, title_record_id, from_status, to_status, changed_by, changed_by_name, note)
       VALUES ($1, $2, $3, $3, $4, $5, $6)`,
      [
        vehicleId,
        current.title_record_id,
        current.processing_status,
        actor.id,
        actor.name,
        verificationNote,
      ],
    );
    const verifiedDetails = {
      movement_event: "verification",
      verification_status: "verified",
      verified_at: new Date().toISOString(),
      verified_by_name: actor.name,
      verification_notes: notes,
      attachment_id: attachmentId || null,
    };
    await client.query(
      `INSERT INTO title_movements
         (vehicle_id, title_record_id, title_transaction_id, vin, previous_location, new_location,
          previous_custodian, new_custodian, released_by_user_id, released_by_name, moved_at, reason, notes,
          attachment_id, dealership_location_id, created_by, created_by_name, location_type, new_location_details, custodian_type)
       SELECT v.id, $2, latest.id, v.vin, $3, $4, $5, $5, $6, $7, now(), 'Physical title location verified', $8, $9,
              v.dealership_location_id, $6, $7, $10, $11::jsonb, $12
         FROM vehicles v
         LEFT JOIN LATERAL (
           SELECT id FROM title_transactions WHERE vehicle_id = v.id AND deleted_at IS NULL
            ORDER BY transaction_date DESC, created_at DESC, id DESC LIMIT 1
         ) latest ON true
        WHERE v.id = $1`,
      [
        vehicleId,
        current.title_record_id,
        location,
        location,
        current.physical_custodian,
        actor.id,
        actor.name,
        notes || "Evidence document attached.",
        attachmentId || null,
        current.physical_location_type ?? "registered",
        JSON.stringify(verifiedDetails),
        current.physical_custodian ? "person" : null,
      ],
    );
    await client.query(
      `UPDATE title_transactions t
          SET physical_location_details = COALESCE(t.physical_location_details, '{}'::jsonb) || $2::jsonb,
              physical_location_updated_at = now()
        WHERE t.id = (
          SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL
           ORDER BY transaction_date DESC, created_at DESC, id DESC LIMIT 1
        )`,
      [
        vehicleId,
        JSON.stringify({
          verification_status: "verified",
          verified_at: verifiedDetails.verified_at,
          verified_by_name: actor.name,
          verification_notes: notes,
        }),
      ],
    );
    await resolveOpenLocationExceptions(client, vehicleId, actor, verificationNote);
  });
  return getTitleOperationsBundle(vehicleId, scope);
}

export async function resolveTitleLocation(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleOperationsBundle> {
  const current = await assertVehicleOps(vehicleId, scope);
  const rawTransactionId = optionalText(input.title_transaction_id);
  let transactionId: string | null = null;
  if (rawTransactionId) {
    if (!isUuid(rawTransactionId)) throw new ApiError(400, "Select a valid title transaction.", { title_transaction_id: "Transaction not found." });
    transactionId = rawTransactionId;
  }
  const locationType = text(input.location_type);
  if (!["dealership", "bmv", "registered", "new", "person", "mailing", "internal_storage", "employee_custodian", "other", "unknown"].includes(locationType)) {
    throw new ApiError(400, "Choose the type of physical title location.", { location_type: "Choose a location type." });
  }
  const ld = custodyObject(input.location_details);
  const storageDescription = custodyLimit(input.storage_description ?? ld.storage_description, 1000);
  const requestedVerificationRaw = (optionalText(input.verification_status) ?? "").toLowerCase();
  const requestedVerificationStatus = ["verified", "unverified", "unknown", "verification_required"].includes(requestedVerificationRaw)
    ? requestedVerificationRaw
    : null;
  const verifyRequested =
    input.verify === true || input.verify === "true" || input.verify === "1" || requestedVerificationStatus === "verified";
  const unknownRequested = locationType === "unknown" || requestedVerificationStatus === "unknown";
  const verificationRequired = requestedVerificationStatus === "verification_required";
  const confirmed = input.confirmed === true || input.confirmed === "true" || input.confirmed === "1";
  const verificationNotes = custodyLimit(input.verification_notes || input.notes, 2000);
  const attachmentId = optionalText(input.attachment_id);
  const verificationDateRaw = optionalText(input.verification_date ?? input.verified_date ?? input.verified_at);
  if (verificationDateRaw && !validDateString(verificationDateRaw.slice(0, 10))) {
    throw new ApiError(400, "Enter a valid date verified.", { verification_date: "Enter a valid date." });
  }
  if (verifyRequested && unknownRequested) {
    throw new ApiError(400, "Select the actual physical location before marking it verified.", { location_type: "Choose a real location to verify." });
  }
  let verifiedByUser: { id: string; name: string } | null = null;
  if (verifyRequested) {
    verifiedByUser = input.verified_by_user_id ? await userById(input.verified_by_user_id) : { id: actor.id, name: actor.name };
    if (!verifiedByUser) throw new ApiError(400, "Select a valid verifying employee.", { verified_by_user_id: "Employee not found." });
  }
  if (verifyRequested && !confirmed) {
    throw new ApiError(400, "Confirm that the paper title is physically at this location before you verify it.", {
      confirmed: "Tick the confirmation box to verify the physical location.",
    });
  }
  if (verifyRequested && !verificationNotes && !attachmentId) {
    throw new ApiError(400, "Add verification notes or attach evidence before marking the physical title location verified.", {
      verification_notes: "Add verification notes or evidence.",
    });
  }
  if (attachmentId && !isUuid(attachmentId)) {
    throw new ApiError(400, "Select a valid evidence document.", { attachment_id: "Document not found." });
  }
  const custodianModeRaw = optionalText(input.custodian_mode);
  const custodianMode = custodianModeRaw ? custodianModeRaw.toLowerCase() : (optionalText(input.custodian_name) ? "set" : "keep");
  if (!["keep", "set"].includes(custodianMode)) {
    throw new ApiError(400, "Choose whether to keep or change the custodian.", { custodian_mode: "Choose keep or set." });
  }

  await withTransaction(async (client) => {
    const recordRows = await client.query<{
      id: string;
      physical_location: string | null;
      physical_location_type: string | null;
      physical_location_details: Record<string, unknown> | null;
      physical_custodian: string | null;
      physical_custodian_type: string | null;
      physical_custodian_contact_id: string | null;
      physical_custodian_details: Record<string, unknown> | null;
      physical_custodian_user_id: string | null;
      physical_location_verified: boolean;
      previous_physical_location: string | null;
      previous_physical_custodian: string | null;
    }>(
      `SELECT id, physical_location, physical_location_type, physical_location_details,
              physical_custodian, physical_custodian_type, physical_custodian_contact_id,
              physical_custodian_details, physical_custodian_user_id, physical_location_verified,
              previous_physical_location, previous_physical_custodian
         FROM title_records WHERE id = $1 FOR UPDATE`,
      [current.title_record_id],
    );
    const record = recordRows.rows[0];
    if (!record) throw new ApiError(404, "Title record not found.");

    type TxCustodyRow = {
      id: string;
      physical_location: string | null;
      new_location: string | null;
      physical_location_type: string | null;
      physical_location_details: Record<string, unknown> | null;
      physical_custodian: string | null;
      physical_custodian_type: string | null;
      physical_custodian_contact_id: string | null;
      physical_custodian_details: Record<string, unknown> | null;
    };
    const latest = await client.query<{ id: string }>(
      `SELECT id FROM title_transactions
        WHERE vehicle_id = $1 AND deleted_at IS NULL
        ORDER BY transaction_date DESC, created_at DESC, id DESC
        LIMIT 1`,
      [vehicleId],
    );
    if (transactionId && latest.rows[0] && latest.rows[0].id !== transactionId) {
      throw new ApiError(400, "Update the active physical title location from the latest title transaction. Historical transaction locations are kept as history.", {
        title_transaction_id: "Select the latest transaction to update the active title location.",
      });
    }
    const targetTransactionId = transactionId ?? latest.rows[0]?.id ?? null;
    let transactionRow: TxCustodyRow | null = null;
    if (targetTransactionId) {
      const txRows = await client.query<TxCustodyRow>(
        `SELECT id, physical_location, new_location, physical_location_type, physical_location_details,
                physical_custodian, physical_custodian_type, physical_custodian_contact_id, physical_custodian_details
           FROM title_transactions
          WHERE id = $1 AND vehicle_id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
        [targetTransactionId, vehicleId],
      );
      transactionRow = txRows.rows[0] ?? null;
      if (!transactionRow) throw new ApiError(400, "Select a valid title transaction for this vehicle.", { title_transaction_id: "Transaction not found." });
    }

    let locationName = "";
    let physicalLocationType: string | null = locationType === "new" ? "registered" : locationType;
    let locationDetails: Record<string, unknown> = {};
    if (unknownRequested) {
      locationName = "Unknown / Needs Verification";
      physicalLocationType = null;
      locationDetails = {};
    } else if (locationType === "dealership") {
      const dealershipId = optionalText(ld.dealership_id);
      let dealership: { id: string; name: string } | null = null;
      if (dealershipId) {
        if (!isUuid(dealershipId)) throw new ApiError(400, "Select a valid dealership location.", { location_type: "Dealership not found." });
        dealership = (await client.query<{ id: string; name: string }>(
          "SELECT id, name FROM locations WHERE id = $1 AND active = true LIMIT 1",
          [dealershipId],
        )).rows[0] ?? null;
      } else {
        const name = custodyLimit(ld.dealership_name ?? ld.name, 200) || custodyLimit(input.location_name, 200);
        if (name) {
          dealership = (await client.query<{ id: string; name: string }>(
            "SELECT id, name FROM locations WHERE lower(name) = lower($1) AND active = true LIMIT 1",
            [name],
          )).rows[0] ?? null;
        }
      }
      if (!dealership) throw new ApiError(400, "Select an active dealership location.", { location_type: "Select a valid dealership location." });
      locationName = dealership.name;
      locationDetails = { dealership_id: dealership.id };
    } else if (locationType === "bmv") {
      const bmvId = optionalText(ld.bmv_office_id);
      type BmvOfficeRow = { id: string; name: string; state: string | null; street_address: string | null; city: string | null; zip: string | null };
      let office: BmvOfficeRow | null = null;
      if (bmvId) {
        if (!isUuid(bmvId)) throw new ApiError(400, "Select a valid BMV office.", { location_type: "BMV office not found." });
        office = (await client.query<BmvOfficeRow>(
          "SELECT id, name, state, street_address, city, zip FROM bmv_locations WHERE id = $1 AND active = true LIMIT 1",
          [bmvId],
        )).rows[0] ?? null;
      } else {
        const name = custodyLimit(ld.office ?? ld.name, 200) || custodyLimit(input.location_name, 200);
        if (name) {
          office = (await client.query<BmvOfficeRow>(
            "SELECT id, name, state, street_address, city, zip FROM bmv_locations WHERE lower(name) = lower($1) AND active = true LIMIT 1",
            [name],
          )).rows[0] ?? null;
        }
      }
      if (!office) throw new ApiError(400, "Select an active BMV office.", { location_type: "Select a valid BMV office." });
      locationName = office.name;
      locationDetails = {
        bmv_office_id: office.id,
        office: office.name,
        state: office.state,
        address: [office.street_address, [office.city, office.state].filter(Boolean).join(", "), office.zip].filter(Boolean).join(" ") || null,
      };
    } else if (["mailing", "internal_storage", "employee_custodian", "other"].includes(locationType)) {
      const locationId = optionalText(ld.location_id ?? input.location_id);
      type CentralLocationRow = { id: string; name: string; location_type: string; street_address: string | null; city: string | null; state: string | null; zip: string | null };
      let central: CentralLocationRow | null = null;
      if (locationId) {
        if (!isUuid(locationId)) throw new ApiError(400, "Select a valid location.", { location_type: "Location not found." });
        central = (await client.query<CentralLocationRow>(
          "SELECT id, name, location_type, street_address, city, state, zip FROM locations WHERE id = $1 AND active = true AND location_type = $2 LIMIT 1",
          [locationId, locationType],
        )).rows[0] ?? null;
        if (!central) throw new ApiError(400, "Select an active location from the centralized Locations directory.", { location_type: "Select a valid location." });
      } else {
        const name = custodyLimit(ld.name, 200) || custodyLimit(input.location_name, 200);
        if (locationType === "other" && name) {
          if (/unknown|needs verification/i.test(name)) {
            throw new ApiError(400, "Enter a real physical location. Unknown placeholders cannot be saved as a location.", { location_name: "Enter a real location name." });
          }
          const existing = (await client.query<CentralLocationRow>(
            "SELECT id, name, location_type, street_address, city, state, zip FROM locations WHERE lower(name) = lower($1) AND active = true AND location_type = 'other' LIMIT 1",
            [name],
          )).rows[0] ?? null;
          if (existing) central = existing;
          else {
            central = { id: "", name, location_type: "other", street_address: null, city: null, state: null, zip: null };
          }
        } else {
          throw new ApiError(400, "Select a location from the centralized Locations directory.", { location_type: "Select a valid location." });
        }
      }
      locationName = central.name;
      locationDetails = central.id
        ? {
            location_id: central.id,
            name: central.name,
            location_type: central.location_type,
            address: [central.street_address, [central.city, central.state].filter(Boolean).join(", "), central.zip].filter(Boolean).join(" ") || null,
          }
        : { custom_location: true, name: central.name, location_type: "other" };
    } else if (locationType === "registered" || locationType === "new") {
      const registeredId = optionalText(ld.custody_location_id);
      let registered: { id: string; name: string } | null = null;
      if (registeredId) {
        if (!isUuid(registeredId)) throw new ApiError(400, "Select a valid registered location.", { location_type: "Registered location not found." });
        registered = (await client.query<{ id: string; name: string }>(
          "SELECT id, name FROM title_custody_locations WHERE id = $1 AND active = true LIMIT 1",
          [registeredId],
        )).rows[0] ?? null;
      } else {
        const requestedName = custodyLimit(locationType === "new" ? input.location_name ?? ld.name : (ld.name ?? input.location_name), 120);
        if (!requestedName) {
          throw new ApiError(400, locationType === "new" ? "Enter a name for the new location." : "Select an active registered location.", {
            location_type: locationType === "new" ? "New location name is required." : "Select a valid registered location.",
          });
        }
        if (/unknown|needs verification/i.test(requestedName)) {
          throw new ApiError(400, "Enter a real physical location. Unknown placeholders cannot be saved as a location.", { location_name: "Enter a real location name." });
        }
        registered = (await client.query<{ id: string; name: string }>(
          "SELECT id, name FROM title_custody_locations WHERE lower(name) = lower($1) AND active = true LIMIT 1",
          [requestedName],
        )).rows[0] ?? null;
        if (!registered) {
          if (locationType !== "new") {
            throw new ApiError(400, "Select an active registered location, or create a new one.", { location_type: "Select a valid registered location." });
          }
          registered = (await client.query<{ id: string; name: string }>(
            "INSERT INTO title_custody_locations (name, active, sort_order, created_by) VALUES ($1, true, 100, $2) RETURNING id, name",
            [requestedName, actor.id],
          )).rows[0];
        }
      }
      if (!registered) throw new ApiError(400, "Select an active registered location.", { location_type: "Select a valid registered location." });
      if (/unknown|needs verification/i.test(registered.name)) {
        throw new ApiError(400, "Enter a real physical location. Unknown placeholders cannot be saved as a location.", { location_type: "Select a real registered location." });
      }
      locationName = registered.name;
      locationDetails = { custody_location_id: registered.id };
    } else {
      const personName = custodyLimit(ld.name, 160) || custodyLimit(input.location_name, 160);
      if (!personName) throw new ApiError(400, "Enter the person's full name.", { person_name: "Full name is required." });
      if (/unknown|needs verification/i.test(personName)) {
        throw new ApiError(400, "Enter a real physical location. Unknown placeholders cannot be saved as a location.", { location_name: "Enter a real location name." });
      }
      let contactId = optionalText(ld.contact_id);
      if (contactId) {
        if (!isUuid(contactId)) contactId = null;
        else {
          const exists = await client.query<{ id: string }>("SELECT id FROM contacts WHERE id = $1 AND merged_into_contact_id IS NULL LIMIT 1", [contactId]);
          if (!exists.rows[0]) contactId = null;
        }
      }
      locationName = personName;
      locationDetails = {
        name: personName,
        phone: custodyLimit(ld.phone, 60),
        company: custodyLimit(ld.company, 160),
        notes: custodyLimit(ld.notes, 1000),
        contact_id: contactId,
        contact_source: custodyLimit(ld.contact_source, 30),
      };
    }
    if (!unknownRequested && /unknown|needs verification/i.test(locationName)) {
      throw new ApiError(400, "Enter a real physical location. Unknown placeholders cannot be saved as a location.", { location_name: "Enter a real location name." });
    }
    if (storageDescription) locationDetails = { ...locationDetails, storage_description: storageDescription };

    let nextCustodian = {
      name: record.physical_custodian,
      type: record.physical_custodian_type,
      contactId: record.physical_custodian_contact_id,
      details: (record.physical_custodian_details ?? {}) as Record<string, unknown>,
      userId: record.physical_custodian_user_id,
    };
    if (custodianMode === "set") {
      const cd = custodyObject(input.custodian_details);
      const custodianName = custodyLimit(input.custodian_name, 160) || custodyLimit(cd.name, 160);
      if (!custodianName) throw new ApiError(400, "Select or enter the custodian, or keep the current custodian.", { custodian_name: "Custodian is required." });
      let contactId = optionalText(input.custodian_contact_id ?? cd.contact_id);
      if (contactId) {
        if (!isUuid(contactId)) throw new ApiError(400, "Select a valid saved contact.", { custodian_contact_id: "Contact not found." });
        const exists = await client.query<{ id: string }>("SELECT id FROM contacts WHERE id = $1 AND merged_into_contact_id IS NULL LIMIT 1", [contactId]);
        if (!exists.rows[0]) throw new ApiError(400, "Select a valid saved contact.", { custodian_contact_id: "Contact not found." });
      } else {
        contactId = null;
      }
      const rawEmployeeId = optionalText(cd.employee_id);
      let custodianUserId: string | null = null;
      if (rawEmployeeId) {
        if (!isUuid(rawEmployeeId)) throw new ApiError(400, "Select a valid employee custodian.", { custodian_details: "Employee not found." });
        const employee = await client.query<{ id: string }>("SELECT id FROM users WHERE id = $1 AND is_active = true LIMIT 1", [rawEmployeeId]);
        if (!employee.rows[0]) throw new ApiError(400, "Select a valid employee custodian.", { custodian_details: "Employee not found." });
        custodianUserId = employee.rows[0].id;
      }
      const rawDealerId = optionalText(cd.dealer_id);
      const custodianDetails: Record<string, unknown> = {
        name: custodianName,
        phone: custodyLimit(cd.phone, 60),
        company: custodyLimit(cd.company, 160),
        notes: custodyLimit(cd.notes, 1000),
        employee_id: rawEmployeeId && isUuid(rawEmployeeId) ? rawEmployeeId : null,
        dealer_id: rawDealerId && isUuid(rawDealerId) ? rawDealerId : null,
        contact_source: custodyLimit(cd.contact_source, 30),
      };
      nextCustodian = {
        name: custodianName,
        type: custodyLimit(input.custodian_type, 40),
        contactId,
        details: custodianDetails,
        userId: custodianUserId,
      };
    }

    if (attachmentId) {
      const attachment = await client.query<{ id: string }>(
        `SELECT a.id FROM attachments a
          WHERE a.id = $1 AND a.deleted_at IS NULL
            AND ((a.entity_type = 'vehicle' AND a.entity_id = $2)
              OR (a.entity_type = 'title_record' AND a.entity_id = $3)
              OR (a.entity_type = 'title_transaction' AND a.entity_id IN (
                    SELECT id FROM title_transactions WHERE vehicle_id = $2 AND deleted_at IS NULL)))`,
        [attachmentId, vehicleId, current.title_record_id],
      );
      if (!attachment.rows[0]) {
        throw new ApiError(400, "The evidence document must belong to this vehicle or its title records.", {
          attachment_id: "Select a document for this vehicle.",
        });
      }
    }

    const previousTransactionLocation = transactionRow
      ? transactionRow.physical_location || transactionRow.new_location || null
      : null;
    const previousLocationName =
      !isMissingPlaceholder(record.physical_location) && record.physical_location
        ? record.physical_location
        : previousTransactionLocation || record.physical_location || "Unknown / Needs Verification";
    const locationChanged =
      (record.physical_location ?? "").trim().toLowerCase() !== locationName.trim().toLowerCase() ||
      (record.physical_location_type ?? null) !== (physicalLocationType ?? null);
    const custodianChanged =
      custodianMode === "set" &&
      (nextCustodian.name !== record.physical_custodian ||
        nextCustodian.type !== record.physical_custodian_type ||
        nextCustodian.contactId !== record.physical_custodian_contact_id ||
        stableJson(nextCustodian.details) !== stableJson(record.physical_custodian_details ?? {}));
    const verificationCleared =
      requestedVerificationStatus === "unverified" || unknownRequested || verificationRequired;
    const nextVerified = verifyRequested ? true : verificationCleared || locationChanged ? false : Boolean(record.physical_location_verified);
    const verifiedAtValue = verifyRequested
      ? verificationDateRaw && validDateString(verificationDateRaw.slice(0, 10))
        ? `${verificationDateRaw.slice(0, 10)}T12:00:00.000Z`
        : new Date().toISOString()
      : null;
    const verifiedName = verifiedByUser?.name ?? null;

    await client.query(
      `UPDATE title_records
          SET previous_physical_location = CASE WHEN $2::boolean THEN $3::text ELSE previous_physical_location END,
              previous_physical_custodian = CASE WHEN $4::boolean THEN $5::text ELSE previous_physical_custodian END,
              physical_location = $6,
              physical_location_type = $7,
              physical_location_details = $8::jsonb,
              physical_custodian = $9,
              physical_custodian_type = $10,
              physical_custodian_contact_id = $11::uuid,
              physical_custodian_details = $12::jsonb,
              physical_custodian_user_id = $13::uuid,
              physical_location_verified = $14,
              physical_location_verified_at = CASE WHEN $15::boolean THEN $20::timestamptz WHEN $14::boolean THEN physical_location_verified_at ELSE NULL END,
              physical_location_verified_by = CASE WHEN $15::boolean THEN $16::uuid WHEN $14::boolean THEN physical_location_verified_by ELSE NULL END,
              physical_location_verified_by_name = CASE WHEN $15::boolean THEN $17::text WHEN $14::boolean THEN physical_location_verified_by_name ELSE NULL END,
              physical_location_verification_notes = CASE WHEN $15::boolean THEN $18::text WHEN $14::boolean THEN physical_location_verification_notes ELSE NULL END,
              physical_location_verification_attachment_id = CASE WHEN $15::boolean THEN $19::uuid WHEN $14::boolean THEN physical_location_verification_attachment_id ELSE NULL END,
              physical_location_updated_at = CASE WHEN $2::boolean OR $4::boolean OR $15::boolean THEN now() ELSE physical_location_updated_at END,
              updated_at = now()
        WHERE id = $1`,
      [
        current.title_record_id,
        locationChanged,
        record.physical_location,
        custodianChanged,
        record.physical_custodian,
        locationName,
        physicalLocationType,
        JSON.stringify(locationDetails),
        nextCustodian.name,
        nextCustodian.type,
        nextCustodian.contactId,
        JSON.stringify(nextCustodian.details),
        nextCustodian.userId,
        nextVerified,
        verifyRequested,
        verifiedByUser?.id ?? actor.id,
        verifiedName ?? actor.name,
        verificationNotes,
        attachmentId || null,
        verifiedAtValue,
      ],
    );

    if (targetTransactionId) {
      await client.query(
        `UPDATE title_transactions
            SET physical_location = $2,
                physical_location_type = $3,
                physical_location_details = $4::jsonb,
                physical_custodian = $5,
                physical_custodian_type = $6,
                physical_custodian_contact_id = $7::uuid,
                physical_custodian_details = $8::jsonb,
                physical_location_updated_at = CASE WHEN $9::boolean OR $10::boolean THEN now() ELSE physical_location_updated_at END
          WHERE id = $1 AND vehicle_id = $11`,
        [
          targetTransactionId,
          locationName,
          physicalLocationType,
          JSON.stringify(locationDetails),
          nextCustodian.name,
          nextCustodian.type,
          nextCustodian.contactId,
          JSON.stringify(nextCustodian.details),
          locationChanged || custodianChanged,
          verifyRequested,
          vehicleId,
        ],
      );
      const insurance = await client.query<{ id: string }>(
        "SELECT id FROM insurance_total_loss_details WHERE vehicle_id = $1 AND title_transaction_id = $2 LIMIT 1 FOR UPDATE",
        [vehicleId, targetTransactionId],
      );
      if (insurance.rows[0] && (locationChanged || verifyRequested || custodianChanged)) {
        await client.query(
          "UPDATE insurance_total_loss_details SET physical_title_location = $2, updated_at = now() WHERE id = $1",
          [insurance.rows[0].id, locationName],
        );
        await client.query(
          `INSERT INTO insurance_activity
             (insurance_detail_id, vehicle_id, title_transaction_id, event_type, description, actor_id, actor_name)
           VALUES ($1,$2,$3,'physical_movement',$4,$5,$6)`,
          [
            insurance.rows[0].id,
            vehicleId,
            targetTransactionId,
            `Physical title location ${verifyRequested ? "confirmed and verified" : "updated"} at ${locationName}${storageDescription ? ` (${storageDescription})` : ""}.`,
            actor.id,
            actor.name,
          ],
        );
      }
    }

    if (locationChanged || custodianChanged || verifyRequested || verificationCleared) {
      const movementDetails = {
        ...locationDetails,
        verification_status: nextVerified
          ? "verified"
          : verificationRequired
            ? "verification_required"
            : unknownRequested
              ? "unknown"
              : "unverified",
        verified_at: verifiedAtValue,
        verified_by_name: verifiedName,
        verification_notes: verificationNotes || null,
        movement_event: "location_update",
      };
      await client.query(
        `INSERT INTO title_movements
           (vehicle_id, title_record_id, title_transaction_id, vin, previous_location, new_location,
            previous_custodian, new_custodian, released_by_user_id, released_by_name, moved_at, reason, notes,
            created_by, created_by_name, location_type, new_location_details, custodian_type, new_custodian_details,
            dealership_location_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now(),$11,$12,$13,$14,$15,$16::jsonb,$17,$18::jsonb,$19)`,
        [
          vehicleId,
          current.title_record_id,
          targetTransactionId,
          current.vin,
          previousLocationName,
          locationName,
          record.physical_custodian,
          nextCustodian.name,
          actor.id,
          actor.name,
          nextVerified
            ? `Physical title location updated and verified${verifiedAtValue ? ` on ${verifiedAtValue.slice(0, 10)}` : ""}`
            : verificationRequired
              ? "Physical title location requires verification"
              : unknownRequested
                ? "Physical title location marked unknown"
                : custodianChanged && !locationChanged
                  ? "Physical title custodian updated (not verified)"
                  : "Physical title location updated (not verified)",
          verificationNotes || storageDescription || null,
          actor.id,
          actor.name,
          physicalLocationType,
          JSON.stringify(movementDetails),
          nextCustodian.type,
          JSON.stringify(nextCustodian.details),
          current.dealership_location_id,
        ],
      );
    }

    const custodianHistory = custodianChanged
      ? ` Custodian changed from ${record.physical_custodian || "Not recorded"} to ${nextCustodian.name}.`
      : "";
    const historyNote = `Physical title location ${locationChanged ? "updated" : "confirmed"} at ${locationName}${storageDescription ? ` (${storageDescription})` : ""}. ${
      nextVerified
        ? `Verified by ${verifiedName ?? actor.name}${verifiedAtValue ? ` on ${verifiedAtValue.slice(0, 10)}` : ""}.`
        : verificationRequired
          ? "Verification is required."
          : "Not verified yet."
    }${custodianHistory}${verificationNotes ? ` Notes: ${verificationNotes}` : ""}`;
    await client.query(
      `INSERT INTO title_processing_history
         (vehicle_id, title_record_id, from_status, to_status, changed_by, changed_by_name, note)
       VALUES ($1, $2, $3, $3, $4, $5, $6)`,
      [vehicleId, current.title_record_id, current.processing_status, actor.id, actor.name, historyNote],
    );
    if (verifyRequested) {
      await resolveOpenLocationExceptions(
        client,
        vehicleId,
        actor,
        `Physical title location confirmed at ${locationName}${storageDescription ? ` (${storageDescription})` : ""}: ${verificationNotes || "Evidence document attached."}`,
      );
    }
    if (verificationRequired && !verifyRequested) {
      const existing = await client.query<{ id: string }>(
        "SELECT id FROM title_exceptions WHERE vehicle_id = $1 AND exception_type = 'title_location_unknown' AND status = 'open' LIMIT 1",
        [vehicleId],
      );
      if (!existing.rows[0]) {
        const opened = await client.query<{ id: string }>(
          `INSERT INTO title_exceptions
             (vehicle_id, title_record_id, exception_type, description, priority, assigned_employee_id,
              assigned_employee_name, opened_by, opened_by_name, dealership_location_id, next_action)
           VALUES ($1,$2,'title_location_unknown','Physical title location requires verification. Confirm where the paper title is and who has custody.','high',$3,$4,$5,$6,$7,'Verify physical title location')
           RETURNING id`,
          [vehicleId, current.title_record_id, current.assigned_employee_id, null, actor.id, actor.name, current.dealership_location_id],
        );
        await client.query(
          "INSERT INTO title_exception_events (exception_id, event_type, note, actor_id, actor_name) VALUES ($1,'opened','Physical title location requires verification.',$2,$3)",
          [opened.rows[0].id, actor.id, actor.name],
        );
      }
    }
  });
  return getTitleOperationsBundle(vehicleId, scope);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function isMissingPlaceholder(value: string | null | undefined): boolean {
  const trimmed = (value ?? "").trim();
  if (!trimmed || trimmed === "—") return true;
  return /^(unknown|unknown location|unknown\s*\/\s*needs verification|needs verification)$/i.test(trimmed);
}

export async function createTitleException(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
  options: { notify?: boolean } = {},
): Promise<TitleException> {
  const current = await assertVehicleOps(vehicleId, scope);
  const type = text(input.exception_type);
  if (!TITLE_EXCEPTION_TYPES.values.includes(type)) {
    throw new ApiError(400, "Select a valid exception type.", { exception_type: "Select an exception type." });
  }
  const description = text(input.description).slice(0, 2000);
  if (!description) throw new ApiError(400, "Describe the exception.", { description: "Description is required." });
  const nextAction = optionalText(input.next_action)?.slice(0, 1000) ?? null;
  const followUpDate = optionalText(input.follow_up_date);
  if (followUpDate && !validDateString(followUpDate)) {
    throw new ApiError(400, "Select a valid follow-up date.", { follow_up_date: "Enter a valid date." });
  }
  const priority = TITLE_EXCEPTION_PRIORITIES.values.includes(text(input.priority)) ? text(input.priority) : "medium";
  let assigned: { id: string; name: string } | null = null;
  if (input.assigned_employee_id) {
    assigned = await userById(input.assigned_employee_id);
    if (!assigned) throw new ApiError(400, "Select a valid employee.", { assigned_employee_id: "Employee not found." });
  }
  const id = await withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
              `INSERT INTO title_exceptions
         (vehicle_id, title_record_id, exception_type, description, priority, assigned_employee_id,
          assigned_employee_name, opened_by, opened_by_name, dealership_location_id, next_action, follow_up_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::date) RETURNING id`,
      [vehicleId, current.title_record_id, type, description, priority, assigned?.id ?? null, assigned?.name ?? null, actor.id, actor.name, current.dealership_location_id, nextAction, followUpDate || null],
    );
    await client.query(
      "INSERT INTO title_exception_events (exception_id, event_type, note, actor_id, actor_name) VALUES ($1,'opened',$2,$3,$4)",
      [inserted.rows[0].id, description, actor.id, actor.name],
    );
    return inserted.rows[0].id;
  });
  const needsDocuments = type === "missing_original_title" || type === "missing_documentation" || type === "missing_customer_documentation";
  if (assigned && options.notify !== false) {
    if (needsDocuments) {
      const missingDocuments = `${TITLE_EXCEPTION_TYPES.label(type)}: ${description}`;
      const nextAction = "Obtain the missing documents and upload them to the transaction.";
      await sendTitleEmail({
        key: "missing_documents",
        vehicleId,
        recipientId: assigned.id,
        actorId: actor.id,
        nextAction,
        extraDetails: [
          { label: "Missing documents", value: missingDocuments },
          { label: "Due date", value: "As soon as possible" },
          { label: "Next required action", value: nextAction },
        ],
        extraValues: {
          missing_documents: missingDocuments,
          due_date: "As soon as possible",
          next_action: nextAction,
        },
      });
    } else {
      await sendTitleEmail({
        key: "processing_exception",
        vehicleId,
        recipientId: assigned.id,
        actorId: actor.id,
        nextAction: "Review the exception and record a resolution.",
        extraDetails: [
          { label: "Exception type", value: TITLE_EXCEPTION_TYPES.label(type) },
          { label: "Priority", value: TITLE_EXCEPTION_PRIORITIES.label(priority) },
          { label: "Description", value: description },
          { label: "Opened on", value: emailDateTime(new Date().toISOString()) },
          { label: "Next required action", value: "Review the exception and record a resolution." },
        ],
        extraValues: {
          exception_type: TITLE_EXCEPTION_TYPES.label(type),
          priority: TITLE_EXCEPTION_PRIORITIES.label(priority),
          exception_description: description,
          opened_at: emailDateTime(new Date().toISOString()),
        },
      });
    }
  }
  const bundle = await getTitleOperationsBundle(vehicleId, scope);
  const found = bundle.exceptions.find((exception) => exception.id === id);
  if (!found) throw new ApiError(500, "Exception could not be loaded.");
  return found;
}

export async function resolveTitleException(
  vehicleId: string,
  exceptionId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleException> {
  await assertVehicleOps(vehicleId, scope);
  if (!isUuid(exceptionId)) throw new ApiError(404, "Exception not found.");
  const notes = text(input.resolution_notes || input.notes).slice(0, 2000);
  if (!notes) throw new ApiError(400, "Enter resolution notes.", { resolution_notes: "Resolution notes are required." });
  const existing = await query<{ id: string; status: string; title_record_id: string | null }>(
    "SELECT id, status, title_record_id FROM title_exceptions WHERE id = $1 AND vehicle_id = $2 LIMIT 1",
    [exceptionId, vehicleId],
  );
  if (!existing[0]) throw new ApiError(404, "Exception not found.");
  if (existing[0].status === "resolved") throw new ApiError(409, "This exception is already resolved.");
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE title_exceptions SET status = 'resolved', resolution_notes = $2, resolved_at = now(),
              resolved_by = $3, resolved_by_name = $4, updated_at = now() WHERE id = $1`,
      [exceptionId, notes, actor.id, actor.name],
    );
    await client.query(
      "INSERT INTO title_exception_events (exception_id, event_type, note, actor_id, actor_name) VALUES ($1,'resolved',$2,$3,$4)",
      [exceptionId, notes, actor.id, actor.name],
    );
  });
  const bundle = await getTitleOperationsBundle(vehicleId, scope);
  const found = bundle.exceptions.find((exception) => exception.id === exceptionId);
  if (!found) throw new ApiError(500, "Exception could not be loaded.");
  return found;
}

export async function overrideDocumentRequirement(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleOperationsBundle> {
  const current = await assertVehicleOps(vehicleId, scope);
  const requirementId = optionalText(input.requirement_id);
  if (!requirementId || !isUuid(requirementId)) throw new ApiError(400, "Select a document requirement.");
  const req = await query<{ id: string; state_code: string; transaction_type: string | null }>(
    "SELECT id, state_code, transaction_type FROM title_document_requirements WHERE id = $1 AND active = true LIMIT 1",
    [requirementId],
  );
  if (!req[0]) throw new ApiError(404, "Document requirement not found.");
  const reason = text(input.reason).slice(0, 1000);
  if (!reason) throw new ApiError(400, "Enter a reason for the override.", { reason: "Reason is required." });
  await query(
    `INSERT INTO title_document_overrides (vehicle_id, requirement_id, reason, overridden_by, overridden_by_name)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (vehicle_id, requirement_id) DO UPDATE SET reason = EXCLUDED.reason,
       overridden_by = EXCLUDED.overridden_by, overridden_by_name = EXCLUDED.overridden_by_name, created_at = now()`,
    [current.id, requirementId, reason, actor.id, actor.name],
  );
  return getTitleOperationsBundle(vehicleId, scope);
}

export async function updateSubmissionProof(
  vehicleId: string,
  actor: TitleOpsActor,
  input: Record<string, unknown>,
  scope: LocationScope = { mode: "all" },
): Promise<TitleOperationsBundle> {
  await assertVehicleOps(vehicleId, scope);
  const submissionId = optionalText(input.submission_id);
  if (!submissionId || !isUuid(submissionId)) throw new ApiError(400, "Select a BMV submission.");
  const rows = await query<{ id: string }>(
    "SELECT id FROM title_bmv_submissions WHERE id = $1 AND vehicle_id = $2 LIMIT 1",
    [submissionId, vehicleId],
  );
  if (!rows[0]) throw new ApiError(404, "BMV submission not found.");
  const feesRaw = typeof input.fees_amount === "number" ? String(input.fees_amount) : text(input.fees_amount);
  const fees = feesRaw === "" ? null : Number(feesRaw);
  if (fees !== null && (!Number.isFinite(fees) || fees < 0)) throw new ApiError(400, "Enter valid BMV fees.");
  const confirmation = input.confirmation_number !== undefined ? (optionalText(input.confirmation_number)?.slice(0, 200) ?? null) : undefined;
  const receipt = input.receipt_number !== undefined ? (optionalText(input.receipt_number)?.slice(0, 200) ?? null) : undefined;
  const notes = input.proof_notes !== undefined ? (optionalText(input.proof_notes)?.slice(0, 2000) ?? null) : undefined;
  await query(
    `UPDATE title_bmv_submissions
        SET confirmation_number = CASE WHEN $3::boolean THEN $4 ELSE confirmation_number END,
            receipt_number = CASE WHEN $5::boolean THEN $6 ELSE receipt_number END,
            fees_amount = CASE WHEN $7::boolean THEN $8::numeric ELSE fees_amount END,
            proof_notes = CASE WHEN $9::boolean THEN $10 ELSE proof_notes END,
            proof_updated_at = now(), proof_updated_by = $2, updated_at = now()
      WHERE id = $1`,
    [
      submissionId,
      actor.id,
      confirmation !== undefined,
      confirmation ?? null,
      receipt !== undefined,
      receipt ?? null,
      input.fees_amount !== undefined,
      fees,
      notes !== undefined,
      notes ?? null,
    ],
  );
  return getTitleOperationsBundle(vehicleId, scope);
}

export async function listDocumentRequirements(): Promise<Array<Record<string, unknown>>> {
  return query<Record<string, unknown>>(
    `SELECT id, state_code, transaction_type, vehicle_type, name, description, required, active, display_order, created_at, updated_at
       FROM title_document_requirements ORDER BY state_code ASC, display_order ASC, name ASC`,
  );
}

export async function createDocumentRequirement(
  actor: TitleOpsActor,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!isAdminRole(actor.role)) throw new ApiError(403, "Only administrators can configure document requirements.");
  const state = text(input.state_code).toUpperCase().slice(0, 2);
  if (!state || state.length !== 2) throw new ApiError(400, "Enter a two-letter state code.", { state_code: "State is required." });
  const name = text(input.name).slice(0, 200);
  if (!name) throw new ApiError(400, "Enter a document name.", { name: "Document name is required." });
  const transactionType = optionalText(input.transaction_type);
  if (transactionType && !TITLE_TRANSACTION_CATEGORY_VALUES.includes(transactionType)) {
    throw new ApiError(400, "Select a valid transaction type.");
  }
  const vehicleType = optionalText(input.vehicle_type)?.slice(0, 80) ?? null;
  const description = optionalText(input.description)?.slice(0, 1000) ?? null;
  const required = input.required !== false && input.required !== "false";
  const order = Number.isFinite(Number(input.display_order)) ? Math.trunc(Number(input.display_order)) : 100;
  const rows = await query<Record<string, unknown>>(
    `INSERT INTO title_document_requirements
       (state_code, transaction_type, vehicle_type, name, description, required, active, display_order, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,true,$7,$8)
     RETURNING id, state_code, transaction_type, vehicle_type, name, description, required, active, display_order, created_at, updated_at`,
    [state, transactionType || null, vehicleType, name, description, required, order, actor.id],
  );
  return rows[0];
}

export async function listTitleOperationsSearch(
  params: {
    search?: string;
    processingStatus?: string;
    transactionType?: string;
    physicalLocation?: string;
    assignedEmployeeId?: string;
    dealershipId?: string;
    aging?: string;
    exception?: string;
    missingDocuments?: boolean;
    missingEarnings?: boolean;
    unverifiedLocation?: boolean;
    bmvRejected?: boolean;
    newTitles?: boolean;
    overdueFollowUps?: boolean;
    waitingOn?: string;
    from?: string;
    to?: string;
  },
  scope: LocationScope = { mode: "all" },
): Promise<{ records: Array<Record<string, unknown>>; total: number; settings: AgingSettings }> {
  const settings = await getAgingSettings();
  const values: unknown[] = [];
  const clauses: string[] = ["v.deleted_at IS NULL", "tr.deleted_at IS NULL"];
  const search = (params.search ?? "").trim().slice(0, 120);
  if (search) {
    values.push(`%${search}%`);
    const n = values.length;
    clauses.push(`(
      v.vin ILIKE $${n} OR regexp_replace(v.vin, '[[:space:]-]', '', 'g') ILIKE regexp_replace($${n}, '[[:space:]-]', '', 'g')
      OR concat_ws(' ', v.year, v.make, v.model) ILIKE $${n}
      OR COALESCE(tr.title_number, '') ILIKE $${n}
      OR COALESCE(tr.deal_number, v.deal_number, '') ILIKE $${n}
      OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $${n}
      OR COALESCE(tr.title_holder, '') ILIKE $${n}
      OR COALESCE(tr.assigned_employee_id::text, '') ILIKE $${n}
      OR EXISTS (SELECT 1 FROM title_bmv_submissions s WHERE s.vehicle_id = v.id AND (
           COALESCE(s.receipt_number, '') ILIKE $${n} OR COALESCE(s.confirmation_number, '') ILIKE $${n}
           OR s.id::text ILIKE $${n} OR s.title_transaction_id::text ILIKE $${n}))
      OR EXISTS (SELECT 1 FROM title_transactions t WHERE t.vehicle_id = v.id AND t.deleted_at IS NULL AND (
           COALESCE(t.receipt_number, '') ILIKE $${n} OR COALESCE(t.submission_reference, '') ILIKE $${n} OR t.id::text ILIKE $${n}))
      OR EXISTS (SELECT 1 FROM dealers d JOIN title_transactions t ON t.dealer_id = d.id
                  WHERE t.vehicle_id = v.id AND t.deleted_at IS NULL AND d.name ILIKE $${n})
      OR EXISTS (SELECT 1 FROM users eu WHERE eu.id = tr.assigned_employee_id AND eu.name ILIKE $${n})
    )`);
  }
  const addEq = (column: string, value: string | undefined) => {
    if (!value) return;
    values.push(value);
    clauses.push(`${column} = $${values.length}`);
  };
  addEq("tr.processing_status", params.processingStatus);
  addEq("tr.title_transaction_type", params.transactionType);
  addEq("tr.waiting_on", params.waitingOn);
  if (params.overdueFollowUps) {
    clauses.push("tr.follow_up_date IS NOT NULL AND tr.follow_up_date < CURRENT_DATE AND tr.processing_status NOT IN ('completed','filed_stored')");
  }
  addEq("tr.physical_location", params.physicalLocation);
  if (params.assignedEmployeeId && isUuid(params.assignedEmployeeId)) {
    values.push(params.assignedEmployeeId);
    clauses.push(`tr.assigned_employee_id = $${values.length}`);
  }
  if (params.dealershipId && isUuid(params.dealershipId)) {
    values.push(params.dealershipId);
    clauses.push(`v.dealership_location_id = $${values.length}`);
  }
  if (params.from) {
    values.push(params.from);
    clauses.push(`v.created_at >= $${values.length}::date`);
  }
  if (params.to) {
    values.push(params.to);
    clauses.push(`v.created_at < ($${values.length}::date + interval '1 day')`);
  }
  if (params.unverifiedLocation) clauses.push("(tr.physical_location_verified = false OR NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NULL OR tr.physical_location = 'Unknown / Needs Verification')");
  if (params.bmvRejected) clauses.push("(tr.processing_status = 'bmv_rejected' OR EXISTS (SELECT 1 FROM title_bmv_submissions s WHERE s.vehicle_id = v.id AND s.bmv_status = 'rejected'))");
  if (params.newTitles) clauses.push("v.created_at >= now() - interval '7 days'");
  if (params.exception) clauses.push("EXISTS (SELECT 1 FROM title_exceptions x WHERE x.vehicle_id = v.id AND x.status = 'open')");
  if (params.missingEarnings) clauses.push("EXISTS (SELECT 1 FROM title_bmv_submissions s LEFT JOIN employee_title_earnings e ON e.submission_id = s.id WHERE s.vehicle_id = v.id AND s.status = 'qualifying' AND e.id IS NULL)");
  if (params.missingDocuments) clauses.push(`(
    EXISTS (SELECT 1 FROM title_document_requirements r
             WHERE r.active = true AND (r.state_code = COALESCE(tr.title_state, '') OR r.state_code IN ('ALL','*'))
               AND (r.transaction_type IS NULL OR r.transaction_type = tr.title_transaction_type)
               AND NOT EXISTS (SELECT 1 FROM title_document_overrides o WHERE o.vehicle_id = v.id AND o.requirement_id = r.id)
               AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.deleted_at IS NULL AND a.entity_type = 'vehicle' AND a.entity_id = v.id AND a.original_filename ILIKE '%' || r.name || '%'))
  )`);
  const scopeClause = locationScopeClause("v.dealership_location_id", scope, values.length + 1);
  values.push(...scopeClause.params);
  clauses.push(scopeClause.sql);
  if (params.aging) {
    const days = params.aging === "overdue" ? settings.overdue_days : params.aging === "alert" ? settings.alert_days : params.aging === "warning" ? settings.warning_days : 0;
    if (days > 0) {
      values.push(days);
      clauses.push(`tr.status_entered_at <= now() - ($${values.length}::int || ' days')::interval AND tr.processing_status NOT IN ('completed','filed_stored')`);
    }
  }
  const rows = await query<Record<string, unknown>>(
    `SELECT v.id AS vehicle_id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            v.year, v.make, v.model, v.status, COALESCE(v.deal_number, tr.deal_number) AS deal_number,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
            v.dealership_location_id, COALESCE(l.name, v.dealership_location) AS dealership_location,
            tr.id AS title_record_id, tr.title_status, tr.processing_status, tr.title_transaction_type,
            tr.title_state, tr.title_number, tr.title_holder, tr.title_location,
            tr.assigned_employee_id, u.name AS assigned_employee_name,
            tr.physical_location, tr.physical_custodian, tr.physical_location_verified,
            tr.physical_location_updated_at, tr.status_entered_at, tr.next_required_action,
            tr.action_due_date::text AS action_due_date, tr.waiting_on, tr.waiting_reason,
            tr.follow_up_date::text AS follow_up_date, tr.last_follow_up_at, tr.follow_up_notes,
            tr.status_entered_at::date AS stage_since,
            EXTRACT(EPOCH FROM (now() - tr.status_entered_at)) / 86400 AS days_in_stage_raw,
            (SELECT COUNT(*)::int FROM title_exceptions x WHERE x.vehicle_id = v.id AND x.status = 'open') AS open_exceptions,
            (SELECT COUNT(*)::int FROM attachments a WHERE a.deleted_at IS NULL AND a.entity_type = 'vehicle' AND a.entity_id = v.id) AS attachment_count,
            (SELECT MAX(m.moved_at) FROM title_movements m WHERE m.vehicle_id = v.id) AS last_movement_at,
            latest.bmv_status AS latest_bmv_status, latest.submission_date::text AS latest_submission_date,
            latest.earnings_id AS latest_earnings_id, latest.amount AS latest_earnings_amount,
            latest.earnings_status AS latest_earnings_status, latest.week_start::text AS latest_week_start
       FROM vehicles v
       JOIN title_records tr ON tr.vehicle_id = v.id
       LEFT JOIN customers c ON c.id = v.customer_id
       LEFT JOIN locations l ON l.id = v.dealership_location_id
       LEFT JOIN users u ON u.id = tr.assigned_employee_id
       LEFT JOIN LATERAL (
         SELECT s.bmv_status, s.submission_date, e.id AS earnings_id, e.amount, e.status AS earnings_status, e.week_start
           FROM title_bmv_submissions s LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
          WHERE s.vehicle_id = v.id ORDER BY s.submission_date DESC, s.created_at DESC LIMIT 1
       ) latest ON true
      WHERE ${clauses.join(" AND ")}
      ORDER BY tr.status_entered_at ASC, v.created_at DESC
      LIMIT 500`,
    values,
  );
  const records = rows.map((row) => {
    const days = Math.max(0, Math.floor(Number(row.days_in_stage_raw) || 0));
    const level = days >= settings.overdue_days ? "overdue" : days >= settings.alert_days ? "alert" : days >= settings.warning_days ? "warning" : "ok";
    return {
      ...row,
      days_in_stage: days,
      aging_level: level,
      last_movement_at: iso(row.last_movement_at),
      physical_location_updated_at: iso(row.physical_location_updated_at),
      status_entered_at: iso(row.status_entered_at),
      last_follow_up_at: iso(row.last_follow_up_at),
    };
  });
  return { records, total: records.length, settings };
}

export type TitleEmployeeWorkload = {
  employeeId: string | null;
  employeeName: string;
  openTitles: number;
  overdueFollowUps: number;
  unverifiedCustody: number;
};

/** Active title work grouped by the assigned employee, in the user's location scope. */
export async function getTitleEmployeeWorkload(
  scope: LocationScope = { mode: "all" },
): Promise<TitleEmployeeWorkload[]> {
  const scopeClause = locationScopeClause("v.dealership_location_id", scope, 1);
  const rows = await query<Record<string, unknown>>(
    `SELECT tr.assigned_employee_id::text AS employee_id,
            COALESCE(u.name, 'Unassigned') AS employee_name,
            COUNT(*)::int AS open_titles,
            COUNT(*) FILTER (WHERE tr.follow_up_date IS NOT NULL AND tr.follow_up_date < CURRENT_DATE)::int AS overdue_follow_ups,
            COUNT(*) FILTER (WHERE tr.physical_location_verified = false
                              OR NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NULL
                              OR tr.physical_location = 'Unknown / Needs Verification')::int AS unverified_custody
       FROM title_records tr
       JOIN vehicles v ON v.id = tr.vehicle_id
       LEFT JOIN users u ON u.id = tr.assigned_employee_id
      WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL
        AND tr.processing_status NOT IN ('completed', 'filed_stored')
        AND ${scopeClause.sql}
      GROUP BY tr.assigned_employee_id, u.name
      ORDER BY open_titles DESC, lower(COALESCE(u.name, 'Unassigned')) ASC
      LIMIT 25`,
    scopeClause.params,
  );
  return rows.map((row) => ({
    employeeId: row.employee_id ? String(row.employee_id) : null,
    employeeName: String(row.employee_name || "Unassigned"),
    openTitles: Number(row.open_titles || 0),
    overdueFollowUps: Number(row.overdue_follow_ups || 0),
    unverifiedCustody: Number(row.unverified_custody || 0),
  }));
}

const DASHBOARD_STATUS_GROUPS: Record<string, string[]> = {
  processing: [
    "total_loss_reported", "insurance_claim_opened", "settlement_pending", "settlement_approved",
    "disposition_confirmed", "title_documents_requested", "awaiting_original_title", "title_received",
    "awaiting_documents", "ready_for_processing", "in_progress", "final_disposition_recorded",
  ],
  awaiting_processing: [
    "total_loss_reported", "insurance_claim_opened", "settlement_pending", "settlement_approved",
    "disposition_confirmed", "title_documents_requested", "awaiting_original_title", "title_received",
    "awaiting_documents", "ready_for_processing", "final_disposition_recorded",
  ],
  in_progress: ["in_progress"],
  ready_for_bmv: ["ready_for_bmv"],
  submitted_to_bmv: ["submitted_to_bmv", "bmv_pending", "bmv_approved"],
  awaiting_return: ["awaiting_return", "returned_to_dealership", "ready_for_filing", "filed_stored"],
};

export async function getTitleOperationsDashboard(scope: LocationScope = { mode: "all" }): Promise<{
  settings: AgingSettings;
  cards: Array<{ key: string; label: string; count: number; href: string; tone: string }>;
  exceptions_open: number;
  updated_at: string;
}> {
  const settings = await getAgingSettings();
  const values: unknown[] = [];
  const scopeClause = locationScopeClause("v.dealership_location_id", scope, 1);
  values.push(...scopeClause.params);
  const rows = await query<Record<string, unknown>>(
    `SELECT tr.id, tr.processing_status, tr.status_entered_at, tr.physical_location, tr.physical_location_verified,
            tr.title_state, tr.title_transaction_type, tr.follow_up_date, tr.waiting_on,
            v.id AS vehicle_id, v.created_at AS vehicle_created_at,
            (SELECT COUNT(*)::int FROM title_exceptions x WHERE x.vehicle_id = v.id AND x.status = 'open') AS open_exceptions,
            EXISTS (SELECT 1 FROM title_bmv_submissions s WHERE s.vehicle_id = v.id AND s.bmv_status = 'rejected') AS has_rejected_submission,
            EXISTS (SELECT 1 FROM title_bmv_submissions s LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
                     WHERE s.vehicle_id = v.id AND s.status = 'qualifying' AND e.id IS NULL) AS missing_earning,
            EXISTS (SELECT 1 FROM title_document_requirements r
                     WHERE r.active = true AND r.required = true
                       AND (r.state_code = COALESCE(tr.title_state, '') OR r.state_code IN ('ALL','*'))
                       AND (r.transaction_type IS NULL OR r.transaction_type = tr.title_transaction_type)
                       AND NOT EXISTS (SELECT 1 FROM title_document_overrides o WHERE o.vehicle_id = v.id AND o.requirement_id = r.id)
                       AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.deleted_at IS NULL AND a.entity_type = 'vehicle' AND a.entity_id = v.id AND a.original_filename ILIKE '%' || r.name || '%')
                   ) AS has_configured_missing_doc
       FROM title_records tr JOIN vehicles v ON v.id = tr.vehicle_id
      WHERE tr.deleted_at IS NULL AND v.deleted_at IS NULL AND ${scopeClause.sql}`,
    values,
  );
  const now = Date.now();
  const inStatuses = (status: string, list: string[]) => list.includes(status);
  const unknownLocation = rows.filter((row) => {
    const location = String(row.physical_location ?? "").trim();
    return !location || location === "Unknown / Needs Verification" || row.physical_location_verified === false;
  });
  const overdue = rows.filter((row) => {
    if (["completed", "filed_stored"].includes(String(row.processing_status))) return false;
    const days = (now - new Date(String(row.status_entered_at)).getTime()) / 86_400_000;
    return days >= settings.overdue_days;
  });
  const countByStatus = (keys: string[]) => rows.filter((row) => inStatuses(String(row.processing_status), keys)).length;
  const missingDocuments = rows.filter((row) => row.has_configured_missing_doc === true || row.processing_status === "awaiting_documents").length;
  const rejected = rows.filter((row) => row.processing_status === "bmv_rejected" || row.has_rejected_submission === true).length;
  const missingEarnings = rows.filter((row) => row.missing_earning === true).length;
  const todayIso = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const overdueFollowUps = rows.filter((row) => row.follow_up_date && String(row.follow_up_date).slice(0, 10) < todayIso && !["completed", "filed_stored"].includes(String(row.processing_status))).length;
  const cards = [
    { key: "new", label: "New Titles", count: rows.filter((row) => now - new Date(String(row.vehicle_created_at)).getTime() <= 7 * 86_400_000).length, href: "/vehicles?newTitles=1", tone: "blue" },
    { key: "awaiting_processing", label: "Awaiting Processing", count: countByStatus(DASHBOARD_STATUS_GROUPS.awaiting_processing), href: "/vehicles?processingGroup=awaiting_processing", tone: "yellow" },
    { key: "in_progress", label: "In Progress", count: countByStatus(DASHBOARD_STATUS_GROUPS.in_progress), href: "/vehicles?processingStatus=in_progress", tone: "blue" },
    { key: "ready_for_bmv", label: "Ready for BMV", count: countByStatus(DASHBOARD_STATUS_GROUPS.ready_for_bmv), href: "/vehicles?processingStatus=ready_for_bmv", tone: "purple" },
    { key: "submitted_to_bmv", label: "Submitted to BMV", count: countByStatus(DASHBOARD_STATUS_GROUPS.submitted_to_bmv), href: "/vehicles?processingGroup=submitted_to_bmv", tone: "blue" },
    { key: "awaiting_return", label: "Awaiting Return", count: countByStatus(DASHBOARD_STATUS_GROUPS.awaiting_return), href: "/vehicles?processingGroup=awaiting_return", tone: "yellow" },
    { key: "bmv_rejections", label: "BMV Rejections", count: rejected, href: "/vehicles?bmvRejected=1", tone: "red" },
    { key: "missing_documents", label: "Missing Documents", count: missingDocuments, href: "/vehicles?missingDocuments=1", tone: "yellow" },
    { key: "unknown_location", label: "Unknown Physical Location", count: unknownLocation.length, href: "/vehicles?unverifiedLocation=1", tone: "red" },
    { key: "overdue", label: "Overdue Titles", count: overdue.length, href: "/vehicles?aging=overdue", tone: "red" },
    { key: "missing_earnings", label: "Missing Earnings", count: missingEarnings, href: "/vehicles?missingEarnings=1", tone: "purple" },
    { key: "overdue_followups", label: "Overdue Follow-ups", count: overdueFollowUps, href: "/vehicles?overdueFollowUps=1", tone: "red" },
  ];
  return {
    settings,
    cards,
    exceptions_open: rows.reduce((sum, row) => sum + Number(row.open_exceptions || 0), 0),
    updated_at: new Date().toISOString(),
  };
}

export function approvalOrAdmin(actor: TitleOpsActor): boolean {
  return isAdminRole(actor.role);
}
