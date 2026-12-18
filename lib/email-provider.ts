import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { query } from "./db";
import {
  credentialsEncryptionAvailable,
  decryptProviderCredential,
  encryptProviderCredential,
  maskProviderCredential,
} from "./email-credentials";

export type BrevoConnectionStatus =
  | "connected"
  | "invalid_api_key"
  | "sender_configuration_issue"
  | "connection_failed"
  | "configuration_missing"
  | "disconnected";

export type ProviderStatus = {
  code: BrevoConnectionStatus | "not_checked";
  label: string;
  message: string;
};

export type EmailProviderAdminView = {
  provider: "brevo";
  configured: boolean;
  active: boolean;
  encryptionConfigured: boolean;
  apiKeyMasked: string | null;
  senderName: string;
  senderEmail: string;
  replyToEmail: string | null;
  configurationVersion: number;
  updatedAt: string | null;
  updatedByName: string | null;
  lastConnectionStatus: BrevoConnectionStatus | null;
  lastConnectionCheckedAt: string | null;
  lastSuccessfulConnectionAt: string | null;
  lastSuccessfulTestEmailAt: string | null;
  lastSuccessfulEmailAt: string | null;
  disconnectedAt: string | null;
  status: ProviderStatus;
};

type SafeRow = {
  provider: string;
  sender_name: string;
  sender_email: string;
  reply_to_email: string | null;
  is_active: boolean;
  configuration_version: number;
  last_connection_status: BrevoConnectionStatus | null;
  last_connection_checked_at: string | null;
  last_successful_connection_at: string | null;
  last_successful_test_email_at: string | null;
  disconnected_at: string | null;
  updated_by: string | null;
  updated_by_name: string | null;
  created_at: string;
  updated_at: string;
};

type SecretRow = SafeRow & { encrypted_api_key: string | null };

type Actor = { id: string; name: string; email?: string | null };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_COLUMNS =
  "provider, sender_name, sender_email, reply_to_email, is_active, configuration_version, last_connection_status, last_connection_checked_at, last_successful_connection_at, last_successful_test_email_at, disconnected_at, updated_by, updated_by_name, created_at, updated_at";

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function brevoApiBase(): string {
  return (process.env.BREVO_API_BASE_URL ?? "https://api.brevo.com").trim().replace(/\/+$/, "") || "https://api.brevo.com";
}

async function brevoRequest(
  path: string,
  apiKey: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; networkError: boolean; body: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`${brevoApiBase()}${path}`, {
      ...init,
      headers: {
        "api-key": apiKey,
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: response.ok, status: response.status, networkError: false, body };
  } catch {
    return { ok: false, status: 0, networkError: true, body: {} };
  } finally {
    clearTimeout(timer);
  }
}

export async function brevoCheckAccount(apiKey: string): Promise<{ ok: boolean; status: number; authFailure: boolean; networkError: boolean }> {
  const result = await brevoRequest("/v3/account", apiKey);
  return {
    ok: result.ok,
    status: result.status,
    authFailure: result.status === 401 || result.status === 403,
    networkError: result.networkError,
  };
}

export async function brevoListSenders(apiKey: string): Promise<{
  ok: boolean;
  status: number;
  authFailure: boolean;
  networkError: boolean;
  senders: Array<{ email: string; name?: string; active?: boolean }>;
}> {
  const result = await brevoRequest("/v3/senders", apiKey);
  const raw = Array.isArray(result.body.senders) ? result.body.senders : [];
  const senders = raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .map((entry) => ({
      email: typeof entry.email === "string" ? entry.email.toLowerCase() : "",
      name: typeof entry.name === "string" ? entry.name : undefined,
      active: typeof entry.active === "boolean" ? entry.active : undefined,
    }))
    .filter((entry) => Boolean(entry.email));
  return {
    ok: result.ok,
    status: result.status,
    authFailure: result.status === 401 || result.status === 403,
    networkError: result.networkError,
    senders,
  };
}

export async function brevoSendTransactionalEmail(
  apiKey: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; providerMessageId?: string; error?: string }> {
  const result = await brevoRequest("/v3/smtp/email", apiKey, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (result.ok) {
    return {
      ok: true,
      providerMessageId: typeof result.body.messageId === "string" ? result.body.messageId : undefined,
    };
  }
  if (result.networkError) return { ok: false, error: "Brevo connection failed. Try again later." };
  if (result.status === 401 || result.status === 403) {
    return { ok: false, error: "Brevo authentication failed. Update the API key in Email & Communications." };
  }
  if (result.status === 400) {
    return { ok: false, error: "Brevo rejected the sender or message configuration." };
  }
  if (result.status === 429) {
    return { ok: false, error: "Brevo rate limit reached. Try again later." };
  }
  return { ok: false, error: "Brevo did not accept the message. Try again later." };
}

async function getProviderSafeRow(): Promise<SafeRow | null> {
  const rows = await query<SafeRow>(
    `SELECT ${SAFE_COLUMNS} FROM email_provider_config_safe WHERE provider = 'brevo' LIMIT 1`,
  );
  return rows[0] ?? null;
}

/** Dedicated credential loader. Only this module reads encrypted_api_key. */
async function getProviderSecretRow(): Promise<SecretRow | null> {
  const rows = await query<SecretRow>(
    `SELECT ${SAFE_COLUMNS}, encrypted_api_key FROM email_provider_config WHERE provider = 'brevo' LIMIT 1`,
  );
  return rows[0] ?? null;
}

export async function loadActiveBrevoProvider(): Promise<{
  exists: boolean;
  active: boolean;
  senderName: string;
  senderEmail: string;
  replyToEmail: string | null;
  apiKey: string | null;
  decryptionFailed: boolean;
  lastConnectionStatus: BrevoConnectionStatus | null;
}> {
  const row = await getProviderSecretRow();
  if (!row) {
    return {
      exists: false,
      active: false,
      senderName: "VIP Motors",
      senderEmail: "tysales26@gmail.com",
      replyToEmail: null,
      apiKey: null,
      decryptionFailed: false,
      lastConnectionStatus: null,
    };
  }
  let apiKey: string | null = null;
  let decryptionFailed = false;
  if (row.encrypted_api_key) {
    try {
      apiKey = decryptProviderCredential(row.encrypted_api_key);
    } catch {
      decryptionFailed = true;
    }
  }
  return {
    exists: true,
    active: row.is_active,
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    replyToEmail: row.reply_to_email,
    apiKey,
    decryptionFailed,
    lastConnectionStatus: row.last_connection_status,
  };
}

export async function getBrevoRuntimeCredential(): Promise<{
  apiKey: string | null;
  source: "database" | "environment" | "none";
  disconnected: boolean;
}> {
  const row = await getProviderSecretRow();
  if (row) {
    if (!row.is_active) return { apiKey: null, source: "database", disconnected: true };
    if (!row.encrypted_api_key) return { apiKey: null, source: "database", disconnected: false };
    try {
      return { apiKey: decryptProviderCredential(row.encrypted_api_key), source: "database", disconnected: false };
    } catch {
      return { apiKey: null, source: "database", disconnected: false };
    }
  }
  const envKey = (process.env.BREVO_API_KEY ?? "").trim();
  return { apiKey: envKey || null, source: envKey ? "environment" : "none", disconnected: false };
}

function statusFromRow(row: SecretRow | null, decryptionOk: boolean): ProviderStatus {
  if (!row || !row.encrypted_api_key) {
    return {
      code: "configuration_missing",
      label: "Configuration Missing",
      message: "No Brevo API key is saved. Enter the API key and save the configuration.",
    };
  }
  if (!credentialsEncryptionAvailable()) {
    return {
      code: "configuration_missing",
      label: "Configuration Missing",
      message: "Secure credential storage is not configured on the server. Contact the system owner.",
    };
  }
  if (!decryptionOk) {
    return {
      code: "configuration_missing",
      label: "Configuration Missing",
      message: "The saved API key cannot be read. Enter the API key again.",
    };
  }
  if (!row.is_active) {
    return {
      code: "disconnected",
      label: "Disconnected",
      message: "Brevo is disconnected. New email delivery is paused. Update the API key to reconnect.",
    };
  }
  switch (row.last_connection_status) {
    case "connected":
      return { code: "connected", label: "Connected", message: "Brevo accepted the API key and the sender is available." };
    case "invalid_api_key":
      return { code: "invalid_api_key", label: "Invalid API Key", message: "Brevo rejected the API key. Update the API key and try again." };
    case "sender_configuration_issue":
      return { code: "sender_configuration_issue", label: "Sender Configuration Issue", message: "Brevo accepted the API key, but the sender address is not active in Brevo." };
    case "connection_failed":
      return { code: "connection_failed", label: "Connection Failed", message: "Could not reach Brevo. Check the network and try again." };
    case "configuration_missing":
      return { code: "configuration_missing", label: "Configuration Missing", message: "No usable Brevo API key is saved. Enter the API key and save the configuration." };
    case "disconnected":
      return { code: "disconnected", label: "Disconnected", message: "Brevo is disconnected. Update the API key to reconnect." };
    default:
      return { code: "not_checked", label: "Not Checked", message: "Connection has not been tested yet. Run Test Connection." };
  }
}

export async function getEmailProviderAdminData(): Promise<EmailProviderAdminView> {
  const [row, lastEmail] = await Promise.all([
    getProviderSecretRow(),
    query<{ sent_at: string | null }>("SELECT max(sent_at) AS sent_at FROM email_deliveries WHERE sent_at IS NOT NULL"),
  ]);
  let apiKeyMasked: string | null = null;
  let decryptionOk = false;
  if (row?.encrypted_api_key) {
    try {
      apiKeyMasked = maskProviderCredential(decryptProviderCredential(row.encrypted_api_key));
      decryptionOk = true;
    } catch {
      apiKeyMasked = "•".repeat(12);
    }
  }
  const status = statusFromRow(row, decryptionOk);
  return {
    provider: "brevo",
    configured: Boolean(row?.encrypted_api_key && decryptionOk),
    active: Boolean(row?.is_active),
    encryptionConfigured: credentialsEncryptionAvailable(),
    apiKeyMasked,
    senderName: row?.sender_name ?? "VIP Motors",
    senderEmail: row?.sender_email ?? "tysales26@gmail.com",
    replyToEmail: row?.reply_to_email ?? null,
    configurationVersion: row?.configuration_version ?? 0,
    updatedAt: row?.updated_at ?? null,
    updatedByName: row?.updated_by_name ?? null,
    lastConnectionStatus: row?.last_connection_status ?? null,
    lastConnectionCheckedAt: row?.last_connection_checked_at ?? null,
    lastSuccessfulConnectionAt: row?.last_successful_connection_at ?? null,
    lastSuccessfulTestEmailAt: row?.last_successful_test_email_at ?? null,
    lastSuccessfulEmailAt: lastEmail[0]?.sent_at ?? null,
    disconnectedAt: row?.disconnected_at ?? null,
    status,
  };
}

export async function saveBrevoConfiguration(
  input: Record<string, unknown>,
  actor: Actor,
  options: { requireKey?: boolean; ip?: string | null } = {},
): Promise<EmailProviderAdminView> {
  const provider = clean(input.provider) || "brevo";
  if (provider !== "brevo") throw new ApiError(400, "Only Brevo is supported.");
  const senderName = clean(input.sender_name).slice(0, 120) || "VIP Motors";
  const senderEmail = clean(input.sender_email).toLowerCase();
  const replyToRaw = clean(input.reply_to_email).toLowerCase();
  const replyToEmail = replyToRaw || null;
  const apiKeyRaw = clean(input.api_key);
  const errors: Record<string, string> = {};
  if (!senderName) errors.sender_name = "Enter a sender name.";
  if (!EMAIL_RE.test(senderEmail)) errors.sender_email = "Enter a valid sender email address.";
  if (replyToEmail && !EMAIL_RE.test(replyToEmail)) errors.reply_to_email = "Enter a valid reply-to email address.";
  if (options.requireKey && !apiKeyRaw) errors.api_key = "Enter a new Brevo API key.";
  if (apiKeyRaw && !/^\S{10,500}$/.test(apiKeyRaw)) errors.api_key = "Enter a valid Brevo API key.";
  if (Object.keys(errors).length) throw new ApiError(400, "Please correct the highlighted fields.", errors);

  const existing = await getProviderSecretRow();
  if (!apiKeyRaw && !existing?.encrypted_api_key) {
    throw new ApiError(400, "Enter the Brevo API key.", { api_key: "Enter the Brevo API key." });
  }
  if (!credentialsEncryptionAvailable()) {
    throw new ApiError(503, "Secure credential storage is not configured on the server. Contact the system owner.");
  }

  let encryptedApiKey: string | null = null;
  let apiKeyChanged = false;
  if (apiKeyRaw) {
    const check = await brevoCheckAccount(apiKeyRaw);
    if (check.networkError || (!check.ok && !check.authFailure)) {
      throw new ApiError(502, "Connection Failed. Could not reach Brevo. Try again.");
    }
    if (check.authFailure || !check.ok) {
      throw new ApiError(400, "Invalid API Key. Check the key in Brevo and try again.", { api_key: "Invalid API Key" });
    }
    encryptedApiKey = encryptProviderCredential(apiKeyRaw);
    apiKeyChanged = true;
  }

  const activate = apiKeyChanged || Boolean(existing?.is_active);
  const rows = await query<SafeRow>(
    `INSERT INTO email_provider_config
       (provider, encrypted_api_key, sender_name, sender_email, reply_to_email, is_active, configuration_version,
        last_connection_status, last_connection_checked_at, disconnected_at, updated_by, updated_by_name)
     VALUES ('brevo', $1, $2, $3, $4, $5, 1, NULL, NULL, NULL, $6, $7)
     ON CONFLICT (provider) DO UPDATE SET
       encrypted_api_key = COALESCE(EXCLUDED.encrypted_api_key, email_provider_config.encrypted_api_key),
       sender_name = EXCLUDED.sender_name,
       sender_email = EXCLUDED.sender_email,
       reply_to_email = EXCLUDED.reply_to_email,
       is_active = EXCLUDED.is_active,
       configuration_version = email_provider_config.configuration_version + 1,
       last_connection_status = NULL,
       last_connection_checked_at = NULL,
       disconnected_at = CASE WHEN $8::boolean THEN NULL ELSE email_provider_config.disconnected_at END,
       updated_by = EXCLUDED.updated_by,
       updated_by_name = EXCLUDED.updated_by_name,
       updated_at = now()
     RETURNING ${SAFE_COLUMNS}`,
    [encryptedApiKey, senderName, senderEmail, replyToEmail, activate, actor.id, actor.name, apiKeyChanged],
  );

  await recordAuditEvent({
    event_type: apiKeyChanged ? "email_provider.api_key_updated" : "email_provider.config_updated",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: {
      provider: "brevo",
      configurationVersion: rows[0]?.configuration_version ?? null,
      senderEmail,
      replyToEmail,
      active: activate,
      apiKeyChanged,
    },
    ip: options.ip ?? null,
  });

  return getEmailProviderAdminData();
}

async function updateConnectionStatus(status: BrevoConnectionStatus): Promise<void> {
  await query(
    "UPDATE email_provider_config SET last_connection_status = $1, last_connection_checked_at = now() WHERE provider = 'brevo'",
    [status],
  );
}

export async function testBrevoConnection(
  actor?: Actor | null,
  ip?: string | null,
): Promise<ProviderStatus & { checkedAt: string }> {
  const checkedAt = new Date().toISOString();
  const row = await getProviderSecretRow();
  if (!row || !row.encrypted_api_key) {
    return {
      code: "configuration_missing",
      label: "Configuration Missing",
      message: "No Brevo API key is saved. Enter the API key and save the configuration.",
      checkedAt,
    };
  }
  if (!row.is_active) {
    await updateConnectionStatus("disconnected");
    return {
      code: "disconnected",
      label: "Disconnected",
      message: "Brevo is disconnected. Update the API key to reconnect.",
      checkedAt,
    };
  }
  if (!credentialsEncryptionAvailable()) {
    await updateConnectionStatus("configuration_missing");
    return {
      code: "configuration_missing",
      label: "Configuration Missing",
      message: "Secure credential storage is not configured on the server. Contact the system owner.",
      checkedAt,
    };
  }
  let apiKey: string;
  try {
    apiKey = decryptProviderCredential(row.encrypted_api_key);
  } catch {
    await updateConnectionStatus("configuration_missing");
    return {
      code: "configuration_missing",
      label: "Configuration Missing",
      message: "The saved API key cannot be read. Enter the API key again.",
      checkedAt,
    };
  }

  const account = await brevoCheckAccount(apiKey);
  if (account.authFailure) {
    await updateConnectionStatus("invalid_api_key");
    return { code: "invalid_api_key", label: "Invalid API Key", message: "Brevo rejected the API key. Update the API key and try again.", checkedAt };
  }
  if (!account.ok || account.networkError) {
    await updateConnectionStatus("connection_failed");
    return { code: "connection_failed", label: "Connection Failed", message: "Could not reach Brevo. Check the network and try again.", checkedAt };
  }

  const senders = await brevoListSenders(apiKey);
  if (senders.authFailure) {
    await updateConnectionStatus("invalid_api_key");
    return { code: "invalid_api_key", label: "Invalid API Key", message: "Brevo rejected the API key. Update the API key and try again.", checkedAt };
  }
  if (!senders.ok || senders.networkError) {
    await updateConnectionStatus("connection_failed");
    return { code: "connection_failed", label: "Connection Failed", message: "Could not reach Brevo. Check the network and try again.", checkedAt };
  }
  const sender = senders.senders.find((entry) => entry.email === row.sender_email.toLowerCase());
  if (!sender || sender.active === false) {
    await updateConnectionStatus("sender_configuration_issue");
    return {
      code: "sender_configuration_issue",
      label: "Sender Configuration Issue",
      message: "Brevo accepted the API key, but the sender address is not active in Brevo.",
      checkedAt,
    };
  }

  await query(
    `UPDATE email_provider_config
        SET last_connection_status = 'connected', last_connection_checked_at = now(), last_successful_connection_at = now()
      WHERE provider = 'brevo'`,
  );
  if (actor?.id) {
    await recordAuditEvent({
      event_type: "email_provider.connection_tested",
      actorId: actor.id,
      actorEmail: actor.email ?? null,
      details: { provider: "brevo", status: "connected" },
      ip: ip ?? null,
    });
  }
  return {
    code: "connected",
    label: "Connected",
    message: "Brevo accepted the API key and the sender is available.",
    checkedAt,
  };
}

export async function disconnectBrevoProvider(actor: Actor, ip?: string | null): Promise<EmailProviderAdminView> {
  const existing = await getProviderSafeRow();
  if (!existing) throw new ApiError(404, "No Brevo configuration exists.");
  const rows = await query<{ configuration_version: number }>(
    `UPDATE email_provider_config
        SET is_active = false, disconnected_at = now(), last_connection_status = 'disconnected',
            last_connection_checked_at = now(), configuration_version = configuration_version + 1,
            updated_by = $1, updated_by_name = $2, updated_at = now()
      WHERE provider = 'brevo'
      RETURNING configuration_version`,
    [actor.id, actor.name],
  );
  await recordAuditEvent({
    event_type: "email_provider.disconnected",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { provider: "brevo", configurationVersion: rows[0]?.configuration_version ?? null },
    ip: ip ?? null,
  });
  return getEmailProviderAdminData();
}

export async function markProviderTestEmailSent(actor: Actor, deliveryId: string, ip?: string | null): Promise<void> {
  await query(
    `UPDATE email_provider_config
        SET last_successful_test_email_at = now(), last_connection_status = 'connected',
            last_connection_checked_at = now(), last_successful_connection_at = now()
      WHERE provider = 'brevo'`,
  );
  await recordAuditEvent({
    event_type: "email_provider.test_email_sent",
    actorId: actor.id,
    actorEmail: actor.email ?? null,
    details: { provider: "brevo", deliveryId, status: "sent" },
    ip: ip ?? null,
  });
}
