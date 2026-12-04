import type { PoolClient } from "pg";
import { withTransaction } from "./db";
import { lockDealGraph } from "./deal-locks";
import type { CustomerDeal } from "./customers";
import { isUuid, optionalDate } from "./validation";

export type DealValues = {
  deal_number: string;
  location_id: string;
  purchase_date: string | null;
  sale_date: string | null;
  vehicle_id: string | null;
};

export function validateDeal(body: Record<string, unknown>):
  | { ok: true; values: DealValues }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  const dealNumber = typeof body.deal_number === "string" ? body.deal_number.trim() : "";
  if (!dealNumber) errors.deal_number = "Deal number is required.";
  else if (dealNumber.length > 60) errors.deal_number = "Deal number must be 60 characters or fewer.";

  const locationId = typeof body.location_id === "string" ? body.location_id.trim() : "";
  if (!isUuid(locationId)) errors.location_id = "Select a dealership location.";

  const rawVehicleId = typeof body.vehicle_id === "string" ? body.vehicle_id.trim() : "";
  if (rawVehicleId && !isUuid(rawVehicleId)) errors.vehicle_id = "Select a valid vehicle.";

  const purchaseDate = optionalDate(body.purchase_date, "purchase_date", errors);
  const saleDate = optionalDate(body.sale_date, "sale_date", errors);
  if (purchaseDate && saleDate && saleDate < purchaseDate) {
    errors.sale_date = "Sale date cannot be before the purchase date.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    values: {
      deal_number: dealNumber,
      location_id: locationId,
      purchase_date: purchaseDate,
      sale_date: saleDate,
      vehicle_id: rawVehicleId || null,
    },
  };
}

async function attachVehicleToDeal(
  client: PoolClient,
  dealId: string,
  vehicleId: string,
  dealNumber: string,
): Promise<void> {
  await client.query(
    `INSERT INTO deal_vehicles (deal_id, vehicle_id, role)
     VALUES ($1, $2, 'sold')
     ON CONFLICT (deal_id, vehicle_id) DO NOTHING`,
    [dealId, vehicleId],
  );
  // Only fill in the primary link when the vehicle has none. An existing
  // primary deal stays untouched; the vehicle simply joins this deal too.
  await client.query(
    `UPDATE vehicles
        SET deal_number = CASE
              WHEN deal_id IS NULL AND COALESCE(trim(deal_number), '') = '' THEN $3
              ELSE deal_number
            END,
            deal_id = COALESCE(deal_id, $2)
      WHERE id = $1`,
    [vehicleId, dealId, dealNumber],
  );
}

export async function createCustomerDeal(
  customerId: string,
  values: DealValues,
  userId: string,
): Promise<{ deal: CustomerDeal; existing: boolean } | null> {
  return withTransaction(async (client) => {
    await lockDealGraph(client);
    // Serialize manual deal creation for the same number/customer/location so a
    // double-click cannot create two records.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('deal'), hashtext($1))", [
      `${values.location_id}|${customerId}|${values.deal_number.toLowerCase()}`,
    ]);

    const existing = await client.query<{ id: string }>(
      `SELECT id FROM deals
        WHERE lower(deal_number) = lower($1)
          AND customer_id = $2
          AND location_id = $3
        ORDER BY created_at ASC
        LIMIT 1
        FOR UPDATE`,
      [values.deal_number, customerId, values.location_id],
    );

    let dealId = existing.rows[0]?.id ?? null;
    const wasExisting = dealId !== null;

    if (!dealId) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO deals
           (deal_number, customer_id, vehicle_id, location_id, purchase_date, sale_date, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING id`,
        [
          values.deal_number,
          customerId,
          values.vehicle_id,
          values.location_id,
          values.purchase_date,
          values.sale_date,
          userId,
        ],
      );
      dealId = inserted.rows[0].id;
    }

    if (values.vehicle_id) {
      // A deal only links the vehicle. The current owner changes only when a
      // sale is recorded, so entering an old deal cannot demote the real owner
      // or replace the title record's primary deal.
      await attachVehicleToDeal(client, dealId, values.vehicle_id, values.deal_number);
    }

    const rows = await client.query<CustomerDeal>(
      `SELECT d.*, l.location_name, v.vin, v.year, v.make, v.model
         FROM deals d
         LEFT JOIN locations l ON l.id = d.location_id
         LEFT JOIN vehicles v ON v.id = d.vehicle_id
        WHERE d.id = $1 LIMIT 1`,
      [dealId],
    );
    const deal = rows.rows[0];
    return deal ? { deal, existing: wasExisting } : null;
  });
}

export async function updateCustomerDeal(
  id: string,
  values: DealValues,
): Promise<{ deal: CustomerDeal } | { conflict: string } | null> {
  return withTransaction(async (client) => {
    await lockDealGraph(client);
    const currentResult = await client.query<{
      customer_id: string | null;
      vehicle_id: string | null;
      deal_number: string;
    }>(
      "SELECT customer_id, vehicle_id, deal_number FROM deals WHERE id = $1 FOR UPDATE",
      [id],
    );
    const current = currentResult.rows[0];
    if (!current) return null;

    await client.query("SELECT pg_advisory_xact_lock(hashtext('deal'), hashtext($1))", [
      `${values.location_id}|${current.customer_id ?? ""}|${values.deal_number.toLowerCase()}`,
    ]);

    const duplicate = await client.query<{ id: string }>(
      `SELECT id FROM deals
        WHERE lower(deal_number) = lower($1)
          AND customer_id IS NOT DISTINCT FROM $2
          AND location_id IS NOT DISTINCT FROM $3
          AND id <> $4
        LIMIT 1`,
      [values.deal_number, current.customer_id, values.location_id, id],
    );
    const conflict = duplicate.rows[0];
    if (conflict) return { conflict: conflict.id };

    const previousVehicleId = current.vehicle_id;
    const nextVehicleId = values.vehicle_id;

    if (previousVehicleId && previousVehicleId !== nextVehicleId) {
      // The vehicle this deal used to point at stops being its primary deal,
      // but only when this deal actually owned that primary link.
      await client.query(
        `UPDATE vehicles
            SET deal_number = CASE WHEN deal_id = $1 THEN NULL ELSE deal_number END,
                deal_id = CASE WHEN deal_id = $1 THEN NULL ELSE deal_id END
          WHERE id = $2`,
        [id, previousVehicleId],
      );
      await client.query(
        "DELETE FROM deal_vehicles WHERE deal_id = $1 AND vehicle_id = $2",
        [id, previousVehicleId],
      );
    }

    await client.query(
      `UPDATE deals
          SET deal_number = $2, location_id = $3, purchase_date = $4,
              sale_date = $5, vehicle_id = $6
        WHERE id = $1`,
      [
        id,
        values.deal_number,
        values.location_id,
        values.purchase_date,
        values.sale_date,
        nextVehicleId,
      ],
    );

    if (nextVehicleId) {
      await client.query(
        `INSERT INTO deal_vehicles (deal_id, vehicle_id, role)
         VALUES ($1, $2, 'sold')
         ON CONFLICT (deal_id, vehicle_id) DO NOTHING`,
        [id, nextVehicleId],
      );
      await client.query(
        "UPDATE vehicles SET deal_id = COALESCE(deal_id, $2) WHERE id = $1",
        [nextVehicleId, id],
      );
      // Keep the primary vehicle's source deal number in step with the deal.
      await client.query(
        "UPDATE vehicles SET deal_number = $3 WHERE id = $1 AND deal_id = $2",
        [nextVehicleId, id, values.deal_number],
      );

      // Editing a deal never changes ownership. Re-pointing an old deal or
      // resaving it leaves the newer owner (for example after a repossession
      // resale) untouched; record the sale on the vehicle instead.
    }

    if (current.deal_number !== values.deal_number) {
      await client.query("UPDATE vehicles SET deal_number = $2 WHERE deal_id = $1", [
        id,
        values.deal_number,
      ]);
    }

    const rows = await client.query<CustomerDeal>(
      `SELECT d.*, l.location_name, v.vin, v.year, v.make, v.model
         FROM deals d
         LEFT JOIN locations l ON l.id = d.location_id
         LEFT JOIN vehicles v ON v.id = d.vehicle_id
        WHERE d.id = $1 LIMIT 1`,
      [id],
    );
    const deal = rows.rows[0];
    return deal ? { deal } : null;
  });
}

export async function deleteDeal(id: string): Promise<boolean> {
  return withTransaction(async (client) => {
    await lockDealGraph(client);
    const existing = await client.query<{ id: string }>(
      "SELECT id FROM deals WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!existing.rows[0]) return false;

    // Clear the primary deal first so the vehicle record no longer carries the
    // deleted deal number and cannot recreate it on its next edit.
    await client.query(
      "UPDATE vehicles SET deal_id = NULL, deal_number = NULL WHERE deal_id = $1",
      [id],
    );
    await client.query("DELETE FROM record_notes WHERE record_type = 'deal' AND record_id = $1", [id]);
    await client.query("DELETE FROM deals WHERE id = $1", [id]);
    return true;
  });
}
