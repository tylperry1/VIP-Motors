import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  TITLE_STATUSES,
  TITLE_TRANSACTION_TYPES,
} from "./constants";
import { query, withTransaction } from "./db";
import { locationScopeClause, locationScopeMatches, type LocationScope } from "./location-filter";
import { canSupervise } from "./roles";
import { BUSINESS_TIMEZONE } from "./timezone";
import { isMonday, weekDays, weekEndFor } from "./weeks";
import { isUuid, text, validDateString } from "./validation";

export const WEEKLY_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  ready_to_submit: "Ready to Submit",
  submitted: "Submitted",
  corrected_resubmitted: "Corrected / Resubmitted",
};

export const WEEKLY_STATUS_TONE: Record<string, "slate" | "yellow" | "green" | "purple" | "blue"> = {
  draft: "slate",
  ready_to_submit: "yellow",
  submitted: "green",
  corrected_resubmitted: "purple",
};

export type WeeklyTitleActivity = {
  id: string;
  vehicle_id: string;
  vin: string;
  vehicle_label: string;
  deal_number?: string | null;
  transaction_type: string;
  activity_label: string;
  transaction_date: string;
  created_at: string;
  party_name: string | null;
  party_type: string | null;
  current_status: string;
  current_status_label: string;
  dealership_location_id?: string | null;
  dealership_location?: string | null;
};

export type WeeklyTitleCounts = {
  completed: number;
  titles_received: number;
  dealer_handoffs: number;
  bmv_submissions: number;
  bmv_returns: number;
  customer_transfers: number;
  other: number;
  total: number;
};

export type WeeklyReceiptMeta = {
  id: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  created_at: string;
  uploaded_by_name: string | null;
};

export type WeeklyExpenseItem = {
  id: string;
  expense_date: string;
  description: string;
  category: string;
  category_label: string;
  amount: number;
  payment_method: string | null;
  payment_method_label: string;
  vehicle_id: string | null;
  vin: string | null;
  vehicle_label: string | null;
  deal_number?: string | null;
  customer_name?: string | null;
  dealership_location_id?: string | null;
  dealership_location: string | null;
  dealer_name: string | null;
  notes: string | null;
  receipts: WeeklyReceiptMeta[];
  receipt_available: boolean;
};

export type WeeklyTimeEntryItem = {
  id: string;
  user_id: string;
  clock_in: string;
  clock_out: string | null;
  break_minutes: number;
  notes: string | null;
  work_date: string;
  created_at: string;
  hours: number | null;
  is_incomplete: boolean;
  is_duplicate: boolean;
  counted: boolean;
  location_id?: string | null;
  location_name?: string | null;
};

export type WeeklyDay = {
  date: string;
  weekday: string;
  short_label: string;
  entries: WeeklyTimeEntryItem[];
  total_hours: number;
  has_incomplete: boolean;
  has_duplicates: boolean;
};

export type WeeklyReportData = {
  employee: { id: string; name: string };
  week: { start: string; end: string };
  timezone: string;
  titles: {
    processed: number;
    counts: WeeklyTitleCounts;
    activities: WeeklyTitleActivity[];
    completions?: Array<{ vehicle_id: string; dealership_location_id: string | null }>;
  };
  timesheet: {
    days: WeeklyDay[];
    entries: WeeklyTimeEntryItem[];
    total_hours: number;
    days_worked: number;
    incomplete_count: number;
    duplicate_count: number;
  };
  expenses: {
    items: WeeklyExpenseItem[];
    total: number;
    count: number;
    invalid_count: number;
  };
  validation: {
    ready: boolean;
    errors: string[];
    warnings: string[];
  };
  fingerprint: string;
};

export type WeeklySubmissionMeta = {
  version: number;
  status: string;
  status_label: string;
  submitted_at: string;
  submitted_by: string | null;
  submitted_by_name: string | null;
  correction_reason: string | null;
};

export type WeeklySnapshot = WeeklySubmissionMeta & { data: WeeklyReportData };

export type WeeklyRevision = {
  id: string;
  report_id: string;
  version: number;
  status: string;
  status_label: string;
  week_start: string;
  week_end: string;
  user_id: string;
  employee_name: string;
  titles_processed: number;
  hours_worked: number;
  total_expenses: number;
  days_worked: number;
  snapshot: WeeklySnapshot;
  submitted_by: string | null;
  submitted_by_name: string | null;
  submitted_at: string;
  correction_reason: string | null;
  created_at: string;
};

type RawRevision = Omit<
  WeeklyRevision,
  | "status_label"
  | "titles_processed"
  | "hours_worked"
  | "total_expenses"
  | "days_worked"
> & {
  titles_processed: number | string;
  hours_worked: number | string;
  total_expenses: number | string;
  days_worked: number | string;
};

function normalizeRevision(row: RawRevision): WeeklyRevision {
  return {
    ...row,
    status_label: WEEKLY_STATUS_LABELS[row.status] ?? row.status,
    titles_processed: Number(row.titles_processed),
    hours_worked: Number(row.hours_worked),
    total_expenses: Number(row.total_expenses),
    days_worked: Number(row.days_worked),
  };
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

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function computeEntryHours(clockIn: string, clockOut: string | null, breakMinutes: number): number | null {
  if (!clockOut) return null;
  const start = Date.parse(clockIn);
  const end = Date.parse(clockOut);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const hours = (end - start) / 3_600_000 - breakMinutes / 60;
  return round2(Math.max(0, hours));
}

function fingerprintData(input: Omit<WeeklyReportData, "fingerprint" | "validation">): string {
  const payload = {
    employee: input.employee.id,
    week: input.week,
    titles: {
      processed: input.titles.processed,
      counts: input.titles.counts,
      activities: input.titles.activities.map((activity) => [
        activity.id,
        activity.vehicle_id,
        activity.transaction_type,
        activity.transaction_date,
        activity.party_name,
        activity.current_status,
      ]),
    },
    timesheet: input.timesheet.entries.map((entry) => [
      entry.id,
      entry.clock_in,
      entry.clock_out,
      entry.break_minutes,
      entry.notes,
      entry.is_incomplete,
      entry.is_duplicate,
    ]),
    expenses: input.expenses.items.map((expense) => [
      expense.id,
      expense.expense_date,
      expense.description,
      expense.category,
      expense.amount,
      expense.payment_method,
      expense.vehicle_id,
      expense.vin,
      expense.notes,
      expense.receipts.map((receipt) => receipt.id).join(","),
    ]),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export async function getWeeklyEmployee(userId: string): Promise<{ id: string; name: string }> {
  if (!isUuid(userId)) throw new ApiError(404, "Employee not found.");
  const rows = await query<{ id: string; name: string }>(
    "SELECT id, name FROM users WHERE id = $1 AND is_active = true LIMIT 1",
    [userId],
  );
  if (!rows[0]) throw new ApiError(404, "Employee not found.");
  return rows[0];
}

export async function buildWeeklyReport(params: {
  userId: string;
  weekStart: string;
  locationScope?: LocationScope;
}): Promise<WeeklyReportData> {
  const { userId } = params;
  const weekStart = params.weekStart;
  const locationScope = params.locationScope ?? ({ mode: "all" } as LocationScope);
  if (!isUuid(userId)) throw new ApiError(400, "Select a valid employee.");
  if (!validDateString(weekStart) || !isMonday(weekStart)) {
    throw new ApiError(400, "Selected week must start on a Monday (YYYY-MM-DD).");
  }
  const weekEnd = weekEndFor(weekStart);
  const employee = await getWeeklyEmployee(userId);
  const tz = BUSINESS_TIMEZONE;

  const titleBaseParams: unknown[] = [weekStart, weekEnd];
  const titleScope = locationScopeClause(
    "COALESCE(t.dealership_location_id, v.dealership_location_id)",
    locationScope,
    titleBaseParams.length + 1,
  );
  titleBaseParams.push(...titleScope.params);
  const completionBaseParams: unknown[] = [weekStart, weekEnd];
  const completionScope = locationScopeClause(
    "COALESCE(tc.dealership_location_id, v.dealership_location_id)",
    locationScope,
    completionBaseParams.length + 1,
  );
  completionBaseParams.push(...completionScope.params);
  const entryBaseParams: unknown[] = [userId, weekStart, weekEnd];
  const entryScope = locationScopeClause("e.location_id", locationScope, entryBaseParams.length + 1);
  entryBaseParams.push(...entryScope.params);
  const expenseBaseParams: unknown[] = [weekStart, weekEnd];
  const expenseScope = locationScopeClause(
    "COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)",
    locationScope,
    expenseBaseParams.length + 1,
  );
  expenseBaseParams.push(...expenseScope.params);

  const [titleRows, completionRows, entryRows, expenseRows] = await Promise.all([
    query<{
      id: string;
      vehicle_id: string;
      vin: string;
      vehicle_label: string;
      deal_number: string | null;
      transaction_type: string;
      transaction_date: string;
      created_at: unknown;
      party_name: string | null;
      party_type: string | null;
      current_status: string;
      dealership_location_id: string | null;
      dealership_location: string | null;
    }>(
      `SELECT t.id, t.vehicle_id, v.vin,
              concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
              COALESCE(tr.deal_number, v.deal_number) AS deal_number,
              t.transaction_type, t.transaction_date, t.created_at,
              COALESCE(
                d.name,
                NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), ''),
                t.party_name,
                b.name
              ) AS party_name,
              t.party_type,
              tr.title_status AS current_status,
              COALESCE(t.dealership_location_id, v.dealership_location_id) AS dealership_location_id,
              COALESCE(vl.name, v.dealership_location) AS dealership_location
         FROM title_transactions t
         JOIN vehicles v ON v.id = t.vehicle_id
         JOIN title_records tr ON tr.vehicle_id = t.vehicle_id
         LEFT JOIN dealers d ON d.id = t.dealer_id
         LEFT JOIN customers c ON c.id = t.customer_id
         LEFT JOIN bmv_locations b ON b.id = t.bmv_location_id
         LEFT JOIN locations vl ON vl.id = COALESCE(t.dealership_location_id, v.dealership_location_id)
        WHERE t.transaction_date BETWEEN $1::date AND $2::date
          AND t.deleted_at IS NULL AND v.deleted_at IS NULL AND tr.deleted_at IS NULL
          AND ${titleScope.sql}
        ORDER BY t.transaction_date ASC, t.created_at ASC, t.id ASC`,
      titleBaseParams,
    ),
    query<{ vehicle_id: string; dealership_location_id: string | null }>(
      `SELECT DISTINCT tc.vehicle_id, COALESCE(tc.dealership_location_id, v.dealership_location_id) AS dealership_location_id
         FROM title_completions tc
         JOIN vehicles v ON v.id = tc.vehicle_id AND v.deleted_at IS NULL
        WHERE (tc.completed_at AT TIME ZONE '${tz}')::date BETWEEN $1::date AND $2::date
          AND ${completionScope.sql}
        ORDER BY tc.vehicle_id ASC`,
      completionBaseParams,
    ),
    query<{
      id: string;
      user_id: string;
      clock_in: unknown;
      clock_out: unknown;
      break_minutes: number | string;
      total_hours: number | string | null;
      notes: string | null;
      created_at: unknown;
      work_date: string;
      location_id: string | null;
      location_name: string | null;
    }>(
      `SELECT e.id, e.user_id, e.clock_in, e.clock_out, e.break_minutes, e.total_hours,
              e.notes, e.created_at, e.location_id, l.name AS location_name,
              (e.clock_in AT TIME ZONE '${tz}')::date::text AS work_date
         FROM time_entries e
         LEFT JOIN locations l ON l.id = e.location_id
        WHERE e.user_id = $1 AND e.deleted_at IS NULL
          AND (e.clock_in AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date
          AND ${entryScope.sql}
        ORDER BY e.clock_in ASC, e.created_at ASC, e.id ASC`,
      entryBaseParams,
    ),
    query<{
      id: string;
      expense_date: string;
      description: string;
      category: string;
      amount: number | string;
      payment_method: string | null;
      vehicle_id: string | null;
      vin: string | null;
      vehicle_label: string | null;
      deal_number: string | null;
      customer_name: string | null;
      dealership_location_id: string | null;
      dealership_location: string | null;
      dealer_name: string | null;
      notes: string | null;
    }>(
      `SELECT e.id, e.expense_date, e.description, e.category, e.amount, e.payment_method,
              e.vehicle_id,
              COALESCE(v.vin, NULLIF(e.vin_text, '')) AS vin,
              CASE WHEN v.id IS NULL THEN NULL ELSE concat_ws(' ', v.year, v.make, v.model) END AS vehicle_label,
              v.deal_number,
              NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
              COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id) AS dealership_location_id,
              COALESCE(vl.name, v.dealership_location, c.dealership_location) AS dealership_location,
              d.name AS dealer_name,
              e.notes
         FROM expenses e
         LEFT JOIN vehicles v ON v.id = e.vehicle_id
         LEFT JOIN dealers d ON d.id = e.dealer_id
         LEFT JOIN customers c ON c.id = COALESCE(e.customer_id, v.customer_id)
         LEFT JOIN locations vl ON vl.id = COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)
        WHERE e.deleted_at IS NULL
          AND e.expense_date BETWEEN $1::date AND $2::date
          AND ${expenseScope.sql}
        ORDER BY e.expense_date ASC, e.created_at ASC, e.id ASC`,
      expenseBaseParams,
    ),
  ]);

  const activities: WeeklyTitleActivity[] = titleRows.map((row) => ({
    id: row.id,
    vehicle_id: row.vehicle_id,
    vin: row.vin,
    vehicle_label: row.vehicle_label,
    deal_number: row.deal_number,
    transaction_type: row.transaction_type,
    activity_label: TITLE_TRANSACTION_TYPES.label(row.transaction_type),
    transaction_date: row.transaction_date,
    created_at: isoString(row.created_at),
    party_name: row.party_name,
    party_type: row.party_type,
    current_status: row.current_status,
    current_status_label: TITLE_STATUSES.label(row.current_status),
    dealership_location_id: row.dealership_location_id,
    dealership_location: row.dealership_location,
  }));
  const completions = completionRows.map((row) => ({
    vehicle_id: row.vehicle_id,
    dealership_location_id: row.dealership_location_id,
  }));

  const counts: WeeklyTitleCounts = {
    completed: completions.length,
    titles_received: 0,
    dealer_handoffs: 0,
    bmv_submissions: 0,
    bmv_returns: 0,
    customer_transfers: 0,
    other: 0,
    total: activities.length,
  };
  for (const activity of activities) {
    switch (activity.transaction_type) {
      case "title_received":
        counts.titles_received += 1;
        break;
      case "dealer_handoff":
        counts.dealer_handoffs += 1;
        break;
      case "bmv_submission":
        counts.bmv_submissions += 1;
        break;
      case "bmv_return":
        counts.bmv_returns += 1;
        break;
      case "customer_title_transfer":
        counts.customer_transfers += 1;
        break;
      default:
        counts.other += 1;
    }
  }

  // Duplicate closed entries (same user, clock-in and clock-out) are flagged and
  // only the earliest copy counts toward hours.
  const seenClosed = new Set<string>();
  const entries: WeeklyTimeEntryItem[] = entryRows.map((row) => {
    const clockIn = isoString(row.clock_in);
    const clockOut = isoNullable(row.clock_out);
    const breakMinutes = Number(row.break_minutes) || 0;
    const key = clockOut ? `${clockIn}|${clockOut}` : null;
    const isDuplicate = Boolean(key && seenClosed.has(key));
    if (key && !seenClosed.has(key)) seenClosed.add(key);
    const hours = computeEntryHours(clockIn, clockOut, breakMinutes);
    const isIncomplete = !clockOut || hours === null;
    return {
      id: row.id,
      user_id: row.user_id,
      clock_in: clockIn,
      clock_out: clockOut,
      break_minutes: breakMinutes,
      notes: row.notes,
      work_date: row.work_date,
      created_at: isoString(row.created_at),
      hours: isCompleteHours(hours) ? hours : null,
      is_incomplete: isIncomplete,
      is_duplicate: isDuplicate,
      counted: !isIncomplete && !isDuplicate && isCompleteHours(hours),
      location_id: row.location_id,
      location_name: row.location_name,
    };
  });

  const days: WeeklyDay[] = weekDays(weekStart).map((day) => {
    const dayEntries = entries.filter((entry) => entry.work_date === day.date);
    const total = dayEntries.filter((entry) => entry.counted).reduce((sum, entry) => sum + (entry.hours ?? 0), 0);
    return {
      date: day.date,
      weekday: day.weekday,
      short_label: day.shortLabel,
      entries: dayEntries,
      total_hours: round2(total),
      has_incomplete: dayEntries.some((entry) => entry.is_incomplete),
      has_duplicates: dayEntries.some((entry) => entry.is_duplicate),
    };
  });

  const totalHours = round2(entries.filter((entry) => entry.counted).reduce((sum, entry) => sum + (entry.hours ?? 0), 0));
  const daysWorked = days.filter((day) => day.entries.some((entry) => entry.counted)).length;
  const incompleteCount = entries.filter((entry) => entry.is_incomplete).length;
  const duplicateCount = entries.filter((entry) => entry.is_duplicate).length;

  let expenseAttachments: Array<{
    id: string;
    entity_id: string;
    original_filename: string;
    mime_type: string;
    file_size: number | string;
    created_at: unknown;
    uploaded_by_name: string | null;
  }> = [];
  if (expenseRows.length > 0) {
    expenseAttachments = await query(
      `SELECT a.id, a.entity_id, a.original_filename, a.mime_type, a.file_size, a.created_at,
              u.name AS uploaded_by_name
         FROM attachments a
         LEFT JOIN users u ON u.id = a.uploaded_by
        WHERE a.entity_type = 'expense' AND a.entity_id = ANY($1::uuid[]) AND a.deleted_at IS NULL
        ORDER BY a.created_at ASC, a.id ASC`,
      [expenseRows.map((row) => row.id)],
    );
  }
  const receiptsByExpense = new Map<string, WeeklyReceiptMeta[]>();
  for (const attachment of expenseAttachments) {
    const list = receiptsByExpense.get(attachment.entity_id) ?? [];
    list.push({
      id: attachment.id,
      original_filename: attachment.original_filename,
      mime_type: attachment.mime_type,
      file_size: Number(attachment.file_size) || 0,
      created_at: isoString(attachment.created_at),
      uploaded_by_name: attachment.uploaded_by_name,
    });
    receiptsByExpense.set(attachment.entity_id, list);
  }

  let invalidExpenseCount = 0;
  const expenseItems: WeeklyExpenseItem[] = expenseRows.map((row) => {
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 99_999_999) invalidExpenseCount += 1;
    const receipts = receiptsByExpense.get(row.id) ?? [];
    return {
      id: row.id,
      expense_date: row.expense_date,
      description: row.description,
      category: row.category,
      category_label: EXPENSE_CATEGORIES.label(row.category),
      amount: Number.isFinite(amount) ? round2(amount) : 0,
      payment_method: row.payment_method,
      payment_method_label: PAYMENT_METHODS.label(row.payment_method),
      vehicle_id: row.vehicle_id,
      vin: row.vin,
      vehicle_label: row.vehicle_label,
      deal_number: row.deal_number,
      customer_name: row.customer_name,
      dealership_location_id: row.dealership_location_id,
      dealership_location: row.dealership_location,
      dealer_name: row.dealer_name,
      notes: row.notes,
      receipts,
      receipt_available: receipts.length > 0,
    };
  });
  const totalExpenses = round2(expenseItems.reduce((sum, item) => sum + item.amount, 0));

  const errors: string[] = [];
  const warnings: string[] = [];
  if (incompleteCount > 0) {
    errors.push(
      `${incompleteCount} time ${incompleteCount === 1 ? "entry is" : "entries are"} missing a clock-out or has invalid times. Correct ${incompleteCount === 1 ? "it" : "them"} before submitting.`,
    );
  }
  if (entries.some((entry) => !entry.is_incomplete && entry.hours === null)) {
    errors.push("All shift hours must be calculated before submitting.");
  }
  if (invalidExpenseCount > 0) {
    errors.push("One or more expense amounts are invalid.");
  }
  if (activities.some((activity) => !activity.id || !activity.vin || !activity.current_status)) {
    errors.push("Title activity records are incomplete. Refresh and try again.");
  }
  if (duplicateCount > 0) {
    warnings.push(
      `${duplicateCount} duplicate time ${duplicateCount === 1 ? "entry was" : "entries were"} not counted toward hours.`,
    );
  }
  if (activities.length === 0) {
    warnings.push("No title activity was recorded for this week.");
  }

  const baseData: Omit<WeeklyReportData, "fingerprint" | "validation"> = {
    employee,
    week: { start: weekStart, end: weekEnd },
    timezone: tz,
    titles: {
      processed: counts.completed,
      counts,
      activities,
      completions,
    },
    timesheet: {
      days,
      entries,
      total_hours: totalHours,
      days_worked: daysWorked,
      incomplete_count: incompleteCount,
      duplicate_count: duplicateCount,
    },
    expenses: {
      items: expenseItems,
      total: totalExpenses,
      count: expenseItems.length,
      invalid_count: invalidExpenseCount,
    },
  };

  return {
    ...baseData,
    validation: {
      ready: errors.length === 0,
      errors,
      warnings,
    },
    fingerprint: fingerprintData(baseData),
  };
}

function isCompleteHours(value: number | null): value is number {
  return value !== null && Number.isFinite(value);
}

export async function getLatestRevision(
  userId: string,
  weekStart: string,
): Promise<WeeklyRevision | null> {
  if (!isUuid(userId) || !validDateString(weekStart)) return null;
  const rows = await query<RawRevision>(
    `SELECT * FROM weekly_report_revisions
      WHERE user_id = $1 AND week_start = $2
      ORDER BY version DESC
      LIMIT 1`,
    [userId, weekStart],
  );
  return rows[0] ? normalizeRevision(rows[0]) : null;
}

export async function listRevisionsForWeek(userId: string, weekStart: string): Promise<WeeklyRevision[]> {
  if (!isUuid(userId) || !validDateString(weekStart)) return [];
  const rows = await query<RawRevision>(
    `SELECT * FROM weekly_report_revisions
      WHERE user_id = $1 AND week_start = $2
      ORDER BY version DESC`,
    [userId, weekStart],
  );
  return rows.map(normalizeRevision);
}

export async function getRevision(revisionId: string): Promise<WeeklyRevision | null> {
  if (!isUuid(revisionId)) return null;
  const rows = await query<RawRevision>(
    "SELECT * FROM weekly_report_revisions WHERE id = $1 LIMIT 1",
    [revisionId],
  );
  return rows[0] ? normalizeRevision(rows[0]) : null;
}

export async function canAccessRevision(
  revision: WeeklyRevision,
  actor: { id: string; role: string },
): Promise<boolean> {
  return revision.user_id === actor.id || canSupervise(actor.role);
}

function countActivitiesForList(activities: WeeklyTitleActivity[], completed: number): WeeklyTitleCounts {
  const counts: WeeklyTitleCounts = {
    completed,
    titles_received: 0,
    dealer_handoffs: 0,
    bmv_submissions: 0,
    bmv_returns: 0,
    customer_transfers: 0,
    other: 0,
    total: activities.length,
  };
  for (const activity of activities) {
    switch (activity.transaction_type) {
      case "title_received":
        counts.titles_received += 1;
        break;
      case "dealer_handoff":
        counts.dealer_handoffs += 1;
        break;
      case "bmv_submission":
        counts.bmv_submissions += 1;
        break;
      case "bmv_return":
        counts.bmv_returns += 1;
        break;
      case "customer_title_transfer":
        counts.customer_transfers += 1;
        break;
      default:
        counts.other += 1;
    }
  }
  return counts;
}

/**
 * Returns a location-scoped view of a stored weekly snapshot. New snapshots
 * carry location IDs on each row. Older snapshots without location metadata
 * remain available under All Locations and are not guessed into a location.
 */
export function filterWeeklyRevisionForLocation(
  revision: WeeklyRevision,
  scope: LocationScope,
): WeeklyRevision | null {
  if (scope.mode === "all") return revision;
  if (scope.mode === "none") return null;
  const data = revision.snapshot.data;
  const hasOwn = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

  const activities = (data.titles.activities ?? []).filter(
    (activity) => hasOwn(activity, "dealership_location_id") && locationScopeMatches(scope, activity.dealership_location_id ?? null),
  );
  const completions = (Array.isArray(data.titles.completions) ? data.titles.completions : []).filter((completion) =>
    locationScopeMatches(scope, completion.dealership_location_id ?? null),
  );
  const entries = (data.timesheet.entries ?? []).filter(
    (entry) => hasOwn(entry, "location_id") && locationScopeMatches(scope, entry.location_id ?? null),
  );
  const expenses = (data.expenses.items ?? []).filter(
    (expense) => hasOwn(expense, "dealership_location_id") && locationScopeMatches(scope, expense.dealership_location_id ?? null),
  );

  if (activities.length + completions.length + entries.length + expenses.length === 0) return null;

  const days: WeeklyDay[] = weekDays(data.week.start).map((day) => {
    const dayEntries = entries.filter((entry) => entry.work_date === day.date);
    const total = dayEntries.filter((entry) => entry.counted).reduce((sum, entry) => sum + (entry.hours ?? 0), 0);
    return {
      date: day.date,
      weekday: day.weekday,
      short_label: day.shortLabel,
      entries: dayEntries,
      total_hours: round2(total),
      has_incomplete: dayEntries.some((entry) => entry.is_incomplete),
      has_duplicates: dayEntries.some((entry) => entry.is_duplicate),
    };
  });
  const totalHours = round2(entries.filter((entry) => entry.counted).reduce((sum, entry) => sum + (entry.hours ?? 0), 0));
  const daysWorked = days.filter((day) => day.entries.some((entry) => entry.counted)).length;
  const totalExpenses = round2(expenses.reduce((sum, expense) => sum + expense.amount, 0));
  const invalidExpenseCount = expenses.filter(
    (expense) => !Number.isFinite(expense.amount) || expense.amount < 0 || expense.amount > 99_999_999,
  ).length;
  const counts = countActivitiesForList(activities, completions.length);
  const filteredData: WeeklyReportData = {
    ...data,
    titles: {
      processed: completions.length,
      counts,
      activities,
      completions,
    },
    timesheet: {
      days,
      entries,
      total_hours: totalHours,
      days_worked: daysWorked,
      incomplete_count: entries.filter((entry) => entry.is_incomplete).length,
      duplicate_count: entries.filter((entry) => entry.is_duplicate).length,
    },
    expenses: {
      items: expenses,
      total: totalExpenses,
      count: expenses.length,
      invalid_count: invalidExpenseCount,
    },
  };

  return {
    ...revision,
    titles_processed: completions.length,
    hours_worked: totalHours,
    total_expenses: totalExpenses,
    days_worked: daysWorked,
    snapshot: { ...revision.snapshot, data: filteredData },
  };
}

export async function listSubmittedRevisions(params: {
  viewerId: string;
  canViewAll: boolean;
  userId?: string;
  locationScope?: LocationScope;
}): Promise<WeeklyRevision[]> {
  const scope = params.locationScope ?? ({ mode: "all" } as LocationScope);
  const applyScope = (rows: RawRevision[]) =>
    rows
      .map(normalizeRevision)
      .map((revision) => filterWeeklyRevisionForLocation(revision, scope))
      .filter((revision): revision is WeeklyRevision => revision !== null);
  if (params.canViewAll) {
    if (params.userId && isUuid(params.userId)) {
      const filtered = await query<RawRevision>(
        `SELECT * FROM weekly_report_revisions
          WHERE user_id = $1
          ORDER BY submitted_at DESC, week_start DESC, version DESC
          LIMIT 500`,
        [params.userId],
      );
      return applyScope(filtered);
    }
    const all = await query<RawRevision>(
      "SELECT * FROM weekly_report_revisions ORDER BY submitted_at DESC, week_start DESC, version DESC LIMIT 500",
    );
    return applyScope(all);
  }
  const own = await query<RawRevision>(
    `SELECT * FROM weekly_report_revisions
      WHERE user_id = $1
      ORDER BY submitted_at DESC, week_start DESC, version DESC
      LIMIT 500`,
    [params.viewerId],
  );
  return applyScope(own);
}

export async function submitWeeklyReport(params: {
  userId: string;
  weekStart: string;
  actor: { id: string; name: string; email: string; role: string };
  correctionReason?: unknown;
}): Promise<{ revision: WeeklyRevision; updated: boolean }> {
  const { userId, weekStart, actor } = params;
  if (!isUuid(userId)) throw new ApiError(400, "Select a valid employee.");
  if (!validDateString(weekStart) || !isMonday(weekStart)) {
    throw new ApiError(400, "The selected week is not valid. Choose a Monday through Sunday week.");
  }
  if (actor.id !== userId && !canSupervise(actor.role)) {
    throw new ApiError(403, "You can only submit your own weekly report.");
  }
  await getWeeklyEmployee(userId);
  const reason = text(params.correctionReason);
  if (reason.length > 1000) {
    throw new ApiError(400, "Correction reason must be 1000 characters or fewer.", {
      correction_reason: "Correction reason must be 1000 characters or fewer.",
    });
  }

  const data = await buildWeeklyReport({ userId, weekStart });
  if (!data.validation.ready) {
    throw new ApiError(
      400,
      data.validation.errors[0] ?? "The weekly report is not ready to submit.",
      { validation: data.validation.errors.join(" | ") },
    );
  }

  const result = await withTransaction(async (client: PoolClient) => {
    const existing = await client.query<{
      id: string;
      current_version: number;
      status: string;
    }>(
      "SELECT id, current_version, status FROM weekly_reports WHERE user_id = $1 AND week_start = $2 FOR UPDATE",
      [userId, weekStart],
    );

    let reportId: string;
    let previousVersion = 0;
    if (existing.rows[0]) {
      reportId = existing.rows[0].id;
      const latest = await client.query<{ version: number }>(
        "SELECT version FROM weekly_report_revisions WHERE report_id = $1 ORDER BY version DESC LIMIT 1 FOR UPDATE",
        [reportId],
      );
      previousVersion = latest.rows[0]?.version ?? 0;
    } else {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO weekly_reports (user_id, week_start, week_end, status, current_version)
         VALUES ($1, $2, $3, 'draft', 0)
         RETURNING id`,
        [userId, weekStart, data.week.end],
      );
      reportId = inserted.rows[0].id;
    }

    const updated = previousVersion > 0;
    if (updated && !reason) {
      throw new ApiError(409, "Enter a reason to correct and resubmit this submitted report.", {
        correction_reason: "Enter a reason for this correction.",
      });
    }
    if (!updated && reason && existing.rows[0]?.status && existing.rows[0].status !== "draft") {
      // A report row without revisions is still a draft; reason is optional.
    }

    const version = previousVersion + 1;
    const status = updated ? "corrected_resubmitted" : "submitted";
    const submittedAt = new Date().toISOString();
    const snapshot: WeeklySnapshot = {
      version,
      status,
      status_label: WEEKLY_STATUS_LABELS[status] ?? status,
      submitted_at: submittedAt,
      submitted_by: actor.id,
      submitted_by_name: actor.name,
      correction_reason: reason || null,
      data,
    };

    const revisionInsert = await client.query<RawRevision>(
      `INSERT INTO weekly_report_revisions
         (report_id, version, status, week_start, week_end, user_id, employee_name,
          titles_processed, hours_worked, total_expenses, days_worked, snapshot,
          submitted_by, submitted_by_name, submitted_at, correction_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16)
       RETURNING *`,
      [
        reportId,
        version,
        status,
        data.week.start,
        data.week.end,
        userId,
        data.employee.name,
        data.titles.processed,
        data.timesheet.total_hours,
        data.expenses.total,
        data.timesheet.days_worked,
        JSON.stringify(snapshot),
        actor.id,
        actor.name,
        submittedAt,
        reason || null,
      ],
    );

    await client.query(
      "UPDATE weekly_reports SET status = $2, current_version = $3 WHERE id = $1",
      [reportId, status, version],
    );

    return { revision: normalizeRevision(revisionInsert.rows[0]), updated };
  });

  await recordAuditEvent({
    event_type: result.updated ? "weekly_report.corrected_resubmitted" : "weekly_report.submitted",
    actorId: actor.id,
    actorEmail: actor.email,
    targetUserId: userId,
    details: {
      revisionId: result.revision.id,
      weekStart,
      weekEnd: data.week.end,
      version: result.revision.version,
      titlesProcessed: result.revision.titles_processed,
      hoursWorked: result.revision.hours_worked,
      totalExpenses: result.revision.total_expenses,
      correctionReason: result.revision.correction_reason,
    },
  });

  return result;
}
