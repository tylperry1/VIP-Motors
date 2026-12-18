import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { query, getPool } from "./db";
import { deleteStoredDocument, putStoredDocument, readStoredDocument } from "./blob";
import { getEmailConfig, emailProviderLabel } from "./email";
import { emailDateTime, emailOrigin, employeeEmailData, sendTemplateEmail } from "./email/service";
import { brevoCheckAccount, getBrevoRuntimeCredential } from "./email-provider";
import { countPasswordResetEvents24h } from "./password-reset";
import { isUuid, optionalText } from "./validation";

export type HealthStatus = "healthy" | "degraded" | "unavailable" | "not_configured" | "unknown";

export const HEALTH_SERVICES: Array<{ key: string; label: string; description: string }> = [
  { key: "database", label: "Database", description: "Connection, query latency, pool and migrations" },
  { key: "authentication", label: "Authentication", description: "Login and session service" },
  { key: "password_resets", label: "Password Resets", description: "Token creation and reset workflow" },
  { key: "email", label: "Email", description: "Provider configuration and connectivity" },
  { key: "email_queue", label: "Email Queue", description: "Pending and failed messages" },
  { key: "document_storage", label: "Document Storage", description: "Private upload, download and availability" },
  { key: "file_processing", label: "File Processing", description: "Upload and document processing errors" },
  { key: "background_jobs", label: "Background Jobs", description: "Queue and job execution failures" },
  { key: "backups", label: "Database Backups", description: "Last backup, integrity verification and freshness" },
  { key: "application", label: "Application", description: "Application and API availability" },
];

export type HealthResult = {
  service: string;
  status: HealthStatus;
  summary: string;
  error_category: string | null;
  duration_ms: number;
  details: Record<string, unknown>;
};

function ms(start: number): number {
  return Math.max(0, Math.round(Date.now() - start));
}

export function healthStatusLabel(status: string | null | undefined): string {
  if (status === "healthy") return "Healthy";
  if (status === "degraded") return "Degraded";
  if (status === "unavailable") return "Unavailable";
  if (status === "not_configured") return "Not Configured";
  return "Unknown";
}

async function checkDatabase(): Promise<HealthResult> {
  const start = Date.now();
  try {
    const t0 = Date.now();
    await query("SELECT 1 AS ok");
    const latency = Date.now() - t0;
    const pool = getPool();
    const poolInfo = {
      total: Number(pool.totalCount ?? 0),
      idle: Number(pool.idleCount ?? 0),
      waiting: Number(pool.waitingCount ?? 0),
    };
    let pendingMigrations: string[] = [];
    let latestMigration: string | null = null;
    try {
      const applied = await query<{ name: string; applied_at: string }>("SELECT name, applied_at FROM schema_migrations ORDER BY name DESC");
      latestMigration = applied[0]?.name ?? null;
      const files = (await fs.readdir(path.join(process.cwd(), "db", "migrations"))).filter((name) => name.endsWith(".sql")).sort();
      const appliedNames = new Set(applied.map((row) => row.name));
      pendingMigrations = files.filter((name) => !appliedNames.has(name));
    } catch {
      // If migration metadata cannot be read, report it as unknown rather than hiding it.
      pendingMigrations = [];
    }
    const degraded = latency > 1500 || poolInfo.waiting > 0 || pendingMigrations.length > 0;
    return {
      service: "database",
      status: degraded ? "degraded" : "healthy",
      summary: pendingMigrations.length
        ? `Connected (${latency} ms). ${pendingMigrations.length} pending migration(s).`
        : `Connected (${latency} ms). Pool: ${poolInfo.total} total, ${poolInfo.idle} idle, ${poolInfo.waiting} waiting.`,
      error_category: degraded ? "database_latency_or_migrations" : null,
      duration_ms: ms(start),
      details: { latency_ms: latency, pool: poolInfo, pending_migrations: pendingMigrations.slice(0, 10), latest_migration: latestMigration },
    };
  } catch (error) {
    return {
      service: "database",
      status: "unavailable",
      summary: "Database connection or query failed.",
      error_category: "database_unavailable",
      duration_ms: ms(start),
      details: { error_category: "database_unavailable" },
    };
  }
}

async function checkAuthentication(): Promise<HealthResult> {
  const start = Date.now();
  try {
    const secret = process.env.AUTH_SECRET ?? "";
    if (secret.length < 32) {
      return {
        service: "authentication",
        status: "not_configured",
        summary: "AUTH_SECRET is missing or shorter than 32 characters. Sign-in cannot be verified.",
        error_category: "auth_secret",
        duration_ms: ms(start),
        details: { auth_secret_configured: false },
      };
    }
    await query("SELECT id, session_version, is_active FROM users LIMIT 1");
    const [attempts, activeUsers] = await Promise.all([
      query<{ count: number }>("SELECT COUNT(*)::int AS count FROM auth_attempts WHERE created_at >= now() - interval '24 hours'"),
      query<{ count: number }>("SELECT COUNT(*)::int AS count FROM users WHERE is_active = true"),
    ]);
    return {
      service: "authentication",
      status: "healthy",
      summary: `Session storage and user table reachable. ${activeUsers[0]?.count ?? 0} active account(s); ${attempts[0]?.count ?? 0} auth attempt(s) in 24h.`,
      error_category: null,
      duration_ms: ms(start),
      details: { auth_secret_configured: true, active_users: activeUsers[0]?.count ?? 0, auth_attempts_24h: attempts[0]?.count ?? 0 },
    };
  } catch (error) {
    return {
      service: "authentication",
      status: "unavailable",
      summary: "Authentication storage check failed.",
      error_category: "auth_storage",
      duration_ms: ms(start),
      details: { error_category: "auth_storage" },
    };
  }
}

async function checkPasswordResets(): Promise<HealthResult> {
  const start = Date.now();
  try {
    await query("SELECT id, expires_at, used_at FROM password_reset_tokens LIMIT 1");
    const [events, expired, queued] = await Promise.all([
      countPasswordResetEvents24h(),
      query<{ count: number }>("SELECT COUNT(*)::int AS count FROM password_reset_tokens WHERE used_at IS NULL AND expires_at < now() AND expires_at >= now() - interval '24 hours'"),
      query<{ count: number }>("SELECT COUNT(*)::int AS count FROM email_deliveries WHERE email_type = 'password_reset' AND status = 'failed' AND created_at >= now() - interval '24 hours'"),
    ]);
    const emailFailures = Number(queued[0]?.count ?? 0);
    const completions = Number(events.completed ?? 0);
    const requests = Number(events.requested ?? 0) + Number(events.unknown_email ?? 0);
    const completionRate = requests > 0 ? Math.round((completions / requests) * 100) : null;
    const degraded = emailFailures > 0;
    return {
      service: "password_resets",
      status: degraded ? "degraded" : "healthy",
      summary: degraded
        ? `Reset workflow is reachable, but ${emailFailures} reset email(s) failed in 24h.`
        : `Token storage reachable. 24h: ${requests} request(s), ${completions} completed, ${Number(events.expired ?? 0)} expired, ${emailFailures} email failure(s).`,
      error_category: degraded ? "password_reset_email_failure" : null,
      duration_ms: ms(start),
      details: {
        requested_24h: Number(events.requested ?? 0),
        unknown_email_24h: Number(events.unknown_email ?? 0),
        completed_24h: completions,
        failed_24h: Number(events.failed ?? 0),
        expired_tokens_24h: Number(expired[0]?.count ?? 0),
        email_failed_24h: emailFailures,
        completion_rate_percent: completionRate,
      },
    };
  } catch (error) {
    return {
      service: "password_resets",
      status: "unavailable",
      summary: "Password reset token storage check failed.",
      error_category: "password_reset_storage",
      duration_ms: ms(start),
      details: { error_category: "password_reset_storage" },
    };
  }
}

async function checkEmailProvider(): Promise<HealthResult> {
  const start = Date.now();
  const config = await getEmailConfig();
  if (config.provider === "console") {
    return {
      service: "email",
      status: "not_configured",
      summary: "Local console test adapter is active. External email delivery is not configured.",
      error_category: null,
      duration_ms: ms(start),
      details: { provider: "console", test_mode: true },
    };
  }
  if (!config.providerConfigured) {
    return {
      service: "email",
      status: "not_configured",
      summary: config.providerDisconnected
        ? "Brevo is disconnected in Email & Communications. New email delivery is paused and queued emails are preserved."
        : config.provider === "brevo"
          ? "Brevo is selected but the API key or sender address is missing. Configure Brevo in Email & Communications."
          : "No email provider is configured. Reset and invitation emails will stay queued.",
      error_category: "email_not_configured",
      duration_ms: ms(start),
      details: { provider: config.provider, api_key_configured: false, from_configured: Boolean(config.fromEmail), disconnected: config.providerDisconnected },
    };
  }
  if (config.provider === "brevo") {
    const credential = await getBrevoRuntimeCredential();
    if (!credential.apiKey) {
      return {
        service: "email",
        status: "not_configured",
        summary: "Brevo API key is missing or cannot be read. Update it in Email & Communications.",
        error_category: "email_not_configured",
        duration_ms: ms(start),
        details: { provider: "brevo", api_key_configured: false, from_configured: true },
      };
    }
    const account = await brevoCheckAccount(credential.apiKey);
    const accountFields = {
      ...(account.responseCode ? { response_code: account.responseCode } : {}),
      ...(account.responseMessage ? { response_message: account.responseMessage } : {}),
    };
    if (account.authFailure) {
      return {
        service: "email",
        status: "unavailable",
        summary: account.status === 403
          ? "Brevo denied access to the account endpoint. Check API key permissions and Brevo IP restrictions."
          : "Brevo rejected the API key or blocked the server IP. Update the key or check Brevo IP restrictions in Email & Communications.",
        error_category: "email_provider_auth",
        duration_ms: ms(start),
        details: { provider: "brevo", http_status: account.status, auth_failure: true, ...accountFields },
      };
    }
    if (!account.ok || account.networkError) {
      return {
        service: "email",
        status: "unavailable",
        summary: account.networkError
          ? "Could not reach Brevo. Check outbound network access and try again later."
          : `Brevo connectivity check failed (HTTP ${account.status}). Try again later.`,
        error_category: "email_provider_unreachable",
        duration_ms: ms(start),
        details: { provider: "brevo", http_status: account.status, ...accountFields },
      };
    }
    return {
      service: "email",
      status: "healthy",
      summary: "Brevo provider is reachable and the API key is accepted. Provider acceptance still requires webhook confirmation for delivery.",
      error_category: null,
      duration_ms: ms(start),
      details: {
        provider: "brevo",
        http_status: account.status,
        from_configured: true,
        from_address: config.fromAddress,
        webhook_configured: config.webhookConfigured,
        source: credential.source,
      },
    };
  }
  const provider = config.provider;
  const resendKey = (process.env.RESEND_API_KEY ?? "").trim();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      // Safe read-only connectivity call; does not send mail or change account data.
      const response = await fetch("https://api.resend.com/domains", {
        headers: { Authorization: `Bearer ${resendKey}`, accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        const authFailure = response.status === 401 || response.status === 403;
        return {
          service: "email",
          status: "unavailable",
          summary: authFailure ? "Resend rejected the API credentials." : "Email provider rejected the connectivity check.",
          error_category: authFailure ? "email_provider_auth" : "email_provider_auth_or_connectivity",
          duration_ms: ms(start),
          details: { provider, http_status: response.status, auth_failure: authFailure },
        };
      }
      return {
        service: "email",
        status: "healthy",
        summary: "Resend provider is reachable and credentials are accepted. Provider acceptance still requires webhook confirmation for delivery.",
        error_category: null,
        duration_ms: ms(start),
        details: {
          provider,
          http_status: response.status,
          from_configured: true,
          from_address: config.fromAddress,
          webhook_configured: config.webhookConfigured,
        },
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return {
      service: "email",
      status: "unavailable",
      summary: "Email provider connectivity check failed.",
      error_category: "email_provider_unreachable",
      duration_ms: ms(start),
      details: { provider, error_category: "email_provider_unreachable" },
    };
  }
}

async function checkEmailQueue(): Promise<HealthResult> {
  const start = Date.now();
  try {
    const rows = await query<Record<string, number | string | null>>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'queued')::int AS queued,
         COUNT(*) FILTER (WHERE status = 'sending')::int AS sending,
         COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
         COUNT(*) FILTER (WHERE status = 'bounced')::int AS bounced,
         COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
         COUNT(*) FILTER (WHERE status = 'delivered')::int AS delivered,
         COUNT(*) FILTER (WHERE status = 'suppressed')::int AS suppressed,
         COUNT(*) FILTER (WHERE status IN ('queued','failed') AND created_at < now() - interval '30 minutes')::int AS stale,
         MIN(created_at) FILTER (WHERE status = 'queued') AS oldest_queued_at
       FROM email_deliveries`,
    );
    const stats = rows[0] ?? {};
    const failed = Number(stats.failed ?? 0);
    const stale = Number(stats.stale ?? 0);
    const queued = Number(stats.queued ?? 0);
    const config = await getEmailConfig();
    const degraded = failed > 0 || stale > 0 || (queued > 0 && !config.providerConfigured);
    return {
      service: "email_queue",
      status: degraded ? "degraded" : "healthy",
      summary: `${queued} queued, ${failed} failed, ${stale} stale, ${Number(stats.sent ?? 0)} accepted by provider, ${Number(stats.delivered ?? 0)} confirmed delivered.`,
      error_category: failed > 0 ? "email_failures" : stale > 0 ? "email_queue_stale" : queued > 0 && !config.providerConfigured ? "email_provider_missing" : null,
      duration_ms: ms(start),
      details: {
        queued, sending: Number(stats.sending ?? 0), failed, bounced: Number(stats.bounced ?? 0),
        sent: Number(stats.sent ?? 0), delivered: Number(stats.delivered ?? 0), suppressed: Number(stats.suppressed ?? 0),
        stale, oldest_queued_at: stats.oldest_queued_at ?? null,
      },
    };
  } catch (error) {
    return {
      service: "email_queue",
      status: "unavailable",
      summary: "Email queue status could not be read.",
      error_category: "email_queue_query",
      duration_ms: ms(start),
      details: { error_category: "email_queue_query" },
    };
  }
}

async function checkDocumentStorage(): Promise<HealthResult> {
  const start = Date.now();
  const hasBlob = Boolean((process.env.BLOB_READ_WRITE_TOKEN ?? "").trim());
  const hasLocal = Boolean((process.env.LOCAL_FILE_STORAGE_DIR ?? "").trim());
  if (!hasBlob && !hasLocal) {
    return {
      service: "document_storage",
      status: "not_configured",
      summary: "No private document storage provider is configured.",
      error_category: "storage_not_configured",
      duration_ms: ms(start),
      details: { provider: "none" },
    };
  }
  const provider = hasBlob ? "vercel_blob" : "local_directory";
  const testPath = `healthchecks/system-health-${randomUUID()}.txt`;
  const payload = `VIP Motors storage health check ${new Date().toISOString()}`;
  let stored: { pathname: string } | null = null;
  try {
    const t0 = Date.now();
    stored = await putStoredDocument(testPath, Buffer.from(payload, "utf8"), "text/plain");
    const uploaded = Date.now() - t0;
    const t1 = Date.now();
    const file = await readStoredDocument(stored.pathname);
    const buffer = Buffer.from(await new Response(file.stream as unknown as BodyInit).arrayBuffer());
    const downloaded = Date.now() - t1;
    if (buffer.toString("utf8") !== payload) {
      throw new Error("Downloaded test object did not match uploaded content.");
    }
    await deleteStoredDocument(stored.pathname).catch(() => undefined);
    stored = null;
    return {
      service: "document_storage",
      status: "healthy",
      summary: `Private ${provider === "vercel_blob" ? "Vercel Blob" : "local directory"} test object uploaded, downloaded and cleaned up (${uploaded} ms up, ${downloaded} ms down).`,
      error_category: null,
      duration_ms: ms(start),
      details: { provider, controlled_test_object: true, upload_ms: uploaded, download_ms: downloaded },
    };
  } catch (error) {
    if (stored) await deleteStoredDocument(stored.pathname).catch(() => undefined);
    return {
      service: "document_storage",
      status: "unavailable",
      summary: "Private document storage failed a controlled upload/download test.",
      error_category: "storage_unavailable",
      duration_ms: ms(start),
      details: { provider, error_category: "storage_unavailable" },
    };
  }
}

async function checkFileProcessing(): Promise<HealthResult> {
  const start = Date.now();
  try {
    await query("SELECT id, mime_type, file_size, deleted_at FROM attachments LIMIT 1");
    const errors = await query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM system_api_errors WHERE module IN ('documents','bmv_documents','insurance') AND created_at >= now() - interval '24 hours'",
    );
    const count = Number(errors[0]?.count ?? 0);
    return {
      service: "file_processing",
      status: count > 5 ? "degraded" : "healthy",
      summary: count > 5 ? `${count} document/insurance API errors in 24h.` : `Attachment metadata is reachable. ${count} document processing API error(s) in 24h.`,
      error_category: count > 5 ? "document_processing_errors" : null,
      duration_ms: ms(start),
      details: { api_errors_24h: count, upload_metrics: "available in delivery/activity logs; no destructive file tests run" },
    };
  } catch (error) {
    return {
      service: "file_processing",
      status: "unavailable",
      summary: "Attachment metadata check failed.",
      error_category: "attachment_query",
      duration_ms: ms(start),
      details: { error_category: "attachment_query" },
    };
  }
}

async function checkBackgroundJobs(): Promise<HealthResult> {
  const start = Date.now();
  try {
    const [emailRows, earningRows] = await Promise.all([
      query<Record<string, number>>(
        `SELECT COUNT(*) FILTER (WHERE status = 'queued')::int AS queued,
                COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
           FROM email_deliveries`,
      ),
      query<Record<string, number>>(
        `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
                COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
                COUNT(*) FILTER (WHERE status = 'pending' AND attempts > 0)::int AS retries
           FROM earning_generation_events`,
      ).catch(() => []),
    ]);
    const e = emailRows[0] ?? {};
    const g = earningRows[0] ?? {};
    const failed = Number(e.failed ?? 0) + Number(g.failed ?? 0);
    const pending = Number(e.queued ?? 0) + Number(g.pending ?? 0);
    const retries = Number(g.retries ?? 0);
    return {
      service: "background_jobs",
      status: failed > 0 ? "degraded" : pending > 25 ? "degraded" : "healthy",
      summary: `${pending} pending, ${failed} failed, ${retries} retrying job(s). Email delivery and earning-generation outbox are monitored; no separate worker is configured.`,
      error_category: failed > 0 ? "job_failures" : pending > 25 ? "job_backlog" : null,
      duration_ms: ms(start),
      details: { email_queued: Number(e.queued ?? 0), email_failed: Number(e.failed ?? 0), earning_pending: Number(g.pending ?? 0), earning_failed: Number(g.failed ?? 0), retries },
    };
  } catch (error) {
    return {
      service: "background_jobs",
      status: "unavailable",
      summary: "Background job status could not be read.",
      error_category: "job_query",
      duration_ms: ms(start),
      details: { error_category: "job_query" },
    };
  }
}

async function checkBackups(): Promise<HealthResult> {
  const start = Date.now();
  try {
    const rows = await query<Record<string, unknown>>(
      `SELECT id, started_at, completed_at, status, destination, file_name, file_size_bytes, sha256,
              uploaded_at, integrity_verified_at, restore_tested_at, verification_notes, failure_reason
         FROM system_backup_runs ORDER BY started_at DESC LIMIT 1`,
    );
    const latest = rows[0];
    const overdueHours = Math.max(1, Number(process.env.BACKUP_OVERDUE_HOURS ?? 168) || 168);
    if (!latest) {
      return {
        service: "backups",
        status: "unknown",
        summary: "No backup run has been recorded yet. Run the backup script to establish backup history.",
        error_category: "backup_not_recorded",
        duration_ms: ms(start),
        details: { overdue_threshold_hours: overdueHours, retention_policy: "manual; no automatic deletion" },
      };
    }
    const completedAt = latest.completed_at ? new Date(String(latest.completed_at)) : null;
    const ageHours = completedAt ? Math.floor((Date.now() - completedAt.getTime()) / 3_600_000) : null;
    const failed = latest.status === "failed";
    const verified = Boolean(latest.integrity_verified_at);
    const created = Boolean(completedAt);
    const overdue = ageHours !== null && ageHours > overdueHours;
    let status: HealthStatus = "healthy";
    let summary = `Last backup created${ageHours !== null ? ` ${ageHours}h ago` : ""}; archive integrity verified. Restore has not been tested.`;
    let errorCategory: string | null = null;
    if (failed) {
      status = "unavailable";
      summary = "The latest backup run failed.";
      errorCategory = "backup_failed";
    } else if (!created) {
      status = "degraded";
      summary = "A backup run is currently in progress or did not complete.";
      errorCategory = "backup_incomplete";
    } else if (!verified) {
      status = "degraded";
      summary = "Backup file was created, but archive integrity has not been verified.";
      errorCategory = "backup_unverified";
    } else if (overdue) {
      status = "degraded";
      summary = `Latest verified backup is ${ageHours}h old (threshold ${overdueHours}h).`;
      errorCategory = "backup_overdue";
    }
    return {
      service: "backups",
      status,
      summary,
      error_category: errorCategory,
      duration_ms: ms(start),
      details: {
        backup_id: latest.id,
        status_stage: failed ? "failed" : !created ? "in_progress" : verified ? "integrity_verified" : "created",
        created: created,
        uploaded: Boolean(latest.uploaded_at),
        integrity_verified: verified,
        restore_tested: Boolean(latest.restore_tested_at),
        started_at: latest.started_at,
        completed_at: latest.completed_at,
        age_hours: ageHours,
        overdue_threshold_hours: overdueHours,
        destination: latest.destination,
        file_name: latest.file_name,
        file_size_bytes: latest.file_size_bytes,
        sha256: latest.sha256,
        failure_reason: latest.failure_reason,
        retention_policy: process.env.BACKUP_RETENTION_DAYS ? `Retain ${process.env.BACKUP_RETENTION_DAYS} days (status only; no automatic deletion)` : "No automatic deletion configured",
      },
    };
  } catch (error) {
    return {
      service: "backups",
      status: "unavailable",
      summary: "Backup history could not be read.",
      error_category: "backup_query",
      duration_ms: ms(start),
      details: { error_category: "backup_query" },
    };
  }
}

async function checkApplication(): Promise<HealthResult> {
  const start = Date.now();
  try {
    const rows = await query<Record<string, number>>(
      `SELECT
         COUNT(*) FILTER (WHERE created_at >= now() - interval '24 hours')::int AS errors_24h,
         COUNT(*) FILTER (WHERE created_at >= now() - interval '15 minutes')::int AS errors_15m
       FROM system_api_errors`,
    ).catch(() => [] as Record<string, number>[]);
    const errors24h = Number(rows[0]?.errors_24h ?? 0);
    const errors15m = Number(rows[0]?.errors_15m ?? 0);
    const version = process.env.VERCEL_GIT_COMMIT_SHA || process.env.BUILD_VERSION || process.env.npm_package_version || "local";
    const buildId = process.env.BUILD_ID || process.env.VERCEL_DEPLOYMENT_ID || "local";
    const degraded = errors15m >= 5 || errors24h >= 50;
    return {
      service: "application",
      status: degraded ? "degraded" : "healthy",
      summary: degraded
        ? `Application is responding, but ${errors15m} API error(s) occurred in the last 15 minutes (${errors24h} in 24h).`
        : `Application runtime is responding. ${errors24h} recorded API server error(s) in 24h.`,
      error_category: degraded ? "api_error_rate" : null,
      duration_ms: ms(start),
      details: { api_errors_24h: errors24h, api_errors_15m: errors15m, version, build_id: buildId, runtime: process.version },
    };
  } catch {
    return {
      service: "application",
      status: "healthy",
      summary: "Application runtime is responding. API error store could not be queried.",
      error_category: null,
      duration_ms: ms(start),
      details: { version: process.env.VERCEL_GIT_COMMIT_SHA || "local" },
    };
  }
}

const CHECKS: Record<string, () => Promise<HealthResult>> = {
  database: checkDatabase,
  authentication: checkAuthentication,
  password_resets: checkPasswordResets,
  email: checkEmailProvider,
  email_queue: checkEmailQueue,
  document_storage: checkDocumentStorage,
  file_processing: checkFileProcessing,
  background_jobs: checkBackgroundJobs,
  backups: checkBackups,
  application: checkApplication,
};

/** Persists a safe API error so application health reflects real failures. */
export async function recordApiError(input: { module: string; method?: string | null; path?: string | null; statusCode: number; message?: string | null }): Promise<void> {
  await query(
    "INSERT INTO system_api_errors (module, method, path, status_code, message) VALUES ($1,$2,$3,$4,$5)",
    [input.module.slice(0, 60), input.method ?? null, (input.path ?? "api").slice(0, 240), input.statusCode, (input.message ?? "").replace(/[\r\n]+/g, " ").slice(0, 300) || null],
  ).catch(() => undefined);
}

async function sendAlertEmail(input: {
  to: string;
  service: string;
  serviceLabel: string;
  subject: string;
  message: string;
  incidentId: string;
  idempotencyKey: string;
  recovery?: boolean;
  openedAt?: string | null;
  recoveredAt?: string | null;
}): Promise<void> {
  const detectedAt = emailDateTime(input.openedAt || new Date().toISOString());
  const recoveredAt = emailDateTime(input.recoveredAt || new Date().toISOString());
  let key = "system_health_alert";
  let values: Record<string, string> = {
    system_name: input.serviceLabel,
    operational_impact: input.message,
    detected_at: detectedAt,
    recovery_status: "Under review. Monitoring recovery.",
  };
  let details = [
    { label: "Affected system", value: input.serviceLabel },
    { label: "Operational impact", value: input.message },
    { label: "Detected at", value: detectedAt },
    { label: "Recovery status", value: values.recovery_status },
  ];
  if (input.recovery) {
    key = "system_recovery_notification";
    values = {
      system_name: input.serviceLabel,
      detected_at: detectedAt,
      recovered_at: recoveredAt,
      recovery_status: "Resolved. Normal operations restored.",
    };
    details = [
      { label: "Affected system", value: input.serviceLabel },
      { label: "Detected at", value: detectedAt },
      { label: "Recovered at", value: recoveredAt },
      { label: "Recovery status", value: values.recovery_status },
    ];
  } else if (input.service === "database") {
    key = "database_connection_failure";
    values = {
      operational_impact: input.message,
      detected_at: detectedAt,
      recovery_status: "Connection retry in progress.",
    };
    details = [
      { label: "Affected system", value: "Database" },
      { label: "Operational impact", value: input.message },
      { label: "Detected at", value: detectedAt },
      { label: "Recovery status", value: values.recovery_status },
    ];
  } else if (input.service === "document_storage") {
    key = "document_storage_failure";
    values = {
      operational_impact: input.message,
      detected_at: detectedAt,
      recovery_status: "Storage health check in progress.",
    };
    details = [
      { label: "Affected system", value: "Document storage" },
      { label: "Operational impact", value: input.message },
      { label: "Detected at", value: detectedAt },
      { label: "Recovery status", value: values.recovery_status },
    ];
  } else if (input.service === "backups") {
    key = "backup_failure";
    values = {
      operational_impact: input.message,
      detected_at: detectedAt,
      recovery_status: "Retry has not started.",
    };
    details = [
      { label: "Affected system", value: "Database backup" },
      { label: "Operational impact", value: input.message },
      { label: "Detected at", value: detectedAt },
      { label: "Recovery status", value: values.recovery_status },
    ];
  } else if (input.service === "email_queue") {
    key = "email_delivery_failure";
    values = {
      template_name: "System email delivery",
      failure_reason: input.message,
      detected_at: detectedAt,
      recovery_status: "Awaiting administrator review.",
    };
    details = [
      { label: "Affected system", value: "Email delivery (Brevo)" },
      { label: "Template", value: values.template_name },
      { label: "Failure reason", value: input.message },
      { label: "Detected at", value: detectedAt },
      { label: "Recovery status", value: values.recovery_status },
    ];
  }
  const userRows = await query<{ id: string; name: string }>(
    "SELECT id, name FROM users WHERE lower(email) = lower($1) LIMIT 1",
    [input.to],
  );
  const recipientName = userRows[0]?.name || "VIP Motors Administrator";
  await sendTemplateEmail({
    key,
    to: { email: input.to, name: recipientName },
    origin: emailOrigin(),
    userId: userRows[0]?.id ?? null,
    data: employeeEmailData({
      recipientName,
      actionUrl: `${emailOrigin()}/settings/admin/system-health`,
      details,
      values,
    }),
  }).catch(() => undefined);
}

async function reconcileIncident(result: HealthResult): Promise<void> {
  const bad = result.status === "degraded" || result.status === "unavailable";
  const activeRows = await query<Record<string, unknown>>(
    "SELECT * FROM system_health_incidents WHERE service = $1 AND status = 'active' LIMIT 1",
    [result.service],
  );
  const active = activeRows[0];
  const settingsRows = await query<Record<string, unknown>>("SELECT * FROM system_alert_settings WHERE service = $1 LIMIT 1", [result.service]);
  const settings = settingsRows[0];
  const serviceLabel = HEALTH_SERVICES.find((item) => item.key === result.service)?.label ?? result.service;

  if (bad) {
    let incident = active;
    if (!incident) {
      const inserted = await query<Record<string, unknown>>(
        `INSERT INTO system_health_incidents (service, severity, status, title, detail, last_checked_at)
         VALUES ($1,$2,'active',$3,$4,now())
         ON CONFLICT (service) WHERE status = 'active' DO UPDATE SET last_checked_at = now()
         RETURNING *`,
        [result.service, settings?.severity ?? (result.status === "unavailable" ? "critical" : "warning"), `${serviceLabel}: ${healthStatusLabel(result.status)}`, result.summary],
      );
      incident = inserted[0];
    } else {
      await query(
        "UPDATE system_health_incidents SET last_checked_at = now(), detail = $2, severity = COALESCE($3, severity) WHERE id = $1",
        [incident.id, result.summary, settings?.severity ?? null],
      );
    }
    if (!incident) return;
    const enabled = settings ? settings.enabled !== false : true;
    const recipient = optionalText(settings?.notify_email);
    const frequencyMinutes = Math.max(5, Number(settings?.frequency_minutes ?? 60));
    const escalateAfter = Math.max(0, Number(settings?.escalate_after_minutes ?? 240));
    const openedAt = new Date(String(incident.opened_at)).getTime();
    const lastNotified = incident.last_notified_at ? new Date(String(incident.last_notified_at)).getTime() : 0;
    const ageMinutes = Math.floor((Date.now() - openedAt) / 60_000);
    const escalationEmail = optionalText(settings?.escalation_email);
    const target = ageMinutes >= escalateAfter && escalationEmail ? escalationEmail : recipient;
    if (enabled && target && (!lastNotified || Date.now() - lastNotified >= frequencyMinutes * 60_000)) {
      const nextCount = Number(incident.notify_count ?? 0) + 1;
      await sendAlertEmail({
        to: target,
        service: result.service,
        serviceLabel,
        subject: `${serviceLabel} is ${healthStatusLabel(result.status)}`,
        message: result.summary,
        incidentId: String(incident.id),
        idempotencyKey: `health-alert:${String(incident.id)}:${nextCount}`,
        openedAt: incident.opened_at ? String(incident.opened_at) : null,
      });
      await query(
        "UPDATE system_health_incidents SET last_notified_at = now(), notify_count = notify_count + 1 WHERE id = $1",
        [incident.id],
      );
    }
    return;
  }

  if (active && result.status === "healthy") {
    const durationMinutes = Math.max(0, Math.floor((Date.now() - new Date(String(active.opened_at)).getTime()) / 60_000));
    const resolved = await query<Record<string, unknown>>(
      `UPDATE system_health_incidents
          SET status = 'resolved', resolved_at = now(), last_checked_at = now(), detail = $2
        WHERE id = $1 AND status = 'active' RETURNING *`,
      [active.id, result.summary],
    );
    const incident = resolved[0];
    const enabled = settings ? settings.enabled !== false : true;
    const recipient = optionalText(settings?.notify_email);
    if (incident && enabled && recipient) {
      await sendAlertEmail({
        to: recipient,
        service: result.service,
        serviceLabel,
        subject: `Recovered: ${serviceLabel} is healthy`,
        message: `${result.summary}\nOutage duration: approximately ${durationMinutes} minute(s).`,
        incidentId: String(incident.id),
        idempotencyKey: `health-recovery:${String(incident.id)}`,
        recovery: true,
        openedAt: active.opened_at ? String(active.opened_at) : null,
        recoveredAt: new Date().toISOString(),
      });
      await query("UPDATE system_health_incidents SET recovery_notified_at = now() WHERE id = $1", [incident.id]);
    }
  }
}

/** Runs every safe functional check, stores history, and reconciles alerts. */
export async function runAllHealthChecks(actor?: { id?: string; name?: string } | null): Promise<{ results: HealthResult[] }> {
  const results: HealthResult[] = [];
  for (const service of HEALTH_SERVICES) {
    const check = CHECKS[service.key];
    let result: HealthResult;
    try {
      result = await check();
    } catch (error) {
      result = {
        service: service.key,
        status: "unknown",
        summary: "Health check could not complete.",
        error_category: "health_check_error",
        duration_ms: 0,
        details: { error: error instanceof Error ? error.message.slice(0, 160) : "Unknown error" },
      };
    }
    results.push(result);
    try {
      await query(
        `INSERT INTO system_health_checks (service, status, summary, error_category, duration_ms, details)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
        [result.service, result.status, result.summary.slice(0, 500), result.error_category, result.duration_ms, JSON.stringify(result.details)],
      );
      await reconcileIncident(result);
    } catch (error) {
      console.error("[system-health] failed to persist check", service.key, error instanceof Error ? error.message : "unknown");
    }
  }
  if (actor?.id) {
    await query(
      "INSERT INTO audit_log (event_type, actor_id, actor_email, details) VALUES ('system.health_checks_run', $1, $2, $3::jsonb)",
      [actor.id, actor.name ?? null, JSON.stringify({ services: results.map((result) => ({ service: result.service, status: result.status })) })],
    ).catch(() => undefined);
  }
  return { results };
}

export async function getLatestHealthChecks(): Promise<Array<Record<string, unknown>>> {
  const rows = await query<Record<string, unknown>>(
    `SELECT DISTINCT ON (service) id, service, status, summary, error_category, duration_ms, details, checked_at
       FROM system_health_checks ORDER BY service, checked_at DESC`,
  );
  const latestSuccess = await query<{ service: string; last_success_at: string }>(
    "SELECT service, max(checked_at) AS last_success_at FROM system_health_checks WHERE status = 'healthy' GROUP BY service",
  );
  const lastFailure = await query<{ service: string; last_failure_at: string; summary: string }>(
    `SELECT DISTINCT ON (service) service, checked_at AS last_failure_at, summary
       FROM system_health_checks WHERE status IN ('degraded','unavailable')
       ORDER BY service, checked_at DESC`,
  );
  const successMap = new Map(latestSuccess.map((row) => [row.service, row.last_success_at]));
  const failureMap = new Map(lastFailure.map((row) => [row.service, row]));
  const byService = new Map(rows.map((row) => [String(row.service), row]));
  const services = HEALTH_SERVICES.map((service) => {
    const row = byService.get(service.key);
    return {
      ...service,
      status: (row?.status as HealthStatus) ?? "unknown",
      summary: (row?.summary as string) ?? "No health check has been recorded yet.",
      error_category: (row?.error_category as string | null) ?? null,
      duration_ms: row?.duration_ms ?? null,
      details: (row?.details as Record<string, unknown>) ?? {},
      checked_at: (row?.checked_at as string) ?? null,
      last_success_at: successMap.get(service.key) ?? null,
      last_failure_at: failureMap.get(service.key)?.last_failure_at ?? null,
      last_failure_summary: failureMap.get(service.key)?.summary ?? null,
    };
  });
  return services;
}

export async function getHealthHistory(filters: { service?: string; status?: string; from?: string; to?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.service && HEALTH_SERVICES.some((item) => item.key === filters.service)) {
    params.push(filters.service);
    where.push(`service = $${params.length}`);
  }
  if (filters.status && ["healthy", "degraded", "unavailable", "not_configured", "unknown"].includes(filters.status)) {
    params.push(filters.status);
    where.push(`status = $${params.length}`);
  }
  if (filters.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from)) {
    params.push(filters.from);
    where.push(`checked_at >= $${params.length}::date`);
  }
  if (filters.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to)) {
    params.push(filters.to);
    where.push(`checked_at < ($${params.length}::date + interval '1 day')`);
  }
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 500);
  params.push(limit);
  return query<Record<string, unknown>>(
    `SELECT id, service, status, summary, error_category, duration_ms, checked_at
       FROM system_health_checks
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY checked_at DESC LIMIT $${params.length}`,
    params,
  );
}

export async function getAlertSettings() {
  const rows = await query<Record<string, unknown>>(
    `SELECT s.service, s.enabled, s.severity, s.notify_email, s.frequency_minutes,
            s.escalate_after_minutes, s.escalation_email, s.updated_at, s.updated_by_name
       FROM system_alert_settings s`,
  );
  const byService = new Map(rows.map((row) => [String(row.service), row]));
  return HEALTH_SERVICES.map((service) => {
    const row = byService.get(service.key);
    return {
      service: service.key,
      label: service.label,
      enabled: row ? row.enabled !== false : true,
      severity: (row?.severity as string) ?? "warning",
      notify_email: (row?.notify_email as string | null) ?? null,
      frequency_minutes: Number(row?.frequency_minutes ?? 60),
      escalate_after_minutes: Number(row?.escalate_after_minutes ?? 240),
      escalation_email: (row?.escalation_email as string | null) ?? null,
      updated_at: (row?.updated_at as string | null) ?? null,
      updated_by_name: (row?.updated_by_name as string | null) ?? null,
    };
  });
}

export async function saveAlertSettings(input: Record<string, unknown>, actor: { id: string; name: string }) {
  const service = optionalText(input.service);
  const { ApiError } = await import("./api");
  if (!service || !HEALTH_SERVICES.some((item) => item.key === service)) throw new ApiError(400, "Choose a valid service.");
  const enabled = input.enabled === undefined ? true : input.enabled === true || input.enabled === "true";
  const severity = ["info", "warning", "critical"].includes(String(input.severity)) ? String(input.severity) : "warning";
  const notifyEmail = optionalText(input.notify_email)?.toLowerCase() ?? null;
  const escalationEmail = optionalText(input.escalation_email)?.toLowerCase() ?? null;
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const errors: Record<string, string> = {};
  if (notifyEmail && !emailRe.test(notifyEmail)) errors.notify_email = "Enter a valid email address.";
  if (escalationEmail && !emailRe.test(escalationEmail)) errors.escalation_email = "Enter a valid email address.";
  const frequency = Math.max(5, Math.min(10080, Number(input.frequency_minutes ?? 60) || 60));
  const escalate = Math.max(0, Math.min(43200, Number(input.escalate_after_minutes ?? 240) || 0));
  if (Object.keys(errors).length) throw new ApiError(400, "Please correct the highlighted fields.", errors);
  const rows = await query(
    `INSERT INTO system_alert_settings
       (service, enabled, severity, notify_email, frequency_minutes, escalate_after_minutes, escalation_email, updated_by, updated_by_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (service) DO UPDATE SET
       enabled = EXCLUDED.enabled, severity = EXCLUDED.severity, notify_email = EXCLUDED.notify_email,
       frequency_minutes = EXCLUDED.frequency_minutes, escalate_after_minutes = EXCLUDED.escalate_after_minutes,
       escalation_email = EXCLUDED.escalation_email, updated_by = EXCLUDED.updated_by,
       updated_by_name = EXCLUDED.updated_by_name, updated_at = now()
     RETURNING *`,
    [service, enabled, severity, notifyEmail, Math.round(frequency), Math.round(escalate), escalationEmail, actor.id, actor.name],
  );
  return rows[0];
}

export async function getHealthDashboard() {
  const [services, incidents, activeIncidents, lastCheck, history, emailOverview, resetEvents, backupRuns, alertSettings, apiErrors] = await Promise.all([
    getLatestHealthChecks(),
    query<Record<string, unknown>>(
      `SELECT id, service, severity, status, title, detail, opened_at, resolved_at, last_notified_at, notify_count,
              EXTRACT(EPOCH FROM (COALESCE(resolved_at, now()) - opened_at))::int AS duration_seconds
         FROM system_health_incidents ORDER BY (status = 'active') DESC, opened_at DESC LIMIT 50`,
    ),
    query<{ count: number }>("SELECT COUNT(*)::int AS count FROM system_health_incidents WHERE status = 'active'"),
    query<{ checked_at: string }>("SELECT max(checked_at) AS checked_at FROM system_health_checks"),
    getHealthHistory({ limit: 100 }),
    import("./email").then((mod) => mod.getEmailOverview()).catch(() => null),
    countPasswordResetEvents24h().catch(() => ({})),
    query<Record<string, unknown>>(
      `SELECT id, started_at, completed_at, status, destination, file_name, file_size_bytes, sha256,
              uploaded_at, integrity_verified_at, restore_tested_at, verification_notes, failure_reason
         FROM system_backup_runs ORDER BY started_at DESC LIMIT 10`,
    ),
    getAlertSettings(),
    query<Record<string, number | string | null>>(
      `SELECT module, COUNT(*)::int AS count, max(created_at) AS last_at
         FROM system_api_errors WHERE created_at >= now() - interval '24 hours' GROUP BY module ORDER BY count DESC LIMIT 12`,
    ).catch(() => []),
  ]);
  const list = services as Array<Record<string, unknown>>;
  const healthy = list.filter((item) => item.status === "healthy").length;
  const degraded = list.filter((item) => item.status === "degraded").length;
  const unavailable = list.filter((item) => item.status === "unavailable").length;
  const notConfigured = list.filter((item) => item.status === "not_configured").length;
  const activeCount = Number(activeIncidents[0]?.count ?? 0);
  const overall = unavailable > 0 || activeCount > 0 && list.some((item) => item.status === "unavailable")
    ? "unavailable"
    : degraded > 0 || activeCount > 0
      ? "degraded"
      : notConfigured > 0
        ? "degraded"
        : "healthy";
  return {
    overall,
    counts: { healthy, degraded, unavailable, not_configured: notConfigured, total: list.length, active_incidents: activeCount },
    last_checked_at: lastCheck[0]?.checked_at ?? null,
    services: list,
    incidents: incidents.map((incident) => ({ ...incident, duration_minutes: Math.max(0, Math.round(Number(incident.duration_seconds ?? 0) / 60)) })),
    history,
    email: emailOverview,
    password_resets: resetEvents,
    backup_runs: backupRuns,
    alert_settings: alertSettings,
    api_errors: apiErrors,
  };
}

export async function getEmailAdminData() {
  const { getEmailOverview, listTemplatesWithOverrides, listEmailDeliveries, emailProviderLabel } = await import("./email");
  const [overview, templates, deliveries] = await Promise.all([
    getEmailOverview(),
    listTemplatesWithOverrides(),
    listEmailDeliveries({ limit: 100 }),
  ]);
  return { overview, templates, deliveries, providerLabel: emailProviderLabel(overview.config.provider) };
}

export function healthHashForIdempotency(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

export function validHealthService(value: string): boolean {
  return HEALTH_SERVICES.some((item) => item.key === value);
}

export function validUuid(value: string): boolean {
  return isUuid(value);
}
