import type { PoolClient } from "pg";

/**
 * Vehicle saves, deal edits/deletes and customer deletes all touch the
 * vehicles/deals/deal_vehicles relationship in different row orders. Taking
 * this one transaction-scoped advisory lock before any row lock serializes
 * those paths, so PostgreSQL cannot pick a victim with a deadlock error.
 */
export async function lockDealGraph(client: PoolClient): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('deal-graph'))");
}
