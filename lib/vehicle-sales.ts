import type { PoolClient } from "pg";
import { withTransaction } from "./db";
import { lockDealGraph } from "./deal-locks";
import { ensureCustomerForVehicle, linkVehicleToCustomer, unlinkVehicleCustomer } from "./customers";
import { ApiError } from "./api";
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

/** The saved vehicle fields that decide whether a save also records a sale. */
export type VehicleOwnershipUpdate = {
  sale_status: string;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  state: string;
  /** The customer explicitly picked on the edit form, if any. */
  customer_id?: string;
};

/**
 * Ownership only changes for a new sale: a save that marks the record sold for
 * the first time, or an explicit customer picked in that save. Resaving an
 * already-sold record must not demote a newer owner.
 */
export async function applyVehicleUpdateOwnership(
  client: PoolClient,
  vehicleId: string,
  currentSaleStatus: string | null,
  values: VehicleOwnershipUpdate,
  userId: string,
): Promise<void> {
  const explicitCustomerId = values.customer_id ?? "";
  const newlySold = values.sale_status === "sold" && currentSaleStatus !== "sold";
  if (values.sale_status !== "sold") {
    await unlinkVehicleCustomer(client, vehicleId);
    return;
  }
  if (!newlySold && !explicitCustomerId) return;

  if (explicitCustomerId) {
    if (!isUuid(explicitCustomerId)) {
      throw new ApiError(400, "Select a valid customer.", { customer_id: "Select a valid customer." });
    }
    const customer = await client.query<{ id: string }>(
      "SELECT id FROM customers WHERE id = $1 LIMIT 1",
      [explicitCustomerId],
    );
    if (!customer.rows[0]) {
      throw new ApiError(400, "Selected customer not found.", {
        customer_id: "Selected customer not found.",
      });
    }
    await linkVehicleToCustomer(client, vehicleId, explicitCustomerId);
    return;
  }

  await ensureCustomerForVehicle(
    client,
    {
      id: vehicleId,
      customer_name: values.customer_name,
      customer_phone: values.customer_phone,
      customer_email: values.customer_email,
      state: values.state,
    },
    userId,
  );
}

/**
 * The one explicit way to change a vehicle's current owner. Recording a sale
 * promotes the buyer to current_owner, demotes the prior owner to
 * previous_owner with an end date, and keeps every earlier owner in history.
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

    await linkVehicleToCustomer(client, vehicleId, values.customer_id);
    // The title record's display fields follow the sale, so the record and the
    // ownership history never name different buyers.
    await client.query(
      `UPDATE vehicles v
          SET customer_id = $2,
              customer_name = trim(c.first_name || ' ' || c.last_name),
              customer_phone = c.phone,
              customer_email = c.email,
              sale_status = 'sold',
              sale_date = $3
         FROM customers c
        WHERE v.id = $1 AND c.id = $2`,
      [vehicleId, values.customer_id, values.sale_date],
    );
    return { ok: true };
  });
}
