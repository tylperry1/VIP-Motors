import { query } from "@/lib/db";
import { formatLongDate } from "@/lib/format";
import { TITLE_EXCEPTION_TYPES } from "@/lib/constants";
import { addDays, currentWeekStart, mondayOf, weekEndFor } from "@/lib/weeks";
import { businessDateIso } from "@/lib/timezone";
import { emailDateTime, emailOrigin, employeeEmailData, sendTemplateEmail } from "./service";

function money(value: number): string {
  return `$${Number(value || 0).toFixed(2)}`;
}

async function recentlySent(templateKey: string, recipientEmail: string, hours: number, subjectContains?: string): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM email_template_deliveries
        WHERE template_key = $1
          AND recipient_email = $2
          AND status = 'sent'
          AND created_at > now() - ($3::int * interval '1 hour')
          AND ($4::text IS NULL OR subject ILIKE '%' || $4 || '%')
     ) AS exists`,
    [templateKey, recipientEmail, Math.max(1, Math.round(hours)), subjectContains || null],
  );
  return Boolean(rows[0]?.exists);
}

/** Sends missing-document reminders for open title exceptions that need documents. */
export async function sendMissingDocumentReminders(): Promise<{ queued: number }> {
  const rows = await query<{
    exception_id: string;
    exception_type: string;
    description: string;
    vehicle_id: string;
    year: number | string;
    make: string;
    model: string;
    vin: string;
    user_id: string;
    user_name: string;
    user_email: string;
  }>(
    `SELECT x.id AS exception_id, x.exception_type, x.description,
            v.id AS vehicle_id, v.year, v.make, v.model, v.vin,
            u.id AS user_id, u.name AS user_name, u.email AS user_email
       FROM title_exceptions x
       JOIN vehicles v ON v.id = x.vehicle_id AND v.deleted_at IS NULL
       LEFT JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
       JOIN users u ON u.id = COALESCE(x.assigned_employee_id, tr.assigned_employee_id)
      WHERE x.status = 'open'
        AND x.exception_type IN ('missing_original_title', 'missing_documentation', 'missing_customer_documentation')
        AND u.is_active = true
        AND COALESCE((SELECT np.follow_up_reminders FROM notification_preferences np WHERE np.user_id = u.id), true) = true
      ORDER BY x.opened_at ASC
      LIMIT 200`,
  );
  let queued = 0;
  for (const row of rows) {
    const vehicleLabel = `${row.year} ${row.make} ${row.model}`;
    if (await recentlySent("missing_documents", row.user_email, 20, vehicleLabel)) continue;
    const missingDocuments = `${TITLE_EXCEPTION_TYPES.label(row.exception_type)}: ${row.description}`;
    const dueDate = "As soon as possible";
    const nextAction = "Obtain the missing documents and upload them to the transaction.";
    const result = await sendTemplateEmail({
      key: "missing_documents",
      to: { email: row.user_email, name: row.user_name },
      origin: emailOrigin(),
      userId: row.user_id,
      data: employeeEmailData({
        recipientName: row.user_name,
        actionUrl: `${emailOrigin()}/vehicles/${row.vehicle_id}`,
        details: [
          { label: "Vehicle", value: vehicleLabel },
          { label: "VIN", value: row.vin },
          { label: "Missing documents", value: missingDocuments },
          { label: "Due date", value: dueDate },
          { label: "Next required action", value: nextAction },
        ],
        values: {
          year: String(row.year),
          make: row.make,
          model: row.model,
          vin: row.vin,
          missing_documents: missingDocuments,
          due_date: dueDate,
          next_action: nextAction,
        },
      }),
    });
    if (result.ok) queued += 1;
  }
  return { queued };
}

/** Sends upcoming-deadline and overdue follow-up emails for customer title transfers. */
export async function sendDeadlineReminderEmails(options: { daysAhead?: number } = {}): Promise<{ queued: number }> {
  const daysAhead = Math.max(0, Math.min(30, options.daysAhead ?? 3));
  const { listDeadlineRecords } = await import("@/lib/title-deadlines");
  const records = await listDeadlineRecords({});
  let queued = 0;
  for (const record of records) {
    if (record.isCompleted || record.daysRemaining === null) continue;
    if (record.daysRemaining > daysAhead) continue;
    if (!record.assigned_employee_id) continue;
    const users = await query<{ id: string; name: string; email: string }>(
      `SELECT u.id, u.name, u.email
         FROM users u
        WHERE u.id = $1 AND u.is_active = true
          AND COALESCE((SELECT np.deadline_reminders FROM notification_preferences np WHERE np.user_id = u.id), true) = true
        LIMIT 1`,
      [record.assigned_employee_id],
    );
    const user = users[0];
    if (!user) continue;
    const vehicleLabel = record.vehicle_label || `${record.vehicle_year} ${record.vehicle_make} ${record.vehicle_model}`;
    const overdue = record.daysRemaining < 0;
    const templateKey = overdue ? "overdue_follow_up" : "upcoming_deadline";
    if (await recentlySent(templateKey, user.email, 20, vehicleLabel)) continue;
    const deadlineDate = formatLongDate(record.target_completion_date);
    const titleStatus = record.priorityLabel || "Open";
    const nextAction = overdue
      ? "Contact the responsible office and record the next follow-up step."
      : "Review the title deadline and complete the required action before the deadline.";
    const values: Record<string, string> = {
      year: String(record.vehicle_year),
      make: record.vehicle_make,
      model: record.vehicle_model,
      vin: record.vin,
      deadline_date: deadlineDate,
      title_status: titleStatus,
      next_action: nextAction,
      ...(overdue
        ? { days_overdue: `${Math.abs(record.daysRemaining)} day${Math.abs(record.daysRemaining) === 1 ? "" : "s"}` }
        : { days_remaining: `${record.daysRemaining} day${record.daysRemaining === 1 ? "" : "s"}` }),
    };
    const result = await sendTemplateEmail({
      key: templateKey,
      to: { email: user.email, name: user.name },
      origin: emailOrigin(),
      userId: user.id,
      data: employeeEmailData({
        recipientName: user.name,
        actionUrl: `${emailOrigin()}/title-deadlines`,
        details: [
          { label: "Vehicle", value: vehicleLabel },
          { label: "VIN", value: record.vin },
          { label: "Deadline", value: deadlineDate },
          overdue
            ? { label: "Days overdue", value: values.days_overdue }
            : { label: "Days remaining", value: values.days_remaining },
          { label: "Current status", value: titleStatus },
          { label: "Next required action", value: nextAction },
        ],
        values,
      }),
    });
    if (result.ok) queued += 1;
  }
  return { queued };
}

/** Sends each employee their own weekly earnings summary for the selected week. */
export async function sendWeeklyEarningsSummaryEmails(
  options: { weekStart?: string } = {},
): Promise<{ queued: number; weekStart: string }> {
  const weekStart =
    options.weekStart && /^\d{4}-\d{2}-\d{2}$/.test(options.weekStart)
      ? mondayOf(options.weekStart)
      : addDays(currentWeekStart(), -7);
  const weekEnd = weekEndFor(weekStart);
  const rows = await query<{
    id: string;
    name: string;
    email: string;
    expected: string | number | null;
    received: string | number | null;
  }>(
    `SELECT u.id, u.name, u.email,
            COALESCE((SELECT SUM(e.amount + COALESCE(e.adjustment_total, 0))
                        FROM employee_title_earnings e
                       WHERE e.user_id = u.id AND e.week_start = $1::date AND e.status = 'active'), 0) AS expected,
            COALESCE((SELECT SUM(a.amount)
                        FROM payment_allocations a
                       WHERE a.user_id = u.id AND a.week_start = $1::date AND a.voided_at IS NULL), 0) AS received
       FROM users u
      WHERE u.is_active = true
        AND COALESCE((SELECT np.weekly_earnings_summary FROM notification_preferences np WHERE np.user_id = u.id), true) = true
      ORDER BY u.name ASC
      LIMIT 500`,
    [weekStart],
  );
  let queued = 0;
  for (const row of rows) {
    const totalEarnings = Number(row.expected ?? 0);
    const paymentsReceived = Number(row.received ?? 0);
    if (totalEarnings === 0 && paymentsReceived === 0) continue;
    if (await recentlySent("weekly_earnings_summary", row.email, 144)) continue;
    const outstanding = Math.max(0, Math.round((totalEarnings - paymentsReceived) * 100) / 100);
    const periodStart = formatLongDate(weekStart);
    const periodEnd = formatLongDate(weekEnd);
    const result = await sendTemplateEmail({
      key: "weekly_earnings_summary",
      to: { email: row.email, name: row.name },
      origin: emailOrigin(),
      userId: row.id,
      data: employeeEmailData({
        recipientName: row.name,
        actionUrl: `${emailOrigin()}/earnings`,
        details: [
          { label: "Payroll period", value: `${periodStart} – ${periodEnd}` },
          { label: "Total earnings", value: money(totalEarnings) },
          { label: "Payments received", value: money(paymentsReceived) },
          { label: "Outstanding balance", value: money(outstanding) },
        ],
        values: {
          period_start: periodStart,
          period_end: periodEnd,
          total_earnings: money(totalEarnings),
          payments_received: money(paymentsReceived),
          outstanding_balance: money(outstanding),
        },
      }),
    });
    if (result.ok) queued += 1;
  }
  return { queued, weekStart };
}

/** Internal administrative announcement sent to active employees who allow announcements. */
export async function sendAdministrativeAnnouncementEmail(
  actor: { id: string; name: string; email: string },
  input: { subject: string; message: string },
): Promise<{ queued: number }> {
  const subject = input.subject.trim().slice(0, 120);
  const message = input.message.trim().slice(0, 2000);
  if (!subject) throw new Error("Enter an announcement title.");
  if (!message) throw new Error("Enter an announcement message.");
  const rows = await query<{ id: string; name: string; email: string }>(
    `SELECT u.id, u.name, u.email
       FROM users u
      WHERE u.is_active = true
        AND COALESCE((SELECT np.announcements FROM notification_preferences np WHERE np.user_id = u.id), true) = true
      ORDER BY u.name ASC
      LIMIT 500`,
  );
  let queued = 0;
  for (const row of rows) {
    const result = await sendTemplateEmail({
      key: "administrative_announcement",
      to: { email: row.email, name: row.name },
      origin: emailOrigin(),
      actorId: actor.id,
      userId: row.id,
      data: employeeEmailData({
        recipientName: row.name,
        actionUrl: `${emailOrigin()}/dashboard`,
        values: {
          announcement_title: subject,
          announcement_message: message,
        },
      }),
    });
    if (result.ok) queued += 1;
  }
  return { queued };
}

export type ScheduledEmailJobResult = {
  missingDocuments: number;
  deadlineReminders: number;
  weeklySummaries: number;
  weeklyWeekStart?: string;
  healthChecks?: boolean;
  errors: string[];
};

/**
 * Runs the scheduled email jobs. Weekly summaries run only on Mondays for the
 * daily job, so the single daily cron can cover all recurring email.
 */
export async function runScheduledEmailJobs(options: {
  job?: "all" | "daily" | "deadlines" | "weekly";
  runHealthChecks?: boolean;
  weekStart?: string;
} = {}): Promise<ScheduledEmailJobResult> {
  const job = options.job ?? "daily";
  const today = businessDateIso();
  const result: ScheduledEmailJobResult = {
    missingDocuments: 0,
    deadlineReminders: 0,
    weeklySummaries: 0,
    errors: [],
  };
  const runDeadlines = job === "daily" || job === "deadlines" || job === "all";
  const runWeekly =
    job === "weekly" || job === "all" || (job === "daily" && new Date(`${today}T00:00:00.000Z`).getUTCDay() === 1);
  if (runDeadlines) {
    try {
      result.missingDocuments = (await sendMissingDocumentReminders()).queued;
    } catch (error) {
      result.errors.push(`missing_documents: ${error instanceof Error ? error.message : "failed"}`);
    }
    try {
      result.deadlineReminders = (await sendDeadlineReminderEmails({ daysAhead: 3 })).queued;
    } catch (error) {
      result.errors.push(`deadline_reminders: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  if (runWeekly) {
    try {
      const weekly = await sendWeeklyEarningsSummaryEmails({ weekStart: options.weekStart });
      result.weeklySummaries = weekly.queued;
      result.weeklyWeekStart = weekly.weekStart;
    } catch (error) {
      result.errors.push(`weekly_summaries: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  if (options.runHealthChecks) {
    try {
      const { runAllHealthChecks } = await import("@/lib/system-health");
      await runAllHealthChecks({ name: "Scheduled job" });
      result.healthChecks = true;
    } catch (error) {
      result.errors.push(`system_health: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  return result;
}
