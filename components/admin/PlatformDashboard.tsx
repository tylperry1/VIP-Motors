"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertIcon, CheckCircleIcon, ChevronDownIcon } from "@/components/Icons";
import type { PlatformStatus, RefreshSummary } from "@/lib/platform/status";
import type { StepResult } from "@/lib/platform/refresh";

type RefreshKind = "dashboard" | "cache" | "services" | "status" | "full";

type LiveRun = {
  id: string;
  kind: string;
  status: "running" | "succeeded" | "failed";
  steps: StepResult[];
  error: string | null;
  duration_ms: number | null;
  started_at: string;
  finished_at: string | null;
};

const MENU: { kind: RefreshKind; label: string; description: string }[] = [
  { kind: "dashboard", label: "Refresh Dashboard Data", description: "Re-render dashboards and recount platform figures." },
  { kind: "cache", label: "Refresh Application Cache", description: "Revalidate rendered pages and bump the cache generation." },
  { kind: "services", label: "Refresh Connected Services", description: "Re-probe storage, APIs and registration providers." },
  { kind: "status", label: "Refresh System Status", description: "Re-run every health check and save the snapshot." },
  { kind: "full", label: "Full Platform Refresh", description: "All of the above in one controlled operation." },
];

const STEP_LABELS: Record<string, string> = {
  database: "Database connectivity",
  dashboard: "Dashboard statistics",
  users: "User-facing data",
  cache: "Application cache",
  services: "Connected services",
  status: "System status snapshot",
};

function tone(status: string): string {
  switch (status) {
    case "ok":
    case "succeeded":
      return "bg-emerald-50 text-emerald-700 ring-emerald-200";
    case "degraded":
    case "running":
      return "bg-amber-50 text-amber-800 ring-amber-200";
    case "unavailable":
    case "failed":
      return "bg-rose-50 text-rose-700 ring-rose-200";
    default:
      return "bg-slate-100 text-slate-600 ring-slate-200";
  }
}

function label(value: string): string {
  return value
    .replace(/[._]/g, " ")
    .replace(/\b2fa\b/gi, "2FA")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function relative(iso: string | null): string {
  if (!iso) return "Never";
  const delta = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(delta / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(iso).toLocaleString();
}

export function PlatformDashboard({ initial }: { initial: PlatformStatus }) {
  const [status, setStatus] = useState<PlatformStatus>(initial);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [runningKind, setRunningKind] = useState<RefreshKind | null>(null);
  const [live, setLive] = useState<LiveRun | null>(null);
  const [result, setResult] = useState<LiveRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedError, setExpandedError] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const reloadStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/platform/status", { cache: "no-store" });
      if (response.ok) setStatus((await response.json()) as PlatformStatus);
    } catch {
      /* keep the last known status */
    }
  }, []);

  async function runRefresh(kind: RefreshKind) {
    if (runningKind) return;
    setMenuOpen(false);
    setConfirming(false);
    setError(null);
    setResult(null);
    setLive(null);
    setRunningKind(kind);

    pollRef.current = setInterval(async () => {
      try {
        const response = await fetch("/api/admin/platform/refresh/latest", { cache: "no-store" });
        if (response.ok) {
          const body = (await response.json()) as { refresh: LiveRun | null };
          if (body.refresh) setLive(body.refresh);
        }
      } catch {
        /* polling is best-effort */
      }
    }, 700);

    try {
      const response = await fetch("/api/admin/platform/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      const body = (await response.json().catch(() => ({}))) as { refresh?: LiveRun; error?: string };
      if (!response.ok || !body.refresh) {
        setError(body.error ?? "The refresh could not be completed.");
        return;
      }
      setResult(body.refresh);
      await reloadStatus();
    } catch {
      setError("Network error while refreshing. Check the platform status below.");
    } finally {
      stopPolling();
      setRunningKind(null);
    }
  }

  const active = runningKind ? live : result;
  const currentStep = active?.steps.find((step) => step.status === "running");
  const completed = active?.steps.filter((step) => step.status !== "pending" && step.status !== "running").length ?? 0;

  return (
    <div className="space-y-5">
      {/* Refresh control */}
      <section className="card overflow-visible">
        <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Platform Refresh</h2>
            <p className="mt-1 text-sm text-slate-500">
              Revalidate data and services without signing out or redeploying.
            </p>
            <p className="mt-2 text-xs text-slate-500">
              Last successful refresh:{" "}
              <span className="font-medium text-slate-700">
                {status.lastRefresh ? `${new Date(status.lastRefresh.at).toLocaleString()} (${status.lastRefresh.durationMs} ms)` : "none yet"}
              </span>
              {status.lastRefresh ? <span className="text-slate-400"> · {label(status.lastRefresh.kind)} · {status.lastRefresh.actor}</span> : null}
            </p>
          </div>

          <div className="relative shrink-0">
            <button
              type="button"
              className="btn-primary px-4 py-2.5 text-sm"
              onClick={() => setMenuOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              disabled={Boolean(runningKind)}
            >
              {runningKind ? "Refreshing…" : "Refresh Platform"}
              <ChevronDownIcon className="h-4 w-4" />
            </button>

            {menuOpen ? (
              <>
                <button
                  type="button"
                  aria-label="Close refresh menu"
                  className="fixed inset-0 z-10 cursor-default"
                  onClick={() => setMenuOpen(false)}
                />
                <div
                  role="menu"
                  className="absolute right-0 z-20 mt-2 w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-slate-200 bg-white text-left shadow-xl"
                >
                  {MENU.map((item) => (
                    <button
                      key={item.kind}
                      role="menuitem"
                      type="button"
                      onClick={() => (item.kind === "full" ? (setMenuOpen(false), setConfirming(true)) : void runRefresh(item.kind))}
                      className="block w-full border-b border-slate-100 px-4 py-3 text-left transition-colors last:border-0 hover:bg-slate-50"
                    >
                      <span className={`block text-sm font-semibold ${item.kind === "full" ? "text-brand-700" : "text-slate-800"}`}>
                        {item.label}
                      </span>
                      <span className="mt-0.5 block text-xs text-slate-500">{item.description}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>

        {error ? (
          <div role="alert" className="mx-5 mb-5 flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2.5 text-sm text-rose-700 ring-1 ring-inset ring-rose-200">
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        {active ? (
          <div className="border-t border-slate-100 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-slate-800">
                {runningKind ? (currentStep ? `Running: ${STEP_LABELS[currentStep.key] ?? currentStep.label}` : "Starting…") : result?.status === "succeeded" ? "Refresh completed" : "Refresh failed"}
              </p>
              <p className="text-xs text-slate-500">
                {active.duration_ms !== null ? `${active.duration_ms} ms` : `${completed} of ${active.steps.length} steps`}
              </p>
            </div>

            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all duration-500 ${result?.status === "failed" && !runningKind ? "bg-rose-500" : "bg-brand-600"}`}
                style={{ width: `${Math.max(6, Math.round((completed / Math.max(1, active.steps.length)) * 100))}%` }}
              />
            </div>

            <ul className="mt-3 space-y-1.5">
              {active.steps.map((step) => (
                <li key={step.key} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className={`inline-flex min-w-[52px] justify-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${tone(step.status)}`}>
                    {step.status === "running" ? "running" : step.status}
                  </span>
                  <span className="font-medium text-slate-700">{STEP_LABELS[step.key] ?? step.label}</span>
                  {step.message ? <span className="text-xs text-slate-500">{step.message}</span> : null}
                  {step.latencyMs !== undefined ? <span className="text-xs text-slate-400">{step.latencyMs} ms</span> : null}
                </li>
              ))}
            </ul>

            {result?.error ? (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => setExpandedError((open) => !open)}
                  className="text-xs font-semibold text-rose-700 underline-offset-2 hover:underline"
                >
                  {expandedError ? "Hide error details" : "Show error details"}
                </button>
                {expandedError ? (
                  <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800 ring-1 ring-inset ring-rose-200">
                    {result.error}
                  </pre>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Health */}
      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Platform Health</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {status.health.checkedAt ? `Checked ${new Date(status.health.checkedAt).toLocaleString()}` : "Live checks run on page load"}
            </p>
          </div>
          <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${tone(status.health.overall)}`}>
            {label(status.health.overall)}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-px bg-slate-100 sm:grid-cols-2 lg:grid-cols-3">
          {status.health.probes.map((probe) => (
            <div key={probe.key} className="bg-white px-5 py-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium text-slate-800">{probe.label}</p>
                <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${tone(probe.status)}`}>
                  {label(probe.status)}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{probe.message}</p>
              {probe.latencyMs > 0 ? <p className="mt-1 text-[11px] text-slate-400">{probe.latencyMs} ms</p> : null}
            </div>
          ))}
        </div>
      </section>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: "Registered users", value: status.security.totalUsers, note: `${status.counts.vehicles} vehicles tracked` },
          { label: "Enrolled in 2FA", value: status.security.enrolled, note: status.security.enforcementEnabled ? "Enforcement on" : "Enforcement off" },
          { label: "Requiring enrollment", value: status.security.requiringEnrollment, note: "By current policy" },
          { label: "Failed sign-ins (24h)", value: status.security.failedAttempts24h, note: `${status.security.failedAttempts7d} in 7 days` },
        ].map((tile) => (
          <div key={tile.label} className="card px-5 py-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{tile.label}</p>
            <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900">{tile.value}</p>
            <p className="mt-1 text-xs text-slate-500">{tile.note}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Security events */}
        <section className="card">
          <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">Recent security events</h2>
          <ul className="divide-y divide-slate-100">
            {status.recentEvents.length === 0 ? (
              <li className="px-5 py-6 text-sm text-slate-500">No security events recorded yet.</li>
            ) : (
              status.recentEvents.map((event) => (
                <li key={event.id} className="px-5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <p className="text-sm font-medium text-slate-800">{label(event.event_type)}</p>
                    <p className="text-xs text-slate-400">{new Date(event.created_at).toLocaleString()}</p>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {event.actor_email ?? "system"}
                    {event.target_email && event.target_email !== event.actor_email ? ` → ${event.target_email}` : ""}
                  </p>
                </li>
              ))
            )}
          </ul>
        </section>

        {/* Refresh history */}
        <section className="card">
          <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">Refresh history</h2>
          <ul className="divide-y divide-slate-100">
            {status.refreshes.length === 0 ? (
              <li className="px-5 py-6 text-sm text-slate-500">No platform refreshes recorded yet.</li>
            ) : (
              status.refreshes.map((entry: RefreshSummary) => (
                <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                  <div>
                    <p className="text-sm font-medium text-slate-800">{label(entry.kind)}</p>
                    <p className="text-xs text-slate-500">
                      {new Date(entry.started_at).toLocaleString()} · {entry.initiated_by_email ?? "system"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {entry.duration_ms !== null ? <span className="text-xs text-slate-400">{entry.duration_ms} ms</span> : null}
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${tone(entry.status)}`}>
                      {entry.status}
                    </span>
                  </div>
                </li>
              ))
            )}
          </ul>
        </section>
      </div>

      {/* Full refresh confirmation */}
      {confirming ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button type="button" aria-label="Cancel refresh" className="absolute inset-0 bg-slate-900/50" onClick={() => setConfirming(false)} />
          <div role="dialog" aria-modal="true" aria-labelledby="full-refresh-title" className="relative w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
            <h2 id="full-refresh-title" className="text-lg font-semibold text-slate-900">
              Run a full platform refresh?
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              This revalidates page data, recounts dashboard statistics, bumps the cache generation, re-probes connected services and
              stores a new health snapshot.
            </p>
            <ul className="mt-3 space-y-1 text-sm text-slate-600">
              <li className="flex items-start gap-2">
                <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                Nothing is deleted and no configuration changes.
              </li>
              <li className="flex items-start gap-2">
                <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                Signed-in users are not logged out.
              </li>
              <li className="flex items-start gap-2">
                <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                The operation is recorded in the audit log.
              </li>
            </ul>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-secondary px-4 py-2 text-sm" onClick={() => setConfirming(false)}>
                Cancel
              </button>
              <button type="button" className="btn-primary px-4 py-2 text-sm" onClick={() => void runRefresh("full")}>
                Run full refresh
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
