import { revalidatePath } from "next/cache";
import { getPool, query } from "@/lib/db";
import { recordAuditEvent } from "@/lib/audit";
import { overallStatus, runHealthProbes, type Probe } from "./health";

export type RefreshKind = "dashboard" | "cache" | "services" | "status" | "full";

export const REFRESH_KINDS: { kind: RefreshKind; label: string; description: string }[] = [
  { kind: "dashboard", label: "Refresh Dashboard Data", description: "Re-render dashboards and recount platform figures." },
  { kind: "cache", label: "Refresh Application Cache", description: "Revalidate rendered pages and bump the cache generation." },
  { kind: "services", label: "Refresh Connected Services", description: "Re-probe storage, external APIs and registration providers." },
  { kind: "status", label: "Refresh System Status", description: "Re-run every health check and store the new snapshot." },
  { kind: "full", label: "Full Platform Refresh", description: "Every step above, in one controlled operation." },
];

export type StepResult = {
  key: string;
  label: string;
  status: "pending" | "running" | "ok" | "failed" | "skipped";
  message?: string;
  latencyMs?: number;
};

export type RefreshRun = {
  id: string;
  kind: RefreshKind;
  status: "running" | "succeeded" | "failed";
  steps: StepResult[];
  error: string | null;
  duration_ms: number | null;
  started_at: string;
  finished_at: string | null;
};

export class RefreshBusyError extends Error {
  constructor() {
    super("A platform refresh is already running. Wait for it to finish.");
    this.name = "RefreshBusyError";
  }
}

const LOCK_KEY = 720_001;

/** Steps for each kind; `full` runs all of them. */
function planFor(kind: RefreshKind): { key: string; label: string }[] {
  const dashboard = { key: "dashboard", label: "Dashboard statistics" };
  const users = { key: "users", label: "User-facing data" };
  const cache = { key: "cache", label: "Application cache" };
  const database = { key: "database", label: "Database connectivity" };
  const services = { key: "services", label: "Connected services" };
  const status = { key: "status", label: "System status snapshot" };

  switch (kind) {
    case "dashboard":
      return [dashboard, users];
    case "cache":
      return [cache, users];
    case "services":
      return [services];
    case "status":
      return [status, database];
    case "full":
    default:
      return [database, dashboard, users, cache, services, status];
  }
}

async function persistStep(id: string, step: StepResult): Promise<void> {
  await query("UPDATE platform_refreshes SET steps = steps || $2::jsonb WHERE id = $1", [
    id,
    JSON.stringify([step]),
  ]);
}

async function replaceStep(id: string, step: StepResult): Promise<void> {
  // Rewrite the matching step (running -> final result) without duplicating it.
  await query(
    `UPDATE platform_refreshes
     SET steps = COALESCE((
       SELECT jsonb_agg(
         CASE WHEN entry->>'key' = $2 THEN $3::jsonb ELSE entry END
       )
       FROM jsonb_array_elements(steps) AS entry
     ), '[]'::jsonb)
     WHERE id = $1`,
    [id, step.key, JSON.stringify(step)],
  );
}

async function bumpCacheGeneration(): Promise<number> {
  const rows = await query<{ value: { version: number } }>(
    `INSERT INTO platform_state (key, value)
     VALUES ('cache_version', jsonb_build_object('version', 1))
     ON CONFLICT (key) DO UPDATE
       SET value = jsonb_set(
             platform_state.value,
             '{version}',
             to_jsonb(COALESCE((platform_state.value->>'version')::int, 0) + 1)
           ),
           updated_at = now()
     RETURNING value`,
  );
  return rows[0]?.value?.version ?? 1;
}

async function storeState(key: string, value: Record<string, unknown>): Promise<void> {
  await query(
    `INSERT INTO platform_state (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

type Actor = { id: string; email: string };

/**
 * Runs a controlled platform refresh. Only caches, derived statistics and health
 * snapshots are touched — no customer, vehicle, user, resource, checklist or
 * audit row is deleted, updated or reconfigured.
 */
export async function runRefresh(kind: RefreshKind, actor: Actor, ip: string): Promise<RefreshRun> {
  const client = await getPool().connect();
  let locked = false;
  try {
    const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [LOCK_KEY]);
    locked = lock.rows[0].locked;
    if (!locked) throw new RefreshBusyError();

    const inserted = await query<RefreshRun>(
      `INSERT INTO platform_refreshes (kind, status, initiated_by, initiated_by_email)
       VALUES ($1, 'running', $2, $3)
       RETURNING id, kind, status, steps, error, duration_ms, started_at, finished_at`,
      [kind, actor.id, actor.email],
    );
    const run = inserted[0];
    const startedAt = Date.now();
    const plan = planFor(kind);
    const results: StepResult[] = [];

    for (const planned of plan) {
      const running: StepResult = { ...planned, status: "running" };
      results.push(running);
      await persistStep(run.id, running);

      const stepStarted = Date.now();
      let final: StepResult;
      try {
        switch (planned.key) {
          case "database": {
            const probes = await runHealthProbes();
            const db = probes.find((probe) => probe.key === "database");
            final = {
              ...planned,
              status: db?.status === "ok" || db?.status === "degraded" ? "ok" : "failed",
              message: db?.message ?? "Database probe returned nothing.",
              latencyMs: Date.now() - stepStarted,
            };
            break;
          }
          case "dashboard": {
            revalidatePath("/admin");
            revalidatePath("/vehicles");
            const counts = await query<{ vehicles: number; users: number; documents: number }>(
              `SELECT (SELECT COUNT(*)::int FROM vehicles) AS vehicles,
                      (SELECT COUNT(*)::int FROM users) AS users,
                      (SELECT COUNT(*)::int FROM documents) AS documents`,
            );
            await storeState("dashboard_stats", { ...counts[0], refreshedAt: new Date().toISOString() });
            final = {
              ...planned,
              status: "ok",
              message: `${counts[0].vehicles} vehicles, ${counts[0].users} users, ${counts[0].documents} documents counted.`,
              latencyMs: Date.now() - stepStarted,
            };
            break;
          }
          case "users": {
            revalidatePath("/", "layout");
            final = { ...planned, status: "ok", message: "Page data revalidated.", latencyMs: Date.now() - stepStarted };
            break;
          }
          case "cache": {
            revalidatePath("/", "layout");
            const version = await bumpCacheGeneration();
            final = {
              ...planned,
              status: "ok",
              message: `Pages revalidated; cache generation is now ${version}.`,
              latencyMs: Date.now() - stepStarted,
            };
            break;
          }
          case "services": {
            const probes = await runHealthProbes();
            const tracked = probes.filter((probe) => ["storage", "api", "providers"].includes(probe.key));
            const failed = tracked.filter((probe) => probe.status === "unavailable");
            final = {
              ...planned,
              status: failed.length === 0 ? "ok" : "failed",
              message:
                failed.length === 0
                  ? tracked.map((probe) => `${probe.label}: ${probe.status}`).join(" · ")
                  : failed.map((probe) => `${probe.label}: ${probe.message}`).join(" · "),
              latencyMs: Date.now() - stepStarted,
            };
            break;
          }
          case "status": {
            const probes: Probe[] = await runHealthProbes();
            const overall = overallStatus(probes);
            await storeState("health", {
              checkedAt: new Date().toISOString(),
              overall,
              probes,
            });
            final = {
              ...planned,
              status: overall === "unavailable" ? "failed" : "ok",
              message: `Overall status: ${overall}.`,
              latencyMs: Date.now() - stepStarted,
            };
            break;
          }
          default:
            final = { ...planned, status: "skipped", message: "Unknown step.", latencyMs: Date.now() - stepStarted };
        }
      } catch (error) {
        final = {
          ...planned,
          status: "failed",
          message: error instanceof Error ? error.message : String(error),
          latencyMs: Date.now() - stepStarted,
        };
      }

      results[results.length - 1] = final;
      await replaceStep(run.id, final);
    }

    const failedStep = results.find((step) => step.status === "failed");
    const durationMs = Date.now() - startedAt;
    const status = failedStep ? "failed" : "succeeded";

    const finished = await query<RefreshRun>(
      `UPDATE platform_refreshes
       SET status = $2, duration_ms = $3, finished_at = now(), error = $4
       WHERE id = $1
       RETURNING id, kind, status, steps, error, duration_ms, started_at, finished_at`,
      [run.id, status, durationMs, failedStep?.message ?? null],
    );

    if (status === "succeeded") {
      await storeState("last_refresh", {
        id: run.id,
        kind,
        at: new Date().toISOString(),
        durationMs,
        actor: actor.email,
      });
    }

    await recordAuditEvent({
      event_type: status === "succeeded" ? "platform.refresh" : "platform.refresh_failed",
      actorId: actor.id,
      actorEmail: actor.email,
      details: {
        kind,
        durationMs,
        steps: results.map((step) => ({ key: step.key, status: step.status })),
        error: failedStep?.message ?? null,
      },
      ip,
    });

    return finished[0];
  } finally {
    if (locked) {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
    }
    client.release();
  }
}

export async function getRefresh(id: string): Promise<RefreshRun | null> {
  const rows = await query<RefreshRun>(
    `SELECT id, kind, status, steps, error, duration_ms, started_at, finished_at
     FROM platform_refreshes WHERE id = $1 LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}
