import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { isUuid, text } from "@/lib/validation";
import {
  getTitleOperationsBundle,
  recordTitleMovement,
  updateTitleOperations,
} from "@/lib/title-operations";

export const dynamic = "force-dynamic";

/**
 * Bulk title operations. Every vehicle is checked against the actor's location
 * scope individually. Stage/assignment changes keep per-title history and
 * location changes create one permanent movement per title.
 */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("titles:edit", "You do not have permission to run bulk title operations.");
    const body = (await readJson(request)) as Record<string, unknown>;
    const action = text(body.action);
    const rawIds = body.vehicleIds ?? body.vehicle_ids;
    const ids = Array.isArray(rawIds)
      ? (rawIds as unknown[]).filter((id): id is string => typeof id === "string" && isUuid(id))
      : [];
    if (ids.length === 0) throw new ApiError(400, "Select at least one title record.");
    if (ids.length > 200) throw new ApiError(400, "Select 200 titles or fewer per bulk operation.");
    if (!["assign_employee", "physical_location", "processing_stage", "generate_batch"].includes(action)) {
      throw new ApiError(400, "Choose a valid bulk title operation.");
    }
    if (action === "physical_location" && !text(body.new_location)) {
      throw new ApiError(400, "Select the new physical location.");
    }
    const scope = accessLocationScope(access);
    const succeeded: Array<Record<string, unknown>> = [];
    const failed: Array<{ vehicle_id: string; error: string }> = [];
    const batchNumber = `TB-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    for (const vehicleId of Array.from(new Set(ids))) {
      try {
        if (action === "assign_employee") {
          await updateTitleOperations(vehicleId, user, { assigned_employee_id: body.assigned_employee_id ?? null, note: `Bulk assignment${body.reason ? `: ${text(body.reason)}` : ""}` }, scope);
          succeeded.push({ vehicle_id: vehicleId });
        } else if (action === "processing_stage") {
          await updateTitleOperations(vehicleId, user, { processing_status: text(body.processing_status) || undefined, note: `Bulk stage update${body.reason ? `: ${text(body.reason)}` : ""}` }, scope);
          succeeded.push({ vehicle_id: vehicleId });
        } else if (action === "physical_location") {
          const movement = await recordTitleMovement(vehicleId, user, {
            new_location: text(body.new_location),
            reason: text(body.reason) || "Bulk physical location update",
            notes: text(body.notes) || null,
            received_by_user_id: body.received_by_user_id ?? null,
            handoff_required: body.handoff_required === true,
          }, scope);
          succeeded.push({ vehicle_id: vehicleId, movement_id: movement.id });
        } else {
          const bundle = await getTitleOperationsBundle(vehicleId, scope);
          await updateTitleOperations(vehicleId, user, { note: `Included in submission batch ${batchNumber}` }, scope);
          succeeded.push({
            vehicle_id: vehicleId,
            batch_number: batchNumber,
            vin: bundle.vehicle.vin,
            vehicle_label: bundle.vehicle.vehicle_label,
            processing_status: bundle.vehicle.processing_status,
            physical_location: bundle.vehicle.physical_location,
            assigned_employee_name: bundle.vehicle.assigned_employee_name,
            bmv_office: bundle.submissions[0]?.bmv_location_name ?? null,
            unacknowledged_handoff: bundle.movements.some((movement) => movement.handoff_required && !movement.acknowledged_at),
          });
        }
      } catch (error) {
        failed.push({ vehicle_id: vehicleId, error: error instanceof Error ? error.message : "Unable to update this title." });
      }
    }
    return Response.json({
      ok: true,
      action,
      batch_number: action === "generate_batch" ? batchNumber : null,
      requested: ids.length,
      succeeded: succeeded.length,
      failed,
      items: succeeded,
    });
  });
}
