import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { query, withTransaction } from "./db";
import {
  EMAIL_TEMPLATES,
  emailTemplateDefinition,
  renderEmailTemplate,
  type EmailPreferenceKey,
  type EmailTemplateOverride,
} from "./email-templates";
import { brevoSendTransactionalEmail, getBrevoRuntimeCredential, loadActiveBrevoProvider, markProviderTestEmailSent } from "./email-provider";
import { businessDateIso } from "./timezone";
import { isUuid, text } from "./validation";

/*
 * Central transactional email service.
 * Features use this module only. Provider calls happen after database work is
 * committed so an email failure never rolls back a vehicle, title, user or payment.
 */

export type EmailProviderName = "brevo" | "resend" | "console" | "none";

export type EmailConfig = {
  provider: EmailProviderName;
  providerConfigured: boolean;
  providerSource: "database" | "environment" | "console" | "none";
  providerActive: boolean;
  providerDisconnected: boolean;
  providerStatus: string | null;
  fromAddress: string;
  fromEmail: string;
  fromName: string;
  replyTo: string | null;
  appUrl: string | null;
  webhookConfigured: boolean;
  usingConsoleProvider: boolean;
};

function parseAddress(value: string): { name: string; email: string } | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(.*)<([^<>@\s]+@[^<>@\s]+)>$/);
  if (match) {
    const name = match[1].trim().replace(/^"|"$/g, "") || "VIP Motors";
    return { name, email: match[2].trim().toLowerCase() };
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return { name: "VIP Motors", email: trimmed.toLowerCase() };
  return null;
}

function configuredAppUrl(): string | null {
  const appUrlRaw = (process.env.APP_URL ?? "").trim();
  try {
    return appUrlRaw ? new URL(appUrlRaw).origin : null;
  } catch {
    return null;
  }
}

function envEmailConfig(): EmailConfig {
  const raw = (process.env.EMAIL_PROVIDER ?? "").trim().toLowerCase();
  const brevoKey = (process.env.BREVO_API_KEY ?? "").trim();
  const resendKey = (process.env.RESEND_API_KEY ?? "").trim();
  let provider: EmailProviderName;
  if (raw === "console") provider = "console";
  else if (raw === "brevo") provider = "brevo";
  else if (raw === "resend") provider = "resend";
  else if (raw === "none" || raw === "disabled") provider = "none";
  else if (brevoKey) provider = "brevo";
  else if (resendKey) provider = "resend";
  else provider = "none";

  const brevoEmail = (process.env.BREVO_FROM_EMAIL ?? "").trim().toLowerCase();
  const brevoName = (process.env.BREVO_FROM_NAME ?? "VIP Motors").trim() || "VIP Motors";
  const legacyFrom = parseAddress(process.env.EMAIL_FROM ?? "");
  const fallbackFrom = { name: "VIP Motors", email: "notifications@vipmotors.example.com" };
  const fromEmail = provider === "brevo"
    ? (brevoEmail || legacyFrom?.email || fallbackFrom.email)
    : (legacyFrom?.email || fallbackFrom.email);
  const fromName = provider === "brevo"
    ? (brevoName || legacyFrom?.name || fallbackFrom.name)
    : (legacyFrom?.name || fallbackFrom.name);
  const fromAddress = `${fromName} <${fromEmail}>`;
  const webhookSecret = (process.env.BREVO_WEBHOOK_SECRET ?? process.env.EMAIL_WEBHOOK_SECRET ?? "").trim();
  const providerConfigured =
    provider === "console"
      ? true
      : provider === "brevo"
        ? Boolean(brevoKey && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail))
        : provider === "resend"
          ? Boolean(resendKey)
          : false;
  return {
    provider,
    providerConfigured,
    providerSource: provider === "console" ? "console" : provider === "none" ? "none" : "environment",
    providerActive: provider !== "none",
    providerDisconnected: false,
    providerStatus: null,
    fromAddress,
    fromEmail,
    fromName,
    replyTo: (process.env.EMAIL_REPLY_TO ?? "").trim() || null,
    appUrl: configuredAppUrl(),
    webhookConfigured: Boolean(webhookSecret),
    usingConsoleProvider: provider === "console",
  };
}

/**
 * Resolve the active email configuration. The console test adapter always wins
 * when explicitly selected. Otherwise an active dashboard-managed Brevo record
 * takes priority over legacy environment variables.
 */
export async function getEmailConfig(): Promise<EmailConfig> {
  const raw = (process.env.EMAIL_PROVIDER ?? "").trim().toLowerCase();
  if (raw === "console") return envEmailConfig();
  const provider = await loadActiveBrevoProvider();
  if (provider.exists) {
    const fromEmail = provider.senderEmail || "notifications@vipmotors.example.com";
    const fromName = provider.senderName || "VIP Motors";
    const webhookSecret = (process.env.BREVO_WEBHOOK_SECRET ?? process.env.EMAIL_WEBHOOK_SECRET ?? "").trim();
    const providerConfigured = Boolean(
      provider.active && provider.apiKey && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail),
    );
    return {
      provider: "brevo",
      providerConfigured,
      providerSource: "database",
      providerActive: provider.active,
      providerDisconnected: !provider.active,
      providerStatus: provider.active ? provider.lastConnectionStatus : "disconnected",
      fromAddress: `${fromName} <${fromEmail}>`,
      fromEmail,
      fromName,
      replyTo: provider.replyToEmail,
      appUrl: configuredAppUrl(),
      webhookConfigured: Boolean(webhookSecret),
      usingConsoleProvider: false,
    };
  }
  return envEmailConfig();
}

/** Canonical application origin for links (APP_URL, then Vercel URL; never a forwarded host). */
export function appOriginFallback(): string {
  const configured = configuredAppUrl();
  if (configured) return configured;
  const vercel = (process.env.VERCEL_URL ?? "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (vercel) return `https://${vercel}`;
  return "https://vipmotors.example.com";
}

export function emailProviderLabel(provider: string | null | undefined): string {
  if (provider === "brevo") return "Brevo Transactional Email";
  if (provider === "resend") return "Resend";
  if (provider === "console") return "Local console (test mode)";
  return "Not configured";
}

type DeliveryRow = {
  id: string;
  idempotency_key: string | null;
  user_id: string | null;
  to_email: string;
  to_name: string | null;
  email_type: string;
  subject: string;
  template_version: number;
  payload: Record<string, unknown>;
  status: string;
  provider: string | null;
  provider_message_id: string | null;
  failure_reason: string | null;
  retry_count: number;
  max_retries: number;
  next_attempt_at: string;
  sent_at: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
};

async function templateOverride(type: string): Promise<EmailTemplateOverride | null> {
  const rows = await query<EmailTemplateOverride>("SELECT * FROM email_templates WHERE email_type = $1 LIMIT 1", [type]);
  return rows[0] ?? null;
}

export async function listTemplatesWithOverrides(): Promise<
  Array<(typeof EMAIL_TEMPLATES)[number] & { override: EmailTemplateOverride | null }>
> {
  const rows = await query<EmailTemplateOverride>("SELECT * FROM email_templates ORDER BY email_type");
  const byType = new Map(rows.map((row) => [row.email_type, row]));
  return EMAIL_TEMPLATES.map((template) => ({ ...template, override: byType.get(template.type) ?? null }));
}

export async function saveTemplateOverride(
  type: string,
  input: Record<string, unknown>,
  actor: { id: string; name: string },
): Promise<EmailTemplateOverride> {
  if (!emailTemplateDefinition(type)) throw new ApiError(400, "Choose a valid email template.");
  const clean = (key: string, max: number) => {
    const value = typeof input[key] === "string" ? text(input[key]).slice(0, max) : "";
    return value || null;
  };
  const existing = await templateOverride(type);
  const nextVersion = (existing?.version ?? 0) + 1;
  const rows = await query<EmailTemplateOverride>(
    `INSERT INTO email_templates
       (email_type, subject, heading, body, logo_url, footer_text, reply_to, support_contact, version, updated_by, updated_by_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (email_type) DO UPDATE SET
       subject = EXCLUDED.subject, heading = EXCLUDED.heading, body = EXCLUDED.body,
       logo_url = EXCLUDED.logo_url, footer_text = EXCLUDED.footer_text,
       reply_to = EXCLUDED.reply_to, support_contact = EXCLUDED.support_contact,
       version = EXCLUDED.version, updated_by = EXCLUDED.updated_by,
       updated_by_name = EXCLUDED.updated_by_name, updated_at = now()
     RETURNING *`,
    [
      type,
      clean("subject", 200),
      clean("heading", 200),
      clean("body", 6000),
      clean("logo_url", 500),
      clean("footer_text", 500),
      clean("reply_to", 320),
      clean("support_contact", 320),
      nextVersion,
      actor.id,
      actor.name,
    ],
  );
  return rows[0];
}

export async function deleteTemplateOverride(type: string): Promise<void> {
  await query("DELETE FROM email_templates WHERE email_type = $1", [type]);
}

export async function renderPreview(type: string, variables?: Record<string, unknown>) {
  const def = emailTemplateDefinition(type);
  if (!def) throw new ApiError(400, "Choose a valid email template.");
  const merged = { ...def.sampleVariables, ...(variables ?? {}) };
  return renderEmailTemplate(type, merged, await templateOverride(type));
}

async function getPreference(userId: string, category: EmailPreferenceKey): Promise<boolean> {
  const rows = await query<Record<string, boolean | string>>(
    "SELECT * FROM notification_preferences WHERE user_id = $1 LIMIT 1",
    [userId],
  );
  if (!rows[0]) return true;
  return rows[0][category] !== false;
}

export async function getNotificationPreferences(userId: string) {
  const rows = await query<{
    title_assignments: boolean;
    follow_up_reminders: boolean;
    deadline_reminders: boolean;
    weekly_earnings_summary: boolean;
    announcements: boolean;
  }>("SELECT title_assignments, follow_up_reminders, deadline_reminders, weekly_earnings_summary, announcements FROM notification_preferences WHERE user_id = $1 LIMIT 1", [userId]);
  return (
    rows[0] ?? {
      title_assignments: true,
      follow_up_reminders: true,
      deadline_reminders: true,
      weekly_earnings_summary: true,
      announcements: true,
    }
  );
}

export async function saveNotificationPreferences(userId: string, input: Record<string, unknown>) {
  const bool = (key: EmailPreferenceKey) => (input[key] === true || input[key] === "true" ? true : input[key] === false || input[key] === "false" ? false : undefined);
  const current = await getNotificationPreferences(userId);
  const next = {
    title_assignments: bool("title_assignments") ?? current.title_assignments,
    follow_up_reminders: bool("follow_up_reminders") ?? current.follow_up_reminders,
    deadline_reminders: bool("deadline_reminders") ?? current.deadline_reminders,
    weekly_earnings_summary: bool("weekly_earnings_summary") ?? current.weekly_earnings_summary,
    announcements: bool("announcements") ?? current.announcements,
  };
  await query(
    `INSERT INTO notification_preferences
       (user_id, title_assignments, follow_up_reminders, deadline_reminders, weekly_earnings_summary, announcements)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (user_id) DO UPDATE SET
       title_assignments = EXCLUDED.title_assignments,
       follow_up_reminders = EXCLUDED.follow_up_reminders,
       deadline_reminders = EXCLUDED.deadline_reminders,
       weekly_earnings_summary = EXCLUDED.weekly_earnings_summary,
       announcements = EXCLUDED.announcements,
       updated_at = now()`,
    [userId, next.title_assignments, next.follow_up_reminders, next.deadline_reminders, next.weekly_earnings_summary, next.announcements],
  );
  return next;
}

export type QueueEmailInput = {
  type: string;
  to: string;
  toName?: string | null;
  userId?: string | null;
  variables?: Record<string, unknown>;
  idempotencyKey?: string | null;
  replyTo?: string | null;
  /** Bypass notification preferences for mandatory security email. */
  critical?: boolean;
  notificationCategory?: EmailPreferenceKey | null;
  attemptNow?: boolean;
};

export type QueueEmailResult = { id: string | null; status: string; duplicate: boolean; error?: string };

function cleanRecipient(email: string): string {
  return text(email).toLowerCase().slice(0, 320);
}

export async function queueEmail(input: QueueEmailInput): Promise<QueueEmailResult> {
  const def = emailTemplateDefinition(input.type);
  if (!def) throw new Error(`Unknown email type: ${input.type}`);
  const to = cleanRecipient(input.to);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { id: null, status: "failed", duplicate: false, error: "Invalid recipient email address." };
  if (!def.critical && input.userId && def.preference) {
    const allowed = await getPreference(input.userId, def.preference);
    if (!allowed) {
      // No delivery row is needed for a preference-disabled noncritical message.
      return { id: null, status: "suppressed", duplicate: false };
    }
  }
  const override = await templateOverride(input.type);
  let rendered;
  try {
    rendered = renderEmailTemplate(input.type, input.variables ?? {}, override);
  } catch (error) {
    return { id: null, status: "failed", duplicate: false, error: error instanceof Error ? error.message : "Template render failed." };
  }
  const idempotencyKey = input.idempotencyKey ? input.idempotencyKey.slice(0, 240) : null;
  const inserted = await query<{ id: string; status: string }>(
    `INSERT INTO email_deliveries
       (idempotency_key, user_id, to_email, to_name, email_type, subject, template_version, payload, status, notification_category, max_retries)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'queued',$9,5)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id, status`,
    [
      idempotencyKey,
      input.userId && isUuid(input.userId) ? input.userId : null,
      to,
      input.toName ?? null,
      input.type,
      rendered.subject,
      rendered.templateVersion,
      JSON.stringify({ ...(input.variables ?? {}), _reply_to: input.replyTo ?? override?.reply_to ?? null }),
      def.preference,
    ],
  );
  if (!inserted[0]) {
    if (idempotencyKey) {
      const existing = await query<{ id: string; status: string }>(
        "SELECT id, status FROM email_deliveries WHERE idempotency_key = $1 LIMIT 1",
        [idempotencyKey],
      );
      return { id: existing[0]?.id ?? null, status: existing[0]?.status ?? "queued", duplicate: true };
    }
    return { id: null, status: "failed", duplicate: false, error: "Email was not queued." };
  }
  let status = inserted[0].status;
  if (input.attemptNow !== false) {
    const delivered = await deliverEmail(inserted[0].id).catch(() => ({ status: "queued" }));
    status = delivered.status;
  }
  return { id: inserted[0].id, status, duplicate: false };
}

/** Fire-and-forget safe queue for business events. Never throws into the caller. */
export async function queueNotification(input: Omit<QueueEmailInput, "critical">): Promise<QueueEmailResult> {
  return queueEmail({ ...input, critical: false, attemptNow: true }).catch(() => ({ id: null, status: "failed", duplicate: false }));
}

type ProviderResult = { ok: boolean; providerMessageId?: string; error?: string };

/** Brevo rejects or misroutes a reply-to equal to the verified sender. */
export function resolveBrevoReplyTo(replyTo: string | null | undefined, fromEmail: string): string | null {
  const candidate = parseAddress(replyTo || "");
  if (!candidate) return null;
  return candidate.email === fromEmail.trim().toLowerCase() ? null : candidate.email;
}

async function sendViaBrevo(message: {
  to: string;
  toName?: string | null;
  subject: string;
  html: string;
  text: string;
  replyTo: string | null;
}): Promise<ProviderResult> {
  const credential = await getBrevoRuntimeCredential();
  if (!credential.apiKey) {
    if (credential.disconnected) {
      return { ok: false, error: "Brevo is disconnected. Update the API key in Email & Communications to reconnect." };
    }
    return { ok: false, error: "Brevo API key is not configured. Add it in Email & Communications." };
  }
  const config = await getEmailConfig();
  if (!config.providerConfigured) return { ok: false, error: "Brevo sender configuration is incomplete." };
  const payload: Record<string, unknown> = {
    sender: { name: config.fromName, email: config.fromEmail },
    to: [{ email: message.to, ...(message.toName ? { name: message.toName } : {}) }],
    subject: message.subject,
    htmlContent: message.html,
    textContent: message.text,
  };
  const replyTo = resolveBrevoReplyTo(message.replyTo || config.replyTo || "", config.fromEmail);
  if (replyTo) payload.replyTo = { email: replyTo };
  return brevoSendTransactionalEmail(credential.apiKey, payload);
}

async function sendViaResend(message: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo: string | null;
}): Promise<ProviderResult> {
  const apiKey = (process.env.RESEND_API_KEY ?? "").trim();
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not configured." };
  const config = await getEmailConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: config.fromAddress,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.replyTo || config.replyTo ? { reply_to: message.replyTo || config.replyTo } : {}),
      }),
      signal: controller.signal,
    });
    const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string; error?: { message?: string } };
    if (!response.ok) {
      return { ok: false, error: `Provider rejected the message (${response.status}): ${text(body.message || body.error?.message || "Email provider error").slice(0, 240)}` };
    }
    return { ok: true, providerMessageId: body.id ?? undefined };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? `Provider request failed: ${error.message.slice(0, 200)}` : "Provider request failed." };
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaConsole(message: { to: string; subject: string; text: string }): Promise<ProviderResult> {
  // Safe test mode: print only envelope metadata and a short body preview without URLs or tokens.
  const safePreview = message.text
    .replace(/https?:\/\/\S+/g, "[link omitted]")
    .replace(/token=[^\s&]+/gi, "token=[omitted]")
    .slice(0, 300);
  console.info(`[email:console] to=${message.to} subject=${message.subject} preview=${JSON.stringify(safePreview)}`);
  return { ok: true, providerMessageId: `console-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
}

export async function deliverEmail(deliveryId: string, options: { force?: boolean } = {}): Promise<{ status: string; error?: string }> {
  if (!isUuid(deliveryId)) return { status: "failed", error: "Email not found." };
  const claimed = await query<DeliveryRow>(
    `UPDATE email_deliveries
        SET status = 'sending', last_attempt_at = now(), updated_at = now()
      WHERE id = $1
        AND status IN ('queued', 'failed')
        AND ($2::boolean OR next_attempt_at <= now())
        AND ($2::boolean OR retry_count < max_retries)
      RETURNING *`,
    [deliveryId, Boolean(options.force)],
  );
  const row = claimed[0];
  if (!row) {
    const existing = await query<{ status: string }>("SELECT status FROM email_deliveries WHERE id = $1 LIMIT 1", [deliveryId]);
    return { status: existing[0]?.status ?? "failed" };
  }

  const config = await getEmailConfig();
  const override = await templateOverride(row.email_type);
  let rendered;
  try {
    rendered = renderEmailTemplate(row.email_type, row.payload ?? {}, override);
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 300) : "Template render failed.";
    await query(
      `UPDATE email_deliveries SET status = 'failed', failure_reason = $2, retry_count = retry_count + 1,
              next_attempt_at = now() + (least(3600, 60 * power(2, least(retry_count, 6))) || ' seconds')::interval
        WHERE id = $1`,
      [row.id, reason],
    );
    return { status: "failed", error: reason };
  }

  if (!config.providerConfigured) {
    const reason = config.providerDisconnected
      ? "Brevo is disconnected. Email delivery is paused until the provider is reconnected."
      : config.provider === "brevo"
        ? "Brevo provider is not configured (missing API key or sender)."
        : config.provider === "resend"
          ? "Email provider is not configured (missing API key)."
          : "Email provider is not configured.";
    await query("UPDATE email_deliveries SET status = 'queued', failure_reason = $2 WHERE id = $1", [row.id, reason]);
    return { status: "queued", error: reason };
  }

  const replyTo = typeof row.payload?._reply_to === "string" ? row.payload._reply_to : override?.reply_to ?? null;
  const result =
    config.provider === "console"
      ? await sendViaConsole({ to: row.to_email, subject: rendered.subject, text: rendered.text })
      : config.provider === "brevo"
        ? await sendViaBrevo({ to: row.to_email, toName: row.to_name, subject: rendered.subject, html: rendered.html, text: rendered.text, replyTo })
        : await sendViaResend({ to: row.to_email, subject: rendered.subject, html: rendered.html, text: rendered.text, replyTo });

  if (result.ok) {
    await query(
      `UPDATE email_deliveries
          SET status = 'sent', provider = $2, provider_message_id = $3, subject = $4, template_version = $5,
              failure_reason = NULL, sent_at = now(), next_attempt_at = now(), updated_at = now()
        WHERE id = $1`,
      [row.id, config.provider, result.providerMessageId ?? null, rendered.subject, rendered.templateVersion],
    );
    return { status: "sent" };
  }

  const nextRetry = Math.min(6, row.retry_count + 1);
  const exhausted = row.retry_count + 1 >= row.max_retries;
  const reason = (result.error ?? "Email provider failed.").slice(0, 300);
  await query(
    `UPDATE email_deliveries
        SET status = 'failed', failure_reason = $2, retry_count = retry_count + 1,
            next_attempt_at = now() + (least(3600, 60 * power(2, $3)) || ' seconds')::interval,
            updated_at = now()
      WHERE id = $1`,
    [row.id, exhausted ? `${reason} (maximum retries reached)` : reason, nextRetry],
  );
  return { status: "failed", error: reason };
}

export async function retryEmailDelivery(deliveryId: string, actor: { id: string; name: string }, resetRetries = true): Promise<{ status: string; error?: string }> {
  if (!isUuid(deliveryId)) throw new ApiError(404, "Email delivery not found.");
  const rows = await query<{ status: string }>("SELECT status FROM email_deliveries WHERE id = $1 LIMIT 1", [deliveryId]);
  if (!rows[0]) throw new ApiError(404, "Email delivery not found.");
  if (!["failed", "queued", "suppressed"].includes(rows[0].status)) {
    throw new ApiError(409, "Only failed or queued email deliveries can be retried.");
  }
  if (resetRetries) {
    await query(
      "UPDATE email_deliveries SET status = 'queued', retry_count = 0, failure_reason = NULL, next_attempt_at = now(), updated_at = now() WHERE id = $1",
      [deliveryId],
    );
  }
  const result = await deliverEmail(deliveryId, { force: true });
  await recordAuditEvent({
    event_type: "email.retry_requested",
    actorId: actor.id,
    targetUserId: null,
    details: { deliveryId, status: result.status },
  });
  return result;
}

export async function processDueEmails(limit = 20): Promise<{ processed: number }> {
  const rows = await query<{ id: string }>(
    `SELECT id FROM email_deliveries
      WHERE status IN ('queued', 'failed') AND next_attempt_at <= now() AND retry_count < max_retries
      ORDER BY next_attempt_at ASC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 100)],
  );
  let processed = 0;
  const config = await getEmailConfig();
  for (const row of rows) {
    const result = await deliverEmail(row.id);
    if (result.status !== "queued" || config.providerConfigured) processed += 1;
  }
  return { processed };
}

export async function listEmailDeliveries(filters: {
  status?: string;
  type?: string;
  search?: string;
  limit?: number;
} = {}) {
  const where: string[] = [];
  const values: unknown[] = [];
  if (filters.status && ["queued", "sending", "sent", "delivered", "bounced", "failed", "suppressed"].includes(filters.status)) {
    values.push(filters.status);
    where.push(`status = $${values.length}`);
  }
  if (filters.type && emailTemplateDefinition(filters.type)) {
    values.push(filters.type);
    where.push(`email_type = $${values.length}`);
  }
  if (filters.search && filters.search.trim()) {
    values.push(`%${filters.search.trim().slice(0, 120)}%`);
    where.push(`(to_email ILIKE $${values.length} OR subject ILIKE $${values.length} OR email_type ILIKE $${values.length} OR provider_message_id ILIKE $${values.length})`);
  }
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 300);
  values.push(limit);
  // Never return payload (may contain single-use reset links) in administrative logs.
  return query<{
    id: string;
    to_email: string;
    to_name: string | null;
    email_type: string;
    subject: string;
    template_version: number;
    provider: string | null;
    provider_message_id: string | null;
    status: string;
    failure_reason: string | null;
    retry_count: number;
    max_retries: number;
    created_at: string;
    sent_at: string | null;
    delivered_at: string | null;
    last_attempt_at: string | null;
  }>(
    `SELECT id, to_email, to_name, email_type, subject, template_version, provider, provider_message_id,
            status, failure_reason, retry_count, max_retries, created_at, sent_at, delivered_at, last_attempt_at
       FROM email_deliveries
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY created_at DESC LIMIT $${values.length}`,
    values,
  );
}

function providerStatusFrom(
  config: EmailConfig,
  healthRow?: { status: string; details?: Record<string, unknown> | null },
): { code: string; label: string } {
  if (config.provider === "console") return { code: "test_mode", label: "Test Mode (Console)" };
  if (config.providerDisconnected) return { code: "disconnected", label: "Disconnected" };
  if (!config.providerConfigured) return { code: "configuration_missing", label: "Configuration Missing" };
  if (config.providerStatus === "connected") return { code: "connected", label: "Connected" };
  if (config.providerStatus === "invalid_api_key") return { code: "invalid_api_key", label: "Invalid API Key" };
  if (config.providerStatus === "sender_configuration_issue") return { code: "sender_configuration_issue", label: "Sender Configuration Issue" };
  if (config.providerStatus === "connection_failed") return { code: "connection_failed", label: "Connection Failed" };
  if (config.providerStatus === "configuration_missing") return { code: "configuration_missing", label: "Configuration Missing" };
  if (config.providerSource === "database") return { code: "unknown", label: "Not Checked" };
  if (!healthRow) return { code: "unknown", label: "Not Checked" };
  if (healthRow.status === "healthy") return { code: "connected", label: "Connected" };
  if (healthRow.status === "not_configured") return { code: "configuration_missing", label: "Configuration Missing" };
  const httpStatus = Number((healthRow.details as Record<string, unknown> | null)?.http_status ?? 0);
  if (httpStatus === 401 || httpStatus === 403) return { code: "authentication_failed", label: "Authentication Failed" };
  return { code: "provider_unavailable", label: "Provider Unavailable" };
}

export async function getEmailOverview() {
  const [counts, lastSent, lastDelivered, lastWebhook, recentFailed, healthRows] = await Promise.all([
    query<Record<string, number>>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'queued')::int AS queued,
         COUNT(*) FILTER (WHERE status = 'sending')::int AS sending,
         COUNT(*) FILTER (WHERE status IN ('sent', 'delivered'))::int AS sent,
         COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
         COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
         COUNT(*) FILTER (WHERE status = 'bounced')::int AS bounced,
         COUNT(*) FILTER (WHERE status = 'suppressed')::int AS suppressed,
         COUNT(*) FILTER (WHERE status = 'failed' AND created_at >= now() - interval '24 hours')::int AS failed_24h
       FROM email_deliveries`,
    ),
    query<{ sent_at: string }>("SELECT sent_at FROM email_deliveries WHERE sent_at IS NOT NULL ORDER BY sent_at DESC LIMIT 1"),
    query<{ delivered_at: string }>("SELECT delivered_at FROM email_deliveries WHERE delivered_at IS NOT NULL ORDER BY delivered_at DESC LIMIT 1"),
    query<{ received_at: string }>("SELECT received_at FROM email_webhook_events ORDER BY received_at DESC LIMIT 1"),
    query<{ id: string; email_type: string; to_email: string; failure_reason: string | null; retry_count: number; created_at: string }>(
      "SELECT id, email_type, to_email, failure_reason, retry_count, created_at FROM email_deliveries WHERE status = 'failed' ORDER BY created_at DESC LIMIT 8",
    ),
    query<{ status: string; details: Record<string, unknown> | null }>(
      "SELECT status, details FROM system_health_checks WHERE service = 'email' ORDER BY checked_at DESC LIMIT 1",
    ).catch(() => []),
  ]);
  const row = counts[0] ?? {};
  const config = await getEmailConfig();
  return {
    config,
    providerStatus: providerStatusFrom(config, healthRows[0]),
    counts: {
      queued: Number(row.queued ?? 0),
      sending: Number(row.sending ?? 0),
      sent: Number(row.sent ?? 0),
      delivered: Number(row.delivered ?? 0),
      failed: Number(row.failed ?? 0),
      bounced: Number(row.bounced ?? 0),
      suppressed: Number(row.suppressed ?? 0),
      failed24h: Number(row.failed_24h ?? 0),
    },
    lastSentAt: lastSent[0]?.sent_at ?? null,
    lastDeliveredAt: lastDelivered[0]?.delivered_at ?? null,
    lastWebhookAt: lastWebhook[0]?.received_at ?? null,
    recentFailed,
  };
}

export async function sendTestEmail(input: { to: string; actorName: string }): Promise<QueueEmailResult> {
  const to = cleanRecipient(input.to);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new ApiError(400, "Enter a valid recipient email address.");
  const base = appOriginFallback();
  return queueEmail({
    type: "administrative_announcement",
    to,
    toName: "Email test recipient",
    variables: {
      name: "Email test recipient",
      title: "VIP Motors email test",
      message: `This is a test email requested by ${input.actorName}. No action is required.`,
      action_url: base,
    },
    idempotencyKey: null,
    attemptNow: true,
  });
}

/** Sends a branded provider test through the centralized email service. */
export async function sendProviderTestEmail(
  input: { to: string; actorName: string },
  actor: { id: string; name: string; email?: string | null },
  ip?: string | null,
): Promise<{ status: string; deliveryId: string | null }> {
  const to = cleanRecipient(input.to);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new ApiError(400, "Enter a valid recipient email address.");
  const config = await getEmailConfig();
  if (config.provider !== "brevo" || !config.providerConfigured || config.providerDisconnected) {
    throw new ApiError(409, "Brevo is disconnected or not configured. Save a valid API key before sending a test email.");
  }
  const base = appOriginFallback();
  const result = await queueEmail({
    type: "provider_test_email",
    to,
    toName: "Email test recipient",
    variables: {
      name: "Email test recipient",
      tested_at: new Date().toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Indiana/Indianapolis" }),
      requested_by: input.actorName,
      action_url: base,
    },
    idempotencyKey: null,
    attemptNow: true,
  });
  if (result.status !== "sent" || !result.id) {
    throw new ApiError(502, "Brevo did not accept the test email. Check the API key and sender configuration.");
  }
  await markProviderTestEmailSent(actor, result.id, ip);
  return { status: "sent", deliveryId: result.id };
}

export async function sendAdministrativeAnnouncement(input: { subject: string; message: string; audience?: string }, actor: { id: string; name: string }): Promise<{ queued: number }> {
  const title = text(input.subject).slice(0, 180);
  const message = text(input.message).slice(0, 4000);
  if (!title || !message) throw new ApiError(400, "Enter a subject and message.");
  const recipients = await query<{ id: string; name: string; email: string }>(
    "SELECT id, name, email FROM users WHERE is_active = true ORDER BY name LIMIT 500",
  );
  let queued = 0;
  const base = appOriginFallback();
  for (const user of recipients) {
    const result = await queueNotification({
      type: "administrative_announcement",
      to: user.email,
      toName: user.name,
      userId: user.id,
      variables: { name: user.name, title, message, action_url: `${base}/dashboard` },
      idempotencyKey: `announcement:${actor.id}:${Date.now()}:${user.id}:${title.slice(0, 40)}`,
      notificationCategory: "announcements",
    });
    if (result.id) queued += 1;
  }
  return { queued };
}

/* ------------------------------------------------------------------ webhook verification */

function safeEqualBase64(a: string, b: string): boolean {
  try {
    const left = Buffer.from(a, "base64");
    const right = Buffer.from(b, "base64");
    return left.length === right.length && timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

function safeEqualText(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Verifies Svix/Resend webhook signatures. Returns false when no secret is configured. */
export function verifyResendWebhook(headers: Headers, rawBody: string): boolean {
  const secretRaw = (process.env.EMAIL_WEBHOOK_SECRET ?? "").trim();
  if (!secretRaw) return false;
  const id = headers.get("svix-id") ?? "";
  const timestamp = headers.get("svix-timestamp") ?? "";
  const signatures = headers.get("svix-signature") ?? "";
  if (!id || !timestamp || !signatures) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const secret = secretRaw.startsWith("whsec_") ? secretRaw.slice(6) : secretRaw;
  const key = Buffer.from(secret, "base64");
  if (key.length === 0) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  return signatures
    .split(" ")
    .map((part) => part.split(","))
    .some(([version, signature]) => version === "v1" && signature && safeEqualBase64(signature, expected));
}

/**
 * Brevo does not sign webhook payloads. Authenticity is verified with a shared
 * secret supplied as ?token=, x-brevo-webhook-token, or a Bearer token. An
 * optional x-brevo-signature HMAC-SHA256 header is also accepted. Unsigned or
 * mismatched requests are always rejected.
 */
export function verifyBrevoWebhook(headers: Headers, rawBody: string, url?: URL): boolean {
  const secret = (process.env.BREVO_WEBHOOK_SECRET ?? process.env.EMAIL_WEBHOOK_SECRET ?? "").trim();
  if (!secret) return false;
  const token =
    url?.searchParams.get("token") ??
    headers.get("x-brevo-webhook-token") ??
    headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";
  if (token && safeEqualText(token.trim(), secret)) return true;
  const signature = headers.get("x-brevo-signature");
  if (signature) {
    const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
    const provided = signature.replace(/^sha256=/i, "").trim();
    return safeEqualText(provided.toLowerCase(), expected.toLowerCase());
  }
  return false;
}

function mapBrevoEvent(eventType: string): { status: "sent" | "delivered" | "bounced" | "failed"; reason: string | null } | null {
  switch (eventType) {
    case "sent":
      return { status: "sent", reason: null };
    case "delivered":
      return { status: "delivered", reason: null };
    case "hard_bounce":
      return { status: "bounced", reason: "Hard bounce reported by Brevo" };
    case "soft_bounce":
      return { status: "failed", reason: "Soft bounce reported by Brevo" };
    case "blocked":
      return { status: "bounced", reason: "Blocked by Brevo" };
    case "invalid_email":
      return { status: "bounced", reason: "Invalid email address reported by Brevo" };
    case "deferred":
      return { status: "failed", reason: "Deferred by Brevo" };
    case "error":
      return { status: "failed", reason: "Error reported by Brevo" };
    default:
      return null;
  }
}

async function applyDeliveryEvent(
  messageId: string,
  status: "sent" | "delivered" | "bounced" | "failed",
  reason: string | null,
): Promise<void> {
  if (status === "delivered") {
    await query(
      "UPDATE email_deliveries SET status = 'delivered', delivered_at = COALESCE(delivered_at, now()), last_event_at = now(), failure_reason = NULL WHERE provider_message_id = $1",
      [messageId],
    );
  } else if (status === "bounced") {
    await query(
      "UPDATE email_deliveries SET status = 'bounced', last_event_at = now(), failure_reason = COALESCE($2, 'Bounced at provider') WHERE provider_message_id = $1 AND status NOT IN ('delivered')",
      [messageId, reason],
    );
  } else if (status === "failed") {
    await query(
      "UPDATE email_deliveries SET status = 'failed', last_event_at = now(), failure_reason = COALESCE($2, 'Provider reported delivery failure') WHERE provider_message_id = $1 AND status NOT IN ('delivered', 'bounced')",
      [messageId, reason],
    );
  } else {
    await query(
      "UPDATE email_deliveries SET status = CASE WHEN status IN ('queued','sending') THEN 'sent' ELSE status END, sent_at = COALESCE(sent_at, now()), last_event_at = now() WHERE provider_message_id = $1",
      [messageId],
    );
  }
}

export async function processEmailWebhook(
  rawBody: string,
  headers: Headers,
  url?: URL,
): Promise<{ ok: boolean; duplicate?: boolean; error?: string }> {
  const isResend = headers.has("svix-id") || headers.has("svix-signature");
  if (isResend) {
    if (!verifyResendWebhook(headers, rawBody)) return { ok: false, error: "Invalid webhook signature." };
    let event: { type?: string; data?: { email_id?: string; to?: string[] } };
    try {
      event = JSON.parse(rawBody) as typeof event;
    } catch {
      return { ok: false, error: "Invalid webhook body." };
    }
    const eventType = String(event.type ?? "unknown").slice(0, 120);
    const emailId = typeof event.data?.email_id === "string" ? event.data.email_id.slice(0, 200) : null;
    const eventId =
      headers.get("svix-id") ??
      `${eventType}:${emailId ?? "unknown"}:${createHmac("sha256", "vip").update(rawBody).digest("hex").slice(0, 24)}`;
    const inserted = await query<{ id: string }>(
      `INSERT INTO email_webhook_events (provider, provider_event_id, event_type, status, provider_message_id)
       VALUES ('resend', $1, $2, $3, $4)
       ON CONFLICT (provider, provider_event_id) DO NOTHING
       RETURNING id`,
      [eventId, eventType, eventType, emailId],
    );
    if (!inserted[0]) return { ok: true, duplicate: true };

    let mapped: { status: "sent" | "delivered" | "bounced" | "failed"; reason: string | null } | null = null;
    if (eventType === "email.delivered") mapped = { status: "delivered", reason: null };
    else if (eventType === "email.bounced" || eventType === "email.complained") mapped = { status: "bounced", reason: "Bounced or complained at provider" };
    else if (eventType === "email.failed") mapped = { status: "failed", reason: "Provider reported delivery failure" };
    else if (eventType === "email.sent") mapped = { status: "sent", reason: null };
    if (mapped && emailId) await applyDeliveryEvent(emailId, mapped.status, mapped.reason);
    await query("UPDATE email_webhook_events SET processed_at = now(), status = $2 WHERE id = $1", [inserted[0].id, mapped?.status ?? eventType]);
    return { ok: true };
  }

  if (!verifyBrevoWebhook(headers, rawBody, url)) return { ok: false, error: "Invalid webhook signature." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { ok: false, error: "Invalid webhook body." };
  }
  const events = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { events?: unknown }).events)
      ? ((parsed as { events: unknown[] }).events)
      : [parsed];
  let processed = 0;
  let duplicates = 0;
  for (const rawEvent of events) {
    if (!rawEvent || typeof rawEvent !== "object") continue;
    const event = rawEvent as Record<string, unknown>;
    const eventType = String(event.event ?? event.type ?? "unknown").toLowerCase().slice(0, 120);
    const messageId =
      typeof event["message-id"] === "string"
        ? event["message-id"]
        : typeof event.messageId === "string"
          ? event.messageId
          : typeof event.message_id === "string"
            ? event.message_id
            : null;
    const email = typeof event.email === "string" ? event.email.toLowerCase() : null;
    const ts = event.ts ?? event.date ?? null;
    const fallbackHash = createHmac("sha256", "vip").update(JSON.stringify(event)).digest("hex").slice(0, 24);
    const eventId = `${eventType}:${messageId ?? email ?? "unknown"}:${ts ?? fallbackHash}`.slice(0, 240);
    const inserted = await query<{ id: string }>(
      `INSERT INTO email_webhook_events (provider, provider_event_id, event_type, status, provider_message_id)
       VALUES ('brevo', $1, $2, $3, $4)
       ON CONFLICT (provider, provider_event_id) DO NOTHING
       RETURNING id`,
      [eventId, eventType, eventType, messageId],
    );
    if (!inserted[0]) {
      duplicates += 1;
      continue;
    }
    const mapped = mapBrevoEvent(eventType);
    if (mapped && messageId) await applyDeliveryEvent(messageId, mapped.status, mapped.reason);
    await query("UPDATE email_webhook_events SET processed_at = now(), status = $2 WHERE id = $1", [inserted[0].id, mapped?.status ?? eventType]);
    processed += 1;
  }
  return { ok: true, duplicate: processed === 0 && duplicates > 0 };
}

export function emailTemplateTypes() {
  return EMAIL_TEMPLATES;
}

export function safeDateLabel(date = new Date()): string {
  return businessDateIso(date);
}
