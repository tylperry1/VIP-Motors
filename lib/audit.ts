import { query } from "./db";

export type AuditEvent = {
  event_type: string;
  actorId?: string | null;
  actorEmail?: string | null;
  targetUserId?: string | null;
  targetEmail?: string | null;
  details?: Record<string, unknown>;
  ip?: string | null;
};

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  return forwarded.split(",")[0]?.trim() || "unknown";
}

/**
 * Appends a security or administrative event. The audit table rejects updates
 * and deletes at the database level, so this is the only write path.
 */
export async function recordAuditEvent(event: AuditEvent): Promise<void> {
  try {
    await query(
      `INSERT INTO audit_log (event_type, actor_id, actor_email, target_user_id, target_email, details, ip)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [
        event.event_type,
        event.actorId ?? null,
        event.actorEmail ?? null,
        event.targetUserId ?? null,
        event.targetEmail ?? null,
        JSON.stringify(event.details ?? {}),
        event.ip ?? null,
      ],
    );
  } catch (error) {
    // Audit failures must never break the user-facing action, but they must be visible.
    console.error("[audit] failed to record event", event.event_type, error);
  }
}
