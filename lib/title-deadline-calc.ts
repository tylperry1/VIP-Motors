/**
 * Pure calendar-date calculations and priority evaluation for customer title
 * deadlines. No database imports here; client and server both use this module.
 */

export type DeadlinePriority =
  | "on_track"
  | "due_soon"
  | "urgent"
  | "overdue"
  | "waiting_customer"
  | "completed"
  | "missing_tag";

export type DateRiskPriority = "on_track" | "due_soon" | "urgent" | "overdue" | "missing_tag";

export type DeadlineSettings = {
  payment_window_days: number;
  safety_buffer_days: number;
  due_soon_days: number;
  urgent_days: number;
};

export const DEFAULT_DEADLINE_SETTINGS: DeadlineSettings = {
  payment_window_days: 14,
  safety_buffer_days: 7,
  due_soon_days: 7,
  urgent_days: 3,
};

export const DEADLINE_PRIORITY_META: Record<
  DeadlinePriority,
  {
    label: string;
    shortLabel: string;
    colorName: string;
    badgeClassName: string;
    borderClassName: string;
    dotClassName: string;
  }
> = {
  on_track: {
    label: "On Track",
    shortLabel: "ON TRACK",
    colorName: "Green",
    badgeClassName: "bg-emerald-600 text-white",
    borderClassName: "border-l-emerald-500",
    dotClassName: "bg-emerald-500",
  },
  due_soon: {
    label: "Due Soon",
    shortLabel: "DUE SOON",
    colorName: "Yellow",
    badgeClassName: "bg-amber-400 text-slate-950",
    borderClassName: "border-l-amber-400",
    dotClassName: "bg-amber-400",
  },
  urgent: {
    label: "Urgent",
    shortLabel: "URGENT",
    colorName: "Orange",
    badgeClassName: "bg-orange-500 text-white",
    borderClassName: "border-l-orange-500",
    dotClassName: "bg-orange-500",
  },
  overdue: {
    label: "Overdue / Expiration Risk",
    shortLabel: "OVERDUE",
    colorName: "Red",
    badgeClassName: "bg-red-600 text-white",
    borderClassName: "border-l-red-600",
    dotClassName: "bg-red-600",
  },
  missing_tag: {
    label: "Missing Tag Expiration",
    shortLabel: "MISSING TAG EXPIRATION",
    colorName: "Red",
    badgeClassName: "bg-red-700 text-white",
    borderClassName: "border-l-red-700",
    dotClassName: "bg-red-700",
  },
  waiting_customer: {
    label: "Waiting on Customer",
    shortLabel: "WAITING ON CUSTOMER",
    colorName: "Gray",
    badgeClassName: "bg-slate-500 text-white",
    borderClassName: "border-l-slate-400",
    dotClassName: "bg-slate-400",
  },
  completed: {
    label: "Completed",
    shortLabel: "COMPLETED",
    colorName: "Blue",
    badgeClassName: "bg-blue-600 text-white",
    borderClassName: "border-l-blue-600",
    dotClassName: "bg-blue-600",
  },
};

export const DEADLINE_PRIORITY_FILTERS: { value: string; label: string }[] = [
  { value: "all", label: "All" },
  { value: "on_track", label: "On Track" },
  { value: "due_soon", label: "Due Soon" },
  { value: "urgent", label: "Urgent" },
  { value: "overdue", label: "Overdue" },
  { value: "missing_tag", label: "Missing Tag Expiration" },
  { value: "waiting_customer", label: "Waiting on Customer" },
  { value: "completed", label: "Completed" },
];

export const PRIORITY_SORT_RANK: Record<DeadlinePriority, number> = {
  overdue: 0,
  missing_tag: 1,
  urgent: 2,
  due_soon: 3,
  waiting_customer: 4,
  on_track: 5,
  completed: 6,
};

export const TAG_START_EVENT_LABELS: Record<string, string> = {
  sale_date: "Date of sale",
  lease_date: "Date of lease",
  sale_or_lease_date: "Date of sale or lease",
  issuance_date: "Date of issuance",
  delivery_date: "Vehicle delivery date",
  purchase_date: "Purchase date",
};

export const TAG_START_EVENT_OPTIONS: { value: string; label: string }[] = Object.entries(
  TAG_START_EVENT_LABELS,
).map(([value, label]) => ({ value, label }));

export const TAG_COUNTING_METHOD_OPTIONS: { value: string; label: string }[] = [
  { value: "calendar_days", label: "Calendar days" },
  { value: "hours", label: "Hours (converted to calendar days for date planning)" },
];

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  not_due: "Not Due",
  payment_due: "Payment Due",
  partially_paid: "Partially Paid",
  paid: "Paid",
  payment_arrangement: "Payment Arrangement",
  waived_other: "Waived / Other",
};

export const OUTSTANDING_PAYMENT_STATUSES = ["payment_due", "partially_paid", "payment_arrangement"] as const;

export type TagRuleLike = {
  state_code: string;
  state_name: string;
  tag_type: string;
  tag_type_label: string;
  default_validity_days: number;
  counting_method: string;
  start_event: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string | null | undefined): value is string {
  if (!value || !ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Add calendar days to a YYYY-MM-DD date. Handles month-end, year-end and leap years. */
export function addCalendarDays(dateIso: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return dateIso;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Whole calendar days from `fromIso` to `toIso` (positive when `toIso` is later). */
export function calendarDaysBetween(fromIso: string, toIso: string): number {
  const from = Date.UTC(Number(fromIso.slice(0, 4)), Number(fromIso.slice(5, 7)) - 1, Number(fromIso.slice(8, 10)));
  const to = Date.UTC(Number(toIso.slice(0, 4)), Number(toIso.slice(5, 7)) - 1, Number(toIso.slice(8, 10)));
  return Math.round((to - from) / 86_400_000);
}

export function ruleValidityInCalendarDays(rule: Pick<TagRuleLike, "default_validity_days" | "counting_method">): number {
  const value = Number(rule.default_validity_days) || 0;
  if (rule.counting_method === "hours") return Math.max(1, Math.ceil(value / 24));
  return Math.max(1, value);
}

export function ruleValidityLabel(rule: Pick<TagRuleLike, "default_validity_days" | "counting_method">): string {
  const value = Number(rule.default_validity_days) || 0;
  if (rule.counting_method === "hours") {
    const days = ruleValidityInCalendarDays(rule);
    return `${value} hours (${days} calendar day${days === 1 ? "" : "s"} for date planning)`;
  }
  return `${value} calendar day${value === 1 ? "" : "s"}`;
}

export function ruleStartEventLabel(startEvent: string | null | undefined): string {
  if (!startEvent) return "—";
  return TAG_START_EVENT_LABELS[startEvent] ?? startEvent;
}

/** Returns the calendar date that starts the validity period for a state rule. */
export function ruleStartDate(
  startEvent: string | null | undefined,
  dates: { purchaseDate?: string | null; deliveryDate?: string | null; issueDate?: string | null },
): string | null {
  const purchase = isIsoDate(dates.purchaseDate) ? dates.purchaseDate : null;
  const delivery = isIsoDate(dates.deliveryDate) ? dates.deliveryDate : null;
  const issue = isIsoDate(dates.issueDate) ? dates.issueDate : null;
  switch (startEvent) {
    case "sale_date":
    case "lease_date":
    case "sale_or_lease_date":
    case "purchase_date":
      return purchase;
    case "delivery_date":
      // Vehicle delivery date defaults to the purchase date when delivery happened the same day.
      return delivery ?? purchase;
    case "issuance_date":
      return issue;
    default:
      return null;
  }
}

export type DeadlineComputation = {
  preferredCompletionDate: string | null;
  latestSafeCompletionDate: string | null;
  computedTargetCompletionDate: string | null;
  targetCompletionDate: string | null;
  paymentWindowConflict: boolean;
  missingTagExpiration: boolean;
  insufficientSafeTime: boolean;
  daysRemaining: number | null;
  daysUntilTagExpiration: number | null;
  tagExpired: boolean;
  targetPassed: boolean;
  usedSafetyBufferDays: number;
  datePriority: DateRiskPriority;
};

/** Compute the stored preferred, latest-safe and target dates from inputs. */
export function computeDeadlineCore(input: {
  purchaseDate: string | null;
  tagExpirationDate: string | null;
  targetOverrideDate?: string | null;
  safetyBufferOverrideDays?: number | null;
  settings: DeadlineSettings;
  today: string;
}): DeadlineComputation {
  const purchaseDate = isIsoDate(input.purchaseDate) ? input.purchaseDate : null;
  const tagExpirationDate = isIsoDate(input.tagExpirationDate) ? input.tagExpirationDate : null;
  const targetOverride = isIsoDate(input.targetOverrideDate) ? input.targetOverrideDate : null;
  const paymentWindow = Number.isFinite(Number(input.settings.payment_window_days))
    ? Number(input.settings.payment_window_days)
    : DEFAULT_DEADLINE_SETTINGS.payment_window_days;
  const baseBuffer = Number.isFinite(Number(input.settings.safety_buffer_days))
    ? Number(input.settings.safety_buffer_days)
    : DEFAULT_DEADLINE_SETTINGS.safety_buffer_days;
  const usedSafetyBufferDays =
    input.safetyBufferOverrideDays === null || input.safetyBufferOverrideDays === undefined
      ? baseBuffer
      : Number(input.safetyBufferOverrideDays);
  const dueSoonDays = Number.isFinite(Number(input.settings.due_soon_days))
    ? Number(input.settings.due_soon_days)
    : DEFAULT_DEADLINE_SETTINGS.due_soon_days;
  const urgentDays = Number.isFinite(Number(input.settings.urgent_days))
    ? Number(input.settings.urgent_days)
    : DEFAULT_DEADLINE_SETTINGS.urgent_days;

  const preferredCompletionDate = purchaseDate ? addCalendarDays(purchaseDate, paymentWindow) : null;
  const latestSafeCompletionDate = tagExpirationDate
    ? addCalendarDays(tagExpirationDate, -usedSafetyBufferDays)
    : null;
  const missingTagExpiration = !tagExpirationDate;
  let computedTargetCompletionDate: string | null = null;
  if (!missingTagExpiration && preferredCompletionDate && latestSafeCompletionDate) {
    computedTargetCompletionDate =
      preferredCompletionDate <= latestSafeCompletionDate ? preferredCompletionDate : latestSafeCompletionDate;
  } else if (preferredCompletionDate && missingTagExpiration) {
    // Do not invent a target completion date without a tag expiration date.
    computedTargetCompletionDate = null;
  } else if (!preferredCompletionDate && latestSafeCompletionDate) {
    computedTargetCompletionDate = null;
  }
  const targetCompletionDate = targetOverride ?? computedTargetCompletionDate;
  const paymentWindowConflict = Boolean(
    preferredCompletionDate && latestSafeCompletionDate && preferredCompletionDate > latestSafeCompletionDate,
  );

  const today = isIsoDate(input.today) ? input.today : new Date().toISOString().slice(0, 10);
  const daysRemaining = targetCompletionDate ? calendarDaysBetween(today, targetCompletionDate) : null;
  const daysUntilTagExpiration = tagExpirationDate ? calendarDaysBetween(today, tagExpirationDate) : null;
  const tagExpired = Boolean(tagExpirationDate && tagExpirationDate < today);
  const targetPassed = Boolean(targetCompletionDate && targetCompletionDate < today);
  const insufficientSafeTime = Boolean(latestSafeCompletionDate && today > latestSafeCompletionDate);

  let datePriority: DateRiskPriority;
  if (missingTagExpiration) {
    datePriority = "missing_tag";
  } else if (targetPassed || tagExpired) {
    datePriority = "overdue";
  } else if (targetCompletionDate && daysRemaining !== null && daysRemaining <= urgentDays) {
    datePriority = "urgent";
  } else if (paymentWindowConflict) {
    datePriority = "urgent";
  } else if (insufficientSafeTime) {
    datePriority = "urgent";
  } else if (targetCompletionDate && daysRemaining !== null && daysRemaining <= dueSoonDays) {
    datePriority = "due_soon";
  } else if (!targetCompletionDate) {
    datePriority = "missing_tag";
  } else {
    datePriority = "on_track";
  }

  return {
    preferredCompletionDate,
    latestSafeCompletionDate,
    computedTargetCompletionDate,
    targetCompletionDate,
    paymentWindowConflict,
    missingTagExpiration,
    insufficientSafeTime,
    daysRemaining,
    daysUntilTagExpiration,
    tagExpired,
    targetPassed,
    usedSafetyBufferDays,
    datePriority,
  };
}

/**
 * Evaluate priority from the stored deadline dates. The stored target and safe
 * dates do not move when settings change; only the Due Soon/Urgent thresholds
 * and today's date are used for live color evaluation.
 */
export function evaluateStoredDeadline(input: {
  tagExpirationDate: string | null;
  latestSafeCompletionDate: string | null;
  targetCompletionDate: string | null;
  paymentWindowConflict: boolean;
  missingTagExpiration: boolean;
  settings: Pick<DeadlineSettings, "due_soon_days" | "urgent_days">;
  today: string;
}): DeadlineComputation {
  const tagExpirationDate = isIsoDate(input.tagExpirationDate) ? input.tagExpirationDate : null;
  const latestSafeCompletionDate = isIsoDate(input.latestSafeCompletionDate) ? input.latestSafeCompletionDate : null;
  const targetCompletionDate = isIsoDate(input.targetCompletionDate) ? input.targetCompletionDate : null;
  const today = isIsoDate(input.today) ? input.today : new Date().toISOString().slice(0, 10);
  const dueSoonDays = Number.isFinite(Number(input.settings.due_soon_days))
    ? Number(input.settings.due_soon_days)
    : DEFAULT_DEADLINE_SETTINGS.due_soon_days;
  const urgentDays = Number.isFinite(Number(input.settings.urgent_days))
    ? Number(input.settings.urgent_days)
    : DEFAULT_DEADLINE_SETTINGS.urgent_days;
  const daysRemaining = targetCompletionDate ? calendarDaysBetween(today, targetCompletionDate) : null;
  const daysUntilTagExpiration = tagExpirationDate ? calendarDaysBetween(today, tagExpirationDate) : null;
  const tagExpired = Boolean(tagExpirationDate && tagExpirationDate < today);
  const targetPassed = Boolean(targetCompletionDate && targetCompletionDate < today);
  const insufficientSafeTime = Boolean(latestSafeCompletionDate && today > latestSafeCompletionDate);
  const missingTagExpiration = input.missingTagExpiration || !tagExpirationDate;

  let datePriority: DateRiskPriority;
  if (missingTagExpiration) {
    datePriority = "missing_tag";
  } else if (targetPassed || tagExpired) {
    datePriority = "overdue";
  } else if (targetCompletionDate && daysRemaining !== null && daysRemaining <= urgentDays) {
    datePriority = "urgent";
  } else if (input.paymentWindowConflict) {
    datePriority = "urgent";
  } else if (insufficientSafeTime) {
    datePriority = "urgent";
  } else if (targetCompletionDate && daysRemaining !== null && daysRemaining <= dueSoonDays) {
    datePriority = "due_soon";
  } else if (!targetCompletionDate) {
    datePriority = "missing_tag";
  } else {
    datePriority = "on_track";
  }

  return {
    preferredCompletionDate: null,
    latestSafeCompletionDate,
    computedTargetCompletionDate: targetCompletionDate,
    targetCompletionDate,
    paymentWindowConflict: input.paymentWindowConflict,
    missingTagExpiration,
    insufficientSafeTime,
    daysRemaining,
    daysUntilTagExpiration,
    tagExpired,
    targetPassed,
    usedSafetyBufferDays: 0,
    datePriority,
  };
}

export type DeadlinePriorityResult = {
  priority: DeadlinePriority;
  priorityLabel: string;
  datePriority: DateRiskPriority;
  datePriorityLabel: string;
  datePriorityColorName: string;
  isWaitingOnCustomer: boolean;
  waitingItems: string[];
  waitingReason: string | null;
  isCompleted: boolean;
  completedWithRecord: boolean;
  completionMissing: boolean;
  paymentStatus: string;
  paymentStatusLabel: string;
  remainingBalance: number;
  notes: string[];
  dateComputation: DeadlineComputation;
};

function money(value: number): string {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** Derive priority from dates, payment state, missing documents and completion state. */
export function buildDeadlinePriority(input: {
  status: string | null | undefined;
  hasCompletionRecord: boolean;
  tagExpirationDate: string | null;
  latestSafeCompletionDate: string | null;
  targetCompletionDate: string | null;
  paymentWindowConflict: boolean;
  missingTagExpiration: boolean;
  paymentStatus: string | null | undefined;
  amountDue: number | string | null | undefined;
  amountReceived: number | string | null | undefined;
  customerDocumentsMissing: string | null | undefined;
  settings: Pick<DeadlineSettings, "due_soon_days" | "urgent_days">;
  today: string;
}): DeadlinePriorityResult {
  const paymentStatus = input.paymentStatus && PAYMENT_STATUS_LABELS[input.paymentStatus] ? input.paymentStatus : "not_due";
  const amountDue = Math.max(0, Number(input.amountDue ?? 0) || 0);
  const amountReceived = Math.max(0, Number(input.amountReceived ?? 0) || 0);
  const remainingBalance = Math.max(0, Math.round((amountDue - amountReceived) * 100) / 100);
  const documentsMissing = (input.customerDocumentsMissing ?? "").trim();
  const paymentOutstanding = (OUTSTANDING_PAYMENT_STATUSES as readonly string[]).includes(paymentStatus);
  const waitingItems: string[] = [];
  if (paymentOutstanding) {
    const balanceText =
      amountDue > 0
        ? ` (${money(remainingBalance)} remaining balance)`
        : "";
    waitingItems.push(`Payment — ${PAYMENT_STATUS_LABELS[paymentStatus]}${balanceText}`);
  }
  if (documentsMissing) {
    waitingItems.push(`Missing customer documents: ${documentsMissing}`);
  }
  const isWaitingOnCustomer = waitingItems.length > 0;
  const waitingReason = isWaitingOnCustomer ? waitingItems.join(" · ") : null;

  const dateComputation = evaluateStoredDeadline({
    tagExpirationDate: input.tagExpirationDate,
    latestSafeCompletionDate: input.latestSafeCompletionDate,
    targetCompletionDate: input.targetCompletionDate,
    paymentWindowConflict: input.paymentWindowConflict,
    missingTagExpiration: input.missingTagExpiration,
    settings: input.settings,
    today: input.today,
  });

  const statusCompleted = input.status === "completed";
  const completedWithRecord = statusCompleted && input.hasCompletionRecord;
  const completionMissing = statusCompleted && !input.hasCompletionRecord;
  const notes: string[] = [];
  if (completionMissing) {
    notes.push("Completion information is missing. Record the completion date and employee completing the work.");
  }
  if (input.paymentWindowConflict) {
    notes.push(
      "PAYMENT WINDOW CONFLICT: The preferred 14-day payment window is later than the latest safe completion date before the temporary tag expires.",
    );
  }
  if (dateComputation.missingTagExpiration) {
    notes.push("Missing Tag Expiration: Enter the actual printed expiration date or confirm the applicable state rule.");
  }

  let priority: DeadlinePriority;
  if (completedWithRecord) {
    priority = "completed";
  } else if (completionMissing) {
    priority = "urgent";
  } else if (dateComputation.datePriority !== "on_track") {
    priority = dateComputation.datePriority;
  } else if (isWaitingOnCustomer) {
    priority = "waiting_customer";
  } else {
    priority = "on_track";
  }

  return {
    priority,
    priorityLabel: DEADLINE_PRIORITY_META[priority].label,
    datePriority: dateComputation.datePriority,
    datePriorityLabel: DEADLINE_PRIORITY_META[dateComputation.datePriority].label,
    datePriorityColorName: DEADLINE_PRIORITY_META[dateComputation.datePriority].colorName,
    isWaitingOnCustomer,
    waitingItems,
    waitingReason,
    isCompleted: completedWithRecord,
    completedWithRecord,
    completionMissing,
    paymentStatus,
    paymentStatusLabel: PAYMENT_STATUS_LABELS[paymentStatus],
    remainingBalance,
    notes,
    dateComputation,
  };
}

export function compareDeadlines(
  a: {
    priority: DeadlinePriority;
    target_completion_date: string | null;
    tag_expiration_date: string | null;
    created_at?: string | null;
  },
  b: {
    priority: DeadlinePriority;
    target_completion_date: string | null;
    tag_expiration_date: string | null;
    created_at?: string | null;
  },
): number {
  const rankDiff = PRIORITY_SORT_RANK[a.priority] - PRIORITY_SORT_RANK[b.priority];
  if (rankDiff !== 0) return rankDiff;
  const aTarget = a.target_completion_date ?? "9999-12-31";
  const bTarget = b.target_completion_date ?? "9999-12-31";
  if (aTarget !== bTarget) return aTarget < bTarget ? -1 : 1;
  const aTag = a.tag_expiration_date ?? "9999-12-31";
  const bTag = b.tag_expiration_date ?? "9999-12-31";
  if (aTag !== bTag) return aTag < bTag ? -1 : 1;
  return String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
}

export function formatDaysRemaining(days: number | null | undefined): string {
  if (days === null || days === undefined || !Number.isFinite(days)) return "—";
  if (days === 0) return "Due today";
  if (days > 0) return `${days} day${days === 1 ? "" : "s"} remaining`;
  const overdue = Math.abs(days);
  return `${overdue} day${overdue === 1 ? "" : "s"} overdue`;
}

export function expirationTypeLabel(type: string | null | undefined): string {
  if (type === "actual") return "Actual";
  if (type === "estimated") return "Estimated";
  return "Missing";
}
