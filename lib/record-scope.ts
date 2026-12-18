import { ApiError } from "./api";
import { loadAccessContext } from "./access";
import { query } from "./db";
import { accessLocationScope, locationScopeClause } from "./location-filter";
import { isUuid } from "./validation";

export type ScopedRecordType =
  | "customer"
  | "vehicle"
  | "transfer"
  | "expense"
  | "bmv_workflow"
  | "time_entry"
  | "title_transaction";

const SQL: Record<ScopedRecordType, { from: string; column: string; extra?: string }> = {
  customer: { from: "customers c", column: "c.dealership_location_id" },
  vehicle: { from: "vehicles c", column: "c.dealership_location_id", extra: "c.deleted_at IS NULL" },
  transfer: { from: "customer_transfers c LEFT JOIN vehicles v ON v.id = c.vehicle_id", column: "COALESCE(c.dealership_location_id, v.dealership_location_id)", extra: "c.deleted_at IS NULL" },
  expense: { from: "expenses c LEFT JOIN vehicles v ON v.id = c.vehicle_id", column: "COALESCE(c.dealership_location_id, v.dealership_location_id)", extra: "c.deleted_at IS NULL" },
  bmv_workflow: { from: "bmv_workflows c", column: "c.dealership_location_id" },
  time_entry: { from: "time_entries c", column: "c.location_id", extra: "c.deleted_at IS NULL" },
  title_transaction: { from: "title_transactions c LEFT JOIN vehicles v ON v.id = c.vehicle_id", column: "COALESCE(c.dealership_location_id, v.dealership_location_id)", extra: "c.deleted_at IS NULL" },
};

/**
 * Checks that a record exists and is inside the signed-in user's assigned
 * dealership locations. Returns the record's location id. Throws 404 when the
 * record is missing or outside the user's locations (no existence leak).
 */
export async function assertRecordLocation(
  id: string,
  type: ScopedRecordType,
  actor?: { id: string; role: string },
): Promise<{ locationId: string | null }> {
  if (!isUuid(id)) throw new ApiError(404, "Record not found.");
  let access;
  if (actor) {
    access = await loadAccessContext(actor);
  } else {
    const { getAccess } = await import("./auth");
    access = (await getAccess()).access;
  }
  const def = SQL[type];
  const params: unknown[] = [id];
  let scopeSql = "TRUE";
  if (!access.allLocations) {
    const scope = locationScopeClause(def.column, accessLocationScope(access), 2);
    params.push(...scope.params);
    scopeSql = scope.sql;
  }
  const rows = await query<{ location_id: string | null }>(
    `SELECT ${def.column} AS location_id FROM ${def.from}
      WHERE c.id = $1 ${def.extra ? `AND ${def.extra}` : ""} AND ${scopeSql}
      LIMIT 1`,
    params,
  );
  if (!rows[0]) throw new ApiError(404, "Record not found.");
  return { locationId: rows[0].location_id ?? null };
}

/** Throws 403 when a requested location is outside the user's assigned locations. */
export async function assertLocationAllowed(locationId: unknown, actor?: { id: string; role: string }): Promise<void> {
  const id = typeof locationId === "string" ? locationId.trim() : "";
  if (!id) return;
  let access;
  if (actor) access = await loadAccessContext(actor);
  else access = (await (await import("./auth")).getAccess()).access;
  if (access.allLocations) return;
  if (!access.locationIds.includes(id)) {
    throw new ApiError(403, "You can only use dealership locations assigned to you.");
  }
}

/** Throws 404 when a vehicle is outside the signed-in user's dealership locations. */
export async function requireVehicleInScope(vehicleId: string, _userId?: string): Promise<void> {
  await assertRecordLocation(vehicleId, "vehicle");
}
