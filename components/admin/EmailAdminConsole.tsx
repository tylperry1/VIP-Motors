"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/Badge";

type Row = Record<string, unknown>;
type TemplateItem = {
  type: string;
  label: string;
  group: string;
  critical: boolean;
  preference: string | null;
  defaultSubject: string;
  defaultHeading: string;
  defaultBody: string;
  sampleVariables: Record<string, string>;
  override: Row | null;
};

type ProviderView = {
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
  lastConnectionStatus: string | null;
  lastConnectionCheckedAt: string | null;
  lastConnectionHttpStatus: number | null;
  lastConnectionDiagnostic: string | null;
  lastSuccessfulConnectionAt: string | null;
  lastSuccessfulTestEmailAt: string | null;
  lastSuccessfulEmailAt: string | null;
  disconnectedAt: string | null;
  status: { code: string; label: string; message: string };
};

type ConsoleTab = "overview" | "templates" | "logs" | "settings";

function s(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function dateTime(value: unknown): string {
  return value ? new Date(String(value)).toLocaleString() : "—";
}

function providerTone(code: string): "green" | "yellow" | "red" | "blue" | "slate" {
  if (code === "connected") return "green";
  if (code === "test_mode") return "blue";
  if (["invalid_api_key", "authentication_failed", "provider_unavailable", "connection_failed", "sender_configuration_issue"].includes(code)) return "red";
  return "yellow";
}

function statusTone(status: string): "green" | "yellow" | "red" | "blue" | "slate" {
  if (status === "delivered" || status === "healthy") return "green";
  if (status === "sent" || status === "queued" || status === "sending") return "blue";
  if (status === "failed" || status === "bounced") return "red";
  if (status === "suppressed") return "slate";
  return "yellow";
}

export function EmailAdminConsole({
  initialOverview,
  initialTemplates,
  initialDeliveries,
  providerLabel,
  canManage,
  actorEmail,
  initialProvider = null,
  isMaster = false,
  initialTab = "overview",
}: {
  initialOverview: Row;
  initialTemplates: TemplateItem[];
  initialDeliveries: Row[];
  providerLabel: string;
  canManage: boolean;
  actorEmail: string;
  initialProvider?: ProviderView | null;
  isMaster?: boolean;
  initialTab?: ConsoleTab;
}) {
  const [tab, setTab] = useState<ConsoleTab>(initialTab);
  const [overview, setOverview] = useState(initialOverview);
  const [templates, setTemplates] = useState(initialTemplates);
  const [deliveries, setDeliveries] = useState(initialDeliveries);
  const [selectedType, setSelectedType] = useState(initialTemplates[0]?.type ?? "password_reset");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [logStatus, setLogStatus] = useState("");
  const [logType, setLogType] = useState("");
  const [logSearch, setLogSearch] = useState("");
  const [provider, setProvider] = useState<ProviderView | null>(initialProvider);
  const [senderName, setSenderName] = useState(initialProvider?.senderName ?? "VIP Motors");
  const [senderEmail, setSenderEmail] = useState(initialProvider?.senderEmail ?? "tysales26@gmail.com");
  const [replyToEmail, setReplyToEmail] = useState(initialProvider?.replyToEmail ?? "tysales26@gmail.com");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [testRecipient, setTestRecipient] = useState(actorEmail);
  const [providerBusy, setProviderBusy] = useState(false);

  const config = (overview.config as Row | undefined) ?? {};
  const providerStatus = (overview.providerStatus as { code?: string; label?: string } | undefined) ?? null;
  const counts = (overview.counts as Record<string, number> | undefined) ?? {};
  const selected = templates.find((template) => template.type === selectedType) ?? templates[0];
  const override = (selected?.override as Row | null) ?? null;

  async function reload(next?: { status?: string; type?: string; search?: string }) {
    const params = new URLSearchParams();
    const status = next?.status ?? logStatus;
    const type = next?.type ?? logType;
    const search = next?.search ?? logSearch;
    if (status) params.set("status", status);
    if (type) params.set("type", type);
    if (search) params.set("search", search);
    const response = await fetch(`/api/admin/email${params.toString() ? `?${params.toString()}` : ""}`, { cache: "no-store" });
    const payload = (await response.json().catch(() => ({}))) as { overview?: Row; templates?: TemplateItem[]; deliveries?: Row[]; error?: string };
    if (!response.ok) throw new Error(payload.error ?? "Could not load email data.");
    if (payload.overview) setOverview(payload.overview);
    if (payload.templates) setTemplates(payload.templates);
    if (payload.deliveries) setDeliveries(payload.deliveries);
  }

  async function saveTemplate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {};
    form.forEach((value, key) => { body[key] = value; });
    try {
      const response = await fetch(`/api/admin/email/templates/${selected.type}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as { template?: Row; preview?: { html?: string; text?: string }; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not save the template.");
      setPreviewHtml(payload.preview?.html ?? null);
      setPreviewText(payload.preview?.text ?? null);
      setNotice("Template saved as a new version. Mandatory security language remains enforced.");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the template.");
    } finally {
      setBusy(false);
    }
  }

  async function resetTemplate() {
    if (!selected) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/email/templates/${selected.type}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not reset the template.");
      setNotice("Template reset to the built-in default.");
      setPreviewHtml(null);
      setPreviewText(null);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset the template.");
    } finally {
      setBusy(false);
    }
  }

  async function previewTemplate() {
    if (!selected) return;
    setError(null);
    setBusy(true);
    try {
      const response = await fetch("/api/admin/email/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preview_only: true, type: selected.type }),
      });
      const payload = (await response.json().catch(() => ({}))) as { preview?: { html?: string; text?: string }; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not render preview.");
      setPreviewHtml(payload.preview?.html ?? null);
      setPreviewText(payload.preview?.text ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not render preview.");
    } finally {
      setBusy(false);
    }
  }

  async function sendTest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/admin/email/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: s(form.get("to")) || actorEmail }),
      });
      const payload = (await response.json().catch(() => ({}))) as { result?: { status?: string; error?: string }; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not send test email.");
      setNotice(`Test email queued. Status: ${payload.result?.status ?? "queued"}${payload.result?.error ? ` — ${payload.result.error}` : ""}. Provider acceptance is not confirmed delivery.`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send test email.");
    } finally {
      setBusy(false);
    }
  }

  async function retryDelivery(id: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/email/deliveries/${id}/retry`, { method: "POST" });
      const payload = (await response.json().catch(() => ({}))) as { status?: string; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not retry the email.");
      setNotice(`Retry finished with status: ${payload.status ?? "queued"}${payload.error ? ` — ${payload.error}` : ""}.`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not retry the email.");
    } finally {
      setBusy(false);
    }
  }

  async function processQueue() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const response = await fetch("/api/admin/email?action=process", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as { processed?: number; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not process the queue.");
      setNotice(`Processed ${payload.processed ?? 0} due email(s).`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not process the queue.");
    } finally {
      setBusy(false);
    }
  }

  async function runQueueAction(action: string, label: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/email?action=${encodeURIComponent(action)}`, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as { queued?: number; processed?: number; error?: string };
      if (!response.ok) throw new Error(payload.error ?? `Could not ${label}.`);
      setNotice(`${label}: ${payload.queued ?? payload.processed ?? 0} email(s) queued or processed.`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not ${label}.`);
    } finally {
      setBusy(false);
    }
  }

  async function sendAnnouncement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const response = await fetch("/api/admin/email/announcement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: s(form.get("subject")), message: s(form.get("message")) }),
      });
      const payload = (await response.json().catch(() => ({}))) as { queued?: number; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not queue the announcement.");
      setNotice(`Announcement queued for ${payload.queued ?? 0} employee(s) who allow announcements.`);
      formElement.reset();
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not queue the announcement.");
    } finally {
      setBusy(false);
    }
  }

  function applyProvider(next: ProviderView | null | undefined) {
    if (!next) return;
    setProvider(next);
    setSenderName(next.senderName);
    setSenderEmail(next.senderEmail);
    setReplyToEmail(next.replyToEmail ?? next.senderEmail);
  }

  async function runProviderAction(
    body: Record<string, unknown>,
    onSuccess?: (payload: { provider?: ProviderView; result?: { label?: string; message?: string; code?: string; status?: string } }) => void,
  ) {
    setError(null);
    setNotice(null);
    setProviderBusy(true);
    try {
      let response: Response;
      try {
        response = await fetch("/api/admin/email/provider", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          cache: "no-store",
        });
      } catch {
        throw new Error("Could not reach the server. Try again.");
      }
      const payload = (await response.json().catch(() => ({}))) as {
        provider?: ProviderView;
        result?: { label?: string; message?: string; code?: string; status?: string };
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "Could not complete the request. Try again.");
      if (payload.provider) applyProvider(payload.provider);
      onSuccess?.(payload);
      await reload().catch(() => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete the request. Try again.");
    } finally {
      setProviderBusy(false);
    }
  }

  async function saveProviderConfiguration(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (providerBusy) return;
    const apiKey = apiKeyInput.trim();
    await runProviderAction(
      {
        action: "save",
        provider: "brevo",
        sender_name: senderName,
        sender_email: senderEmail,
        reply_to_email: replyToEmail,
        ...(apiKey ? { api_key: apiKey } : {}),
      },
      (payload) => {
        setApiKeyInput("");
        setNotice(payload.provider?.configured ? "Configuration saved. The API key is encrypted and will not be shown again." : "Configuration saved.");
      },
    );
  }

  async function updateProviderApiKey() {
    if (providerBusy) return;
    const apiKey = apiKeyInput.trim();
    if (!apiKey) {
      setError("Enter a new Brevo API key before choosing Update API Key.");
      setNotice(null);
      return;
    }
    await runProviderAction(
      {
        action: "update_key",
        provider: "brevo",
        sender_name: senderName,
        sender_email: senderEmail,
        reply_to_email: replyToEmail,
        api_key: apiKey,
      },
      () => {
        setApiKeyInput("");
        setNotice("API key validated and updated. The new key is encrypted and will not be shown again.");
      },
    );
  }

  async function testProviderConnection() {
    if (providerBusy) return;
    await runProviderAction({ action: "test_connection" }, (payload) => {
      const result = payload.result;
      setNotice(`Connection result: ${result?.label ?? "Checked"}. ${result?.message ?? "Connection check finished."}`);
    });
  }

  async function sendProviderTestEmailAction() {
    if (providerBusy) return;
    const to = testRecipient.trim();
    if (!to) {
      setError("Enter a test recipient email address.");
      setNotice(null);
      return;
    }
    await runProviderAction({ action: "test_email", to }, () => {
      setNotice("Brevo accepted the test email. Check the recipient inbox. Provider acceptance is not confirmed delivery.");
    });
  }

  async function disconnectProvider() {
    if (providerBusy) return;
    if (!window.confirm("Disconnect Brevo? New email delivery will pause until you reconnect.")) return;
    await runProviderAction({ action: "disconnect" }, () => {
      setNotice("Brevo disconnected. New email delivery is paused. Templates, delivery history and queued emails are preserved.");
    });
  }

  const tabs: Array<[ConsoleTab, string]> = [
    ["overview", "Email Overview"],
    ["templates", "Templates"],
    ["logs", "Delivery Logs"],
    ["settings", "Notification Settings"],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Email and communications sections">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`inline-flex min-h-[44px] items-center rounded-full border px-3.5 text-[13px] font-semibold lg:min-h-[38px] lg:px-3 lg:text-xs ${tab === key ? "border-brand-300 bg-brand-50 text-brand-800" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
            {label}
          </button>
        ))}
      </div>

      {error ? <div role="alert" className="break-words rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}
      {notice ? <div role="status" className="break-words rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</div> : null}

      {tab === "overview" ? (
        <>
          {isMaster && provider ? (
            <div className="space-y-4">
              {!provider.encryptionConfigured ? (
                <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Secure credential storage is not configured on the server. Contact the system owner before saving an API key.
                </div>
              ) : null}
              {provider.configured && !provider.active ? (
                <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Brevo is disconnected. New email delivery is paused and queued emails will wait until you reconnect. Templates and delivery history are preserved.
                </div>
              ) : null}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
                <div className="card p-4">
                  <h2 className="text-sm font-semibold text-slate-900">BREVO API CONFIGURATION</h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    Manage the Brevo integration here. The API key is encrypted before storage and is never shown again. Only Master Admin can change these settings.
                  </p>
                  <form onSubmit={saveProviderConfiguration} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="brevo-provider" className="label">Provider</label>
                      <input id="brevo-provider" className="input" value="Brevo" readOnly disabled />
                    </div>
                    <div>
                      <label htmlFor="brevo-api-key" className="label">API Key</label>
                      <input
                        id="brevo-api-key"
                        type="password"
                        className="input"
                        value={apiKeyInput}
                        onChange={(event) => setApiKeyInput(event.target.value)}
                        placeholder={provider.apiKeyMasked ? `Saved key: ${provider.apiKeyMasked}. Enter a new key to replace it.` : "Enter Brevo API key"}
                        autoComplete="new-password"
                        spellCheck={false}
                        disabled={providerBusy}
                      />
                      <p className="mt-1 text-[11px] text-slate-500">
                        {provider.apiKeyMasked ? `Saved API key: ${provider.apiKeyMasked}. It is never shown again.` : "No API key saved yet."}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Use a Brevo API v3 key (usually starts with xkeysib-), not an SMTP key. Spaces and line breaks are removed automatically.
                      </p>
                    </div>
                    <div>
                      <label htmlFor="brevo-sender-name" className="label">Sender Name</label>
                      <input id="brevo-sender-name" className="input" value={senderName} onChange={(event) => setSenderName(event.target.value)} maxLength={120} disabled={providerBusy} />
                    </div>
                    <div>
                      <label htmlFor="brevo-sender-email" className="label">Sender Email</label>
                      <input id="brevo-sender-email" type="email" className="input" value={senderEmail} onChange={(event) => setSenderEmail(event.target.value)} maxLength={320} disabled={providerBusy} />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="brevo-reply-to" className="label">Reply-To Email</label>
                      <input id="brevo-reply-to" type="email" className="input" value={replyToEmail} onChange={(event) => setReplyToEmail(event.target.value)} maxLength={320} disabled={providerBusy} />
                      <p className="mt-1 text-[11px] text-slate-500">If Reply-To matches the sender, Brevo automatically omits Reply-To to protect deliverability.</p>
                    </div>
                    <div className="sm:col-span-2 flex flex-wrap gap-2">
                      <button type="submit" className="btn-primary" disabled={providerBusy}>{providerBusy ? "Working…" : "Save Configuration"}</button>
                      <button type="button" className="btn-secondary" onClick={updateProviderApiKey} disabled={providerBusy || !apiKeyInput.trim()}>Update API Key</button>
                      <button type="button" className="btn-secondary" onClick={testProviderConnection} disabled={providerBusy}>Test Connection</button>
                      <button type="button" className="btn-secondary" onClick={disconnectProvider} disabled={providerBusy || !provider.configured || !provider.active}>Disconnect Provider</button>
                    </div>
                  </form>
                  <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-end">
                    <div className="min-w-0 flex-1">
                      <label htmlFor="brevo-test-recipient" className="label">Test recipient email</label>
                      <input id="brevo-test-recipient" type="email" className="input" value={testRecipient} onChange={(event) => setTestRecipient(event.target.value)} placeholder="recipient@example.com" disabled={providerBusy} />
                    </div>
                    <button type="button" className="btn-secondary" onClick={sendProviderTestEmailAction} disabled={providerBusy || !provider.configured || !provider.active}>Send Test Email</button>
                  </div>
                </div>
                <div className="card p-4">
                  <h2 className="text-sm font-semibold text-slate-900">Email Provider Status</h2>
                  <dl className="mt-3 space-y-2 text-xs">
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Email Provider</dt><dd className="font-semibold text-slate-900">Brevo</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Connection</dt><dd><Badge tone={providerTone(provider.status.code)}>{provider.status.label}</Badge></dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Last Brevo HTTP Status</dt><dd className="text-right font-medium text-slate-800">{provider.lastConnectionHttpStatus ?? "—"}</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Sender</dt><dd className="text-right font-medium text-slate-800">{provider.senderName} &lt;{provider.senderEmail}&gt;</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Last Test</dt><dd className="text-right font-medium text-slate-800">{dateTime(provider.lastSuccessfulTestEmailAt)}</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Last Email Sent</dt><dd className="text-right font-medium text-slate-800">{dateTime(provider.lastSuccessfulEmailAt)}</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Last Successful Connection</dt><dd className="text-right font-medium text-slate-800">{dateTime(provider.lastSuccessfulConnectionAt)}</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Last Configuration Update</dt><dd className="text-right font-medium text-slate-800">{dateTime(provider.updatedAt)}{provider.updatedByName ? ` · ${provider.updatedByName}` : ""}</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Saved API Key</dt><dd className="text-right font-mono text-[11px] text-slate-700">{provider.apiKeyMasked ?? "Not saved"}</dd></div>
                  </dl>
                  <p className="mt-3 text-[11px] leading-relaxed text-slate-500">{provider.status.message}</p>
                  {provider.lastConnectionDiagnostic ? (
                    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-700">
                      <p className="font-semibold text-slate-800">Last connection diagnostic</p>
                      <p className="mt-1 break-words">{provider.lastConnectionDiagnostic}</p>
                    </div>
                  ) : null}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Link href="/settings/admin/email?tab=templates" className="btn-secondary">Email Templates</Link>
                    <Link href="/settings/admin/email?tab=logs" className="btn-secondary">Delivery Logs</Link>
                    <Link href="/settings/admin/email?tab=settings" className="btn-secondary">Notification Settings</Link>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {[
              ["queued", "Queued"], ["sending", "Sending"], ["sent", "Accepted by provider"], ["delivered", "Confirmed delivered"],
              ["failed", "Failed"], ["bounced", "Bounced"], ["suppressed", "Suppressed"], ["failed24h", "Failed (24h)"],
            ].map(([key, label]) => (
              <div key={key} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                <p className="mt-0.5 text-lg font-bold text-slate-900">{counts[key] ?? 0}</p>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="card p-4">
              <h2 className="text-sm font-semibold text-slate-900">Provider Configuration Status</h2>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Provider</dt><dd className="font-semibold text-slate-900">{providerLabel}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Connection status</dt><dd><Badge tone={providerTone(providerStatus?.code ?? "")}>{providerStatus?.label ?? (config.providerConfigured ? "Not Checked" : "Configuration Missing")}</Badge></dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Provider configured</dt><dd><Badge tone={config.providerConfigured ? "green" : "yellow"}>{config.providerConfigured ? "Configured" : "Not Configured"}</Badge></dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">From address</dt><dd className="text-right font-medium text-slate-800">{s(config.fromAddress)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Canonical APP_URL</dt><dd className="text-right font-medium text-slate-800">{s(config.appUrl) || "Not configured"}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Webhook signing secret</dt><dd><Badge tone={config.webhookConfigured ? "green" : "yellow"}>{config.webhookConfigured ? "Configured" : "Not Configured"}</Badge></dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Test mode</dt><dd className="font-medium text-slate-800">{config.usingConsoleProvider ? "Console adapter (no external delivery)" : "No"}</dd></div>
              </dl>
              <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
                Secrets are never displayed. &quot;Accepted by provider&quot; means the provider accepted the API request; &quot;Confirmed delivered&quot; requires a verified webhook event.
              </p>
            </div>
            <div className="card p-4">
              <h2 className="text-sm font-semibold text-slate-900">Recent Activity</h2>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Last accepted by provider</dt><dd className="font-medium text-slate-800">{s(overview.lastSentAt) ? new Date(s(overview.lastSentAt)).toLocaleString() : "—"}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Last confirmed delivery</dt><dd className="font-medium text-slate-800">{s(overview.lastDeliveredAt) ? new Date(s(overview.lastDeliveredAt)).toLocaleString() : "—"}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Last provider webhook</dt><dd className="font-medium text-slate-800">{s(overview.lastWebhookAt) ? new Date(s(overview.lastWebhookAt)).toLocaleString() : "—"}</dd></div>
              </dl>
              {canManage ? (
                <div className="mt-4 space-y-3">
                  <form onSubmit={sendTest} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <label htmlFor="test-email-to" className="label">Test email recipient (authorized address)</label>
                      <input id="test-email-to" name="to" type="email" className="input" defaultValue={actorEmail} />
                    </div>
                    <button type="submit" className="btn-secondary" disabled={busy}>Send Test Email</button>
                  </form>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn-secondary" onClick={processQueue} disabled={busy}>Process Due Queue</button>
                    <button type="button" className="btn-secondary" onClick={() => void runQueueAction("deadline-reminders", "Deadline reminders")} disabled={busy}>Send Deadline Reminders</button>
                    <button type="button" className="btn-secondary" onClick={() => void runQueueAction("missing-documents", "Missing document reminders")} disabled={busy}>Send Document Reminders</button>
                    <button type="button" className="btn-secondary" onClick={() => void runQueueAction("weekly-summaries", "Weekly summaries")} disabled={busy}>Send Weekly Summaries</button>
                  </div>
                </div>
              ) : <p className="mt-3 text-xs text-slate-500">Test sending and queue processing require explicit email administration permission.</p>}
            </div>
          </div>
          <div className="card p-4">
            <h2 className="text-sm font-semibold text-slate-900">Recent Failed Emails</h2>
            {((overview.recentFailed as Row[] | undefined) ?? []).length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No failed email deliveries.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {((overview.recentFailed as Row[] | undefined) ?? []).map((item) => (
                  <li key={s(item.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-red-900">{s(item.email_type)} → {s(item.to_email)}</p>
                      <p className="text-red-700">{s(item.failure_reason) || "Unknown failure"} · retries {s(item.retry_count)}</p>
                    </div>
                    {canManage ? <button type="button" className="btn-secondary" onClick={() => retryDelivery(s(item.id))} disabled={busy}>Retry</button> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}

      {tab === "templates" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <div className="card max-h-[420px] overflow-y-auto p-2 lg:max-h-[640px]">
            {["Authentication", "Title Operations", "Employee Operations"].map((group) => (
              <div key={group} className="mb-2">
                <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{group}</p>
                {templates.filter((template) => template.group === group).map((template) => (
                  <button key={template.type} type="button" onClick={() => { setSelectedType(template.type); setPreviewHtml(null); setPreviewText(null); }} className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] lg:min-h-[36px] lg:px-2 lg:text-xs ${selectedType === template.type ? "bg-brand-50 font-semibold text-brand-800" : "text-slate-700 hover:bg-slate-50"}`}>
                    <span className="min-w-0 break-words">{template.label}</span>
                    {template.critical ? <Badge tone="red">Required</Badge> : template.override ? <Badge tone="blue">Custom</Badge> : null}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="card p-4">
            {selected ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">{selected.label}</h2>
                    <p className="text-xs text-slate-500">{selected.type} · version {s(override?.version) || "1 (default)"} {selected.critical ? "· Mandatory security language enforced" : "· Respects employee notification preferences"}</p>
                  </div>
                  <button type="button" className="btn-secondary" onClick={previewTemplate} disabled={busy}>Preview</button>
                </div>
                {!canManage ? <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">Only Master Admin or explicitly authorized administrators can edit global templates.</p> : null}
                <form onSubmit={saveTemplate} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2"><label className="label">Subject</label><input name="subject" className="input" defaultValue={s(override?.subject) || selected.defaultSubject} disabled={!canManage} /></div>
                  <div className="sm:col-span-2"><label className="label">Heading</label><input name="heading" className="input" defaultValue={s(override?.heading) || selected.defaultHeading} disabled={!canManage} /></div>
                  <div className="sm:col-span-2"><label className="label">Body (plain text with {"{{variables}}"})</label><textarea name="body" className="input min-h-[180px] font-mono text-xs" defaultValue={s(override?.body) || selected.defaultBody} disabled={!canManage} /></div>
                  <div><label className="label">Logo URL (https)</label><input name="logo_url" className="input" defaultValue={s(override?.logo_url)} disabled={!canManage} /></div>
                  <div><label className="label">Reply-to address</label><input name="reply_to" type="email" className="input" defaultValue={s(override?.reply_to)} disabled={!canManage} /></div>
                  <div><label className="label">Footer</label><input name="footer_text" className="input" defaultValue={s(override?.footer_text)} disabled={!canManage} /></div>
                  <div><label className="label">Support contact</label><input name="support_contact" className="input" defaultValue={s(override?.support_contact)} disabled={!canManage} /></div>
                  <div className="sm:col-span-2 flex flex-wrap gap-2">
                    {canManage ? <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save Template"}</button> : null}
                    {canManage && override ? <button type="button" className="btn-secondary" onClick={resetTemplate} disabled={busy}>Reset to Default</button> : null}
                  </div>
                </form>
                <p className="mt-3 text-[11px] text-slate-500">Available variables: {Object.keys(selected.sampleVariables).map((key) => `{{${key}}}`).join(", ")}. Dynamic values are HTML-escaped; scripts and unsafe markup are not rendered.</p>
                {previewHtml ? (
                  <div className="mt-4">
                    <p className="mb-2 text-xs font-semibold text-slate-700">Rendered Preview</p>
                    <iframe title="Email preview" sandbox="" srcDoc={previewHtml} className="h-[420px] w-full rounded-lg border border-slate-200 bg-white" />
                    {previewText ? <pre className="mt-2 max-h-[160px] overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-[11px] text-slate-600">{previewText}</pre> : null}
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {tab === "logs" ? (
        <div className="card p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
            <div className="w-full sm:w-auto">
              <label htmlFor="log-status" className="label">Status</label>
              <select id="log-status" className="input" value={logStatus} onChange={(event) => setLogStatus(event.target.value)}>
                <option value="">All statuses</option>
                {["queued", "sending", "sent", "delivered", "bounced", "failed", "suppressed"].map((status) => <option key={status} value={status}>{status}</option>)}
              </select>
            </div>
            <div className="w-full sm:w-auto">
              <label htmlFor="log-type" className="label">Email type</label>
              <select id="log-type" className="input" value={logType} onChange={(event) => setLogType(event.target.value)}>
                <option value="">All types</option>
                {templates.map((template) => <option key={template.type} value={template.type}>{template.label}</option>)}
              </select>
            </div>
            <div className="w-full sm:min-w-[180px] sm:flex-1">
              <label htmlFor="log-search" className="label">Search recipient, subject or provider ID</label>
              <input id="log-search" className="input" value={logSearch} onChange={(event) => setLogSearch(event.target.value)} />
            </div>
            <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => reload().catch((err) => setError(err instanceof Error ? err.message : "Could not load logs."))} disabled={busy}>Apply Filters</button>
          </div>
          <div className="mt-4 space-y-3 lg:hidden">
            {deliveries.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-6 text-center text-sm text-slate-500">No email deliveries match these filters.</div>
            ) : (
              deliveries.map((delivery) => (
                <article key={s(delivery.id)} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-all text-sm font-semibold text-slate-900">{s(delivery.to_email)}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">{dateTime(delivery.created_at)}</p>
                    </div>
                    <Badge tone={statusTone(s(delivery.status))}>{s(delivery.status)}</Badge>
                  </div>
                  <dl className="mt-3 grid grid-cols-1 gap-x-3 gap-y-2 text-xs min-[420px]:grid-cols-2">
                    <div className="min-w-0">
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Type</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{s(delivery.email_type)}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Retries</dt>
                      <dd className="mt-0.5 text-slate-700">{s(delivery.retry_count)}/{s(delivery.max_retries)}</dd>
                    </div>
                    <div className="min-w-0 min-[420px]:col-span-2">
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Subject</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{s(delivery.subject) || "—"}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Provider ID</dt>
                      <dd className="mt-0.5 break-all font-mono text-[11px] text-slate-600">{s(delivery.provider_message_id) || "—"}</dd>
                    </div>
                    {s(delivery.failure_reason) ? (
                      <div className="min-w-0">
                        <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Failure</dt>
                        <dd className="mt-0.5 break-words text-red-600">{s(delivery.failure_reason)}</dd>
                      </div>
                    ) : null}
                  </dl>
                  {canManage && ["failed", "queued", "suppressed"].includes(s(delivery.status)) ? (
                    <div className="mt-3 border-t border-slate-100 pt-3">
                      <button type="button" className="btn-secondary w-full" onClick={() => retryDelivery(s(delivery.id))} disabled={busy}>Retry</button>
                    </div>
                  ) : null}
                </article>
              ))
            )}
          </div>
          <div className="mt-4 hidden overflow-x-auto lg:block">
            <table className="min-w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-2 py-2">Created</th><th className="px-2 py-2">Recipient</th><th className="px-2 py-2">Type</th>
                  <th className="px-2 py-2">Subject</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Retries</th>
                  <th className="px-2 py-2">Provider ID</th><th className="px-2 py-2">Failure</th><th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deliveries.map((delivery) => (
                  <tr key={s(delivery.id)}>
                    <td className="px-2 py-2 text-slate-500">{new Date(s(delivery.created_at)).toLocaleString()}</td>
                    <td className="max-w-[160px] break-all px-2 py-2 text-slate-800">{s(delivery.to_email)}</td>
                    <td className="break-words px-2 py-2 text-slate-600">{s(delivery.email_type)}</td>
                    <td className="max-w-[150px] truncate px-2 py-2 text-slate-700" title={s(delivery.subject)}>{s(delivery.subject)}</td>
                    <td className="px-2 py-2"><Badge tone={statusTone(s(delivery.status))}>{s(delivery.status)}</Badge></td>
                    <td className="px-2 py-2 text-slate-600">{s(delivery.retry_count)}/{s(delivery.max_retries)}</td>
                    <td className="max-w-[96px] truncate px-2 py-2 font-mono text-[10px] text-slate-500" title={s(delivery.provider_message_id)}>{s(delivery.provider_message_id) || "—"}</td>
                    <td className="max-w-[150px] truncate px-2 py-2 text-red-600" title={s(delivery.failure_reason)}>{s(delivery.failure_reason) || "—"}</td>
                    <td className="px-2 py-2">
                      {canManage && ["failed", "queued", "suppressed"].includes(s(delivery.status)) ? (
                        <button type="button" className="btn-secondary" onClick={() => retryDelivery(s(delivery.id))} disabled={busy}>Retry</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {deliveries.length === 0 ? <tr><td colSpan={9} className="px-2 py-6 text-center text-slate-500">No email deliveries match these filters.</td></tr> : null}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] text-slate-500">Logs exclude email bodies and reset links. Template version, provider message ID, timestamps and failure reason are retained.</p>
        </div>
      ) : null}

      {tab === "settings" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="card p-4">
            <h2 className="text-sm font-semibold text-slate-900">Employee Notification Preferences</h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Employees manage noncritical notification preferences from their own Account Settings. Authentication, password reset, invitation and account-security emails cannot be disabled.
            </p>
            <Link href="/settings/account" className="btn-secondary mt-3">Open Account Notification Preferences</Link>
          </div>
          <div className="card p-4">
            <h2 className="text-sm font-semibold text-slate-900">Administrative Announcement</h2>
            <p className="mt-1 text-xs text-slate-500">Queues an announcement through the centralized email service for active employees who allow announcements.</p>
            {canManage ? (
              <form onSubmit={sendAnnouncement} className="mt-3 space-y-3">
                <div><label className="label">Subject</label><input name="subject" className="input" required maxLength={180} /></div>
                <div><label className="label">Message</label><textarea name="message" className="input min-h-[100px]" required maxLength={4000} /></div>
                <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Queueing…" : "Queue Announcement"}</button>
              </form>
            ) : <p className="mt-3 text-xs text-slate-500">Requires explicit email administration permission.</p>}
          </div>
        </div>
      ) : null}
    </div>
  );
}
