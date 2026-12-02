import { head } from "@vercel/blob";
import { query } from "@/lib/db";
import { RESOURCE_PREFIX, hasBlobStorage } from "@/lib/resource-storage";

export type ProbeStatus = "ok" | "degraded" | "unavailable" | "not_configured";

export type Probe = {
  key: string;
  label: string;
  status: ProbeStatus;
  latencyMs: number;
  message: string;
  detail?: Record<string, unknown>;
};

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T | null; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    const value = await fn();
    return { value, latencyMs: Date.now() - started };
  } catch (error) {
    return {
      value: null,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function probeDatabase(): Promise<Probe> {
  const result = await timed(async () => {
    const rows = await query<{ users: number; vehicles: number; resources: number }>(
      `SELECT
         (SELECT COUNT(*)::int FROM users) AS users,
         (SELECT COUNT(*)::int FROM vehicles) AS vehicles,
         (SELECT COUNT(*)::int FROM resources) AS resources`,
    );
    return rows[0];
  });

  if (!result.value) {
    return {
      key: "database",
      label: "Database",
      status: "unavailable",
      latencyMs: result.latencyMs,
      message: result.error ?? "The database did not answer.",
    };
  }

  return {
    key: "database",
    label: "Database",
    status: result.latencyMs > 1500 ? "degraded" : "ok",
    latencyMs: result.latencyMs,
    message: `Responding in ${result.latencyMs} ms.`,
    detail: result.value,
  };
}

async function probeStorage(): Promise<Probe> {
  if (!hasBlobStorage()) {
    return {
      key: "storage",
      label: "Document storage",
      status: "not_configured",
      latencyMs: 0,
      message: "No Blob token in this environment; files are stored in the local development folder.",
    };
  }

  const result = await timed(async () => {
    // Prefer a real stored document: a reachable store proves nothing if the
    // object a resource points at is gone.
    const rows = await query<{ storage_path: string | null }>(
      "SELECT storage_path FROM resources WHERE storage_path IS NOT NULL ORDER BY created_at DESC LIMIT 1",
    );
    const sample = rows[0]?.storage_path ?? `${RESOURCE_PREFIX}/.health-probe`;

    try {
      await head(sample, { token: process.env.BLOB_READ_WRITE_TOKEN });
      return { reachable: true, missing: false, hasSample: Boolean(rows[0]) };
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      // "The requested blob does not exist" still proves the store answered.
      const missing =
        message.includes("does not exist") ||
        message.includes("not found") ||
        message.includes("404") ||
        message.includes("blobnotfound");
      if (missing) return { reachable: true, missing: Boolean(rows[0]), hasSample: Boolean(rows[0]) };
      throw error;
    }
  });

  if (!result.value) {
    return {
      key: "storage",
      label: "Document storage",
      status: "unavailable",
      latencyMs: result.latencyMs,
      message: result.error ?? "The document store did not answer.",
    };
  }

  if (result.value.missing) {
    return {
      key: "storage",
      label: "Document storage",
      status: "degraded",
      latencyMs: result.latencyMs,
      message: "The Blob store answered, but the most recently stored document is missing. Run the resource import to restore it.",
    };
  }

  return {
    key: "storage",
    label: "Document storage",
    status: "ok",
    latencyMs: result.latencyMs,
    message: result.value.hasSample ? "Private Blob store reachable; stored documents verified." : "Private Blob store reachable.",
  };
}

async function probeExternalApi(): Promise<Probe> {
  const result = await timed(async () => {
    const response = await fetch("https://vpic.nhtsa.dot.gov/api/vehicles/GetMakesForVehicleType/car?format=json", {
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`NHTSA answered ${response.status}.`);
    return true;
  });

  return {
    key: "api",
    label: "External API (NHTSA vPIC)",
    status: result.value ? "ok" : "unavailable",
    latencyMs: result.latencyMs,
    message: result.value ? "VIN decoding service reachable." : result.error ?? "The API did not answer.",
  };
}

async function probeProviders(): Promise<Probe> {
  const started = Date.now();
  try {
    const rows = await query<{ code: string; required_env: string[]; is_enabled: boolean }>(
      "SELECT code, required_env, is_enabled FROM registration_providers ORDER BY code",
    );
    const configured = rows.filter(
      (row) => row.is_enabled && row.required_env.every((name) => Boolean(process.env[name])),
    );
    return {
      key: "providers",
      label: "Registration providers",
      status: configured.length > 0 ? "ok" : "not_configured",
      latencyMs: Date.now() - started,
      message:
        configured.length > 0
          ? `${configured.length} of ${rows.length} providers configured.`
          : `0 of ${rows.length} providers configured — lookups report each one as not configured.`,
      detail: { configured: configured.map((row) => row.code), total: rows.length },
    };
  } catch (error) {
    return {
      key: "providers",
      label: "Registration providers",
      status: "unavailable",
      latencyMs: Date.now() - started,
      message: error instanceof Error ? error.message : "Provider registry unavailable.",
    };
  }
}

function probeBackgroundJobs(): Probe {
  return {
    key: "jobs",
    label: "Background jobs",
    status: "not_configured",
    latencyMs: 0,
    message: "No queue or scheduler is configured for this deployment, so there are no job statuses to report.",
  };
}

async function probeCache(): Promise<Probe> {
  const started = Date.now();
  try {
    const rows = await query<{ value: { version?: number } }>(
      "SELECT value FROM platform_state WHERE key = 'cache_version' LIMIT 1",
    );
    const version = rows[0]?.value?.version ?? 1;
    return {
      key: "cache",
      label: "Application cache",
      status: "ok",
      latencyMs: Date.now() - started,
      message: `Cache generation ${version}. Pages render dynamically; a refresh revalidates them and bumps this counter.`,
      detail: { version },
    };
  } catch (error) {
    return {
      key: "cache",
      label: "Application cache",
      status: "unavailable",
      latencyMs: Date.now() - started,
      message: error instanceof Error ? error.message : "Cache state unavailable.",
    };
  }
}

/** Runs every probe. Each one is independent so one failure never hides the rest. */
export async function runHealthProbes(): Promise<Probe[]> {
  return Promise.all([
    probeDatabase(),
    probeStorage(),
    probeExternalApi(),
    probeProviders(),
    probeCache(),
    Promise.resolve(probeBackgroundJobs()),
  ]);
}

export function overallStatus(probes: Probe[]): ProbeStatus {
  if (probes.some((probe) => probe.status === "unavailable")) return "unavailable";
  if (probes.some((probe) => probe.status === "degraded")) return "degraded";
  if (probes.every((probe) => probe.status === "not_configured")) return "not_configured";
  return "ok";
}
