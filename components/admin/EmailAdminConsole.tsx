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

function s(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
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
}: {
  initialOverview: Row;
  initialTemplates: TemplateItem[];
  initialDeliveries: Row[];
  providerLabel: string;
  canManage: boolean;
  actorEmail: string;
}) {
  const [tab, setTab] = useState<"overview" | "templates" | "logs" | "settings">("overview");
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

  const tabs: Array<[typeof tab, string]> = [
    ["overview", "Email Overview"],
    ["templates", "Templates"],
    ["logs", "Delivery Logs"],
    ["settings", "Notification Settings"],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={`inline-flex min-h-[38px] items-center rounded-full border px-3 text-xs font-semibold ${tab === key ? "border-brand-300 bg-brand-50 text-brand-800" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
            {label}
          </button>
        ))}
      </div>

      {error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}
      {notice ? <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</div> : null}

      {tab === "overview" ? (
        <>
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
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Connection status</dt><dd><Badge tone={providerStatus?.code === "connected" ? "green" : providerStatus?.code === "test_mode" ? "blue" : providerStatus?.code === "authentication_failed" || providerStatus?.code === "provider_unavailable" ? "red" : "yellow"}>{providerStatus?.label ?? (config.providerConfigured ? "Not Checked" : "Configuration Missing")}</Badge></dd></div>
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
          <div className="card max-h-[640px] overflow-y-auto p-2">
            {["Authentication", "Title Operations", "Employee Operations"].map((group) => (
              <div key={group} className="mb-2">
                <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{group}</p>
                {templates.filter((template) => template.group === group).map((template) => (
                  <button key={template.type} type="button" onClick={() => { setSelectedType(template.type); setPreviewHtml(null); setPreviewText(null); }} className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-xs ${selectedType === template.type ? "bg-brand-50 font-semibold text-brand-800" : "text-slate-700 hover:bg-slate-50"}`}>
                    <span>{template.label}</span>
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
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="log-status" className="label">Status</label>
              <select id="log-status" className="input" value={logStatus} onChange={(event) => setLogStatus(event.target.value)}>
                <option value="">All statuses</option>
                {["queued", "sending", "sent", "delivered", "bounced", "failed", "suppressed"].map((status) => <option key={status} value={status}>{status}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="log-type" className="label">Email type</label>
              <select id="log-type" className="input" value={logType} onChange={(event) => setLogType(event.target.value)}>
                <option value="">All types</option>
                {templates.map((template) => <option key={template.type} value={template.type}>{template.label}</option>)}
              </select>
            </div>
            <div className="min-w-[180px] flex-1">
              <label htmlFor="log-search" className="label">Search recipient, subject or provider ID</label>
              <input id="log-search" className="input" value={logSearch} onChange={(event) => setLogSearch(event.target.value)} />
            </div>
            <button type="button" className="btn-secondary" onClick={() => reload().catch((err) => setError(err instanceof Error ? err.message : "Could not load logs."))} disabled={busy}>Apply Filters</button>
          </div>
          <div className="mt-4 overflow-x-auto">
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
                    <td className="whitespace-nowrap px-2 py-2 text-slate-500">{new Date(s(delivery.created_at)).toLocaleString()}</td>
                    <td className="px-2 py-2 text-slate-800">{s(delivery.to_email)}</td>
                    <td className="px-2 py-2 text-slate-600">{s(delivery.email_type)}</td>
                    <td className="max-w-[220px] truncate px-2 py-2 text-slate-700" title={s(delivery.subject)}>{s(delivery.subject)}</td>
                    <td className="px-2 py-2"><Badge tone={statusTone(s(delivery.status))}>{s(delivery.status)}</Badge></td>
                    <td className="px-2 py-2 text-slate-600">{s(delivery.retry_count)}/{s(delivery.max_retries)}</td>
                    <td className="max-w-[140px] truncate px-2 py-2 font-mono text-[10px] text-slate-500" title={s(delivery.provider_message_id)}>{s(delivery.provider_message_id) || "—"}</td>
                    <td className="max-w-[220px] truncate px-2 py-2 text-red-600" title={s(delivery.failure_reason)}>{s(delivery.failure_reason) || "—"}</td>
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
