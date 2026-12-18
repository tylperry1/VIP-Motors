import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  TITLE_STATUSES,
  TITLE_TRANSACTION_TYPES,
  TRANSFER_STATUSES,
} from "./constants";
import { query, withTransaction } from "./db";
import {
  computeWeeklyEarnings,
  resolveReviewFlagsForWeek,
  sanitizeWeeklyEarningsForTitleComp,
  type WeeklyEarningsData,
} from "./earnings";
import { getWeeklyReimbursementsPaid } from "./expense-workflow";
import { locationScopeClause, locationScopeMatches, type LocationScope } from "./location-filter";
import { canSupervise } from "./roles";
import { BUSINESS_TIMEZONE, businessDateIso } from "./timezone";
import { buildDeadlinePriority } from "./title-deadline-calc";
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
  bmv_location_id?: string | null;
  bmv_location_name?: string | null;
  bmv_location_city?: string | null;
  bmv_location_state?: string | null;
  bmv_location_street_address?: string | null;
  bmv_location_zip?: string | null;
  bmv_location_phone?: string | null;
};

export type WeeklyTitleDeadline = {
  transfer_id: string;
  customer_name: string | null;
  vehicle_id: string;
  vehicle_label: string;
  vin: string;
  deal_number: string | null;
  purchase_state: string | null;
  tag_expiration_date: string | null;
  tag_expiration_type: string | null;
  target_completion_date: string | null;
  days_remaining: number | null;
  priority: string;
  priority_label: string;
  payment_status: string;
  payment_status_label: string;
  title_status: string;
  title_status_label: string;
  dealership_location_id: string | null;
  dealership_location: string | null;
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
  business_purpose?: string | null;
  status?: string;
  employee_id?: string | null;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by_name?: string | null;
  rejection_reason?: string | null;
  reimbursed_amount?: number;
  outstanding_amount?: number;
  receipts: WeeklyReceiptMeta[];
  receipt_available: boolean;
};

export type WeeklyExpenseStatusSummary = {
  submitted_count: number;
  submitted_total: number;
  approved_count: number;
  approved_total: number;
  pending_count: number;
  pending_total: number;
  rejected_count: number;
  rejected_total: number;
  reimbursed_count: number;
  reimbursed_total: number;
};

export type WeeklyExpenseReimbursements = {
  paid: number;
  paid_count: number;
  outstanding_approved: number;
  outstanding_count: number;
};

export type WeeklyWorkSummary = {
  week_start: string;
  week_end: string;
  total_hours: number;
  regular_hours: number;
  overtime_hours: number;
  overtime_supported: boolean;
};

export type WeeklyTotals = {
  gross_employee_earnings: number;
  hourly_earnings: number;
  other_earnings: number;
  title_processing_earnings: number;
  approved_expense_reimbursements: number;
  payments_received: number;
  reimbursements_paid: number;
  outstanding_wages: number;
  outstanding_reimbursements: number;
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

export type WeeklyLocationBreakdown = {
  location_id: string | null;
  location_name: string;
  hours: number;
  shifts: number;
  entries: WeeklyTimeEntryItem[];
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
  titleDeadlines?: WeeklyTitleDeadline[];
  timesheet: {
    days: WeeklyDay[];
    entries: WeeklyTimeEntryItem[];
    by_location?: WeeklyLocationBreakdown[];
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
    status_breakdown?: WeeklyExpenseStatusSummary;
    reimbursements?: WeeklyExpenseReimbursements;
  };
  work_summary?: WeeklyWorkSummary;
  weekly_totals?: WeeklyTotals;
  earnings: WeeklyEarningsData;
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
    titleDeadlines: (input.titleDeadlines ?? []).map((deadline) => [
      deadline.transfer_id,
      deadline.target_completion_date,
      deadline.priority,
      deadline.title_status,
    ]),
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
  bmvLocationId?: string | null;
}): Promise<WeeklyReportData> {
  const { userId } = params;
  const weekStart = params.weekStart;
  const locationScope = params.locationScope ?? ({ mode: "all" } as LocationScope);
  const bmvLocationId = params.bmvLocationId && isUuid(params.bmvLocationId) ? params.bmvLocationId : null;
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
  let titleBmvClause = "";
  if (bmvLocationId) {
    titleBaseParams.push(bmvLocationId);
    titleBmvClause = `AND t.bmv_location_id = $${titleBaseParams.length}::uuid`;
  }
  // Work Summary "titles processed" counts BMV submissions during the week
  // (saved title activity), not later workflow completion.
  const completionBaseParams: unknown[] = [weekStart, weekEnd];
  const completionScope = locationScopeClause(
    "COALESCE(t.dealership_location_id, v.dealership_location_id)",
    locationScope,
    completionBaseParams.length + 1,
  );
  completionBaseParams.push(...completionScope.params);
  let completionBmvClause = "";
  if (bmvLocationId) {
    completionBaseParams.push(bmvLocationId);
    completionBmvClause = `AND t.bmv_location_id = $${completionBaseParams.length}::uuid`;
  }
  const entryBaseParams: unknown[] = [userId, weekStart, weekEnd];
  const entryScope = locationScopeClause("e.location_id", locationScope, entryBaseParams.length + 1);
  entryBaseParams.push(...entryScope.params);
  const expenseBaseParams: unknown[] = [userId, weekStart, weekEnd];
  const expenseScope = locationScopeClause(
    "COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)",
    locationScope,
    expenseBaseParams.length + 1,
  );
  expenseBaseParams.push(...expenseScope.params);

  const deadlineBaseParams: unknown[] = [userId, weekStart, weekEnd];
  const deadlineScope = locationScopeClause(
    "COALESCE(ct.dealership_location_id, v.dealership_location_id)",
    locationScope,
    4,
  );
  deadlineBaseParams.push(...deadlineScope.params);

  const [titleRows, completionRows, entryRows, deadlineRows, expenseRows] = await Promise.all([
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
      bmv_location_id: string | null;
      bmv_location_name: string | null;
      bmv_location_city: string | null;
      bmv_location_state: string | null;
      bmv_location_street_address: string | null;
      bmv_location_zip: string | null;
      bmv_location_phone: string | null;
    }>(
      `SELECT t.id, t.vehicle_id, v.vin,
              concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
              COALESCE(tr.deal_number, v.deal_number) AS deal_number,
              t.transaction_type, t.transaction_date, t.created_at,
              COALESCE(
                d.name,
                NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), ''),
                t.party_name,
                COALESCE(t.bmv_location_name_snapshot, b.name)
              ) AS party_name,
              t.party_type,
              tr.title_status AS current_status,
              COALESCE(t.dealership_location_id, v.dealership_location_id) AS dealership_location_id,
              COALESCE(vl.name, v.dealership_location) AS dealership_location,
              t.bmv_location_id,
              COALESCE(t.bmv_location_name_snapshot, b.name) AS bmv_location_name,
              COALESCE(t.bmv_location_city_snapshot, b.city) AS bmv_location_city,
              COALESCE(t.bmv_location_state_snapshot, b.state) AS bmv_location_state,
              COALESCE(t.bmv_location_street_address_snapshot, b.street_address) AS bmv_location_street_address,
              COALESCE(t.bmv_location_zip_snapshot, b.zip) AS bmv_location_zip,
              COALESCE(t.bmv_location_phone_snapshot, b.phone) AS bmv_location_phone
         FROM title_transactions t
         JOIN vehicles v ON v.id = t.vehicle_id
         JOIN title_records tr ON tr.vehicle_id = t.vehicle_id
         LEFT JOIN dealers d ON d.id = t.dealer_id
         LEFT JOIN customers c ON c.id = t.customer_id
         LEFT JOIN bmv_locations b ON b.id = t.bmv_location_id
         LEFT JOIN locations vl ON vl.id = COALESCE(t.dealership_location_id, v.dealership_location_id)
        WHERE t.transaction_date BETWEEN $1::date AND $2::date
          AND t.deleted_at IS NULL AND v.deleted_at IS NULL AND tr.deleted_at IS NULL
          AND ${titleScope.sql} ${titleBmvClause}
        ORDER BY t.transaction_date ASC, t.created_at ASC, t.id ASC`,
      titleBaseParams,
    ),
    query<{ vehicle_id: string; dealership_location_id: string | null }>(
      `SELECT DISTINCT t.vehicle_id, COALESCE(t.dealership_location_id, v.dealership_location_id) AS dealership_location_id
         FROM title_transactions t
         JOIN vehicles v ON v.id = t.vehicle_id AND v.deleted_at IS NULL
        WHERE t.transaction_type = 'bmv_submission'
          AND t.excluded_at IS NULL
          AND t.deleted_at IS NULL
          AND COALESCE(t.submission_date, t.transaction_date) BETWEEN $1::date AND $2::date
          AND ${completionScope.sql} ${completionBmvClause}
        ORDER BY t.vehicle_id ASC`,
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
              e.notes, e.created_at, e.location_id,
              COALESCE(e.location_name_snapshot, l.name) AS location_name,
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
      transfer_id: string;
      customer_name: string | null;
      vehicle_id: string;
      vehicle_label: string;
      vin: string;
      deal_number: string | null;
      purchase_state: string | null;
      tag_expiration_date: string | null;
      tag_expiration_type: string | null;
      latest_safe_completion_date: string | null;
      target_completion_date: string | null;
      payment_window_conflict: boolean;
      missing_tag_expiration: boolean;
      payment_status: string;
      amount_due: number;
      amount_received: number;
      customer_documents_missing: string | null;
      title_status: string;
      has_completion_record: boolean;
      dealership_location_id: string | null;
      dealership_location: string | null;
    }>(
      `SELECT ct.id AS transfer_id,
              COALESCE(NULLIF(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), ct.customer_name) AS customer_name,
              ct.vehicle_id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
              COALESCE(ct.deal_number, v.deal_number) AS deal_number,
              ct.purchase_state, ct.tag_expiration_date, ct.tag_expiration_type,
              ct.latest_safe_completion_date, ct.target_completion_date,
              ct.payment_window_conflict, ct.missing_tag_expiration,
              ct.payment_status, ct.amount_due::float AS amount_due, ct.amount_received::float AS amount_received,
              ct.customer_documents_missing, ct.status AS title_status,
              EXISTS (SELECT 1 FROM title_completion_records tc WHERE tc.transfer_id = ct.id) AS has_completion_record,
              COALESCE(ct.dealership_location_id, v.dealership_location_id) AS dealership_location_id,
              COALESCE(l.name, ct.dealership_location_name_snapshot, v.dealership_location) AS dealership_location
         FROM customer_transfers ct
         JOIN vehicles v ON v.id = ct.vehicle_id
         LEFT JOIN customers c ON c.id = ct.customer_id
         LEFT JOIN locations l ON l.id = COALESCE(ct.dealership_location_id, v.dealership_location_id)
        WHERE ct.deleted_at IS NULL AND v.deleted_at IS NULL
          AND (ct.deadline_initialized = true OR ct.purchase_state IS NOT NULL)
          AND (
            EXISTS (SELECT 1 FROM title_transactions t
                     WHERE t.customer_transfer_id = ct.id AND t.created_by = $1
                       AND t.transaction_date BETWEEN $2::date AND $3::date AND t.deleted_at IS NULL)
            OR (ct.created_by = $1 AND (ct.created_at AT TIME ZONE '${tz}')::date BETWEEN $2::date AND $3::date)
            OR EXISTS (SELECT 1 FROM title_completion_records tc2
                        WHERE tc2.transfer_id = ct.id AND tc2.created_by = $1
                          AND tc2.actual_completion_date BETWEEN $2::date AND $3::date)
          )
          AND ${deadlineScope.sql}
        ORDER BY ct.target_completion_date ASC NULLS FIRST, ct.created_at ASC`,
      deadlineBaseParams,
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
      business_purpose: string | null;
      status: string;
      employee_id: string | null;
      submitted_at: unknown;
      reviewed_at: unknown;
      reviewed_by_name: string | null;
      rejection_reason: string | null;
      reimbursed_amount: number;
      outstanding_amount: number;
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
              e.notes, e.business_purpose, e.status, e.employee_id,
              e.submitted_at, e.reviewed_at, e.reviewed_by_name, e.rejection_reason,
              COALESCE(paid.total, 0)::float AS reimbursed_amount,
              GREATEST(e.amount - COALESCE(paid.total, 0), 0)::float AS outstanding_amount
         FROM expenses e
         LEFT JOIN vehicles v ON v.id = e.vehicle_id
         LEFT JOIN dealers d ON d.id = e.dealer_id
         LEFT JOIN customers c ON c.id = COALESCE(e.customer_id, v.customer_id)
         LEFT JOIN locations vl ON vl.id = COALESCE(e.dealership_location_id, v.dealership_location_id, c.dealership_location_id)
         LEFT JOIN LATERAL (
           SELECT SUM(a.amount) AS total
             FROM expense_reimbursement_allocations a
             JOIN expense_reimbursements r ON r.id = a.reimbursement_id
            WHERE a.expense_id = e.id AND a.voided_at IS NULL AND r.voided_at IS NULL
         ) paid ON true
        WHERE e.deleted_at IS NULL
          AND (e.employee_id = $1::uuid OR e.employee_id IS NULL)
          AND (e.employee_id IS NULL OR e.status <> 'draft')
          AND e.expense_date BETWEEN $2::date AND $3::date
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
    bmv_location_id: row.bmv_location_id,
    bmv_location_name: row.bmv_location_name,
    bmv_location_city: row.bmv_location_city,
    bmv_location_state: row.bmv_location_state,
    bmv_location_street_address: row.bmv_location_street_address,
    bmv_location_zip: row.bmv_location_zip,
    bmv_location_phone: row.bmv_location_phone,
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
      business_purpose: row.business_purpose,
      status: row.status,
      employee_id: row.employee_id,
      submitted_at: isoString(row.submitted_at) || null,
      reviewed_at: isoString(row.reviewed_at) || null,
      reviewed_by_name: row.reviewed_by_name,
      rejection_reason: row.rejection_reason,
      reimbursed_amount: round2(Number(row.reimbursed_amount ?? 0)),
      outstanding_amount: round2(Number(row.outstanding_amount ?? 0)),
      receipts,
      receipt_available: receipts.length > 0,
    };
  });
  const totalExpenses = round2(expenseItems.reduce((sum, item) => sum + item.amount, 0));

  const deadlineSettingsRows = await query<{
    due_soon_days: number;
    urgent_days: number;
  }>("SELECT due_soon_days, urgent_days FROM title_deadline_settings WHERE id = 1 LIMIT 1");
  const deadlineSettings = {
    due_soon_days: Number(deadlineSettingsRows[0]?.due_soon_days ?? 7),
    urgent_days: Number(deadlineSettingsRows[0]?.urgent_days ?? 3),
  };
  const deadlineToday = businessDateIso();
  const titleDeadlines: WeeklyTitleDeadline[] = deadlineRows.map((row) => {
    const result = buildDeadlinePriority({
      status: row.title_status,
      hasCompletionRecord: Boolean(row.has_completion_record),
      tagExpirationDate: row.tag_expiration_date,
      latestSafeCompletionDate: row.latest_safe_completion_date,
      targetCompletionDate: row.target_completion_date,
      paymentWindowConflict: Boolean(row.payment_window_conflict),
      missingTagExpiration: Boolean(row.missing_tag_expiration),
      paymentStatus: row.payment_status,
      amountDue: row.amount_due,
      amountReceived: row.amount_received,
      customerDocumentsMissing: row.customer_documents_missing,
      settings: deadlineSettings,
      today: deadlineToday,
    });
    return {
      transfer_id: row.transfer_id,
      customer_name: row.customer_name,
      vehicle_id: row.vehicle_id,
      vehicle_label: row.vehicle_label,
      vin: row.vin,
      deal_number: row.deal_number,
      purchase_state: row.purchase_state,
      tag_expiration_date: row.tag_expiration_date,
      tag_expiration_type: row.tag_expiration_type,
      target_completion_date: row.target_completion_date,
      days_remaining: result.dateComputation.daysRemaining,
      priority: result.priority,
      priority_label: result.priorityLabel,
      payment_status: result.paymentStatus,
      payment_status_label: result.paymentStatusLabel,
      title_status: row.title_status,
      title_status_label: TRANSFER_STATUSES.label(row.title_status),
      dealership_location_id: row.dealership_location_id,
      dealership_location: row.dealership_location,
    };
  });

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

  const earnings = await computeWeeklyEarnings({
    userId,
    weekStart,
    locationScope,
  });
  for (const warning of earnings.warnings) warnings.push(warning);

  const ownExpenseItems = expenseItems.filter((item) => item.employee_id === userId);
  const expenseStatusBreakdown = summarizeWeeklyExpenseStatuses(ownExpenseItems);
  const weeklyReimbPaid = await getWeeklyReimbursementsPaid(userId, weekStart, weekEnd, locationScope);
  const outstandingOwn = ownExpenseItems.filter((item) => item.status === "approved");
  const outstandingApproved = round2(outstandingOwn.reduce((sum, item) => sum + (item.outstanding_amount ?? 0), 0));
  const expenseReimbursements: WeeklyExpenseReimbursements = {
    paid: weeklyReimbPaid.paid,
    paid_count: weeklyReimbPaid.count,
    outstanding_approved: outstandingApproved,
    outstanding_count: outstandingOwn.filter((item) => (item.outstanding_amount ?? 0) > 0.009).length,
  };
  const workSummary: WeeklyWorkSummary = {
    week_start: weekStart,
    week_end: weekEnd,
    total_hours: totalHours,
    regular_hours: totalHours,
    overtime_hours: 0,
    overtime_supported: false,
  };
  const weeklyTotals: WeeklyTotals = {
    gross_employee_earnings: earnings.total_expected,
    hourly_earnings: earnings.hourly_earnings,
    other_earnings: 0,
    title_processing_earnings: earnings.title_earnings,
    approved_expense_reimbursements: expenseStatusBreakdown.approved_total,
    payments_received: earnings.payments_received,
    reimbursements_paid: expenseReimbursements.paid,
    outstanding_wages: earnings.remaining_unpaid,
    outstanding_reimbursements: expenseReimbursements.outstanding_approved,
  };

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
    titleDeadlines,
    timesheet: {
      days,
      entries,
      by_location: buildLocationBreakdown(entries),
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
      status_breakdown: expenseStatusBreakdown,
      reimbursements: expenseReimbursements,
    },
    work_summary: workSummary,
    weekly_totals: weeklyTotals,
    earnings,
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

function summarizeWeeklyExpenseStatuses(items: WeeklyExpenseItem[]): WeeklyExpenseStatusSummary {
  const summary: WeeklyExpenseStatusSummary = {
    submitted_count: 0,
    submitted_total: 0,
    approved_count: 0,
    approved_total: 0,
    pending_count: 0,
    pending_total: 0,
    rejected_count: 0,
    rejected_total: 0,
    reimbursed_count: 0,
    reimbursed_total: 0,
  };
  for (const item of items) {
    const status = item.status ?? "approved";
    if (status === "draft") continue;
    summary.submitted_count += 1;
    summary.submitted_total = round2(summary.submitted_total + item.amount);
    if (status === "approved" || status === "reimbursed") {
      summary.approved_count += 1;
      summary.approved_total = round2(summary.approved_total + item.amount);
    }
    if (status === "submitted" || status === "pending_approval") {
      summary.pending_count += 1;
      summary.pending_total = round2(summary.pending_total + item.amount);
    }
    if (status === "rejected") {
      summary.rejected_count += 1;
      summary.rejected_total = round2(summary.rejected_total + item.amount);
    }
    if (status === "reimbursed") {
      summary.reimbursed_count += 1;
      summary.reimbursed_total = round2(summary.reimbursed_total + item.amount);
    }
  }
  return summary;
}

/** Removes title compensation from weekly report data for unauthorized viewers. */
export function sanitizeWeeklyReportForViewer(
  report: WeeklyReportData,
  canViewTitleCompensation: boolean,
): WeeklyReportData {
  if (canViewTitleCompensation) return report;
  const earnings = sanitizeWeeklyEarningsForTitleComp(report.earnings);
  const totals = report.weekly_totals
    ? {
        ...report.weekly_totals,
        gross_employee_earnings: earnings.total_expected,
        hourly_earnings: earnings.hourly_earnings,
        title_processing_earnings: 0,
        payments_received: earnings.payments_received,
        outstanding_wages: earnings.remaining_unpaid,
      }
    : undefined;
  return { ...report, earnings, weekly_totals: totals };
}

function isCompleteHours(value: number | null): value is number {
  return value !== null && Number.isFinite(value);
}

/** Groups counted time entries by dealership location without double counting. */
function buildLocationBreakdown(entries: WeeklyTimeEntryItem[]): WeeklyLocationBreakdown[] {
  const map = new Map<string, WeeklyLocationBreakdown>();
  for (const entry of entries) {
    const key = entry.location_id ?? "unassigned";
    const found = map.get(key);
    if (found) {
      found.entries.push(entry);
      if (entry.counted) {
        found.hours = round2(found.hours + (entry.hours ?? 0));
        found.shifts += 1;
      }
    } else {
      map.set(key, {
        location_id: entry.location_id ?? null,
        location_name: entry.location_name || "Unassigned",
        hours: entry.counted ? round2(entry.hours ?? 0) : 0,
        shifts: entry.counted ? 1 : 0,
        entries: [entry],
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.location_name.localeCompare(b.location_name));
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
  if (revision.user_id === actor.id) return true;
  const { loadAccessContext, accessHas } = await import("./access");
  const access = await loadAccessContext({ id: actor.id, role: actor.role as never });
  return accessHas(access, "weekly_summary:approve") || accessHas(access, "weekly_summary:manage") || accessHas(access, "timesheets:approve");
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
  const titleDeadlines = (data.titleDeadlines ?? []).filter(
    (deadline) =>
      hasOwn(deadline, "dealership_location_id") && locationScopeMatches(scope, deadline.dealership_location_id ?? null),
  );

  if (activities.length + completions.length + entries.length + expenses.length + titleDeadlines.length === 0) return null;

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
  const ownFilteredExpenses = expenses.filter(
    (expense) => expense.employee_id === undefined || expense.employee_id === data.employee.id,
  );
  const filteredBreakdown = summarizeWeeklyExpenseStatuses(ownFilteredExpenses);
  const filteredOutstanding = round2(
    ownFilteredExpenses
      .filter((expense) => (expense.status ?? "approved") === "approved")
      .reduce((sum, expense) => sum + (expense.outstanding_amount ?? 0), 0),
  );
  const filteredReimbursements = data.expenses.reimbursements
    ? {
        ...data.expenses.reimbursements,
        outstanding_approved: filteredOutstanding,
        outstanding_count: ownFilteredExpenses.filter(
          (expense) => (expense.status ?? "approved") === "approved" && (expense.outstanding_amount ?? 0) > 0.009,
        ).length,
      }
    : undefined;
  const filteredTotals = data.weekly_totals
    ? {
        ...data.weekly_totals,
        approved_expense_reimbursements: filteredBreakdown.approved_total,
        outstanding_reimbursements: filteredOutstanding,
      }
    : undefined;
  const filteredData: WeeklyReportData = {
    ...data,
    titles: {
      processed: completions.length,
      counts,
      activities,
      completions,
    },
    titleDeadlines,
    timesheet: {
      days,
      entries,
      by_location: buildLocationBreakdown(entries),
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
      status_breakdown: filteredBreakdown,
      reimbursements: filteredReimbursements,
    },
    weekly_totals: filteredTotals,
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

/**
 * Returns a BMV-office view of a stored weekly snapshot. Only title activities
 * linked to the selected office are kept; hours, expenses, earnings and
 * completed-title counts stay unchanged. Older snapshots without BMV office
 * metadata remain available under All BMV offices.
 */
export function filterWeeklyRevisionForBmvLocation(
  revision: WeeklyRevision,
  bmvLocationId: string | null | undefined,
): WeeklyRevision | null {
  if (!bmvLocationId || !isUuid(bmvLocationId)) return revision;
  const data = revision.snapshot.data;
  const activities = (data.titles.activities ?? []).filter(
    (activity) =>
      Object.prototype.hasOwnProperty.call(activity, "bmv_location_id") &&
      activity.bmv_location_id === bmvLocationId,
  );
  if (activities.length === 0) return null;
  const counts = countActivitiesForList(activities, data.titles.processed ?? 0);
  return {
    ...revision,
    snapshot: {
      ...revision.snapshot,
      data: {
        ...data,
        titles: {
          ...data.titles,
          counts,
          activities,
        },
      },
    },
  };
}

export async function listSubmittedRevisions(params: {
  viewerId: string;
  canViewAll: boolean;
  userId?: string;
  locationScope?: LocationScope;
  bmvLocationId?: string | null;
}): Promise<WeeklyRevision[]> {
  const scope = params.locationScope ?? ({ mode: "all" } as LocationScope);
  const bmvLocationId = params.bmvLocationId && isUuid(params.bmvLocationId) ? params.bmvLocationId : null;
  const applyScope = (rows: RawRevision[]) =>
    rows
      .map(normalizeRevision)
      .map((revision) => filterWeeklyRevisionForLocation(revision, scope))
      .filter((revision): revision is WeeklyRevision => revision !== null)
      .map((revision) => filterWeeklyRevisionForBmvLocation(revision, bmvLocationId))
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
  if (actor.id !== userId) {
    const { loadAccessContext, accessHas } = await import("./access");
    const access = await loadAccessContext({ id: actor.id, role: actor.role as never });
    if (!accessHas(access, "weekly_summary:approve") && !accessHas(access, "timesheets:approve")) {
      throw new ApiError(403, "You can only submit your own weekly report.");
    }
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

    const revision = normalizeRevision(revisionInsert.rows[0]);
    const earnings = data.earnings;
    await client.query(
      `INSERT INTO weekly_earnings_snapshots
         (user_id, week_start, week_end, revision_id, hourly_wage, pay_per_title,
          total_hours, hourly_earnings, completed_titles, title_earnings, total_expected,
          payments_received, remaining_unpaid, payment_status, rates_used, calculation_details,
          customer_submissions, auction_submissions, dealer_transfer_submissions,
          duplicate_submissions, other_submissions, title_adjustments)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,
               $17,$18,$19,$20,$21,$22)
       ON CONFLICT (revision_id) DO NOTHING`,
      [
        userId,
        data.week.start,
        data.week.end,
        revision.id,
        earnings.hourly_wage,
        earnings.pay_per_title,
        earnings.total_hours,
        earnings.hourly_earnings,
        earnings.completed_titles,
        earnings.title_earnings,
        earnings.total_expected,
        earnings.payments_received,
        earnings.remaining_unpaid,
        earnings.payment_status,
        JSON.stringify(earnings.rates_used),
        JSON.stringify({
          has_multiple_rates: earnings.has_multiple_rates,
          warnings: earnings.warnings,
          rates_used: earnings.rates_used,
          titles: earnings.titles,
          excluded_titles: earnings.excluded_titles,
          hourly_entries: earnings.hourly_entries,
          payments: earnings.payments,
          category_counts: {
            customer_submissions: earnings.customer_submissions,
            auction_submissions: earnings.auction_submissions,
            dealer_transfer_submissions: earnings.dealer_transfer_submissions,
            duplicate_submissions: earnings.duplicate_submissions,
            other_submissions: earnings.other_submissions,
            adjusted_titles: earnings.adjusted_titles,
          },
          title_adjustments: earnings.title_adjustments,
        }),
        earnings.customer_submissions ?? 0,
        earnings.auction_submissions ?? 0,
        earnings.dealer_transfer_submissions ?? 0,
        earnings.duplicate_submissions ?? 0,
        earnings.other_submissions ?? 0,
        earnings.title_adjustments ?? 0,
      ],
    );
    const resolvedFlags = await resolveReviewFlagsForWeek(client, {
      userId,
      weekStart,
      actorId: actor.id,
      note: updated
        ? `Resolved by corrected/resubmitted weekly report version ${version}.`
        : `Resolved by submitted weekly report version ${version}.`,
    });

    return { revision, updated, resolvedFlags };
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
      earningsExpected: data.earnings.total_expected,
      earningsReceived: data.earnings.payments_received,
      earningsStatus: data.earnings.payment_status,
      reviewFlagsResolved: result.resolvedFlags,
    },
  });

  return result;
}
