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

/** Associates an existing vehicle master record with a customer without creating a duplicate vehicle. */
export async function linkExistingVehicleToCustomer(
  customerId: string,
  vehicleId: string,
  actor: { id: string; name?: string | null },
): Promise<{
  vehicle: { id: string; vin: string; label: string; dealership_location: string | null };
  alreadyLinked: boolean;
}> {
  const { ApiError } = await import("./api");
  const { logCustomerActivity } = await import("./customer-activity");
  const { withTransaction } = await import("./db");
  const { isUuid } = await import("./validation");
  if (!isUuid(customerId) || !isUuid(vehicleId)) throw new ApiError(404, "Record not found.");
  return withTransaction(async (client) => {
    const vehicleRows = await client.query<{
      id: string; vin: string; label: string; customer_id: string | null; deleted_at: string | null;
      dealership_location: string | null;
    }>(
      `SELECT v.id, v.vin, concat_ws(' ', v.year, v.make, v.model) AS label,
              v.customer_id, v.deleted_at, COALESCE(l.name, v.dealership_location) AS dealership_location
         FROM vehicles v LEFT JOIN locations l ON l.id = v.dealership_location_id
        WHERE v.id = $1 FOR UPDATE OF v`,
      [vehicleId],
    );
    const vehicle = vehicleRows.rows[0];
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");
    if (vehicle.deleted_at) throw new ApiError(409, "Archived vehicles cannot be associated. Restore the vehicle first.");
    const customerRows = await client.query<{ id: string }>("SELECT id FROM customers WHERE id = $1 FOR UPDATE", [customerId]);
    if (!customerRows.rows[0]) throw new ApiError(404, "Customer not found.");
    const existing = await client.query<{ id: string; is_current: boolean }>(
      "SELECT id, is_current FROM customer_vehicles WHERE customer_id = $1 AND vehicle_id = $2 LIMIT 1",
      [customerId, vehicleId],
    );
    if (vehicle.customer_id === customerId && existing.rows[0]?.is_current) {
      return {
        vehicle: { id: vehicle.id, vin: vehicle.vin, label: vehicle.label, dealership_location: vehicle.dealership_location },
        alreadyLinked: true,
      };
    }
    const previousCustomerId = vehicle.customer_id;
    if (previousCustomerId && previousCustomerId !== customerId) {
      await client.query(
        `UPDATE customer_vehicles SET is_current = false, end_date = COALESCE(end_date, CURRENT_DATE)
          WHERE vehicle_id = $1 AND customer_id = $2 AND is_current = true`,
        [vehicleId, previousCustomerId],
      );
    }
    await client.query(
      `UPDATE customer_vehicles SET is_current = false, end_date = COALESCE(end_date, CURRENT_DATE)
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
    await client.query("UPDATE vehicles SET customer_id = $2, updated_at = now() WHERE id = $1", [vehicleId, customerId]);
    await logCustomerActivity(
      {
        customerId,
        actorId: actor.id,
        activityType: "customer.vehicle_associated",
        description: `Vehicle ${vehicle.label || "Vehicle"} (${vehicle.vin}) associated with this customer.`,
        metadata: { vehicle_id: vehicleId, vin: vehicle.vin, previous_customer_id: previousCustomerId },
      },
      client,
    );
    if (previousCustomerId && previousCustomerId !== customerId) {
      await logCustomerActivity(
        {
          customerId: previousCustomerId,
          actorId: actor.id,
          activityType: "customer.vehicle_removed",
          description: `Vehicle ${vehicle.label || "Vehicle"} (${vehicle.vin}) moved to another customer. Historical association preserved.`,
          metadata: { vehicle_id: vehicleId, vin: vehicle.vin, new_customer_id: customerId },
        },
        client,
      );
    }
    return {
      vehicle: { id: vehicle.id, vin: vehicle.vin, label: vehicle.label, dealership_location: vehicle.dealership_location },
      alreadyLinked: false,
    };
  });
}
