"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/Badge";

type Row = Record<string, unknown>;
type Service = {
  key: string;
  label: string;
  description: string;
  status: string;
  summary: string;
  error_category: string | null;
  duration_ms: number | null;
  details: Row;
  checked_at: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_failure_summary: string | null;
};
type AlertSetting = {
  service: string;
  label: string;
  enabled: boolean;
  severity: string;
  notify_email: string | null;
  frequency_minutes: number;
  escalate_after_minutes: number;
  escalation_email: string | null;
};

function s(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function labelFor(status: string): string {
  if (status === "healthy") return "Healthy";
  if (status === "degraded") return "Degraded";
  if (status === "unavailable") return "Unavailable";
  if (status === "not_configured") return "Not Configured";
  return "Unknown";
}

function toneFor(status: string): "green" | "yellow" | "red" | "slate" | "blue" {
  if (status === "healthy") return "green";
  if (status === "degraded") return "yellow";
  if (status === "unavailable") return "red";
  if (status === "not_configured") return "blue";
  return "slate";
}

function when(value: unknown): string {
  if (!value) return "—";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

export function SystemHealthConsole({
  initialDashboard,
  actorEmail,
}: {
  initialDashboard: Row;
  actorEmail: string;
}) {
  const [dashboard, setDashboard] = useState<Row>(initialDashboard);
  const [selectedService, setSelectedService] = useState<string | null>(null);
  const [serviceHistory, setServiceHistory] = useState<Row[] | null>(null);
  const [history, setHistory] = useState<Row[]>((initialDashboard.history as Row[] | undefined) ?? []);
  const [historyFilters, setHistoryFilters] = useState({ service: "", status: "", from: "", to: "" });
  const [selectedAlert, setSelectedAlert] = useState<string>((((initialDashboard.alert_settings as Row[] | undefined) ?? [])[0]?.service as string) ?? "database");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const services = (dashboard.services as unknown as Service[] | undefined) ?? [];
  const counts = (dashboard.counts as Record<string, number> | undefined) ?? {};
  const incidents = (dashboard.incidents as Row[] | undefined) ?? [];
  const alertSettings = (dashboard.alert_settings as unknown as AlertSetting[] | undefined) ?? [];
  const backupRuns = (dashboard.backup_runs as Row[] | undefined) ?? [];
  const apiErrors = (dashboard.api_errors as Row[] | undefined) ?? [];
  const resets = (dashboard.password_resets as Record<string, number> | undefined) ?? {};
  const email = (dashboard.email as Row | null | undefined) ?? null;
  const emailCounts = (email?.counts as Record<string, number> | undefined) ?? {};
  const activeAlert = alertSettings.find((item) => item.service === selectedAlert) ?? alertSettings[0];
  const activeIncidents = incidents.filter((incident) => incident.status === "active");
  const resolvedIncidents = incidents.filter((incident) => incident.status !== "active");

  async function runChecks() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const response = await fetch("/api/admin/system-health/run", { method: "POST" });
      const payload = (await response.json().catch(() => ({}))) as Row & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not run health checks.");
      setDashboard(payload);
      setHistory((payload.history as Row[] | undefined) ?? []);
      setServiceHistory(null);
      setNotice("Health checks completed using safe functional checks. Results and incidents were updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not run health checks.");
    } finally {
      setBusy(false);
    }
  }

  async function loadHistory(nextFilters = historyFilters) {
    setError(null);
    const params = new URLSearchParams();
    if (nextFilters.service) params.set("service", nextFilters.service);
    if (nextFilters.status) params.set("status", nextFilters.status);
    if (nextFilters.from) params.set("from", nextFilters.from);
    if (nextFilters.to) params.set("to", nextFilters.to);
    const response = await fetch(`/api/admin/system-health/history?${params.toString()}`, { cache: "no-store" });
    const payload = (await response.json().catch(() => ({}))) as { history?: Row[]; error?: string };
    if (!response.ok) throw new Error(payload.error ?? "Could not load health history.");
    setHistory(payload.history ?? []);
  }

  async function openService(serviceKey: string) {
    setError(null);
    if (selectedService === serviceKey) {
      setSelectedService(null);
      setServiceHistory(null);
      return;
    }
    setSelectedService(serviceKey);
    setServiceHistory(null);
    try {
      const response = await fetch(`/api/admin/system-health/history?service=${encodeURIComponent(serviceKey)}`, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as { history?: Row[]; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not load service history.");
      setServiceHistory(payload.history ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load service history.");
    }
  }

  async function saveAlert(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { service: selectedAlert };
    form.forEach((value, key) => {
      body[key] = key === "enabled" ? form.get(key) === "on" : value;
    });
    try {
      const response = await fetch("/api/admin/system-health/alerts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as { alert_setting?: Row; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not save alert settings.");
      const saved = payload.alert_setting;
      if (saved) {
        setDashboard((current) => ({
          ...current,
          alert_settings: alertSettings.map((item) =>
            item.service === selectedAlert
              ? { ...item, ...saved, label: item.label } as unknown as AlertSetting
              : item,
          ),
        }));
      }
      setNotice("Alert settings saved. Repeated alerts are throttled per service; recovery notices are sent once.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save alert settings.");
    } finally {
      setBusy(false);
    }
  }

  async function sendTestEmail() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const response = await fetch("/api/admin/email/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: actorEmail }),
      });
      const payload = (await response.json().catch(() => ({}))) as { result?: { status?: string; error?: string }; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not send test email.");
      setNotice(`Test email to ${actorEmail} finished with status: ${payload.result?.status ?? "queued"}${payload.result?.error ? ` — ${payload.result.error}` : ""}. This is not a confirmed delivery.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send test email.");
    } finally {
      setBusy(false);
    }
  }

  const selected = services.find((service) => service.key === selectedService) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Badge tone={toneFor(s(dashboard.overall))}>Overall System Status: {labelFor(s(dashboard.overall))}</Badge>
          <Badge tone={Number(counts.active_incidents ?? 0) > 0 ? "red" : "slate"}>{Number(counts.active_incidents ?? 0)} Active Incident(s)</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-500">Last health check: {when(dashboard.last_checked_at)}</span>
          <button type="button" className="btn-primary" onClick={runChecks} disabled={busy}>{busy ? "Running…" : "Run Health Checks"}</button>
          <button type="button" className="btn-secondary" onClick={sendTestEmail} disabled={busy}>Send Test Email</button>
        </div>
      </div>

      {error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}
      {notice ? <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</div> : null}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Overall", labelFor(s(dashboard.overall)), s(dashboard.overall)],
          ["Active Incidents", String(counts.active_incidents ?? 0), Number(counts.active_incidents ?? 0) > 0 ? "unavailable" : "healthy"],
          ["Services Healthy", `${counts.healthy ?? 0} / ${counts.total ?? services.length}`, "healthy"],
          ["Degraded", String(counts.degraded ?? 0), Number(counts.degraded ?? 0) > 0 ? "degraded" : "healthy"],
          ["Unavailable", String(counts.unavailable ?? 0), Number(counts.unavailable ?? 0) > 0 ? "unavailable" : "healthy"],
          ["Not Configured", String(counts.not_configured ?? 0), Number(counts.not_configured ?? 0) > 0 ? "not_configured" : "healthy"],
        ].map(([label, value, status]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
            <p className={`mt-0.5 text-sm font-bold ${status === "unavailable" ? "text-red-700" : status === "degraded" || status === "not_configured" ? "text-amber-700" : "text-slate-900"}`}>{value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {services.map((service) => (
          <button
            type="button"
            key={service.key}
            onClick={() => openService(service.key)}
            className={`rounded-xl border bg-white p-3 text-left transition-colors hover:border-brand-300 ${selectedService === service.key ? "border-brand-400 ring-1 ring-brand-200" : "border-slate-200"}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-slate-900">{service.label}</p>
                <p className="text-[11px] text-slate-500">{service.description}</p>
              </div>
              <Badge tone={toneFor(service.status)}>{labelFor(service.status)}</Badge>
            </div>
            <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-slate-700">{service.summary}</p>
            <dl className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-[10px] text-slate-500">
              <div className="flex justify-between gap-2"><dt>Last success</dt><dd>{service.last_success_at ? new Date(service.last_success_at).toLocaleString() : "—"}</dd></div>
              <div className="flex justify-between gap-2"><dt>Last failure</dt><dd>{service.last_failure_at ? new Date(service.last_failure_at).toLocaleString() : "None"}</dd></div>
              {service.duration_ms !== null ? <div className="flex justify-between gap-2"><dt>Check duration</dt><dd>{service.duration_ms} ms</dd></div> : null}
            </dl>
          </button>
        ))}
      </div>

      {selected ? (
        <div className="card p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">{selected.label} — Detailed Health</h2>
              <p className="mt-1 text-xs text-slate-600">{selected.summary}</p>
            </div>
            <Badge tone={toneFor(selected.status)}>{labelFor(selected.status)}</Badge>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Latest safe check details</p>
              <dl className="mt-2 grid grid-cols-1 gap-1 text-xs">
                {Object.entries(selected.details ?? {}).map(([key, value]) => (
                  <div key={key} className="flex justify-between gap-3">
                    <dt className="text-slate-500">{key.replace(/_/g, " ")}</dt>
                    <dd className="max-w-[65%] break-words text-right font-medium text-slate-800">
                      {value === null || value === undefined ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Recent checks for this service</p>
              {serviceHistory === null ? <p className="mt-2 text-xs text-slate-500">Loading history…</p> : serviceHistory.length === 0 ? <p className="mt-2 text-xs text-slate-500">No history rows.</p> : (
                <ul className="mt-2 max-h-[220px] space-y-1.5 overflow-y-auto">
                  {serviceHistory.map((row) => (
                    <li key={s(row.id)} className="flex items-start justify-between gap-2 border-b border-slate-100 pb-1.5 text-xs last:border-0">
                      <div className="min-w-0">
                        <p className="text-slate-700">{when(row.checked_at)} · {s(row.duration_ms)} ms</p>
                        <p className="truncate text-[11px] text-slate-500" title={s(row.summary)}>{s(row.summary)}</p>
                      </div>
                      <Badge tone={toneFor(s(row.status))}>{labelFor(s(row.status))}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="card p-4">
          <h2 className="text-sm font-semibold text-slate-900">Email &amp; Password Reset Monitoring</h2>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ["Email Queued", emailCounts.queued ?? 0], ["Accepted by Provider", emailCounts.sent ?? 0],
              ["Confirmed Delivered", emailCounts.delivered ?? 0], ["Failed", emailCounts.failed ?? 0],
              ["Bounced", emailCounts.bounced ?? 0], ["Suppressed", emailCounts.suppressed ?? 0],
              ["Resets Requested 24h", resets.requested ?? 0], ["Resets Completed 24h", resets.completed ?? 0],
              ["Reset Failed 24h", resets.failed ?? 0], ["Reset Email Failures 24h", resets.email_failed ?? 0],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
                <p className="text-[10px] text-slate-500">{label}</p>
                <p className="text-sm font-bold text-slate-900">{value}</p>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-slate-500">Provider acceptance is not confirmed delivery. Password reset tokens and account existence are never shown here.</p>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            <Link href="/settings/admin/email" className="btn-secondary">Open Email &amp; Notifications</Link>
          </div>
        </div>

        <div className="card p-4">
          <h2 className="text-sm font-semibold text-slate-900">Backup Status</h2>
          {backupRuns.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No backup runs recorded yet. Run <code>npm run db:backup</code> in an authorized environment.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">
                  <tr><th className="px-2 py-1.5">Started</th><th className="px-2 py-1.5">Created</th><th className="px-2 py-1.5">Uploaded</th><th className="px-2 py-1.5">Integrity</th><th className="px-2 py-1.5">Restore tested</th><th className="px-2 py-1.5">Size</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {backupRuns.map((run) => (
                    <tr key={s(run.id)}>
                      <td className="px-2 py-2 text-slate-600">{when(run.started_at)}</td>
                      <td className="px-2 py-2"><Badge tone={s(run.status) === "failed" ? "red" : s(run.completed_at) ? "green" : "yellow"}>{s(run.status) === "failed" ? "Failed" : s(run.completed_at) ? "Created" : "Running"}</Badge></td>
                      <td className="px-2 py-2"><Badge tone={run.uploaded_at ? "green" : "slate"}>{run.uploaded_at ? "Uploaded" : "Not recorded"}</Badge></td>
                      <td className="px-2 py-2"><Badge tone={run.integrity_verified_at ? "green" : "yellow"}>{run.integrity_verified_at ? "Verified (archive readable)" : "Not verified"}</Badge></td>
                      <td className="px-2 py-2"><Badge tone={run.restore_tested_at ? "green" : "slate"}>{run.restore_tested_at ? "Tested" : "Not tested"}</Badge></td>
                      <td className="px-2 py-2 text-slate-600">{run.file_size_bytes ? `${(Number(run.file_size_bytes) / 1024).toFixed(1)} KB` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-[11px] text-slate-500">Integrity verification confirms the archive can be listed by pg_restore. It is not a restore test. Backups are never deleted automatically.</p>
        </div>
      </div>

      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Active &amp; Recent Incidents</h2>
          <span className="text-[11px] text-slate-500">{activeIncidents.length} active · {resolvedIncidents.length} resolved</span>
        </div>
        {incidents.length === 0 ? <p className="mt-2 text-xs text-slate-500">No incidents recorded. Unhealthy checks automatically open incidents; recovered checks resolve them and send one recovery notice.</p> : (
          <ul className="mt-3 space-y-2">
            {incidents.map((incident) => (
              <li key={s(incident.id)} className={`rounded-lg border px-3 py-2 text-xs ${incident.status === "active" ? "border-red-200 bg-red-50" : "border-slate-200 bg-slate-50"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{s(incident.title)}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={incident.severity === "critical" ? "red" : incident.severity === "warning" ? "yellow" : "slate"}>{s(incident.severity)}</Badge>
                    <Badge tone={incident.status === "active" ? "red" : "green"}>{s(incident.status)}</Badge>
                  </div>
                </div>
                <p className="mt-1 text-slate-700">{s(incident.detail)}</p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Opened {when(incident.opened_at)} · Duration {s(incident.duration_minutes)} min · Notifications {s(incident.notify_count)}
                  {incident.resolved_at ? ` · Resolved ${when(incident.resolved_at)}` : ""}
                  {incident.recovery_notified_at ? " · Recovery notice queued" : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="card p-4">
          <h2 className="text-sm font-semibold text-slate-900">Alert Configuration</h2>
          <p className="mt-1 text-xs text-slate-500">Configure severity, recipient, frequency and escalation per service. Alerts use the centralized email service and require a configured provider.</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {alertSettings.map((item) => (
              <button key={item.service} type="button" onClick={() => setSelectedAlert(item.service)} className={`inline-flex min-h-[44px] items-center rounded-full border px-3 py-1.5 text-xs font-semibold lg:min-h-[32px] lg:px-2.5 lg:py-1 lg:text-[11px] ${selectedAlert === item.service ? "border-brand-300 bg-brand-50 text-brand-800" : "border-slate-200 text-slate-600"}`}>
                {item.label}
              </button>
            ))}
          </div>
          {activeAlert ? (
            <form onSubmit={saveAlert} className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex min-h-[44px] items-center gap-2 text-xs font-medium text-slate-700 lg:min-h-0 sm:col-span-2">
                <input type="checkbox" name="enabled" defaultChecked={activeAlert.enabled} /> Alerts enabled for {activeAlert.label}
              </label>
              <div>
                <label htmlFor="alert-severity" className="label">Severity</label>
                <select id="alert-severity" name="severity" className="input" defaultValue={activeAlert.severity}>
                  <option value="info">Info</option><option value="warning">Warning</option><option value="critical">Critical</option>
                </select>
              </div>
              <div>
                <label htmlFor="alert-email" className="label">Notification recipient</label>
                <input id="alert-email" name="notify_email" type="email" className="input" defaultValue={activeAlert.notify_email ?? ""} placeholder="admin@vipmotors.com" />
              </div>
              <div>
                <label htmlFor="alert-frequency" className="label">Frequency (minutes)</label>
                <input id="alert-frequency" name="frequency_minutes" type="number" min={5} className="input" defaultValue={activeAlert.frequency_minutes} />
              </div>
              <div>
                <label htmlFor="alert-escalate" className="label">Escalate after (minutes)</label>
                <input id="alert-escalate" name="escalate_after_minutes" type="number" min={0} className="input" defaultValue={activeAlert.escalate_after_minutes} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="alert-escalation-email" className="label">Escalation recipient</label>
                <input id="alert-escalation-email" name="escalation_email" type="email" className="input" defaultValue={activeAlert.escalation_email ?? ""} placeholder="Optional escalation address" />
              </div>
              <div className="sm:col-span-2"><button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save Alert Settings"}</button></div>
            </form>
          ) : null}
        </div>

        <div className="card p-4">
          <h2 className="text-sm font-semibold text-slate-900">Application API Errors (24h)</h2>
          {apiErrors.length === 0 ? <p className="mt-2 text-xs text-slate-500">No server/API errors recorded in the last 24 hours. Request payloads are not stored.</p> : (
            <ul className="mt-3 space-y-1.5 text-xs">
              {apiErrors.map((row) => (
                <li key={s(row.module)} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
                  <span className="font-semibold text-slate-800">{s(row.module)}</span>
                  <span className="text-slate-500">{s(row.count)} error(s) · last {when(row.last_at)}</span>
                </li>
              ))}
            </ul>
          )}
          <h3 className="mt-4 text-xs font-semibold text-slate-800">Background Job Sources</h3>
          <p className="mt-1 text-[11px] text-slate-500">Email queue and earning-generation outbox are monitored. Pending/failed counts appear in the Background Jobs card. This app has no separate worker process; queued email is delivered inline and by authorized admin/queue triggers.</p>
        </div>
      </div>

      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Health Check History</h2>
          <div className="flex flex-wrap items-end gap-2">
            <select aria-label="Filter history by service" className="input" value={historyFilters.service} onChange={(event) => setHistoryFilters((current) => ({ ...current, service: event.target.value }))}>
              <option value="">All services</option>
              {services.map((service) => <option key={service.key} value={service.key}>{service.label}</option>)}
            </select>
            <select aria-label="Filter history by status" className="input" value={historyFilters.status} onChange={(event) => setHistoryFilters((current) => ({ ...current, status: event.target.value }))}>
              <option value="">All statuses</option>
              {["healthy", "degraded", "unavailable", "not_configured", "unknown"].map((status) => <option key={status} value={status}>{labelFor(status)}</option>)}
            </select>
            <input aria-label="History from date" type="date" className="input" value={historyFilters.from} onChange={(event) => setHistoryFilters((current) => ({ ...current, from: event.target.value }))} />
            <input aria-label="History to date" type="date" className="input" value={historyFilters.to} onChange={(event) => setHistoryFilters((current) => ({ ...current, to: event.target.value }))} />
            <button type="button" className="btn-secondary" onClick={() => loadHistory().catch((err) => setError(err instanceof Error ? err.message : "Could not load history."))}>Apply</button>
          </div>
        </div>
        <div className="mt-3 space-y-2 lg:hidden">
          {history.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">No history rows match these filters.</p>
          ) : (
            history.map((row) => (
              <article key={s(row.id)} className="rounded-lg border border-slate-200 p-3 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="font-semibold text-slate-900">{services.find((service) => service.key === s(row.service))?.label ?? s(row.service)}</span>
                  <Badge tone={toneFor(s(row.status))}>{labelFor(s(row.status))}</Badge>
                </div>
                <p className="mt-1 break-words text-slate-700">{s(row.summary)}</p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {when(row.checked_at)} · {s(row.duration_ms)} ms{row.error_category ? ` · ${s(row.error_category)}` : ""}
                </p>
              </article>
            ))
          )}
        </div>
        <div className="mt-3 hidden max-h-[340px] overflow-auto lg:block">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-2 py-2">Checked</th><th className="px-2 py-2">Service</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Result</th><th className="px-2 py-2">Error category</th><th className="px-2 py-2">Duration</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.map((row) => (
                <tr key={s(row.id)}>
                  <td className="whitespace-nowrap px-2 py-2 text-slate-500">{when(row.checked_at)}</td>
                  <td className="px-2 py-2 font-medium text-slate-800">{services.find((service) => service.key === s(row.service))?.label ?? s(row.service)}</td>
                  <td className="px-2 py-2"><Badge tone={toneFor(s(row.status))}>{labelFor(s(row.status))}</Badge></td>
                  <td className="max-w-[360px] px-2 py-2 text-slate-700">{s(row.summary)}</td>
                  <td className="px-2 py-2 text-slate-500">{s(row.error_category) || "—"}</td>
                  <td className="px-2 py-2 text-slate-500">{s(row.duration_ms)} ms</td>
                </tr>
              ))}
              {history.length === 0 ? <tr><td colSpan={6} className="px-2 py-6 text-center text-slate-500">No history rows match these filters.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
