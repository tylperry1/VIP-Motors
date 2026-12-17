import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { EARNINGS_PAYMENT_METHODS, EARNINGS_PAYMENT_STATUSES, type Tone } from "./constants";
import { query, withTransaction } from "./db";
import { formatDateTime } from "./format";
import { locationScopeClause, type LocationScope } from "./location-filter";
import { canSupervise, isAdminRole } from "./roles";
import { BUSINESS_TIMEZONE, businessDateIso } from "./timezone";
import { isUuid, optionalText, text, validDateString } from "./validation";
import { addDays, currentWeekStart, mondayOf, weekEndFor } from "./weeks";

/*
 * Employee earnings and pay tracking.
 * Rates are effective-dated and append-only. Weekly earnings are calculated
 * from counted time entries and unique qualifying title completions using the
 * rate that applied on each work/completion date. Payments are permanent rows
 * with one allocation per payment (payment_allocations.payment_id is UNIQUE).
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
  vehicle_id: string;
  vin: string;
  vehicle_label: string;
  completed_at: string;
  completion_date: string;
  source: string;
  rate_id: string | null;
  pay_per_title: number | null;
  earnings: number;
  dealership_location_id: string | null;
};

export type WeeklyEarningsExcludedTitle = {
  id: string;
  vehicle_id: string;
  vin: string;
  vehicle_label: string;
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
  pay_per_title: number;
  title_earnings: number;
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
  if (!isAdminRole(actor.role)) {
    throw new ApiError(403, "Only administrators can configure compensation rates.");
  }
  const errors: Record<string, string> = {};
  const userId = text(input.userId ?? input.user_id);
  if (!isUuid(userId)) errors.user_id = "Select an employee.";
  const hourlyWage = parseMoneyInput(input.hourly_wage ?? input.hourlyWage, "hourly_wage", errors);
  const payPerTitle = parseMoneyInput(input.pay_per_title ?? input.payPerTitle, "pay_per_title", errors);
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
          created_by, created_by_name)
       VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,$8)
       RETURNING *, (SELECT name FROM users WHERE id = $1) AS user_name`,
      [userId, hourlyWage, payPerTitle, effectiveStart, active, notes, actor.id, actor.name],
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
    reason: string;
    actor: EarningsActor;
  },
): Promise<number> {
  const rangeEnd = params.rangeEnd ?? OPEN_END;
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO weekly_report_review_flags
       (user_id, week_start, week_end, report_id, revision_id, rate_id, title_completion_id,
        reason, flagged_by, flagged_by_name)
     SELECT wr.user_id, wr.week_start, wr.week_end, wr.id, rev.id, $3, $4, $5, $6, $7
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
    ],
  );
  return inserted.rowCount ?? 0;
}

export async function correctCompensationRate(
  actor: EarningsActor,
  rateId: string,
  input: Record<string, unknown>,
): Promise<{ rate: CompensationRate; flaggedReports: number }> {
  if (!isAdminRole(actor.role)) {
    throw new ApiError(403, "Only administrators can correct compensation rates.");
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
          correction_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now(),$13)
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

type LoadedTitle = {
  id: string;
  vehicle_id: string;
  vin: string;
  vehicle_label: string;
  completed_at: string;
  completion_date: string;
  source: string;
  dealership_location_id: string | null;
};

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

async function loadQualifyingTitles(
  userId: string,
  startDate: string,
  endDate: string,
  locationScope: LocationScope,
): Promise<LoadedTitle[]> {
  if (!isUuid(userId)) return [];
  const params: unknown[] = [userId, startDate, endDate];
  const scope = locationScopeClause("COALESCE(r.dealership_location_id, v.dealership_location_id)", locationScope, params.length + 1);
  params.push(...scope.params);
  const rows = await query<{
    id: string;
    vehicle_id: string;
    vin: string;
    vehicle_label: string;
    completed_at: unknown;
    completion_date: string;
    source: string;
    dealership_location_id: string | null;
  }>(
    `WITH ranked AS (
       SELECT tc.id, tc.vehicle_id, tc.completed_at, tc.completed_by, tc.source, tc.dealership_location_id,
              ROW_NUMBER() OVER (PARTITION BY tc.vehicle_id ORDER BY tc.completed_at ASC, tc.id ASC) AS rn
         FROM title_completions tc
         JOIN vehicles v ON v.id = tc.vehicle_id AND v.deleted_at IS NULL
        WHERE tc.excluded_at IS NULL
     )
     SELECT r.id, r.vehicle_id, v.vin,
            concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            r.completed_at,
            (r.completed_at AT TIME ZONE '${TZ}')::date::text AS completion_date,
            r.source,
            COALESCE(r.dealership_location_id, v.dealership_location_id) AS dealership_location_id
       FROM ranked r
       JOIN vehicles v ON v.id = r.vehicle_id AND v.deleted_at IS NULL
      WHERE r.rn = 1
        AND r.completed_by = $1
        AND (r.completed_at AT TIME ZONE '${TZ}')::date BETWEEN $2::date AND $3::date
        AND ${scope.sql}
      ORDER BY r.completed_at ASC, r.id ASC`,
    params,
  );
  return rows.map((row) => ({
    ...row,
    completed_at: isoString(row.completed_at),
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
  const scope = locationScopeClause("COALESCE(tc.dealership_location_id, v.dealership_location_id)", locationScope, params.length + 1);
  params.push(...scope.params);
  const rows = await query<{
    id: string;
    vehicle_id: string;
    vin: string;
    vehicle_label: string;
    completed_at: unknown;
    completion_date: string;
    source: string;
    excluded_at: unknown;
    excluded_by_name: string | null;
    exclusion_reason: string | null;
  }>(
    `SELECT tc.id, tc.vehicle_id, v.vin,
            concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
            tc.completed_at,
            (tc.completed_at AT TIME ZONE '${TZ}')::date::text AS completion_date,
            tc.source, tc.excluded_at, u.name AS excluded_by_name, tc.exclusion_reason
       FROM title_completions tc
       JOIN vehicles v ON v.id = tc.vehicle_id AND v.deleted_at IS NULL
       LEFT JOIN users u ON u.id = tc.excluded_by
      WHERE tc.completed_by = $1
        AND tc.excluded_at IS NOT NULL
        AND (tc.completed_at AT TIME ZONE '${TZ}')::date BETWEEN $2::date AND $3::date
        AND ${scope.sql}
      ORDER BY tc.completed_at DESC, tc.id DESC`,
    params,
  );
  return rows.map((row) => ({
    ...row,
    completed_at: isoString(row.completed_at),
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
  const [proofRows, auditRows] = await Promise.all([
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
  return rows.map((row) => ({
    id: row.id,
    payment_number: row.payment_number,
    user_id: row.user_id,
    user_name: row.user_name,
    amount: round2(Number(row.amount) || 0),
    date_received: row.date_received,
    payment_method: row.payment_method,
    payment_method_label: EARNINGS_PAYMENT_METHODS.label(row.payment_method),
    week_start: row.allocation_week_start,
    week_end: row.allocation_week_end,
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
  }));
}

const PAYMENT_SELECT = `
  SELECT p.id, p.payment_number, p.user_id, u.name AS user_name, p.amount, p.date_received,
         p.payment_method, p.reference_number, p.notes, p.created_by_name, p.created_at,
         p.updated_by_name, p.updated_at, p.voided_at, p.void_reason,
         pa.week_start AS allocation_week_start, pa.week_end AS allocation_week_end,
         pa.voided_at AS allocation_voided_at
    FROM employee_payments p
    JOIN payment_allocations pa ON pa.payment_id = p.id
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
    where.push(`pa.week_start = $${values.length}`);
  }
  if (params.weekFrom) {
    if (!validDateString(params.weekFrom)) return [];
    values.push(mondayOf(params.weekFrom));
    where.push(`pa.week_start >= $${values.length}`);
  }
  if (params.weekTo) {
    if (!validDateString(params.weekTo)) return [];
    values.push(mondayOf(params.weekTo));
    where.push(`pa.week_start <= $${values.length}`);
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

  const result = await withTransaction(async (client) => {
    const employee = await client.query<{ id: string; name: string; email: string }>(
      "SELECT id, name, email FROM users WHERE id = $1 LIMIT 1",
      [userId],
    );
    if (!employee.rows[0]) {
      throw new ApiError(404, "Employee not found.", { user_id: "Employee not found." });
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
    // UNIQUE(payment_id) guarantees a payment is allocated only once.
    await client.query(
      `INSERT INTO payment_allocations
         (payment_id, user_id, week_start, week_end, amount, created_by, created_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [paymentId, userId, fields.weekStart, fields.weekEnd, fields.amount, actor.id, actor.name],
    );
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
      `SELECT p.*, pa.week_start AS allocation_week_start, pa.week_end AS allocation_week_end
         FROM employee_payments p
         JOIN payment_allocations pa ON pa.payment_id = p.id
        WHERE p.id = $1
        LIMIT 1
        FOR UPDATE OF p, pa`,
      [paymentId],
    );
    const existing = existingRows.rows[0];
    if (!existing) throw new ApiError(404, "Payment not found.");
    if (existing.voided_at) throw new ApiError(409, "Voided payments cannot be corrected.");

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
    await client.query(
      `INSERT INTO payment_allocations
         (payment_id, user_id, week_start, week_end, amount, created_by, created_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (payment_id) DO UPDATE
          SET week_start = EXCLUDED.week_start,
              week_end = EXCLUDED.week_end,
              amount = EXCLUDED.amount,
              updated_at = now()`,
      [paymentId, existing.user_id, fields.weekStart, fields.weekEnd, fields.amount, actor.id, actor.name],
    );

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
              pa.week_start AS allocation_week_start, pa.week_end AS allocation_week_end
         FROM employee_payments p
         JOIN payment_allocations pa ON pa.payment_id = p.id
        WHERE p.id = $1
        LIMIT 1
        FOR UPDATE OF p, pa`,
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
  const titles = input.titles
    .filter((title) => title.completion_date >= input.weekStart && title.completion_date <= weekEnd)
    .map((title) => {
      const rate = rateForDate(input.rates, title.completion_date);
      return {
        ...title,
        rate_id: rate?.id ?? null,
        pay_per_title: rate ? rate.pay_per_title : null,
        earnings: rate ? round2(rate.pay_per_title) : 0,
      } satisfies WeeklyEarningsTitle;
    });
  const payments = input.payments.filter((payment) => payment.week_start === input.weekStart);
  const activePayments = payments.filter((payment) => !payment.voided_at);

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
    usage.titleDates.push(title.completion_date);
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
    const titleCentsForRate = toCents(usage.titleCount * rate.pay_per_title);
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
  const receivedCents = activePayments.reduce((sum, payment) => sum + toCents(payment.amount), 0);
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
      `No compensation rate is configured for ${unmatchedTitles} completed ${unmatchedTitles === 1 ? "title" : "titles"} in this week. ${unmatchedTitles === 1 ? "It shows" : "They show"} $0.00 title earnings.`,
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
    pay_per_title: payPerTitle,
    title_earnings: titleEarnings,
    total_expected: totalExpected,
    payments_received: paymentsReceived,
    remaining_unpaid: remainingUnpaid,
    payment_status: status,
    payment_status_label: paymentStatusLabel(status),
    has_multiple_rates: hasMultipleRates,
    rates_used: ratesUsed,
    titles,
    excluded_titles: input.excludedTitles ?? [],
    hourly_entries: hourlyEntries,
    location_breakdown: locationBreakdown,
    payments,
    warnings,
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
    loadApplicableRates(params.userId),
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
         SELECT (completed_at AT TIME ZONE '${TZ}')::date AS d
           FROM title_completions WHERE completed_by = $1 AND excluded_at IS NULL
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
    loadApplicableRates(userId),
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
    (title) => title.completion_date >= startDate && title.completion_date <= endDate,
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
    const rate = rateForDate(bundle.rates, title.completion_date);
    if (rate) titleCents += toCents(rate.pay_per_title);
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
  };
  period: {
    expected: number;
    received: number;
    remaining: number;
    hours: number;
    titles: number;
    status: string;
    status_label: string;
  };
  weekly: DashboardWeekRow[];
  payments: PaymentItem[];
  currentRate: CompensationRate | null;
};

export async function getEarningsDashboard(params: {
  viewerId: string;
  viewerRole: string;
  userId?: string | null;
  from?: string | null;
  to?: string | null;
  locationScope?: LocationScope;
}): Promise<DashboardData> {
  const supervise = canSupervise(params.viewerRole);
  const requestedUserId = params.userId && isUuid(params.userId) ? params.userId : null;
  if (!supervise && requestedUserId && requestedUserId !== params.viewerId) {
    throw new ApiError(403, "You can only view your own earnings.");
  }
  const targetUserId = supervise ? requestedUserId : params.viewerId;

  let users: Array<{ id: string; name: string }>;
  if (supervise) {
    users = await query<{ id: string; name: string }>(
      `SELECT id, name FROM users
        WHERE is_active = true
           OR id IN (
             SELECT user_id FROM employee_compensation_rates
             UNION SELECT user_id FROM employee_payments
             UNION SELECT completed_by FROM title_completions WHERE completed_by IS NOT NULL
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
  const locationScope: LocationScope = { mode: "all" };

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
  const weeklyMap = new Map<string, DashboardWeekRow>();

  for (const userId of targetUserIds) {
    const extremes = await earliestAndLatestWeek(userId);
    const earliestWeek = extremes.earliest ? mondayOf(extremes.earliest) : currentWeek;
    const latestPaymentWeek = extremes.latest ? mondayOf(extremes.latest) : currentWeek;
    const startWeek = [earliestWeek, filterWeekStart, currentWeek].sort()[0];
    const endWeek = [latestPaymentWeek, filterWeekEnd, currentWeek].sort().slice(-1)[0];
    const bundle = await loadUserBundle(userId, startWeek, endWeek, locationScope);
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
      filterExpectedCents += toCents(week.total_expected);
      filterReceivedCents += toCents(week.payments_received);
      filterHours = round2(filterHours + week.total_hours);
      filterTitles += week.completed_titles;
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
  const payments = await listPayments({
    userIds: targetUserIds,
    weekFrom: filterWeekStart,
    weekTo: filterWeekEnd,
    limit: 2000,
  });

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
    },
    period: {
      expected: periodExpected,
      received: periodReceived,
      remaining: round2(periodExpected - periodReceived),
      hours: filterHours,
      titles: filterTitles,
      status: periodStatus,
      status_label: paymentStatusLabel(periodStatus),
    },
    weekly,
    payments,
    currentRate: currentRates,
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

/* ------------------------------------------------------------------ title completion corrections */

export async function correctTitleCompletion(
  actor: EarningsActor,
  completionId: string,
  input: Record<string, unknown>,
): Promise<{ flaggedReports: number; action: "excluded" | "restored" }> {
  if (!canSupervise(actor.role)) {
    throw new ApiError(403, "Only managers and administrators can correct title completions.");
  }
  if (!isUuid(completionId)) throw new ApiError(404, "Title completion not found.");
  const rawAction = text(input.action);
  const parsedAction: "excluded" | "restored" | null =
    rawAction === "restore" || rawAction === "restored"
      ? "restored"
      : rawAction === "exclude" || rawAction === "excluded"
        ? "excluded"
        : null;
  const errors: Record<string, string> = {};
  if (!parsedAction) errors.action = "Select exclude or restore.";
  const reason = validateRequiredNote(input.reason, "reason", errors);
  if (Object.keys(errors).length > 0 || !parsedAction) {
    throw new ApiError(400, "Correct the highlighted fields.", errors);
  }
  const action = parsedAction;

  const result = await withTransaction(async (client) => {
    const rows = await client.query<{
      id: string;
      vehicle_id: string;
      completed_at: unknown;
      completed_by: string | null;
      source: string;
      excluded_at: unknown;
      excluded_by: string | null;
      exclusion_reason: string | null;
      title_status: string | null;
      completed_date: string;
      employee_name: string | null;
      employee_email: string | null;
    }>(
      `SELECT tc.id, tc.vehicle_id, tc.completed_at, tc.completed_by, tc.source,
              tc.excluded_at, tc.excluded_by, tc.exclusion_reason,
              tr.title_status,
              (tc.completed_at AT TIME ZONE '${TZ}')::date::text AS completed_date,
              u.name AS employee_name, u.email AS employee_email
         FROM title_completions tc
         LEFT JOIN title_records tr ON tr.vehicle_id = tc.vehicle_id AND tr.deleted_at IS NULL
         LEFT JOIN users u ON u.id = tc.completed_by
        WHERE tc.id = $1
        LIMIT 1
        FOR UPDATE OF tc`,
      [completionId],
    );
    const completion = rows.rows[0];
    if (!completion) throw new ApiError(404, "Title completion not found.");
    if (!completion.completed_by) {
      throw new ApiError(409, "This title completion has no employee attribution, so it cannot affect employee earnings.");
    }
    if (action === "excluded" && completion.excluded_at) {
      throw new ApiError(409, "This title completion is already excluded.");
    }
    if (action === "restored") {
      if (!completion.excluded_at) throw new ApiError(409, "This title completion is already counted.");
      if (completion.title_status !== "completed") {
        throw new ApiError(
          409,
          "This vehicle's title is not currently marked Completed. Restore the title status before restoring this completion.",
        );
      }
    }

    const previous = {
      excluded_at: completion.excluded_at ? isoString(completion.excluded_at) : null,
      excluded_by: completion.excluded_by,
      exclusion_reason: completion.exclusion_reason,
    };
    if (action === "excluded") {
      await client.query(
        `UPDATE title_completions
            SET excluded_at = now(), excluded_by = $2, exclusion_reason = $3
          WHERE id = $1`,
        [completionId, actor.id, reason],
      );
    } else {
      await client.query(
        `UPDATE title_completions
            SET excluded_at = NULL, excluded_by = NULL, exclusion_reason = NULL
          WHERE id = $1`,
        [completionId],
      );
    }
    const next = action === "excluded" ? { excluded_at: new Date().toISOString(), excluded_by: actor.id, exclusion_reason: reason } : { excluded_at: null, excluded_by: null, exclusion_reason: null };
    await client.query(
      `INSERT INTO title_completion_corrections
         (title_completion_id, action, reason, corrected_by, corrected_by_name, previous_values, new_values)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
      [completionId, action, reason, actor.id, actor.name, JSON.stringify(previous), JSON.stringify(next)],
    );

    const weekStart = mondayOf(completion.completed_date);
    const flagged = await flagSubmittedWeeks(client, {
      userId: completion.completed_by,
      rangeStart: weekStart,
      rangeEnd: weekEndFor(weekStart),
      titleCompletionId: completionId,
      reason:
        action === "excluded"
          ? `Title completion on ${completion.completed_date} was excluded from title earnings: ${reason}`
          : `Title completion on ${completion.completed_date} was restored to title earnings: ${reason}`,
      actor,
    });
    return { completion, weekStart, flagged };
  });

  await recordAuditEvent({
    event_type: action === "excluded" ? "earnings.title_completion_excluded" : "earnings.title_completion_restored",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: result.completion.completed_by,
    targetEmail: result.completion.employee_email,
    details: {
      titleCompletionId: completionId,
      vehicleId: result.completion.vehicle_id,
      completedAt: isoString(result.completion.completed_at),
      weekStart: result.weekStart,
      reason,
      flaggedReports: result.flagged,
    },
  });

  return { flaggedReports: result.flagged, action };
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
