import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { recordAuditEvent } from "@/lib/audit";
import { query } from "@/lib/db";
import { accessLocationScope } from "@/lib/location-filter";
import { requireVehicleInScope } from "@/lib/record-scope";
import { createTitleTransaction, getTitleRecord } from "@/lib/titles";
import { VEHICLE_STATUSES } from "@/lib/constants";
import { optionalText, text } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Records a repossession as a vehicle lifecycle event. It keeps the previous
 * customer association, optionally updates vehicle status and vehicle location,
 * and creates a new title transaction only after the user confirms the action.
 */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess(
      "titles:edit",
      "You do not have permission to record a repossession.",
    );
    const { id } = await params;
    await requireVehicleInScope(id, user.id);
    const record = await getTitleRecord(id);
    if (!record) {
      throw new ApiError(404, "This vehicle does not have a title record yet.");
    }
    const body = await readJson(request);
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
      id,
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
      user.id,
    );

    if (vehicleStatus || vehicleLocation) {
      await query(
        `UPDATE vehicles
            SET status = COALESCE($2, status),
                vehicle_location = COALESCE($3, vehicle_location),
                updated_at = now()
          WHERE id = $1::uuid`,
        [id, vehicleStatus || null, vehicleLocation || null],
      );
    }

    await recordAuditEvent({
      event_type: "vehicle.repossession_recorded",
      actorId: user.id,
      actorEmail: user.email,
      details: {
        vehicle_id: id,
        title_transaction_id: transaction.id,
        title_work_required: titleWorkRequired,
        vehicle_status: vehicleStatus || null,
        vehicle_location: vehicleLocation || null,
        scope: accessLocationScope(access).mode,
      },
    });

    return Response.json({ transaction }, { status: 201 });
  }, { request, module: "vehicles" });
}
