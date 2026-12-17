import type { PoolClient } from "pg";
import { query } from "./db";
import { isUuid } from "./validation";

export type Deal = {
  id: string;
  deal_number: string;
  customer_id: string | null;
  customer_name: string | null;
  vehicle_id: string | null;
  vehicle_label: string | null;
  vin: string | null;
  location_id: string | null;
  dealership_location: string | null;
  created_at: string;
  updated_at: string;
};

const SELECT = `
  SELECT d.id, d.deal_number, d.customer_id,
         NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
         d.vehicle_id,
         CASE WHEN v.id IS NULL THEN NULL ELSE concat_ws(' ', v.year, v.make, v.model) END AS vehicle_label,
         v.vin,
         d.location_id, COALESCE(l.name, d.dealership_location) AS dealership_location,
         d.created_at, d.updated_at
    FROM deals d
    LEFT JOIN customers c ON c.id = d.customer_id
    LEFT JOIN vehicles v ON v.id = d.vehicle_id
    LEFT JOIN locations l ON l.id = d.location_id
`;

export async function searchDeals(options: { search?: string; customerId?: string; limit?: number } = {}): Promise<Deal[]> {
  const term = (options.search ?? "").trim().slice(0, 100);
  const customerId = isUuid(options.customerId ?? "") ? options.customerId : "";
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  return query<Deal>(
    `${SELECT}
      WHERE ($1 = ''
        OR d.deal_number ILIKE $1
        OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $1
        OR COALESCE(v.vin, '') ILIKE $1
        OR COALESCE(concat_ws(' ', v.year, v.make, v.model), '') ILIKE $1
        OR COALESCE(l.name, d.dealership_location, '') ILIKE $1)
        AND ($2 = '' OR d.customer_id = NULLIF($2, '')::uuid)
      ORDER BY d.created_at DESC, d.id DESC
      LIMIT $3`,
    [term ? `%${term}%` : "", customerId, limit],
  );
}

export async function getDeal(id: string): Promise<Deal | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Deal>(`${SELECT} WHERE d.id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export type DealSyncInput = {
  vehicleId: string;
  customerId: string | null;
  dealId: string | null;
  dealNumber: string | null;
  locationId: string | null;
  locationName: string | null;
  userId?: string | null;
};

/**
 * Keeps one deal record in sync with a vehicle's deal number, customer and
 * dealership location. Existing deals for other vehicles are never overwritten:
 * selecting a shared deal number for another vehicle creates its own deal row.
 */
export async function syncDealForVehicle(client: PoolClient, input: DealSyncInput): Promise<string | null> {
  const dealNumber = (input.dealNumber ?? "").trim();
  const current = await client.query<{ deal_id: string | null }>(
    "SELECT deal_id FROM vehicles WHERE id = $1 FOR UPDATE",
    [input.vehicleId],
  );

  if (!dealNumber) {
    if (current.rows[0]?.deal_id) {
      await client.query(
        "UPDATE deals SET vehicle_id = NULL WHERE id = $1 AND vehicle_id = $2",
        [current.rows[0].deal_id, input.vehicleId],
      );
    }
    return null;
  }

  if (input.dealId && isUuid(input.dealId)) {
    const selected = await client.query<{ id: string; vehicle_id: string | null }>(
      "SELECT id, vehicle_id FROM deals WHERE id = $1 FOR UPDATE",
      [input.dealId],
    );
    const deal = selected.rows[0];
    if (deal && (deal.vehicle_id === null || deal.vehicle_id === input.vehicleId)) {
      await client.query(
        `UPDATE deals
            SET deal_number = $2, customer_id = $3, vehicle_id = $4,
                location_id = CASE
                  WHEN location_id IS NULL AND NULLIF(btrim(dealership_location), '') IS NULL THEN $5
                  ELSE location_id
                END,
                dealership_location = COALESCE(NULLIF(btrim(dealership_location), ''), $6)
          WHERE id = $1`,
        [deal.id, dealNumber, input.customerId, input.vehicleId, input.locationId, input.locationName],
      );
      return deal.id;
    }
  }

  const own = await client.query<{ id: string }>(
    "SELECT id FROM deals WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
    [input.vehicleId],
  );
  if (own.rows[0]) {
    await client.query(
      `UPDATE deals
          SET deal_number = $2, customer_id = $3,
              location_id = CASE
                WHEN location_id IS NULL AND NULLIF(btrim(dealership_location), '') IS NULL THEN $4
                ELSE location_id
              END,
              dealership_location = COALESCE(NULLIF(btrim(dealership_location), ''), $5)
        WHERE id = $1`,
      [own.rows[0].id, dealNumber, input.customerId, input.locationId, input.locationName],
    );
    return own.rows[0].id;
  }

  const inserted = await client.query<{ id: string }>(
    `INSERT INTO deals (deal_number, customer_id, vehicle_id, location_id, dealership_location, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [dealNumber, input.customerId, input.vehicleId, input.locationId, input.locationName, input.userId ?? null],
  );
  return inserted.rows[0].id;
}
