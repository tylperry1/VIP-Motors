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
import { businessDateIso } from "./timezone";
import { isUuid, text } from "./validation";

/*
 * Central transactional email service.
 * Features use this module only. Provider calls happen after database work is
 * committed so an email failure never rolls back a vehicle, title, user or payment.
 */

export type EmailProviderName = "resend" | "console" | "none";

export type EmailConfig = {
  provider: EmailProviderName;
  providerConfigured: boolean;
  fromAddress: string;
  replyTo: string | null;
  appUrl: string | null;
  webhookConfigured: boolean;
  usingConsoleProvider: boolean;
};

export function emailConfig(): EmailConfig {
  const raw = (process.env.EMAIL_PROVIDER ?? "").trim().toLowerCase();
  const resendKey = (process.env.RESEND_API_KEY ?? "").trim();
  const provider: EmailProviderName =
    raw === "console" ? "console" : raw === "resend" || resendKey ? "resend" : raw === "none" || raw === "disabled" ? "none" : "none";
  const appUrlRaw = (process.env.APP_URL ?? "").trim();
  let appUrl: string | null = null;
  try {
    if (appUrlRaw) appUrl = new URL(appUrlRaw).origin;
  } catch {
    appUrl = null;
  }
  return {
    provider,
    providerConfigured: provider === "console" || (provider === "resend" && Boolean(resendKey)),
    fromAddress: (process.env.EMAIL_FROM ?? "VIP Motors <notifications@vipmotors.example.com>").trim(),
    replyTo: (process.env.EMAIL_REPLY_TO ?? "").trim() || null,
    appUrl,
    webhookConfigured: Boolean((process.env.EMAIL_WEBHOOK_SECRET ?? "").trim()),
    usingConsoleProvider: provider === "console",
  };
}

/** Canonical application origin for links (APP_URL, then Vercel URL; never a forwarded host). */
export function appOriginFallback(): string {
  const configured = emailConfig().appUrl;
  if (configured) return configured;
  const vercel = (process.env.VERCEL_URL ?? "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (vercel) return `https://${vercel}`;
  return "https://vipmotors.example.com";
}

export function emailProviderLabel(provider: string | null | undefined): string {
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

async function sendViaResend(message: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo: string | null;
}): Promise<ProviderResult> {
  const apiKey = (process.env.RESEND_API_KEY ?? "").trim();
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not configured." };
  const config = emailConfig();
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

  const config = emailConfig();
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
    const reason = config.provider === "resend" ? "Email provider is not configured (missing API key)." : "Email provider is not configured.";
    await query("UPDATE email_deliveries SET status = 'queued', failure_reason = $2 WHERE id = $1", [row.id, reason]);
    return { status: "queued", error: reason };
  }

  const replyTo = typeof row.payload?._reply_to === "string" ? row.payload._reply_to : override?.reply_to ?? null;
  const result =
    config.provider === "console"
      ? await sendViaConsole({ to: row.to_email, subject: rendered.subject, text: rendered.text })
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
  for (const row of rows) {
    const result = await deliverEmail(row.id);
    if (result.status !== "queued" || configHasProvider()) processed += 1;
  }
  return { processed };
}

function configHasProvider(): boolean {
  return emailConfig().providerConfigured;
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

export async function getEmailOverview() {
  const [counts, lastSent, lastDelivered, lastWebhook, recentFailed] = await Promise.all([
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
  ]);
  const row = counts[0] ?? {};
  return {
    config: emailConfig(),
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
  const base = emailConfig().appUrl ?? "https://vipmotors.example.com";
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

export async function sendAdministrativeAnnouncement(input: { subject: string; message: string; audience?: string }, actor: { id: string; name: string }): Promise<{ queued: number }> {
  const title = text(input.subject).slice(0, 180);
  const message = text(input.message).slice(0, 4000);
  if (!title || !message) throw new ApiError(400, "Enter a subject and message.");
  const recipients = await query<{ id: string; name: string; email: string }>(
    "SELECT id, name, email FROM users WHERE is_active = true ORDER BY name LIMIT 500",
  );
  let queued = 0;
  const base = emailConfig().appUrl ?? "https://vipmotors.example.com";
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

export async function processEmailWebhook(rawBody: string, headers: Headers): Promise<{ ok: boolean; duplicate?: boolean; error?: string }> {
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

  let deliveryStatus: string | null = null;
  if (eventType === "email.delivered") deliveryStatus = "delivered";
  else if (eventType === "email.bounced" || eventType === "email.complained") deliveryStatus = "bounced";
  else if (eventType === "email.failed") deliveryStatus = "failed";
  else if (eventType === "email.sent") deliveryStatus = "sent";

  if (deliveryStatus && emailId) {
    if (deliveryStatus === "delivered") {
      await query(
        "UPDATE email_deliveries SET status = 'delivered', delivered_at = now(), last_event_at = now(), failure_reason = NULL WHERE provider_message_id = $1",
        [emailId],
      );
    } else if (deliveryStatus === "bounced") {
      await query(
        "UPDATE email_deliveries SET status = 'bounced', last_event_at = now(), failure_reason = 'Bounced or complained at provider' WHERE provider_message_id = $1 AND status NOT IN ('delivered')",
        [emailId],
      );
    } else if (deliveryStatus === "failed") {
      await query(
        "UPDATE email_deliveries SET status = 'failed', last_event_at = now(), failure_reason = 'Provider reported delivery failure' WHERE provider_message_id = $1 AND status NOT IN ('delivered', 'bounced')",
        [emailId],
      );
    } else {
      await query(
        "UPDATE email_deliveries SET last_event_at = now() WHERE provider_message_id = $1 AND status = 'sent'",
        [emailId],
      );
    }
  }
  await query("UPDATE email_webhook_events SET processed_at = now(), status = $2 WHERE id = $1", [inserted[0].id, deliveryStatus ?? eventType]);
  return { ok: true };
}

export function emailTemplateTypes() {
  return EMAIL_TEMPLATES;
}

export function safeDateLabel(date = new Date()): string {
  return businessDateIso(date);
}
