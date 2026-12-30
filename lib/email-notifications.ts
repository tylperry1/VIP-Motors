import { query } from "./db";
import { appOriginFallback, queueEmail, queueNotification } from "./email";
import { businessDateIso } from "./timezone";
import { addDays, currentWeekStart, mondayOf, weekEndFor } from "./weeks";

/*
 * Internal VIP Motors notification triggers.
 * Every function sends only to active internal users, runs after the primary
 * database work commits, and never throws into the calling workflow.
 */

type UserContact = { id: string; name: string; email: string };

async function activeUser(userId: string | null | undefined): Promise<UserContact | null> {
  if (!userId) return null;
  const rows = await query<UserContact>(
    "SELECT id, name, email FROM users WHERE id = $1 AND is_active = true LIMIT 1",
    [userId],
  );
  return rows[0] ?? null;
}

/** Account-state notices must still reach the account after deactivation. */
async function anyUser(userId: string | null | undefined): Promise<UserContact | null> {
  if (!userId) return null;
  const rows = await query<UserContact>(
    "SELECT id, name, email FROM users WHERE id = $1 LIMIT 1",
    [userId],
  );
  return rows[0] ?? null;
}

async function vehicleInfo(vehicleId: string): Promise<{ label: string; vin: string } | null> {
  const rows = await query<{ label: string; vin: string }>(
    "SELECT NULLIF(trim(concat_ws(' ', year, make, model)), '') AS label, vin FROM vehicles WHERE id = $1 LIMIT 1",
    [vehicleId],
  );
  if (!rows[0]) return null;
  return { label: rows[0].label || "Vehicle", vin: rows[0].vin };
}

async function assignedEmployeeForVehicle(vehicleId: string): Promise<string | null> {
  const rows = await query<{ assigned_employee_id: string | null }>(
    "SELECT assigned_employee_id FROM title_records WHERE vehicle_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1",
    [vehicleId],
  );
  return rows[0]?.assigned_employee_id ?? null;
}

function maskedVin(vin: string | null | undefined): string {
  return vin ? `••••${vin.slice(-4)}` : "—";
}

function money(value: number): string {
  return `$${Number(value || 0).toFixed(2)}`;
}

export async function notifyTitleAssigned(input: {
  vehicleId: string;
  employeeId: string;
  actorId?: string | null;
  reassigned?: boolean;
  status?: string | null;
  nextAction?: string | null;
}): Promise<void> {
  if (input.actorId && input.actorId === input.employeeId) return;
  const [user, vehicle] = await Promise.all([activeUser(input.employeeId), vehicleInfo(input.vehicleId)]);
  if (!user || !vehicle) return;
  await queueNotification({
    type: input.reassigned ? "title_assignment_changed" : "title_assigned",
    to: user.email,
    toName: user.name,
    userId: user.id,
    variables: {
      name: user.name,
      vehicle: vehicle.label,
      vin: maskedVin(vehicle.vin),
      status: input.status ?? "Updated",
      next_action: input.nextAction ?? "Review the title record",
      assigned_employee: user.name,
      action_url: `${appOriginFallback()}/vehicles/${input.vehicleId}`,
    },
    idempotencyKey: `title-assigned:${input.vehicleId}:${input.employeeId}:${input.reassigned ? "reassigned" : "assigned"}:${input.status ?? ""}`,
    notificationCategory: "title_assignments",
  });
}

export async function notifyBmvSubmissionRecorded(input: {
  vehicleId: string;
  transactionId: string;
  employeeId?: string | null;
  bmvLocation?: string | null;
  submissionDate?: string | null;
  actorId?: string | null;
}): Promise<void> {
  const employeeId = input.employeeId ?? (await assignedEmployeeForVehicle(input.vehicleId));
  if (!employeeId || (input.actorId && input.actorId === employeeId)) return;
  const [user, vehicle] = await Promise.all([activeUser(employeeId), vehicleInfo(input.vehicleId)]);
  if (!user || !vehicle) return;
  await queueNotification({
    type: "bmv_submission_recorded",
    to: user.email,
    toName: user.name,
    userId: user.id,
    variables: {
      name: user.name,
      vehicle: vehicle.label,
      vin: maskedVin(vehicle.vin),
      bmv_location: input.bmvLocation || "BMV",
      submission_date: input.submissionDate || businessDateIso(),
      action_url: `${appOriginFallback()}/vehicles/${input.vehicleId}`,
    },
    idempotencyKey: `bmv-submission:${input.transactionId}:${employeeId}`,
    notificationCategory: "title_assignments",
  });
}

export async function notifyBmvRejection(input: {
  vehicleId: string;
  submissionId: string;
  reason: string;
  employeeId?: string | null;
  actorId?: string | null;
}): Promise<void> {
  const employeeId = input.employeeId ?? (await assignedEmployeeForVehicle(input.vehicleId));
  if (!employeeId || (input.actorId && input.actorId === employeeId)) return;
  const [user, vehicle] = await Promise.all([activeUser(employeeId), vehicleInfo(input.vehicleId)]);
  if (!user || !vehicle) return;
  await queueNotification({
    type: "bmv_rejection",
    to: user.email,
    toName: user.name,
    userId: user.id,
    variables: {
      name: user.name,
      vehicle: vehicle.label,
      vin: maskedVin(vehicle.vin),
      reason: input.reason.slice(0, 500),
      action_url: `${appOriginFallback()}/vehicles/${input.vehicleId}`,
    },
    idempotencyKey: `bmv-rejection:${input.submissionId}:${input.reason.slice(0, 60)}`,
    notificationCategory: "title_assignments",
  });
}

export async function notifyPaymentRecorded(input: {
  userId: string;
  paymentId: string;
  amount: number;
  paymentDate: string;
  reference?: string | null;
}): Promise<void> {
  const user = await activeUser(input.userId);
  if (!user) return;
  await queueNotification({
    type: "payment_recorded",
    to: user.email,
    toName: user.name,
    userId: user.id,
    variables: {
      name: user.name,
      amount: money(Number(input.amount)),
      payment_date: input.paymentDate,
      reference: input.reference || "—",
      action_url: `${appOriginFallback()}/earnings`,
    },
    idempotencyKey: `payment-recorded:${input.paymentId}`,
    notificationCategory: "announcements",
  });
}

export async function notifyOutstandingException(input: {
  vehicleId: string;
  exceptionId: string;
  description: string;
  priority: string;
  employeeId?: string | null;
  actorId?: string | null;
}): Promise<void> {
  const employeeId = input.employeeId ?? (await assignedEmployeeForVehicle(input.vehicleId));
  if (!employeeId || (input.actorId && input.actorId === employeeId)) return;
  const [user, vehicle] = await Promise.all([activeUser(employeeId), vehicleInfo(input.vehicleId)]);
  if (!user || !vehicle) return;
  await queueNotification({
    type: "outstanding_exception",
    to: user.email,
    toName: user.name,
    userId: user.id,
    variables: {
      name: user.name,
      vehicle: vehicle.label,
      vin: maskedVin(vehicle.vin),
      description: input.description.slice(0, 1000),
      priority: input.priority,
      action_url: `${appOriginFallback()}/vehicles/${input.vehicleId}`,
    },
    idempotencyKey: `exception:${input.exceptionId}:${employeeId}`,
    notificationCategory: "title_assignments",
  });
}

export async function notifyMissingDocument(input: {
  vehicleId: string;
  exceptionId: string;
  document: string;
  description: string;
  employeeId?: string | null;
  actorId?: string | null;
}): Promise<void> {
  const employeeId = input.employeeId ?? (await assignedEmployeeForVehicle(input.vehicleId));
  if (!employeeId || (input.actorId && input.actorId === employeeId)) return;
  const [user, vehicle] = await Promise.all([activeUser(employeeId), vehicleInfo(input.vehicleId)]);
  if (!user || !vehicle) return;
  await queueNotification({
    type: "missing_document",
    to: user.email,
    toName: user.name,
    userId: user.id,
    variables: {
      name: user.name,
      vehicle: vehicle.label,
      vin: maskedVin(vehicle.vin),
      document: input.document.slice(0, 200),
      description: input.description.slice(0, 1000),
      action_url: `${appOriginFallback()}/vehicles/${input.vehicleId}`,
    },
    idempotencyKey: `missing-document:${input.exceptionId}:${employeeId}`,
    notificationCategory: "title_assignments",
  });
}

export async function notifyTitleReturned(input: {
  vehicleId: string;
  actorId?: string | null;
  status?: string | null;
  nextAction?: string | null;
}): Promise<void> {
  const employeeId = await assignedEmployeeForVehicle(input.vehicleId);
  if (!employeeId || (input.actorId && input.actorId === employeeId)) return;
  const [user, vehicle] = await Promise.all([activeUser(employeeId), vehicleInfo(input.vehicleId)]);
  if (!user || !vehicle) return;
  await queueNotification({
    type: "title_returned",
    to: user.email,
    toName: user.name,
    userId: user.id,
    variables: {
      name: user.name,
      vehicle: vehicle.label,
      vin: maskedVin(vehicle.vin),
      status: input.status ?? "Title returned",
      next_action: input.nextAction ?? "Review the title record",
      action_url: `${appOriginFallback()}/vehicles/${input.vehicleId}`,
    },
    idempotencyKey: `title-returned:${input.vehicleId}:${businessDateIso()}`,
    notificationCategory: "title_assignments",
  });
}

async function usersWithPermission(
  module: string,
  action: string,
  locationId: string | null | undefined,
  excludeIds: string[] = [],
): Promise<UserContact[]> {
  const rows = await query<UserContact>(
    `SELECT DISTINCT u.id, u.name, u.email
       FROM users u
       JOIN roles r ON r.key = COALESCE(NULLIF(u.role_key, ''), u.role)
       JOIN role_permissions rp ON rp.role_id = r.id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE u.is_active = true
        AND p.module = $1 AND p.action = $2
        AND ($3::uuid IS NULL OR u.role = 'master_admin' OR u.all_locations = true
             OR EXISTS (SELECT 1 FROM user_locations ul WHERE ul.user_id = u.id AND ul.location_id = $3::uuid))
      ORDER BY u.name ASC`,
    [module, action, locationId ?? null],
  );
  return rows.filter((row) => !excludeIds.includes(row.id));
}

/** Notifies approvers when an employee submits an expense (with or without a receipt). */
export async function notifyExpenseReviewRequired(expenseId: string, actorId?: string | null): Promise<void> {
  const rows = await query<{
    id: string;
    description: string;
    amount: string;
    dealership_location_id: string | null;
    dealership_location: string | null;
    employee_name: string | null;
    receipt_count: number;
  }>(
    `SELECT e.id, e.description, e.amount::text, e.dealership_location_id,
            l.name AS dealership_location,
            COALESCE(u.name, 'Employee') AS employee_name,
            (SELECT COUNT(*)::int FROM attachments a
              WHERE a.entity_type = 'expense' AND a.entity_id = e.id AND a.deleted_at IS NULL) AS receipt_count
       FROM expenses e
       LEFT JOIN locations l ON l.id = e.dealership_location_id
       LEFT JOIN users u ON u.id = COALESCE(e.employee_id, e.created_by)
      WHERE e.id = $1 AND e.deleted_at IS NULL LIMIT 1`,
    [expenseId],
  );
  const expense = rows[0];
  if (!expense) return;
  const recipients = await usersWithPermission("expenses", "approve", expense.dealership_location_id, actorId ? [actorId] : []);
  for (const recipient of recipients) {
    await queueNotification({
      type: "expense_review_required",
      to: recipient.email,
      toName: recipient.name,
      userId: recipient.id,
      variables: {
        name: recipient.name,
        employee: expense.employee_name || "Employee",
        description: expense.description,
        amount: money(Number(expense.amount)),
        dealership: expense.dealership_location || "Unassigned dealership",
        receipt_status: expense.receipt_count > 0 ? `${expense.receipt_count} receipt${expense.receipt_count === 1 ? "" : "s"} attached` : "Check attached receipts and supporting documents",
        action_url: `${appOriginFallback()}/expenses/${expense.id}`,
      },
      idempotencyKey: `expense-review:${expense.id}:${recipient.id}`,
      notificationCategory: "announcements",
    });
  }
}

export type ChargeOffNotice = {
  chargeOffId: string;
  customerId: string;
  chargeOffNumber: string;
  customerName: string;
  vehicleLabel: string;
  vin: string | null;
  amount: number | string;
  dealership: string | null;
  assignedEmployeeName?: string | null;
  actionUrl?: string;
};

/** Sends the repossession review task notice to the assigned employee. */
export async function notifyRepossessionReview(input: ChargeOffNotice & { assigneeId: string; actorId?: string | null; key?: string }): Promise<void> {
  if (input.actorId && input.actorId === input.assigneeId) return;
  const user = await activeUser(input.assigneeId);
  if (!user) return;
  const actionUrl = input.actionUrl ?? `${appOriginFallback()}/customers/${input.customerId}?tab=account#charge-off-${input.chargeOffId}`;
  await queueNotification({
    type: "repossession_review_required",
    to: user.email,
    toName: user.name,
    userId: user.id,
    variables: {
      name: user.name,
      customer: input.customerName,
      vehicle: input.vehicleLabel,
      vin: maskedVin(input.vin),
      charge_off: input.chargeOffNumber,
      amount: money(Number(input.amount)),
      dealership: input.dealership || "Unassigned dealership",
      next_action: "Review the charge-off record and documents. Repossession approval is required before recovery.",
      action_url: actionUrl,
    },
    idempotencyKey: `repossession-review:${input.chargeOffId}:${input.assigneeId}:${input.key ?? "assigned"}`,
    notificationCategory: "title_assignments",
  });
}

/** Sends the approval request to administrators who hold titles:approve. */
export async function notifyRepossessionApprovalRequired(input: ChargeOffNotice & { locationId?: string | null; actorId?: string | null; key?: string }): Promise<void> {
  const recipients = await usersWithPermission("titles", "approve", input.locationId, input.actorId ? [input.actorId] : []);
  const actionUrl = input.actionUrl ?? `${appOriginFallback()}/customers/${input.customerId}?tab=account#charge-off-${input.chargeOffId}`;
  for (const recipient of recipients) {
    await queueNotification({
      type: "repossession_approval_required",
      to: recipient.email,
      toName: recipient.name,
      userId: recipient.id,
      variables: {
        name: recipient.name,
        customer: input.customerName,
        vehicle: input.vehicleLabel,
        vin: maskedVin(input.vin),
        charge_off: input.chargeOffNumber,
        amount: money(Number(input.amount)),
        dealership: input.dealership || "Unassigned dealership",
        assigned_employee: input.assignedEmployeeName || "Unassigned",
        action_url: actionUrl,
      },
      idempotencyKey: `repossession-approval:${input.chargeOffId}:${recipient.id}:${input.key ?? "requested"}`,
      notificationCategory: "title_assignments",
    });
  }
}

/** Notifies the office creator/assignee when a charge-off workflow status changes. */
export async function notifyChargeOffStatusUpdated(input: ChargeOffNotice & { statusKey: string; statusLabel: string; update: string; recipientIds: Array<string | null | undefined>; actorId?: string | null }): Promise<void> {
  const unique = Array.from(new Set(input.recipientIds.filter((id): id is string => Boolean(id))));
  const actionUrl = input.actionUrl ?? `${appOriginFallback()}/customers/${input.customerId}?tab=account#charge-off-${input.chargeOffId}`;
  for (const recipientId of unique) {
    if (input.actorId && input.actorId === recipientId) continue;
    const user = await activeUser(recipientId);
    if (!user) continue;
    await queueNotification({
      type: "charge_off_status_updated",
      to: user.email,
      toName: user.name,
      userId: user.id,
      variables: {
        name: user.name,
        charge_off: input.chargeOffNumber,
        customer: input.customerName,
        vehicle: input.vehicleLabel,
        status: input.statusLabel,
        update: input.update.slice(0, 500),
        dealership: input.dealership || "Unassigned dealership",
        action_url: actionUrl,
      },
      idempotencyKey: `charge-off-status:${input.chargeOffId}:${input.statusKey}:${recipientId}`,
      notificationCategory: "announcements",
    });
  }
}

/** Critical account state notices bypass notification preferences. */
export async function notifyAccountStatus(input: {
  userId: string;
  active: boolean;
  actorId?: string | null;
}): Promise<void> {
  if (input.actorId && input.actorId === input.userId) return;
  const user = await anyUser(input.userId);
  if (!user) return;
  const hourKey = new Date().toISOString().slice(0, 13);
  await queueEmail({
    type: input.active ? "account_activation" : "account_deactivated",
    to: user.email,
    toName: user.name,
    userId: user.id,
    variables: {
      name: user.name,
      action_url: `${appOriginFallback()}/login`,
    },
    idempotencyKey: `account-status:${input.userId}:${input.active ? "active" : "inactive"}:${hourKey}`,
    critical: true,
    attemptNow: true,
  }).catch(() => ({ id: null, status: "failed", duplicate: false }));
}

/** Queues deadline reminders for open title deadlines due within the window. */
export async function sendDeadlineReminders(options: { daysAhead?: number } = {}): Promise<{ queued: number }> {
  const daysAhead = Math.max(0, Math.min(30, options.daysAhead ?? 3));
  const { listDeadlineRecords } = await import("./title-deadlines");
  const records = await listDeadlineRecords({});
  const today = businessDateIso();
  let queued = 0;
  for (const record of records) {
    if (record.isCompleted || record.daysRemaining === null) continue;
    if (record.daysRemaining > daysAhead) continue;
    if (!record.assigned_employee_id) continue;
    const user = await activeUser(record.assigned_employee_id);
    if (!user) continue;
    const result = await queueNotification({
      type: "title_deadline_reminder",
      to: user.email,
      toName: user.name,
      userId: user.id,
      variables: {
        name: user.name,
        vehicle: record.vehicle_label || "Vehicle",
        vin: maskedVin(record.vin),
        deadline_date: record.target_completion_date ?? "Missing Tag Expiration",
        days_remaining:
          record.daysRemaining < 0
            ? `${Math.abs(record.daysRemaining)} day(s) overdue`
            : `${record.daysRemaining} day(s) left`,
        priority: record.priorityLabel,
        action_url: `${appOriginFallback()}/title-deadlines`,
      },
      idempotencyKey: `deadline-reminder:${record.id}:${today}`,
      notificationCategory: "deadline_reminders",
    });
    if (result.id) queued += 1;
  }
  return { queued };
}

/** Queues one weekly earnings summary per active employee with activity that week. */
export async function sendWeeklyEarningsSummaries(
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
      ORDER BY u.name ASC
      LIMIT 500`,
    [weekStart],
  );
  let queued = 0;
  for (const row of rows) {
    const expected = Number(row.expected ?? 0);
    const received = Number(row.received ?? 0);
    if (expected === 0 && received === 0) continue;
    const outstanding = Math.max(0, Math.round((expected - received) * 100) / 100);
    const result = await queueNotification({
      type: "weekly_earnings_summary",
      to: row.email,
      toName: row.name,
      userId: row.id,
      variables: {
        name: row.name,
        week_start: weekStart,
        week_end: weekEnd,
        expected: money(expected),
        received: money(received),
        outstanding: money(outstanding),
        action_url: `${appOriginFallback()}/earnings`,
      },
      idempotencyKey: `weekly-summary:${row.id}:${weekStart}`,
      notificationCategory: "weekly_earnings_summary",
    });
    if (result.id) queued += 1;
  }
  return { queued, weekStart };
}
