"use client";

import { useState } from "react";
import type { ProviderStatus, RegistrationLookupRecord } from "@/lib/registration/types";

type Stats = {
  totals: { provider_code: string; outcome: string; count: number }[];
  lastRun: string | null;
  failed: number;
};

const KIND_LABELS: Record<string, string> = {
  state: "State agency",
  commercial: "Licensed provider",
  nmvtis: "NMVTIS",
};

export function RegistrationAdminPanel({
  initialProviders,
  stats,
  lookups,
}: {
  initialProviders: ProviderStatus[];
  stats: Stats;
  lookups: RegistrationLookupRecord[];
}) {
  const [providers, setProviders] = useState(initialProviders);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(provider: ProviderStatus) {
    setBusy(provider.code);
    setError(null);
    try {
      const response = await fetch(`/api/admin/registration/providers/${provider.code}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !provider.enabled }),
      });
      const payload = (await response.json().catch(() => ({}))) as { providers?: ProviderStatus[]; error?: string };
      if (!response.ok) {
        setError(payload.error ?? "The provider could not be updated.");
        return;
      }
      if (payload.providers) setProviders(payload.providers);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const usage = new Map<string, { success: number; error: number; notConfigured: number }>();
  for (const row of stats.totals) {
    const entry = usage.get(row.provider_code) ?? { success: 0, error: 0, notConfigured: 0 };
    if (row.outcome === "success") entry.success += Number(row.count);
    else if (row.outcome === "error") entry.error += Number(row.count);
    else if (row.outcome === "not_configured") entry.notConfigured += Number(row.count);
    usage.set(row.provider_code, entry);
  }

  return (
    <div className="space-y-5">
      <section className="card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Registration Providers</h2>
          <p className="mt-1 text-sm text-slate-500">
            Credentials are read only from the deployment environment. Nothing secret is stored in or returned by this
            screen.
          </p>
        </div>
        <ul className="divide-y divide-slate-100">
          {providers.map((provider) => {
            const counts = usage.get(provider.code) ?? { success: 0, error: 0, notConfigured: 0 };
            return (
              <li key={provider.code} className="px-5 py-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900">{provider.label}</p>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                        {KIND_LABELS[provider.kind] ?? provider.kind}
                      </span>
                      {provider.stateCode ? (
                        <span className="rounded-full bg-navy-800 px-2 py-0.5 text-[10px] font-semibold text-white">
                          {provider.stateCode}
                        </span>
                      ) : null}
                      {provider.titleHistory ? (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                          Title history, not registration
                        </span>
                      ) : null}
                    </div>

                    <p className="mt-1.5 text-xs">
                      {provider.configured ? (
                        <span className="font-semibold text-emerald-700">Configured — lookups will be attempted</span>
                      ) : (
                        <span className="font-semibold text-amber-700">
                          Not configured — no credentials in this environment
                        </span>
                      )}
                      {!provider.enabled ? <span className="ml-2 font-semibold text-slate-500">Disabled</span> : null}
                    </p>

                    {!provider.configured && provider.missingEnv.length > 0 ? (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Required environment variables: <span className="font-mono">{provider.missingEnv.join(", ")}</span>
                      </p>
                    ) : null}

                    <p className="mt-1 text-[11px] text-slate-500">
                      Lookups: {counts.success} succeeded · {counts.error} failed · {counts.notConfigured} reported
                      unconfigured
                      {provider.lastCheckedAt ? ` · last checked ${new Date(provider.lastCheckedAt).toLocaleString()}` : ""}
                    </p>
                    {provider.lastStatusMessage ? (
                      <p className="mt-1 text-[11px] italic text-slate-400">{provider.lastStatusMessage}</p>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    className="btn-secondary px-3 py-1.5 text-xs"
                    onClick={() => void toggle(provider)}
                    disabled={busy === provider.code}
                  >
                    {busy === provider.code ? "Saving…" : provider.enabled ? "Disable" : "Enable"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}

      <section className="card overflow-hidden">
        <div className="flex flex-col gap-1 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-semibold text-slate-900">Search audit log</h2>
          <p className="text-xs text-slate-500">
            {stats.failed} failed · last run {stats.lastRun ? new Date(stats.lastRun).toLocaleString() : "never"}
          </p>
        </div>
        {lookups.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No lookups have been requested yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-2 font-semibold">Requested</th>
                  <th className="px-3 py-2 font-semibold">User</th>
                  <th className="px-3 py-2 font-semibold">Provider</th>
                  <th className="px-3 py-2 font-semibold">VIN</th>
                  <th className="px-3 py-2 font-semibold">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lookups.map((lookup) => (
                  <tr key={lookup.id}>
                    <td className="whitespace-nowrap px-5 py-2 text-slate-600">
                      {new Date(lookup.requested_at).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{lookup.requested_by_name ?? "—"}</td>
                    <td className="px-3 py-2 text-slate-600">{lookup.provider_code}</td>
                    <td className="px-3 py-2 font-mono text-slate-600">{lookup.vin ?? "—"}</td>
                    <td className="px-3 py-2">
                      <span
                        className={
                          lookup.outcome === "success"
                            ? "font-semibold text-emerald-700"
                            : lookup.outcome === "error"
                              ? "font-semibold text-red-700"
                              : "text-slate-600"
                        }
                      >
                        {lookup.outcome.replace("_", " ")}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card px-5 py-4">
        <h2 className="text-sm font-semibold text-slate-900">Privacy and access</h2>
        <ul className="mt-2 space-y-1 text-xs text-slate-600">
          <li>Registration lookups are restricted to signed-in dealership staff and every request is logged.</li>
          <li>Provider credentials stay in the deployment environment; the browser never receives a key.</li>
          <li>Records are attributed to their source, and unconfigured providers never produce a result.</li>
        </ul>
      </section>
    </div>
  );
}
