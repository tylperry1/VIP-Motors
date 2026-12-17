import type { PoolClient } from "pg";

/**
 * Records the current customer-vehicle relationship and keeps prior links as
 * history (is_current = false, end_date set) so historical associations survive
 * when a vehicle's customer changes later.
 */
export async function linkCustomerVehicle(
  client: PoolClient,
  vehicleId: string,
  customerId: string | null,
  previousCustomerId: string | null,
): Promise<void> {
  if (previousCustomerId && previousCustomerId !== customerId) {
    await client.query(
      `UPDATE customer_vehicles
          SET is_current = false, end_date = COALESCE(end_date, CURRENT_DATE)
        WHERE vehicle_id = $1 AND customer_id = $2 AND is_current = true`,
      [vehicleId, previousCustomerId],
    );
  }

  if (!customerId) {
    if (!previousCustomerId) {
      await client.query(
        `UPDATE customer_vehicles
            SET is_current = false, end_date = COALESCE(end_date, CURRENT_DATE)
          WHERE vehicle_id = $1 AND is_current = true`,
        [vehicleId],
      );
    }
    return;
  }

  await client.query(
    `UPDATE customer_vehicles
        SET is_current = false, end_date = COALESCE(end_date, CURRENT_DATE)
      WHERE vehicle_id = $1 AND customer_id <> $2 AND is_current = true`,
    [vehicleId, customerId],
  );

  await client.query(
    `INSERT INTO customer_vehicles (customer_id, vehicle_id, relationship, is_current, start_date)
     VALUES ($1, $2, 'customer', true, CURRENT_DATE)
     ON CONFLICT (customer_id, vehicle_id)
     DO UPDATE SET is_current = true, end_date = NULL, updated_at = now()`,
    [customerId, vehicleId],
  );
}
