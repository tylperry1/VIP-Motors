import { NextResponse } from "next/server";
import { query } from "./db";

export class ApiError extends Error {
  status: number;
  fields?: Record<string, string>;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    fields?: Record<string, string>,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields;
    this.details = details;
  }
}

export function jsonError(
  status: number,
  message: string,
  fields?: Record<string, string>,
  details?: Record<string, unknown>,
) {
  return NextResponse.json({ ...(details ?? {}), error: message, fields }, { status });
}

function moduleForPath(pathname: string): string {
  if (pathname.startsWith("/api/attachments") || pathname.startsWith("/api/documents")) return "documents";
  if (pathname.startsWith("/api/bmv")) return "bmv_documents";
  if (pathname.startsWith("/api/auth") || pathname.startsWith("/api/login")) return "authentication";
  if (pathname.startsWith("/api/insurance")) return "insurance";
  if (pathname.startsWith("/api/admin/email") || pathname.startsWith("/api/email")) return "email";
  if (pathname.startsWith("/api/vehicles") || pathname.startsWith("/api/titles")) return "vehicles_titles";
  if (pathname.startsWith("/api/customers")) return "customers";
  if (pathname.startsWith("/api/earnings") || pathname.startsWith("/api/payments")) return "earnings";
  if (pathname.includes("report")) return "reports";
  return "application";
}

type ApiHandlerMeta = { request?: Request; module?: string };

/** Wraps a route handler so validation and unexpected failures return safe JSON. */
export async function apiHandler(fn: () => Promise<Response>, meta?: ApiHandlerMeta): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 500;
    if (status >= 500) {
      try {
        const { recordApiError } = await import("./system-health");
        let pathname = "api";
        let method: string | null = null;
        if (meta?.request) {
          try {
            pathname = new URL(meta.request.url).pathname;
            method = meta.request.method;
          } catch {
            pathname = "api";
          }
        }
        await recordApiError({
          module: meta?.module ?? moduleForPath(pathname),
          method,
          path: pathname,
          statusCode: status,
          message: error instanceof Error ? error.message : "Server error",
        });
      } catch {
        // Monitoring must never mask the response.
      }
    }
    if (error instanceof ApiError) {
      return jsonError(error.status, error.message, error.fields, error.details);
    }
    console.error("[api] unhandled error", error);
    return jsonError(500, "Something went wrong. Please try again.");
  }
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const data = await request.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new ApiError(400, "Expected a JSON object.");
    }
    return data as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "Invalid JSON body.");
  }
}

/**
 * Durable shared rate limiter. Counts live in PostgreSQL so limits survive
 * restarts and apply across every serverless instance. Each key is counted in
 * fixed windows of windowMs.
 */
export async function checkRateLimit(key: string, limit = 10, windowMs = 15 * 60 * 1000): Promise<void> {
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs).toISOString();
  try {
    const rows = await query<{ count: number }>(
      `INSERT INTO rate_limit_counters (key, window_start, count)
       VALUES ($1, $2::timestamptz, 1)
       ON CONFLICT (key, window_start)
       DO UPDATE SET count = rate_limit_counters.count + 1
       RETURNING count`,
      [key, windowStart],
    );
    // Housekeeping: remove expired windows for this key (best effort).
    await query("DELETE FROM rate_limit_counters WHERE key = $1 AND window_start < now() - interval '1 day'", [key]).catch(() => undefined);
    if ((rows[0]?.count ?? 0) > limit) {
      throw new ApiError(429, "Too many attempts. Please wait a few minutes and try again.");
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // A database outage must not open the endpoint without any limit; fail closed
    // for protected operations with a clear error.
    console.error("[rate-limit] store unavailable", error);
    throw new ApiError(503, "Security checks are unavailable right now. Try again in a moment.");
  }
}

export async function resetRateLimit(key: string): Promise<void> {
  await query("DELETE FROM rate_limit_counters WHERE key = $1", [key]).catch(() => undefined);
}

export function clientKey(request: Request, suffix: string): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || "unknown";
  return `${ip}:${suffix}`;
}
