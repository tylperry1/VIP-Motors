import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { EARNINGS_PAYMENT_METHODS, EARNINGS_PAYMENT_STATUSES, TITLE_TRANSACTION_CATEGORY_VALUES, type Tone } from "./constants";
import { query, withTransaction } from "./db";
import { formatDateTime } from "./format";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { canAccessTitleCompensation, canManageTitleCompensation, canSupervise, isAdminRole } from "./roles";
import { BUSINESS_TIMEZONE, businessDateIso } from "./timezone";
import { isUuid, optionalText, text, validDateString } from "./validation";
import { addDays, currentWeekStart, mondayOf, weekEndFor } from "./weeks";
import { emailDateTime, emailOrigin, employeeEmailData, sendTemplateEmail } from "./email/service";

/*
 * Employee earnings and pay tracking.
 * Rates are effective-dated and append-only. Weekly earnings are calculated
 * from counted time entries and unique qualifying BMV submissions using the
 * rate that applied on each work/submission date. Payments are permanent rows.
 * Each payment can allocate its amount to individual title earnings and/or
 * payroll weeks. Any remainder stays visible as unallocated.
 */

const TZ = BUSINESS_TIMEZONE;
const MAX_MONEY = 99_999_999;
const OPEN_END = "9999-12-31";

export type EarningsActor = {
  id: string;
  name: string;
  email: string;
  role: string;
};

export type CompensationRate = {
  id: string;
  user_id: string;
  user_name: string | null;
  hourly_wage: number;
  pay_per_title: number;
  effective_start_date: string;
  effective_end_date: string | null;
  active: boolean;
  notes: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_by: string | null;
  updated_by_name: string | null;
  updated_at: string;
  correction_of_id: string | null;
  corrected_by: string | null;
  corrected_by_name: string | null;
  corrected_at: string | null;
  correction_reason: string | null;
  superseded_by_id: string | null;
  title_transaction_type: string | null;
};

type RawRate = Omit<
  CompensationRate,
  "hourly_wage" | "pay_per_title" | "active" | "created_at" | "updated_at" | "corrected_at"
> & {
  hourly_wage: number | string;
  pay_per_title: number | string;
  active: boolean;
  created_at: unknown;
  updated_at: unknown;
  corrected_at: unknown;
};

export type PaymentProof = {
  id: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  created_at: string;
};

export type PaymentAudit = {
  id: string;
  action: "created" | "corrected" | "voided";
  reason: string | null;
  changed_by_name: string | null;
  changed_at: string;
  previous_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
};

export type PaymentAllocation = {
  id: string;
  earning_id: string | null;
  week_start: string;
  week_end: string;
  amount: number;
  voided_at: string | null;
  vehicle_label: string | null;
  vin: string | null;
  submission_date: string | null;
  title_transaction_type: string | null;
  earning_amount: number | null;
};

export type PaymentItem = {
  id: string;
  payment_number: string;
  user_id: string;
  user_name: string;
  amount: number;
  date_received: string;
  payment_method: string;
  payment_method_label: string;
  week_start: string;
  week_end: string;
  reference_number: string | null;
  notes: string | null;
  recorded_by_name: string | null;
  created_at: string;
  updated_by_name: string | null;
  updated_at: string;
  voided_at: string | null;
  voided_by_name?: string | null;
  void_reason: string | null;
  proof_attachments: PaymentProof[];
  audits: PaymentAudit[];
  allocations: PaymentAllocation[];
  allocated_amount: number;
  unallocated_amount: number;
};

export type WeeklyEarningsRateUsage = {
  rate_id: string | null;
  hourly_wage: number | null;
  pay_per_title: number | null;
  effective_start_date: string | null;
  effective_end_date: string | null;
  work_start_date: string | null;
  work_end_date: string | null;
  hours: number;
  hourly_earnings: number;
  completed_titles: number;
  title_earnings: number;
};

export type WeeklyEarningsTitle = {
  id: string;
  earnings_id: string | null;
  title_transaction_type: string | null;
  transaction_description?: string | null;
  submitted_at?: string | null;
  bmv_status?: string | null;
  adjustments?: number;
  original_earnings?: number;
  review_flagged_at?: string | null;
  review_flag_reason?: string | null;
  submission_id: string;
  title_transaction_id: string;
  vehicle_id: string;
  vin: string;
  vehicle_label: string;
  customer_name: string | null;
  deal_number: string | null;
  dealership_location_id: string | null;
  dealership_location_name: string | null;
  bmv_location_name: string | null;
  /** The BMV submission date. Per-title earnings belong to this date's week. */
  submission_date: string;
  submitted_by: string | null;
  submitted_by_name: string | null;
  /** Kept for compatibility: the same value as submission_date. */
  completed_at: string;
  completion_date: string;
  source: string;
  rate_id: string | null;
  pay_per_title: number | null;
  earnings: number;
  status: "active" | "reversed";
  reversed_at: string | null;
  reversal_reason: string | null;
};

export type WeeklyEarningsExcludedTitle = {
  id: string;
  submission_id: string;
  vehicle_id: string;
  vin: string;
  vehicle_label: string;
  submission_date: string;
  submitted_by_name: string | null;
  completed_at: string;
  completion_date: string;
  source: string;
  excluded_at: string;
  excluded_by_name: string | null;
  exclusion_reason: string | null;
};

export type WeeklyEarningsEntryLine = {
  id: string;
  work_date: string;
  hours: number;
  rate_id: string | null;
  hourly_wage: number | null;
  earnings: number;
  location_id?: string | null;
  location_name?: string | null;
};

export type WeeklyEarningsLocation = {
  location_id: string | null;
  location_name: string;
  hours: number;
  hourly_wage: number;
  has_multiple_rates: boolean;
  hourly_earnings: number;
};

export type WeeklyEarningsData = {
  week_start: string;
  week_end: string;
  total_hours: number;
  hourly_wage: number;
  hourly_earnings: number;
  completed_titles: number;
  customer_submissions: number;
  auction_submissions: number;
  dealer_transfer_submissions: number;
  duplicate_submissions: number;
  other_submissions: number;
  adjusted_titles: number;
  pay_per_title: number;
  title_earnings: number;
  title_adjustments: number;
  total_expected: number;
  payments_received: number;
  remaining_unpaid: number;
  payment_status: string;
  payment_status_label: string;
  has_multiple_rates: boolean;
  rates_used: WeeklyEarningsRateUsage[];
  titles: WeeklyEarningsTitle[];
  excluded_titles: WeeklyEarningsExcludedTitle[];
  hourly_entries: WeeklyEarningsEntryLine[];
  location_breakdown: WeeklyEarningsLocation[];
  payments: PaymentItem[];
  warnings: string[];
  /** False when title compensation is hidden for the current viewer. */
  title_compensation_visible?: boolean;
};

export type PaymentStatusValue = "unpaid" | "partially_paid" | "paid" | "overpaid";

export function paymentStatusFor(expected: number, received: number): PaymentStatusValue {
  const exp = Math.round(expected * 100);
  const rec = Math.round(received * 100);
  if (rec <= 0) return "unpaid";
  if (rec < exp) return "partially_paid";
  if (rec === exp) return "paid";
  return "overpaid";
}

export function paymentStatusLabel(status: string): string {
  return EARNINGS_PAYMENT_STATUSES.label(status) || status;
}

export function paymentStatusTone(status: string): Tone {
  const tone = EARNINGS_PAYMENT_STATUSES.tone(status);
  return (tone as Tone) || "slate";
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100);
}

function centsToMoney(value: number): number {
  return Math.round(value) / 100;
}

function isoString(value: unknown): string {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function isoNullable(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (!value) return null;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  if (typeof value === "object") return value as Record<string, unknown>;
  return null;
}

function normalizeRate(row: RawRate): CompensationRate {
  return {
    ...row,
    hourly_wage: round2(Number(row.hourly_wage) || 0),
    pay_per_title: round2(Number(row.pay_per_title) || 0),
    active: Boolean(row.active),
    created_at: isoString(row.created_at),
    updated_at: isoString(row.updated_at),
    corrected_at: isoNullable(row.corrected_at),
    corrected_by_name: row.corrected_by_name ?? null,
    correction_reason: row.correction_reason ?? null,
    notes: row.notes ?? null,
    effective_end_date: row.effective_end_date ?? null,
    user_name: row.user_name ?? null,
    title_transaction_type: row.title_transaction_type ?? null,
  };
}

function parseMoneyInput(
  value: unknown,
  field: string,
  errors: Record<string, string>,
  allowZero = true,
): number {
  const raw = typeof value === "number" && Number.isFinite(value) ? String(value) : text(value);
  if (!raw) {
    errors[field] = "Enter an amount.";
    return 0;
  }
  const number = Number(raw);
  if (!Number.isFinite(number)) {
    errors[field] = "Enter a valid dollar amount.";
    return 0;
  }
  if (number < 0 || (!allowZero && number === 0)) {
    errors[field] = allowZero ? "Amount cannot be negative." : "Amount must be greater than $0.00.";
    return 0;
  }
  if (number > MAX_MONEY) {
    errors[field] = "Amount is too large.";
    return 0;
  }
  if (Math.abs(number * 100 - Math.round(number * 100)) > 0.000001) {
    errors[field] = "Use at most two decimal places.";
    return 0;
  }
  return round2(number);
}

function parseBoolInput(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "on", "yes"].includes(normalized)) return true;
    if (["false", "0", "off", "no", ""].includes(normalized)) return false;
  }
  if (typeof value === "number") return value !== 0;
  return fallback;
}

function validateRequiredNote(value: unknown, field: string, errors: Record<string, string>): string {
  const note = text(value);
  if (!note) {
    errors[field] = field === "notes" ? "Add a note explaining this rate." : "Enter a reason.";
    return "";
  }
  if (note.length > 2000) {
    errors[field] = "Keep this note to 2000 characters or fewer.";
    return "";
  }
  return note;
}

async function actorUser(
  client: PoolClient | null,
  userId: string,
): Promise<{ id: string; name: string } | null> {
  const sql = "SELECT id, name FROM users WHERE id = $1 LIMIT 1";
  const rows = client ? (await client.query<{ id: string; name: string }>(sql, [userId])).rows : await query<{ id: string; name: string }>(sql, [userId]);
  return rows[0] ?? null;
}

/* ------------------------------------------------------------------ rates */

const RATE_SELECT = `
  SELECT r.*, u.name AS user_name, cb.name AS created_by_name_resolved
    FROM employee_compensation_rates r
    JOIN users u ON u.id = r.user_id
    LEFT JOIN users cb ON cb.id = r.created_by
`;

export async function listCompensationRates(params: {
  userId: string;
  includeSuperseded?: boolean;
}): Promise<CompensationRate[]> {
  if (!isUuid(params.userId)) return [];
  const includeSuperseded = params.includeSuperseded ?? true;
  const rows = await query<RawRate>(
    `${RATE_SELECT}
      WHERE r.user_id = $1
        ${includeSuperseded ? "" : "AND r.superseded_by_id IS NULL"}
      ORDER BY r.effective_start_date DESC, r.created_at DESC, r.id DESC`,
    [params.userId],
  );
  return rows.map(normalizeRate);
}

/** Rates that are still in force for earnings lookup (corrections replace originals). */
async function loadApplicableRates(userId: string): Promise<CompensationRate[]> {
  if (!isUuid(userId)) return [];
  const rows = await query<RawRate>(
    `SELECT r.*, u.name AS user_name
       FROM employee_compensation_rates r
       JOIN users u ON u.id = r.user_id
      WHERE r.user_id = $1 AND r.superseded_by_id IS NULL
      ORDER BY r.effective_start_date DESC, r.created_at DESC, r.id DESC`,
    [userId],
  );
  return rows.map(normalizeRate);
}

function rateForDate(rates: CompensationRate[], date: string): CompensationRate | null {
  for (const rate of rates) {
    if (rate.effective_start_date <= date && (!rate.effective_end_date || rate.effective_end_date >= date)) {
      return rate;
    }
  }
  return null;
}

export function currentRateForDate(rates: CompensationRate[], date: string): CompensationRate | null {
  return rateForDate(rates, date);
}

export async function getCurrentCompensationRate(
  userId: string,
  asOf: string = businessDateIso(),
): Promise<CompensationRate | null> {
  if (!isUuid(userId) || !validDateString(asOf)) return null;
  const rates = await loadApplicableRates(userId);
  return rateForDate(rates, asOf);
}

export async function setCompensationRate(
  actor: EarningsActor,
  input: Record<string, unknown>,
): Promise<{ rate: CompensationRate; flaggedReports: number }> {
  if (!canManageTitleCompensation(actor.role)) {
    throw new ApiError(403, "Only the Master Administrator can configure compensation rates.");
  }
  const errors: Record<string, string> = {};
  const userId = text(input.userId ?? input.user_id);
  if (!isUuid(userId)) errors.user_id = "Select an employee.";
  const hourlyWage = parseMoneyInput(input.hourly_wage ?? input.hourlyWage, "hourly_wage", errors);
  const payPerTitle = parseMoneyInput(input.pay_per_title ?? input.payPerTitle, "pay_per_title", errors);
  const rawCategory = text(input.title_transaction_type ?? input.titleTransactionType);
  if (rawCategory && !TITLE_TRANSACTION_CATEGORY_VALUES.includes(rawCategory)) {
    errors.title_transaction_type = "Select a valid Title Transaction Type or All qualifying transactions.";
  }
  const rateCategory = rawCategory || null;
  const effectiveStart = text(input.effective_start_date ?? input.effectiveStartDate);
  if (!validDateString(effectiveStart)) {
    errors.effective_start_date = "Enter a valid effective date (YYYY-MM-DD).";
  }
  const notes = validateRequiredNote(input.notes, "notes", errors);
  const active = parseBoolInput(input.active, true);
  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, "Please correct the highlighted fields.", errors);
  }

  const result = await withTransaction(async (client) => {
    const employee = await client.query<{ id: string; name: string; email: string }>(
      "SELECT id, name, email FROM users WHERE id = $1 LIMIT 1",
      [userId],
    );
    if (!employee.rows[0]) {
      throw new ApiError(404, "Employee not found.", { user_id: "Employee not found." });
    }
    // Serialize rate changes per employee.
    const existing = await client.query<RawRate>(
      `SELECT r.*, u.name AS user_name
         FROM employee_compensation_rates r
         JOIN users u ON u.id = r.user_id
        WHERE r.user_id = $1 AND r.superseded_by_id IS NULL
        ORDER BY r.effective_start_date DESC, r.created_at DESC
        FOR UPDATE OF r`,
      [userId],
    );
    const latest = existing.rows[0] ? normalizeRate(existing.rows[0]) : null;
    if (latest && effectiveStart <= latest.effective_start_date) {
      throw new ApiError(
        409,
        "The new effective date must be after the current rate's effective start date. Use Correct Rate if the existing rate was entered incorrectly.",
        { effective_start_date: `Choose a date after ${latest.effective_start_date}.` },
      );
    }

    if (latest) {
      const dayBefore = addDays(effectiveStart, -1);
      const closingEnd =
        latest.effective_end_date && latest.effective_end_date < dayBefore ? latest.effective_end_date : dayBefore;
      await client.query(
        `UPDATE employee_compensation_rates
            SET effective_end_date = $2,
                active = false,
                updated_by = $3,
                updated_by_name = $4,
                updated_at = now()
          WHERE id = $1`,
        [latest.id, closingEnd, actor.id, actor.name],
      );
    }

    const inserted = await client.query<RawRate>(
      `INSERT INTO employee_compensation_rates
         (user_id, hourly_wage, pay_per_title, effective_start_date, effective_end_date, active, notes,
          created_by, created_by_name, title_transaction_type)
       VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,$8,$9)
       RETURNING *, (SELECT name FROM users WHERE id = $1) AS user_name`,
      [userId, hourlyWage, payPerTitle, effectiveStart, active, notes, actor.id, actor.name, rateCategory],
    );
    const rate = normalizeRate(inserted.rows[0]);
    const flaggedReports = await flagSubmittedWeeks(client, {
      userId,
      rangeStart: effectiveStart,
      rangeEnd: null,
      rateId: rate.id,
      reason: `New compensation rate (effective ${effectiveStart}): ${notes}`,
      actor,
    });
    return {
      rate,
      employee: employee.rows[0],
      previous: latest,
      flaggedReports,
    };
  });

  await recordAuditEvent({
    event_type: "earnings.rate_created",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: userId,
    targetEmail: result.employee.email,
    details: {
      rateId: result.rate.id,
      hourlyWage: result.rate.hourly_wage,
      payPerTitle: result.rate.pay_per_title,
      effectiveStartDate: result.rate.effective_start_date,
      active: result.rate.active,
      previousRateId: result.previous?.id ?? null,
      previousEffectiveEndDate: result.previous ? addDays(effectiveStart, -1) : null,
      notes,
      flaggedReports: result.flaggedReports,
    },
  });

  return { rate: result.rate, flaggedReports: result.flaggedReports };
}

async function flagSubmittedWeeks(
  client: PoolClient,
  params: {
    userId: string;
    rangeStart: string;
    rangeEnd: string | null;
    rateId?: string | null;
    titleCompletionId?: string | null;
    submissionId?: string | null;
    reason: string;
    actor: EarningsActor;
  },
): Promise<number> {
  const rangeEnd = params.rangeEnd ?? OPEN_END;
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO weekly_report_review_flags
       (user_id, week_start, week_end, report_id, revision_id, rate_id, title_completion_id,
        reason, flagged_by, flagged_by_name, submission_id)
     SELECT wr.user_id, wr.week_start, wr.week_end, wr.id, rev.id, $3, $4, $5, $6, $7, $9::uuid
       FROM weekly_reports wr
       JOIN LATERAL (
         SELECT id FROM weekly_report_revisions rv
          WHERE rv.report_id = wr.id
          ORDER BY rv.version DESC
          LIMIT 1
       ) rev ON true
      WHERE wr.user_id = $1
        AND wr.status IN ('submitted', 'corrected_resubmitted')
        AND wr.week_start <= $8::date
        AND wr.week_end >= $2::date
        AND NOT EXISTS (
          SELECT 1 FROM weekly_report_review_flags f
           WHERE f.user_id = wr.user_id
             AND f.week_start = wr.week_start
             AND f.resolved_at IS NULL
             AND f.rate_id IS NOT DISTINCT FROM $3::uuid
             AND f.title_completion_id IS NOT DISTINCT FROM $4::uuid
             AND f.submission_id IS NOT DISTINCT FROM $9::uuid
             AND f.reason = $5
        )
     RETURNING id`,
    [
      params.userId,
      params.rangeStart,
      params.rateId ?? null,
      params.titleCompletionId ?? null,
      params.reason,
      params.actor.id,
      params.actor.name,
      rangeEnd,
      params.submissionId ?? null,
    ],
  );
  return inserted.rowCount ?? 0;
}

export async function correctCompensationRate(
  actor: EarningsActor,
  rateId: string,
  input: Record<string, unknown>,
): Promise<{ rate: CompensationRate; flaggedReports: number }> {
  if (!canManageTitleCompensation(actor.role)) {
    throw new ApiError(403, "Only the Master Administrator can correct compensation rates.");
  }
  if (!isUuid(rateId)) throw new ApiError(404, "Compensation rate not found.");

  const errors: Record<string, string> = {};
  const reason = validateRequiredNote(input.reason ?? input.correction_reason, "reason", errors);
  const hourlyProvided = input.hourly_wage !== undefined || input.hourlyWage !== undefined;
  const titleProvided = input.pay_per_title !== undefined || input.payPerTitle !== undefined;
  const startProvided = input.effective_start_date !== undefined || input.effectiveStartDate !== undefined;
  const endProvided = input.effective_end_date !== undefined || input.effectiveEndDate !== undefined;
  const notesProvided = input.notes !== undefined;

  let hourlyWage = 0;
  let payPerTitle = 0;
  let effectiveStart = "";
  let effectiveEnd: string | null = null;
  if (hourlyProvided) hourlyWage = parseMoneyInput(input.hourly_wage ?? input.hourlyWage, "hourly_wage", errors);
  if (titleProvided) payPerTitle = parseMoneyInput(input.pay_per_title ?? input.payPerTitle, "pay_per_title", errors);
  if (startProvided) {
    effectiveStart = text(input.effective_start_date ?? input.effectiveStartDate);
    if (!validDateString(effectiveStart)) {
      errors.effective_start_date = "Enter a valid effective start date (YYYY-MM-DD).";
    }
  }
  if (endProvided) {
    const rawEnd = text(input.effective_end_date ?? input.effectiveEndDate);
    if (rawEnd) {
      if (!validDateString(rawEnd)) {
        errors.effective_end_date = "Enter a valid effective end date (YYYY-MM-DD).";
      } else {
        effectiveEnd = rawEnd;
      }
    } else {
      effectiveEnd = null;
    }
  }
  let notes: string | null | undefined;
  if (notesProvided) {
    const rawNotes = text(input.notes);
    if (rawNotes.length > 2000) errors.notes = "Keep this note to 2000 characters or fewer.";
    notes = rawNotes || null;
  }

  const result = await withTransaction(async (client) => {
    const targetRows = await client.query<RawRate>(
      `SELECT r.*, u.name AS user_name
         FROM employee_compensation_rates r
         JOIN users u ON u.id = r.user_id
        WHERE r.id = $1
        LIMIT 1
        FOR UPDATE OF r`,
      [rateId],
    );
    if (!targetRows.rows[0]) throw new ApiError(404, "Compensation rate not found.");
    const original = normalizeRate(targetRows.rows[0]);
    if (original.superseded_by_id) {
      throw new ApiError(
        409,
        "This rate was already replaced or corrected. Correct the current replacement rate instead.",
      );
    }

    if (!hourlyProvided) hourlyWage = original.hourly_wage;
    if (!titleProvided) payPerTitle = original.pay_per_title;
    if (!startProvided) effectiveStart = original.effective_start_date;
    if (!endProvided) effectiveEnd = original.effective_end_date;
    if (!notesProvided) notes = original.notes;
    if (Object.keys(errors).length > 0) {
      throw new ApiError(400, "Please correct the highlighted fields.", errors);
    }
    if (effectiveEnd && effectiveEnd < effectiveStart) {
      throw new ApiError(400, "Effective end date cannot be before the start date.", {
        effective_end_date: "End date must be on or after the start date.",
      });
    }

    const others = await client.query<RawRate>(
      `SELECT r.*, u.name AS user_name
         FROM employee_compensation_rates r
         JOIN users u ON u.id = r.user_id
        WHERE r.user_id = $1 AND r.superseded_by_id IS NULL AND r.id <> $2`,
      [original.user_id, original.id],
    );
    const newStart = effectiveStart;
    const newEnd = effectiveEnd ?? OPEN_END;
    for (const row of others.rows) {
      const other = normalizeRate(row);
      const otherEnd = other.effective_end_date ?? OPEN_END;
      if (newStart <= otherEnd && other.effective_start_date <= newEnd) {
        throw new ApiError(
          409,
          `The corrected effective dates overlap another rate (${other.effective_start_date} to ${other.effective_end_date ?? "open"}). Adjust the dates so the periods do not overlap.`,
          { effective_start_date: "Corrected dates overlap another compensation rate." },
        );
      }
    }

    const inserted = await client.query<RawRate>(
      `INSERT INTO employee_compensation_rates
         (user_id, hourly_wage, pay_per_title, effective_start_date, effective_end_date, active, notes,
          created_by, created_by_name, correction_of_id, corrected_by, corrected_by_name, corrected_at,
          correction_reason, title_transaction_type)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now(),$13,$14)
       RETURNING *, (SELECT name FROM users WHERE id = $1) AS user_name`,
      [
        original.user_id,
        hourlyWage,
        payPerTitle,
        effectiveStart,
        effectiveEnd,
        original.active,
        notes,
        actor.id,
        actor.name,
        original.id,
        actor.id,
        actor.name,
        reason,
        original.title_transaction_type,
      ],
    );
    const corrected = normalizeRate(inserted.rows[0]);

    await client.query(
      `UPDATE employee_compensation_rates
          SET superseded_by_id = $2,
              updated_by = $3,
              updated_by_name = $4,
              updated_at = now()
        WHERE id = $1`,
      [original.id, corrected.id, actor.id, actor.name],
    );

    // Flag every submitted week touched by the original or corrected period.
    const starts = [original.effective_start_date, effectiveStart];
    const ends: Array<string | null> = [original.effective_end_date, effectiveEnd];
    const rangeStart = starts.sort()[0];
    const unbounded = ends.some((end) => end === null);
    const rangeEnd = unbounded ? null : ends.filter((end): end is string => Boolean(end)).sort().slice(-1)[0] ?? null;
    const flagged = await flagSubmittedWeeks(client, {
      userId: original.user_id,
      rangeStart,
      rangeEnd,
      rateId: corrected.id,
      reason: `Compensation rate corrected (effective ${effectiveStart}): ${reason}`,
      actor,
    });

    return {
      rate: corrected,
      original,
      flaggedReports: flagged,
    };
  });

  const employee = await actorUser(null, result.original.user_id);
  await recordAuditEvent({
    event_type: "earnings.rate_corrected",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: result.original.user_id,
    targetEmail: null,
    details: {
      originalRateId: result.original.id,
      correctedRateId: result.rate.id,
      previousHourlyWage: result.original.hourly_wage,
      previousPayPerTitle: result.original.pay_per_title,
      previousEffectiveStartDate: result.original.effective_start_date,
      previousEffectiveEndDate: result.original.effective_end_date,
      correctedHourlyWage: result.rate.hourly_wage,
      correctedPayPerTitle: result.rate.pay_per_title,
      correctedEffectiveStartDate: result.rate.effective_start_date,
      correctedEffectiveEndDate: result.rate.effective_end_date,
      reason,
      flaggedReports: result.flaggedReports,
      employeeName: employee?.name ?? null,
    },
  });

  return { rate: result.rate, flaggedReports: result.flaggedReports };
}

/* ------------------------------------------------------------------ time + titles loaders */

type LoadedEntry = {
  id: string;
  work_date: string;
  hours: number;
  rate: CompensationRate | null;
  location_id: string | null;
  location_name: string;
};

type LoadedTitle = WeeklyEarningsTitle;

function computeEntryHours(clockIn: string, clockOut: string | null, breakMinutes: number): number | null {
  if (!clockOut) return null;
  const start = Date.parse(clockIn);
  const end = Date.parse(clockOut);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const hours = (end - start) / 3_600_000 - breakMinutes / 60;
  return round2(Math.max(0, hours));
}

async function loadUserEntries(
  userId: string,
  startDate: string,
  endDate: string,
  locationScope: LocationScope,
  rates: CompensationRate[],
): Promise<LoadedEntry[]> {
  if (!isUuid(userId)) return [];
  const params: unknown[] = [userId, startDate, endDate];
  const scope = locationScopeClause("e.location_id", locationScope, params.length + 1);
  params.push(...scope.params);
  const rows = await query<{
    id: string;
    clock_in: unknown;
    clock_out: unknown;
    break_minutes: number | string;
    work_date: string;
    location_id: string | null;
    location_name: string | null;
  }>(
    `SELECT e.id, e.clock_in, e.clock_out, e.break_minutes,
            (e.clock_in AT TIME ZONE '${TZ}')::date::text AS work_date,
            e.location_id,
            COALESCE(e.location_name_snapshot, l.name) AS location_name
       FROM time_entries e
       LEFT JOIN locations l ON l.id = e.location_id
      WHERE e.user_id = $1
        AND e.deleted_at IS NULL
        AND e.clock_out IS NOT NULL
        AND e.approved_at IS NOT NULL
        AND (e.clock_in AT TIME ZONE '${TZ}')::date BETWEEN $2::date AND $3::date
        AND ${scope.sql}
      ORDER BY e.clock_in ASC, e.created_at ASC, e.id ASC`,
    params,
  );
  const seen = new Set<string>();
  const result: LoadedEntry[] = [];
  for (const row of rows) {
    const clockIn = isoString(row.clock_in);
    const clockOut = isoNullable(row.clock_out);
    const breakMinutes = Number(row.break_minutes) || 0;
    const key = `${clockIn}|${clockOut}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const hours = computeEntryHours(clockIn, clockOut, breakMinutes);
    if (hours === null) continue;
    result.push({
      id: row.id,
      work_date: row.work_date,
      hours,
      rate: rateForDate(rates, row.work_date),
      location_id: row.location_id,
      location_name: row.location_name || "Unassigned",
    });
  }
  return result;
}

/**
 * Per-title earnings come from recorded BMV submissions (title_bmv_submissions)
 * and their single earnings record (employee_title_earnings). The earnings
 * record stores the employee, the rate and the submission date that applied
 * when the submission was saved, so later edits never create new pay.
 */
async function loadQualifyingTitles(
  userId: string,
  startDate: string,
  endDate: string,
  locationScope: LocationScope,
): Promise<LoadedTitle[]> {
  if (!isUuid(userId)) return [];
  const params: unknown[] = [userId, startDate, endDate];
  const scope = locationScopeClause("COALESCE(s.dealership_location_id, v.dealership_location_id)", locationScope, params.length + 1);
  params.push(...scope.params);
  const rows = await query<{
    id: string;
    earnings_id: string | null;
    submission_id: string;
    title_transaction_id: string;
    vehicle_id: string;
    vin: string;
    vehicle_label: string;
    customer_name: string | null;
    deal_number: string | null;
    dealership_location_id: string | null;
    dealership_location_name: string | null;
    bmv_location_name: string | null;
    title_transaction_type: string | null;
    transaction_description: string | null;
    submitted_at: unknown;
    bmv_status: string | null;
    review_flagged_at: unknown;
    review_flag_reason: string | null;
    adjustment_total: number | string | null;
    original_earnings: number | string | null;
    submission_date: string;
    submitted_by: string | null;
    submitted_by_name: string | null;
    source: string;
    rate_id: string | null;
    pay_per_title: number | string | null;
    earnings: number | string | null;
    status: "active" | "reversed";
    reversed_at: unknown;
    reversal_reason: string | null;
  }>(
    `SELECT e.id AS earnings_id, e.id, s.id AS submission_id, s.title_transaction_id, s.vehicle_id,
            COALESCE(s.vin, v.vin) AS vin,
            COALESCE(s.vehicle_label, concat_ws(' ', v.year, v.make, v.model)) AS vehicle_label,
            s.customer_name, s.deal_number,
            COALESCE(s.dealership_location_id, v.dealership_location_id) AS dealership_location_id,
            COALESCE(s.dealership_location_name, l.name) AS dealership_location_name,
            s.bmv_location_name,
            COALESCE(e.title_transaction_type, s.title_transaction_type) AS title_transaction_type,
            COALESCE(e.transaction_description, s.transaction_description) AS transaction_description,
            e.submitted_at,
            s.bmv_status,
            e.review_flagged_at,
            e.review_flag_reason,
            COALESCE(e.adjustment_total, 0) AS adjustment_total,
            e.amount AS original_earnings,
            e.submission_date::text AS submission_date,
            e.user_id AS submitted_by,
            COALESCE(s.submitted_by_name, u.name) AS submitted_by_name,
            s.source,
            e.rate_id,
            e.pay_per_title,
            (e.amount + COALESCE(e.adjustment_total, 0)) AS earnings,
            e.status,
            e.reversed_at,
            e.reversal_reason
       FROM employee_title_earnings e
       JOIN title_bmv_submissions s ON s.id = e.submission_id
       JOIN vehicles v ON v.id = e.vehicle_id AND v.deleted_at IS NULL
       LEFT JOIN locations l ON l.id = COALESCE(s.dealership_location_id, v.dealership_location_id)
       LEFT JOIN users u ON u.id = e.user_id
      WHERE e.user_id = $1
        AND e.submission_date BETWEEN $2::date AND $3::date
        AND ${scope.sql}
      ORDER BY e.submission_date ASC, e.created_at ASC, e.id ASC`,
    params,
  );
  return rows.map((row) => ({
    id: row.id,
    earnings_id: row.earnings_id,
    submission_id: row.submission_id,
    title_transaction_id: row.title_transaction_id,
    vehicle_id: row.vehicle_id,
    vin: row.vin,
    vehicle_label: row.vehicle_label,
    customer_name: row.customer_name ?? null,
    deal_number: row.deal_number ?? null,
    dealership_location_id: row.dealership_location_id ?? null,
    dealership_location_name: row.dealership_location_name ?? null,
    bmv_location_name: row.bmv_location_name ?? null,
    title_transaction_type: row.title_transaction_type ?? null,
    transaction_description: row.transaction_description ?? null,
    submitted_at: row.submitted_at ? isoString(row.submitted_at) : null,
    bmv_status: row.bmv_status ?? null,
    review_flagged_at: row.review_flagged_at ? isoString(row.review_flagged_at) : null,
    review_flag_reason: row.review_flag_reason ?? null,
    adjustments: round2(Number(row.adjustment_total) || 0),
    original_earnings: round2(Number(row.original_earnings) || 0),
    submission_date: row.submission_date,
    submitted_by: row.submitted_by ?? null,
    submitted_by_name: row.submitted_by_name ?? null,
    completed_at: row.submission_date,
    completion_date: row.submission_date,
    source: row.source,
    rate_id: row.rate_id ?? null,
    pay_per_title: row.pay_per_title === null || row.pay_per_title === undefined ? null : round2(Number(row.pay_per_title)),
    earnings: round2(Number(row.earnings) || 0),
    status: row.status,
    reversed_at: row.reversed_at ? isoString(row.reversed_at) : null,
    reversal_reason: row.reversal_reason ?? null,
  }));
}

async function loadExcludedTitles(
  userId: string,
  startDate: string,
  endDate: string,
  locationScope: LocationScope,
): Promise<WeeklyEarningsExcludedTitle[]> {
  if (!isUuid(userId)) return [];
  const params: unknown[] = [userId, startDate, endDate];
  const scope = locationScopeClause("COALESCE(s.dealership_location_id, v.dealership_location_id)", locationScope, params.length + 1);
  params.push(...scope.params);
  const rows = await query<{
    id: string;
    submission_id: string;
    vehicle_id: string;
    vin: string;
    vehicle_label: string;
    submission_date: string;
    submitted_by_name: string | null;
    source: string;
    excluded_at: unknown;
    excluded_by_name: string | null;
    exclusion_reason: string | null;
  }>(
    `SELECT e.id, s.id AS submission_id, s.vehicle_id, COALESCE(s.vin, v.vin) AS vin,
            COALESCE(s.vehicle_label, concat_ws(' ', v.year, v.make, v.model)) AS vehicle_label,
            e.submission_date::text AS submission_date,
            COALESCE(s.submitted_by_name, su.name) AS submitted_by_name,
            s.source, e.reversed_at AS excluded_at,
            ru.name AS excluded_by_name, e.reversal_reason AS exclusion_reason
       FROM employee_title_earnings e
       JOIN title_bmv_submissions s ON s.id = e.submission_id
       JOIN vehicles v ON v.id = e.vehicle_id AND v.deleted_at IS NULL
       LEFT JOIN users su ON su.id = s.submitted_by
       LEFT JOIN users ru ON ru.id = e.reversed_by
      WHERE e.user_id = $1
        AND e.status = 'reversed'
        AND e.submission_date BETWEEN $2::date AND $3::date
        AND ${scope.sql}
      ORDER BY e.submission_date DESC, e.id DESC`,
    params,
  );
  return rows.map((row) => ({
    id: row.id,
    submission_id: row.submission_id,
    vehicle_id: row.vehicle_id,
    vin: row.vin,
    vehicle_label: row.vehicle_label,
    submission_date: row.submission_date,
    submitted_by_name: row.submitted_by_name ?? null,
    completed_at: row.submission_date,
    completion_date: row.submission_date,
    source: row.source,
    excluded_at: isoString(row.excluded_at),
    excluded_by_name: row.excluded_by_name ?? null,
    exclusion_reason: row.exclusion_reason ?? null,
  }));
}

/* ------------------------------------------------------------------ payments */

type RawPayment = {
  id: string;
  payment_number: string;
  user_id: string;
  user_name: string;
  amount: number | string;
  date_received: string;
  payment_method: string;
  week_start: string;
  week_end: string;
  reference_number: string | null;
  notes: string | null;
  created_by_name: string | null;
  created_at: unknown;
  updated_by_name: string | null;
  updated_at: unknown;
  voided_at: unknown;
  void_reason: string | null;
  allocation_week_start: string;
  allocation_week_end: string;
  allocation_voided_at: unknown;
};

async function hydratePayments(rows: RawPayment[]): Promise<PaymentItem[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [proofRows, auditRows, allocationRows] = await Promise.all([
    query<{
      id: string;
      entity_id: string;
      original_filename: string;
      mime_type: string;
      file_size: number | string;
      created_at: unknown;
    }>(
      `SELECT id, entity_id, original_filename, mime_type, file_size, created_at
         FROM attachments
        WHERE entity_type = 'payment' AND entity_id = ANY($1::uuid[]) AND deleted_at IS NULL
        ORDER BY created_at ASC, id ASC`,
      [ids],
    ),
    query<{
      id: string;
      payment_id: string;
      action: "created" | "corrected" | "voided";
      reason: string | null;
      changed_by_name: string | null;
      changed_at: unknown;
      previous_values: unknown;
      new_values: unknown;
    }>(
      `SELECT id, payment_id, action, reason, changed_by_name, changed_at, previous_values, new_values
         FROM payment_audits
        WHERE payment_id = ANY($1::uuid[])
        ORDER BY changed_at DESC, id DESC`,
      [ids],
    ),
    query<{
      id: string;
      payment_id: string;
      earning_id: string | null;
      week_start: string;
      week_end: string;
      amount: number | string;
      voided_at: unknown;
      vehicle_label: string | null;
      vin: string | null;
      submission_date: string | null;
      title_transaction_type: string | null;
      earning_amount: number | string | null;
    }>(
      `SELECT pa.id, pa.payment_id, pa.earning_id, pa.week_start::text AS week_start,
              pa.week_end::text AS week_end, pa.amount, pa.voided_at,
              e.title_transaction_type, e.submission_date::text AS submission_date,
              e.amount AS earning_amount, v.vin,
              concat_ws(' ', v.year, v.make, v.model) AS vehicle_label
         FROM payment_allocations pa
         LEFT JOIN employee_title_earnings e ON e.id = pa.earning_id
         LEFT JOIN vehicles v ON v.id = e.vehicle_id
        WHERE pa.payment_id = ANY($1::uuid[])
        ORDER BY pa.created_at ASC, pa.id ASC`,
      [ids],
    ),
  ]);
  const proofsByPayment = new Map<string, PaymentProof[]>();
  for (const proof of proofRows) {
    const list = proofsByPayment.get(proof.entity_id) ?? [];
    list.push({
      id: proof.id,
      original_filename: proof.original_filename,
      mime_type: proof.mime_type,
      file_size: Number(proof.file_size) || 0,
      created_at: isoString(proof.created_at),
    });
    proofsByPayment.set(proof.entity_id, list);
  }
  const auditsByPayment = new Map<string, PaymentAudit[]>();
  for (const audit of auditRows) {
    const list = auditsByPayment.get(audit.payment_id) ?? [];
    list.push({
      id: audit.id,
      action: audit.action,
      reason: audit.reason ?? null,
      changed_by_name: audit.changed_by_name ?? null,
      changed_at: isoString(audit.changed_at),
      previous_values: parseJsonObject(audit.previous_values),
      new_values: parseJsonObject(audit.new_values),
    });
    auditsByPayment.set(audit.payment_id, list);
  }
  const allocationsByPayment = new Map<string, PaymentAllocation[]>();
  for (const allocation of allocationRows) {
    const list = allocationsByPayment.get(allocation.payment_id) ?? [];
    list.push({
      id: allocation.id,
      earning_id: allocation.earning_id,
      week_start: allocation.week_start,
      week_end: allocation.week_end,
      amount: round2(Number(allocation.amount) || 0),
      voided_at: isoString(allocation.voided_at),
      vehicle_label: allocation.vehicle_label ?? null,
      vin: allocation.vin ?? null,
      submission_date: allocation.submission_date ?? null,
      title_transaction_type: allocation.title_transaction_type ?? null,
      earning_amount: allocation.earning_amount === null ? null : round2(Number(allocation.earning_amount) || 0),
    });
    allocationsByPayment.set(allocation.payment_id, list);
  }
  return rows.map((row) => {
    const allocations = allocationsByPayment.get(row.id) ?? [];
    const activeAllocations = allocations.filter((allocation) => !allocation.voided_at);
    const allocated = round2(activeAllocations.reduce((sum, allocation) => sum + allocation.amount, 0));
    const amount = round2(Number(row.amount) || 0);
    const firstAllocation = activeAllocations[0] ?? allocations[0];
    return {
      id: row.id,
      payment_number: row.payment_number,
      user_id: row.user_id,
      user_name: row.user_name,
      amount,
      date_received: row.date_received,
      payment_method: row.payment_method,
      payment_method_label: EARNINGS_PAYMENT_METHODS.label(row.payment_method),
      week_start: firstAllocation?.week_start ?? row.allocation_week_start,
      week_end: firstAllocation?.week_end ?? row.allocation_week_end,
      reference_number: row.reference_number ?? null,
      notes: row.notes ?? null,
      recorded_by_name: row.created_by_name ?? null,
      created_at: isoString(row.created_at),
      updated_by_name: row.updated_by_name ?? null,
      updated_at: isoString(row.updated_at),
      voided_at: row.voided_at || row.allocation_voided_at ? isoString(row.voided_at ?? row.allocation_voided_at) : null,
      void_reason: row.void_reason ?? null,
      proof_attachments: proofsByPayment.get(row.id) ?? [],
      audits: auditsByPayment.get(row.id) ?? [],
      allocations,
      allocated_amount: allocated,
      unallocated_amount: round2(amount - allocated),
    };
  });
}

const PAYMENT_SELECT = `
  SELECT p.id, p.payment_number, p.user_id, u.name AS user_name, p.amount, p.date_received,
         p.payment_method, p.reference_number, p.notes, p.created_by_name, p.created_at,
         p.updated_by_name, p.updated_at, p.voided_at, p.void_reason,
         pa.week_start AS allocation_week_start, pa.week_end AS allocation_week_end,
         pa.voided_at AS allocation_voided_at
    FROM employee_payments p
    LEFT JOIN LATERAL (
      SELECT week_start, week_end, voided_at
        FROM payment_allocations
       WHERE payment_id = p.id
       ORDER BY (voided_at IS NOT NULL), created_at ASC, id ASC
       LIMIT 1
    ) pa ON TRUE
    JOIN users u ON u.id = p.user_id
`;

export async function listPayments(params: {
  userId?: string;
  userIds?: string[];
  weekStart?: string;
  weekFrom?: string;
  weekTo?: string;
  limit?: number;
}): Promise<PaymentItem[]> {
  const where: string[] = [];
  const values: unknown[] = [];
  if (params.userId) {
    if (!isUuid(params.userId)) return [];
    values.push(params.userId);
    where.push(`p.user_id = $${values.length}`);
  } else if (params.userIds) {
    const ids = params.userIds.filter(isUuid);
    if (ids.length === 0) return [];
    values.push(ids);
    where.push(`p.user_id = ANY($${values.length}::uuid[])`);
  }
  if (params.weekStart) {
    if (!validDateString(params.weekStart)) return [];
    values.push(mondayOf(params.weekStart));
    where.push(
      `EXISTS (SELECT 1 FROM payment_allocations pa WHERE pa.payment_id = p.id AND pa.voided_at IS NULL AND pa.week_start = $${values.length})`,
    );
  }
  if (params.weekFrom) {
    if (!validDateString(params.weekFrom)) return [];
    values.push(mondayOf(params.weekFrom));
    where.push(
      `EXISTS (SELECT 1 FROM payment_allocations pa WHERE pa.payment_id = p.id AND pa.voided_at IS NULL AND pa.week_start >= $${values.length})`,
    );
  }
  if (params.weekTo) {
    if (!validDateString(params.weekTo)) return [];
    values.push(mondayOf(params.weekTo));
    where.push(
      `EXISTS (SELECT 1 FROM payment_allocations pa WHERE pa.payment_id = p.id AND pa.voided_at IS NULL AND pa.week_start <= $${values.length})`,
    );
  }
  const limit = Math.min(Math.max(params.limit ?? 500, 1), 2000);
  values.push(limit);
  const rows = await query<RawPayment>(
    `${PAYMENT_SELECT}
      ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY p.date_received DESC, p.created_at DESC, p.id DESC
      LIMIT $${values.length}`,
    values,
  );
  return hydratePayments(rows);
}

export async function getPaymentById(paymentId: string): Promise<PaymentItem | null> {
  if (!isUuid(paymentId)) return null;
  const rows = await query<RawPayment>(
    `${PAYMENT_SELECT}
      WHERE p.id = $1
      LIMIT 1`,
    [paymentId],
  );
  const items = await hydratePayments(rows);
  return items[0] ?? null;
}

export function canViewPayment(
  actor: { id: string; role: string },
  payment: { user_id: string },
): boolean {
  return payment.user_id === actor.id || canSupervise(actor.role);
}

function validatePaymentFields(
  input: Record<string, unknown>,
  errors: Record<string, string>,
  existing?: { week_start: string; date_received: string },
): {
  amount: number;
  dateReceived: string;
  paymentMethod: string;
  weekStart: string;
  weekEnd: string;
  referenceNumber: string | null;
  notes: string | null;
} {
  const amount = parseMoneyInput(input.amount ?? input.payment_amount, "amount", errors, false);
  let dateReceived = text(input.date_received ?? input.dateReceived);
  if (!dateReceived && existing) dateReceived = existing.date_received;
  if (!validDateString(dateReceived)) {
    errors.date_received = "Enter a valid date received (YYYY-MM-DD).";
  }
  const paymentMethod = text(input.payment_method ?? input.paymentMethod);
  if (!EARNINGS_PAYMENT_METHODS.values.includes(paymentMethod)) {
    errors.payment_method = "Select a payment method.";
  }
  let rawWeek = text(input.week_start ?? input.weekStart ?? input.pay_period);
  if (!rawWeek && existing) rawWeek = existing.week_start;
  if (!rawWeek && validDateString(dateReceived)) rawWeek = mondayOf(dateReceived);
  const weekStart = validDateString(rawWeek) ? mondayOf(rawWeek) : "";
  if (!weekStart) {
    errors.week_start = "Select the work week this payment applies to.";
  }
  const referenceNumber = optionalText(input.reference_number ?? input.referenceNumber);
  if (referenceNumber && referenceNumber.length > 120) {
    errors.reference_number = "Reference must be 120 characters or fewer.";
  }
  const notes = optionalText(input.notes);
  if (notes && notes.length > 2000) {
    errors.notes = "Notes must be 2000 characters or fewer.";
  }
  return {
    amount,
    dateReceived,
    paymentMethod,
    weekStart,
    weekEnd: weekStart ? weekEndFor(weekStart) : "",
    referenceNumber,
    notes,
  };
}

export async function recordPayment(
  actor: EarningsActor,
  input: Record<string, unknown>,
): Promise<PaymentItem> {
  if (!canSupervise(actor.role)) {
    throw new ApiError(403, "Only managers and administrators can record payments received.");
  }
  const errors: Record<string, string> = {};
  const userId = text(input.userId ?? input.user_id);
  if (!isUuid(userId)) errors.user_id = "Select an employee.";
  const fields = validatePaymentFields(input, errors);
  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, "Please correct the highlighted fields.", errors);
  }

  const rawAllocations = Array.isArray(input.allocations) ? input.allocations : [];
  const result = await withTransaction(async (client) => {
    const employee = await client.query<{ id: string; name: string; email: string }>(
      "SELECT id, name, email FROM users WHERE id = $1 LIMIT 1",
      [userId],
    );
    if (!employee.rows[0]) {
      throw new ApiError(404, "Employee not found.", { user_id: "Employee not found." });
    }

    type PlannedAllocation = {
      earningId: string | null;
      weekStart: string;
      weekEnd: string;
      amount: number;
    };
    const planned: PlannedAllocation[] = [];
    const seenEarnings = new Set<string>();
    const seenWeeks = new Set<string>();
    for (const raw of rawAllocations) {
      if (!raw || typeof raw !== "object") {
        throw new ApiError(400, "Payment allocation is not valid.", { allocations: "Enter valid allocations." });
      }
      const entry = raw as Record<string, unknown>;
      const allocationAmount = round2(Number(entry.amount));
      if (!Number.isFinite(allocationAmount) || allocationAmount <= 0) {
        throw new ApiError(400, "Enter a valid allocation amount.", { allocations: "Allocation amounts must be greater than zero." });
      }
      const earningId = optionalText(entry.earningId ?? entry.earning_id);
      if (earningId) {
        if (!canAccessTitleCompensation(actor.role)) {
          throw new ApiError(403, "Only authorized roles can allocate payments to title earnings.");
        }
        if (!isUuid(earningId)) throw new ApiError(400, "Select a valid earnings record.");
        if (seenEarnings.has(earningId)) throw new ApiError(400, "An earning can only be allocated once in a payment.");
        seenEarnings.add(earningId);
        const earningRows = await client.query<{
          id: string;
          user_id: string;
          amount: number | string;
          adjustment_total: number | string;
          week_start: string;
          week_end: string;
          status: string;
        }>(
          `SELECT id, user_id, amount, COALESCE(adjustment_total, 0) AS adjustment_total,
                  week_start::text AS week_start, week_end::text AS week_end, status
             FROM employee_title_earnings WHERE id = $1 FOR UPDATE`,
          [earningId],
        );
        const earning = earningRows.rows[0];
        if (!earning || earning.status !== "active") throw new ApiError(404, "Earnings record not found or not active.");
        if (earning.user_id !== userId) throw new ApiError(400, "The earnings record belongs to a different employee.");
        const allocatedRows = await client.query<{ allocated: number | string }>(
          `SELECT COALESCE(SUM(amount), 0) AS allocated FROM payment_allocations
            WHERE earning_id = $1 AND voided_at IS NULL`,
          [earningId],
        );
        const net = round2(Number(earning.amount) + Number(earning.adjustment_total));
        const already = round2(Number(allocatedRows.rows[0]?.allocated) || 0);
        const remaining = round2(net - already);
        if (allocationAmount > remaining + 0.005) {
          throw new ApiError(400, `Allocation exceeds the unpaid amount (${remaining.toFixed(2)}) for this earning.`, {
            allocations: "Allocation exceeds the unpaid amount for an earning.",
          });
        }
        planned.push({ earningId, weekStart: earning.week_start, weekEnd: earning.week_end, amount: allocationAmount });
      } else {
        const rawWeek = text(entry.week_start ?? entry.weekStart ?? entry.week);
        if (!validDateString(rawWeek)) throw new ApiError(400, "Select a valid payroll week for each allocation.");
        const weekStart = mondayOf(rawWeek);
        if (seenWeeks.has(weekStart)) throw new ApiError(400, "A payroll week can only be allocated once in a payment.");
        seenWeeks.add(weekStart);
        planned.push({ earningId: null, weekStart, weekEnd: weekEndFor(weekStart), amount: allocationAmount });
      }
    }
    const totalAllocated = round2(planned.reduce((sum, item) => sum + item.amount, 0));
    if (planned.length > 0 && totalAllocated > fields.amount + 0.005) {
      throw new ApiError(400, "Allocated amounts cannot exceed the payment amount.", {
        allocations: "Allocated amounts cannot exceed the payment amount.",
      });
    }
    if (planned.length === 0) {
      // Legacy behavior: one week allocation for the full payment amount.
      planned.push({ earningId: null, weekStart: fields.weekStart, weekEnd: fields.weekEnd, amount: fields.amount });
    }

    const inserted = await client.query<{ id: string; payment_number: string }>(
      `INSERT INTO employee_payments
         (user_id, amount, date_received, payment_method, week_start, week_end,
          reference_number, notes, created_by, created_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id, payment_number`,
      [
        userId,
        fields.amount,
        fields.dateReceived,
        fields.paymentMethod,
        fields.weekStart,
        fields.weekEnd,
        fields.referenceNumber,
        fields.notes,
        actor.id,
        actor.name,
      ],
    );
    const paymentId = inserted.rows[0].id;
    for (const allocation of planned) {
      await client.query(
        `INSERT INTO payment_allocations
           (payment_id, user_id, earning_id, week_start, week_end, amount, created_by, created_by_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          paymentId,
          userId,
          allocation.earningId,
          allocation.weekStart,
          allocation.weekEnd,
          allocation.amount,
          actor.id,
          actor.name,
        ],
      );
    }
    await client.query(
      `INSERT INTO payment_audits (payment_id, action, changed_by, changed_by_name, new_values)
       VALUES ($1, 'created', $2, $3, $4::jsonb)`,
      [
        paymentId,
        actor.id,
        actor.name,
        JSON.stringify({
          amount: fields.amount,
          date_received: fields.dateReceived,
          payment_method: fields.paymentMethod,
          week_start: fields.weekStart,
          week_end: fields.weekEnd,
          reference_number: fields.referenceNumber,
          notes: fields.notes,
          payment_number: inserted.rows[0].payment_number,
          allocations: planned,
          unallocated_amount: round2(fields.amount - totalAllocated),
        }),
      ],
    );
    return { paymentId, paymentNumber: inserted.rows[0].payment_number, employee: employee.rows[0] };
  });

  await recordAuditEvent({
    event_type: "earnings.payment_recorded",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: userId,
    targetEmail: result.employee.email,
    details: {
      paymentId: result.paymentId,
      paymentNumber: result.paymentNumber,
      amount: fields.amount,
      dateReceived: fields.dateReceived,
      paymentMethod: fields.paymentMethod,
      weekStart: fields.weekStart,
      weekEnd: fields.weekEnd,
      referenceNumber: fields.referenceNumber,
    },
  });

  try {
    const outstandingRows = await query<{ outstanding: number | string }>(
      `SELECT COALESCE(SUM(GREATEST(COALESCE(e.amount, 0) + COALESCE(e.adjustment_total, 0) - COALESCE(a.allocated, 0), 0)), 0) AS outstanding
         FROM employee_title_earnings e
         LEFT JOIN (
           SELECT earning_id, SUM(amount) AS allocated
             FROM payment_allocations
            WHERE voided_at IS NULL AND earning_id IS NOT NULL
            GROUP BY earning_id
         ) a ON a.earning_id = e.id
        WHERE e.user_id = $1 AND e.status = 'active'`,
      [userId],
    );
    const amountText = `$${Number(fields.amount).toFixed(2)}`;
    const outstandingText = `$${Number(outstandingRows[0]?.outstanding ?? 0).toFixed(2)}`;
    const paymentDate = emailDateTime(new Date().toISOString());
    await sendTemplateEmail({
      key: "employee_payment_recorded",
      to: { email: result.employee.email, name: result.employee.name },
      origin: emailOrigin(),
      actorId: actor.id,
      data: employeeEmailData({
        recipientName: result.employee.name,
        actionUrl: `${emailOrigin()}/earnings`,
        details: [
          { label: "Payment amount", value: amountText },
          { label: "Payment date", value: fields.dateReceived },
          { label: "Payment method", value: fields.paymentMethod },
          { label: "Reference", value: result.paymentNumber },
          { label: "Outstanding balance", value: outstandingText },
        ],
        values: {
          payment_amount: amountText,
          payment_date: fields.dateReceived,
          payment_method: fields.paymentMethod,
          reference_number: result.paymentNumber,
          outstanding_balance: outstandingText,
        },
      }),
    });
  } catch (error) {
    console.error("[payment-email] failed", error instanceof Error ? error.message : "error");
  }

  return (await getPaymentById(result.paymentId)) as PaymentItem;
}

export async function correctPayment(
  actor: EarningsActor,
  paymentId: string,
  input: Record<string, unknown>,
): Promise<PaymentItem> {
  if (!canSupervise(actor.role)) {
    throw new ApiError(403, "Only managers and administrators can correct payment records.");
  }
  if (!isUuid(paymentId)) throw new ApiError(404, "Payment not found.");

  const errors: Record<string, string> = {};
  const reason = validateRequiredNote(input.reason, "reason", errors);
  const result = await withTransaction(async (client) => {
    const existingRows = await client.query<{
      id: string;
      payment_number: string;
      user_id: string;
      amount: number | string;
      date_received: string;
      payment_method: string;
      week_start: string;
      reference_number: string | null;
      notes: string | null;
      voided_at: unknown;
      week_end: string;
      allocation_week_start: string;
      allocation_week_end: string;
    }>(
      `SELECT p.*,
              (SELECT week_start::text FROM payment_allocations WHERE payment_id = p.id ORDER BY created_at ASC LIMIT 1) AS allocation_week_start,
              (SELECT week_end::text FROM payment_allocations WHERE payment_id = p.id ORDER BY created_at ASC LIMIT 1) AS allocation_week_end
         FROM employee_payments p
        WHERE p.id = $1
        LIMIT 1
        FOR UPDATE OF p`,
      [paymentId],
    );
    const existing = existingRows.rows[0];
    if (!existing) throw new ApiError(404, "Payment not found.");
    if (existing.voided_at) throw new ApiError(409, "Voided payments cannot be corrected.");
    const allocationRows = await client.query<{
      id: string;
      earning_id: string | null;
      week_start: string;
      week_end: string;
      amount: number | string;
    }>(
      `SELECT id, earning_id, week_start::text AS week_start, week_end::text AS week_end, amount
         FROM payment_allocations
        WHERE payment_id = $1 AND voided_at IS NULL
        ORDER BY created_at ASC
        FOR UPDATE`,
      [paymentId],
    );
    const activeAllocations = allocationRows.rows;
    const allocatedTotal = round2(activeAllocations.reduce((sum, row) => sum + Number(row.amount), 0));

    const merged: Record<string, unknown> = {
      amount: input.amount ?? input.payment_amount ?? existing.amount,
      date_received: input.date_received ?? input.dateReceived ?? existing.date_received,
      payment_method: input.payment_method ?? input.paymentMethod ?? existing.payment_method,
      week_start: input.week_start ?? input.weekStart ?? existing.allocation_week_start,
      reference_number:
        input.reference_number !== undefined
          ? input.reference_number
          : input.referenceNumber !== undefined
            ? input.referenceNumber
            : existing.reference_number,
      notes:
        input.notes !== undefined
          ? input.notes
          : existing.notes,
    };
    const fields = validatePaymentFields(merged, errors, {
      week_start: existing.allocation_week_start,
      date_received: existing.date_received,
    });
    if (Object.keys(errors).length > 0) {
      throw new ApiError(400, "Please correct the highlighted fields.", errors);
    }
    const isLegacySingleWeekAllocation = activeAllocations.length === 1 && !activeAllocations[0].earning_id;
    if (!isLegacySingleWeekAllocation && activeAllocations.length > 0 && fields.amount < allocatedTotal - 0.005) {
      throw new ApiError(400, "Payment amount cannot be less than the amount already allocated to earnings or weeks.", {
        amount: "Payment amount is below the allocated total.",
      });
    }

    await client.query(
      `UPDATE employee_payments
          SET amount = $2,
              date_received = $3,
              payment_method = $4,
              week_start = $5,
              week_end = $6,
              reference_number = $7,
              notes = $8,
              updated_by = $9,
              updated_by_name = $10,
              updated_at = now()
        WHERE id = $1`,
      [
        paymentId,
        fields.amount,
        fields.dateReceived,
        fields.paymentMethod,
        fields.weekStart,
        fields.weekEnd,
        fields.referenceNumber,
        fields.notes,
        actor.id,
        actor.name,
      ],
    );
    if (isLegacySingleWeekAllocation) {
      // Legacy single week allocation: keep it in step with the corrected payment.
      await client.query(
        `UPDATE payment_allocations
            SET week_start = $2, week_end = $3, amount = $4, updated_at = now()
          WHERE id = $1`,
        [activeAllocations[0].id, fields.weekStart, fields.weekEnd, fields.amount],
      );
    } else if (activeAllocations.length === 0) {
      await client.query(
        `INSERT INTO payment_allocations
           (payment_id, user_id, week_start, week_end, amount, created_by, created_by_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [paymentId, existing.user_id, fields.weekStart, fields.weekEnd, fields.amount, actor.id, actor.name],
      );
    }

    const previous = {
      amount: round2(Number(existing.amount) || 0),
      date_received: existing.date_received,
      payment_method: existing.payment_method,
      week_start: existing.allocation_week_start,
      week_end: existing.allocation_week_end,
      reference_number: existing.reference_number,
      notes: existing.notes,
    };
    const next = {
      amount: fields.amount,
      date_received: fields.dateReceived,
      payment_method: fields.paymentMethod,
      week_start: fields.weekStart,
      week_end: fields.weekEnd,
      reference_number: fields.referenceNumber,
      notes: fields.notes,
    };
    await client.query(
      `INSERT INTO payment_audits
         (payment_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
       VALUES ($1, 'corrected', $2, $3, $4, $5::jsonb, $6::jsonb)`,
      [paymentId, reason, actor.id, actor.name, JSON.stringify(previous), JSON.stringify(next)],
    );
    return { previous, next, userId: existing.user_id, paymentNumber: existing.payment_number };
  });

  await recordAuditEvent({
    event_type: "earnings.payment_corrected",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: result.userId,
    details: {
      paymentId,
      paymentNumber: result.paymentNumber,
      previous: result.previous,
      corrected: result.next,
      reason,
    },
  });

  return (await getPaymentById(paymentId)) as PaymentItem;
}

export async function voidPayment(
  actor: EarningsActor,
  paymentId: string,
  input: Record<string, unknown>,
): Promise<PaymentItem> {
  if (!canSupervise(actor.role)) {
    throw new ApiError(403, "Only managers and administrators can void payment records.");
  }
  if (!isUuid(paymentId)) throw new ApiError(404, "Payment not found.");
  const errors: Record<string, string> = {};
  const reason = validateRequiredNote(input.reason, "reason", errors);
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Enter a reason to void this payment.", errors);

  const result = await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      payment_number: string;
      user_id: string;
      amount: number | string;
      date_received: string;
      payment_method: string;
      voided_at: unknown;
      allocation_week_start: string;
      allocation_week_end: string;
    }>(
      `SELECT p.id, p.payment_number, p.user_id, p.amount, p.date_received, p.payment_method, p.voided_at,
              (SELECT week_start::text FROM payment_allocations WHERE payment_id = p.id ORDER BY created_at ASC LIMIT 1) AS allocation_week_start,
              (SELECT week_end::text FROM payment_allocations WHERE payment_id = p.id ORDER BY created_at ASC LIMIT 1) AS allocation_week_end
         FROM employee_payments p
        WHERE p.id = $1
        LIMIT 1
        FOR UPDATE OF p`,
      [paymentId],
    );
    const existing = rows.rows[0];
    if (!existing) throw new ApiError(404, "Payment not found.");
    if (existing.voided_at) throw new ApiError(409, "This payment is already voided.");
    await client.query(
      `UPDATE employee_payments
          SET voided_at = now(), voided_by = $2, void_reason = $3,
              updated_by = $2, updated_by_name = $4, updated_at = now()
        WHERE id = $1`,
      [paymentId, actor.id, reason, actor.name],
    );
    await client.query(
      `UPDATE payment_allocations
          SET voided_at = now(), voided_by = $2, void_reason = $3, updated_at = now()
        WHERE payment_id = $1`,
      [paymentId, actor.id, reason],
    );
    const previous = {
      amount: round2(Number(existing.amount) || 0),
      date_received: existing.date_received,
      payment_method: existing.payment_method,
      week_start: existing.allocation_week_start,
      week_end: existing.allocation_week_end,
      voided_at: null,
    };
    await client.query(
      `INSERT INTO payment_audits
         (payment_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
       VALUES ($1, 'voided', $2, $3, $4, $5::jsonb, $6::jsonb)`,
      [paymentId, reason, actor.id, actor.name, JSON.stringify(previous), JSON.stringify({ ...previous, voided_at: new Date().toISOString() })],
    );
    return { userId: existing.user_id, paymentNumber: existing.payment_number, amount: round2(Number(existing.amount) || 0), weekStart: existing.allocation_week_start };
  });

  await recordAuditEvent({
    event_type: "earnings.payment_voided",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: result.userId,
    details: { paymentId, paymentNumber: result.paymentNumber, amount: result.amount, weekStart: result.weekStart, reason },
  });

  return (await getPaymentById(paymentId)) as PaymentItem;
}

/* ------------------------------------------------------------------ weekly earnings computation */

type WeeklyBuildInput = {
  userId: string;
  weekStart: string;
  entries: LoadedEntry[];
  titles: LoadedTitle[];
  rates: CompensationRate[];
  payments: PaymentItem[];
  excludedTitles?: WeeklyEarningsExcludedTitle[];
};

function buildWeeklyEarnings(input: WeeklyBuildInput): WeeklyEarningsData {
  const weekEnd = weekEndFor(input.weekStart);
  const entries = input.entries.filter(
    (entry) => entry.work_date >= input.weekStart && entry.work_date <= weekEnd,
  );
  // Only active earnings records count. The rate and amount were fixed when
  // the BMV submission was saved; reversed records are listed separately.
  const titles = input.titles
    .filter(
      (title) =>
        title.status === "active" &&
        title.submission_date >= input.weekStart &&
        title.submission_date <= weekEnd,
    )
    .map((title) => ({
      ...title,
      earnings: round2(title.earnings),
    })) satisfies WeeklyEarningsTitle[];
  const categoryCounts = {
    customer_submissions: titles.filter((title) => title.title_transaction_type === "customer_title_transaction").length,
    auction_submissions: titles.filter((title) => title.title_transaction_type === "auction_dealer_acquisition").length,
    dealer_transfer_submissions: titles.filter((title) => title.title_transaction_type === "dealer_to_dealer_transfer").length,
    duplicate_submissions: titles.filter((title) => title.title_transaction_type === "duplicate_title_application").length,
    other_submissions: titles.filter((title) => title.title_transaction_type === "other_title_transaction" || title.title_transaction_type === "insurance_total_loss" || !title.title_transaction_type).length,
    adjusted_titles: titles.filter((title) => round2(Number(title.adjustments) || 0) !== 0).length,
  };
  // Count only the active allocation rows that belong to this work week. A
  // payment may cover several weeks or individual title earnings.
  const weekAllocationAmount = (payment: PaymentItem): number =>
    round2(
      (payment.allocations ?? [])
        .filter((allocation) => !allocation.voided_at && allocation.week_start === input.weekStart)
        .reduce((sum, allocation) => sum + allocation.amount, 0),
    );
  const payments = input.payments.filter(
    (payment) => !payment.voided_at && weekAllocationAmount(payment) > 0,
  );

  type UsageAccum = {
    rate: CompensationRate | null;
    hours: number;
    titleCount: number;
    workDates: string[];
    titleDates: string[];
  };
  const usageByRate = new Map<string, UsageAccum>();
  function usageKey(rate: CompensationRate | null): string {
    return rate ? rate.id : "__unmatched__";
  }
  function usageFor(rate: CompensationRate | null): UsageAccum {
    const key = usageKey(rate);
    let usage = usageByRate.get(key);
    if (!usage) {
      usage = { rate, hours: 0, titleCount: 0, workDates: [], titleDates: [] };
      usageByRate.set(key, usage);
    }
    return usage;
  }
  for (const entry of entries) {
    const usage = usageFor(entry.rate);
    usage.hours = round2(usage.hours + entry.hours);
    usage.workDates.push(entry.work_date);
  }
  for (const title of titles) {
    const rate = title.rate_id ? input.rates.find((r) => r.id === title.rate_id) ?? null : null;
    const usage = usageFor(rate);
    usage.titleCount += 1;
    usage.titleDates.push(title.submission_date);
  }

  const ratesUsed: WeeklyEarningsRateUsage[] = [];
  let hourlyCents = 0;
  let titleCents = 0;
  let unmatchedHours = 0;
  let unmatchedTitles = 0;
  for (const usage of usageByRate.values()) {
    const rate = usage.rate;
    if (!rate) {
      if (usage.hours > 0 || usage.titleCount > 0) {
        unmatchedHours = round2(unmatchedHours + usage.hours);
        unmatchedTitles += usage.titleCount;
        const dates = [...usage.workDates, ...usage.titleDates].sort();
        ratesUsed.push({
          rate_id: null,
          hourly_wage: null,
          pay_per_title: null,
          effective_start_date: null,
          effective_end_date: null,
          work_start_date: dates[0] ?? null,
          work_end_date: dates[dates.length - 1] ?? null,
          hours: usage.hours,
          hourly_earnings: 0,
          completed_titles: usage.titleCount,
          title_earnings: 0,
        });
      }
      continue;
    }
    const hourlyCentsForRate = toCents(usage.hours * rate.hourly_wage);
    // Each submission keeps the amount fixed on its earnings record.
    const titleCentsForRate = titles
      .filter((title) => title.rate_id === rate.id)
      .reduce((sum, title) => sum + toCents(title.earnings), 0);
    hourlyCents += hourlyCentsForRate;
    titleCents += titleCentsForRate;
    const workDates = [...usage.workDates, ...usage.titleDates].sort();
    ratesUsed.push({
      rate_id: rate.id,
      hourly_wage: rate.hourly_wage,
      pay_per_title: rate.pay_per_title,
      effective_start_date: rate.effective_start_date,
      effective_end_date: rate.effective_end_date,
      work_start_date: workDates[0] ?? null,
      work_end_date: workDates[workDates.length - 1] ?? null,
      hours: usage.hours,
      hourly_earnings: centsToMoney(hourlyCentsForRate),
      completed_titles: usage.titleCount,
      title_earnings: centsToMoney(titleCentsForRate),
    });
  }
  ratesUsed.sort((a, b) => (a.work_start_date ?? "").localeCompare(b.work_start_date ?? ""));

  const totalHours = round2(entries.reduce((sum, entry) => sum + entry.hours, 0));
  const hourlyEarnings = centsToMoney(hourlyCents);
  const titleEarnings = centsToMoney(titleCents);
  const totalExpected = round2(hourlyEarnings + titleEarnings);
  const receivedCents = payments.reduce((sum, payment) => sum + toCents(weekAllocationAmount(payment)), 0);
  const paymentsReceived = centsToMoney(receivedCents);
  const remainingUnpaid = round2(totalExpected - paymentsReceived);
  const status = paymentStatusFor(totalExpected, paymentsReceived);
  const matchedRates = ratesUsed.filter((item) => item.rate_id !== null);
  const hasMultipleRates = new Set(matchedRates.map((item) => item.rate_id)).size > 1;
  let hourlyWage = 0;
  let payPerTitle = 0;
  if (matchedRates.length === 1) {
    hourlyWage = matchedRates[0].hourly_wage ?? 0;
    payPerTitle = matchedRates[0].pay_per_title ?? 0;
  } else if (matchedRates.length > 1) {
    hourlyWage = totalHours > 0 ? round2(hourlyEarnings / totalHours) : 0;
    payPerTitle = titles.length > 0 ? round2(titleEarnings / titles.length) : 0;
  }

  const warnings: string[] = [];
  if (unmatchedHours > 0) {
    warnings.push(
      `No compensation rate is configured for ${unmatchedHours.toFixed(2)} hour(s) in this week. Those hours show $0.00 hourly earnings.`,
    );
  }
  if (unmatchedTitles > 0) {
    warnings.push(
      `No compensation rate is configured for ${unmatchedTitles} BMV ${unmatchedTitles === 1 ? "submission" : "submissions"} in this week. ${unmatchedTitles === 1 ? "It shows" : "They show"} $0.00 title earnings.`,
    );
  }

  const hourlyEntries: WeeklyEarningsEntryLine[] = entries.map((entry) => ({
    id: entry.id,
    work_date: entry.work_date,
    hours: entry.hours,
    rate_id: entry.rate?.id ?? null,
    hourly_wage: entry.rate?.hourly_wage ?? null,
    earnings: entry.rate ? round2(entry.hours * entry.rate.hourly_wage) : 0,
    location_id: entry.location_id,
    location_name: entry.location_name,
  }));

  // Hours and hourly earnings by dealership location. The employee's rate is
  // based on the work date only; working at another location never changes it.
  const locationMap = new Map<
    string,
    { location_id: string | null; location_name: string; hours: number; cents: number; rateIds: Set<string>; rates: Array<number | null> }
  >();
  for (const entry of entries) {
    const key = entry.location_id ?? "unassigned";
    let group = locationMap.get(key);
    if (!group) {
      group = {
        location_id: entry.location_id,
        location_name: entry.location_name || "Unassigned",
        hours: 0,
        cents: 0,
        rateIds: new Set<string>(),
        rates: [],
      };
      locationMap.set(key, group);
    }
    group.hours = round2(group.hours + entry.hours);
    const wage = entry.rate ? entry.rate.hourly_wage : 0;
    group.cents += toCents(entry.hours * wage);
    if (entry.rate) group.rateIds.add(entry.rate.id);
    group.rates.push(entry.rate ? entry.rate.hourly_wage : null);
  }
  const locationBreakdown: WeeklyEarningsLocation[] = Array.from(locationMap.values())
    .map((group) => {
      const hourlyEarnings = centsToMoney(group.cents);
      const distinctWages = Array.from(new Set(group.rates));
      const hasMultiple = group.rateIds.size > 1 || group.rates.some((wage) => wage === null);
      const hourlyWage = hasMultiple
        ? group.hours > 0
          ? round2(hourlyEarnings / group.hours)
          : 0
        : distinctWages[0] ?? 0;
      return {
        location_id: group.location_id,
        location_name: group.location_name,
        hours: group.hours,
        hourly_wage: hourlyWage,
        has_multiple_rates: hasMultiple,
        hourly_earnings: hourlyEarnings,
      } satisfies WeeklyEarningsLocation;
    })
    .sort((a, b) => a.location_name.localeCompare(b.location_name));

  return {
    week_start: input.weekStart,
    week_end: weekEnd,
    total_hours: totalHours,
    hourly_wage: hourlyWage,
    hourly_earnings: hourlyEarnings,
    completed_titles: titles.length,
    ...categoryCounts,
    pay_per_title: payPerTitle,
    title_earnings: titleEarnings,
    title_adjustments: centsToMoney(titles.reduce((sum, title) => sum + toCents(title.adjustments ?? 0), 0)),
    total_expected: totalExpected,
    payments_received: paymentsReceived,
    remaining_unpaid: remainingUnpaid,
    payment_status: status,
    payment_status_label: paymentStatusLabel(status),
    has_multiple_rates: hasMultipleRates,
    rates_used: ratesUsed,
    titles,
    excluded_titles: (input.excludedTitles ?? []).filter(
      (title) => title.submission_date >= input.weekStart && title.submission_date <= weekEnd,
    ),
    hourly_entries: hourlyEntries,
        location_breakdown: locationBreakdown,
    payments,
    warnings,
    title_compensation_visible: true,
  };
}

function sanitizePaymentAuditValues(values: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!values) return null;
  const copy = { ...values };
  if (Array.isArray(copy.allocations)) {
    copy.allocations = copy.allocations.filter(
      (item) => !(item && typeof item === "object" && ("earningId" in item || "earning_id" in item)),
    );
  }
  return copy;
}

/** Removes title-compensation detail from a payment for unauthorized viewers. */
export function sanitizePaymentForTitleComp(payment: PaymentItem): PaymentItem {
  return {
    ...payment,
    allocations: payment.allocations.map((allocation) => ({
      ...allocation,
      earning_id: null,
      vehicle_label: null,
      vin: null,
      submission_date: null,
      title_transaction_type: null,
      earning_amount: null,
    })),
    audits: payment.audits.map((audit) => ({
      ...audit,
      previous_values: sanitizePaymentAuditValues(audit.previous_values),
      new_values: sanitizePaymentAuditValues(audit.new_values),
    })),
  };
}

/**
 * Removes all title-based compensation from weekly earnings data for viewers
 * who are not Master Administrator or Title Processor. Hourly earnings and
 * wage payments stay intact; title earnings are excluded from totals.
 */
export function sanitizeWeeklyEarningsForTitleComp(w: WeeklyEarningsData): WeeklyEarningsData {
  const totalExpected = round2(w.hourly_earnings);
  const status = paymentStatusFor(totalExpected, w.payments_received);
  const ratesUsed = w.rates_used.map((usage) => ({
    ...usage,
    pay_per_title: null,
    completed_titles: 0,
    title_earnings: 0,
    work_start_date: usage.hours > 0 ? usage.work_start_date : null,
    work_end_date: usage.hours > 0 ? usage.work_end_date : null,
  }));
  const matchedRates = ratesUsed.filter((item) => item.rate_id !== null && item.hourly_wage !== null);
  return {
    ...w,
    completed_titles: 0,
    customer_submissions: 0,
    auction_submissions: 0,
    dealer_transfer_submissions: 0,
    duplicate_submissions: 0,
    other_submissions: 0,
    adjusted_titles: 0,
    pay_per_title: 0,
    title_earnings: 0,
    title_adjustments: 0,
    total_expected: totalExpected,
    remaining_unpaid: round2(totalExpected - w.payments_received),
    payment_status: status,
    payment_status_label: paymentStatusLabel(status),
    has_multiple_rates: matchedRates.length > 1,
    rates_used: ratesUsed,
    titles: [],
    excluded_titles: [],
    payments: w.payments.map(sanitizePaymentForTitleComp),
    warnings: w.warnings.filter((warning) => !/title earnings|BMV|submission/i.test(warning)),
    title_compensation_visible: false,
  };
}

export async function computeWeeklyEarnings(params: {
  userId: string;
  weekStart: string;
  locationScope?: LocationScope;
}): Promise<WeeklyEarningsData> {
  const weekStart = mondayOf(params.weekStart);
  const weekEnd = weekEndFor(weekStart);
  // Earnings and payments are employee-level full-week figures. Existing
  // location-filter views narrow titles/hours/expenses, but never split pay.
  const locationScope: LocationScope = { mode: "all" };
  if (!isUuid(params.userId)) {
    return buildWeeklyEarnings({
      userId: params.userId,
      weekStart,
      entries: [],
      titles: [],
      rates: [],
      payments: [],
      excludedTitles: [],
    });
  }
  const [rates, payments] = await Promise.all([
    // Include superseded originals so historical per-title earnings keep
    // matching the rate that produced them; corrected rates still win hourly
    // lookup because they share the effective date and are newer.
    listCompensationRates({ userId: params.userId, includeSuperseded: true }),
    listPayments({ userId: params.userId, weekStart }),
  ]);
  const [entries, titles, excludedTitles] = await Promise.all([
    loadUserEntries(params.userId, weekStart, weekEnd, locationScope, rates),
    loadQualifyingTitles(params.userId, weekStart, weekEnd, locationScope),
    loadExcludedTitles(params.userId, weekStart, weekEnd, locationScope),
  ]);
  return buildWeeklyEarnings({
    userId: params.userId,
    weekStart,
    entries,
    titles,
    rates,
    payments,
    excludedTitles,
  });
}

/* ------------------------------------------------------------------ dashboard / history */

function weeksBetween(startWeek: string, endWeek: string): string[] {
  const result: string[] = [];
  let cursor = mondayOf(startWeek);
  const end = mondayOf(endWeek);
  let guard = 0;
  while (cursor <= end && guard < 800) {
    result.push(cursor);
    cursor = addDays(cursor, 7);
    guard += 1;
  }
  return result;
}

type UserEarningsBundle = {
  rates: CompensationRate[];
  entries: LoadedEntry[];
  titles: LoadedTitle[];
  payments: PaymentItem[];
  earliestWeek: string;
  latestWeek: string;
};

async function earliestAndLatestWeek(userId: string): Promise<{ earliest: string | null; latest: string | null }> {
  if (!isUuid(userId)) return { earliest: null, latest: null };
  const rows = await query<{ earliest: string | null; latest: string | null }>(
    `SELECT MIN(d)::text AS earliest, MAX(d)::text AS latest
       FROM (
         SELECT (clock_in AT TIME ZONE '${TZ}')::date AS d
           FROM time_entries WHERE user_id = $1 AND deleted_at IS NULL
         UNION ALL
         SELECT submission_date AS d
           FROM employee_title_earnings WHERE user_id = $1
         UNION ALL
         SELECT week_start AS d FROM employee_payments WHERE user_id = $1 AND voided_at IS NULL
         UNION ALL
         SELECT effective_start_date AS d FROM employee_compensation_rates
           WHERE user_id = $1 AND superseded_by_id IS NULL
       ) dates`,
    [userId],
  );
  return {
    earliest: rows[0]?.earliest ?? null,
    latest: rows[0]?.latest ?? null,
  };
}

async function loadUserBundle(
  userId: string,
  startWeek: string,
  endWeek: string,
  locationScope: LocationScope,
): Promise<UserEarningsBundle> {
  const startDate = mondayOf(startWeek);
  const endDate = weekEndFor(mondayOf(endWeek));
  const [rates, payments] = await Promise.all([
    listCompensationRates({ userId, includeSuperseded: true }),
    listPayments({ userId, weekFrom: startDate, weekTo: endDate, limit: 2000 }),
  ]);
  const [entries, titles] = await Promise.all([
    loadUserEntries(userId, startDate, endDate, locationScope, rates),
    loadQualifyingTitles(userId, startDate, endDate, locationScope),
  ]);
  return {
    rates,
    entries,
    titles,
    payments,
    earliestWeek: mondayOf(startDate),
    latestWeek: mondayOf(endDate),
  };
}

function computeWeeksFromBundle(bundle: UserEarningsBundle, weekStarts: string[]): Map<string, WeeklyEarningsData> {
  const map = new Map<string, WeeklyEarningsData>();
  for (const weekStart of weekStarts) {
    map.set(
      weekStart,
      buildWeeklyEarnings({
        userId: "",
        weekStart,
        entries: bundle.entries,
        titles: bundle.titles,
        rates: bundle.rates,
        payments: bundle.payments,
        excludedTitles: [],
      }),
    );
  }
  return map;
}

function sliceTotals(
  bundle: UserEarningsBundle,
  startDate: string,
  endDate: string,
): { hours: number; titles: number; hourlyEarnings: number; titleEarnings: number; expected: number } {
  const entries = bundle.entries.filter((entry) => entry.work_date >= startDate && entry.work_date <= endDate);
  const titles = bundle.titles.filter(
    (title) => title.status === "active" && title.submission_date >= startDate && title.submission_date <= endDate,
  );
  const hoursByRate = new Map<string, { rate: CompensationRate | null; hours: number }>();
  let totalHours = 0;
  for (const entry of entries) {
    const key = entry.rate?.id ?? "__unmatched__";
    const found = hoursByRate.get(key) ?? { rate: entry.rate, hours: 0 };
    found.hours = round2(found.hours + entry.hours);
    hoursByRate.set(key, found);
    totalHours = round2(totalHours + entry.hours);
  }
  let titleCents = 0;
  for (const title of titles) {
    titleCents += toCents(title.earnings);
  }
  let hourlyCents = 0;
  for (const item of hoursByRate.values()) {
    if (item.rate) hourlyCents += toCents(item.hours * item.rate.hourly_wage);
  }
  const hourlyEarnings = centsToMoney(hourlyCents);
  const titleEarnings = centsToMoney(titleCents);
  return {
    hours: totalHours,
    titles: titles.length,
    hourlyEarnings,
    titleEarnings,
    expected: round2(hourlyEarnings + titleEarnings),
  };
}

export type DashboardWeekRow = {
  week_start: string;
  week_end: string;
  expected: number;
  received: number;
  remaining: number;
  status: string;
  status_label: string;
  hours: number;
  titles: number;
  customer_submissions: number;
  auction_submissions: number;
  dealer_transfer_submissions: number;
  duplicate_submissions: number;
  other_submissions: number;
  adjusted_titles: number;
  employees: Array<{
    user_id: string;
    user_name: string;
    expected: number;
    received: number;
    remaining: number;
    status: string;
    status_label: string;
    hours: number;
    titles: number;
  }>;
};

export type DashboardData = {
  scope: {
    canViewAll: boolean;
    userId: string | null;
    from: string;
    to: string;
    weekStart: string;
    weekEnd: string;
    currentWeekStart: string;
    currentWeekEnd: string;
    users: Array<{ id: string; name: string }>;
  };
  cards: {
    currentWeekExpected: number;
    currentWeekReceived: number;
    currentOutstandingBalance: number;
    monthToDateEarnings: number;
    yearToDateEarnings: number;
    totalTitlesProcessed: number;
    totalHoursWorked: number;
    totalCustomerSubmissions: number;
    totalAuctionSubmissions: number;
    totalDealerSubmissions: number;
    totalDuplicateSubmissions: number;
    totalOtherSubmissions: number;
    totalQualifyingSubmissions: number;
    totalPerTitleEarnings: number;
    outstandingEarnings: number;
    paymentsReceived: number;
  };
  period: {
    expected: number;
    received: number;
    remaining: number;
    hours: number;
    titles: number;
    customer_submissions: number;
    auction_submissions: number;
    dealer_transfer_submissions: number;
    duplicate_submissions: number;
    other_submissions: number;
    adjusted_titles: number;
    per_title_earnings: number;
    payments_received: number;
    outstanding_earnings: number;
    status: string;
    status_label: string;
  };
  filters: {
    transactionType: string;
    dealershipId: string;
    paymentStatus: string;
  };
  weekly: DashboardWeekRow[];
  payments: PaymentItem[];
  currentRate: CompensationRate | null;
  canViewTitleCompensation: boolean;
  titleCompensationRestricted?: boolean;
};

export async function getEarningsDashboard(params: {
  viewerId: string;
  viewerRole: string;
  userId?: string | null;
  from?: string | null;
  to?: string | null;
  locationScope?: LocationScope;
  canViewAll?: boolean;
  transactionType?: string | null;
  dealershipId?: string | null;
  paymentStatus?: string | null;
  /** False for roles that may only see hourly earnings (not Title Processors / Master Admin). */
  includeTitleCompensation?: boolean;
}): Promise<DashboardData> {
  // Only an explicit view-all grant opens other employees' earnings.
  const supervise = params.canViewAll ?? false;
  const requestedUserId = params.userId && isUuid(params.userId) ? params.userId : null;
  if (!supervise && requestedUserId && requestedUserId !== params.viewerId) {
    throw new ApiError(403, "You can only view your own earnings.");
  }
  const targetUserId = supervise ? requestedUserId : params.viewerId;
  const baseCanViewTitleComp =
    canAccessTitleCompensation(params.viewerRole) &&
    (params.viewerRole === "master_admin" || (targetUserId !== null && targetUserId === params.viewerId));
  const canViewTitleComp =
    params.includeTitleCompensation === false ? false : baseCanViewTitleComp;

  let users: Array<{ id: string; name: string }>;
  if (supervise) {
    users = await query<{ id: string; name: string }>(
      `SELECT id, name FROM users
        WHERE is_active = true
           OR id IN (
             SELECT user_id FROM employee_compensation_rates
             UNION SELECT user_id FROM employee_payments
             UNION SELECT user_id FROM employee_title_earnings
           )
        ORDER BY is_active DESC, lower(name) ASC`,
    );
  } else {
    const own = await query<{ id: string; name: string }>("SELECT id, name FROM users WHERE id = $1 LIMIT 1", [
      params.viewerId,
    ]);
    users = own;
  }
  if (targetUserId && !users.some((user) => user.id === targetUserId) && targetUserId !== params.viewerId) {
    throw new ApiError(404, "Employee not found.");
  }
  const targetUserIds = targetUserId ? [targetUserId] : users.map((user) => user.id);

  const today = businessDateIso();
  const currentWeek = currentWeekStart();
  const currentWeekEnd = weekEndFor(currentWeek);
  const monthStart = `${today.slice(0, 7)}-01`;
  const yearStart = `${today.slice(0, 4)}-01-01`;

  const fromRaw = params.from && validDateString(params.from) ? params.from : "";
  const toRaw = params.to && validDateString(params.to) ? params.to : "";
  let filterWeekStart: string;
  let filterWeekEnd: string;
  if (fromRaw && toRaw) {
    filterWeekStart = mondayOf(fromRaw);
    filterWeekEnd = weekEndFor(mondayOf(toRaw));
  } else if (fromRaw) {
    filterWeekStart = mondayOf(fromRaw);
    filterWeekEnd = weekEndFor(mondayOf(today)) >= filterWeekStart ? weekEndFor(mondayOf(today)) : weekEndFor(filterWeekStart);
  } else if (toRaw) {
    filterWeekEnd = weekEndFor(mondayOf(toRaw));
    filterWeekStart = mondayOf(toRaw);
  } else {
    filterWeekStart = currentWeek;
    filterWeekEnd = currentWeekEnd;
  }
  if (filterWeekEnd < filterWeekStart) {
    throw new ApiError(400, "The end of the date range must be on or after the start.");
  }
  const daySpan = Math.round(
    (Date.parse(`${filterWeekEnd}T00:00:00Z`) - Date.parse(`${filterWeekStart}T00:00:00Z`)) / 86_400_000,
  );
  if (daySpan > 371) {
    throw new ApiError(400, "Date range cannot exceed 53 weeks.");
  }
  const locationScope: LocationScope = params.locationScope ?? { mode: "all" };
  const transactionTypeFilter =
    params.transactionType && TITLE_TRANSACTION_CATEGORY_VALUES.includes(params.transactionType)
      ? params.transactionType
      : "";
  const dealershipFilter = params.dealershipId && isUuid(params.dealershipId) ? params.dealershipId : "";
  const paymentStatusFilter = ["unpaid", "partially_paid", "paid", "overpaid"].includes(params.paymentStatus ?? "")
    ? (params.paymentStatus as string)
    : "";

  const filterWeeks = weeksBetween(filterWeekStart, filterWeekEnd);
  const currentRates: CompensationRate | null = targetUserId ? await getCurrentCompensationRate(targetUserId, today) : null;

  let currentExpectedCents = 0;
  let currentReceivedCents = 0;
  let outstandingCents = 0;
  let mtdCents = 0;
  let ytdCents = 0;
  let filterExpectedCents = 0;
  let filterReceivedCents = 0;
  let filterHours = 0;
  let filterTitles = 0;
  let filterCustomer = 0;
  let filterAuction = 0;
  let filterDealerTransfer = 0;
  let filterDuplicate = 0;
  let filterOther = 0;
  let filterAdjusted = 0;
  let filterTitleEarningsCents = 0;
  const weeklyMap = new Map<string, DashboardWeekRow>();

  for (const userId of targetUserIds) {
    const extremes = await earliestAndLatestWeek(userId);
    const earliestWeek = extremes.earliest ? mondayOf(extremes.earliest) : currentWeek;
    const latestPaymentWeek = extremes.latest ? mondayOf(extremes.latest) : currentWeek;
    const startWeek = [earliestWeek, filterWeekStart, currentWeek].sort()[0];
    const endWeek = [latestPaymentWeek, filterWeekEnd, currentWeek].sort().slice(-1)[0];
    const bundle = await loadUserBundle(userId, startWeek, endWeek, locationScope);
    if (!canViewTitleComp) {
      // Title-based earnings are removed before any calculation or total is built.
      bundle.titles = [];
    }
    if (transactionTypeFilter) {
      bundle.titles = bundle.titles.filter((title) => title.title_transaction_type === transactionTypeFilter);
    }
    if (dealershipFilter) {
      bundle.titles = bundle.titles.filter((title) => title.dealership_location_id === dealershipFilter);
      bundle.entries = bundle.entries.filter((entry) => entry.location_id === dealershipFilter);
    }
    const allWeeks = weeksBetween(startWeek, endWeek);
    const weekMap = computeWeeksFromBundle(bundle, allWeeks);

    const current = weekMap.get(currentWeek);
    if (current) {
      currentExpectedCents += toCents(current.total_expected);
      currentReceivedCents += toCents(current.payments_received);
    }
    for (const week of weekMap.values()) {
      const remainingCents = toCents(week.total_expected) - toCents(week.payments_received);
      if (remainingCents > 0) outstandingCents += remainingCents;
    }
    mtdCents += toCents(sliceTotals(bundle, monthStart, today).expected);
    ytdCents += toCents(sliceTotals(bundle, yearStart, today).expected);

    const userName = users.find((user) => user.id === userId)?.name ?? "Employee";
    for (const weekStart of filterWeeks) {
      const week = weekMap.get(weekStart);
      if (!week) continue;
      if (paymentStatusFilter && week.payment_status !== paymentStatusFilter) continue;
      filterExpectedCents += toCents(week.total_expected);
      filterReceivedCents += toCents(week.payments_received);
      filterHours = round2(filterHours + week.total_hours);
      filterTitles += week.completed_titles;
      filterCustomer += week.customer_submissions ?? 0;
      filterAuction += week.auction_submissions ?? 0;
      filterDealerTransfer += week.dealer_transfer_submissions ?? 0;
      filterDuplicate += week.duplicate_submissions ?? 0;
      filterOther += week.other_submissions ?? 0;
      filterAdjusted += week.adjusted_titles ?? 0;
      filterTitleEarningsCents += toCents(week.title_earnings);
      const weekEnd = weekEndFor(weekStart);
      const row = weeklyMap.get(weekStart) ?? {
        week_start: weekStart,
        week_end: weekEnd,
        expected: 0,
        received: 0,
        remaining: 0,
        status: "unpaid",
        status_label: paymentStatusLabel("unpaid"),
        hours: 0,
        titles: 0,
        customer_submissions: 0,
        auction_submissions: 0,
        dealer_transfer_submissions: 0,
        duplicate_submissions: 0,
        other_submissions: 0,
        adjusted_titles: 0,
        employees: [],
      };
      row.employees.push({
        user_id: userId,
        user_name: userName,
        expected: week.total_expected,
        received: week.payments_received,
        remaining: week.remaining_unpaid,
        status: week.payment_status,
        status_label: week.payment_status_label,
        hours: week.total_hours,
        titles: week.completed_titles,
      });
      row.expected = round2(row.expected + week.total_expected);
      row.received = round2(row.received + week.payments_received);
      row.hours = round2(row.hours + week.total_hours);
      row.titles += week.completed_titles;
      row.customer_submissions += week.customer_submissions ?? 0;
      row.auction_submissions += week.auction_submissions ?? 0;
      row.dealer_transfer_submissions += week.dealer_transfer_submissions ?? 0;
      row.duplicate_submissions += week.duplicate_submissions ?? 0;
      row.other_submissions += week.other_submissions ?? 0;
      row.adjusted_titles += week.adjusted_titles ?? 0;
      row.remaining = round2(row.expected - row.received);
      row.status = paymentStatusFor(row.expected, row.received);
      row.status_label = paymentStatusLabel(row.status);
      weeklyMap.set(weekStart, row);
    }
  }

  const weekly = filterWeeks
    .map((weekStart) => weeklyMap.get(weekStart))
    .filter((row): row is DashboardWeekRow => Boolean(row))
    .filter((row) => row.expected !== 0 || row.received !== 0 || row.hours !== 0 || row.titles !== 0);

  const periodExpected = centsToMoney(filterExpectedCents);
  const periodReceived = centsToMoney(filterReceivedCents);
  const periodStatus = paymentStatusFor(periodExpected, periodReceived);
  const rawPayments = await listPayments({
    userIds: targetUserIds,
    weekFrom: filterWeekStart,
    weekTo: filterWeekEnd,
    limit: 2000,
  });
  const payments = canViewTitleComp ? rawPayments : rawPayments.map(sanitizePaymentForTitleComp);
  const visibleCurrentRate = currentRates
    ? canViewTitleComp
      ? currentRates
      : { ...currentRates, pay_per_title: 0, title_transaction_type: null }
    : null;

  return {
    scope: {
      canViewAll: supervise,
      userId: targetUserId,
      from: filterWeekStart,
      to: filterWeekEnd,
      weekStart: filterWeekStart,
      weekEnd: filterWeekEnd,
      currentWeekStart: currentWeek,
      currentWeekEnd,
      users: supervise ? users : users.filter((user) => user.id === params.viewerId),
    },
    cards: {
      currentWeekExpected: centsToMoney(currentExpectedCents),
      currentWeekReceived: centsToMoney(currentReceivedCents),
      currentOutstandingBalance: centsToMoney(outstandingCents),
      monthToDateEarnings: centsToMoney(mtdCents),
      yearToDateEarnings: centsToMoney(ytdCents),
      totalTitlesProcessed: filterTitles,
      totalHoursWorked: filterHours,
      totalCustomerSubmissions: filterCustomer,
      totalAuctionSubmissions: filterAuction,
      totalDealerSubmissions: filterDealerTransfer,
      totalDuplicateSubmissions: filterDuplicate,
      totalOtherSubmissions: filterOther,
      totalQualifyingSubmissions: filterTitles,
      totalPerTitleEarnings: centsToMoney(filterTitleEarningsCents),
      outstandingEarnings: centsToMoney(outstandingCents),
      paymentsReceived: centsToMoney(filterReceivedCents),
    },
    period: {
      expected: periodExpected,
      received: periodReceived,
      remaining: round2(periodExpected - periodReceived),
      hours: filterHours,
      titles: filterTitles,
      customer_submissions: filterCustomer,
      auction_submissions: filterAuction,
      dealer_transfer_submissions: filterDealerTransfer,
      duplicate_submissions: filterDuplicate,
      other_submissions: filterOther,
      adjusted_titles: filterAdjusted,
      per_title_earnings: centsToMoney(filterTitleEarningsCents),
      payments_received: periodReceived,
      outstanding_earnings: round2(periodExpected - periodReceived),
      status: periodStatus,
      status_label: paymentStatusLabel(periodStatus),
    },
    filters: {
      transactionType: transactionTypeFilter,
      dealershipId: dealershipFilter,
      paymentStatus: paymentStatusFilter,
    },
    weekly,
    payments,
    currentRate: visibleCurrentRate,
    canViewTitleCompensation: canViewTitleComp,
    titleCompensationRestricted: !canViewTitleComp,
  };
}

export async function getEmployeeEarningsHistory(userId: string): Promise<{
  rates: CompensationRate[];
  periods: WeeklyEarningsData[];
  earliestWeek: string | null;
  latestWeek: string | null;
}> {
  if (!isUuid(userId)) throw new ApiError(404, "Employee not found.");
  const employee = await actorUser(null, userId);
  if (!employee) throw new ApiError(404, "Employee not found.");
  const [rates, extremes] = await Promise.all([listCompensationRates({ userId, includeSuperseded: true }), earliestAndLatestWeek(userId)]);
  if (!extremes.earliest && rates.length === 0) {
    return { rates, periods: [], earliestWeek: null, latestWeek: null };
  }
  const earliestCandidate = [extremes.earliest, rates[rates.length - 1]?.effective_start_date]
    .filter((value): value is string => Boolean(value))
    .sort()[0];
  const latestCandidate = [extremes.latest, businessDateIso()].filter((value): value is string => Boolean(value)).sort().slice(-1)[0];
  const startWeek = mondayOf(earliestCandidate);
  const endWeek = mondayOf(latestCandidate);
  const weeks = weeksBetween(startWeek, endWeek);
  const bundle = await loadUserBundle(userId, startWeek, endWeek, { mode: "all" });
  const map = computeWeeksFromBundle(bundle, weeks);
  const periods = weeks
    .map((weekStart) => map.get(weekStart))
    .filter((week): week is WeeklyEarningsData =>
      Boolean(
        week &&
          (week.total_hours > 0 ||
            week.completed_titles > 0 ||
            week.payments.length > 0 ||
            week.total_expected !== 0 ||
            week.payments_received !== 0),
      ),
    )
    .reverse();
  return { rates, periods, earliestWeek: startWeek, latestWeek: endWeek };
}

/* ------------------------------------------------------------------ BMV submission earnings */

export type TitleSubmissionEarnings = {
  submission_id: string;
  title_transaction_id: string;
  earnings_id: string | null;
  vehicle_id: string;
  vin: string;
  vehicle_label: string;
  customer_name: string | null;
  deal_number: string | null;
  dealership_location_id: string | null;
  dealership_location_name: string | null;
  bmv_location_name: string | null;
  title_transaction_type: string | null;
  transaction_description: string | null;
  submitted_at: string | null;
  bmv_status: string;
  review_flagged_at: string | null;
  review_flag_reason: string | null;
  adjustment_total: number;
  adjusted_amount: number | null;
  submission_date: string;
  week_start: string;
  week_end: string;
  submitted_by: string | null;
  submitted_by_name: string | null;
  rate_id: string | null;
  pay_per_title: number | null;
  amount: number | null;
  status: "qualifying" | "reversed";
  earnings_status: "active" | "reversed" | null;
  source: string;
  reversed_at: string | null;
  reversal_reason: string | null;
  created_at: string;
  audits: Array<{
    id: string;
    action: string;
    reason: string | null;
    changed_by_name: string | null;
    changed_at: string;
    previous_values: Record<string, unknown> | null;
    new_values: Record<string, unknown> | null;
  }>;
  adjustments: Array<{
    id: string;
    amount_delta: number;
    reason: string;
    previous_amount: number;
    new_amount: number;
    adjusted_by_name: string | null;
    created_at: string;
  }>;
};

/**
 * Creates the single qualifying earnings record for a saved BMV submission.
 * Must run inside the transaction that saved the title activity. The UNIQUE
 * constraint on submission_id makes a second record impossible.
 */
export async function createEarningsForSubmission(
  client: PoolClient,
  params: { submissionId: string; actorId: string | null; actorName: string | null },
): Promise<{ earningsId: string | null; created: boolean }> {
  const rows = await client.query<{
    id: string;
    vehicle_id: string;
    submission_date: string;
    submitted_by: string | null;
    submitted_by_name: string | null;
    rate_id: string | null;
    pay_per_title: number | string | null;
    source: string;
    title_transaction_type: string | null;
    transaction_description: string | null;
    submitted_at: unknown;
    dealership_location_id: string | null;
    dealership_location_name: string | null;
    bmv_location_id: string | null;
    bmv_location_name: string | null;
  }>(
    `SELECT id, vehicle_id, submission_date, submitted_by, submitted_by_name, rate_id, pay_per_title, source,
            title_transaction_type, transaction_description, submitted_at,
            dealership_location_id, dealership_location_name, bmv_location_id, bmv_location_name
       FROM title_bmv_submissions WHERE id = $1 FOR UPDATE`,
    [params.submissionId],
  );
  const submission = rows.rows[0];
  if (!submission) return { earningsId: null, created: false };
  const existing = await client.query<{ id: string }>(
    "SELECT id FROM employee_title_earnings WHERE submission_id = $1 LIMIT 1",
    [submission.id],
  );
  if (existing.rows[0]) return { earningsId: existing.rows[0].id, created: false };
  if (!submission.submitted_by) return { earningsId: null, created: false };
  const weekStart = mondayOf(submission.submission_date);
  const amount = round2(Number(submission.pay_per_title) || 0);
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO employee_title_earnings
       (submission_id, vehicle_id, user_id, original_user_id, rate_id, pay_per_title, amount,
        submission_date, week_start, week_end, status,
        title_transaction_type, transaction_description, submitted_at, submitted_by_name_snapshot,
        dealership_location_id, dealership_location_name, bmv_location_id, bmv_location_name)
     VALUES ($1,$2,$3,$3,$4,$5,$6,$7,$8,$9,'active',$10,$11,COALESCE($12, now()),$13,$14,$15,$16,$17)
     ON CONFLICT (submission_id) DO NOTHING
     RETURNING id`,
    [
      submission.id,
      submission.vehicle_id,
      submission.submitted_by,
      submission.rate_id,
      amount,
      amount,
      submission.submission_date,
      weekStart,
      weekEndFor(weekStart),
      submission.title_transaction_type,
      submission.transaction_description,
      submission.submitted_at ?? null,
      submission.submitted_by_name,
      submission.dealership_location_id,
      submission.dealership_location_name,
      submission.bmv_location_id,
      submission.bmv_location_name,
    ],
  );
  if (!inserted.rows[0]) {
    const again = await client.query<{ id: string }>(
      "SELECT id FROM employee_title_earnings WHERE submission_id = $1 LIMIT 1",
      [submission.id],
    );
    return { earningsId: again.rows[0]?.id ?? null, created: false };
  }
  const earningsId = inserted.rows[0].id;
  await client.query(
    `INSERT INTO title_earnings_audits
       (submission_id, earnings_id, action, reason, changed_by, changed_by_name, new_values)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [
      submission.id,
      earningsId,
      submission.source === "reconciled" ? "reconciled" : "earned",
      submission.source === "reconciled"
        ? "Historical BMV submission reconciled to the new trigger."
        : "BMV submission recorded.",
      params.actorId,
      params.actorName,
      JSON.stringify({
        user_id: submission.submitted_by,
        user_name: submission.submitted_by_name,
        rate_id: submission.rate_id,
        pay_per_title: amount,
        amount,
        submission_date: submission.submission_date,
        week_start: weekStart,
        week_end: weekEndFor(weekStart),
        title_transaction_type: submission.title_transaction_type,
        transaction_description: submission.transaction_description,
        dealership_location_id: submission.dealership_location_id,
        dealership_location_name: submission.dealership_location_name,
        bmv_location_id: submission.bmv_location_id,
        bmv_location_name: submission.bmv_location_name,
      }),
    ],
  );
  return { earningsId, created: true };
}

/**
 * When a saved BMV submission is edited, the earnings record keeps the
 * employee, rate and amount fixed at submission time. If the submission date
 * changes, the earnings move to the week of the new submission date and an
 * audit row records the change. No second payment is created.
 */
export async function syncEarningsForEditedSubmission(
  client: PoolClient,
  params: { submissionId: string; actorId: string | null; actorName: string | null },
): Promise<void> {
  const rows = await client.query<{
    earnings_id: string;
    earnings_date: string;
    earnings_user: string;
    earnings_status: string;
    submission_date: string;
    earnings_type: string | null;
    submission_type: string | null;
    earnings_description: string | null;
    submission_description: string | null;
  }>(
    `SELECT e.id AS earnings_id, e.submission_date::text AS earnings_date, e.user_id AS earnings_user,
            e.status AS earnings_status, s.submission_date::text AS submission_date,
            e.title_transaction_type AS earnings_type, s.title_transaction_type AS submission_type,
            e.transaction_description AS earnings_description, s.transaction_description AS submission_description
       FROM title_bmv_submissions s
       JOIN employee_title_earnings e ON e.submission_id = s.id
      WHERE s.id = $1
      FOR UPDATE OF e`,
    [params.submissionId],
  );
  const row = rows.rows[0];
  if (!row || row.earnings_status !== "active") return;
  if (row.earnings_date !== row.submission_date) {
    const weekStart = mondayOf(row.submission_date);
    await client.query(
      `UPDATE employee_title_earnings
          SET submission_date = $2, week_start = $3, week_end = $4
        WHERE id = $1`,
      [row.earnings_id, row.submission_date, weekStart, weekEndFor(weekStart)],
    );
    await client.query(
      `INSERT INTO title_earnings_audits
         (submission_id, earnings_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
       VALUES ($1,$2,'corrected',$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [
        params.submissionId,
        row.earnings_id,
        "BMV submission date changed. Earnings moved to the new submission week. No additional payment created.",
        params.actorId,
        params.actorName,
        JSON.stringify({ submission_date: row.earnings_date, week_start: mondayOf(row.earnings_date) }),
        JSON.stringify({ submission_date: row.submission_date, week_start: weekStart }),
      ],
    );
    await flagSubmittedWeeks(client, {
      userId: row.earnings_user,
      rangeStart: weekStart,
      rangeEnd: weekEndFor(weekStart),
      submissionId: params.submissionId,
      reason: `A BMV submission date was changed to ${row.submission_date} after the weekly report was submitted.`,
      actor: { id: params.actorId ?? "", name: params.actorName ?? "System", email: "", role: "system" },
    });
  }
  if (row.earnings_type !== row.submission_type || row.earnings_description !== row.submission_description) {
    await client.query(
      `UPDATE employee_title_earnings
          SET title_transaction_type = $2, transaction_description = $3
        WHERE id = $1`,
      [row.earnings_id, row.submission_type, row.submission_description],
    );
    await client.query(
      `INSERT INTO title_earnings_audits
         (submission_id, earnings_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
       VALUES ($1,$2,'transaction_type_changed',$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [
        params.submissionId,
        row.earnings_id,
        "Title transaction type changed on the BMV submission. No additional payment created.",
        params.actorId,
        params.actorName,
        JSON.stringify({ title_transaction_type: row.earnings_type, transaction_description: row.earnings_description }),
        JSON.stringify({ title_transaction_type: row.submission_type, transaction_description: row.submission_description }),
      ],
    );
  }
}

/**
 * Transactional outbox for automatic earning creation. The submission is
 * already saved in this transaction. Earning creation runs inside a savepoint;
 * if it fails, the failure is recorded on earning_generation_events and in the
 * audit trail, and the saved submission stays visible for safe retry.
 * Idempotent: an existing earning is never duplicated.
 */
export async function generateEarningsForSubmissionWithOutbox(
  client: PoolClient,
  params: { submissionId: string; titleTransactionId?: string | null; actorId: string | null; actorName: string | null },
): Promise<{ created: boolean; earningsId: string | null; failed: boolean; error?: string }> {
  await client.query(
    `INSERT INTO earning_generation_events (submission_id, title_transaction_id, status, payload)
     VALUES ($1, $2, 'pending', $3::jsonb)
     ON CONFLICT (submission_id) DO NOTHING`,
    [params.submissionId, params.titleTransactionId ?? null, JSON.stringify({ submissionId: params.submissionId })],
  );
  await client.query("SAVEPOINT vip_earning_generation");
  try {
    const check = await client.query<{ submitted_by: string | null; pay_per_title: number | string | null }>(
      "SELECT submitted_by, pay_per_title FROM title_bmv_submissions WHERE id = $1 FOR SHARE",
      [params.submissionId],
    );
    if (!check.rows[0]?.submitted_by) {
      throw new Error("No submitting employee is attributed to this BMV submission.");
    }
    if (check.rows[0].pay_per_title === null || check.rows[0].pay_per_title === undefined) {
      throw new Error("No effective per-title compensation rate is configured for the submitting employee.");
    }
    const result = await createEarningsForSubmission(client, {
      submissionId: params.submissionId,
      actorId: params.actorId,
      actorName: params.actorName,
    });
    if (!result.earningsId) {
      throw new Error("The earnings record was not created.");
    }
    await client.query("RELEASE SAVEPOINT vip_earning_generation");
    await client.query(
      `UPDATE earning_generation_events
          SET status = 'completed', attempts = attempts + 1, last_error = NULL, processed_at = now(),
              title_transaction_id = COALESCE($2, title_transaction_id)
        WHERE submission_id = $1`,
      [params.submissionId, params.titleTransactionId ?? null],
    );
    return { created: result.created, earningsId: result.earningsId, failed: false };
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT vip_earning_generation");
    const message = error instanceof Error ? error.message : String(error);
    const trimmed = message.slice(0, 2000);
    await client.query(
      `UPDATE earning_generation_events
          SET status = 'failed', attempts = attempts + 1, last_error = $2,
              title_transaction_id = COALESCE($3, title_transaction_id)
        WHERE submission_id = $1`,
      [params.submissionId, trimmed, params.titleTransactionId ?? null],
    );
    await client.query(
      `INSERT INTO title_earnings_audits
         (submission_id, action, reason, changed_by, changed_by_name, new_values)
       VALUES ($1, 'earning_generation_failed', $2, $3, $4, $5::jsonb)`,
      [params.submissionId, trimmed, params.actorId, params.actorName, JSON.stringify({ status: "failed", error: trimmed })],
    );
    return { created: false, earningsId: null, failed: true, error: trimmed };
  }
}

/** Authorized update of the BMV processing status. Rejection flags for review only. */
export async function updateSubmissionBmvStatus(
  actor: EarningsActor,
  submissionId: string,
  input: Record<string, unknown>,
): Promise<{ bmvStatus: string; reviewFlagged: boolean; flaggedReports: number }> {
  if (!canManageTitleCompensation(actor.role)) {
    throw new ApiError(403, "Only the Master Administrator can update a BMV submission status.");
  }
  if (!isUuid(submissionId)) throw new ApiError(404, "BMV submission not found.");
  const bmvStatus = text(input.bmv_status ?? input.bmvStatus ?? input.status);
  if (!["submitted", "pending", "approved", "rejected"].includes(bmvStatus)) {
    throw new ApiError(400, "Choose a valid BMV status: pending, approved or rejected.", {
      bmv_status: "Choose a valid BMV status.",
    });
  }
  const rawReason = text(input.reason);
  if (bmvStatus === "rejected" && !rawReason) {
    throw new ApiError(400, "Enter a reason for the BMV rejection.", { reason: "Enter a reason." });
  }
  const reason = rawReason || `BMV status set to ${bmvStatus}.`;

  const result = await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      vehicle_id: string;
      submission_date: string;
      status: string;
      bmv_status: string;
      submitted_by: string | null;
      earnings_id: string | null;
      earnings_user: string | null;
      earnings_amount: number | string | null;
      earnings_status: string | null;
    }>(
      `SELECT s.id, s.vehicle_id, s.submission_date::text AS submission_date, s.status, s.bmv_status, s.submitted_by,
              e.id AS earnings_id, e.user_id AS earnings_user, e.amount AS earnings_amount, e.status AS earnings_status
         FROM title_bmv_submissions s
         LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
        WHERE s.id = $1
        FOR UPDATE OF s`,
      [submissionId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiError(404, "BMV submission not found.");
    await client.query(
      `UPDATE title_bmv_submissions
          SET bmv_status = $2, bmv_status_updated_at = now(), bmv_status_updated_by = $3,
              updated_by = $3, updated_by_name = $4
        WHERE id = $1`,
      [submissionId, bmvStatus, actor.id, actor.name],
    );
    const stageForBmv = bmvStatus === "pending" ? "bmv_pending" : bmvStatus === "approved" ? "bmv_approved" : "bmv_rejected";
    await client.query(
      `UPDATE title_records
          SET processing_status = $2, title_status = $3,
              updated_at = now()
        WHERE vehicle_id = $1 AND deleted_at IS NULL`,
      [row.vehicle_id, stageForBmv, bmvStatus === "rejected" ? "issue" : "at_bmv"],
    );
    await client.query(
      `UPDATE title_processing_history
          SET changed_by = $3, changed_by_name = $4, note = COALESCE($5, note)
        WHERE id = (
          SELECT id FROM title_processing_history
           WHERE vehicle_id = $1 AND to_status = $2 AND changed_by IS NULL
           ORDER BY changed_at DESC LIMIT 1
        )`,
      [row.vehicle_id, stageForBmv, actor.id, actor.name, `BMV status set to ${bmvStatus}: ${reason}`],
    );
    await client.query(
      `INSERT INTO title_earnings_audits
         (submission_id, earnings_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
       VALUES ($1, $2, 'bmv_status_changed', $3, $4, $5, $6::jsonb, $7::jsonb)`,
      [
        submissionId,
        row.earnings_id,
        reason,
        actor.id,
        actor.name,
        JSON.stringify({ bmv_status: row.bmv_status }),
        JSON.stringify({ bmv_status: bmvStatus }),
      ],
    );
    let flaggedReports = 0;
    let reviewFlagged = false;
    if (bmvStatus === "rejected") {
      // Do not reverse earned compensation automatically. Flag for authorized review.
      await client.query(
        `UPDATE title_bmv_submissions
            SET review_flagged_at = now(), review_flag_reason = $2
          WHERE id = $1`,
        [submissionId, reason],
      );
      if (row.earnings_id && row.earnings_status === "active") {
        reviewFlagged = true;
        await client.query(
          `UPDATE employee_title_earnings
              SET review_flagged_at = now(), review_flag_reason = $2, review_flagged_by = $3
            WHERE id = $1 AND review_flagged_at IS NULL`,
          [row.earnings_id, reason, actor.id],
        );
        await client.query(
          `INSERT INTO title_earnings_audits
             (submission_id, earnings_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
           VALUES ($1, $2, 'flagged_for_review', $3, $4, $5, $6::jsonb, $7::jsonb)`,
          [
            submissionId,
            row.earnings_id,
            reason,
            actor.id,
            actor.name,
            JSON.stringify({ status: "active", review_flagged_at: null }),
            JSON.stringify({ status: "active", review_flagged_at: new Date().toISOString(), reason }),
          ],
        );
      }
      if (row.earnings_user) {
        const weekStart = mondayOf(row.submission_date);
        flaggedReports = await flagSubmittedWeeks(client, {
          userId: row.earnings_user,
          rangeStart: weekStart,
          rangeEnd: weekEndFor(weekStart),
          submissionId,
          reason: `BMV rejected the submission dated ${row.submission_date}. Earnings flagged for review: ${reason}`,
          actor,
        });
      }
    }
    return { row, reviewFlagged, flaggedReports };
  });

  await recordAuditEvent({
    event_type: "earnings.bmv_status_changed",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: result.row.earnings_user ?? result.row.submitted_by,
    details: { submissionId, vehicleId: result.row.vehicle_id, bmvStatus, reason, reviewFlagged: result.reviewFlagged, flaggedReports: result.flaggedReports },
  });
  if (bmvStatus === "rejected") {
    try {
      const contextRows = await query<{
        year: number | string;
        make: string;
        model: string;
        vin: string;
        recipient_name: string | null;
        recipient_email: string | null;
      }>(
        `SELECT v.year, v.make, v.model, v.vin,
                u.name AS recipient_name, u.email AS recipient_email
           FROM title_bmv_submissions s
           JOIN vehicles v ON v.id = s.vehicle_id
           LEFT JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
           LEFT JOIN users u ON u.id = COALESCE(tr.assigned_employee_id, s.submitted_by)
          WHERE s.id = $1 LIMIT 1`,
        [submissionId],
      );
      const ctx = contextRows[0];
      if (ctx?.recipient_email) {
        const vehicleLabel = `${ctx.year} ${ctx.make} ${ctx.model}`;
        const correction = "Review the rejected submission, correct the listed issue, and submit the corrected information.";
        const rejectedAt = emailDateTime(new Date().toISOString());
        await sendTemplateEmail({
          key: "bmv_rejection",
          to: { email: ctx.recipient_email, name: ctx.recipient_name },
          origin: emailOrigin(),
          actorId: actor.id,
          data: employeeEmailData({
            recipientName: ctx.recipient_name,
            actionUrl: `${emailOrigin()}/vehicles/${result.row.vehicle_id}`,
            details: [
              { label: "Vehicle", value: vehicleLabel },
              { label: "VIN", value: ctx.vin },
              { label: "Rejection reason", value: reason },
              { label: "Required correction", value: correction },
              { label: "Recorded on", value: rejectedAt },
            ],
            values: {
              year: String(ctx.year), make: ctx.make, model: ctx.model, vin: ctx.vin,
              rejection_reason: reason, required_correction: correction, rejected_at: rejectedAt,
            },
          }),
        });
      }
    } catch (error) {
      console.error("[bmv-rejection-email] failed", error instanceof Error ? error.message : "error");
    }
  }
  return { bmvStatus, reviewFlagged: result.reviewFlagged, flaggedReports: result.flaggedReports };
}

/** Authorized adjustment. Preserves the original earning and writes a separate row. */
export async function adjustSubmissionEarning(
  actor: EarningsActor,
  submissionId: string,
  input: Record<string, unknown>,
): Promise<{ adjustmentId: string; amountDelta: number; newAmount: number; adjustmentTotal: number; flaggedReports: number }> {
  if (!canManageTitleCompensation(actor.role)) {
    throw new ApiError(403, "Only the Master Administrator can adjust per-title earnings.");
  }
  if (!isUuid(submissionId)) throw new ApiError(404, "BMV submission not found.");
  const errors: Record<string, string> = {};
  const reason = validateRequiredNote(input.reason, "reason", errors);
  const rawDelta = input.amount_delta ?? input.amountDelta ?? input.amount;
  const amountDelta = typeof rawDelta === "number" ? rawDelta : Number(text(rawDelta));
  if (!Number.isFinite(amountDelta) || amountDelta === 0) {
    errors.amount_delta = "Enter a non-zero adjustment amount.";
  } else if (Math.abs(amountDelta * 100 - Math.round(amountDelta * 100)) > 0.000001) {
    errors.amount_delta = "Use at most two decimal places.";
  } else if (Math.abs(amountDelta) > MAX_MONEY) {
    errors.amount_delta = "Amount is too large.";
  }
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Correct the highlighted fields.", errors);

  const result = await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      vehicle_id: string;
      submission_date: string;
      submitted_by: string | null;
      earnings_id: string | null;
      earnings_user: string | null;
      amount: number | string | null;
      adjustment_total: number | string | null;
      earnings_status: string | null;
    }>(
      `SELECT s.id, s.vehicle_id, s.submission_date::text AS submission_date, s.submitted_by,
              e.id AS earnings_id, e.user_id AS earnings_user, e.amount, e.adjustment_total, e.status AS earnings_status
         FROM title_bmv_submissions s
         LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
        WHERE s.id = $1
        FOR UPDATE OF s`,
      [submissionId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiError(404, "BMV submission not found.");
    if (!row.earnings_id) throw new ApiError(409, "This submission has no earnings record to adjust.");
    if (row.earnings_status !== "active") throw new ApiError(409, "Reversed earnings cannot be adjusted. Restore the submission first.");
    const baseAmount = round2(Number(row.amount) || 0);
    const currentTotal = round2(Number(row.adjustment_total) || 0);
    const previousAmount = round2(baseAmount + currentTotal);
    const newAdjustmentTotal = round2(currentTotal + amountDelta);
    const newAmount = round2(baseAmount + newAdjustmentTotal);
    if (newAmount < 0) {
      throw new ApiError(400, "This adjustment would make the earned amount negative.", {
        amount_delta: "Adjustment cannot reduce the earned amount below $0.00.",
      });
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO employee_title_earning_adjustments
         (earning_id, submission_id, amount_delta, reason, previous_amount, new_amount, adjusted_by, adjusted_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [row.earnings_id, submissionId, round2(amountDelta), reason, previousAmount, newAmount, actor.id, actor.name],
    );
    await client.query(
      "UPDATE employee_title_earnings SET adjustment_total = $2 WHERE id = $1",
      [row.earnings_id, newAdjustmentTotal],
    );
    await client.query(
      `INSERT INTO title_earnings_audits
         (submission_id, earnings_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
       VALUES ($1, $2, 'adjusted', $3, $4, $5, $6::jsonb, $7::jsonb)`,
      [
        submissionId,
        row.earnings_id,
        reason,
        actor.id,
        actor.name,
        JSON.stringify({ amount: baseAmount, adjustment_total: currentTotal, effective_amount: previousAmount }),
        JSON.stringify({ amount: baseAmount, adjustment_total: newAdjustmentTotal, effective_amount: newAmount, amount_delta: round2(amountDelta) }),
      ],
    );
    let flagged = 0;
    if (row.earnings_user) {
      const weekStart = mondayOf(row.submission_date);
      flagged = await flagSubmittedWeeks(client, {
        userId: row.earnings_user,
        rangeStart: weekStart,
        rangeEnd: weekEndFor(weekStart),
        submissionId,
        reason: `Per-title earnings on ${row.submission_date} were adjusted after the weekly report was submitted: ${reason}`,
        actor,
      });
    }
    return { adjustmentId: inserted.rows[0].id, newAmount, newAdjustmentTotal, flagged };
  });

  await recordAuditEvent({
    event_type: "earnings.title_adjusted",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: null,
    details: { submissionId, adjustmentId: result.adjustmentId, amountDelta: round2(amountDelta), newAmount: result.newAmount, reason, flaggedReports: result.flagged },
  });
  return {
    adjustmentId: result.adjustmentId,
    amountDelta: round2(amountDelta),
    newAmount: result.newAmount,
    adjustmentTotal: result.newAdjustmentTotal,
    flaggedReports: result.flagged,
  };
}

/** Safe retry of a failed earning-generation event. Never creates a second earning. */
export async function retryFailedEarningGeneration(
  actor: EarningsActor,
  submissionId: string,
): Promise<{ earningsId: string; created: boolean; status: string }> {
  if (!canManageTitleCompensation(actor.role)) {
    throw new ApiError(403, "Only the Master Administrator can retry earning generation.");
  }
  if (!isUuid(submissionId)) throw new ApiError(404, "BMV submission not found.");
  const result = await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      title_transaction_id: string;
      status: string;
      submitted_by: string | null;
      submit_date: string;
      pay_per_title: number | string | null;
      rate_id: string | null;
      title_transaction_type: string | null;
    }>(
      `SELECT id, title_transaction_id, status, submitted_by, submission_date::text AS submit_date,
              pay_per_title, rate_id, title_transaction_type
         FROM title_bmv_submissions WHERE id = $1 FOR UPDATE`,
      [submissionId],
    );
    const submission = rows.rows[0];
    if (!submission) throw new ApiError(404, "BMV submission not found.");
    if (submission.status === "reversed") throw new ApiError(409, "Reversed submissions cannot be paid.");
    const existing = await client.query<{ id: string }>(
      "SELECT id FROM employee_title_earnings WHERE submission_id = $1 LIMIT 1",
      [submissionId],
    );
    let earningsId = existing.rows[0]?.id ?? null;
    let created = false;
    if (!earningsId) {
      if (!submission.submitted_by) {
        throw new ApiError(409, "Assign the submitting employee before retrying earning generation.");
      }
      if (submission.pay_per_title === null || submission.pay_per_title === undefined) {
        // Resolve the effective rate that now applies to the submission date and type.
        const rateRows = await client.query<{ id: string; pay_per_title: number | string }>(
          `SELECT id, pay_per_title FROM employee_compensation_rates
            WHERE user_id = $1 AND superseded_by_id IS NULL
              AND effective_start_date <= $2::date
              AND (effective_end_date IS NULL OR effective_end_date >= $2::date)
              AND (title_transaction_type IS NULL OR title_transaction_type = $3::text)
            ORDER BY (title_transaction_type IS NOT NULL) DESC, effective_start_date DESC, created_at DESC, id DESC
            LIMIT 1`,
          [submission.submitted_by, submission.submit_date, submission.title_transaction_type],
        );
        if (!rateRows.rows[0]) {
          throw new ApiError(409, "Configure an effective per-title compensation rate before retrying.");
        }
        await client.query(
          "UPDATE title_bmv_submissions SET rate_id = $2, pay_per_title = $3 WHERE id = $1",
          [submissionId, rateRows.rows[0].id, round2(Number(rateRows.rows[0].pay_per_title) || 0)],
        );
      }
      const made = await createEarningsForSubmission(client, { submissionId, actorId: actor.id, actorName: actor.name });
      if (!made.earningsId) throw new ApiError(409, "Earning generation did not create an earnings record.");
      earningsId = made.earningsId;
      created = made.created;
    }
    await client.query(
      `INSERT INTO earning_generation_events (submission_id, title_transaction_id, status, payload)
       VALUES ($1, $2, 'completed', $3::jsonb)
       ON CONFLICT (submission_id) DO UPDATE
          SET status = 'completed', attempts = earning_generation_events.attempts + 1,
              last_error = NULL, processed_at = now()`,
      [submissionId, submission.title_transaction_id, JSON.stringify({ submissionId, retry: true })],
    );
    await client.query(
      `INSERT INTO title_earnings_audits
         (submission_id, earnings_id, action, reason, changed_by, changed_by_name, new_values)
       VALUES ($1, $2, 'earning_generation_retried', $3, $4, $5, $6::jsonb)`,
      [submissionId, earningsId, "Failed earning generation retried safely. No duplicate earning created.", actor.id, actor.name, JSON.stringify({ status: "completed", created })] ,
    );
    return { earningsId: earningsId as string, created };
  });
  await recordAuditEvent({
    event_type: "earnings.generation_retried",
    actorId: actor.id,
    actorEmail: actor.email,
    details: { submissionId, earningsId: result.earningsId, created: result.created },
  });
  return { ...result, status: "completed" };
}

/** Reverses the earnings record for a submission. Authorized review only. */
export async function reverseSubmissionEarnings(
  actor: EarningsActor,
  submissionId: string,
  input: Record<string, unknown>,
): Promise<{ flaggedReports: number }> {
  if (!canManageTitleCompensation(actor.role)) {
    throw new ApiError(403, "Only the Master Administrator can reverse a BMV submission.");
  }
  if (!isUuid(submissionId)) throw new ApiError(404, "BMV submission not found.");
  const errors: Record<string, string> = {};
  const reason = validateRequiredNote(input.reason, "reason", errors);
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Enter a reason to reverse this submission.", errors);

  const result = await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      vehicle_id: string;
      submission_date: string;
      submitted_by: string | null;
      status: string;
      earnings_id: string | null;
      earnings_user: string | null;
      earnings_amount: number | string | null;
    }>(
      `SELECT s.id, s.vehicle_id, s.submission_date::text AS submission_date, s.submitted_by, s.status,
              e.id AS earnings_id, e.user_id AS earnings_user, e.amount AS earnings_amount
         FROM title_bmv_submissions s
         LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
        WHERE s.id = $1
        FOR UPDATE OF s`,
      [submissionId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiError(404, "BMV submission not found.");
    if (row.status === "reversed") throw new ApiError(409, "This BMV submission is already reversed.");
    await client.query(
      `UPDATE title_bmv_submissions
          SET status = 'reversed', reversed_at = now(), reversed_by = $2, reversal_reason = $3,
              updated_by = $2, updated_by_name = $4
        WHERE id = $1`,
      [submissionId, actor.id, reason, actor.name],
    );
    if (row.earnings_id) {
      await client.query(
        `UPDATE employee_title_earnings
            SET status = 'reversed', reversed_at = now(), reversed_by = $2, reversal_reason = $3
          WHERE id = $1 AND status = 'active'`,
        [row.earnings_id, actor.id, reason],
      );
      await client.query(
        `INSERT INTO title_earnings_audits
           (submission_id, earnings_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
         VALUES ($1,$2,'reversed',$3,$4,$5,$6::jsonb,$7::jsonb)`,
        [
          submissionId,
          row.earnings_id,
          reason,
          actor.id,
          actor.name,
          JSON.stringify({ status: "active", user_id: row.earnings_user, amount: round2(Number(row.earnings_amount) || 0) }),
          JSON.stringify({ status: "reversed" }),
        ],
      );
    }
    let flagged = 0;
    if (row.earnings_user) {
      const weekStart = mondayOf(row.submission_date);
      flagged = await flagSubmittedWeeks(client, {
        userId: row.earnings_user,
        rangeStart: weekStart,
        rangeEnd: weekEndFor(weekStart),
        submissionId,
        reason: `BMV submission on ${row.submission_date} was reversed after the weekly report was submitted: ${reason}`,
        actor,
      });
    }
    return { row, flagged };
  });

  await recordAuditEvent({
    event_type: "earnings.bmv_submission_reversed",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: result.row.earnings_user ?? result.row.submitted_by,
    details: {
      submissionId,
      vehicleId: result.row.vehicle_id,
      submissionDate: result.row.submission_date,
      reason,
      flaggedReports: result.flagged,
    },
  });
  return { flaggedReports: result.flagged };
}

/** Restores a reversed BMV submission and its earnings record. Authorized review only. */
export async function restoreSubmissionEarnings(
  actor: EarningsActor,
  submissionId: string,
  input: Record<string, unknown>,
): Promise<{ flaggedReports: number }> {
  if (!canManageTitleCompensation(actor.role)) {
    throw new ApiError(403, "Only the Master Administrator can restore a BMV submission.");
  }
  if (!isUuid(submissionId)) throw new ApiError(404, "BMV submission not found.");
  const errors: Record<string, string> = {};
  const reason = validateRequiredNote(input.reason, "reason", errors);
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Enter a reason to restore this submission.", errors);

  const result = await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      vehicle_id: string;
      submission_date: string;
      submitted_by: string | null;
      status: string;
      earnings_id: string | null;
      earnings_user: string | null;
      earnings_amount: number | string | null;
    }>(
      `SELECT s.id, s.vehicle_id, s.submission_date::text AS submission_date, s.submitted_by, s.status,
              e.id AS earnings_id, e.user_id AS earnings_user, e.amount AS earnings_amount
         FROM title_bmv_submissions s
         LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
        WHERE s.id = $1
        FOR UPDATE OF s`,
      [submissionId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiError(404, "BMV submission not found.");
    if (row.status !== "reversed") throw new ApiError(409, "This BMV submission is not reversed.");
    await client.query(
      `UPDATE title_bmv_submissions
          SET status = 'qualifying', reversed_at = NULL, reversed_by = NULL, reversal_reason = NULL,
              updated_by = $2, updated_by_name = $3
        WHERE id = $1`,
      [submissionId, actor.id, actor.name],
    );
    if (row.earnings_id) {
      await client.query(
        `UPDATE employee_title_earnings
            SET status = 'active', reversed_at = NULL, reversed_by = NULL, reversal_reason = NULL
          WHERE id = $1`,
        [row.earnings_id],
      );
      await client.query(
        `INSERT INTO title_earnings_audits
           (submission_id, earnings_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
         VALUES ($1,$2,'restored',$3,$4,$5,$6::jsonb,$7::jsonb)`,
        [
          submissionId,
          row.earnings_id,
          reason,
          actor.id,
          actor.name,
          JSON.stringify({ status: "reversed", user_id: row.earnings_user, amount: round2(Number(row.earnings_amount) || 0) }),
          JSON.stringify({ status: "active" }),
        ],
      );
    }
    let flagged = 0;
    if (row.earnings_user) {
      const weekStart = mondayOf(row.submission_date);
      flagged = await flagSubmittedWeeks(client, {
        userId: row.earnings_user,
        rangeStart: weekStart,
        rangeEnd: weekEndFor(weekStart),
        submissionId,
        reason: `BMV submission on ${row.submission_date} was restored after the weekly report was submitted: ${reason}`,
        actor,
      });
    }
    return { row, flagged };
  });

  await recordAuditEvent({
    event_type: "earnings.bmv_submission_restored",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: result.row.earnings_user ?? result.row.submitted_by,
    details: {
      submissionId,
      vehicleId: result.row.vehicle_id,
      submissionDate: result.row.submission_date,
      reason,
      flaggedReports: result.flagged,
    },
  });
  return { flaggedReports: result.flagged };
}

/** Corrects who is credited for a BMV submission. Authorized administrators only. */
export async function correctSubmissionAttribution(
  actor: EarningsActor,
  submissionId: string,
  input: Record<string, unknown>,
): Promise<{ flaggedReports: number; userId: string }> {
  if (!canManageTitleCompensation(actor.role)) {
    throw new ApiError(403, "Only the Master Administrator can correct earnings attribution.");
  }
  if (!isUuid(submissionId)) throw new ApiError(404, "BMV submission not found.");
  const errors: Record<string, string> = {};
  const newUserId = text(input.user_id ?? input.userId);
  if (!isUuid(newUserId)) errors.user_id = "Select the employee who should receive this earnings record.";
  const reason = validateRequiredNote(input.reason, "reason", errors);
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Correct the highlighted fields.", errors);

  const result = await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      vehicle_id: string;
      submission_date: string;
      submitted_by: string | null;
      status: string;
      earnings_id: string | null;
      earnings_user: string | null;
      earnings_status: string | null;
    }>(
      `SELECT s.id, s.vehicle_id, s.submission_date::text AS submission_date, s.submitted_by, s.status,
              e.id AS earnings_id, e.user_id AS earnings_user, e.status AS earnings_status
         FROM title_bmv_submissions s
         LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
        WHERE s.id = $1
        FOR UPDATE OF s`,
      [submissionId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiError(404, "BMV submission not found.");
    if (row.status === "reversed" || row.earnings_status === "reversed") {
      throw new ApiError(409, "Reversed submissions cannot be reattributed.");
    }
    const employee = await client.query<{ id: string; name: string; email: string }>(
      "SELECT id, name, email FROM users WHERE id = $1 LIMIT 1",
      [newUserId],
    );
    if (!employee.rows[0]) throw new ApiError(404, "Employee not found.", { user_id: "Employee not found." });
    if (row.earnings_user === newUserId) {
      throw new ApiError(409, "This submission is already credited to that employee.");
    }
    if (!row.earnings_id) {
      // Reconciled submissions without an earnings record yet: create it, then attribute it.
      const created = await createEarningsForSubmission(client, { submissionId, actorId: actor.id, actorName: actor.name });
      if (!created.earningsId) throw new ApiError(409, "This submission has no recorded employee.");
      await client.query("UPDATE employee_title_earnings SET user_id = $2 WHERE id = $1", [created.earningsId, newUserId]);
    } else {
      await client.query(
        `UPDATE employee_title_earnings
            SET user_id = $2, attributed_by = $3, attributed_at = now(), attribution_reason = $4
          WHERE id = $1`,
        [row.earnings_id, newUserId, actor.id, reason],
      );
    }
    await client.query(
      `UPDATE title_bmv_submissions
          SET submitted_by = $2, submitted_by_name = $3, updated_by = $4, updated_by_name = $5
        WHERE id = $1`,
      [submissionId, newUserId, employee.rows[0].name, actor.id, actor.name],
    );
    const earningsIdRow = await client.query<{ id: string }>(
      "SELECT id FROM employee_title_earnings WHERE submission_id = $1 LIMIT 1",
      [submissionId],
    );
    await client.query(
      `INSERT INTO title_earnings_audits
         (submission_id, earnings_id, action, reason, changed_by, changed_by_name, previous_values, new_values)
       VALUES ($1,$2,'reattributed',$3,$4,$5,$6::jsonb,$7::jsonb)`,
      [
        submissionId,
        earningsIdRow.rows[0]?.id ?? null,
        reason,
        actor.id,
        actor.name,
        JSON.stringify({ user_id: row.earnings_user, submitted_by: row.submitted_by }),
        JSON.stringify({ user_id: newUserId, submitted_by: newUserId }),
      ],
    );
    const weekStart = mondayOf(row.submission_date);
    let flagged = 0;
    for (const affected of [row.earnings_user, newUserId].filter((value): value is string => Boolean(value))) {
      flagged += await flagSubmittedWeeks(client, {
        userId: affected,
        rangeStart: weekStart,
        rangeEnd: weekEndFor(weekStart),
        submissionId,
        reason: `BMV submission earnings on ${row.submission_date} were reattributed after the weekly report was submitted: ${reason}`,
        actor,
      });
    }
    return { flagged, employee: employee.rows[0], previousUser: row.earnings_user };
  });

  await recordAuditEvent({
    event_type: "earnings.attribution_corrected",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: newUserId,
    targetEmail: result.employee.email,
    details: { submissionId, previousUserId: result.previousUser, newUserId, reason, flaggedReports: result.flagged },
  });
  return { flaggedReports: result.flagged, userId: newUserId };
}

/** Lists BMV submissions and their earnings records for administrators. */
export async function listSubmissionEarnings(params: {
  userId?: string | null;
  from?: string | null;
  to?: string | null;
  status?: string | null;
  transactionType?: string | null;
  dealershipId?: string | null;
  locationScope?: LocationScope;
  limit?: number;
}): Promise<TitleSubmissionEarnings[]> {
  const where: string[] = [];
  const values: unknown[] = [];
  if (params.transactionType && TITLE_TRANSACTION_CATEGORY_VALUES.includes(params.transactionType)) {
    values.push(params.transactionType);
    where.push(`COALESCE(e.title_transaction_type, s.title_transaction_type) = $${values.length}`);
  }
  if (params.dealershipId && isUuid(params.dealershipId)) {
    values.push(params.dealershipId);
    where.push(`COALESCE(s.dealership_location_id, v.dealership_location_id) = $${values.length}`);
  }
  if (params.locationScope) {
    const scope = locationScopeClause("COALESCE(s.dealership_location_id, v.dealership_location_id)", params.locationScope, values.length + 1);
    if (scope.sql !== "TRUE") {
      where.push(scope.sql);
      values.push(...scope.params);
    }
  }
  if (params.userId && isUuid(params.userId)) {
    values.push(params.userId);
    where.push(`(s.submitted_by = $${values.length} OR e.user_id = $${values.length})`);
  }
  if (params.from && validDateString(params.from)) {
    values.push(params.from);
    where.push(`s.submission_date >= $${values.length}::date`);
  }
  if (params.to && validDateString(params.to)) {
    values.push(params.to);
    where.push(`s.submission_date <= $${values.length}::date`);
  }
  if (params.status === "reversed") where.push("s.status = 'reversed'");
  if (params.status === "pending") where.push("e.id IS NULL AND s.status = 'qualifying'");
  if (params.status === "earned") where.push("e.id IS NOT NULL AND e.status = 'active'");
  const limit = Math.min(Math.max(params.limit ?? 300, 1), 1000);
  values.push(limit);
  const rows = await query<{
    submission_id: string;
    title_transaction_id: string;
    earnings_id: string | null;
    vehicle_id: string;
    vin: string;
    vehicle_label: string;
    customer_name: string | null;
    deal_number: string | null;
    dealership_location_id: string | null;
    dealership_location_name: string | null;
    bmv_location_name: string | null;
    title_transaction_type: string | null;
    transaction_description: string | null;
    submitted_at: unknown;
    bmv_status: string | null;
    review_flagged_at: unknown;
    review_flag_reason: string | null;
    adjustment_total: number | string | null;
    submission_date: string;
    submitted_by: string | null;
    submitted_by_name: string | null;
    rate_id: string | null;
    pay_per_title: number | string | null;
    amount: number | string | null;
    status: "qualifying" | "reversed";
    earnings_status: "active" | "reversed" | null;
    source: string;
    reversed_at: unknown;
    reversal_reason: string | null;
    created_at: unknown;
  }>(
    `SELECT s.id AS submission_id, s.title_transaction_id, e.id AS earnings_id, s.vehicle_id,
            COALESCE(s.vin, v.vin) AS vin,
            COALESCE(s.vehicle_label, concat_ws(' ', v.year, v.make, v.model)) AS vehicle_label,
            s.customer_name, s.deal_number, s.dealership_location_id,
            COALESCE(s.dealership_location_name, l.name) AS dealership_location_name,
            s.bmv_location_name,
            COALESCE(e.title_transaction_type, s.title_transaction_type) AS title_transaction_type,
            COALESCE(e.transaction_description, s.transaction_description) AS transaction_description,
            e.submitted_at, s.bmv_status, COALESCE(e.review_flagged_at, s.review_flagged_at) AS review_flagged_at,
            COALESCE(e.review_flag_reason, s.review_flag_reason) AS review_flag_reason,
            COALESCE(e.adjustment_total, 0) AS adjustment_total,
            s.submission_date::text AS submission_date,
            COALESCE(e.user_id, s.submitted_by) AS submitted_by,
            COALESCE(u.name, s.submitted_by_name) AS submitted_by_name,
            COALESCE(e.rate_id, s.rate_id) AS rate_id,
            COALESCE(e.pay_per_title, s.pay_per_title) AS pay_per_title,
            e.amount, s.status, e.status AS earnings_status, s.source,
            COALESCE(e.reversed_at, s.reversed_at) AS reversed_at,
            COALESCE(e.reversal_reason, s.reversal_reason) AS reversal_reason,
            s.created_at
       FROM title_bmv_submissions s
       JOIN vehicles v ON v.id = s.vehicle_id
       LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
       LEFT JOIN users u ON u.id = COALESCE(e.user_id, s.submitted_by)
       LEFT JOIN locations l ON l.id = s.dealership_location_id
      ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY s.submission_date DESC, s.created_at DESC, s.id DESC
      LIMIT $${values.length}`,
    values,
  );
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.submission_id);
  const audits = await query<{
    id: string;
    submission_id: string;
    action: string;
    reason: string | null;
    changed_by_name: string | null;
    changed_at: unknown;
    previous_values: unknown;
    new_values: unknown;
  }>(
    `SELECT id, submission_id, action, reason, changed_by_name, changed_at, previous_values, new_values
       FROM title_earnings_audits
      WHERE submission_id = ANY($1::uuid[])
      ORDER BY changed_at DESC, id DESC`,
    [ids],
  );
  const adjustments = await query<{
    id: string;
    submission_id: string;
    amount_delta: number | string;
    reason: string;
    previous_amount: number | string;
    new_amount: number | string;
    adjusted_by_name: string | null;
    created_at: unknown;
  }>(
    `SELECT id, submission_id, amount_delta, reason, previous_amount, new_amount, adjusted_by_name, created_at
       FROM employee_title_earning_adjustments
      WHERE submission_id = ANY($1::uuid[])
      ORDER BY created_at DESC, id DESC`,
    [ids],
  );
  const adjustmentsBySubmission = new Map<string, TitleSubmissionEarnings["adjustments"]>();
  for (const adjustment of adjustments) {
    const list = adjustmentsBySubmission.get(adjustment.submission_id) ?? [];
    list.push({
      id: adjustment.id,
      amount_delta: round2(Number(adjustment.amount_delta) || 0),
      reason: adjustment.reason,
      previous_amount: round2(Number(adjustment.previous_amount) || 0),
      new_amount: round2(Number(adjustment.new_amount) || 0),
      adjusted_by_name: adjustment.adjusted_by_name ?? null,
      created_at: isoString(adjustment.created_at),
    });
    adjustmentsBySubmission.set(adjustment.submission_id, list);
  }
  const bySubmission = new Map<string, TitleSubmissionEarnings["audits"]>();
  for (const audit of audits) {
    const list = bySubmission.get(audit.submission_id) ?? [];
    list.push({
      id: audit.id,
      action: audit.action,
      reason: audit.reason ?? null,
      changed_by_name: audit.changed_by_name ?? null,
      changed_at: isoString(audit.changed_at),
      previous_values: parseJsonObject(audit.previous_values),
      new_values: parseJsonObject(audit.new_values),
    });
    bySubmission.set(audit.submission_id, list);
  }
  return rows.map((row) => {
    const weekStart = mondayOf(row.submission_date);
    return {
      submission_id: row.submission_id,
      title_transaction_id: row.title_transaction_id,
      earnings_id: row.earnings_id,
      vehicle_id: row.vehicle_id,
      vin: row.vin,
      vehicle_label: row.vehicle_label,
      customer_name: row.customer_name ?? null,
      deal_number: row.deal_number ?? null,
      dealership_location_id: row.dealership_location_id ?? null,
      dealership_location_name: row.dealership_location_name ?? null,
      bmv_location_name: row.bmv_location_name ?? null,
      title_transaction_type: row.title_transaction_type ?? null,
      transaction_description: row.transaction_description ?? null,
      submitted_at: row.submitted_at ? isoString(row.submitted_at) : null,
      bmv_status: row.bmv_status ?? "submitted",
      review_flagged_at: row.review_flagged_at ? isoString(row.review_flagged_at) : null,
      review_flag_reason: row.review_flag_reason ?? null,
      adjustment_total: round2(Number(row.adjustment_total) || 0),
      adjusted_amount:
        row.amount === null || row.amount === undefined
          ? null
          : round2(Number(row.amount) + (Number(row.adjustment_total) || 0)),
      submission_date: row.submission_date,
      week_start: weekStart,
      week_end: weekEndFor(weekStart),
      submitted_by: row.submitted_by ?? null,
      submitted_by_name: row.submitted_by_name ?? null,
      rate_id: row.rate_id ?? null,
      pay_per_title: row.pay_per_title === null || row.pay_per_title === undefined ? null : round2(Number(row.pay_per_title)),
      amount: row.amount === null || row.amount === undefined ? null : round2(Number(row.amount)),
      status: row.status,
      earnings_status: row.earnings_status ?? null,
      source: row.source,
      reversed_at: row.reversed_at ? isoString(row.reversed_at) : null,
      reversal_reason: row.reversal_reason ?? null,
      created_at: isoString(row.created_at),
      audits: bySubmission.get(row.submission_id) ?? [],
      adjustments: adjustmentsBySubmission.get(row.submission_id) ?? [],
    };
  });
}

export type ReconciliationResult = {
  dryRun: boolean;
  candidates: number;
  created: number;
  skippedNoEmployee: number;
  skippedNoRate: number;
  skippedExisting: number;
  items: Array<{
    submission_id: string;
    vehicle_label: string;
    vin: string;
    submission_date: string;
    submitted_by_name: string | null;
    pay_per_title: number | null;
    action: "create" | "skip_existing" | "skip_no_employee" | "skip_no_rate";
  }>;
};

/**
 * Authorized reconciliation for historical BMV submissions that were saved
 * before the new trigger. Dry run by default. Applying requires a reason and
 * writes one audit row per earnings record created. Submitted weekly reports
 * are never recalculated; affected weeks get a review flag instead.
 */
export async function reconcileHistoricalSubmissions(
  actor: EarningsActor,
  input: Record<string, unknown>,
): Promise<ReconciliationResult> {
  if (!canManageTitleCompensation(actor.role)) {
    throw new ApiError(403, "Only the Master Administrator can run the earnings reconciliation.");
  }
  const dryRun = !(input.apply === true || input.dry_run === false);
  const errors: Record<string, string> = {};
  const reason = dryRun ? "Dry run" : validateRequiredNote(input.reason, "reason", errors);
  if (!dryRun && Object.keys(errors).length > 0) {
    throw new ApiError(400, "Enter a reason for the reconciliation.", errors);
  }
  const from = text(input.from);
  const to = text(input.to);
  if (from && !validDateString(from)) throw new ApiError(400, "Enter a valid start date.");
  if (to && !validDateString(to)) throw new ApiError(400, "Enter a valid end date.");

  const result = await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      vehicle_id: string;
      vin: string;
      vehicle_label: string;
      submission_date: string;
      submitted_by: string | null;
      submitted_by_name: string | null;
      rate_id: string | null;
      pay_per_title: number | string | null;
      has_earnings: boolean;
    }>(
      `SELECT s.id, s.vehicle_id, COALESCE(s.vin, v.vin) AS vin,
              COALESCE(s.vehicle_label, concat_ws(' ', v.year, v.make, v.model)) AS vehicle_label,
              s.submission_date::text AS submission_date, s.submitted_by, s.submitted_by_name,
              s.rate_id, s.pay_per_title,
              EXISTS (SELECT 1 FROM employee_title_earnings e WHERE e.submission_id = s.id) AS has_earnings
         FROM title_bmv_submissions s
         JOIN vehicles v ON v.id = s.vehicle_id
        WHERE s.status = 'qualifying'
          AND ($1::date IS NULL OR s.submission_date >= $1::date)
          AND ($2::date IS NULL OR s.submission_date <= $2::date)
        ORDER BY s.submission_date ASC, s.created_at ASC
        FOR UPDATE OF s`,
      [from || null, to || null],
    );
    const items: ReconciliationResult["items"] = [];
    let created = 0;
    let skippedNoEmployee = 0;
    let skippedNoRate = 0;
    let skippedExisting = 0;
    for (const row of rows.rows) {
      if (row.has_earnings) {
        skippedExisting += 1;
        items.push({
          submission_id: row.id, vehicle_label: row.vehicle_label, vin: row.vin,
          submission_date: row.submission_date, submitted_by_name: row.submitted_by_name,
          pay_per_title: row.pay_per_title === null ? null : round2(Number(row.pay_per_title)),
          action: "skip_existing",
        });
        continue;
      }
      if (!row.submitted_by) {
        skippedNoEmployee += 1;
        items.push({
          submission_id: row.id, vehicle_label: row.vehicle_label, vin: row.vin,
          submission_date: row.submission_date, submitted_by_name: row.submitted_by_name,
          pay_per_title: row.pay_per_title === null ? null : round2(Number(row.pay_per_title)),
          action: "skip_no_employee",
        });
        continue;
      }
      let rateId = row.rate_id;
      let payPerTitle = row.pay_per_title === null ? null : round2(Number(row.pay_per_title));
      if (payPerTitle === null) {
        const rates = await client.query<{ id: string; pay_per_title: number | string }>(
          `SELECT id, pay_per_title FROM employee_compensation_rates
            WHERE user_id = $1 AND superseded_by_id IS NULL
              AND effective_start_date <= $2::date
              AND (effective_end_date IS NULL OR effective_end_date >= $2::date)
            ORDER BY effective_start_date DESC, created_at DESC LIMIT 1`,
          [row.submitted_by, row.submission_date],
        );
        if (!rates.rows[0]) {
          skippedNoRate += 1;
          items.push({
            submission_id: row.id, vehicle_label: row.vehicle_label, vin: row.vin,
            submission_date: row.submission_date, submitted_by_name: row.submitted_by_name,
            pay_per_title: null, action: "skip_no_rate",
          });
          continue;
        }
        rateId = rates.rows[0].id;
        payPerTitle = round2(Number(rates.rows[0].pay_per_title) || 0);
      }
      items.push({
        submission_id: row.id, vehicle_label: row.vehicle_label, vin: row.vin,
        submission_date: row.submission_date, submitted_by_name: row.submitted_by_name,
        pay_per_title: payPerTitle, action: "create",
      });
      if (dryRun) continue;
      await client.query(
        "UPDATE title_bmv_submissions SET rate_id = $2, pay_per_title = $3 WHERE id = $1",
        [row.id, rateId, payPerTitle],
      );
      const made = await createEarningsForSubmission(client, { submissionId: row.id, actorId: actor.id, actorName: actor.name });
      if (made.created) {
        created += 1;
        const weekStart = mondayOf(row.submission_date);
        await flagSubmittedWeeks(client, {
          userId: row.submitted_by,
          rangeStart: weekStart,
          rangeEnd: weekEndFor(weekStart),
          submissionId: row.id,
          reason: `Historical BMV submission on ${row.submission_date} was reconciled to per-title earnings after the weekly report was submitted: ${reason}`,
          actor,
        });
      }
    }
    return {
      candidates: items.filter((item) => item.action === "create").length,
      created,
      skippedNoEmployee,
      skippedNoRate,
      skippedExisting,
      items,
    };
  });

  if (!dryRun) {
    await recordAuditEvent({
      event_type: "earnings.historical_reconciliation",
      actorId: actor.id,
      actorEmail: actor.email,
      details: { reason, created: result.created, candidates: result.candidates, from: from || null, to: to || null },
    });
  }
  return { dryRun, ...result };
}

/* ------------------------------------------------------------------ reconciliation report */

export type ReconciliationReport = {
  generated_at: string;
  counts: {
    missing_earnings: number;
    orphan_earnings: number;
    duplicate_attempts: number;
    unresolved_attribution: number;
    needs_review: number;
    calculation_review: number;
    failed_events: number;
    rate_mismatches: number;
    missing_from_payroll: number;
    payment_discrepancies: number;
    outstanding_discrepancies: number;
    unresolved_adjustments: number;
  };
  missing_earnings: Array<Record<string, unknown>>;
  orphan_earnings: Array<Record<string, unknown>>;
  duplicate_attempts: Array<Record<string, unknown>>;
  unresolved_attribution: Array<Record<string, unknown>>;
  needs_review: Array<Record<string, unknown>>;
  calculation_review: Array<Record<string, unknown>>;
  failed_events: Array<Record<string, unknown>>;
  rate_mismatches: Array<Record<string, unknown>>;
  missing_from_payroll: Array<Record<string, unknown>>;
  payment_discrepancies: Array<Record<string, unknown>>;
  outstanding_discrepancies: Array<Record<string, unknown>>;
  unresolved_adjustments: Array<Record<string, unknown>>;
};

/** Administrative reconciliation report. Read-only; retries go through retryFailedEarningGeneration. */
export async function getEarningsReconciliationReport(
  actor: EarningsActor,
  params: { locationScope?: LocationScope } = {},
): Promise<ReconciliationReport> {
  if (!canAccessTitleCompensation(actor.role)) {
    throw new ApiError(403, "Only authorized roles can review earnings reconciliation.");
  }
  const values: unknown[] = [];
  let scopeSql = "TRUE";
  if (params.locationScope) {
    const scope = locationScopeClause("COALESCE(s.dealership_location_id, v.dealership_location_id)", params.locationScope, 1);
    scopeSql = scope.sql;
    values.push(...scope.params);
  }
  const missingRows = await query<Record<string, unknown>>(
    `SELECT s.id AS submission_id, s.vehicle_id, COALESCE(s.vin, v.vin) AS vin, s.submission_date::text AS submission_date,
            s.title_transaction_type, s.bmv_status, s.submitted_by, s.submitted_by_name,
            s.pay_per_title, s.rate_id, s.status,
            ev.status AS event_status, ev.last_error, ev.attempts
       FROM title_bmv_submissions s
       JOIN vehicles v ON v.id = s.vehicle_id
       LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
       LEFT JOIN earning_generation_events ev ON ev.submission_id = s.id
      WHERE s.status = 'qualifying' AND e.id IS NULL AND ${scopeSql}
      ORDER BY s.submission_date DESC LIMIT 300`,
    values,
  );
  const orphanRows = await query<Record<string, unknown>>(
    `SELECT e.id AS earnings_id, e.submission_id, e.user_id, e.amount, e.status, e.submission_date::text AS submission_date
       FROM employee_title_earnings e
       LEFT JOIN title_bmv_submissions s ON s.id = e.submission_id
       LEFT JOIN vehicles v ON v.id = e.vehicle_id
      WHERE s.id IS NULL OR v.id IS NULL LIMIT 300`,
  );
  const duplicateRows = await query<Record<string, unknown>>(
    `SELECT s.title_transaction_type, s.vehicle_id, s.submission_date::text AS submission_date,
            COUNT(*)::int AS qualifying_count, array_agg(s.id ORDER BY s.created_at) AS submission_ids
       FROM title_bmv_submissions s
       JOIN vehicles v ON v.id = s.vehicle_id
      WHERE s.status = 'qualifying' AND ${scopeSql}
      GROUP BY 1, 2, 3 HAVING COUNT(*) > 1`,
    values,
  );
  const unresolvedRows = await query<Record<string, unknown>>(
    `SELECT s.id AS submission_id, s.vehicle_id, s.submission_date::text AS submission_date, s.submitted_by,
            e.id AS earnings_id, e.user_id AS earnings_user
       FROM title_bmv_submissions s
       JOIN vehicles v ON v.id = s.vehicle_id
       LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
      WHERE s.status = 'qualifying' AND (s.submitted_by IS NULL OR (e.id IS NOT NULL AND e.user_id IS NULL)) AND ${scopeSql}
      LIMIT 300`,
    values,
  );
  const reviewRows = await query<Record<string, unknown>>(
    `SELECT s.id AS submission_id, s.vehicle_id, s.submission_date::text AS submission_date, s.bmv_status,
            COALESCE(e.review_flagged_at, s.review_flagged_at) AS review_flagged_at,
            COALESCE(e.review_flag_reason, s.review_flag_reason) AS review_flag_reason,
            e.id AS earnings_id, e.status AS earnings_status, e.amount, e.adjustment_total
       FROM title_bmv_submissions s
       JOIN vehicles v ON v.id = s.vehicle_id
       LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
      WHERE (s.bmv_status = 'rejected' OR COALESCE(e.review_flagged_at, s.review_flagged_at) IS NOT NULL) AND ${scopeSql}
      ORDER BY s.submission_date DESC LIMIT 300`,
    values,
  );
  const calcRows = await query<Record<string, unknown>>(
    `SELECT e.id AS earnings_id, e.submission_id, e.user_id, e.vehicle_id, e.rate_id, e.pay_per_title, e.amount,
            e.adjustment_total, e.status, e.submission_date::text AS submission_date
       FROM employee_title_earnings e
       JOIN title_bmv_submissions s ON s.id = e.submission_id
       JOIN vehicles v ON v.id = e.vehicle_id
      WHERE e.status = 'active'
        AND (e.rate_id IS NULL OR e.pay_per_title < 0 OR e.amount + COALESCE(e.adjustment_total, 0) < 0) AND ${scopeSql}
      LIMIT 300`,
    values,
  );
  const failedRows = await query<Record<string, unknown>>(
    `SELECT ev.id AS event_id, ev.submission_id, ev.title_transaction_id, ev.status, ev.attempts, ev.last_error,
            ev.created_at, ev.processed_at, s.vehicle_id, s.submission_date::text AS submission_date
       FROM earning_generation_events ev
       JOIN title_bmv_submissions s ON s.id = ev.submission_id
       JOIN vehicles v ON v.id = s.vehicle_id
      WHERE ev.status IN ('failed', 'pending') AND ${scopeSql}
      ORDER BY ev.created_at DESC LIMIT 300`,
    values,
  );
  const rateRows = await query<Record<string, unknown>>(
    `SELECT e.id AS earnings_id, e.submission_id, e.user_id, e.vehicle_id, e.rate_id,
            e.pay_per_title, e.amount, r.user_id AS rate_user_id, r.pay_per_title AS rate_pay_per_title,
            r.title_transaction_type AS rate_transaction_type, s.title_transaction_type,
            e.submission_date::text AS submission_date
       FROM employee_title_earnings e
       JOIN title_bmv_submissions s ON s.id = e.submission_id
       JOIN vehicles v ON v.id = e.vehicle_id
       LEFT JOIN employee_compensation_rates r ON r.id = e.rate_id
      WHERE e.status = 'active'
        AND (r.id IS NULL OR r.user_id <> e.user_id OR ABS(e.pay_per_title - e.amount) > 0.009
             OR (r.title_transaction_type IS NOT NULL AND r.title_transaction_type <> s.title_transaction_type)) AND ${scopeSql}
      LIMIT 300`,
    values,
  );
  const missingPayrollRows = await query<Record<string, unknown>>(
    `SELECT e.id AS earnings_id, e.submission_id, e.user_id, e.vehicle_id, e.amount, e.pay_per_title,
            e.submission_date::text AS submission_date, rev.id AS revision_id, rev.week_start::text AS week_start,
            COALESCE(s.vin, v.vin) AS vin
       FROM employee_title_earnings e
       JOIN title_bmv_submissions s ON s.id = e.submission_id
       JOIN vehicles v ON v.id = e.vehicle_id
       JOIN weekly_report_revisions rev ON rev.user_id = e.user_id AND rev.status = 'submitted'
            AND e.submission_date BETWEEN rev.week_start AND rev.week_end
      WHERE e.status = 'active' AND ${scopeSql}
        AND NOT EXISTS (
          SELECT 1 FROM weekly_earnings_snapshots snap,
                 jsonb_array_elements(COALESCE(snap.calculation_details->'titles', '[]'::jsonb)) t
           WHERE snap.revision_id = rev.id AND t->>'earnings_id' = e.id::text
        )
      LIMIT 300`,
    values,
  );
  const paymentRows = await query<Record<string, unknown>>(
    `SELECT p.id AS payment_id, p.payment_number, p.user_id, p.amount, p.date_received::text AS date_received,
            p.week_start::text AS week_start, p.week_end::text AS week_end,
            COALESCE(SUM(a.amount) FILTER (WHERE a.voided_at IS NULL), 0)::numeric AS allocated_amount,
            p.amount - COALESCE(SUM(a.amount) FILTER (WHERE a.voided_at IS NULL), 0)::numeric AS unallocated_amount
       FROM employee_payments p
       JOIN users u ON u.id = p.user_id
       LEFT JOIN payment_allocations a ON a.payment_id = p.id
      WHERE p.voided_at IS NULL
      GROUP BY p.id
     HAVING ABS(p.amount - COALESCE(SUM(a.amount) FILTER (WHERE a.voided_at IS NULL), 0)) > 0.009
      LIMIT 300`,
  );
  const outstandingRows = await query<Record<string, unknown>>(
    `SELECT snap.user_id, snap.week_start::text AS week_start, snap.week_end::text AS week_end,
            snap.remaining_unpaid, snap.total_expected, snap.revision_id,
            COALESCE(earn.net, 0)::numeric AS calculated_net,
            COALESCE(alloc.allocated, 0)::numeric AS allocated_amount,
            (COALESCE(earn.net, 0) - COALESCE(alloc.allocated, 0))::numeric AS calculated_outstanding
       FROM weekly_earnings_snapshots snap
       LEFT JOIN LATERAL (
         SELECT SUM(e.amount + COALESCE(e.adjustment_total, 0)) AS net
           FROM employee_title_earnings e
          WHERE e.user_id = snap.user_id AND e.status = 'active'
            AND e.submission_date BETWEEN snap.week_start AND snap.week_end
       ) earn ON TRUE
       LEFT JOIN LATERAL (
         SELECT SUM(a.amount) AS allocated
           FROM payment_allocations a
          WHERE a.user_id = snap.user_id AND a.week_start = snap.week_start AND a.voided_at IS NULL
       ) alloc ON TRUE
      WHERE ABS(snap.remaining_unpaid - (COALESCE(earn.net, 0) - COALESCE(alloc.allocated, 0))) > 0.009
      LIMIT 300`,
  );
  const adjustmentRows = await query<Record<string, unknown>>(
    `SELECT e.id AS earnings_id, e.submission_id, e.user_id,
            e.adjustment_total,
            COALESCE((SELECT SUM(a.amount_delta) FROM employee_title_earning_adjustments a WHERE a.earning_id = e.id), 0) AS recorded_adjustment_total
       FROM employee_title_earnings e
      WHERE e.status = 'active'
        AND ABS(COALESCE(e.adjustment_total, 0) - COALESCE((SELECT SUM(a.amount_delta) FROM employee_title_earning_adjustments a WHERE a.earning_id = e.id), 0)) > 0.009
      LIMIT 300`,
  ).catch(() => [] as Array<Record<string, unknown>>);
  const counts = {
    missing_earnings: missingRows.length,
    orphan_earnings: orphanRows.length,
    duplicate_attempts: duplicateRows.length,
    unresolved_attribution: unresolvedRows.length,
    needs_review: reviewRows.length,
    calculation_review: calcRows.length,
    failed_events: failedRows.length,
    rate_mismatches: rateRows.length,
    missing_from_payroll: missingPayrollRows.length,
    payment_discrepancies: paymentRows.length,
    outstanding_discrepancies: outstandingRows.length,
    unresolved_adjustments: adjustmentRows.length,
  };
  return {
    generated_at: new Date().toISOString(),
    counts,
    missing_earnings: missingRows,
    orphan_earnings: orphanRows,
    duplicate_attempts: duplicateRows,
    unresolved_attribution: unresolvedRows,
    needs_review: reviewRows,
    calculation_review: calcRows,
    failed_events: failedRows,
    rate_mismatches: rateRows,
    missing_from_payroll: missingPayrollRows,
    payment_discrepancies: paymentRows,
    outstanding_discrepancies: outstandingRows,
    unresolved_adjustments: adjustmentRows,
  };
}

/* ------------------------------------------------------------------ review flags */

export type ReviewFlag = {
  id: string;
  user_id: string;
  week_start: string;
  week_end: string;
  report_id: string | null;
  revision_id: string | null;
  rate_id: string | null;
  title_completion_id: string | null;
  reason: string;
  flagged_by_name: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_by_name: string | null;
  resolution_note: string | null;
};

export async function listReviewFlags(params: {
  userId: string;
  weekStart?: string;
  includeResolved?: boolean;
}): Promise<ReviewFlag[]> {
  if (!isUuid(params.userId)) return [];
  const where = ["f.user_id = $1"];
  const values: unknown[] = [params.userId];
  if (params.weekStart && validDateString(params.weekStart)) {
    values.push(mondayOf(params.weekStart));
    where.push(`f.week_start = $${values.length}`);
  }
  if (!params.includeResolved) where.push("f.resolved_at IS NULL");
  const rows = await query<{
    id: string;
    user_id: string;
    week_start: string;
    week_end: string;
    report_id: string | null;
    revision_id: string | null;
    rate_id: string | null;
    title_completion_id: string | null;
    reason: string;
    flagged_by_name: string | null;
    created_at: unknown;
    resolved_at: unknown;
    resolved_by_name: string | null;
    resolution_note: string | null;
  }>(
    `SELECT f.id, f.user_id, f.week_start, f.week_end, f.report_id, f.revision_id, f.rate_id,
            f.title_completion_id, f.reason, f.flagged_by_name, f.created_at,
            f.resolved_at, ru.name AS resolved_by_name, f.resolution_note
       FROM weekly_report_review_flags f
       LEFT JOIN users ru ON ru.id = f.resolved_by
      WHERE ${where.join(" AND ")}
      ORDER BY f.created_at DESC, f.id DESC`,
    values,
  );
  return rows.map((row) => ({
    ...row,
    created_at: isoString(row.created_at),
    resolved_at: isoNullable(row.resolved_at),
    resolved_by_name: row.resolved_by_name ?? null,
    resolution_note: row.resolution_note ?? null,
  }));
}

export async function resolveReviewFlagsForWeek(
  client: PoolClient,
  params: { userId: string; weekStart: string; actorId: string; note: string },
): Promise<number> {
  const result = await client.query(
    `UPDATE weekly_report_review_flags
        SET resolved_at = now(), resolved_by = $3, resolution_note = $4
      WHERE user_id = $1 AND week_start = $2 AND resolved_at IS NULL`,
    [params.userId, params.weekStart, params.actorId, params.note],
  );
  return result.rowCount ?? 0;
}

export function rateDisplayPeriod(rate: Pick<CompensationRate, "effective_start_date" | "effective_end_date">): string {
  return rate.effective_end_date
    ? `${rate.effective_start_date} to ${rate.effective_end_date}`
    : `${rate.effective_start_date} to present`;
}

export { formatDateTime as formatEarningsDateTime };
