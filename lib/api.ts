import { NextResponse } from "next/server";

export class ApiError extends Error {
  status: number;
  fields?: Record<string, string>;

  constructor(status: number, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields;
  }
}

export function jsonError(status: number, message: string, fields?: Record<string, string>) {
  return NextResponse.json({ error: message, fields }, { status });
}

/** Wraps a route handler so validation and unexpected failures return safe JSON. */
export async function apiHandler(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ApiError) {
      return jsonError(error.status, error.message, error.fields);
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

/** Simple in-memory throttle; complements, but does not replace, password hashing. */
const attempts = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(key: string, limit = 10, windowMs = 15 * 60 * 1000): void {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  entry.count += 1;
  if (entry.count > limit) {
    throw new ApiError(429, "Too many attempts. Please wait a few minutes and try again.");
  }
}

export function resetRateLimit(key: string): void {
  attempts.delete(key);
}

export function clientKey(request: Request, suffix: string): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || "unknown";
  return `${ip}:${suffix}`;
}
