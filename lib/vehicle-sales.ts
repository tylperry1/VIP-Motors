import type { PoolClient } from "pg";
import { withTransaction } from "./db";
import { lockDealGraph } from "./deal-locks";
import { linkVehicleToCustomer } from "./customers";
import { isUuid, validDateParam } from "./validation";

export type VehicleSaleValues = {
  customer_id: string;
  sale_date: string;
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function validateVehicleSale(body: Record<string, unknown>):
  | { ok: true; values: VehicleSaleValues }
  | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  const customerId = typeof body.customer_id === "string" ? body.customer_id.trim() : "";
  if (!isUuid(customerId)) errors.customer_id = "Select the customer who bought the vehicle.";

  const rawDate = typeof body.sale_date === "string" ? body.sale_date.trim() : "";
  // A recorded sale always has a date; today is the sensible default.
  const saleDate = rawDate ? validDateParam(rawDate) : todayIso();
  if (!saleDate) errors.sale_date = "Enter a valid sale date (YYYY-MM-DD).";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, values: { customer_id: customerId, sale_date: saleDate } };
}

export type VehicleSaleResult =
  | { ok: true }
  | { ok: false; reason: "vehicle" | "customer" };

/**
 * The one way a vehicle gets an owner: demote the current owner, link this
 * customer as the current owner and copy their details onto the title record,
 * which marks it sold. Call it inside the caller's transaction.
 */
export async function recordVehicleOwner(
  client: PoolClient,
  vehicleId: string,
  customerId: string,
  saleDate: string | null = null,
): Promise<void> {
  await linkVehicleToCustomer(client, vehicleId, customerId);
  await client.query(
    `UPDATE vehicles v
        SET customer_id = $2,
            customer_name = trim(c.first_name || ' ' || c.last_name),
            customer_phone = c.phone,
            customer_email = c.email,
            sale_status = 'sold',
            sale_date = COALESCE($3::date, CURRENT_DATE)
       FROM customers c
      WHERE v.id = $1 AND c.id = $2`,
    [vehicleId, customerId, saleDate],
  );
}

/**
 * The one explicit way to change a vehicle's current owner. The prior owner
 * moves to previous_owner with an end date and every earlier owner stays in the
 * history, which is why a resale can follow a repossession.
 */
export async function recordVehicleSale(
  vehicleId: string,
  values: VehicleSaleValues,
): Promise<VehicleSaleResult> {
  return withTransaction(async (client) => {
    await lockDealGraph(client);
    const vehicles = await client.query<{ id: string }>(
      "SELECT id FROM vehicles WHERE id = $1 FOR UPDATE",
      [vehicleId],
    );
    if (!vehicles.rows[0]) return { ok: false, reason: "vehicle" };

    const customers = await client.query<{ id: string }>(
      "SELECT id FROM customers WHERE id = $1 LIMIT 1",
      [values.customer_id],
    );
    if (!customers.rows[0]) return { ok: false, reason: "customer" };

    await recordVehicleOwner(client, vehicleId, values.customer_id, values.sale_date);
    return { ok: true };
  });
}
