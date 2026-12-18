import { ApiError } from "@/lib/api";
import { recordAuditEvent } from "@/lib/audit";
import { query, withTransaction } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import {
  EMAIL_TEMPLATES,
  EMAIL_TEMPLATE_MAP,
  extractPlaceholders,
  isEmailTemplateKey,
  type EmailField,
  type EmailTemplateDefinition,
} from "./templates";
import {
  EMAIL_SENDER,
  renderEmailTemplate,
  sampleDataForTemplate,
  type EmailRenderData,
  type EmailTemplateContent,
  type RenderedEmail,
} from "./render";

export type EmailTemplateRow = EmailTemplateContent & {
  key: string;
  name: string;
  category: string;
  is_active: boolean;
  version: number;
  updated_by: string | null;
  updated_by_name: string | null;
  updated_at: string;
  created_at: string;
};

export type EmailTemplateVersion = EmailTemplateContent & {
  id: string;
  template_key: string;
  version: number;
  is_active: boolean;
  changed_by: string | null;
  changed_by_name: string | null;
  change_note: string | null;
  created_at: string;
};

export type EmailDeliveryResult = {
  ok: boolean;
  status: "sent" | "failed" | "skipped";
  providerMessageId?: string | null;
  error?: string | null;
};

type EmailTemplateWithMeta = EmailTemplateRow & { definition: EmailTemplateDefinition };

const REMOTE_EMAIL_TYPES: Record<string, string> = {
  employee_invitation: "employee_invitation",
  password_reset: "password_reset",
  account_activated: "account_activation",
  account_deactivated: "account_deactivated",
  password_changed: "password_changed",
  email_address_changed: "email_changed",
  security_alert: "security_alert",
  title_assignment: "title_assigned",
  title_reassignment: "title_assignment_changed",
  bmv_submission_recorded: "bmv_submission_recorded",
  bmv_rejection: "bmv_rejection",
  missing_documents: "missing_document",
  upcoming_deadline: "title_deadline_reminder",
  title_returned: "title_returned",
  processing_exception: "outstanding_exception",
  employee_payment_recorded: "payment_recorded",
  weekly_earnings_summary: "weekly_earnings_summary",
  administrative_announcement: "administrative_announcement",
};

function isConsoleProvider(): boolean {
  return (process.env.EMAIL_PROVIDER ?? "").trim().toLowerCase() === "console";
}

function iso(value: unknown): string {
  if (!value) return "";
  return new Date(value as string).toISOString();
}

function normalizeRow(row: Record<string, unknown>): EmailTemplateRow {
  return {
    key: String(row.key),
    name: String(row.name),
    category: String(row.category),
    subject: String(row.subject),
    heading: String(row.heading),
    intro: String(row.intro),
    action_label: String(row.action_label ?? ""),
    security_note: String(row.security_note ?? ""),
    is_active: Boolean(row.is_active),
    version: Number(row.version),
    updated_by: row.updated_by ? String(row.updated_by) : null,
    updated_by_name: row.updated_by_name ? String(row.updated_by_name) : null,
    updated_at: iso(row.updated_at),
    created_at: iso(row.created_at),
  };
}

/** Seeds the template library from the centralized registry. Safe to call repeatedly. */
export async function ensureEmailTemplates(): Promise<void> {
  for (const definition of EMAIL_TEMPLATES) {
    await query(
      `INSERT INTO email_template_library
         (key, name, category, subject, heading, intro, action_label, security_note, is_active, version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,1)
       ON CONFLICT (key) DO NOTHING`,
      [
        definition.key,
        definition.name,
        definition.category,
        definition.subject,
        definition.heading,
        definition.intro,
        definition.actionLabel,
        definition.securityNote,
      ],
    );
    await query(
      `INSERT INTO email_template_library_versions
         (template_key, version, subject, heading, intro, action_label, security_note, is_active, changed_by_name, change_note)
       SELECT t.key, t.version, t.subject, t.heading, t.intro, t.action_label, t.security_note, t.is_active,
              'VIP Motors', 'Initial template'
         FROM email_template_library t
        WHERE t.key = $1
          AND NOT EXISTS (SELECT 1 FROM email_template_library_versions v WHERE v.template_key = t.key AND v.version = t.version)`,
      [definition.key],
    );
  }
}

async function getTemplateWithMeta(key: string): Promise<EmailTemplateWithMeta> {
  if (!isEmailTemplateKey(key)) throw new ApiError(404, "Email template not found.");
  await ensureEmailTemplates();
  const rows = await query<Record<string, unknown>>("SELECT * FROM email_template_library WHERE key = $1 LIMIT 1", [key]);
  if (!rows[0]) throw new ApiError(404, "Email template not found.");
  return { ...normalizeRow(rows[0]), definition: EMAIL_TEMPLATE_MAP[key] };
}

export async function listEmailTemplates(): Promise<
  Array<EmailTemplateRow & { description: string; lockedFields: EmailField[]; placeholders: string[] }>
> {
  await ensureEmailTemplates();
  const rows = await query<Record<string, unknown>>(
    `SELECT * FROM email_template_library
      ORDER BY CASE category
        WHEN 'account_security' THEN 1
        WHEN 'title_operations' THEN 2
        WHEN 'employee_communications' THEN 3
        WHEN 'system_administration' THEN 4
        ELSE 5 END, name ASC`,
  );
  return rows.map((raw) => {
    const row = normalizeRow(raw);
    const def = EMAIL_TEMPLATE_MAP[row.key];
    return {
      ...row,
      description: def?.description ?? "",
      lockedFields: def?.lockedFields ?? [],
      placeholders: def?.placeholders ?? [],
    };
  });
}

export async function getEmailTemplateDetail(key: string): Promise<{
  template: EmailTemplateRow & { description: string; lockedFields: EmailField[]; placeholders: string[] };
  versions: EmailTemplateVersion[];
  preview: RenderedEmail;
}> {
  const row = await getTemplateWithMeta(key);
  const versions = await query<Record<string, unknown>>(
    `SELECT * FROM email_template_library_versions WHERE template_key = $1 ORDER BY version DESC`,
    [key],
  );
  const origin = defaultOrigin();
  const preview = renderEmailTemplate(row.definition, row, sampleDataForTemplate(row.definition, origin), origin);
  return {
    template: {
      ...stripDefinition(row),
      description: row.definition.description,
      lockedFields: row.definition.lockedFields,
      placeholders: row.definition.placeholders,
    },
    versions: versions.map((raw) => ({
      id: String(raw.id),
      template_key: String(raw.template_key),
      version: Number(raw.version),
      subject: String(raw.subject),
      heading: String(raw.heading),
      intro: String(raw.intro),
      action_label: String(raw.action_label ?? ""),
      security_note: String(raw.security_note ?? ""),
      is_active: Boolean(raw.is_active),
      changed_by: raw.changed_by ? String(raw.changed_by) : null,
      changed_by_name: raw.changed_by_name ? String(raw.changed_by_name) : null,
      change_note: raw.change_note ? String(raw.change_note) : null,
      created_at: iso(raw.created_at),
    })),
    preview,
  };
}

function stripDefinition(row: EmailTemplateWithMeta): EmailTemplateRow {
  const { definition: _definition, ...rest } = row;
  void _definition;
  return rest;
}

function defaultOrigin(): string {
  const raw = (process.env.APP_URL || "http://localhost:3000").trim().replace(/\/$/, "");
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

/** Canonical origin used for links inside emails. */
export function emailOrigin(): string {
  return defaultOrigin();
}

function validateField(
  definition: EmailTemplateDefinition,
  field: keyof EmailTemplateContent,
  value: string,
  maxLength: number,
): string {
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new ApiError(400, `${field.replace("_", " ")} is too long (maximum ${maxLength} characters).`);
  }
  const defaultText = field === "action_label" ? definition.actionLabel : field === "security_note" ? definition.securityNote : definition[field];
  const allowed = new Set(definition.placeholders);
  const used = extractPlaceholders(trimmed);
  const invalid = used.filter((key) => !allowed.has(key));
  if (invalid.length > 0) {
    throw new ApiError(400, `Unknown placeholder: ${invalid.map((key) => `{{${key}}}`).join(", ")}.`);
  }
  const required = extractPlaceholders(defaultText);
  const missing = required.filter((key) => !used.includes(key));
  if (missing.length > 0) {
    throw new ApiError(
      400,
      `Required placeholder cannot be removed: ${missing.map((key) => `{{${key}}}`).join(", ")}.`,
    );
  }
  return trimmed;
}

export async function updateEmailTemplate(
  actor: { id: string; name: string; email: string },
  key: string,
  input: Record<string, unknown>,
): Promise<EmailTemplateRow> {
  const current = await getTemplateWithMeta(key);
  const boundedString = (field: string, max: number): string | undefined => {
    if (!(field in input) || input[field] === undefined) return undefined;
    if (typeof input[field] !== "string") throw new ApiError(400, `${field} must be text.`);
    if (input[field].length > max * 2) throw new ApiError(400, `${field} is too long.`);
    return input[field];
  };

  const subjectRaw = boundedString("subject", 200);
  const headingRaw = boundedString("heading", 120);
  const introRaw = boundedString("intro", 1600);
  const actionLabelRaw = boundedString("action_label", 60);
  const securityNoteRaw = boundedString("security_note", 1600);
  let isActive: boolean | undefined;
  if ("is_active" in input && input.is_active !== undefined) {
    if (typeof input.is_active !== "boolean") throw new ApiError(400, "Active status must be true or false.");
    isActive = input.is_active;
  }
  const changeNote = typeof input.change_note === "string" ? input.change_note.trim().slice(0, 200) : "";

  const protectedCheck = (field: EmailField, provided: string | undefined, currentValue: string) => {
    if (provided === undefined) return;
    if (current.definition.lockedFields.includes(field) && provided.trim() !== currentValue) {
      throw new ApiError(400, `${field.replace("_", " ")} is protected and cannot be changed.`);
    }
  };
  protectedCheck("subject", subjectRaw, current.subject);
  protectedCheck("heading", headingRaw, current.heading);
  protectedCheck("intro", introRaw, current.intro);
  protectedCheck("action_label", actionLabelRaw, current.action_label);
  protectedCheck("security_note", securityNoteRaw, current.security_note);

  const subject = subjectRaw === undefined ? current.subject : validateField(current.definition, "subject", subjectRaw, 200);
  const heading = headingRaw === undefined ? current.heading : validateField(current.definition, "heading", headingRaw, 120);
  const intro = introRaw === undefined ? current.intro : validateField(current.definition, "intro", introRaw, 1600);
  const actionLabel = actionLabelRaw === undefined ? current.action_label : validateField(current.definition, "action_label", actionLabelRaw, 60);
  const securityNote = securityNoteRaw === undefined ? current.security_note : validateField(current.definition, "security_note", securityNoteRaw, 1600);

  if (!subject) throw new ApiError(400, "Subject is required.");
  if (!heading) throw new ApiError(400, "Heading is required.");
  if (!intro) throw new ApiError(400, "Introductory message is required.");
  if (current.definition.actionLabel && !actionLabel) throw new ApiError(400, "Action button label is required for this template.");
  if (securityNoteRaw !== undefined && !securityNote && current.security_note) {
    throw new ApiError(400, "Security instructions cannot be removed.");
  }

  const changed =
    subject !== current.subject ||
    heading !== current.heading ||
    intro !== current.intro ||
    actionLabel !== current.action_label ||
    securityNote !== current.security_note ||
    (isActive !== undefined && isActive !== current.is_active);
  if (!changed) return stripDefinition(current);

  const updated = await withTransaction(async (client) => {
    const locked = await client.query<Record<string, unknown>>(
      "SELECT * FROM email_template_library WHERE key = $1 FOR UPDATE",
      [key],
    );
    const present = normalizeRow(locked.rows[0]);
    const nextVersion = present.version + 1;
    const nextActive = isActive === undefined ? present.is_active : isActive;
    const updatedRows = await client.query<Record<string, unknown>>(
      `UPDATE email_template_library
          SET subject = $2, heading = $3, intro = $4, action_label = $5, security_note = $6,
              is_active = $7, version = $8, updated_by = $9, updated_by_name = $10, updated_at = now()
        WHERE key = $1
        RETURNING *`,
      [key, subject, heading, intro, actionLabel, securityNote, nextActive, nextVersion, actor.id, actor.name],
    );
    await client.query(
      `INSERT INTO email_template_library_versions
         (template_key, version, subject, heading, intro, action_label, security_note, is_active,
          changed_by, changed_by_name, change_note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        key, nextVersion, subject, heading, intro, actionLabel, securityNote, nextActive,
        actor.id, actor.name, changeNote || "Template wording updated",
      ],
    );
    return normalizeRow(updatedRows.rows[0]);
  });

  await recordAuditEvent({
    event_type: "email_template.updated",
    actorId: actor.id,
    actorEmail: actor.email,
    details: {
      templateKey: key,
      version: updated.version,
      isActive: updated.is_active,
      changedFields: {
        subject: subject !== current.subject,
        heading: heading !== current.heading,
        intro: intro !== current.intro,
        actionLabel: actionLabel !== current.action_label,
        securityNote: securityNote !== current.security_note,
        isActive: updated.is_active !== current.is_active,
      },
    },
  });
  return updated;
}

function sanitizeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "Unknown delivery error");
  return raw
    .replace(/((?:[?&]|\b)(?:token|key|api[-_]?key|secret|password)=)[^&\s]+/gi, "$1[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

async function logDelivery(input: {
  templateKey: string;
  recipientEmail: string;
  recipientName?: string | null;
  subject: string;
  status: "sent" | "failed" | "skipped" | "test_sent" | "test_failed";
  providerMessageId?: string | null;
  error?: string | null;
  isTest?: boolean;
  createdBy?: string | null;
  userId?: string | null;
}): Promise<void> {
  try {
    await query(
      `INSERT INTO email_template_deliveries
         (template_key, recipient_email, recipient_name, subject, status, provider_message_id,
          error_message, is_test, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        input.templateKey,
        input.recipientEmail,
        input.recipientName ?? null,
        input.subject,
        input.status,
        input.providerMessageId ?? null,
        input.error ?? null,
        Boolean(input.isTest),
        input.createdBy ?? null,
      ],
    );
  } catch (error) {
    console.error("[email] failed to record delivery", input.templateKey, sanitizeError(error));
  }
  // Mirror account/security deliveries into the shared delivery log so the
  // Email & Communications console and System Health show one complete history.
  if (
    !input.isTest &&
    input.userId &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.recipientEmail) &&
    ["employee_invitation", "password_reset", "account_activated", "account_deactivated", "password_changed", "email_address_changed", "security_alert", "administrative_announcement"].includes(input.templateKey)
  ) {
    try {
      const remoteType = REMOTE_EMAIL_TYPES[input.templateKey] ?? input.templateKey;
      const remoteStatus = input.status === "sent" ? "sent" : input.status === "skipped" ? "suppressed" : "failed";
      await query(
        `INSERT INTO email_deliveries
           (user_id, to_email, to_name, email_type, subject, template_version, payload, status, provider,
            provider_message_id, failure_reason, retry_count, max_retries, next_attempt_at, last_attempt_at, sent_at)
         VALUES ($1,$2,$3,$4,$5,1,'{}'::jsonb,$6,$7,$8,$9,0,0,now(),now(), CASE WHEN $6 = 'sent' THEN now() ELSE NULL END)`,
        [
          input.userId,
          input.recipientEmail,
          input.recipientName ?? null,
          remoteType,
          input.subject || "VIP Motors notification",
          remoteStatus,
          isConsoleProvider() ? "console" : "brevo",
          input.providerMessageId ?? null,
          input.error ?? null,
        ],
      );
    } catch (error) {
      console.error("[email] failed to mirror delivery log", input.templateKey, sanitizeError(error));
    }
  }
  if (!input.isTest && input.status === "failed" && !SYSTEM_ALERT_TEMPLATE_KEYS.has(input.templateKey)) {
    void notifyAdminsOfDeliveryFailure(input.templateKey, input.error || "Email delivery failed.");
  }
}

const SYSTEM_ALERT_TEMPLATE_KEYS = new Set([
  "email_delivery_failure",
  "system_health_alert",
  "database_connection_failure",
  "document_storage_failure",
  "backup_failure",
  "system_recovery_notification",
]);

/** Best-effort notice to active Master Admins when a non-system email fails. */
async function notifyAdminsOfDeliveryFailure(failedTemplateKey: string, failureReason: string): Promise<void> {
  try {
    const admins = await query<{ id: string; name: string; email: string }>(
      "SELECT id, name, email FROM users WHERE role = 'master_admin' AND is_active = true ORDER BY created_at ASC LIMIT 5",
    );
    for (const admin of admins) {
      const recent = await query<{ id: string }>(
        `SELECT id FROM email_template_deliveries
          WHERE template_key = 'email_delivery_failure' AND recipient_email = $1
            AND created_at > now() - interval '1 hour' LIMIT 1`,
        [admin.email],
      );
      if (recent[0]) continue;
      const templateName = EMAIL_TEMPLATE_MAP[failedTemplateKey]?.name ?? failedTemplateKey;
      const detectedAt = emailDateTime(new Date().toISOString());
      await sendTemplateEmail({
        key: "email_delivery_failure",
        to: { email: admin.email, name: admin.name },
        origin: defaultOrigin(),
        userId: admin.id,
        data: employeeEmailData({
          recipientName: admin.name,
          actionUrl: `${defaultOrigin()}/settings/admin/email`,
          details: [
            { label: "Affected system", value: "Email delivery (Brevo)" },
            { label: "Template", value: templateName },
            { label: "Failure reason", value: sanitizeError(failureReason) },
            { label: "Detected at", value: detectedAt },
            { label: "Recovery status", value: "Awaiting administrator review." },
          ],
          values: {
            template_name: templateName,
            failure_reason: sanitizeError(failureReason),
            detected_at: detectedAt,
            recovery_status: "Awaiting administrator review.",
          },
        }),
      });
    }
  } catch {
    // Never let an alert failure affect the original request.
  }
}

export type SendTemplateInput = {
  key: string;
  to: { email: string; name?: string | null };
  data?: EmailRenderData;
  origin?: string;
  isTest?: boolean;
  allowInactive?: boolean;
  actorId?: string | null;
  userId?: string | null;
};

/**
 * Central Brevo delivery function. All application email goes through this path.
 * Delivery failures are logged and returned; they never include tokens or secrets.
 */
export async function sendTemplateEmail(input: SendTemplateInput): Promise<EmailDeliveryResult> {
  const recipientEmail = (input.to.email ?? "").trim();
  const recipientName = (input.to.name ?? "").trim() || null;
  const logStatus = input.isTest ? "test_failed" : "failed";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
    await logDelivery({
      templateKey: input.key, recipientEmail: recipientEmail || "unknown", recipientName,
      subject: "", status: logStatus, error: "Recipient email address is invalid.", isTest: input.isTest, createdBy: input.actorId, userId: input.userId,
    });
    return { ok: false, status: "failed", error: "Recipient email address is invalid." };
  }

  let template: EmailTemplateWithMeta;
  try {
    template = await getTemplateWithMeta(input.key);
  } catch (error) {
    const message = sanitizeError(error);
    await logDelivery({
      templateKey: input.key, recipientEmail, recipientName, subject: "", status: logStatus,
      error: message, isTest: input.isTest, createdBy: input.actorId, userId: input.userId,
    });
    return { ok: false, status: "failed", error: message };
  }

  if (!template.is_active && !input.allowInactive && !input.isTest) {
    const message = "This email template is inactive.";
    await logDelivery({
      templateKey: input.key, recipientEmail, recipientName, subject: template.subject,
      status: "skipped", error: message, isTest: input.isTest, createdBy: input.actorId, userId: input.userId,
    });
    return { ok: false, status: "skipped", error: message };
  }

  const origin = (input.origin || defaultOrigin()).replace(/\/$/, "");
  const data: EmailRenderData = {
    ...input.data,
    recipientName: input.data?.recipientName ?? recipientName,
  };
  const rendered = renderEmailTemplate(template.definition, template, data, origin);
  const subject = input.isTest ? `[Test] ${rendered.subject}` : rendered.subject;
  const successStatus = input.isTest ? "test_sent" : "sent";

  if (isConsoleProvider()) {
    const providerMessageId = `console-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await logDelivery({
      templateKey: input.key, recipientEmail, recipientName, subject, status: successStatus,
      providerMessageId, isTest: input.isTest, createdBy: input.actorId, userId: input.userId,
    });
    return { ok: true, status: "sent", providerMessageId };
  }

  let apiKey = (process.env.BREVO_API_KEY ?? "").trim();
  let sender: { name: string; email: string } = EMAIL_SENDER;
  try {
    const [{ getBrevoRuntimeCredential }, { getEmailConfig }] = await Promise.all([
      import("../email-provider"),
      import("../email"),
    ]);
    const credential = await getBrevoRuntimeCredential();
    if (credential.source === "database") {
      apiKey = credential.apiKey ?? "";
      const config = await getEmailConfig();
      if (config.providerSource === "database" && config.fromEmail) {
        sender = { name: config.fromName || EMAIL_SENDER.name, email: config.fromEmail };
      }
    }
  } catch {
    // Fall back to environment configuration when the provider settings table is unavailable.
  }
  if (!apiKey) {
    const message = "Email delivery is not configured. Set BREVO_API_KEY or configure Brevo in Email & Communications.";
    await logDelivery({
      templateKey: input.key, recipientEmail, recipientName, subject, status: logStatus,
      error: message, isTest: input.isTest, createdBy: input.actorId, userId: input.userId,
    });
    return { ok: false, status: "failed", error: message };
  }

  const rawBaseUrl = (process.env.BREVO_API_BASE_URL || "https://api.brevo.com/v3").replace(/\/+$/, "");
  const baseUrl = /\/v3$/i.test(rawBaseUrl) ? rawBaseUrl : `${rawBaseUrl}/v3`;
  try {
    const response = await fetch(`${baseUrl}/smtp/email`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        sender: { name: sender.name, email: sender.email },
        to: [{ email: recipientEmail, name: recipientName ?? undefined }],
        subject,
        htmlContent: rendered.html,
        textContent: rendered.text,
        tags: ["vip-motors-internal", template.key],
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      messageId?: string;
      messageIds?: string[];
      message?: string;
      code?: string;
    };
    if (!response.ok) {
      const providerMessage = payload.message || payload.code || `Brevo returned HTTP ${response.status}.`;
      const message = sanitizeError(`Brevo rejected the email: ${providerMessage}`);
      await logDelivery({
        templateKey: input.key, recipientEmail, recipientName, subject, status: logStatus,
        error: message, isTest: input.isTest, createdBy: input.actorId, userId: input.userId,
      });
      return { ok: false, status: "failed", error: message };
    }
    const providerMessageId = payload.messageId ?? payload.messageIds?.[0] ?? null;
    await logDelivery({
      templateKey: input.key, recipientEmail, recipientName, subject, status: successStatus,
      providerMessageId, isTest: input.isTest, createdBy: input.actorId, userId: input.userId,
    });
    return { ok: true, status: "sent", providerMessageId };
  } catch (error) {
    const message = sanitizeError(error);
    await logDelivery({
      templateKey: input.key, recipientEmail, recipientName, subject, status: logStatus,
      error: message, isTest: input.isTest, createdBy: input.actorId, userId: input.userId,
    });
    return { ok: false, status: "failed", error: message };
  }
}

export async function sendTestEmail(
  actor: { id: string; name: string; email: string },
  key: string,
  origin: string,
): Promise<{ result: EmailDeliveryResult; recipient: string; preview: RenderedEmail }> {
  const row = await getTemplateWithMeta(key);
  const originClean = (origin || defaultOrigin()).replace(/\/$/, "");
  const sample = sampleDataForTemplate(row.definition, originClean);
  const preview = renderEmailTemplate(row.definition, row, sample, originClean);
  const result = await sendTemplateEmail({
    key,
    to: { email: actor.email, name: actor.name },
    data: sample,
    origin: originClean,
    isTest: true,
    allowInactive: true,
    actorId: actor.id,
  });
  return { result, recipient: actor.email, preview };
}

/** Formats a timestamp for use in email wording using the app's business time zone. */
export function emailDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  return formatDateTime(value);
}

/** Builds the standard opening values for an employee recipient. */
export function employeeEmailData(input: {
  recipientName?: string | null;
  actionUrl?: string | null;
  expiresAt?: string | Date | null;
  details?: EmailRenderData["details"];
  values?: Record<string, unknown>;
}): EmailRenderData {
  return {
    recipientName: input.recipientName ?? null,
    actionUrl: input.actionUrl ?? null,
    details: input.details,
    values: {
      recipient_name: input.recipientName ?? "",
      action_url: input.actionUrl ?? "",
      ...(input.expiresAt ? { expires_at: emailDateTime(input.expiresAt) } : {}),
      ...input.values,
    },
  };
}
