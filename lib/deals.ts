import type { PoolClient } from "pg";
import { query } from "./db";
import { lockDealGraph } from "./deal-locks";
import type { CustomerDeal } from "./customers";

async function detachVehicleFromPrimaryDeal(
  client: PoolClient,
  vehicleId: string,
  previousDealId: string | null,
  keepDealId: string | null,
): Promise<void> {
  // Only the previous primary deal is detached. The vehicle may legitimately
  // belong to other deals through deal_vehicles, and those memberships stay.
  if (!previousDealId || previousDealId === keepDealId) return;
  await client.query("DELETE FROM deal_vehicles WHERE deal_id = $1 AND vehicle_id = $2", [
    previousDealId,
    vehicleId,
  ]);
  await client.query(
    `UPDATE deals d
        SET vehicle_id = (
          SELECT dv.vehicle_id FROM deal_vehicles dv
           WHERE dv.deal_id = d.id
           ORDER BY dv.vehicle_id
           LIMIT 1
        )
      WHERE d.id = $1 AND d.vehicle_id = $2`,
    [previousDealId, vehicleId],
  );
}

export async function syncDealForVehicle(
  client: PoolClient,
  vehicleId: string,
  userId: string | null,
): Promise<string | null> {
  await lockDealGraph(client);
  const vehicleResult = await client.query<{
    id: string;
    deal_number: string | null;
    customer_id: string | null;
    location_id: string;
    purchase_date: string | null;
    sale_date: string | null;
    vin: string;
    deal_id: string | null;
  }>(
    `SELECT id, deal_number, customer_id, location_id, purchase_date, sale_date, vin, deal_id
       FROM vehicles WHERE id = $1 FOR UPDATE`,
    [vehicleId],
  );
  const vehicle = vehicleResult.rows[0];
  if (!vehicle) return null;

  const dealNumber = (vehicle.deal_number ?? "").trim();
  if (!dealNumber) {
    await client.query("UPDATE vehicles SET deal_id = NULL WHERE id = $1", [vehicleId]);
    await detachVehicleFromPrimaryDeal(client, vehicleId, vehicle.deal_id, null);
    return null;
  }

  // A vehicle that already points at this deal keeps that deal and its edited
  // location. The vehicle may sit at a different lot; re-deriving the deal from
  // the vehicle location would otherwise split it into a second deal.
  const primaryResult = vehicle.deal_id
    ? await client.query<{ id: string; deal_number: string; customer_id: string | null }>(
        "SELECT id, deal_number, customer_id FROM deals WHERE id = $1 FOR UPDATE",
        [vehicle.deal_id],
      )
    : null;
  const primary = primaryResult?.rows[0] ?? null;
  if (
    primary &&
    primary.deal_number.trim().toLowerCase() === dealNumber.toLowerCase() &&
    primary.customer_id === vehicle.customer_id
  ) {
    await client.query(
      `UPDATE deals SET
         vehicle_id = COALESCE(vehicle_id, $2),
         purchase_date = COALESCE(purchase_date, $3),
         sale_date = COALESCE(sale_date, $4)
       WHERE id = $1`,
      [primary.id, vehicle.id, vehicle.purchase_date, vehicle.sale_date],
    );
    await client.query("UPDATE vehicles SET deal_id = $2 WHERE id = $1", [vehicleId, primary.id]);
    await client.query(
      `INSERT INTO deal_vehicles (deal_id, vehicle_id, role)
       VALUES ($1, $2, 'sold')
       ON CONFLICT (deal_id, vehicle_id) DO NOTHING`,
      [primary.id, vehicle.id],
    );
    return primary.id;
  }

  const lockKey = `${vehicle.location_id}|${vehicle.customer_id ?? ""}|${dealNumber.toLowerCase()}`;
  await client.query("SELECT pg_advisory_xact_lock(hashtext('deal'), hashtext($1))", [lockKey]);

  const existing = await client.query<{ id: string }>(
    `SELECT id FROM deals
      WHERE lower(deal_number) = lower($1)
        AND location_id IS NOT DISTINCT FROM $2
        AND customer_id IS NOT DISTINCT FROM $3
      ORDER BY created_at ASC
      LIMIT 1
      FOR UPDATE`,
    [dealNumber, vehicle.location_id, vehicle.customer_id],
  );

  let dealId = existing.rows[0]?.id ?? null;
  if (!dealId) {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO deals
         (deal_number, customer_id, vehicle_id, location_id, purchase_date, sale_date, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id`,
      [
        dealNumber,
        vehicle.customer_id,
        vehicle.id,
        vehicle.location_id,
        vehicle.purchase_date,
        vehicle.sale_date,
        userId,
      ],
    );
    dealId = inserted.rows[0].id;
  } else {
    await client.query(
      `UPDATE deals SET
         vehicle_id = COALESCE(vehicle_id, $2),
         purchase_date = COALESCE($3, purchase_date),
         sale_date = COALESCE($4, sale_date)
       WHERE id = $1`,
      [dealId, vehicle.id, vehicle.purchase_date, vehicle.sale_date],
    );
  }

  await detachVehicleFromPrimaryDeal(client, vehicleId, vehicle.deal_id, dealId);
  await client.query("UPDATE vehicles SET deal_id = $2 WHERE id = $1", [vehicleId, dealId]);
  await client.query(
    `INSERT INTO deal_vehicles (deal_id, vehicle_id, role)
     VALUES ($1, $2, 'sold')
     ON CONFLICT (deal_id, vehicle_id) DO NOTHING`,
    [dealId, vehicle.id],
  );
  return dealId;
}

export async function getDeal(id: string): Promise<CustomerDeal | null> {
  const rows = await query<CustomerDeal>(
    `SELECT d.*, l.location_name, v.vin, v.year, v.make, v.model
       FROM deals d
       LEFT JOIN locations l ON l.id = d.location_id
       LEFT JOIN vehicles v ON v.id = d.vehicle_id
      WHERE d.id = $1 LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function getDealsForVehicle(vehicleId: string): Promise<CustomerDeal[]> {
  return query<CustomerDeal>(
    `SELECT d.*, l.location_name, v.vin, v.year, v.make, v.model
       FROM deals d
       LEFT JOIN locations l ON l.id = d.location_id
       LEFT JOIN vehicles v ON v.id = d.vehicle_id
      WHERE d.vehicle_id = $1
         OR d.id IN (SELECT deal_id FROM vehicles WHERE id = $1 AND deal_id IS NOT NULL)
         OR d.id IN (SELECT deal_id FROM deal_vehicles WHERE vehicle_id = $1)
      ORDER BY d.created_at DESC`,
    [vehicleId],
  );
}

export async function searchDeals(search: string, limit = 10, customerId = ""): Promise<CustomerDeal[]> {
  const value = search.trim().slice(0, 100);
  if (!value) return [];
  return query<CustomerDeal>(
    `SELECT d.*, l.location_name, v.vin, v.year, v.make, v.model
       FROM deals d
       LEFT JOIN locations l ON l.id = d.location_id
       LEFT JOIN vehicles v ON v.id = d.vehicle_id
      WHERE ($3 = '' OR d.customer_id = $3::uuid)
        AND (d.deal_number ILIKE $1
          OR COALESCE(v.vin, '') ILIKE $1
          OR COALESCE(v.customer_name, '') ILIKE $1)
      ORDER BY d.created_at DESC
      LIMIT $2`,
    [`%${value}%`, limit, customerId],
  );
}
