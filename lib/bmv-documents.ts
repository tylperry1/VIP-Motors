import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { resolveUploadMime } from "./attachments";
import { deleteStoredDocument, putStoredDocument } from "./blob";
import { listBmvLocations, type BmvLocation } from "./bmv-locations";
import {
  BMV_DOCUMENT_EXTENSIONS,
  BMV_DOCUMENT_MIME_TYPES,
  BMV_WORKFLOW_STATUSES,
  MAX_DOCUMENT_BYTES,
  STATE_CODES,
  US_STATES,
} from "./constants";
import { logCustomerActivity } from "./customer-activity";
import { query, withTransaction } from "./db";
import { attachmentPrefix, displayFilename, sanitizeFilename } from "./document-paths";
import { listDealershipLocations, locationScopeClause, locationScopeMatches, type LocationScope } from "./location-filter";
import { isAdminRole } from "./roles";
import { businessDateIso } from "./timezone";
import { isUuid, normalizeVin, optionalText, text, validDateString, validateVin } from "./validation";

export type BmvActor = { id: string; email?: string | null; role?: string };

export function canManageBmvTemplates(role: string | undefined): boolean {
  return isAdminRole(role ?? "");
}

export function canArchiveBmvWorkflow(role: string | undefined): boolean {
  return isAdminRole(role ?? "");
}

/* ---------------------------------------------------------------- types */

export type BmvState = {
  code: string;
  name: string;
  active: boolean;
  display_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  template_count?: number;
  active_workflow_count?: number;
};

export type BmvTemplateRequirement = {
  id: string;
  template_id: string;
  name: string;
  description: string | null;
  required: boolean;
  instructions: string | null;
  display_order: number;
  created_at: string;
  updated_at: string;
};

export type BmvTemplate = {
  id: string;
  state_code: string;
  state_name?: string;
  name: string;
  transaction_type: string;
  description: string | null;
  instructions: string | null;
  active: boolean;
  archived_at: string | null;
  archived_by: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  requirement_count?: number;
  active_workflow_count?: number;
};

export type BmvTemplateWithRequirements = BmvTemplate & {
  requirements: BmvTemplateRequirement[];
};

export type BmvEmployee = {
  id: string;
  name: string;
  email: string;
  role: string;
};

export type BmvDocument = {
  id: string;
  entity_type: "bmv_requirement" | "bmv_library_form";
  entity_id: string;
  original_filename: string;
  storage_path: string;
  category: string;
  mime_type: string;
  file_size: number;
  uploaded_by: string | null;
  uploaded_by_name?: string | null;
  created_at: string;
  vehicle_id?: string | null;
  document_type?: string | null;
};

export type BmvRequirementNote = {
  id: string;
  workflow_requirement_id: string;
  note: string;
  created_by: string | null;
  created_by_name?: string | null;
  created_at: string;
};

export type BmvWorkflowNote = {
  id: string;
  workflow_id: string;
  note: string;
  created_by: string | null;
  created_by_name?: string | null;
  created_at: string;
};

export type BmvWorkflowActivity = {
  id: string;
  workflow_id: string;
  activity_type: string;
  description: string;
  actor_id: string | null;
  actor_name?: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export type BmvWorkflow = {
  id: string;
  workflow_number: string;
  template_id: string | null;
  template_name: string;
  state_code: string;
  state_name?: string;
  transaction_type: string;
  template_description: string | null;
  template_instructions: string | null;
  vehicle_id: string | null;
  vin: string | null;
  vehicle_year: number | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_number?: string | null;
  deal_id: string | null;
  deal_number: string | null;
  dealership_location_id: string | null;
  dealership_location: string | null;
  assigned_user_id: string | null;
  assigned_user_name?: string | null;
  start_date: string;
  status: string;
  bmv_location_id: string | null;
  bmv_location_name?: string | null;
  bmv_location_city?: string | null;
  bmv_location_state?: string | null;
  bmv_location_street_address?: string | null;
  bmv_location_zip?: string | null;
  bmv_location_phone?: string | null;
  submission_date: string | null;
  receipt_number: string | null;
  tracking_number: string | null;
  return_date: string | null;
  final_notes: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  archived_at: string | null;
  archived_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type BmvWorkflowListItem = BmvWorkflow & {
  required_total: number;
  required_completed: number;
  optional_total: number;
  optional_completed: number;
  document_count: number;
};

export type BmvWorkflowRequirement = {
  id: string;
  workflow_id: string;
  template_requirement_id: string | null;
  name: string;
  description: string | null;
  required: boolean;
  instructions: string | null;
  display_order: number;
  not_applicable: boolean;
  not_applicable_reason: string | null;
  not_applicable_by: string | null;
  not_applicable_by_name?: string | null;
  not_applicable_at: string | null;
  created_at: string;
  updated_at: string;
  documents: BmvDocument[];
  notes: BmvRequirementNote[];
  completed: boolean;
};

export type BmvProgress = {
  required_total: number;
  required_completed: number;
  optional_total: number;
  optional_completed: number;
  percent: number;
};

export type BmvWorkflowDetail = {
  workflow: BmvWorkflow;
  requirements: BmvWorkflowRequirement[];
  workflow_notes: BmvWorkflowNote[];
  activities: BmvWorkflowActivity[];
  progress: BmvProgress;
  bmv_locations: BmvLocation[];
};

export type BmvLibraryForm = {
  id: string;
  name: string;
  state_code: string;
  state_name?: string;
  document_type: string;
  workflow_type: string | null;
  description: string | null;
  notes: string | null;
  current_attachment_id: string | null;
  current_filename?: string | null;
  current_mime_type?: string | null;
  current_file_size?: number | null;
  active: boolean;
  archived_at: string | null;
  archived_by: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  template_ids?: string[];
  template_names?: string[];
  version_count?: number;
};

export type BmvLibraryFormDetail = BmvLibraryForm & {
  attachments: BmvDocument[];
  template_ids: string[];
};

export type BmvWorkflowFilters = {
  state?: string;
  transactionType?: string;
  status?: string;
  dealershipLocationId?: string;
  bmvLocationId?: string;
  customer?: string;
  vin?: string;
  dealNumber?: string;
  assignedUserId?: string;
  dateFrom?: string;
  dateTo?: string;
  locationScope?: LocationScope;
  activeOnly?: boolean;
  includeArchived?: boolean;
  page?: number;
  pageSize?: number;
};

export type BmvLibraryFilters = {
  state?: string;
  documentType?: string;
  workflowType?: string;
  search?: string;
  includeArchived?: boolean;
};

export type BmvDashboardData = {
  counts: {
    active: number;
    missing_documents: number;
    ready_for_submission: number;
    submitted: number;
    completed: number;
  };
  states: BmvState[];
  selected_state: string | null;
  state_templates: BmvTemplate[];
  state_workflows: BmvWorkflowListItem[];
  recent_activity: (BmvWorkflowActivity & {
    workflow_number: string;
    workflow_name: string;
    state_code: string;
    workflow_status: string;
  })[];
};

/* ---------------------------------------------------------------- shared SQL */

const PROGRESS_COLUMNS = `
  (SELECT COUNT(*)::int FROM bmv_workflow_requirements r
    WHERE r.workflow_id = w.id AND r.required) AS required_total,
  (SELECT COUNT(*)::int FROM bmv_workflow_requirements r
    WHERE r.workflow_id = w.id AND r.required
      AND (r.not_applicable OR EXISTS (
        SELECT 1 FROM attachments a
         WHERE a.entity_type = 'bmv_requirement' AND a.entity_id = r.id AND a.deleted_at IS NULL
      ))) AS required_completed,
  (SELECT COUNT(*)::int FROM bmv_workflow_requirements r
    WHERE r.workflow_id = w.id AND NOT r.required) AS optional_total,
  (SELECT COUNT(*)::int FROM bmv_workflow_requirements r
    WHERE r.workflow_id = w.id AND NOT r.required
      AND (r.not_applicable OR EXISTS (
        SELECT 1 FROM attachments a
         WHERE a.entity_type = 'bmv_requirement' AND a.entity_id = r.id AND a.deleted_at IS NULL
      ))) AS optional_completed,
  (SELECT COUNT(*)::int FROM attachments a
    JOIN bmv_workflow_requirements r ON r.id = a.entity_id
    WHERE a.entity_type = 'bmv_requirement' AND r.workflow_id = w.id AND a.deleted_at IS NULL) AS document_count
`;

const WORKFLOW_SELECT = `
  SELECT w.*,
         s.name AS state_name,
         u.name AS assigned_user_name,
         COALESCE(w.bmv_location_name_snapshot, b.name) AS bmv_location_name,
         COALESCE(w.bmv_location_city_snapshot, b.city) AS bmv_location_city,
         COALESCE(w.bmv_location_state_snapshot, b.state) AS bmv_location_state,
         COALESCE(w.bmv_location_street_address_snapshot, b.street_address) AS bmv_location_street_address,
         COALESCE(w.bmv_location_zip_snapshot, b.zip) AS bmv_location_zip,
         COALESCE(w.bmv_location_phone_snapshot, b.phone) AS bmv_location_phone,
         c.customer_number AS customer_number,
         ${PROGRESS_COLUMNS}
    FROM bmv_workflows w
    JOIN bmv_states s ON s.code = w.state_code
    LEFT JOIN users u ON u.id = w.assigned_user_id
    LEFT JOIN bmv_locations b ON b.id = w.bmv_location_id
    LEFT JOIN customers c ON c.id = w.customer_id
`;

function progressFromCounts(input: {
  required_total: number;
  required_completed: number;
  optional_total: number;
  optional_completed: number;
}): BmvProgress {
  const requiredTotal = Number(input.required_total ?? 0);
  const requiredCompleted = Number(input.required_completed ?? 0);
  const optionalTotal = Number(input.optional_total ?? 0);
  const optionalCompleted = Number(input.optional_completed ?? 0);
  return {
    required_total: requiredTotal,
    required_completed: requiredCompleted,
    optional_total: optionalTotal,
    optional_completed: optionalCompleted,
    percent: requiredTotal === 0 ? 100 : Math.round((requiredCompleted / requiredTotal) * 100),
  };
}

function progressFromRequirements(requirements: { required: boolean; not_applicable: boolean; documents: unknown[] }[]): BmvProgress {
  const required = requirements.filter((item) => item.required);
  const optional = requirements.filter((item) => !item.required);
  const complete = (item: { not_applicable: boolean; documents: unknown[] }) =>
    item.not_applicable || item.documents.length > 0;
  return progressFromCounts({
    required_total: required.length,
    required_completed: required.filter(complete).length,
    optional_total: optional.length,
    optional_completed: optional.filter(complete).length,
  });
}

async function logBmvActivity(
  client: PoolClient,
  input: {
    workflowId: string;
    actorId: string | null;
    activityType: string;
    description: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO bmv_workflow_activities (workflow_id, activity_type, description, actor_id, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      input.workflowId,
      input.activityType,
      input.description,
      input.actorId,
      input.metadata ? JSON.stringify(input.metadata) : null,
    ],
  );
  await client.query("UPDATE bmv_workflows SET updated_at = now() WHERE id = $1", [input.workflowId]);
}

function assertTemplateAdmin(actor: BmvActor): void {
  if (!canManageBmvTemplates(actor.role)) {
    throw new ApiError(403, "Administrator access is required to manage BMV workflow templates.");
  }
}

function assertArchiveAdmin(actor: BmvActor): void {
  if (!canArchiveBmvWorkflow(actor.role)) {
    throw new ApiError(403, "Administrator access is required to archive BMV workflows.");
  }
}

/* ---------------------------------------------------------------- states */

export async function listBmvStates(options: { includeInactive?: boolean } = {}): Promise<BmvState[]> {
  return query<BmvState>(
    `SELECT s.*,
            (SELECT COUNT(*)::int FROM bmv_workflow_templates t
              WHERE t.state_code = s.code AND t.archived_at IS NULL) AS template_count,
            (SELECT COUNT(*)::int FROM bmv_workflows w
              WHERE w.state_code = s.code AND w.archived_at IS NULL AND w.status <> 'completed') AS active_workflow_count
       FROM bmv_states s
      WHERE ($1 = true OR s.active = true)
      ORDER BY s.display_order ASC, s.name ASC`,
    [options.includeInactive === true],
  );
}

export async function addBmvState(rawCode: string, actor: BmvActor): Promise<BmvState> {
  assertTemplateAdmin(actor);
  const code = text(rawCode).toUpperCase();
  const state = US_STATES.find((entry) => entry.code === code);
  if (!state) {
    throw new ApiError(400, "Select a valid US state.", { code: "Select a valid US state." });
  }
  const existing = await query<BmvState>("SELECT * FROM bmv_states WHERE code = $1 LIMIT 1", [code]);
  if (existing[0]) {
    if (existing[0].active) {
      throw new ApiError(409, `${state.name} is already in the State Directory.`);
    }
    const rows = await query<BmvState>("UPDATE bmv_states SET active = true WHERE code = $1 RETURNING *", [code]);
    await recordAuditEvent({
      event_type: "bmv.state.activated",
      actorId: actor.id,
      actorEmail: actor.email ?? null,
      details: { code, name: state.name },
    });
    return rows[0];
  }
  const maxRows = await query<{ max: number }>("SELECT COALESCE(MAX(display_order), 0)::int AS max FROM bmv_states");
  const rows = await query<BmvState>(
    `INSERT INTO bmv_states (code, name, active, display_order, created_by)
     VALUES ($1, $2, true, $3, $4)
     RETURNING *`,
    [code, state.name, (maxRows[0]?.max ?? 0) + 1, actor.id],
  );
  await recordAuditEvent({
    event_type: "bmv.state.created",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { code, name: state.name },
  });
  return rows[0];
}

export async function setBmvStateActive(code: string, active: boolean, actor: BmvActor): Promise<BmvState> {
  assertTemplateAdmin(actor);
  const normalized = text(code).toUpperCase();
  if (!STATE_CODES.includes(normalized)) throw new ApiError(404, "State not found.");
  const rows = await query<BmvState>(
    "UPDATE bmv_states SET active = $2 WHERE code = $1 RETURNING *",
    [normalized, active],
  );
  if (!rows[0]) throw new ApiError(404, "State not found.");
  await recordAuditEvent({
    event_type: active ? "bmv.state.activated" : "bmv.state.deactivated",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { code: normalized },
  });
  return rows[0];
}

/* ---------------------------------------------------------------- templates */

export async function listBmvTemplates(
  options: { state?: string; active?: boolean | null; includeArchived?: boolean } = {},
): Promise<BmvTemplate[]> {
  const state = text(options.state).toUpperCase();
  const activeFilter = options.active === true ? true : options.active === false ? false : null;
  return query<BmvTemplate>(
    `SELECT t.*, s.name AS state_name,
            (SELECT COUNT(*)::int FROM bmv_template_requirements r
              WHERE r.template_id = t.id AND r.deleted_at IS NULL) AS requirement_count,
            (SELECT COUNT(*)::int FROM bmv_workflows w
              WHERE w.template_id = t.id AND w.archived_at IS NULL AND w.status <> 'completed') AS active_workflow_count
       FROM bmv_workflow_templates t
       JOIN bmv_states s ON s.code = t.state_code
      WHERE ($1 = '' OR t.state_code = $1)
        AND ($2::boolean IS NULL OR t.active = $2)
        AND ($3 = true OR t.archived_at IS NULL)
      ORDER BY s.display_order ASC, lower(t.name) ASC`,
    [state, activeFilter, options.includeArchived === true],
  );
}

export async function getBmvTemplate(id: string): Promise<BmvTemplateWithRequirements | null> {
  if (!isUuid(id)) return null;
  const rows = await query<BmvTemplate>(
    `SELECT t.*, s.name AS state_name
       FROM bmv_workflow_templates t
       JOIN bmv_states s ON s.code = t.state_code
      WHERE t.id = $1 AND t.archived_at IS NULL
      LIMIT 1`,
    [id],
  );
  if (!rows[0]) return null;
  const requirements = await query<BmvTemplateRequirement>(
    `SELECT * FROM bmv_template_requirements
      WHERE template_id = $1 AND deleted_at IS NULL
      ORDER BY display_order ASC, created_at ASC`,
    [id],
  );
  return { ...rows[0], requirements };
}

export type BmvTemplateRequirementInput = {
  id?: string | null;
  name: string;
  description: string | null;
  required: boolean;
  instructions: string | null;
  display_order: number;
};

export type BmvTemplateValues = {
  state_code: string;
  name: string;
  transaction_type: string;
  description: string | null;
  instructions: string | null;
  active: boolean;
  requirements: BmvTemplateRequirementInput[];
};

export function validateBmvTemplateInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: BmvTemplateValues;
} {
  const errors: Record<string, string> = {};
  const state_code = text(body.state_code).toUpperCase();
  if (!state_code) errors.state_code = "Select a state.";
  else if (!STATE_CODES.includes(state_code)) errors.state_code = "Select a valid US state.";

  const name = text(body.name);
  if (!name) errors.name = "Workflow name is required.";
  else if (name.length > 200) errors.name = "Workflow name must be 200 characters or fewer.";

  const transaction_type = text(body.transaction_type);
  if (!transaction_type) errors.transaction_type = "Transaction type is required.";
  else if (transaction_type.length > 120) errors.transaction_type = "Transaction type must be 120 characters or fewer.";

  const description = optionalText(body.description);
  if (description && description.length > 5000) errors.description = "Description must be 5000 characters or fewer.";
  const instructions = optionalText(body.instructions);
  if (instructions && instructions.length > 5000) errors.instructions = "Instructions must be 5000 characters or fewer.";

  let active = true;
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") errors.active = "Active must be true or false.";
    else active = body.active;
  }

  const rawRequirements = body.requirements;
  const requirements: BmvTemplateRequirementInput[] = [];
  if (!Array.isArray(rawRequirements) || rawRequirements.length === 0) {
    errors.requirements = "Add at least one document requirement.";
  } else if (rawRequirements.length > 500) {
    errors.requirements = "A template can have 500 requirements or fewer.";
  } else {
    rawRequirements.forEach((raw, index) => {
      const item = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
      const reqName = text(item.name);
      if (!reqName) errors[`requirements.${index}.name`] = "Document name is required.";
      else if (reqName.length > 200) errors[`requirements.${index}.name`] = "Document name must be 200 characters or fewer.";
      const reqDescription = optionalText(item.description);
      if (reqDescription && reqDescription.length > 2000) {
        errors[`requirements.${index}.description`] = "Description must be 2000 characters or fewer.";
      }
      const reqInstructions = optionalText(item.instructions);
      if (reqInstructions && reqInstructions.length > 2000) {
        errors[`requirements.${index}.instructions`] = "Instructions must be 2000 characters or fewer.";
      }
      let required = true;
      if (item.required !== undefined) {
        if (typeof item.required !== "boolean") errors[`requirements.${index}.required`] = "Required must be true or false.";
        else required = item.required;
      }
      const orderNumber = Number(item.display_order ?? index + 1);
      if (!Number.isFinite(orderNumber) || orderNumber < 0) {
        errors[`requirements.${index}.display_order`] = "Display order must be zero or greater.";
      }
      const id = optionalText(item.id);
      if (id && !isUuid(id)) errors[`requirements.${index}.id`] = "Invalid requirement id.";
      requirements.push({
        id,
        name: reqName,
        description: reqDescription,
        required,
        instructions: reqInstructions,
        display_order: Number.isFinite(orderNumber) ? Math.floor(orderNumber) : index + 1,
      });
    });
    requirements.sort((a, b) => a.display_order - b.display_order);
    requirements.forEach((item, index) => {
      item.display_order = index + 1;
    });
  }

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: { state_code, name, transaction_type, description, instructions, active, requirements },
  };
}

async function assertStateExists(client: PoolClient, stateCode: string, requireActive = true): Promise<{ code: string; name: string }> {
  const rows = await client.query<{ code: string; name: string; active: boolean }>(
    "SELECT code, name, active FROM bmv_states WHERE code = $1 LIMIT 1",
    [stateCode],
  );
  const state = rows.rows[0];
  if (!state) {
    throw new ApiError(400, "Select a state from the State Directory.", { state_code: "State not found." });
  }
  if (requireActive && !state.active) {
    throw new ApiError(400, "This state is inactive. Activate it before using it.", {
      state_code: "Select an active state.",
    });
  }
  return state;
}

export async function createBmvTemplate(values: BmvTemplateValues, actor: BmvActor): Promise<BmvTemplateWithRequirements> {
  assertTemplateAdmin(actor);
  try {
    const id = await withTransaction(async (client) => {
      await assertStateExists(client, values.state_code);
      const duplicate = await client.query<{ id: string }>(
        `SELECT id FROM bmv_workflow_templates
          WHERE state_code = $1 AND lower(name) = lower($2) AND archived_at IS NULL
          LIMIT 1`,
        [values.state_code, values.name],
      );
      if (duplicate.rows[0]) {
        throw new ApiError(409, "A workflow template with this name already exists in this state.", {
          name: "This template name already exists in this state.",
        });
      }
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO bmv_workflow_templates
           (state_code, name, transaction_type, description, instructions, active, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
         RETURNING id`,
        [
          values.state_code,
          values.name,
          values.transaction_type,
          values.description,
          values.instructions,
          values.active,
          actor.id,
        ],
      );
      const templateId = inserted.rows[0].id;
      for (const requirement of values.requirements) {
        await client.query(
          `INSERT INTO bmv_template_requirements
             (template_id, name, description, required, instructions, display_order)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            templateId,
            requirement.name,
            requirement.description,
            requirement.required,
            requirement.instructions,
            requirement.display_order,
          ],
        );
      }
      return templateId;
    });
    await recordAuditEvent({
      event_type: "bmv.template.created",
      actorId: actor.id,
      actorEmail: actor.email ?? null,
      details: { templateId: id, stateCode: values.state_code, name: values.name, requirementCount: values.requirements.length },
    });
    const template = await getBmvTemplate(id);
    if (!template) throw new ApiError(500, "Unable to load the new workflow template.");
    return template;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "A workflow template with this name already exists in this state.", {
        name: "This template name already exists in this state.",
      });
    }
    throw error;
  }
}

export async function updateBmvTemplate(
  id: string,
  values: BmvTemplateValues,
  actor: BmvActor,
): Promise<BmvTemplateWithRequirements> {
  assertTemplateAdmin(actor);
  if (!isUuid(id)) throw new ApiError(404, "Workflow template not found.");
  try {
    await withTransaction(async (client) => {
      const existingRows = await client.query<{ id: string; state_code: string; name: string }>(
        "SELECT id, state_code, name FROM bmv_workflow_templates WHERE id = $1 AND archived_at IS NULL FOR UPDATE",
        [id],
      );
      if (!existingRows.rows[0]) throw new ApiError(404, "Workflow template not found.");
      await assertStateExists(client, values.state_code);
      const duplicate = await client.query<{ id: string }>(
        `SELECT id FROM bmv_workflow_templates
          WHERE state_code = $1 AND lower(name) = lower($2) AND id <> $3 AND archived_at IS NULL
          LIMIT 1`,
        [values.state_code, values.name, id],
      );
      if (duplicate.rows[0]) {
        throw new ApiError(409, "A workflow template with this name already exists in this state.", {
          name: "This template name already exists in this state.",
        });
      }
      await client.query(
        `UPDATE bmv_workflow_templates
            SET state_code = $2, name = $3, transaction_type = $4, description = $5,
                instructions = $6, active = $7, updated_by = $8
          WHERE id = $1`,
        [
          id,
          values.state_code,
          values.name,
          values.transaction_type,
          values.description,
          values.instructions,
          values.active,
          actor.id,
        ],
      );

      const existingRequirements = await client.query<{ id: string }>(
        "SELECT id FROM bmv_template_requirements WHERE template_id = $1 AND deleted_at IS NULL",
        [id],
      );
      const existingIds = new Set(existingRequirements.rows.map((row) => row.id));
      const keptIds = new Set<string>();
      for (const requirement of values.requirements) {
        if (requirement.id && existingIds.has(requirement.id)) {
          await client.query(
            `UPDATE bmv_template_requirements
                SET name = $3, description = $4, required = $5, instructions = $6, display_order = $7
              WHERE id = $1 AND template_id = $2`,
            [
              requirement.id,
              id,
              requirement.name,
              requirement.description,
              requirement.required,
              requirement.instructions,
              requirement.display_order,
            ],
          );
          keptIds.add(requirement.id);
        } else {
          await client.query(
            `INSERT INTO bmv_template_requirements
               (template_id, name, description, required, instructions, display_order)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              id,
              requirement.name,
              requirement.description,
              requirement.required,
              requirement.instructions,
              requirement.display_order,
            ],
          );
        }
      }
      const removedIds = Array.from(existingIds).filter((requirementId) => !keptIds.has(requirementId));
      if (removedIds.length > 0) {
        await client.query(
          `UPDATE bmv_template_requirements
              SET deleted_at = now(), deleted_by = $2
            WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
          [removedIds, actor.id],
        );
      }
    });
    await recordAuditEvent({
      event_type: "bmv.template.updated",
      actorId: actor.id,
      actorEmail: actor.email ?? null,
      details: { templateId: id, stateCode: values.state_code, name: values.name, active: values.active },
    });
    const template = await getBmvTemplate(id);
    if (!template) throw new ApiError(404, "Workflow template not found.");
    return template;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "A workflow template with this name already exists in this state.", {
        name: "This template name already exists in this state.",
      });
    }
    throw error;
  }
}

export async function setBmvTemplateActive(id: string, active: boolean, actor: BmvActor): Promise<BmvTemplateWithRequirements> {
  assertTemplateAdmin(actor);
  if (!isUuid(id)) throw new ApiError(404, "Workflow template not found.");
  const rows = await query<{ id: string }>(
    `UPDATE bmv_workflow_templates
        SET active = $2, updated_by = $3
      WHERE id = $1 AND archived_at IS NULL
      RETURNING id`,
    [id, active, actor.id],
  );
  if (!rows[0]) throw new ApiError(404, "Workflow template not found.");
  await recordAuditEvent({
    event_type: active ? "bmv.template.activated" : "bmv.template.deactivated",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { templateId: id },
  });
  const template = await getBmvTemplate(id);
  if (!template) throw new ApiError(404, "Workflow template not found.");
  return template;
}

export async function duplicateBmvTemplate(id: string, actor: BmvActor): Promise<BmvTemplateWithRequirements> {
  assertTemplateAdmin(actor);
  if (!isUuid(id)) throw new ApiError(404, "Workflow template not found.");
  const newId = await withTransaction(async (client) => {
    const sourceRows = await client.query<BmvTemplate>(
      "SELECT * FROM bmv_workflow_templates WHERE id = $1 AND archived_at IS NULL FOR SHARE",
      [id],
    );
    const source = sourceRows.rows[0];
    if (!source) throw new ApiError(404, "Workflow template not found.");
    const requirements = await client.query<BmvTemplateRequirement>(
      `SELECT * FROM bmv_template_requirements
        WHERE template_id = $1 AND deleted_at IS NULL
        ORDER BY display_order ASC, created_at ASC`,
      [id],
    );
    let copyName = `${source.name} (Copy)`;
    let counter = 2;
    while (true) {
      const duplicate = await client.query<{ id: string }>(
        `SELECT id FROM bmv_workflow_templates
          WHERE state_code = $1 AND lower(name) = lower($2) AND archived_at IS NULL
          LIMIT 1`,
        [source.state_code, copyName],
      );
      if (!duplicate.rows[0]) break;
      copyName = `${source.name} (Copy ${counter})`;
      counter += 1;
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO bmv_workflow_templates
         (state_code, name, transaction_type, description, instructions, active, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
       RETURNING id`,
      [
        source.state_code,
        copyName,
        source.transaction_type,
        source.description,
        source.instructions,
        source.active,
        actor.id,
      ],
    );
    const templateId = inserted.rows[0].id;
    for (const requirement of requirements.rows) {
      await client.query(
        `INSERT INTO bmv_template_requirements
           (template_id, name, description, required, instructions, display_order)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          templateId,
          requirement.name,
          requirement.description,
          requirement.required,
          requirement.instructions,
          requirement.display_order,
        ],
      );
    }
    return templateId;
  });
  await recordAuditEvent({
    event_type: "bmv.template.duplicated",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { sourceTemplateId: id, templateId: newId },
  });
  const template = await getBmvTemplate(newId);
  if (!template) throw new ApiError(500, "Unable to load the duplicated workflow template.");
  return template;
}

/* ---------------------------------------------------------------- options */

export async function listBmvEmployees(): Promise<BmvEmployee[]> {
  return query<BmvEmployee>(
    "SELECT id, name, email, role FROM users WHERE is_active = true ORDER BY lower(name) ASC",
  );
}

export async function getBmvOptions(): Promise<{
  states: BmvState[];
  templates: BmvTemplate[];
  employees: BmvEmployee[];
  dealershipLocations: { id: string; name: string }[];
  bmvLocations: BmvLocation[];
}> {
  const [states, templates, employees, dealershipLocations, bmvLocations] = await Promise.all([
    listBmvStates(),
    listBmvTemplates({ active: true }),
    listBmvEmployees(),
    listDealershipLocations(),
    listBmvLocations(),
  ]);
  return { states, templates, employees, dealershipLocations, bmvLocations };
}

/* ---------------------------------------------------------------- workflows */

type VehicleRow = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  customer_id: string | null;
  deal_id: string | null;
  deal_number: string | null;
  dealership_location_id: string | null;
  dealership_location: string;
};

type CustomerRow = {
  id: string;
  customer_number: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  dealership_location_id: string | null;
  dealership_location: string | null;
  archived_at: string | null;
};

type DealRow = {
  id: string;
  deal_number: string;
  customer_id: string | null;
  vehicle_id: string | null;
  location_id: string | null;
  dealership_location: string | null;
};

async function loadVehicleRow(client: PoolClient, id: string): Promise<VehicleRow | null> {
  if (!isUuid(id)) return null;
  const rows = await client.query<VehicleRow>(
    `SELECT id, vin, year, make, model, customer_id, deal_id, deal_number,
            dealership_location_id, dealership_location
       FROM vehicles
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1`,
    [id],
  );
  return rows.rows[0] ?? null;
}

async function loadCustomerRow(client: PoolClient, id: string): Promise<CustomerRow | null> {
  if (!isUuid(id)) return null;
  const rows = await client.query<CustomerRow>(
    `SELECT id, customer_number, first_name, last_name, phone,
            dealership_location_id, dealership_location, archived_at
       FROM customers
      WHERE id = $1
      LIMIT 1`,
    [id],
  );
  return rows.rows[0] ?? null;
}

async function loadDealRow(client: PoolClient, id: string): Promise<DealRow | null> {
  if (!isUuid(id)) return null;
  const rows = await client.query<DealRow>(
    "SELECT id, deal_number, customer_id, vehicle_id, location_id, dealership_location FROM deals WHERE id = $1 LIMIT 1",
    [id],
  );
  return rows.rows[0] ?? null;
}

function customerDisplayName(customer: CustomerRow | null): string | null {
  if (!customer) return null;
  const name = `${customer.first_name ?? ""} ${customer.last_name ?? ""}`.trim();
  return name || customer.customer_number;
}

export type BmvWorkflowInput = {
  state_code: string;
  template_id: string;
  vehicle_id: string | null;
  vin: string | null;
  customer_id: string | null;
  deal_id: string | null;
  deal_number: string | null;
  dealership_location_id: string | null;
  assigned_user_id: string | null;
  start_date: string | null;
  bmv_location_id: string | null;
};

export function validateBmvWorkflowInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: BmvWorkflowInput;
} {
  const errors: Record<string, string> = {};
  const state_code = text(body.state_code).toUpperCase();
  if (!state_code) errors.state_code = "Select a state.";
  else if (!STATE_CODES.includes(state_code)) errors.state_code = "Select a valid US state.";

  const template_id = text(body.template_id);
  if (!template_id) errors.template_id = "Select a workflow template.";
  else if (!isUuid(template_id)) errors.template_id = "Select a valid workflow template.";

  const vehicle_id = optionalText(body.vehicle_id);
  if (vehicle_id && !isUuid(vehicle_id)) errors.vehicle_id = "Select a valid vehicle.";

  const rawVin = text(body.vin);
  let vin: string | null = null;
  if (rawVin) {
    const vinProblem = validateVin(rawVin, false);
    if (vinProblem) errors.vin = vinProblem;
    else vin = normalizeVin(rawVin);
  }

  const customer_id = optionalText(body.customer_id);
  if (customer_id && !isUuid(customer_id)) errors.customer_id = "Select a valid customer.";

  const deal_id = optionalText(body.deal_id);
  if (deal_id && !isUuid(deal_id)) errors.deal_id = "Select a valid deal.";

  const deal_number = optionalText(body.deal_number);
  if (deal_number && deal_number.length > 60) errors.deal_number = "Deal number must be 60 characters or fewer.";

  const dealership_location_id = optionalText(body.dealership_location_id);
  if (dealership_location_id && !isUuid(dealership_location_id)) {
    errors.dealership_location_id = "Select a valid dealership location.";
  }

  const bmv_location_id = optionalText(body.bmv_location_id);
  if (bmv_location_id && !isUuid(bmv_location_id)) {
    errors.bmv_location_id = "Select a valid BMV location.";
  }

  const assigned_user_id = optionalText(body.assigned_user_id);
  if (assigned_user_id && !isUuid(assigned_user_id)) errors.assigned_user_id = "Select a valid employee.";

  const rawStartDate = text(body.start_date);
  let start_date: string | null = null;
  if (rawStartDate) {
    if (!validDateString(rawStartDate)) errors.start_date = "Enter a valid start date (YYYY-MM-DD).";
    else start_date = rawStartDate;
  }

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      state_code,
      template_id,
      vehicle_id,
      vin,
      customer_id,
      deal_id,
      deal_number,
      dealership_location_id,
      assigned_user_id,
      start_date,
      bmv_location_id,
    },
  };
}

export async function createBmvWorkflow(
  values: BmvWorkflowInput,
  actor: BmvActor,
  locationScope?: LocationScope,
): Promise<{ id: string; workflow_number: string }> {
  const outcome = await withTransaction(async (client) => {
    const templateRows = await client.query<{
      id: string;
      state_code: string;
      name: string;
      transaction_type: string;
      description: string | null;
      instructions: string | null;
      active: boolean;
      state_name: string;
      state_active: boolean;
    }>(
      `SELECT t.id, t.state_code, t.name, t.transaction_type, t.description, t.instructions, t.active,
              s.name AS state_name, s.active AS state_active
         FROM bmv_workflow_templates t
         JOIN bmv_states s ON s.code = t.state_code
        WHERE t.id = $1 AND t.archived_at IS NULL
        FOR SHARE OF t`,
      [values.template_id],
    );
    const template = templateRows.rows[0];
    if (!template) {
      throw new ApiError(400, "Select a valid workflow template.", { template_id: "Workflow template not found." });
    }
    if (template.state_code !== values.state_code) {
      throw new ApiError(400, "The selected template does not belong to the selected state.", {
        template_id: "Select a template for the selected state.",
      });
    }
    if (!template.active) {
      throw new ApiError(400, "This workflow template is inactive.", {
        template_id: "Select an active workflow template.",
      });
    }
    if (!template.state_active) {
      throw new ApiError(400, "This state is inactive.", { state_code: "Select an active state." });
    }

    const templateRequirements = await client.query<BmvTemplateRequirement>(
      `SELECT * FROM bmv_template_requirements
        WHERE template_id = $1 AND deleted_at IS NULL
        ORDER BY display_order ASC, created_at ASC`,
      [template.id],
    );
    if (templateRequirements.rows.length === 0) {
      throw new ApiError(400, "This workflow template has no document requirements. Add requirements before starting a workflow.", {
        template_id: "Add document requirements to this template first.",
      });
    }

    let vehicle: VehicleRow | null = null;
    if (values.vehicle_id) {
      vehicle = await loadVehicleRow(client, values.vehicle_id);
      if (!vehicle) {
        throw new ApiError(400, "Selected vehicle was not found.", { vehicle_id: "Vehicle not found." });
      }
    } else if (values.vin) {
      const rows = await client.query<VehicleRow>(
        `SELECT id, vin, year, make, model, customer_id, deal_id, deal_number,
                dealership_location_id, dealership_location
           FROM vehicles
          WHERE upper(vin) = upper($1) AND deleted_at IS NULL
          LIMIT 1`,
        [values.vin],
      );
      vehicle = rows.rows[0] ?? null;
    }

    let deal: DealRow | null = null;
    if (values.deal_id) {
      deal = await loadDealRow(client, values.deal_id);
      if (!deal) throw new ApiError(400, "Selected deal was not found.", { deal_id: "Deal not found." });
    }
    if (!vehicle && deal?.vehicle_id) {
      vehicle = await loadVehicleRow(client, deal.vehicle_id);
    }

    let customer: CustomerRow | null = null;
    const requestedCustomerId = values.customer_id || vehicle?.customer_id || deal?.customer_id || null;
    if (requestedCustomerId) {
      customer = await loadCustomerRow(client, requestedCustomerId);
      if (!customer) {
        throw new ApiError(400, "Selected customer was not found.", { customer_id: "Customer not found." });
      }
      if (customer.archived_at) {
        throw new ApiError(400, "Selected customer is archived.", { customer_id: "Select an active customer." });
      }
    }

    let dealNumber = values.deal_number || deal?.deal_number || vehicle?.deal_number || null;
    if (!deal && dealNumber) {
      const rows = await client.query<DealRow>(
        `SELECT id, deal_number, customer_id, vehicle_id, location_id, dealership_location
           FROM deals
          WHERE lower(deal_number) = lower($1)
            AND (
              ($2::uuid IS NOT NULL AND vehicle_id = $2::uuid)
              OR ($3::uuid IS NOT NULL AND customer_id = $3::uuid)
            )
          ORDER BY created_at DESC
          LIMIT 1`,
        [dealNumber, vehicle?.id ?? null, customer?.id ?? null],
      );
      deal = rows.rows[0] ?? null;
    }
    if (deal && !dealNumber) dealNumber = deal.deal_number;

    let dealershipLocationId =
      values.dealership_location_id ||
      vehicle?.dealership_location_id ||
      customer?.dealership_location_id ||
      deal?.location_id ||
      null;
    let dealershipLocationName: string | null = null;
    if (dealershipLocationId) {
      const locationRows = await client.query<{ id: string; name: string; active: boolean; is_dealership: boolean }>(
        "SELECT id, name, active, is_dealership FROM locations WHERE id = $1 LIMIT 1",
        [dealershipLocationId],
      );
      const location = locationRows.rows[0];
      if (!location) {
        throw new ApiError(400, "Selected dealership location was not found.", {
          dealership_location_id: "Location not found.",
        });
      }
      if (values.dealership_location_id) {
        if (!location.active) {
          throw new ApiError(400, "Selected dealership location is inactive.", {
            dealership_location_id: "Select an active dealership location.",
          });
        }
        if (!location.is_dealership) {
          throw new ApiError(400, "Select a dealership location.", {
            dealership_location_id: "Select a dealership location.",
          });
        }
      }
      dealershipLocationName = location.name;
    } else {
      dealershipLocationName =
        vehicle?.dealership_location || customer?.dealership_location || deal?.dealership_location || null;
      if (dealershipLocationName) {
        const found = await client.query<{ id: string; name: string }>(
          "SELECT id, name FROM locations WHERE lower(name) = lower($1) LIMIT 1",
          [dealershipLocationName],
        );
        if (found.rows[0]) {
          dealershipLocationId = found.rows[0].id;
          dealershipLocationName = found.rows[0].name;
        }
      }
    }

    if (locationScope && !locationScopeMatches(locationScope, dealershipLocationId)) {
      throw new ApiError(
        400,
        "The selected dealership location is outside the current location filter. Change the location filter or choose a matching dealership location.",
        { dealership_location_id: "Choose a dealership location that matches the current location filter." },
      );
    }

    const assignedUserId = values.assigned_user_id || actor.id;
    const userRows = await client.query<{ id: string }>(
      "SELECT id FROM users WHERE id = $1 AND is_active = true LIMIT 1",
      [assignedUserId],
    );
    if (!userRows.rows[0]) {
      throw new ApiError(400, "Selected employee was not found.", {
        assigned_user_id: "Select an active employee.",
      });
    }

    if (values.bmv_location_id) {
      const bmvRows = await client.query<{ id: string; active: boolean }>(
        "SELECT id, active FROM bmv_locations WHERE id = $1 LIMIT 1",
        [values.bmv_location_id],
      );
      if (!bmvRows.rows[0]) {
        throw new ApiError(400, "Selected BMV location not found.", {
          bmv_location_id: "BMV location not found.",
        });
      }
      if (!bmvRows.rows[0].active) {
        throw new ApiError(400, "Selected BMV location is inactive.", {
          bmv_location_id: "Select an active BMV location.",
        });
      }
    }

    // The workflow start date is a system date captured when the workflow starts.
    const startDate = businessDateIso();
    const vin = vehicle?.vin ?? values.vin ?? null;
    const inserted = await client.query<{ id: string; workflow_number: string }>(
      `INSERT INTO bmv_workflows
         (template_id, template_name, state_code, transaction_type, template_description, template_instructions,
          vehicle_id, vin, vehicle_year, vehicle_make, vehicle_model,
          customer_id, customer_name, customer_phone, deal_id, deal_number,
          dealership_location_id, dealership_location, assigned_user_id, start_date, status, created_by,
          bmv_location_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,'in_progress',$21,$22)
       RETURNING id, workflow_number`,
      [
        template.id,
        template.name,
        template.state_code,
        template.transaction_type,
        template.description,
        template.instructions,
        vehicle?.id ?? null,
        vin,
        vehicle?.year ?? null,
        vehicle?.make ?? null,
        vehicle?.model ?? null,
        customer?.id ?? null,
        customerDisplayName(customer),
        customer?.phone ?? null,
        deal?.id ?? null,
        dealNumber,
        dealershipLocationId,
        dealershipLocationName,
        assignedUserId,
        startDate,
        actor.id,
        values.bmv_location_id,
      ],
    );
    const workflow = inserted.rows[0];

    for (const requirement of templateRequirements.rows) {
      await client.query(
        `INSERT INTO bmv_workflow_requirements
           (workflow_id, template_requirement_id, name, description, required, instructions, display_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          workflow.id,
          requirement.id,
          requirement.name,
          requirement.description,
          requirement.required,
          requirement.instructions,
          requirement.display_order,
        ],
      );
    }

    await logBmvActivity(client, {
      workflowId: workflow.id,
      actorId: actor.id,
      activityType: "workflow.created",
      description: `Workflow started from template "${template.name}" for ${template.state_name}.`,
      metadata: {
        templateId: template.id,
        stateCode: template.state_code,
        requirementCount: templateRequirements.rows.length,
        vehicleId: vehicle?.id ?? null,
        customerId: customer?.id ?? null,
      },
    });

    if (customer?.id) {
      await logCustomerActivity(
        {
          customerId: customer.id,
          actorId: actor.id,
          activityType: "bmv.workflow.started",
          description: `BMV workflow started: ${template.name} (${template.state_code}).`,
          metadata: { workflowId: workflow.id, workflowNumber: workflow.workflow_number, templateId: template.id },
        },
        client,
      );
    }

    return workflow;
  });

  await recordAuditEvent({
    event_type: "bmv.workflow.created",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: {
      workflowId: outcome.id,
      workflowNumber: outcome.workflow_number,
      templateId: values.template_id,
      stateCode: values.state_code,
      vehicleId: values.vehicle_id,
      customerId: values.customer_id,
    },
  });
  return outcome;
}

export async function listBmvWorkflows(filters: BmvWorkflowFilters = {}): Promise<{
  workflows: BmvWorkflowListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const params: unknown[] = [];
  const where: string[] = [];
  if (!filters.includeArchived) where.push("w.archived_at IS NULL");
  if (filters.activeOnly) where.push("w.status <> 'completed'");

  const state = text(filters.state).toUpperCase();
  if (state && STATE_CODES.includes(state)) {
    params.push(state);
    where.push(`w.state_code = $${params.length}`);
  }
  const transactionType = text(filters.transactionType);
  if (transactionType) {
    params.push(transactionType);
    where.push(`w.transaction_type = $${params.length}`);
  }
  const status = text(filters.status);
  if (status && BMV_WORKFLOW_STATUSES.values.includes(status)) {
    params.push(status);
    where.push(`w.status = $${params.length}`);
  }
  const dealershipLocationId = text(filters.dealershipLocationId);
  if (dealershipLocationId === "unassigned") {
    where.push("w.dealership_location_id IS NULL");
  } else if (isUuid(dealershipLocationId)) {
    params.push(dealershipLocationId);
    where.push(`w.dealership_location_id = $${params.length}`);
  }
  const bmvLocationId = text(filters.bmvLocationId);
  if (bmvLocationId === "unassigned") {
    where.push("w.bmv_location_id IS NULL");
  } else if (isUuid(bmvLocationId)) {
    params.push(bmvLocationId);
    where.push(`w.bmv_location_id = $${params.length}`);
  }
  const customer = text(filters.customer);
  if (customer) {
    params.push(`%${customer}%`);
    const index = params.length;
    where.push(
      `(COALESCE(w.customer_name, '') ILIKE $${index} OR COALESCE(c.customer_number, '') ILIKE $${index} OR COALESCE(w.customer_phone, '') ILIKE $${index})`,
    );
  }
  const vin = text(filters.vin);
  if (vin) {
    params.push(`%${vin}%`);
    const index = params.length;
    where.push(
      `(COALESCE(w.vin, '') ILIKE $${index} OR regexp_replace(COALESCE(w.vin, ''), '[[:space:]-]', '', 'g') ILIKE regexp_replace($${index}, '[[:space:]-]', '', 'g'))`,
    );
  }
  const dealNumber = text(filters.dealNumber);
  if (dealNumber) {
    params.push(`%${dealNumber}%`);
    where.push(`COALESCE(w.deal_number, '') ILIKE $${params.length}`);
  }
  const assignedUserId = text(filters.assignedUserId);
  if (isUuid(assignedUserId)) {
    params.push(assignedUserId);
    where.push(`w.assigned_user_id = $${params.length}`);
  }
  const dateFrom = text(filters.dateFrom);
  if (dateFrom && validDateString(dateFrom)) {
    params.push(dateFrom);
    where.push(`w.start_date >= $${params.length}::date`);
  }
  const dateTo = text(filters.dateTo);
  if (dateTo && validDateString(dateTo)) {
    params.push(dateTo);
    where.push(`w.start_date <= $${params.length}::date`);
  }
  if (filters.locationScope) {
    const scope = locationScopeClause("w.dealership_location_id", filters.locationScope, params.length + 1);
    params.push(...scope.params);
    where.push(scope.sql);
  }

  const page = Number.isFinite(filters.page ?? 1) ? Math.max(Math.floor(filters.page ?? 1), 1) : 1;
  const pageSize = Math.min(Math.max(Math.floor(filters.pageSize ?? 25), 1), 100);
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const limitIndex = params.length + 1;
  const offsetIndex = params.length + 2;

  const [rows, countRows] = await Promise.all([
    query<BmvWorkflowListItem>(
      `${WORKFLOW_SELECT} ${whereSql}
       ORDER BY w.updated_at DESC, w.created_at DESC
       LIMIT $${limitIndex} OFFSET $${offsetIndex}`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
         FROM bmv_workflows w
         LEFT JOIN customers c ON c.id = w.customer_id
         ${whereSql}`,
      params,
    ),
  ]);
  const total = countRows[0]?.total ?? 0;
  return {
    workflows: rows,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function listBmvWorkflowsForVehicle(
  vehicleId: string,
  vin: string,
  locationScope: LocationScope,
): Promise<BmvWorkflowListItem[]> {
  if (!isUuid(vehicleId)) return [];
  const params: unknown[] = [vehicleId, vin];
  const scope = locationScopeClause("w.dealership_location_id", locationScope, 3);
  params.push(...scope.params);
  return query<BmvWorkflowListItem>(
    `${WORKFLOW_SELECT}
      WHERE w.archived_at IS NULL
        AND (w.vehicle_id = $1 OR ($2 <> '' AND upper(COALESCE(w.vin, '')) = upper($2)))
        AND ${scope.sql}
      ORDER BY w.updated_at DESC, w.created_at DESC
      LIMIT 100`,
    params,
  );
}

export async function listBmvWorkflowsForCustomer(
  customerId: string,
  locationScope: LocationScope,
): Promise<BmvWorkflowListItem[]> {
  if (!isUuid(customerId)) return [];
  const params: unknown[] = [customerId];
  const scope = locationScopeClause("w.dealership_location_id", locationScope, 2);
  params.push(...scope.params);
  return query<BmvWorkflowListItem>(
    `${WORKFLOW_SELECT}
      WHERE w.archived_at IS NULL
        AND (
          w.customer_id = $1
          OR w.vehicle_id IN (SELECT v.id FROM vehicles v WHERE v.customer_id = $1)
          OR w.vehicle_id IN (SELECT cv.vehicle_id FROM customer_vehicles cv WHERE cv.customer_id = $1)
        )
        AND ${scope.sql}
      ORDER BY w.updated_at DESC, w.created_at DESC
      LIMIT 100`,
    params,
  );
}

export async function getBmvWorkflowDetail(
  id: string,
  locationScope?: LocationScope,
): Promise<BmvWorkflowDetail | null> {
  if (!isUuid(id)) return null;
  const rows = await query<BmvWorkflowListItem>(`${WORKFLOW_SELECT} WHERE w.id = $1 LIMIT 1`, [id]);
  const workflow = rows[0];
  if (!workflow) return null;
  if (locationScope && !locationScopeMatches(locationScope, workflow.dealership_location_id)) return null;

  const requirementRows = await query<Omit<BmvWorkflowRequirement, "documents" | "notes" | "completed">>(
    `SELECT r.*, u.name AS not_applicable_by_name
       FROM bmv_workflow_requirements r
       LEFT JOIN users u ON u.id = r.not_applicable_by
      WHERE r.workflow_id = $1
      ORDER BY r.display_order ASC, r.created_at ASC`,
    [id],
  );
  const requirementIds = requirementRows.map((row) => row.id);
  const [documents, requirementNotes, workflowNotes, activities, bmvLocations] = await Promise.all([
    requirementIds.length > 0
      ? query<BmvDocument>(
          `SELECT a.*, u.name AS uploaded_by_name
             FROM attachments a
             LEFT JOIN users u ON u.id = a.uploaded_by
            WHERE a.entity_type = 'bmv_requirement'
              AND a.entity_id = ANY($1::uuid[])
              AND a.deleted_at IS NULL
            ORDER BY a.created_at ASC`,
          [requirementIds],
        )
      : Promise.resolve([] as BmvDocument[]),
    requirementIds.length > 0
      ? query<BmvRequirementNote>(
          `SELECT n.*, u.name AS created_by_name
             FROM bmv_requirement_notes n
             LEFT JOIN users u ON u.id = n.created_by
            WHERE n.workflow_requirement_id = ANY($1::uuid[])
            ORDER BY n.created_at ASC, n.id ASC`,
          [requirementIds],
        )
      : Promise.resolve([] as BmvRequirementNote[]),
    query<BmvWorkflowNote>(
      `SELECT n.*, u.name AS created_by_name
         FROM bmv_workflow_notes n
         LEFT JOIN users u ON u.id = n.created_by
        WHERE n.workflow_id = $1
        ORDER BY n.created_at ASC, n.id ASC`,
      [id],
    ),
    query<BmvWorkflowActivity>(
      `SELECT a.*, u.name AS actor_name
         FROM bmv_workflow_activities a
         LEFT JOIN users u ON u.id = a.actor_id
        WHERE a.workflow_id = $1
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT 300`,
      [id],
    ),
    listBmvLocations({ includeInactive: true }),
  ]);

  const docsByRequirement = new Map<string, BmvDocument[]>();
  for (const document of documents) {
    const list = docsByRequirement.get(document.entity_id) ?? [];
    list.push(document);
    docsByRequirement.set(document.entity_id, list);
  }
  const notesByRequirement = new Map<string, BmvRequirementNote[]>();
  for (const note of requirementNotes) {
    const list = notesByRequirement.get(note.workflow_requirement_id) ?? [];
    list.push(note);
    notesByRequirement.set(note.workflow_requirement_id, list);
  }

  const requirements: BmvWorkflowRequirement[] = requirementRows.map((row) => {
    const requirementDocuments = docsByRequirement.get(row.id) ?? [];
    return {
      ...row,
      documents: requirementDocuments,
      notes: notesByRequirement.get(row.id) ?? [],
      completed: row.not_applicable || requirementDocuments.length > 0,
    };
  });

  const progress = progressFromRequirements(requirements);
  return {
    workflow,
    requirements,
    workflow_notes: workflowNotes,
    activities,
    progress,
    bmv_locations: bmvLocations,
  };
}

export async function getBmvDashboardData(
  locationScope: LocationScope,
  requestedState?: string | null,
  requestedBmvLocationId?: string | null,
): Promise<BmvDashboardData> {
  const scopeParams: unknown[] = [];
  const scope = locationScopeClause("w.dealership_location_id", locationScope, 1);
  scopeParams.push(...scope.params);
  const bmvFilter = requestedBmvLocationId && isUuid(requestedBmvLocationId) ? requestedBmvLocationId : null;
  const bmvParamIndex = scopeParams.length + 1;
  const bmvClause = `AND ($${bmvParamIndex}::uuid IS NULL OR w.bmv_location_id = $${bmvParamIndex}::uuid)`;
  const filterParams = [...scopeParams, bmvFilter];

  const [countRows, stateRows, activityRows] = await Promise.all([
    query<{
      active: number;
      missing_documents: number;
      ready_for_submission: number;
      submitted: number;
      completed: number;
    }>(
      `WITH w AS (
         SELECT w.*,
                (SELECT COUNT(*)::int FROM bmv_workflow_requirements r
                  WHERE r.workflow_id = w.id AND r.required) AS required_total,
                (SELECT COUNT(*)::int FROM bmv_workflow_requirements r
                  WHERE r.workflow_id = w.id AND r.required
                    AND (r.not_applicable OR EXISTS (
                      SELECT 1 FROM attachments a
                       WHERE a.entity_type = 'bmv_requirement' AND a.entity_id = r.id AND a.deleted_at IS NULL
                    ))) AS required_completed
           FROM bmv_workflows w
          WHERE w.archived_at IS NULL AND ${scope.sql} ${bmvClause}
       )
       SELECT
         COUNT(*) FILTER (WHERE status <> 'completed')::int AS active,
         COUNT(*) FILTER (WHERE status <> 'completed' AND required_completed < required_total)::int AS missing_documents,
         COUNT(*) FILTER (WHERE status = 'ready_for_submission')::int AS ready_for_submission,
         COUNT(*) FILTER (WHERE status = 'submitted')::int AS submitted,
         COUNT(*) FILTER (WHERE status = 'completed')::int AS completed
       FROM w`,
      filterParams,
    ),
    query<BmvState>(
      `SELECT s.*,
              (SELECT COUNT(*)::int FROM bmv_workflow_templates t
                WHERE t.state_code = s.code AND t.archived_at IS NULL) AS template_count,
              (SELECT COUNT(*)::int FROM bmv_workflows w
                WHERE w.state_code = s.code AND w.archived_at IS NULL AND w.status <> 'completed'
                  AND ${scope.sql} ${bmvClause}) AS active_workflow_count
         FROM bmv_states s
        WHERE s.active = true
        ORDER BY s.display_order ASC, s.name ASC`,
      filterParams,
    ),
    query<BmvWorkflowActivity & {
      workflow_number: string;
      workflow_name: string;
      state_code: string;
      workflow_status: string;
    }>(
      `SELECT a.*, u.name AS actor_name,
              w.workflow_number, w.template_name AS workflow_name, w.state_code, w.status AS workflow_status
         FROM bmv_workflow_activities a
         JOIN bmv_workflows w ON w.id = a.workflow_id
         LEFT JOIN users u ON u.id = a.actor_id
        WHERE w.archived_at IS NULL AND ${scope.sql} ${bmvClause}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT 20`,
      filterParams,
    ),
  ]);

  const states = stateRows;
  const requested = text(requestedState).toUpperCase();
  const selectedState = states.find((state) => state.code === requested)?.code ?? states[0]?.code ?? null;
  const [stateTemplates, stateWorkflows] = selectedState
    ? await Promise.all([
        listBmvTemplates({ state: selectedState }),
        listBmvWorkflows({
          state: selectedState,
          activeOnly: true,
          locationScope,
          bmvLocationId: bmvFilter ?? "",
          pageSize: 10,
        }),
      ])
    : [[], { workflows: [], total: 0, page: 1, pageSize: 10, totalPages: 1 }];

  const counts = countRows[0] ?? {
    active: 0,
    missing_documents: 0,
    ready_for_submission: 0,
    submitted: 0,
    completed: 0,
  };

  return {
    counts,
    states,
    selected_state: selectedState,
    state_templates: stateTemplates,
    state_workflows: stateWorkflows.workflows,
    recent_activity: activityRows,
  };
}

/* ---------------------------------------------------------------- workflow mutations */

async function loadWorkflowForMutation(
  client: PoolClient,
  workflowId: string,
  locationScope?: LocationScope,
  lock = true,
): Promise<BmvWorkflow> {
  if (!isUuid(workflowId)) throw new ApiError(404, "BMV workflow not found.");
  const rows = await client.query<BmvWorkflow>(
    `SELECT w.*, s.name AS state_name, u.name AS assigned_user_name,
            COALESCE(w.bmv_location_name_snapshot, b.name) AS bmv_location_name,
            COALESCE(w.bmv_location_city_snapshot, b.city) AS bmv_location_city,
            COALESCE(w.bmv_location_state_snapshot, b.state) AS bmv_location_state,
            COALESCE(w.bmv_location_street_address_snapshot, b.street_address) AS bmv_location_street_address,
            COALESCE(w.bmv_location_zip_snapshot, b.zip) AS bmv_location_zip,
            COALESCE(w.bmv_location_phone_snapshot, b.phone) AS bmv_location_phone,
            c.customer_number AS customer_number
       FROM bmv_workflows w
       JOIN bmv_states s ON s.code = w.state_code
       LEFT JOIN users u ON u.id = w.assigned_user_id
       LEFT JOIN bmv_locations b ON b.id = w.bmv_location_id
       LEFT JOIN customers c ON c.id = w.customer_id
      WHERE w.id = $1
      LIMIT 1${lock ? " FOR UPDATE OF w" : ""}`,
    [workflowId],
  );
  const workflow = rows.rows[0];
  if (!workflow) throw new ApiError(404, "BMV workflow not found.");
  if (locationScope && !locationScopeMatches(locationScope, workflow.dealership_location_id)) {
    throw new ApiError(404, "BMV workflow not found.");
  }
  return workflow;
}

async function loadRequirementForMutation(
  client: PoolClient,
  workflowId: string,
  requirementId: string,
  locationScope?: LocationScope,
  lock = true,
): Promise<{ workflow: BmvWorkflow; requirement: BmvWorkflowRequirement }> {
  if (!isUuid(requirementId)) throw new ApiError(404, "Document requirement not found.");
  const workflow = await loadWorkflowForMutation(client, workflowId, locationScope, lock);
  const rows = await client.query<Omit<BmvWorkflowRequirement, "documents" | "notes" | "completed">>(
    `SELECT r.*, u.name AS not_applicable_by_name
       FROM bmv_workflow_requirements r
       LEFT JOIN users u ON u.id = r.not_applicable_by
      WHERE r.id = $1 AND r.workflow_id = $2
      LIMIT 1${lock ? " FOR UPDATE OF r" : ""}`,
    [requirementId, workflowId],
  );
  const requirement = rows.rows[0];
  if (!requirement) throw new ApiError(404, "Document requirement not found.");
  return {
    workflow,
    requirement: { ...requirement, documents: [], notes: [], completed: false },
  };
}

export type BmvWorkflowUpdateInput = {
  status?: string;
  bmv_location_id?: string | null;
  submission_date?: string | null;
  receipt_number?: string | null;
  tracking_number?: string | null;
  return_date?: string | null;
  final_notes?: string | null;
};

export function validateBmvWorkflowUpdate(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: BmvWorkflowUpdateInput;
} {
  const errors: Record<string, string> = {};
  const values: BmvWorkflowUpdateInput = {};

  if ("status" in body) {
    const status = text(body.status);
    if (!status || !BMV_WORKFLOW_STATUSES.values.includes(status)) {
      errors.status = "Select a valid workflow status.";
    } else {
      values.status = status;
    }
  }
  if ("bmv_location_id" in body) {
    const raw = optionalText(body.bmv_location_id);
    if (raw && !isUuid(raw)) errors.bmv_location_id = "Select a valid BMV location.";
    else values.bmv_location_id = raw;
  }
  for (const field of ["submission_date", "return_date"] as const) {
    if (field in body) {
      const raw = text(body[field]);
      if (!raw) values[field] = null;
      else if (!validDateString(raw)) errors[field] = "Enter a valid date (YYYY-MM-DD).";
      else values[field] = raw;
    }
  }
  for (const field of ["receipt_number", "tracking_number"] as const) {
    if (field in body) {
      const raw = optionalText(body[field]);
      if (raw && raw.length > 200) errors[field] = "Must be 200 characters or fewer.";
      else values[field] = raw;
    }
  }
  if ("final_notes" in body) {
    const raw = optionalText(body.final_notes);
    if (raw && raw.length > 5000) errors.final_notes = "Final notes must be 5000 characters or fewer.";
    else values.final_notes = raw;
  }

  if (Object.keys(values).length === 0 && Object.keys(errors).length === 0) {
    errors.status = "Enter a status or submission field to update.";
  }
  return { ok: Object.keys(errors).length === 0, errors, values };
}

export async function updateBmvWorkflow(
  id: string,
  values: BmvWorkflowUpdateInput,
  actor: BmvActor,
  locationScope?: LocationScope,
): Promise<BmvWorkflowDetail> {
  const outcome = await withTransaction(async (client) => {
    const workflow = await loadWorkflowForMutation(client, id, locationScope, true);
    if (workflow.archived_at) {
      throw new ApiError(409, "This workflow is archived. Restore it before making changes.");
    }
    const nextStatus = values.status ?? workflow.status;
    if (!BMV_WORKFLOW_STATUSES.values.includes(nextStatus)) {
      throw new ApiError(400, "Select a valid workflow status.", { status: "Select a valid workflow status." });
    }

    let nextBmvLocationId = workflow.bmv_location_id;
    if ("bmv_location_id" in values) {
      nextBmvLocationId = values.bmv_location_id ?? null;
      if (nextBmvLocationId) {
        const locationRows = await client.query<{ id: string; active: boolean }>(
          "SELECT id, active FROM bmv_locations WHERE id = $1 LIMIT 1",
          [nextBmvLocationId],
        );
        const location = locationRows.rows[0];
        if (!location) {
          throw new ApiError(400, "Selected BMV location was not found.", {
            bmv_location_id: "BMV location not found.",
          });
        }
        if (!location.active && nextBmvLocationId !== workflow.bmv_location_id) {
          throw new ApiError(400, "Selected BMV location is inactive.", {
            bmv_location_id: "Select an active BMV location.",
          });
        }
      }
    }

    const dateOnlyValue = (value: unknown): string | null => {
      if (!value) return null;
      if (value instanceof Date) return value.toISOString().slice(0, 10);
      return String(value).slice(0, 10);
    };
    const previousSubmissionDate = dateOnlyValue(workflow.submission_date);
    const nextSubmissionDate =
      "submission_date" in values ? values.submission_date ?? null : previousSubmissionDate;
    const nextReceiptNumber =
      "receipt_number" in values ? values.receipt_number ?? null : workflow.receipt_number;
    const nextTrackingNumber =
      "tracking_number" in values ? values.tracking_number ?? null : workflow.tracking_number;
    const nextReturnDate = "return_date" in values ? values.return_date ?? null : workflow.return_date;
    const nextFinalNotes = "final_notes" in values ? values.final_notes ?? null : workflow.final_notes;

    const requiresCompleteDocs = ["ready_for_submission", "submitted", "completed"].includes(nextStatus);
    if (requiresCompleteDocs) {
      const progressRows = await client.query<{ required_total: number; required_completed: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM bmv_workflow_requirements r
             WHERE r.workflow_id = $1 AND r.required) AS required_total,
           (SELECT COUNT(*)::int FROM bmv_workflow_requirements r
             WHERE r.workflow_id = $1 AND r.required
               AND (r.not_applicable OR EXISTS (
                 SELECT 1 FROM attachments a
                  WHERE a.entity_type = 'bmv_requirement' AND a.entity_id = r.id AND a.deleted_at IS NULL
               ))) AS required_completed`,
        [id],
      );
      const requiredTotal = Number(progressRows.rows[0]?.required_total ?? 0);
      const requiredCompleted = Number(progressRows.rows[0]?.required_completed ?? 0);
      if (requiredCompleted < requiredTotal) {
        const missing = requiredTotal - requiredCompleted;
        throw new ApiError(
          409,
          `Cannot mark this workflow ${BMV_WORKFLOW_STATUSES.label(nextStatus)}: ${missing} required document${missing === 1 ? " is" : "s are"} still incomplete.`,
        );
      }
    }

    // Entering Submitted or Completed records the current submission date. An explicit
    // API date is kept for historical entries. Moving backward never erases timestamps
    // or dates; the full sequence stays in the workflow activity history.
    const enteringSubmissionStage =
      ["submitted", "completed"].includes(nextStatus) && !["submitted", "completed"].includes(workflow.status);
    let effectiveSubmissionDate = nextSubmissionDate;
    if ("submission_date" in values) {
      effectiveSubmissionDate = dateOnlyValue(values.submission_date);
    } else if (enteringSubmissionStage) {
      effectiveSubmissionDate = businessDateIso();
    }

    await client.query(
      `UPDATE bmv_workflows
          SET status = $2,
              bmv_location_id = $3,
              submission_date = $4,
              receipt_number = $5,
              tracking_number = $6,
              return_date = $7,
              final_notes = $8,
              submitted_at = CASE
                WHEN $2 IN ('submitted', 'completed') THEN COALESCE(submitted_at, now())
                ELSE submitted_at
              END,
              completed_at = CASE
                WHEN $2 = 'completed' THEN COALESCE(completed_at, now())
                ELSE completed_at
              END
        WHERE id = $1`,
      [
        id,
        nextStatus,
        nextBmvLocationId,
        effectiveSubmissionDate,
        nextReceiptNumber,
        nextTrackingNumber,
        nextReturnDate,
        nextFinalNotes,
      ],
    );

    const statusChanged = nextStatus !== workflow.status;
    const submissionChanged =
      nextBmvLocationId !== workflow.bmv_location_id ||
      effectiveSubmissionDate !== previousSubmissionDate ||
      nextReceiptNumber !== workflow.receipt_number ||
      nextTrackingNumber !== workflow.tracking_number ||
      nextReturnDate !== workflow.return_date ||
      nextFinalNotes !== workflow.final_notes;

    if (statusChanged) {
      const activityType =
        nextStatus === "completed"
          ? "workflow.completed"
          : nextStatus === "submitted"
            ? "workflow.submitted"
            : "workflow.status_changed";
      const dateParts: string[] = [];
      if (effectiveSubmissionDate !== previousSubmissionDate) {
        dateParts.push(
          effectiveSubmissionDate
            ? `Submission date set to ${effectiveSubmissionDate}${previousSubmissionDate ? ` (was ${previousSubmissionDate})` : ""}.`
            : `Submission date cleared (was ${previousSubmissionDate ?? "blank"}).`,
        );
      }
      await logBmvActivity(client, {
        workflowId: id,
        actorId: actor.id,
        activityType,
        description: `Status changed from ${BMV_WORKFLOW_STATUSES.label(workflow.status)} to ${BMV_WORKFLOW_STATUSES.label(nextStatus)}.${
          dateParts.length ? ` ${dateParts.join(" ")}` : ""
        }`,
        metadata: {
          previousStatus: workflow.status,
          status: nextStatus,
          previousSubmissionDate,
          submissionDate: effectiveSubmissionDate,
          changedBy: actor.id,
          changedAt: new Date().toISOString(),
        },
      });
    }
    if (submissionChanged) {
      await logBmvActivity(client, {
        workflowId: id,
        actorId: actor.id,
        activityType: "workflow.submission_updated",
        description: "BMV submission information updated.",
        metadata: {
          bmvLocationId: nextBmvLocationId,
          previousSubmissionDate,
          submissionDate: effectiveSubmissionDate,
          receiptNumber: nextReceiptNumber,
          trackingNumber: nextTrackingNumber,
          returnDate: nextReturnDate,
          changedBy: actor.id,
          changedAt: new Date().toISOString(),
        },
      });
    }
    return { statusChanged, submissionChanged, nextStatus };
  });

  await recordAuditEvent({
    event_type: "bmv.workflow.updated",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { workflowId: id, ...outcome },
  });
  const detail = await getBmvWorkflowDetail(id, locationScope);
  if (!detail) throw new ApiError(404, "BMV workflow not found.");
  return detail;
}

export async function archiveBmvWorkflow(
  id: string,
  archived: boolean,
  actor: BmvActor,
  locationScope?: LocationScope,
): Promise<void> {
  assertArchiveAdmin(actor);
  await withTransaction(async (client) => {
    const workflow = await loadWorkflowForMutation(client, id, locationScope, true);
    if (Boolean(workflow.archived_at) === archived) return;
    await client.query(
      `UPDATE bmv_workflows
          SET archived_at = CASE WHEN $2 THEN now() ELSE NULL END,
              archived_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END
        WHERE id = $1`,
      [id, archived, actor.id],
    );
    await logBmvActivity(client, {
      workflowId: id,
      actorId: actor.id,
      activityType: archived ? "workflow.archived" : "workflow.restored",
      description: archived ? "Workflow archived." : "Workflow restored from archive.",
    });
  });
  await recordAuditEvent({
    event_type: archived ? "bmv.workflow.archived" : "bmv.workflow.restored",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { workflowId: id },
  });
}

/* ---------------------------------------------------------------- notes */

export async function addBmvWorkflowNote(
  workflowId: string,
  rawNote: unknown,
  actor: BmvActor,
  locationScope?: LocationScope,
): Promise<BmvWorkflowNote> {
  const note = text(rawNote);
  if (!note) throw new ApiError(400, "Enter a workflow note.", { note: "Note is required." });
  if (note.length > 5000) throw new ApiError(400, "Note must be 5000 characters or fewer.", { note: "Note must be 5000 characters or fewer." });

  const inserted = await withTransaction(async (client) => {
    const workflow = await loadWorkflowForMutation(client, workflowId, locationScope, true);
    if (workflow.archived_at) throw new ApiError(409, "This workflow is archived. Restore it before adding notes.");
    const rows = await client.query<BmvWorkflowNote>(
      `INSERT INTO bmv_workflow_notes (workflow_id, note, created_by)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [workflowId, note, actor.id],
    );
    await logBmvActivity(client, {
      workflowId,
      actorId: actor.id,
      activityType: "workflow.note_added",
      description: "Workflow note added.",
    });
    return rows.rows[0];
  });
  await recordAuditEvent({
    event_type: "bmv.workflow.note_added",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { workflowId, noteId: inserted.id },
  });
  return inserted;
}

export async function addBmvRequirementNote(
  workflowId: string,
  requirementId: string,
  rawNote: unknown,
  actor: BmvActor,
  locationScope?: LocationScope,
): Promise<BmvRequirementNote> {
  const note = text(rawNote);
  if (!note) throw new ApiError(400, "Enter a document note.", { note: "Note is required." });
  if (note.length > 5000) throw new ApiError(400, "Note must be 5000 characters or fewer.", { note: "Note must be 5000 characters or fewer." });

  const inserted = await withTransaction(async (client) => {
    const { workflow, requirement } = await loadRequirementForMutation(client, workflowId, requirementId, locationScope, true);
    if (workflow.archived_at) throw new ApiError(409, "This workflow is archived. Restore it before adding notes.");
    const rows = await client.query<BmvRequirementNote>(
      `INSERT INTO bmv_requirement_notes (workflow_requirement_id, note, created_by)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [requirement.id, note, actor.id],
    );
    await logBmvActivity(client, {
      workflowId,
      actorId: actor.id,
      activityType: "requirement.note_added",
      description: `Document note added to ${requirement.name}.`,
      metadata: { requirementId: requirement.id },
    });
    return rows.rows[0];
  });
  await recordAuditEvent({
    event_type: "bmv.requirement.note_added",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { workflowId, requirementId, noteId: inserted.id },
  });
  return inserted;
}

/* ---------------------------------------------------------------- not applicable */

export async function setBmvRequirementNotApplicable(
  workflowId: string,
  requirementId: string,
  notApplicable: boolean,
  rawReason: unknown,
  actor: BmvActor,
  locationScope?: LocationScope,
): Promise<void> {
  const reason = text(rawReason);
  if (notApplicable) {
    if (!reason) {
      throw new ApiError(400, "Enter an explanation for marking this document Not Applicable.", {
        reason: "Explanation is required.",
      });
    }
    if (reason.length > 2000) {
      throw new ApiError(400, "Explanation must be 2000 characters or fewer.", {
        reason: "Explanation must be 2000 characters or fewer.",
      });
    }
  }
  await withTransaction(async (client) => {
    const { workflow, requirement } = await loadRequirementForMutation(client, workflowId, requirementId, locationScope, true);
    if (workflow.archived_at) throw new ApiError(409, "This workflow is archived. Restore it before making changes.");
    if (["ready_for_submission", "submitted", "completed"].includes(workflow.status)) {
      throw new ApiError(409, "Reopen the workflow before changing a document's Not Applicable status.");
    }
    await client.query(
      `UPDATE bmv_workflow_requirements
          SET not_applicable = $2,
              not_applicable_reason = CASE WHEN $2 THEN $3 ELSE NULL END,
              not_applicable_by = CASE WHEN $2 THEN $4::uuid ELSE NULL END,
              not_applicable_at = CASE WHEN $2 THEN now() ELSE NULL END
        WHERE id = $1`,
      [requirement.id, notApplicable, notApplicable ? reason : null, notApplicable ? actor.id : null],
    );
    await logBmvActivity(client, {
      workflowId,
      actorId: actor.id,
      activityType: notApplicable ? "requirement.not_applicable" : "requirement.reopened",
      description: notApplicable
        ? `${requirement.name} marked Not Applicable: ${reason}`
        : `${requirement.name} reopened.`,
      metadata: { requirementId: requirement.id, reason: notApplicable ? reason : null },
    });
  });
  await recordAuditEvent({
    event_type: notApplicable ? "bmv.requirement.not_applicable" : "bmv.requirement.reopened",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { workflowId, requirementId, reason: notApplicable ? reason : null },
  });
}

/* ---------------------------------------------------------------- BMV document files */

export type BmvUploadFile = {
  filename: string;
  mimeType: string;
  data: Buffer;
  size: number;
};

function validateBmvFile(file: BmvUploadFile): { mimeType: string; originalFilename: string } {
  const originalFilename = displayFilename(file.filename || "document");
  const lower = originalFilename.toLowerCase();
  if (!BMV_DOCUMENT_EXTENSIONS.some((extension) => lower.endsWith(extension))) {
    throw new ApiError(400, "Unsupported file type. Use PDF, JPG, JPEG, PNG or HEIC.");
  }
  const mimeType = resolveUploadMime(originalFilename, file.mimeType || "");
  if (!(BMV_DOCUMENT_MIME_TYPES as readonly string[]).includes(mimeType)) {
    throw new ApiError(400, "Unsupported file type. Use PDF, JPG, JPEG, PNG or HEIC.");
  }
  if (file.size <= 0) throw new ApiError(400, "The file is empty.");
  if (file.size > MAX_DOCUMENT_BYTES) throw new ApiError(400, "File exceeds the 25 MB limit.");
  return { mimeType, originalFilename };
}

async function storeBmvFile(
  entityType: "bmv_requirement" | "bmv_library_form",
  entityId: string,
  file: BmvUploadFile,
): Promise<{ pathname: string; mimeType: string; originalFilename: string }> {
  const { mimeType, originalFilename } = validateBmvFile(file);
  const pathname = `${attachmentPrefix(entityType, entityId)}${sanitizeFilename(originalFilename)}`;
  try {
    const stored = await putStoredDocument(pathname, file.data, mimeType);
    return { pathname: stored.pathname, mimeType, originalFilename };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("BLOB_READ_WRITE_TOKEN")) {
      throw new ApiError(503, "File storage is not configured on this deployment.");
    }
    console.error("[bmv] storage upload failed", error);
    throw new ApiError(502, "The file could not be uploaded to storage. Try again.");
  }
}

export async function uploadBmvRequirementDocument(
  workflowId: string,
  requirementId: string,
  file: BmvUploadFile,
  actor: BmvActor,
  locationScope?: LocationScope,
): Promise<BmvDocument> {
  const precheck = await withTransaction(async (client) => {
    const { workflow, requirement } = await loadRequirementForMutation(client, workflowId, requirementId, locationScope, false);
    if (workflow.archived_at) throw new ApiError(409, "This workflow is archived. Restore it before uploading documents.");
    return { workflow, requirement };
  });

  const stored = await storeBmvFile("bmv_requirement", precheck.requirement.id, file);
  try {
    const attachment = await withTransaction(async (client) => {
      const { workflow, requirement } = await loadRequirementForMutation(client, workflowId, requirementId, locationScope, true);
      if (workflow.archived_at) throw new ApiError(409, "This workflow is archived. Restore it before uploading documents.");
      const isOriginalTitleRequirement = /original\s+title/i.test(requirement.name);
      let originalTitleVersion = 1;
      let supersedeOriginalTitleIds: string[] = [];
      if (isOriginalTitleRequirement && workflow.vehicle_id) {
        const currentRows = await client.query<{ id: string }>(
          `SELECT id FROM attachments
            WHERE vehicle_id = $1 AND deleted_at IS NULL AND superseded_at IS NULL
              AND (category = 'original_title' OR document_type = 'original_title' OR category IN ('title','title_document'))`,
          [workflow.vehicle_id],
        );
        supersedeOriginalTitleIds = currentRows.rows.map((row) => row.id);
        const maxRows = await client.query<{ max_version: number }>(
          `SELECT COALESCE(MAX(version), 0)::int AS max_version FROM attachments
            WHERE vehicle_id = $1 AND deleted_at IS NULL
              AND (category = 'original_title' OR document_type = 'original_title' OR category IN ('title','title_document'))`,
          [workflow.vehicle_id],
        );
        originalTitleVersion = Number(maxRows.rows[0]?.max_version ?? 0) + 1;
      }
      const inserted = isOriginalTitleRequirement && workflow.vehicle_id
        ? await client.query<BmvDocument>(
            `INSERT INTO attachments
               (entity_type, entity_id, original_filename, storage_path, category, mime_type, file_size, uploaded_by,
                document_type, version, vehicle_id)
             VALUES ('bmv_requirement', $1, $2, $3, 'original_title', $4, $5, $6, 'original_title', $7, $8)
             RETURNING *`,
            [requirement.id, stored.originalFilename, stored.pathname, stored.mimeType, file.size, actor.id, originalTitleVersion, workflow.vehicle_id],
          )
        : await client.query<BmvDocument>(
            `INSERT INTO attachments
               (entity_type, entity_id, original_filename, storage_path, category, mime_type, file_size, uploaded_by)
             VALUES ('bmv_requirement', $1, $2, $3, 'bmv_document', $4, $5, $6)
             RETURNING *`,
            [requirement.id, stored.originalFilename, stored.pathname, stored.mimeType, file.size, actor.id],
          );
      if (isOriginalTitleRequirement && workflow.vehicle_id && supersedeOriginalTitleIds.length > 0) {
        await client.query(
          `UPDATE attachments
              SET superseded_at = now(), superseded_by_attachment_id = $2, replaced_at = now(), replaced_by = $3
            WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND superseded_at IS NULL`,
          [supersedeOriginalTitleIds, inserted.rows[0].id, actor.id],
        );
      }
      if (requirement.not_applicable) {
        await client.query(
          `UPDATE bmv_workflow_requirements
              SET not_applicable = false, not_applicable_reason = NULL,
                  not_applicable_by = NULL, not_applicable_at = NULL
            WHERE id = $1`,
          [requirement.id],
        );
      }
      await logBmvActivity(client, {
        workflowId,
        actorId: actor.id,
        activityType: "document.uploaded",
        description: `Uploaded ${stored.originalFilename} to ${requirement.name}.`,
        metadata: { requirementId: requirement.id, attachmentId: inserted.rows[0].id, filename: stored.originalFilename },
      });
      if (workflow.customer_id) {
        await logCustomerActivity(
          {
            customerId: workflow.customer_id,
            actorId: actor.id,
            activityType: "bmv.document.uploaded",
            description: `BMV document uploaded: ${stored.originalFilename} (${requirement.name}).`,
            metadata: { workflowId, requirementId: requirement.id, attachmentId: inserted.rows[0].id },
          },
          client,
        );
      }
      return inserted.rows[0];
    });
    await recordAuditEvent({
      event_type: "bmv.document.uploaded",
      actorId: actor.id,
      actorEmail: actor.email ?? null,
      details: { workflowId, requirementId, attachmentId: attachment.id, filename: stored.originalFilename },
    });
    return attachment;
  } catch (error) {
    await deleteStoredDocument(stored.pathname).catch(() => undefined);
    throw error;
  }
}

async function loadBmvAttachmentForMutation(
  client: PoolClient,
  attachmentId: string,
  locationScope?: LocationScope,
): Promise<{
  attachment: BmvDocument;
  workflow: BmvWorkflow;
  requirement: BmvWorkflowRequirement;
}> {
  if (!isUuid(attachmentId)) throw new ApiError(404, "Document not found.");
  const rows = await client.query<BmvDocument>(
    `SELECT * FROM attachments
      WHERE id = $1 AND entity_type = 'bmv_requirement' AND deleted_at IS NULL
      LIMIT 1
      FOR UPDATE`,
    [attachmentId],
  );
  const attachment = rows.rows[0];
  if (!attachment) throw new ApiError(404, "Document not found.");
  const requirementRows = await client.query<{ workflow_id: string }>(
    "SELECT workflow_id FROM bmv_workflow_requirements WHERE id = $1 LIMIT 1",
    [attachment.entity_id],
  );
  if (!requirementRows.rows[0]) throw new ApiError(404, "Document requirement not found.");
  const { workflow, requirement } = await loadRequirementForMutation(
    client,
    requirementRows.rows[0].workflow_id,
    attachment.entity_id,
    locationScope,
    true,
  );
  return { attachment, workflow, requirement };
}

export async function replaceBmvRequirementDocument(
  attachmentId: string,
  file: BmvUploadFile,
  actor: BmvActor,
  locationScope?: LocationScope,
): Promise<BmvDocument> {
  const precheck = await withTransaction(async (client) => {
    const loaded = await loadBmvAttachmentForMutation(client, attachmentId, locationScope);
    if (loaded.workflow.archived_at) throw new ApiError(409, "This workflow is archived. Restore it before replacing documents.");
    return loaded;
  });

  const stored = await storeBmvFile("bmv_requirement", precheck.requirement.id, file);
  try {
    const attachment = await withTransaction(async (client) => {
      const loaded = await loadBmvAttachmentForMutation(client, attachmentId, locationScope);
      if (loaded.workflow.archived_at) throw new ApiError(409, "This workflow is archived. Restore it before replacing documents.");
      const inserted = await client.query<BmvDocument>(
        `INSERT INTO attachments
           (entity_type, entity_id, original_filename, storage_path, category, mime_type, file_size, uploaded_by)
         VALUES ('bmv_requirement', $1, $2, $3, 'bmv_document', $4, $5, $6)
         RETURNING *`,
        [loaded.requirement.id, stored.originalFilename, stored.pathname, stored.mimeType, file.size, actor.id],
      );
      await client.query(
        "UPDATE attachments SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL",
        [loaded.attachment.id, actor.id],
      );
      await logBmvActivity(client, {
        workflowId: loaded.workflow.id,
        actorId: actor.id,
        activityType: "document.replaced",
        description: `Replaced ${loaded.attachment.original_filename} with ${stored.originalFilename} for ${loaded.requirement.name}.`,
        metadata: {
          requirementId: loaded.requirement.id,
          previousAttachmentId: loaded.attachment.id,
          attachmentId: inserted.rows[0].id,
          filename: stored.originalFilename,
        },
      });
      return inserted.rows[0];
    });
    await recordAuditEvent({
      event_type: "bmv.document.replaced",
      actorId: actor.id,
      actorEmail: actor.email ?? null,
      details: {
        workflowId: precheck.workflow.id,
        requirementId: precheck.requirement.id,
        previousAttachmentId: attachmentId,
        attachmentId: attachment.id,
        filename: stored.originalFilename,
      },
    });
    return attachment;
  } catch (error) {
    await deleteStoredDocument(stored.pathname).catch(() => undefined);
    throw error;
  }
}

export async function deleteBmvRequirementDocument(
  attachmentId: string,
  actor: BmvActor,
  locationScope?: LocationScope,
): Promise<void> {
  const outcome = await withTransaction(async (client) => {
    const loaded = await loadBmvAttachmentForMutation(client, attachmentId, locationScope);
    if (loaded.workflow.archived_at) throw new ApiError(409, "This workflow is archived. Restore it before removing documents.");
    if (["ready_for_submission", "submitted", "completed"].includes(loaded.workflow.status)) {
      throw new ApiError(409, "Reopen the workflow before removing documents.");
    }
    await client.query(
      "UPDATE attachments SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL",
      [loaded.attachment.id, actor.id],
    );
    await logBmvActivity(client, {
      workflowId: loaded.workflow.id,
      actorId: actor.id,
      activityType: "document.removed",
      description: `Removed ${loaded.attachment.original_filename} from ${loaded.requirement.name}.`,
      metadata: {
        requirementId: loaded.requirement.id,
        attachmentId: loaded.attachment.id,
        filename: loaded.attachment.original_filename,
      },
    });
    return loaded;
  });
  await recordAuditEvent({
    event_type: "bmv.document.removed",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: {
      workflowId: outcome.workflow.id,
      requirementId: outcome.requirement.id,
      attachmentId,
      filename: outcome.attachment.original_filename,
    },
  });
}

/* ---------------------------------------------------------------- document library */

export async function listBmvLibraryForms(filters: BmvLibraryFilters = {}): Promise<BmvLibraryForm[]> {
  const state = text(filters.state).toUpperCase();
  const documentType = text(filters.documentType);
  const workflowType = text(filters.workflowType);
  const search = text(filters.search).slice(0, 100);
  return query<BmvLibraryForm>(
    `SELECT f.*, s.name AS state_name,
            a.original_filename AS current_filename,
            a.mime_type AS current_mime_type,
            a.file_size AS current_file_size,
            (SELECT COUNT(*)::int FROM attachments x
              WHERE x.entity_type = 'bmv_library_form' AND x.entity_id = f.id) AS version_count,
            COALESCE((
              SELECT array_agg(t.id::text ORDER BY lower(t.name))
                FROM bmv_library_form_templates ft
                JOIN bmv_workflow_templates t ON t.id = ft.template_id
               WHERE ft.form_id = f.id
            ), ARRAY[]::text[]) AS template_ids,
            COALESCE((
              SELECT array_agg(t.name ORDER BY lower(t.name))
                FROM bmv_library_form_templates ft
                JOIN bmv_workflow_templates t ON t.id = ft.template_id
               WHERE ft.form_id = f.id
            ), ARRAY[]::text[]) AS template_names
       FROM bmv_library_forms f
       JOIN bmv_states s ON s.code = f.state_code
       LEFT JOIN attachments a ON a.id = f.current_attachment_id
      WHERE ($1 = true OR f.archived_at IS NULL)
        AND ($2 = '' OR f.state_code = $2)
        AND ($3 = '' OR lower(f.document_type) = lower($3))
        AND ($4 = '' OR lower(COALESCE(f.workflow_type, '')) = lower($4))
        AND ($5 = ''
          OR f.name ILIKE $5
          OR COALESCE(f.description, '') ILIKE $5
          OR COALESCE(f.notes, '') ILIKE $5
          OR COALESCE(f.document_type, '') ILIKE $5
          OR COALESCE(f.workflow_type, '') ILIKE $5)
      ORDER BY f.updated_at DESC, lower(f.name) ASC`,
    [
      filters.includeArchived === true,
      state,
      documentType,
      workflowType,
      search ? `%${search}%` : "",
    ],
  );
}

export async function getBmvLibraryForm(id: string): Promise<BmvLibraryFormDetail | null> {
  if (!isUuid(id)) return null;
  const rows = await query<BmvLibraryForm>(
    `SELECT f.*, s.name AS state_name,
            a.original_filename AS current_filename,
            a.mime_type AS current_mime_type,
            a.file_size AS current_file_size,
            (SELECT COUNT(*)::int FROM attachments x
              WHERE x.entity_type = 'bmv_library_form' AND x.entity_id = f.id) AS version_count,
            COALESCE((
              SELECT array_agg(t.id::text ORDER BY lower(t.name))
                FROM bmv_library_form_templates ft
                JOIN bmv_workflow_templates t ON t.id = ft.template_id
               WHERE ft.form_id = f.id
            ), ARRAY[]::text[]) AS template_ids,
            COALESCE((
              SELECT array_agg(t.name ORDER BY lower(t.name))
                FROM bmv_library_form_templates ft
                JOIN bmv_workflow_templates t ON t.id = ft.template_id
               WHERE ft.form_id = f.id
            ), ARRAY[]::text[]) AS template_names
       FROM bmv_library_forms f
       JOIN bmv_states s ON s.code = f.state_code
       LEFT JOIN attachments a ON a.id = f.current_attachment_id
      WHERE f.id = $1
      LIMIT 1`,
    [id],
  );
  const form = rows[0];
  if (!form) return null;
  const [attachments, templateRows] = await Promise.all([
    query<BmvDocument>(
      `SELECT a.*, u.name AS uploaded_by_name
         FROM attachments a
         LEFT JOIN users u ON u.id = a.uploaded_by
        WHERE a.entity_type = 'bmv_library_form' AND a.entity_id = $1
        ORDER BY a.created_at DESC, a.id DESC`,
      [id],
    ),
    query<{ template_id: string }>(
      "SELECT template_id FROM bmv_library_form_templates WHERE form_id = $1 ORDER BY template_id",
      [id],
    ),
  ]);
  return {
    ...form,
    attachments,
    template_ids: templateRows.map((row) => row.template_id),
  };
}

export type BmvLibraryFormValues = {
  name: string;
  state_code: string;
  document_type: string;
  workflow_type: string | null;
  description: string | null;
  notes: string | null;
  template_ids: string[];
  active: boolean;
};

export function validateBmvLibraryFormInput(body: Record<string, unknown>): {
  ok: boolean;
  errors: Record<string, string>;
  values: BmvLibraryFormValues;
} {
  const errors: Record<string, string> = {};
  const name = text(body.name);
  if (!name) errors.name = "Form name is required.";
  else if (name.length > 200) errors.name = "Form name must be 200 characters or fewer.";

  const state_code = text(body.state_code).toUpperCase();
  if (!state_code) errors.state_code = "Select a state.";
  else if (!STATE_CODES.includes(state_code)) errors.state_code = "Select a valid US state.";

  const document_type = text(body.document_type);
  if (!document_type) errors.document_type = "Document type is required.";
  else if (document_type.length > 120) errors.document_type = "Document type must be 120 characters or fewer.";

  const workflow_type = optionalText(body.workflow_type);
  if (workflow_type && workflow_type.length > 120) errors.workflow_type = "Workflow type must be 120 characters or fewer.";

  const description = optionalText(body.description);
  if (description && description.length > 5000) errors.description = "Description must be 5000 characters or fewer.";
  const notes = optionalText(body.notes);
  if (notes && notes.length > 5000) errors.notes = "Notes must be 5000 characters or fewer.";

  let active = true;
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") errors.active = "Active must be true or false.";
    else active = body.active;
  }

  const templateIds: string[] = [];
  if (body.template_ids !== undefined) {
    if (!Array.isArray(body.template_ids)) {
      errors.template_ids = "Template associations must be a list.";
    } else {
      for (const raw of body.template_ids) {
        if (typeof raw !== "string" || !isUuid(raw)) {
          errors.template_ids = "One or more template associations are invalid.";
          break;
        }
        if (!templateIds.includes(raw)) templateIds.push(raw);
      }
    }
  }

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: { name, state_code, document_type, workflow_type, description, notes, template_ids: templateIds, active },
  };
}

async function assertLibraryReferences(
  client: PoolClient,
  values: BmvLibraryFormValues,
): Promise<void> {
  await assertStateExists(client, values.state_code, false);
  if (values.template_ids.length > 0) {
    const rows = await client.query<{ id: string }>(
      "SELECT id FROM bmv_workflow_templates WHERE id = ANY($1::uuid[]) AND archived_at IS NULL",
      [values.template_ids],
    );
    if (rows.rows.length !== values.template_ids.length) {
      throw new ApiError(400, "One or more associated workflow templates were not found.", {
        template_ids: "Select valid workflow templates.",
      });
    }
  }
}

export async function createBmvLibraryForm(
  values: BmvLibraryFormValues,
  file: BmvUploadFile,
  actor: BmvActor,
): Promise<BmvLibraryFormDetail> {
  const formId = randomUUID();
  const stored = await storeBmvFile("bmv_library_form", formId, file);
  try {
    await withTransaction(async (client) => {
      await assertLibraryReferences(client, values);
      const attachmentRows = await client.query<{ id: string }>(
        `INSERT INTO attachments
           (entity_type, entity_id, original_filename, storage_path, category, mime_type, file_size, uploaded_by)
         VALUES ('bmv_library_form', $1, $2, $3, 'bmv_form', $4, $5, $6)
         RETURNING id`,
        [formId, stored.originalFilename, stored.pathname, stored.mimeType, file.size, actor.id],
      );
      await client.query(
        `INSERT INTO bmv_library_forms
           (id, name, state_code, document_type, workflow_type, description, notes,
            current_attachment_id, active, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`,
        [
          formId,
          values.name,
          values.state_code,
          values.document_type,
          values.workflow_type,
          values.description,
          values.notes,
          attachmentRows.rows[0].id,
          values.active,
          actor.id,
        ],
      );
      for (const templateId of values.template_ids) {
        await client.query(
          "INSERT INTO bmv_library_form_templates (form_id, template_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
          [formId, templateId],
        );
      }
    });
  } catch (error) {
    await deleteStoredDocument(stored.pathname).catch(() => undefined);
    throw error;
  }
  await recordAuditEvent({
    event_type: "bmv.library_form.created",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { formId, name: values.name, stateCode: values.state_code, filename: stored.originalFilename },
  });
  const form = await getBmvLibraryForm(formId);
  if (!form) throw new ApiError(500, "Unable to load the new library form.");
  return form;
}

export async function updateBmvLibraryForm(
  id: string,
  values: BmvLibraryFormValues,
  actor: BmvActor,
): Promise<BmvLibraryFormDetail> {
  if (!isUuid(id)) throw new ApiError(404, "Library form not found.");
  await withTransaction(async (client) => {
    const existing = await client.query<{ id: string; archived_at: string | null }>(
      "SELECT id, archived_at FROM bmv_library_forms WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!existing.rows[0]) throw new ApiError(404, "Library form not found.");
    if (existing.rows[0].archived_at) throw new ApiError(409, "This library form is archived. Restore it before editing.");
    await assertLibraryReferences(client, values);
    await client.query(
      `UPDATE bmv_library_forms
          SET name = $2, state_code = $3, document_type = $4, workflow_type = $5,
              description = $6, notes = $7, active = $8, updated_by = $9
        WHERE id = $1`,
      [
        id,
        values.name,
        values.state_code,
        values.document_type,
        values.workflow_type,
        values.description,
        values.notes,
        values.active,
        actor.id,
      ],
    );
    await client.query("DELETE FROM bmv_library_form_templates WHERE form_id = $1", [id]);
    for (const templateId of values.template_ids) {
      await client.query(
        "INSERT INTO bmv_library_form_templates (form_id, template_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [id, templateId],
      );
    }
  });
  await recordAuditEvent({
    event_type: "bmv.library_form.updated",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { formId: id, name: values.name, stateCode: values.state_code },
  });
  const form = await getBmvLibraryForm(id);
  if (!form) throw new ApiError(404, "Library form not found.");
  return form;
}

export async function replaceBmvLibraryFormFile(
  id: string,
  file: BmvUploadFile,
  actor: BmvActor,
): Promise<BmvLibraryFormDetail> {
  if (!isUuid(id)) throw new ApiError(404, "Library form not found.");
  const existing = await query<{ id: string; archived_at: string | null; current_attachment_id: string | null }>(
    "SELECT id, archived_at, current_attachment_id FROM bmv_library_forms WHERE id = $1 LIMIT 1",
    [id],
  );
  if (!existing[0]) throw new ApiError(404, "Library form not found.");
  if (existing[0].archived_at) throw new ApiError(409, "This library form is archived. Restore it before replacing the file.");
  const stored = await storeBmvFile("bmv_library_form", id, file);
  try {
    await withTransaction(async (client) => {
      const locked = await client.query<{ id: string; archived_at: string | null }>(
        "SELECT id, archived_at FROM bmv_library_forms WHERE id = $1 FOR UPDATE",
        [id],
      );
      if (!locked.rows[0]) throw new ApiError(404, "Library form not found.");
      if (locked.rows[0].archived_at) throw new ApiError(409, "This library form is archived. Restore it before replacing the file.");
      const attachmentRows = await client.query<{ id: string }>(
        `INSERT INTO attachments
           (entity_type, entity_id, original_filename, storage_path, category, mime_type, file_size, uploaded_by)
         VALUES ('bmv_library_form', $1, $2, $3, 'bmv_form', $4, $5, $6)
         RETURNING id`,
        [id, stored.originalFilename, stored.pathname, stored.mimeType, file.size, actor.id],
      );
      await client.query(
        "UPDATE bmv_library_forms SET current_attachment_id = $2, updated_by = $3 WHERE id = $1",
        [id, attachmentRows.rows[0].id, actor.id],
      );
    });
  } catch (error) {
    await deleteStoredDocument(stored.pathname).catch(() => undefined);
    throw error;
  }
  await recordAuditEvent({
    event_type: "bmv.library_form.replaced",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { formId: id, previousAttachmentId: existing[0].current_attachment_id, filename: stored.originalFilename },
  });
  const form = await getBmvLibraryForm(id);
  if (!form) throw new ApiError(404, "Library form not found.");
  return form;
}

export async function archiveBmvLibraryForm(
  id: string,
  archived: boolean,
  actor: BmvActor,
): Promise<BmvLibraryFormDetail> {
  if (!isUuid(id)) throw new ApiError(404, "Library form not found.");
  const rows = await query<{ id: string }>(
    `UPDATE bmv_library_forms
        SET archived_at = CASE WHEN $2 THEN now() ELSE NULL END,
            archived_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END,
            active = CASE WHEN $2 THEN false ELSE true END,
            updated_by = $3
      WHERE id = $1
      RETURNING id`,
    [id, archived, actor.id],
  );
  if (!rows[0]) throw new ApiError(404, "Library form not found.");
  await recordAuditEvent({
    event_type: archived ? "bmv.library_form.archived" : "bmv.library_form.restored",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { formId: id },
  });
  const form = await getBmvLibraryForm(id);
  if (!form) throw new ApiError(404, "Library form not found.");
  return form;
}
