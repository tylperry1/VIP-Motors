import { query } from "@/lib/db";
import { getSecuritySettings, isTwoFactorRequired } from "@/lib/security-policy";
import { runHealthProbes, overallStatus, type Probe, type ProbeStatus } from "./health";
import type { StepResult } from "./refresh";

export type PlatformEvent = {
  id: string;
  event_type: string;
  actor_email: string | null;
  target_email: string | null;
  details: Record<string, unknown>;
  created_at: string;
};

export type RefreshSummary = {
  id: string;
  kind: string;
  status: string;
  duration_ms: number | null;
  initiated_by_email: string | null;
  started_at: string;
  finished_at: string | null;
  steps: StepResult[];
  error: string | null;
};

export type PlatformStatus = {
  generatedAt: string;
  health: { overall: ProbeStatus; probes: Probe[]; checkedAt: string | null };
  lastRefresh: { id: string; kind: string; at: string; durationMs: number; actor: string } | null;
  cacheVersion: number;
  counts: { users: number; vehicles: number; documents: number; resources: number };
  security: {
    totalUsers: number;
    enrolled: number;
    requiringEnrollment: number;
    failedAttempts24h: number;
    failedAttempts7d: number;
    enforcementEnabled: boolean;
  };
  recentEvents: PlatformEvent[];
  refreshes: RefreshSummary[];
};

export async function getPlatformStatus(): Promise<PlatformStatus> {
  const [probes, settings] = await Promise.all([runHealthProbes(), getSecuritySettings()]);

  const counts = await query<{ users: number; vehicles: number; documents: number; resources: number }>(
    `SELECT (SELECT COUNT(*)::int FROM users) AS users,
            (SELECT COUNT(*)::int FROM vehicles) AS vehicles,
            (SELECT COUNT(*)::int FROM documents) AS documents,
            (SELECT COUNT(*)::int FROM resources) AS resources`,
  );

  const roleRows = await query<{ role: string; enrolled: number; total: number }>(
    `SELECT role, COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE two_factor_enabled_at IS NOT NULL)::int AS enrolled
     FROM users WHERE is_active = true GROUP BY role`,
  );
  const totalUsers = roleRows.reduce((sum, row) => sum + row.total, 0);
  const enrolled = roleRows.reduce((sum, row) => sum + row.enrolled, 0);
  const requiringEnrollment = roleRows.reduce(
    (sum, row) => sum + (isTwoFactorRequired(row.role, settings) ? row.total - row.enrolled : 0),
    0,
  );

  const attempts = await query<{ day: number; week: number }>(
    `SELECT
       COUNT(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS day,
       COUNT(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS week
     FROM auth_attempts WHERE outcome <> 'success'`,
  );

  const stateRows = await query<{ key: string; value: Record<string, unknown> }>(
    "SELECT key, value FROM platform_state WHERE key IN ('cache_version', 'last_refresh', 'health')",
  );
  const state = Object.fromEntries(stateRows.map((row) => [row.key, row.value])) as Record<
    string,
    Record<string, unknown>
  >;

  const healthState = state.health as { checkedAt?: string } | undefined;

  const events = await query<PlatformEvent>(
    `SELECT id, event_type, actor_email, target_email, details, created_at
     FROM audit_log ORDER BY created_at DESC LIMIT 15`,
  );

  const refreshes = await query<RefreshSummary>(
    `SELECT id, kind, status, duration_ms, initiated_by_email, started_at, finished_at, steps, error
     FROM platform_refreshes ORDER BY started_at DESC LIMIT 6`,
  );

  const lastRefreshRaw = state.last_refresh as
    | { id?: string; kind?: string; at?: string; durationMs?: number; actor?: string }
    | undefined;

  return {
    generatedAt: new Date().toISOString(),
    health: {
      overall: overallStatus(probes),
      probes,
      checkedAt: healthState?.checkedAt ?? null,
    },
    lastRefresh:
      lastRefreshRaw?.at && lastRefreshRaw.id && lastRefreshRaw.kind
        ? {
            id: lastRefreshRaw.id,
            kind: lastRefreshRaw.kind,
            at: lastRefreshRaw.at,
            durationMs: lastRefreshRaw.durationMs ?? 0,
            actor: lastRefreshRaw.actor ?? "unknown",
          }
        : null,
    cacheVersion: (state.cache_version as { version?: number } | undefined)?.version ?? 1,
    counts: counts[0],
    security: {
      totalUsers,
      enrolled,
      requiringEnrollment,
      failedAttempts24h: attempts[0]?.day ?? 0,
      failedAttempts7d: attempts[0]?.week ?? 0,
      enforcementEnabled: settings.enforce_platform,
    },
    recentEvents: events,
    refreshes,
  };
}
