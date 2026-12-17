import type { PoolClient } from "pg";
import { query } from "./db";
import { isUuid } from "./validation";

export type CustomerActivity = {
  id: string;
  customer_id: string;
  activity_type: string;
  description: string;
  actor_id: string | null;
  actor_name: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export async function logCustomerActivity(
  input: {
    customerId: string | null | undefined;
    actorId?: string | null;
    activityType: string;
    description: string;
    metadata?: Record<string, unknown>;
  },
  client?: PoolClient,
): Promise<void> {
  if (!input.customerId || !isUuid(input.customerId)) return;
  const params = [
    input.customerId,
    input.activityType,
    input.description,
    input.actorId ?? null,
    input.metadata ? JSON.stringify(input.metadata) : null,
  ];
  const sql = `INSERT INTO customer_activities
      (customer_id, activity_type, description, actor_id, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)`;
  try {
    if (client) await client.query(sql, params);
    else await query(sql, params);
  } catch (error) {
    // Activity history must never block the primary business action.
    console.error("[customers] activity log failed", error);
  }
}

export async function listCustomerActivities(customerId: string): Promise<CustomerActivity[]> {
  if (!isUuid(customerId)) return [];
  return query<CustomerActivity>(
    `SELECT a.id, a.customer_id, a.activity_type, a.description, a.actor_id,
            COALESCE(u.name, a.actor_name) AS actor_name, a.metadata, a.created_at
       FROM customer_activities a
       LEFT JOIN users u ON u.id = a.actor_id
      WHERE a.customer_id = $1
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT 300`,
    [customerId],
  );
}
