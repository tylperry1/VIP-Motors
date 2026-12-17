import type { PoolClient, QueryResultRow } from "pg";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { DEADLINE_PAYMENT_STATUSES, PAYMENT_METHODS, US_STATES } from "./constants";
import { query, withTransaction } from "./db";
import type { SessionUser } from "./auth";
import { applyCustomerTransferCompletion } from "./titles";
import { businessDateIso } from "./timezone";
import {
  DEADLINE_PRIORITY_META,
  DEFAULT_DEADLINE_SETTINGS,
  TAG_COUNTING_METHOD_OPTIONS,
  TAG_START_EVENT_OPTIONS,
  addCalendarDays,
  buildDeadlinePriority,
  compareDeadlines,
  computeDeadlineCore,
  isIsoDate,
  ruleStartDate,
  ruleStartEventLabel,
  ruleValidityInCalendarDays,
  ruleValidityLabel,
  type DeadlineComputation,
  type DeadlinePriority,
  type DeadlineSettings,
  type DateRiskPriority,
  type TagRuleLike,
} from "./title-deadline-calc";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { isUuid, optionalDate, optionalText, text, validDateString } from "./validation";

/* ------------------------------------------------------------------ types */

export type TempTagRule = {
  id: string;
  state_code: string;
  state_name: string;
  tag_type: string;
  tag_type_label: string;
  default_validity_days: number;
  counting_method: "calendar_days" | "hours";
  start_event: string;
  effective_date: string;
  last_verified_date: string;
  source_url: string;
  admin_notes: string | null;
  active: boolean;
  is_default: boolean;
  version: number;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
};

export type TempTagRuleVersion = {
  id: string;
  rule_id: string;
  version: number;
  state_code: string;
  state_name: string;
  tag_type: string;
  tag_type_label: string;
  default_validity_days: number;
  counting_method: string;
  start_event: string;
  effective_date: string;
  last_verified_date: string;
  source_url: string;
  admin_notes: string | null;
  active: boolean;
  is_default: boolean;
  change_reason: string | null;
  changed_by: string | null;
  changed_by_name: string | null;
  changed_at: string;
};

export type TagRuleSnapshot = {
  rule_id: string;
  version: number;
  state_code: string;
  state_name: string;
  tag_type: string;
  tag_type_label: string;
  default_validity_days: number;
  counting_method: string;
  start_event: string;
  effective_date: string;
  last_verified_date: string;
  source_url: string;
  admin_notes: string | null;
};

export type DeadlineRowBase = {
  id: string;
  vehicle_id: string;
  customer_id: string | null;
  customer_name: string | null;
  deal_number: string | null;
  status: string;
  notes: string | null;
  date_requested: string;
  date_submitted: string | null;
  bmv_receipt: string | null;
  date_completed: string | null;
  current_title_state: string | null;
  destination_title_state: string | null;
  dealership_location_id: string | null;
  assigned_employee_id: string | null;
  purchase_state: string | null;
  purchase_date: string | null;
  delivery_date: string | null;
  tag_rule_id: string | null;
  tag_rule_snapshot: TagRuleSnapshot | null;
  tag_type: string | null;
  tag_type_label: string | null;
  tag_start_event: string | null;
  tag_start_date: string | null;
  temp_tag_issue_date: string | null;
  temp_tag_number: string | null;
  tag_expiration_date: string | null;
  tag_expiration_type: "actual" | "estimated" | null;
  tag_expiration_estimated_date: string | null;
  tag_expiration_overridden: boolean;
  tag_expiration_verified_at: string | null;
  tag_expiration_verified_by: string | null;
  tag_confirmed: boolean;
  payment_window_days: number;
  safety_buffer_days: number;
  settings_snapshot: Record<string, unknown> | null;
  preferred_completion_date: string | null;
  latest_safe_completion_date: string | null;
  target_completion_date: string | null;
  target_completion_override_date: string | null;
  target_completion_overridden: boolean;
  safety_buffer_override_days: number | null;
  payment_window_conflict: boolean;
  missing_tag_expiration: boolean;
  original_purchase_date: string | null;
  original_tag_expiration_date: string | null;
  payment_status: string;
  date_received: string | null;
  payment_method: string | null;
  payment_notes: string | null;
  customer_documents_missing: string | null;
  dealership_location_name_snapshot: string | null;
  deadline_initialized: boolean;
  created_at: string;
  updated_at: string;
  amount_due_value: number;
  amount_received_value: number;
  display_customer_name: string | null;
  vin: string;
  vehicle_label: string;
  vehicle_year: number;
  vehicle_make: string;
  vehicle_model: string;
  dealership_location: string | null;
  assigned_employee_name: string | null;
  completion_record_id: string | null;
  actual_completion_date: string | null;
  completed_by_employee_id: string | null;
  completed_by_name: string | null;
  completion_notes: string | null;
  has_completion_record: boolean;
  tag_photo_count: number;
};

export type DeadlineRecord = DeadlineRowBase & {
  amount_due: number;
  amount_received: number;
  priority: DeadlinePriority;
  priorityLabel: string;
  priorityMeta: (typeof DEADLINE_PRIORITY_META)[DeadlinePriority];
  datePriority: DateRiskPriority;
  datePriorityLabel: string;
  datePriorityColorName: string;
  dateComputation: DeadlineComputation;
  isWaitingOnCustomer: boolean;
  waitingItems: string[];
  waitingReason: string | null;
  isCompleted: boolean;
  completedWithRecord: boolean;
  completionMissing: boolean;
  paymentStatusLabel: string;
  remainingBalance: number;
  deadlineNotes: string[];
  daysRemaining: number | null;
  daysUntilTagExpiration: number | null;
  tagExpired: boolean;
  targetPassed: boolean;
  insufficientSafeTime: boolean;
  usedSafetyBufferDays: number;
  ruleSummary: string | null;
};

export type DeadlineCalculation = {
  id: string;
  transfer_id: string;
  purchase_date: string | null;
  delivery_date: string | null;
  tag_expiration_date: string | null;
  tag_expiration_type: string | null;
  state_code: string | null;
  tag_type: string | null;
  tag_rule_snapshot: TagRuleSnapshot | null;
  payment_window_days: number;
  safety_buffer_days: number;
  due_soon_days: number | null;
  urgent_days: number | null;
  preferred_completion_date: string | null;
  latest_safe_completion_date: string | null;
  target_completion_date: string | null;
  payment_window_conflict: boolean;
  missing_tag_expiration: boolean;
  is_current: boolean;
  trigger: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

export type DeadlineOverride = {
  id: string;
  transfer_id: string;
  field: string;
  original_calculated_value: string | null;
  previous_value: string | null;
  new_value: string;
  reason: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

export type DeadlinePaymentRecord = {
  id: string;
  transfer_id: string;
  payment_status: string;
  amount_due: number;
  amount_received: number;
  date_received: string | null;
  payment_method: string | null;
  payment_notes: string | null;
  recorded_by: string | null;
  recorded_by_name: string | null;
  created_at: string;
};

export type TitleCompletionRecord = {
  id: string;
  transfer_id: string;
  actual_completion_date: string;
  completed_by_employee_id: string | null;
  completed_by_name: string | null;
  completion_notes: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
};

export type TemporaryTagRecord = {
  id: string;
  transfer_id: string;
  vehicle_id: string | null;
  purchase_state: string | null;
  tag_rule_id: string | null;
  tag_rule_version: number | null;
  tag_rule_snapshot: TagRuleSnapshot | null;
  tag_type: string | null;
  tag_type_label: string | null;
  tag_start_event: string | null;
  tag_start_date: string | null;
  temp_tag_issue_date: string | null;
  temp_tag_number: string | null;
  actual_expiration_date: string | null;
  estimated_expiration_date: string | null;
  effective_expiration_date: string | null;
  expiration_type: "actual" | "estimated" | null;
  confirmed: boolean;
  attachment_id: string | null;
  is_current: boolean;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

export type DeadlineActivity = {
  id: string;
  transfer_id: string;
  activity_type: string;
  description: string;
  metadata: Record<string, unknown> | null;
  actor_id: string | null;
  actor_name: string | null;
  created_at: string;
};

export type DeadlineDetail = {
  record: DeadlineRecord;
  calculations: DeadlineCalculation[];
  overrides: DeadlineOverride[];
  payments: DeadlinePaymentRecord[];
  completion: TitleCompletionRecord | null;
  tagRecords: TemporaryTagRecord[];
  activity: DeadlineActivity[];
};

export type DeadlineFilters = {
  search?: string;
  priority?: string;
  state?: string;
  employeeId?: string;
  dealershipLocationId?: string;
  dateFrom?: string;
  dateTo?: string;
  locationScope?: LocationScope;
  vehicleId?: string;
  customerId?: string;
  transferId?: string;
  ids?: string[];
};

/* ------------------------------------------------------------------ helpers */

async function runQuery<T extends QueryResultRow>(
  client: PoolClient | null,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  if (client) {
    const result = await client.query(sql, params);
    return result.rows as T[];
  }
  return query<T>(sql, params);
}

function toBool(value: unknown): boolean {
  return value === true || value === "true" || value === "t" || value === "1";
}

function optionalBoolean(value: unknown): boolean | null {
  if (value === true || value === "true" || value === "on" || value === "1") return true;
  if (value === false || value === "false" || value === "off" || value === "0") return false;
  return null;
}

function stateName(code: string | null | undefined): string {
  if (!code) return "—";
  return US_STATES.find((state) => state.code === code.toUpperCase())?.name ?? code.toUpperCase();
}

export function ruleSnapshotFromRule(rule: TempTagRule): TagRuleSnapshot {
  return {
    rule_id: rule.id,
    version: rule.version,
    state_code: rule.state_code,
    state_name: rule.state_name,
    tag_type: rule.tag_type,
    tag_type_label: rule.tag_type_label,
    default_validity_days: Number(rule.default_validity_days),
    counting_method: rule.counting_method,
    start_event: rule.start_event,
    effective_date: rule.effective_date,
    last_verified_date: rule.last_verified_date,
    source_url: rule.source_url,
    admin_notes: rule.admin_notes,
  };
}

export async function logDeadlineActivity(
  client: PoolClient,
  transferId: string,
  activityType: string,
  description: string,
  actorId: string | null,
  metadata: Record<string, unknown> | null = null,
): Promise<void> {
  await client.query(
    `INSERT INTO title_deadline_activity_history (transfer_id, activity_type, description, metadata, actor_id)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [transferId, activityType, description, metadata ? JSON.stringify(metadata) : null, actorId],
  );
}

/* ------------------------------------------------------------------ settings */

export async function getDeadlineSettings(client: PoolClient | null = null): Promise<DeadlineSettings> {
  const rows = await runQuery<{
    payment_window_days: number;
    safety_buffer_days: number;
    due_soon_days: number;
    urgent_days: number;
  }>(
    client,
    `SELECT payment_window_days, safety_buffer_days, due_soon_days, urgent_days
       FROM title_deadline_settings WHERE id = 1 LIMIT 1`,
  );
  const row = rows[0];
  if (!row) return { ...DEFAULT_DEADLINE_SETTINGS };
  return {
    payment_window_days: Number(row.payment_window_days),
    safety_buffer_days: Number(row.safety_buffer_days),
    due_soon_days: Number(row.due_soon_days),
    urgent_days: Number(row.urgent_days),
  };
}

export async function updateDeadlineSettings(
  input: Record<string, unknown>,
  userId: string,
): Promise<DeadlineSettings> {
  const errors: Record<string, string> = {};
  const readInt = (key: string, label: string, min: number, max: number): number => {
    const raw = input[key];
    const value = typeof raw === "number" ? raw : Number(text(raw));
    if (!Number.isInteger(value) || value < min || value > max) {
      errors[key] = `${label} must be a whole number between ${min} and ${max}.`;
      return min;
    }
    return value;
  };
  const paymentWindow = readInt("payment_window_days", "Customer payment window (days)", 1, 365);
  const safetyBuffer = readInt("safety_buffer_days", "Safety buffer before tag expiration (days)", 0, 180);
  const dueSoon = readInt("due_soon_days", "Due Soon threshold (days)", 0, 180);
  const urgent = readInt("urgent_days", "Urgent threshold (days)", 0, 90);
  if (dueSoon < urgent && !errors.due_soon_days) {
    errors.due_soon_days = "Due Soon threshold must be greater than or equal to the Urgent threshold.";
  }
  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, "Please correct the highlighted settings.", errors);
  }
  await query(
    `UPDATE title_deadline_settings
        SET payment_window_days = $1, safety_buffer_days = $2, due_soon_days = $3,
            urgent_days = $4, updated_by = $5, updated_at = now()
      WHERE id = 1`,
    [paymentWindow, safetyBuffer, dueSoon, urgent, userId],
  );
  await recordAuditEvent({
    event_type: "title_deadline.settings_updated",
    actorId: userId,
    details: {
      payment_window_days: paymentWindow,
      safety_buffer_days: safetyBuffer,
      due_soon_days: dueSoon,
      urgent_days: urgent,
    },
  });
  return getDeadlineSettings();
}

/* ------------------------------------------------------------------ tag rules */

export async function listTagRules(options: { includeInactive?: boolean } = {}): Promise<TempTagRule[]> {
  return query<TempTagRule>(
    `SELECT * FROM temp_tag_rules
      ${options.includeInactive ? "" : "WHERE active = true"}
      ORDER BY state_code ASC, is_default DESC, tag_type_label ASC`,
  );
}

export async function listTagRuleStates(): Promise<{ state_code: string; state_name: string }[]> {
  return query<{ state_code: string; state_name: string }>(
    `SELECT DISTINCT upper(state_code) AS state_code, state_name
       FROM temp_tag_rules ORDER BY state_name ASC`,
  );
}

export async function listTagRuleVersions(ruleId: string): Promise<TempTagRuleVersion[]> {
  if (!isUuid(ruleId)) return [];
  return query<TempTagRuleVersion>(
    `SELECT v.*, u.name AS changed_by_name
       FROM temp_tag_rule_versions v
       LEFT JOIN users u ON u.id = v.changed_by
      WHERE v.rule_id = $1
      ORDER BY v.version DESC`,
    [ruleId],
  );
}

export async function getTagRuleDetail(id: string): Promise<{ rule: TempTagRule; versions: TempTagRuleVersion[] } | null> {
  if (!isUuid(id)) return null;
  const rows = await query<TempTagRule>("SELECT * FROM temp_tag_rules WHERE id = $1 LIMIT 1", [id]);
  if (!rows[0]) return null;
  return { rule: rows[0], versions: await listTagRuleVersions(id) };
}

function normalizeTagTypeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
}

function validateRuleInput(
  input: Record<string, unknown>,
  base?: TempTagRule,
): { values: Omit<TempTagRule, "id" | "created_by" | "created_at" | "updated_by" | "updated_at" | "version">; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const pick = (key: string) => (Object.prototype.hasOwnProperty.call(input, key) ? input[key] : undefined);

  const rawState = pick("state_code") !== undefined ? text(input.state_code) : base?.state_code ?? "";
  const stateCode = rawState.toUpperCase();
  const knownState = US_STATES.find((state) => state.code === stateCode);
  if (!knownState) errors.state_code = "Select a valid 2-letter US state.";
  const state_name = knownState
    ? knownState.name
    : (pick("state_name") !== undefined ? text(input.state_name) : base?.state_name ?? "") || stateCode;

  const rawLabel = pick("tag_type_label") !== undefined ? text(input.tag_type_label) : base?.tag_type_label ?? "";
  if (!rawLabel) errors.tag_type_label = "Enter a tag or permit type name.";
  if (rawLabel.length > 140) errors.tag_type_label = "Tag type name must be 140 characters or fewer.";

  const rawSlug = pick("tag_type") !== undefined ? text(input.tag_type) : base?.tag_type ?? "";
  const tag_type = normalizeTagTypeSlug(rawSlug || rawLabel);
  if (!tag_type) errors.tag_type = "Enter a tag type. A short code is generated from the tag type name when left blank.";

  const validityRaw = pick("default_validity_days") !== undefined ? input.default_validity_days : base?.default_validity_days;
  const default_validity_days = typeof validityRaw === "number" ? validityRaw : Number(text(validityRaw));
  if (!Number.isInteger(default_validity_days) || default_validity_days < 1 || default_validity_days > 1000) {
    errors.default_validity_days = "Default validity must be a whole number between 1 and 1000.";
  }

  const countingRaw = pick("counting_method") !== undefined ? text(input.counting_method) : base?.counting_method ?? "calendar_days";
  if (!TAG_COUNTING_METHOD_OPTIONS.some((option) => option.value === countingRaw)) {
    errors.counting_method = "Select calendar days or hours.";
  }

  const startRaw = pick("start_event") !== undefined ? text(input.start_event) : base?.start_event ?? "";
  if (!TAG_START_EVENT_OPTIONS.some((option) => option.value === startRaw)) {
    errors.start_event = "Select the calculation starting event.";
  }

  const effectiveRaw = pick("effective_date") !== undefined ? text(input.effective_date) : base?.effective_date ?? "";
  const effective_date = validDateString(effectiveRaw) ? effectiveRaw : "";
  if (!effective_date) errors.effective_date = "Enter a valid effective date.";

  const verifiedRaw = pick("last_verified_date") !== undefined ? text(input.last_verified_date) : base?.last_verified_date ?? "";
  const last_verified_date = validDateString(verifiedRaw) ? verifiedRaw : "";
  if (!last_verified_date) errors.last_verified_date = "Enter a valid last verified date.";

  const source_url = (pick("source_url") !== undefined ? text(input.source_url) : base?.source_url ?? "").slice(0, 1000);
  if (!source_url) errors.source_url = "Enter the official source URL.";
  else if (!/^https?:\/\/[^\s]+$/i.test(source_url)) errors.source_url = "Enter a complete http:// or https:// source URL.";

  const admin_notes_raw = pick("admin_notes") !== undefined ? optionalText(input.admin_notes) : base?.admin_notes ?? null;
  if (admin_notes_raw && admin_notes_raw.length > 5000) errors.admin_notes = "Administrator notes must be 5000 characters or fewer.";

  const activeParsed = pick("active") !== undefined ? optionalBoolean(input.active) : null;
  const active = activeParsed === null ? base?.active ?? true : activeParsed;
  const defaultParsed = pick("is_default") !== undefined ? optionalBoolean(input.is_default) : null;
  const is_default = defaultParsed === null ? base?.is_default ?? false : defaultParsed;

  return {
    errors,
    values: {
      state_code: stateCode,
      state_name,
      tag_type,
      tag_type_label: rawLabel,
      default_validity_days: Number.isFinite(default_validity_days) ? default_validity_days : 0,
      counting_method: (countingRaw === "hours" ? "hours" : "calendar_days") as "calendar_days" | "hours",
      start_event: startRaw,
      effective_date,
      last_verified_date,
      source_url,
      admin_notes: admin_notes_raw,
      active,
      is_default,
    },
  };
}

export async function createTagRule(input: Record<string, unknown>, userId: string): Promise<TempTagRule> {
  const { values, errors } = validateRuleInput(input);
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Please correct the highlighted rule fields.", errors);
  return withTransaction(async (client) => {
    if (values.is_default) {
      await client.query(
        "UPDATE temp_tag_rules SET is_default = false WHERE upper(state_code) = upper($1) AND is_default = true",
        [values.state_code],
      );
    }
    let inserted;
    try {
      inserted = await client.query<TempTagRule>(
        `INSERT INTO temp_tag_rules
           (state_code, state_name, tag_type, tag_type_label, default_validity_days, counting_method,
            start_event, effective_date, last_verified_date, source_url, admin_notes, active, is_default,
            version, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1,$14,$14)
         RETURNING *`,
        [
          values.state_code,
          values.state_name,
          values.tag_type,
          values.tag_type_label,
          values.default_validity_days,
          values.counting_method,
          values.start_event,
          values.effective_date,
          values.last_verified_date,
          values.source_url,
          values.admin_notes,
          values.active,
          values.is_default,
          userId,
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new ApiError(409, "A rule for this state and tag type already exists.", {
          tag_type: "A rule for this state and tag type already exists.",
        });
      }
      throw error;
    }
    const rule = inserted.rows[0];
    await client.query(
      `INSERT INTO temp_tag_rule_versions
         (rule_id, version, state_code, state_name, tag_type, tag_type_label, default_validity_days,
          counting_method, start_event, effective_date, last_verified_date, source_url, admin_notes,
          active, is_default, change_reason, changed_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        rule.id,
        1,
        rule.state_code,
        rule.state_name,
        rule.tag_type,
        rule.tag_type_label,
        rule.default_validity_days,
        rule.counting_method,
        rule.start_event,
        rule.effective_date,
        rule.last_verified_date,
        rule.source_url,
        rule.admin_notes,
        rule.active,
        rule.is_default,
        "Rule created",
        userId,
      ],
    );
    await recordAuditEvent({
      event_type: "title_deadline.tag_rule_created",
      actorId: userId,
      details: { ruleId: rule.id, state: rule.state_code, tag_type: rule.tag_type },
    });
    return rule;
  });
}

export async function updateTagRule(
  id: string,
  input: Record<string, unknown>,
  userId: string,
): Promise<TempTagRule> {
  if (!isUuid(id)) throw new ApiError(404, "Temporary tag rule not found.");
  return withTransaction(async (client) => {
    const existingRows = await client.query<TempTagRule>("SELECT * FROM temp_tag_rules WHERE id = $1 FOR UPDATE", [id]);
    const existing = existingRows.rows[0];
    if (!existing) throw new ApiError(404, "Temporary tag rule not found.");
    const { values, errors } = validateRuleInput(input, existing);
    if (Object.keys(errors).length > 0) throw new ApiError(400, "Please correct the highlighted rule fields.", errors);
    const version = Number(existing.version) + 1;
    const reason = optionalText(input.change_reason);

    if (values.is_default) {
      await client.query(
        "UPDATE temp_tag_rules SET is_default = false WHERE upper(state_code) = upper($1) AND id <> $2 AND is_default = true",
        [values.state_code, id],
      );
    }
    let updated;
    try {
      updated = await client.query<TempTagRule>(
        `UPDATE temp_tag_rules
            SET state_code = $2, state_name = $3, tag_type = $4, tag_type_label = $5,
                default_validity_days = $6, counting_method = $7, start_event = $8,
                effective_date = $9, last_verified_date = $10, source_url = $11,
                admin_notes = $12, active = $13, is_default = $14, version = $15, updated_by = $16
          WHERE id = $1
          RETURNING *`,
        [
          id,
          values.state_code,
          values.state_name,
          values.tag_type,
          values.tag_type_label,
          values.default_validity_days,
          values.counting_method,
          values.start_event,
          values.effective_date,
          values.last_verified_date,
          values.source_url,
          values.admin_notes,
          values.active,
          values.is_default,
          version,
          userId,
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new ApiError(409, "Another rule already uses this state and tag type.", {
          tag_type: "Another rule already uses this state and tag type.",
        });
      }
      throw error;
    }
    const rule = updated.rows[0];
    await client.query(
      `INSERT INTO temp_tag_rule_versions
         (rule_id, version, state_code, state_name, tag_type, tag_type_label, default_validity_days,
          counting_method, start_event, effective_date, last_verified_date, source_url, admin_notes,
          active, is_default, change_reason, changed_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        rule.id,
        version,
        rule.state_code,
        rule.state_name,
        rule.tag_type,
        rule.tag_type_label,
        rule.default_validity_days,
        rule.counting_method,
        rule.start_event,
        rule.effective_date,
        rule.last_verified_date,
        rule.source_url,
        rule.admin_notes,
        rule.active,
        rule.is_default,
        reason ?? "Rule updated",
        userId,
      ],
    );
    await recordAuditEvent({
      event_type: "title_deadline.tag_rule_updated",
      actorId: userId,
      details: {
        ruleId: rule.id,
        state: rule.state_code,
        tag_type: rule.tag_type,
        version,
        active: rule.active,
        default_validity_days: rule.default_validity_days,
      },
    });
    return rule;
  });
}

/* ------------------------------------------------------------------ preparation */

export type DeadlineInputValues = {
  purchase_state: string | null;
  purchase_date: string | null;
  delivery_date: string | null;
  tag_type: string | null;
  tag_rule_id: string | null;
  temp_tag_issue_date: string | null;
  temp_tag_number: string | null;
  actual_expiration_date: string | null;
  tag_confirmed: boolean;
  assigned_employee_id: string | null;
  customer_documents_missing: string | null;
  actual_expiration_date_provided?: boolean;
};

export type ExistingDeadlineFields = {
  purchase_state: string | null;
  purchase_date: string | null;
  delivery_date: string | null;
  tag_rule_id: string | null;
  tag_rule_snapshot: TagRuleSnapshot | null;
  tag_type: string | null;
  tag_type_label: string | null;
  tag_start_event: string | null;
  tag_start_date: string | null;
  temp_tag_issue_date: string | null;
  temp_tag_number: string | null;
  tag_expiration_date: string | null;
  tag_expiration_type: "actual" | "estimated" | null;
  tag_expiration_estimated_date: string | null;
  tag_expiration_overridden: boolean;
  tag_expiration_verified_at: string | null;
  tag_expiration_verified_by: string | null;
  tag_confirmed: boolean;
  payment_window_days: number;
  safety_buffer_days: number;
  settings_snapshot: Record<string, unknown> | null;
  preferred_completion_date: string | null;
  latest_safe_completion_date: string | null;
  target_completion_date: string | null;
  target_completion_override_date: string | null;
  target_completion_overridden: boolean;
  safety_buffer_override_days: number | null;
  payment_window_conflict: boolean;
  missing_tag_expiration: boolean;
  original_purchase_date: string | null;
  original_tag_expiration_date: string | null;
  customer_documents_missing: string | null;
  deadline_initialized: boolean;
};

export type PreparedDeadlineColumns = {
  purchase_state: string | null;
  purchase_date: string | null;
  delivery_date: string | null;
  tag_rule_id: string | null;
  tag_rule_snapshot: TagRuleSnapshot | null;
  tag_type: string | null;
  tag_type_label: string | null;
  tag_start_event: string | null;
  tag_start_date: string | null;
  temp_tag_issue_date: string | null;
  temp_tag_number: string | null;
  tag_expiration_date: string | null;
  tag_expiration_type: "actual" | "estimated" | null;
  tag_expiration_estimated_date: string | null;
  tag_expiration_overridden: boolean;
  tag_expiration_verified_at: string | null;
  tag_expiration_verified_by: string | null;
  tag_confirmed: boolean;
  payment_window_days: number;
  safety_buffer_days: number;
  settings_snapshot: Record<string, unknown>;
  preferred_completion_date: string | null;
  latest_safe_completion_date: string | null;
  target_completion_date: string | null;
  target_completion_override_date: string | null;
  target_completion_overridden: boolean;
  safety_buffer_override_days: number | null;
  payment_window_conflict: boolean;
  missing_tag_expiration: boolean;
  original_purchase_date: string | null;
  original_tag_expiration_date: string | null;
  customer_documents_missing: string | null;
  assigned_employee_id: string | null;
  deadline_initialized: boolean;
  computation: DeadlineComputation;
  actual_expiration_date: string | null;
  usedSettings: DeadlineSettings;
};

export function deadlineInputsChanged(
  existing: ExistingDeadlineFields | null,
  values: DeadlineInputValues,
): boolean {
  if (!existing) return true;
  if (!existing.deadline_initialized) {
    return Boolean(values.purchase_state || values.purchase_date || values.actual_expiration_date || values.tag_rule_id || values.tag_type);
  }
  const existingActual = existing.tag_expiration_type === "actual" ? existing.tag_expiration_date ?? null : null;
  const submittedActual = values.actual_expiration_date_provided === false ? existingActual : values.actual_expiration_date ?? null;
  if ((existing.purchase_state ?? null) !== (values.purchase_state ?? null)) return true;
  if ((existing.purchase_date ?? null) !== (values.purchase_date ?? null)) return true;
  if ((existing.delivery_date ?? null) !== (values.delivery_date ?? null)) return true;
  if ((existing.temp_tag_issue_date ?? null) !== (values.temp_tag_issue_date ?? null)) return true;
  if ((existing.temp_tag_number ?? null) !== (values.temp_tag_number ?? null)) return true;
  if ((existing.tag_rule_id ?? null) !== (values.tag_rule_id ?? null)) return true;
  if ((existing.tag_type ?? null) !== (values.tag_type ?? null)) return true;
  if ((existingActual ?? null) !== (submittedActual ?? null)) return true;
  return false;
}

export async function prepareDeadlineFields(
  client: PoolClient,
  input: DeadlineInputValues,
  existing: ExistingDeadlineFields | null,
  userId: string | null,
  settingsOverride?: DeadlineSettings,
): Promise<PreparedDeadlineColumns> {
  const settings = settingsOverride ?? (await getDeadlineSettings(client));
  const purchaseState = input.purchase_state ? input.purchase_state.toUpperCase() : null;
  const purchaseDate = isIsoDate(input.purchase_date) ? input.purchase_date : null;
  const deliveryDate = isIsoDate(input.delivery_date) ? input.delivery_date : null;
  const issueDate = isIsoDate(input.temp_tag_issue_date) ? input.temp_tag_issue_date : null;
  const tagTypeInputRaw = input.tag_type ? input.tag_type.trim() : null;
  const requestedRuleId = input.tag_rule_id && isUuid(input.tag_rule_id) ? input.tag_rule_id : null;

  const basePaymentWindow =
    existing && existing.deadline_initialized ? Number(existing.payment_window_days) : Number(settings.payment_window_days);
  const baseSafetyBuffer =
    existing && existing.deadline_initialized ? Number(existing.safety_buffer_days) : Number(settings.safety_buffer_days);

  let snapshot: TagRuleSnapshot | null = null;
  let tagType: string | null = null;
  let tagTypeLabel: string | null = null;

  const unknownTag = tagTypeInputRaw === "unknown" || tagTypeInputRaw === "__unknown__";
  if (unknownTag) {
    tagType = "unknown";
    tagTypeLabel = "Not sure / rule not configured";
  } else {
    const existingSnapshot = existing?.tag_rule_snapshot ?? null;
    const sameState = Boolean(existing && purchaseState && existing.purchase_state === purchaseState);
    const requestedRuleMatchesExisting = Boolean(requestedRuleId && existing && existing.tag_rule_id === requestedRuleId);
    const tagTypeMatchesExisting = Boolean(
      !requestedRuleId &&
        existing &&
        existing.tag_type &&
        existing.tag_type !== "unknown" &&
        (tagTypeInputRaw === null || tagTypeInputRaw === existing.tag_type) &&
        sameState,
    );
    const reuseExisting =
      Boolean(existingSnapshot) &&
      existing?.tag_type !== "unknown" &&
      (requestedRuleMatchesExisting || tagTypeMatchesExisting) &&
      (!purchaseState || existing?.purchase_state === purchaseState);

    if (reuseExisting && existingSnapshot) {
      snapshot = existingSnapshot;
      tagType = existing?.tag_type ?? snapshot.tag_type;
      tagTypeLabel = existing?.tag_type_label ?? snapshot.tag_type_label;
    } else {
      let rule: TempTagRule | null = null;
      if (requestedRuleId) {
        const rows = await client.query<TempTagRule>("SELECT * FROM temp_tag_rules WHERE id = $1 LIMIT 1", [requestedRuleId]);
        rule = rows.rows[0] ?? null;
        if (!rule) {
          throw new ApiError(400, "Selected temporary tag rule was not found.", {
            tag_rule_id: "Select a valid temporary tag type.",
          });
        }
        if (purchaseState && rule.state_code.toUpperCase() !== purchaseState) {
          throw new ApiError(400, "Temporary tag rule does not match the purchase state.", {
            tag_rule_id: "Select a tag type for the purchase state.",
          });
        }
      } else if (tagTypeInputRaw) {
        if (!purchaseState) {
          throw new ApiError(400, "Select the purchase state before choosing a temporary tag type.", {
            purchase_state: "Select the purchase state.",
          });
        }
        const rows = await client.query<TempTagRule>(
          `SELECT * FROM temp_tag_rules
            WHERE upper(state_code) = upper($1) AND lower(tag_type) = lower($2)
            LIMIT 1`,
          [purchaseState, tagTypeInputRaw],
        );
        rule = rows.rows[0] ?? null;
        if (!rule) {
          throw new ApiError(400, "Temporary tag type was not found for the purchase state.", {
            tag_type: "Select a valid temporary tag type for the purchase state.",
          });
        }
      } else if (purchaseState) {
        const rows = await client.query<TempTagRule>(
          `SELECT * FROM temp_tag_rules
            WHERE upper(state_code) = upper($1) AND active = true
            ORDER BY is_default DESC, tag_type_label ASC
            LIMIT 1`,
          [purchaseState],
        );
        rule = rows.rows[0] ?? null;
      }
      if (rule) {
        snapshot = ruleSnapshotFromRule(rule);
        tagType = rule.tag_type;
        tagTypeLabel = rule.tag_type_label;
      }
    }
  }

  const startEvent = snapshot?.start_event ?? null;
  const startDate = snapshot
    ? ruleStartDate(startEvent, { purchaseDate, deliveryDate, issueDate })
    : null;
  const estimatedDate =
    snapshot && startDate ? addCalendarDays(startDate, ruleValidityInCalendarDays(snapshot as TagRuleLike)) : null;
  const deadlineInitializedEarly = Boolean(purchaseState && purchaseDate);
  const tagTypeUncertain = unknownTag || !snapshot || Boolean(snapshot && !startDate);
  if (deadlineInitializedEarly && tagTypeUncertain && !isIsoDate(input.actual_expiration_date) && !input.tag_confirmed) {
    throw new ApiError(400, "Confirm the temporary tag type and calculation starting event before saving.", {
      tag_confirmed:
        "Confirm the tag type and starting event, or enter the actual printed expiration date. The system will not guess.",
    });
  }

  const actualSubmitted = isIsoDate(input.actual_expiration_date) ? input.actual_expiration_date : null;
  const preserveActual =
    !input.actual_expiration_date_provided &&
    existing?.tag_expiration_type === "actual" &&
    isIsoDate(existing.tag_expiration_date)
      ? existing.tag_expiration_date
      : null;
  const actualDate = actualSubmitted ?? preserveActual;
  const preserveOverrideEstimate =
    !actualDate &&
    existing?.tag_expiration_overridden &&
    existing.tag_expiration_type === "estimated" &&
    isIsoDate(existing.tag_expiration_date)
      ? existing.tag_expiration_date
      : null;

  let effectiveExpiration: string | null = null;
  let expirationType: "actual" | "estimated" | null = null;
  let verifiedAt: string | null = null;
  let verifiedBy: string | null = null;
  let expirationOverridden = false;

  if (actualDate) {
    effectiveExpiration = actualDate;
    expirationType = "actual";
    verifiedAt = new Date().toISOString();
    verifiedBy = userId;
    expirationOverridden = Boolean(
      existing?.tag_expiration_overridden &&
        existing.tag_expiration_type === "actual" &&
        existing.tag_expiration_date === actualDate,
    );
  } else if (preserveOverrideEstimate) {
    effectiveExpiration = preserveOverrideEstimate;
    expirationType = "estimated";
    expirationOverridden = true;
  } else if (estimatedDate) {
    effectiveExpiration = estimatedDate;
    expirationType = "estimated";
  }

  const deadlineInitialized = deadlineInitializedEarly;
  const originalPurchaseDate = existing?.original_purchase_date ?? (deadlineInitialized ? purchaseDate : null);
  const originalTagExpirationDate =
    existing?.original_tag_expiration_date ?? (effectiveExpiration && !expirationOverridden ? effectiveExpiration : null);

  const targetOverrideDate = existing?.target_completion_override_date ?? null;
  const safetyBufferOverrideDays =
    existing?.safety_buffer_override_days === null || existing?.safety_buffer_override_days === undefined
      ? null
      : Number(existing.safety_buffer_override_days);

  const computation = computeDeadlineCore({
    purchaseDate,
    tagExpirationDate: effectiveExpiration,
    targetOverrideDate,
    safetyBufferOverrideDays,
    settings: {
      payment_window_days: basePaymentWindow,
      safety_buffer_days: baseSafetyBuffer,
      due_soon_days: settings.due_soon_days,
      urgent_days: settings.urgent_days,
    },
    today: businessDateIso(),
  });

  const settingsSnapshot =
    existing?.settings_snapshot && Object.keys(existing.settings_snapshot).length > 0
      ? existing.settings_snapshot
      : {
          payment_window_days: basePaymentWindow,
          safety_buffer_days: baseSafetyBuffer,
          due_soon_days: settings.due_soon_days,
          urgent_days: settings.urgent_days,
          captured_at: new Date().toISOString(),
        };

  return {
    purchase_state: purchaseState,
    purchase_date: purchaseDate,
    delivery_date: deliveryDate,
    tag_rule_id: snapshot?.rule_id ?? null,
    tag_rule_snapshot: snapshot,
    tag_type: tagType,
    tag_type_label: tagTypeLabel,
    tag_start_event: startEvent,
    tag_start_date: startDate,
    temp_tag_issue_date: issueDate,
    temp_tag_number: input.temp_tag_number,
    tag_expiration_date: effectiveExpiration,
    tag_expiration_type: expirationType,
    tag_expiration_estimated_date: estimatedDate,
    tag_expiration_overridden: expirationOverridden,
    tag_expiration_verified_at: verifiedAt,
    tag_expiration_verified_by: verifiedBy,
    tag_confirmed: Boolean(input.tag_confirmed),
    payment_window_days: basePaymentWindow,
    safety_buffer_days: baseSafetyBuffer,
    settings_snapshot: settingsSnapshot,
    preferred_completion_date: computation.preferredCompletionDate,
    latest_safe_completion_date: computation.latestSafeCompletionDate,
    target_completion_date: computation.targetCompletionDate,
    target_completion_override_date: targetOverrideDate,
    target_completion_overridden: Boolean(existing?.target_completion_overridden && targetOverrideDate),
    safety_buffer_override_days: safetyBufferOverrideDays,
    payment_window_conflict: computation.paymentWindowConflict,
    missing_tag_expiration: computation.missingTagExpiration,
    original_purchase_date: originalPurchaseDate,
    original_tag_expiration_date: originalTagExpirationDate,
    customer_documents_missing: input.customer_documents_missing,
    assigned_employee_id: input.assigned_employee_id,
    deadline_initialized: deadlineInitialized,
    computation,
    actual_expiration_date: actualDate,
    usedSettings: settings,
  };
}

export async function insertDeadlineCalculation(
  client: PoolClient,
  transferId: string,
  data: {
    purchase_date: string | null;
    delivery_date: string | null;
    tag_expiration_date: string | null;
    tag_expiration_type: string | null;
    state_code: string | null;
    tag_type: string | null;
    tag_rule_snapshot: TagRuleSnapshot | null;
    payment_window_days: number;
    safety_buffer_days: number;
    due_soon_days: number;
    urgent_days: number;
    preferred_completion_date: string | null;
    latest_safe_completion_date: string | null;
    target_completion_date: string | null;
    payment_window_conflict: boolean;
    missing_tag_expiration: boolean;
  },
  trigger: string,
  userId: string | null,
): Promise<void> {
  await client.query(
    "UPDATE title_deadline_calculations SET is_current = false WHERE transfer_id = $1 AND is_current = true",
    [transferId],
  );
  await client.query(
    `INSERT INTO title_deadline_calculations
       (transfer_id, purchase_date, delivery_date, tag_expiration_date, tag_expiration_type, state_code,
        tag_type, tag_rule_snapshot, payment_window_days, safety_buffer_days, due_soon_days, urgent_days,
        preferred_completion_date, latest_safe_completion_date, target_completion_date,
        payment_window_conflict, missing_tag_expiration, is_current, trigger, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16,$17,true,$18,$19)`,
    [
      transferId,
      data.purchase_date,
      data.delivery_date,
      data.tag_expiration_date,
      data.tag_expiration_type,
      data.state_code,
      data.tag_type,
      data.tag_rule_snapshot ? JSON.stringify(data.tag_rule_snapshot) : null,
      data.payment_window_days,
      data.safety_buffer_days,
      data.due_soon_days,
      data.urgent_days,
      data.preferred_completion_date,
      data.latest_safe_completion_date,
      data.target_completion_date,
      data.payment_window_conflict,
      data.missing_tag_expiration,
      trigger,
      userId,
    ],
  );
}

export async function persistDeadlineArtifacts(
  client: PoolClient,
  transferId: string,
  vehicleId: string,
  prepared: PreparedDeadlineColumns,
  userId: string | null,
  trigger: string,
): Promise<void> {
  const previous = await client.query<{ attachment_id: string | null }>(
    "SELECT attachment_id FROM temporary_tag_records WHERE transfer_id = $1 AND is_current = true LIMIT 1",
    [transferId],
  );
  const carriedAttachment = previous.rows[0]?.attachment_id ?? null;
  await client.query(
    "UPDATE temporary_tag_records SET is_current = false WHERE transfer_id = $1 AND is_current = true",
    [transferId],
  );
  await client.query(
    `INSERT INTO temporary_tag_records
       (transfer_id, vehicle_id, purchase_state, tag_rule_id, tag_rule_version, tag_rule_snapshot,
        tag_type, tag_type_label, tag_start_event, tag_start_date, temp_tag_issue_date, temp_tag_number,
        actual_expiration_date, estimated_expiration_date, effective_expiration_date, expiration_type,
        confirmed, attachment_id, is_current, created_by)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,true,$19)`,
    [
      transferId,
      vehicleId,
      prepared.purchase_state,
      prepared.tag_rule_id,
      prepared.tag_rule_snapshot?.version ?? null,
      prepared.tag_rule_snapshot ? JSON.stringify(prepared.tag_rule_snapshot) : null,
      prepared.tag_type,
      prepared.tag_type_label,
      prepared.tag_start_event,
      prepared.tag_start_date,
      prepared.temp_tag_issue_date,
      prepared.temp_tag_number,
      prepared.tag_expiration_type === "actual" ? prepared.tag_expiration_date : prepared.actual_expiration_date,
      prepared.tag_expiration_estimated_date,
      prepared.tag_expiration_date,
      prepared.tag_expiration_type,
      prepared.tag_confirmed,
      carriedAttachment,
      userId,
    ],
  );
  await insertDeadlineCalculation(
    client,
    transferId,
    {
      purchase_date: prepared.purchase_date,
      delivery_date: prepared.delivery_date,
      tag_expiration_date: prepared.tag_expiration_date,
      tag_expiration_type: prepared.tag_expiration_type,
      state_code: prepared.purchase_state,
      tag_type: prepared.tag_type,
      tag_rule_snapshot: prepared.tag_rule_snapshot,
      payment_window_days: prepared.payment_window_days,
      safety_buffer_days: prepared.computation.usedSafetyBufferDays,
      due_soon_days: prepared.usedSettings.due_soon_days,
      urgent_days: prepared.usedSettings.urgent_days,
      preferred_completion_date: prepared.preferred_completion_date,
      latest_safe_completion_date: prepared.latest_safe_completion_date,
      target_completion_date: prepared.target_completion_date,
      payment_window_conflict: prepared.payment_window_conflict,
      missing_tag_expiration: prepared.missing_tag_expiration,
    },
    trigger,
    userId,
  );
}

/* ------------------------------------------------------------------ reads */

function mapDeadlineRow(row: DeadlineRowBase, settings: DeadlineSettings, today: string): DeadlineRecord {
  const amountDue = Number(row.amount_due_value ?? 0) || 0;
  const amountReceived = Number(row.amount_received_value ?? 0) || 0;
  const priorityResult = buildDeadlinePriority({
    status: row.status,
    hasCompletionRecord: Boolean(row.has_completion_record),
    tagExpirationDate: row.tag_expiration_date,
    latestSafeCompletionDate: row.latest_safe_completion_date,
    targetCompletionDate: row.target_completion_date,
    paymentWindowConflict: Boolean(row.payment_window_conflict),
    missingTagExpiration: Boolean(row.missing_tag_expiration),
    paymentStatus: row.payment_status,
    amountDue,
    amountReceived,
    customerDocumentsMissing: row.customer_documents_missing,
    settings: { due_soon_days: settings.due_soon_days, urgent_days: settings.urgent_days },
    today,
  });
  const snapshot = row.tag_rule_snapshot;
  const stateLabelText = row.purchase_state ? `${stateName(row.purchase_state)} (${row.purchase_state})` : null;
  const tagTypeText = row.tag_type_label ?? snapshot?.tag_type_label ?? (row.tag_type === "unknown" ? "Not sure / rule not configured" : null);
  const validityText = snapshot ? ruleValidityLabel(snapshot) : null;
  const startText = snapshot ? ruleStartEventLabel(snapshot.start_event) : row.tag_start_event ? ruleStartEventLabel(row.tag_start_event) : null;
  const ruleSummary =
    stateLabelText || tagTypeText
      ? [stateLabelText, tagTypeText, validityText && startText ? `${validityText} from ${startText}` : validityText]
          .filter(Boolean)
          .join(" · ")
      : null;
  return {
    ...row,
    amount_due: amountDue,
    amount_received: amountReceived,
    priority: priorityResult.priority,
    priorityLabel: priorityResult.priorityLabel,
    priorityMeta: DEADLINE_PRIORITY_META[priorityResult.priority],
    datePriority: priorityResult.datePriority,
    datePriorityLabel: priorityResult.datePriorityLabel,
    datePriorityColorName: priorityResult.datePriorityColorName,
    dateComputation: priorityResult.dateComputation,
    isWaitingOnCustomer: priorityResult.isWaitingOnCustomer,
    waitingItems: priorityResult.waitingItems,
    waitingReason: priorityResult.waitingReason,
    isCompleted: priorityResult.isCompleted,
    completedWithRecord: priorityResult.completedWithRecord,
    completionMissing: priorityResult.completionMissing,
    paymentStatusLabel: priorityResult.paymentStatusLabel,
    remainingBalance: priorityResult.remainingBalance,
    deadlineNotes: priorityResult.notes,
    daysRemaining: priorityResult.dateComputation.daysRemaining,
    daysUntilTagExpiration: priorityResult.dateComputation.daysUntilTagExpiration,
    tagExpired: priorityResult.dateComputation.tagExpired,
    targetPassed: priorityResult.dateComputation.targetPassed,
    insufficientSafeTime: priorityResult.dateComputation.insufficientSafeTime,
    usedSafetyBufferDays:
      row.safety_buffer_override_days !== null && row.safety_buffer_override_days !== undefined
        ? Number(row.safety_buffer_override_days)
        : Number(row.safety_buffer_days ?? 7),
    ruleSummary,
  };
}

const DEADLINE_SELECT = `
  SELECT ct.*,
         ct.amount_due::float AS amount_due_value,
         ct.amount_received::float AS amount_received_value,
         COALESCE(NULLIF(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), ct.customer_name) AS display_customer_name,
         v.vin,
         concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
         v.year AS vehicle_year, v.make AS vehicle_make, v.model AS vehicle_model,
         COALESCE(l.name, ct.dealership_location_name_snapshot, v.dealership_location) AS dealership_location,
         u.name AS assigned_employee_name,
         tc.id AS completion_record_id,
         tc.actual_completion_date,
         tc.completed_by_employee_id,
         tc.completion_notes,
         cu.name AS completed_by_name,
         (tc.id IS NOT NULL) AS has_completion_record,
         (SELECT COUNT(*)::int FROM attachments a
           WHERE a.entity_type = 'customer_transfer' AND a.entity_id = ct.id
             AND a.category = 'temp_tag' AND a.deleted_at IS NULL) AS tag_photo_count
    FROM customer_transfers ct
    JOIN vehicles v ON v.id = ct.vehicle_id
    LEFT JOIN customers c ON c.id = ct.customer_id
    LEFT JOIN locations l ON l.id = COALESCE(ct.dealership_location_id, v.dealership_location_id)
    LEFT JOIN users u ON u.id = ct.assigned_employee_id
    LEFT JOIN title_completion_records tc ON tc.transfer_id = ct.id
    LEFT JOIN users cu ON cu.id = tc.completed_by_employee_id
`;

async function fetchDeadlineRows(
  filters: DeadlineFilters,
  options: { includeAll?: boolean } = {},
): Promise<DeadlineRowBase[]> {
  const where: string[] = ["ct.deleted_at IS NULL", "v.deleted_at IS NULL"];
  const params: unknown[] = [];

  const push = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (!options.includeAll) {
    where.push("(ct.deadline_initialized = true OR ct.purchase_state IS NOT NULL)");
  }
  if (filters.transferId) {
    if (!isUuid(filters.transferId)) return [];
    where.push(`ct.id = ${push(filters.transferId)}`);
  }
  if (filters.vehicleId) {
    if (!isUuid(filters.vehicleId)) return [];
    where.push(`ct.vehicle_id = ${push(filters.vehicleId)}`);
  }
  if (filters.customerId) {
    if (!isUuid(filters.customerId)) return [];
    const p = push(filters.customerId);
    where.push(`(ct.customer_id = ${p} OR v.customer_id = ${p} OR EXISTS (
      SELECT 1 FROM customer_vehicles cv WHERE cv.vehicle_id = v.id AND cv.customer_id = ${p}
    ))`);
  }
  if (filters.ids && filters.ids.length > 0) {
    const valid = filters.ids.filter(isUuid);
    if (valid.length === 0) return [];
    where.push(`ct.id = ANY(${push(valid)}::uuid[])`);
  }
  if (filters.state) {
    where.push(`upper(ct.purchase_state) = upper(${push(filters.state)})`);
  }
  if (filters.employeeId) {
    if (!isUuid(filters.employeeId)) return [];
    where.push(`ct.assigned_employee_id = ${push(filters.employeeId)}`);
  }
  if (filters.dealershipLocationId) {
    if (!isUuid(filters.dealershipLocationId)) return [];
    where.push(`COALESCE(ct.dealership_location_id, v.dealership_location_id) = ${push(filters.dealershipLocationId)}`);
  }
  if (filters.dateFrom && validDateString(filters.dateFrom)) {
    where.push(`ct.purchase_date >= ${push(filters.dateFrom)}::date`);
  }
  if (filters.dateTo && validDateString(filters.dateTo)) {
    where.push(`ct.purchase_date <= ${push(filters.dateTo)}::date`);
  }
  const search = (filters.search ?? "").trim().slice(0, 120);
  if (search) {
    const like = push(`%${search}%`);
    where.push(`(
      COALESCE(ct.customer_name, '') ILIKE ${like}
      OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE ${like}
      OR v.vin ILIKE ${like}
      OR COALESCE(ct.deal_number, '') ILIKE ${like}
      OR COALESCE(ct.temp_tag_number, '') ILIKE ${like}
      OR COALESCE(v.year::text || ' ' || v.make || ' ' || v.model, '') ILIKE ${like}
    )`);
  }
  if (filters.locationScope) {
    const scope = locationScopeClause(
      "COALESCE(ct.dealership_location_id, v.dealership_location_id)",
      filters.locationScope,
      params.length + 1,
    );
    if (scope.sql !== "TRUE") where.push(scope.sql);
    params.push(...scope.params);
  }

  const sql = `${DEADLINE_SELECT} WHERE ${where.join(" AND ")} ORDER BY ct.created_at DESC, ct.id DESC LIMIT 1000`;
  return query<DeadlineRowBase>(sql, params);
}

function filterByPriority(records: DeadlineRecord[], priority: string | undefined): DeadlineRecord[] {
  const value = (priority ?? "").trim().toLowerCase();
  if (!value || value === "all") return records;
  if (value === "overdue") return records.filter((r) => r.priority === "overdue" || r.priority === "missing_tag");
  if (value === "waiting_customer") return records.filter((r) => r.isWaitingOnCustomer && !r.isCompleted);
  if (value === "missing_tag") return records.filter((r) => r.priority === "missing_tag");
  if (value === "on_track") return records.filter((r) => r.priority === "on_track");
  if (value === "due_soon") return records.filter((r) => r.priority === "due_soon");
  if (value === "urgent") return records.filter((r) => r.priority === "urgent");
  if (value === "completed") return records.filter((r) => r.priority === "completed");
  return records;
}

export async function listDeadlineRecords(filters: DeadlineFilters = {}): Promise<DeadlineRecord[]> {
  const [settings, rows] = await Promise.all([getDeadlineSettings(), fetchDeadlineRows(filters)]);
  const today = businessDateIso();
  const records = rows.map((row) => mapDeadlineRow(row, settings, today));
  const filtered = filterByPriority(records, filters.priority);
  return filtered.sort(compareDeadlines);
}

export async function getDeadlineRecord(id: string): Promise<DeadlineRecord | null> {
  if (!isUuid(id)) return null;
  const settings = await getDeadlineSettings();
  const rows = await fetchDeadlineRows({ transferId: id }, { includeAll: true });
  if (!rows[0]) return null;
  return mapDeadlineRow(rows[0], settings, businessDateIso());
}

export async function getDeadlineDetail(id: string): Promise<DeadlineDetail | null> {
  const record = await getDeadlineRecord(id);
  if (!record) return null;
  const [calculations, overrides, payments, completionRows, tagRecords, activity] = await Promise.all([
    query<DeadlineCalculation>(
      `SELECT dc.*, u.name AS created_by_name
         FROM title_deadline_calculations dc
         LEFT JOIN users u ON u.id = dc.created_by
        WHERE dc.transfer_id = $1
        ORDER BY dc.created_at DESC, dc.id DESC`,
      [id],
    ),
    query<DeadlineOverride>(
      `SELECT o.*, u.name AS created_by_name
         FROM title_deadline_overrides o
         LEFT JOIN users u ON u.id = o.created_by
        WHERE o.transfer_id = $1
        ORDER BY o.created_at DESC, o.id DESC`,
      [id],
    ),
    query<DeadlinePaymentRecord>(
      `SELECT p.*, p.amount_due::float AS amount_due, p.amount_received::float AS amount_received, u.name AS recorded_by_name
         FROM title_deadline_payment_records p
         LEFT JOIN users u ON u.id = p.recorded_by
        WHERE p.transfer_id = $1
        ORDER BY p.created_at DESC, p.id DESC`,
      [id],
    ),
    query<TitleCompletionRecord>(
      `SELECT tc.*, cu.name AS completed_by_name, cr.name AS created_by_name
         FROM title_completion_records tc
         LEFT JOIN users cu ON cu.id = tc.completed_by_employee_id
         LEFT JOIN users cr ON cr.id = tc.created_by
        WHERE tc.transfer_id = $1
        LIMIT 1`,
      [id],
    ),
    query<TemporaryTagRecord>(
      `SELECT t.*, u.name AS created_by_name
         FROM temporary_tag_records t
         LEFT JOIN users u ON u.id = t.created_by
        WHERE t.transfer_id = $1
        ORDER BY t.created_at DESC, t.id DESC`,
      [id],
    ),
    query<DeadlineActivity>(
      `SELECT a.*, u.name AS actor_name
         FROM title_deadline_activity_history a
         LEFT JOIN users u ON u.id = a.actor_id
        WHERE a.transfer_id = $1
        ORDER BY a.created_at DESC, a.id DESC`,
      [id],
    ),
  ]);
  return {
    record,
    calculations,
    overrides,
    payments,
    completion: completionRows[0] ?? null,
    tagRecords,
    activity,
  };
}

export async function attachDeadlineSummaries<T extends { id: string; deadline_initialized?: boolean; purchase_state?: string | null }>(
  rows: T[],
): Promise<(T & { deadline: DeadlineRecord | null })[]> {
  const relevantIds = rows
    .filter((row) => row.deadline_initialized || row.purchase_state)
    .map((row) => row.id)
    .filter(isUuid);
  if (relevantIds.length === 0) {
    return rows.map((row) => ({ ...row, deadline: null }));
  }
  const [settings, rawRows] = await Promise.all([getDeadlineSettings(), fetchDeadlineRows({ ids: relevantIds })]);
  const today = businessDateIso();
  const map = new Map<string, DeadlineRecord>();
  for (const row of rawRows) {
    map.set(row.id, mapDeadlineRow(row, settings, today));
  }
  return rows.map((row) => ({ ...row, deadline: relevantIds.includes(row.id) ? map.get(row.id) ?? null : null }));
}

export async function listDeadlinesForVehicle(vehicleId: string): Promise<DeadlineRecord[]> {
  if (!isUuid(vehicleId)) return [];
  return listDeadlineRecords({ vehicleId });
}

export async function listDeadlinesForCustomer(customerId: string): Promise<DeadlineRecord[]> {
  if (!isUuid(customerId)) return [];
  return listDeadlineRecords({ customerId });
}

export async function getTitleDeadlineDashboard(
  locationScope: LocationScope = { mode: "all" },
  limit = 8,
): Promise<{
  counts: { onTrack: number; dueSoon: number; urgent: number; overdue: number; waitingOnCustomer: number; completed: number };
  upcoming: DeadlineRecord[];
  records: DeadlineRecord[];
}> {
  const records = (await listDeadlineRecords({ locationScope })).sort(compareDeadlines);
  const counts = {
    onTrack: records.filter((record) => record.priority === "on_track").length,
    dueSoon: records.filter((record) => record.priority === "due_soon").length,
    urgent: records.filter((record) => record.priority === "urgent").length,
    overdue: records.filter((record) => record.priority === "overdue" || record.priority === "missing_tag").length,
    waitingOnCustomer: records.filter((record) => record.isWaitingOnCustomer && !record.isCompleted).length,
    completed: records.filter((record) => record.priority === "completed").length,
  };
  const upcoming = records.filter((record) => !record.isCompleted).slice(0, limit);
  return { counts, upcoming, records };
}

export async function listDeadlineStates(): Promise<{ state_code: string; state_name: string }[]> {
  const rows = await query<{ state_code: string; state_name: string }>(
    `SELECT DISTINCT state_code, state_name FROM (
       SELECT upper(state_code) AS state_code, state_name FROM temp_tag_rules
       UNION
       SELECT upper(ct.purchase_state) AS state_code, '' AS state_name
         FROM customer_transfers ct
        WHERE ct.deleted_at IS NULL AND ct.purchase_state IS NOT NULL AND ct.purchase_state <> ''
     ) s
     ORDER BY state_code ASC`,
  );
  return rows
    .filter((row) => row.state_code)
    .map((row) => ({
      state_code: row.state_code,
      state_name: stateName(row.state_code),
    }))
    .sort((a, b) => a.state_name.localeCompare(b.state_name));
}

/* ------------------------------------------------------------------ mutations */

type LockedTransferRow = {
  id: string;
  vehicle_id: string;
  customer_id: string | null;
  customer_name: string | null;
  status: string;
  date_completed: string | null;
  destination_title_state: string | null;
  deleted_at: string | null;
} & ExistingDeadlineFields & {
    amount_due: string | number;
    amount_received: string | number;
  };

function validatePaymentInput(body: Record<string, unknown>, existing: { amount_due: number; amount_received: number }): {
  payment_status: string;
  amount_due: number;
  amount_received: number;
  date_received: string | null;
  payment_method: string | null;
  payment_notes: string | null;
} {
  const errors: Record<string, string> = {};
  const status = text(body.payment_status) || "not_due";
  if (!DEADLINE_PAYMENT_STATUSES.values.includes(status)) {
    errors.payment_status = "Select a valid payment status.";
  }
  const readAmount = (key: "amount_due" | "amount_received", label: string): number => {
    if (body[key] === undefined || body[key] === null || body[key] === "") {
      return Number(existing[key] ?? 0);
    }
    const value = typeof body[key] === "number" ? body[key] : Number(text(body[key]));
    if (!Number.isFinite(value) || value < 0) {
      errors[key] = `${label} must be 0 or more.`;
      return 0;
    }
    if (value > 99_999_999) {
      errors[key] = `${label} is too large.`;
      return 0;
    }
    return Math.round(value * 100) / 100;
  };
  const amount_due = readAmount("amount_due", "Amount due");
  const amount_received = readAmount("amount_received", "Amount received");
  const date_received = optionalDate(body.date_received, "date_received", errors);
  const methodRaw = optionalText(body.payment_method);
  if (methodRaw && !PAYMENT_METHODS.values.includes(methodRaw)) {
    errors.payment_method = "Select a valid payment method.";
  }
  const payment_notes = optionalText(body.payment_notes);
  if (payment_notes && payment_notes.length > 2000) errors.payment_notes = "Payment notes must be 2000 characters or fewer.";
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Please correct the highlighted payment fields.", errors);
  return {
    payment_status: status,
    amount_due,
    amount_received,
    date_received,
    payment_method: methodRaw,
    payment_notes,
  };
}

export async function recordDeadlinePayment(
  transferId: string,
  body: Record<string, unknown>,
  userId: string,
): Promise<void> {
  if (!isUuid(transferId)) throw new ApiError(404, "Transfer not found.");
  await withTransaction(async (client) => {
    const rows = await client.query<LockedTransferRow>(
      "SELECT * FROM customer_transfers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [transferId],
    );
    const existing = rows.rows[0];
    if (!existing) throw new ApiError(404, "Transfer not found.");
    const input = validatePaymentInput(body, {
      amount_due: Number(existing.amount_due ?? 0) || 0,
      amount_received: Number(existing.amount_received ?? 0) || 0,
    });
    await client.query(
      `UPDATE customer_transfers
          SET payment_status = $2, amount_due = $3, amount_received = $4, date_received = $5,
              payment_method = $6, payment_notes = $7
        WHERE id = $1`,
      [
        transferId,
        input.payment_status,
        input.amount_due,
        input.amount_received,
        input.date_received,
        input.payment_method,
        input.payment_notes,
      ],
    );
    await client.query(
      `INSERT INTO title_deadline_payment_records
         (transfer_id, payment_status, amount_due, amount_received, date_received, payment_method, payment_notes, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        transferId,
        input.payment_status,
        input.amount_due,
        input.amount_received,
        input.date_received,
        input.payment_method,
        input.payment_notes,
        userId,
      ],
    );
    const remaining = Math.max(0, Math.round((input.amount_due - input.amount_received) * 100) / 100);
    await logDeadlineActivity(
      client,
      transferId,
      "payment_updated",
      `Payment updated: ${DEADLINE_PAYMENT_STATUSES.label(input.payment_status)}. Amount due $${input.amount_due.toFixed(2)}, received $${input.amount_received.toFixed(2)}, remaining $${remaining.toFixed(2)}.`,
      userId,
      {
        payment_status: input.payment_status,
        amount_due: input.amount_due,
        amount_received: input.amount_received,
        remaining_balance: remaining,
        payment_method: input.payment_method,
      },
    );
  });
}

export async function applyDeadlineOverride(
  transferId: string,
  body: Record<string, unknown>,
  user: SessionUser,
): Promise<void> {
  if (!isUuid(transferId)) throw new ApiError(404, "Transfer not found.");
  const field = text(body.field);
  const allowedFields = ["purchase_date", "tag_expiration_date", "target_completion_date", "safety_buffer_days"];
  const errors: Record<string, string> = {};
  if (!allowedFields.includes(field)) errors.field = "Select a deadline field to override.";
  const reason = text(body.reason);
  if (reason.length < 3) errors.reason = "Enter an explanation for this override.";
  if (reason.length > 2000) errors.reason = "Explanation must be 2000 characters or fewer.";
  const rawNew = body.new_value ?? body.value;
  let newDate: string | null = null;
  let newBuffer: number | null = null;
  if (field === "safety_buffer_days") {
    const value = typeof rawNew === "number" ? rawNew : Number(text(rawNew));
    if (!Number.isInteger(value) || value < 0 || value > 90) {
      errors.new_value = "Safety buffer must be a whole number of days between 0 and 90.";
    } else {
      newBuffer = value;
    }
  } else if (allowedFields.includes(field)) {
    const value = text(rawNew);
    if (!validDateString(value)) errors.new_value = "Enter a valid date (YYYY-MM-DD).";
    else newDate = value;
  }
  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, "Please correct the highlighted override fields.", errors);
  }

  await withTransaction(async (client) => {
    const rows = await client.query<LockedTransferRow>(
      "SELECT * FROM customer_transfers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [transferId],
    );
    const existing = rows.rows[0];
    if (!existing) throw new ApiError(404, "Transfer not found.");
    if (!existing.deadline_initialized) {
      throw new ApiError(400, "Complete the purchase and temporary tag details before overriding the deadline.");
    }
    const settings = await getDeadlineSettings(client);
    const today = businessDateIso();
    let originalCalculated: string | null = null;
    let previousValue: string | null = null;
    let updatedPurchaseDate = existing.purchase_date;
    let updatedTagExpiration = existing.tag_expiration_date;
    let updatedTagType = existing.tag_expiration_type;
    let updatedTagOverridden = existing.tag_expiration_overridden;
    let updatedOriginalTag = existing.original_tag_expiration_date;
    let updatedTargetOverride = existing.target_completion_override_date;
    let updatedTargetOverridden = existing.target_completion_overridden;
    let updatedBufferOverride = existing.safety_buffer_override_days;

    if (field === "purchase_date" && newDate) {
      originalCalculated = existing.original_purchase_date ?? existing.purchase_date;
      previousValue = existing.purchase_date;
      updatedPurchaseDate = newDate;
      if (
        existing.tag_expiration_type === "estimated" &&
        !existing.tag_expiration_overridden &&
        existing.tag_rule_snapshot
      ) {
        const start = ruleStartDate(existing.tag_rule_snapshot.start_event, {
          purchaseDate: newDate,
          deliveryDate: existing.delivery_date,
          issueDate: existing.temp_tag_issue_date,
        });
        if (start) {
          const estimate = addCalendarDays(start, ruleValidityInCalendarDays(existing.tag_rule_snapshot as TagRuleLike));
          updatedTagExpiration = estimate;
          await client.query(
            "UPDATE customer_transfers SET tag_expiration_estimated_date = $2 WHERE id = $1",
            [transferId, estimate],
          );
        }
      }
    } else if (field === "tag_expiration_date" && newDate) {
      originalCalculated = existing.original_tag_expiration_date ?? existing.tag_expiration_date;
      previousValue = existing.tag_expiration_date;
      updatedTagExpiration = newDate;
      updatedTagType = existing.tag_expiration_type ?? "actual";
      updatedTagOverridden = true;
      updatedOriginalTag = existing.original_tag_expiration_date ?? existing.tag_expiration_date;
    } else if (field === "target_completion_date" && newDate) {
      const baseCore = computeDeadlineCore({
        purchaseDate: existing.purchase_date,
        tagExpirationDate: existing.tag_expiration_date,
        targetOverrideDate: null,
        safetyBufferOverrideDays: existing.safety_buffer_override_days,
        settings: {
          payment_window_days: Number(existing.payment_window_days),
          safety_buffer_days: Number(existing.safety_buffer_days),
          due_soon_days: settings.due_soon_days,
          urgent_days: settings.urgent_days,
        },
        today,
      });
      originalCalculated = baseCore.computedTargetCompletionDate;
      previousValue = existing.target_completion_date;
      updatedTargetOverride = newDate;
      updatedTargetOverridden = true;
    } else if (field === "safety_buffer_days" && newBuffer !== null) {
      originalCalculated = String(existing.safety_buffer_days);
      previousValue = String(existing.safety_buffer_override_days ?? existing.safety_buffer_days);
      updatedBufferOverride = newBuffer;
    }

    const core = computeDeadlineCore({
      purchaseDate: updatedPurchaseDate,
      tagExpirationDate: updatedTagExpiration,
      targetOverrideDate: updatedTargetOverride,
      safetyBufferOverrideDays: updatedBufferOverride,
      settings: {
        payment_window_days: Number(existing.payment_window_days),
        safety_buffer_days: Number(existing.safety_buffer_days),
        due_soon_days: settings.due_soon_days,
        urgent_days: settings.urgent_days,
      },
      today,
    });

    await client.query(
      `UPDATE customer_transfers
          SET purchase_date = $2,
              original_purchase_date = COALESCE(original_purchase_date, $3),
              tag_expiration_date = $4,
              tag_expiration_type = $5,
              tag_expiration_overridden = $6,
              original_tag_expiration_date = $7,
              target_completion_override_date = $8,
              target_completion_overridden = $9,
              safety_buffer_override_days = $10,
              preferred_completion_date = $11,
              latest_safe_completion_date = $12,
              target_completion_date = $13,
              payment_window_conflict = $14,
              missing_tag_expiration = $15
        WHERE id = $1`,
      [
        transferId,
        updatedPurchaseDate,
        existing.original_purchase_date ?? existing.purchase_date,
        updatedTagExpiration,
        updatedTagType,
        updatedTagOverridden,
        updatedOriginalTag,
        updatedTargetOverride,
        updatedTargetOverridden,
        updatedBufferOverride,
        core.preferredCompletionDate,
        core.latestSafeCompletionDate,
        core.targetCompletionDate,
        core.paymentWindowConflict,
        core.missingTagExpiration,
      ],
    );

    await client.query(
      `INSERT INTO title_deadline_overrides
         (transfer_id, field, original_calculated_value, previous_value, new_value, reason, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        transferId,
        field,
        originalCalculated,
        previousValue,
        field === "safety_buffer_days" ? String(newBuffer) : String(newDate),
        reason,
        user.id,
      ],
    );

    await insertDeadlineCalculation(
      client,
      transferId,
      {
        purchase_date: updatedPurchaseDate,
        delivery_date: existing.delivery_date,
        tag_expiration_date: updatedTagExpiration,
        tag_expiration_type: updatedTagType,
        state_code: existing.purchase_state,
        tag_type: existing.tag_type,
        tag_rule_snapshot: existing.tag_rule_snapshot,
        payment_window_days: Number(existing.payment_window_days),
        safety_buffer_days: core.usedSafetyBufferDays,
        due_soon_days: settings.due_soon_days,
        urgent_days: settings.urgent_days,
        preferred_completion_date: core.preferredCompletionDate,
        latest_safe_completion_date: core.latestSafeCompletionDate,
        target_completion_date: core.targetCompletionDate,
        payment_window_conflict: core.paymentWindowConflict,
        missing_tag_expiration: core.missingTagExpiration,
      },
      "override",
      user.id,
    );

    await logDeadlineActivity(
      client,
      transferId,
      "deadline_overridden",
      `${field.replace(/_/g, " ")} overridden${previousValue ? ` from ${previousValue}` : ""} to ${field === "safety_buffer_days" ? `${newBuffer} days` : newDate}. Reason: ${reason}`,
      user.id,
      {
        field,
        original_calculated_value: originalCalculated,
        previous_value: previousValue,
        new_value: field === "safety_buffer_days" ? newBuffer : newDate,
        reason,
      },
    );
  });
}

export async function completeTitleTransfer(
  transferId: string,
  body: Record<string, unknown>,
  user: SessionUser,
): Promise<void> {
  if (!isUuid(transferId)) throw new ApiError(404, "Transfer not found.");
  const errors: Record<string, string> = {};
  const completionDateRaw = text(body.completion_date);
  const completion_date = completionDateRaw ? completionDateRaw : businessDateIso();
  if (!validDateString(completion_date)) errors.completion_date = "Enter a valid completion date.";
  const employeeRaw = optionalText(body.completed_by_employee_id);
  if (employeeRaw && !isUuid(employeeRaw)) errors.completed_by_employee_id = "Select a valid employee.";
  const completion_notes = optionalText(body.completion_notes);
  if (completion_notes && completion_notes.length > 5000) errors.completion_notes = "Completion notes must be 5000 characters or fewer.";
  const correctionReason = optionalText(body.reason);
  if (correctionReason && correctionReason.length > 2000) errors.reason = "Reason must be 2000 characters or fewer.";
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Please correct the highlighted completion fields.", errors);

  await withTransaction(async (client) => {
    const rows = await client.query<LockedTransferRow>(
      "SELECT * FROM customer_transfers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [transferId],
    );
    const existing = rows.rows[0];
    if (!existing) throw new ApiError(404, "Transfer not found.");
    let employeeId = user.id;
    if (employeeRaw) {
      const employeeRows = await client.query<{ id: string }>(
        "SELECT id FROM users WHERE id = $1 AND is_active = true LIMIT 1",
        [employeeRaw],
      );
      if (!employeeRows.rows[0]) {
        throw new ApiError(400, "Selected employee was not found.", {
          completed_by_employee_id: "Select an active employee.",
        });
      }
      employeeId = employeeRaw;
    }
    const previousRows = await client.query<{
      actual_completion_date: string;
      completed_by_employee_id: string | null;
      completion_notes: string | null;
    }>(
      `SELECT actual_completion_date::text AS actual_completion_date, completed_by_employee_id, completion_notes
         FROM title_completion_records WHERE transfer_id = $1 FOR UPDATE`,
      [transferId],
    );
    const previous = previousRows.rows[0] ?? null;
    const completionDateChanged = Boolean(previous && previous.actual_completion_date !== completion_date);
    if (completionDateChanged && (!correctionReason || correctionReason.length < 3)) {
      throw new ApiError(400, "Enter a reason for changing the saved completion date.", {
        reason: "Enter a reason for changing the saved completion date.",
      });
    }
    await client.query(
      `INSERT INTO title_completion_records
         (transfer_id, actual_completion_date, completed_by_employee_id, completion_notes, created_by, updated_by)
       VALUES ($1,$2,$3,$4,$5,$5)
       ON CONFLICT (transfer_id) DO UPDATE
         SET actual_completion_date = EXCLUDED.actual_completion_date,
             completed_by_employee_id = EXCLUDED.completed_by_employee_id,
             completion_notes = EXCLUDED.completion_notes,
             updated_by = EXCLUDED.updated_by,
             updated_at = now()`,
      [transferId, completion_date, employeeId, completion_notes, user.id],
    );
    await client.query(
      "UPDATE customer_transfers SET status = 'completed', date_completed = $2 WHERE id = $1",
      [transferId, completion_date],
    );
    await applyCustomerTransferCompletion(
      client,
      {
        id: transferId,
        vehicle_id: existing.vehicle_id,
        customer_id: existing.customer_id,
        customer_name: existing.customer_name,
        date_completed: completion_date,
        destination_title_state: existing.destination_title_state,
      },
      user.id,
    );
    if (previous) {
      await logDeadlineActivity(
        client,
        transferId,
        completionDateChanged ? "completion_corrected" : "completion_updated",
        completionDateChanged
          ? `Completion date corrected from ${previous.actual_completion_date} to ${completion_date}. Reason: ${correctionReason}. Employee completing the work: ${employeeId}.${completion_notes ? ` Notes: ${completion_notes}` : ""}`
          : `Title transfer completion information updated. Completion date ${completion_date}.${completion_notes ? ` Notes: ${completion_notes}` : ""}`,
        user.id,
        {
          previous_completion_date: previous.actual_completion_date,
          completion_date,
          previous_completed_by_employee_id: previous.completed_by_employee_id,
          completed_by_employee_id: employeeId,
          reason: correctionReason ?? null,
          corrected_by: user.id,
          corrected_at: new Date().toISOString(),
        },
      );
    } else {
      await logDeadlineActivity(
        client,
        transferId,
        "completed",
        `Title transfer completed on ${completion_date}. Employee completing the work recorded.${completion_notes ? ` Notes: ${completion_notes}` : ""}`,
        user.id,
        {
          completion_date,
          completed_by_employee_id: employeeId,
          reason: correctionReason ?? null,
          corrected_by: user.id,
          corrected_at: new Date().toISOString(),
        },
      );
    }
  });
}

export async function linkTagPhotoToCurrentTagRecord(
  transferId: string,
  attachmentId: string,
  userId: string,
): Promise<void> {
  if (!isUuid(transferId)) return;
  await withTransaction(async (client) => {
    const updated = await client.query(
      "UPDATE temporary_tag_records SET attachment_id = $2 WHERE transfer_id = $1 AND is_current = true",
      [transferId, attachmentId],
    );
    if ((updated.rowCount ?? 0) === 0) {
      const transferRows = await client.query<LockedTransferRow>(
        "SELECT * FROM customer_transfers WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
        [transferId],
      );
      const transfer = transferRows.rows[0];
      if (transfer) {
        await client.query(
          `INSERT INTO temporary_tag_records
             (transfer_id, vehicle_id, purchase_state, tag_rule_id, tag_rule_version, tag_rule_snapshot,
              tag_type, tag_type_label, tag_start_event, tag_start_date, temp_tag_issue_date, temp_tag_number,
              actual_expiration_date, estimated_expiration_date, effective_expiration_date, expiration_type,
              confirmed, attachment_id, is_current, created_by)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,true,$19)`,
          [
            transferId,
            transfer.vehicle_id,
            transfer.purchase_state,
            transfer.tag_rule_id,
            transfer.tag_rule_snapshot?.version ?? null,
            transfer.tag_rule_snapshot ? JSON.stringify(transfer.tag_rule_snapshot) : null,
            transfer.tag_type,
            transfer.tag_type_label,
            transfer.tag_start_event,
            transfer.tag_start_date,
            transfer.temp_tag_issue_date,
            transfer.temp_tag_number,
            transfer.tag_expiration_type === "actual" ? transfer.tag_expiration_date : null,
            transfer.tag_expiration_estimated_date,
            transfer.tag_expiration_date,
            transfer.tag_expiration_type,
            transfer.tag_confirmed,
            attachmentId,
            userId,
          ],
        );
      }
    }
    await logDeadlineActivity(client, transferId, "tag_photo_uploaded", "Temporary tag photo attached.", userId, {
      attachment_id: attachmentId,
    });
  });
}

export { stateName as deadlineStateName };
