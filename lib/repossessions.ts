import { ApiError } from "./api";
import { recordAuditEvent } from "./audit";
import { VEHICLE_STATUSES } from "./constants";
import { query } from "./db";
import { createTitleTransaction, getTitleRecord } from "./titles";
import { optionalText, text } from "./validation";

export type RepossessionActor = {
  id: string;
  email: string;
  role?: string | null;
};

/**
 * Shared vehicle repossession lifecycle action used by the existing vehicle
 * repossession endpoint and by an approved charge-off recovery step. It creates
 * the existing title transaction and only changes vehicle status/location when
 * the caller supplies those values.
 */
export async function recordVehicleRepossession(
  vehicleId: string,
  actor: RepossessionActor,
  body: Record<string, unknown>,
  extraDetails: Record<string, unknown> = {},
): Promise<{ transaction: Awaited<ReturnType<typeof createTitleTransaction>> }> {
  const record = await getTitleRecord(vehicleId);
  if (!record) {
    throw new ApiError(404, "This vehicle does not have a title record yet.");
  }
  const titleWorkRequired = body.title_work_required === true;
  const vehicleStatus = text(body.vehicle_status);
  if (vehicleStatus && !VEHICLE_STATUSES.values.includes(vehicleStatus)) {
    throw new ApiError(400, "Select a valid vehicle status.", {
      vehicle_status: "Select a valid vehicle status.",
    });
  }
  const vehicleLocation = optionalText(body.vehicle_location);
  if (vehicleLocation && vehicleLocation.length > 200) {
    throw new ApiError(400, "Vehicle location must be 200 characters or fewer.", {
      vehicle_location: "Vehicle location must be 200 characters or fewer.",
    });
  }

  const transaction = await createTitleTransaction(
    vehicleId,
    {
      transaction_type: titleWorkRequired ? "repossession_title_processing" : "title_reassignment",
      transaction_description: titleWorkRequired
        ? "Repossession title work requested."
        : "Repossession recorded; title work not required.",
      transaction_date: body.transaction_date,
      destination_state: body.destination_state,
      customer_id: body.customer_id,
      party_type: body.party_type,
      party_name: body.party_name,
      new_holder: body.new_holder,
      new_location: body.new_location,
      bmv_location_id: titleWorkRequired ? body.bmv_location_id : undefined,
      received_from: body.received_from,
      notes: body.notes,
      start_new_work: titleWorkRequired,
      title_work_required: titleWorkRequired,
    },
    actor.id,
  );

  if (vehicleStatus || vehicleLocation) {
    await query(
      `UPDATE vehicles
          SET status = COALESCE($2, status),
              vehicle_location = COALESCE($3, vehicle_location),
              updated_at = now()
        WHERE id = $1::uuid`,
      [vehicleId, vehicleStatus || null, vehicleLocation || null],
    );
  }

  await recordAuditEvent({
    event_type: "vehicle.repossession_recorded",
    actorId: actor.id,
    actorEmail: actor.email,
    details: {
      vehicle_id: vehicleId,
      title_transaction_id: transaction.id,
      title_work_required: titleWorkRequired,
      vehicle_status: vehicleStatus || null,
      vehicle_location: vehicleLocation || null,
      ...extraDetails,
    },
  });

  return { transaction };
}
