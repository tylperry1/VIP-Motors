import { query } from "./db";

export type UserActivityInput = {
  actorId?: string | null;
  actorName?: string | null;
  actorEmail?: string | null;
  affectedUserId?: string | null;
  affectedUserName?: string | null;
  actionType: string;
  description?: string | null;
  previousValue?: unknown;
  newValue?: unknown;
  ip?: string | null;
};

/** Appends one row to the append-only user activity log. Never throws. */
export async function logUserActivity(input: UserActivityInput): Promise<void> {
  try {
    await query(
      `INSERT INTO user_activity_log
         (actor_id, actor_name, actor_email, affected_user_id, affected_user_name,
          action_type, description, previous_value, new_value, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,
      [
        input.actorId ?? null,
        input.actorName ?? null,
        input.actorEmail ?? null,
        input.affectedUserId ?? null,
        input.affectedUserName ?? null,
        input.actionType,
        input.description ?? null,
        input.previousValue === undefined ? null : JSON.stringify(input.previousValue),
        input.newValue === undefined ? null : JSON.stringify(input.newValue),
        input.ip ?? null,
      ],
    );
  } catch (error) {
    console.error("[user-activity] failed to record", input.actionType, error);
  }
}

export type UserActivityRow = {
  id: string;
  actor_name: string | null;
  actor_email: string | null;
  affected_user_id: string | null;
  affected_user_name: string | null;
  action_type: string;
  description: string | null;
  previous_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  ip: string | null;
  created_at: string;
};

export async function listUserActivity(params: {
  affectedUserId?: string | null;
  actionType?: string | null;
  limit?: number;
}): Promise<UserActivityRow[]> {
  const where: string[] = [];
  const values: unknown[] = [];
  if (params.affectedUserId) {
    values.push(params.affectedUserId);
    where.push(`affected_user_id = $${values.length}`);
  }
  if (params.actionType) {
    values.push(params.actionType);
    where.push(`action_type = $${values.length}`);
  }
  const limit = Math.min(Math.max(params.limit ?? 200, 1), 1000);
  values.push(limit);
  const rows = await query<UserActivityRow>(
    `SELECT id, actor_name, actor_email, affected_user_id, affected_user_name, action_type,
            description, previous_value, new_value, ip, created_at
       FROM user_activity_log
      ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY created_at DESC, id DESC
      LIMIT $${values.length}`,
    values,
  );
  return rows.map((row) => ({ ...row, created_at: new Date(row.created_at).toISOString() }));
}
