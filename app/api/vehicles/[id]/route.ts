import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query, withTransaction } from "@/lib/db";
import { lockDealGraph } from "@/lib/deal-locks";
import { deleteStoredDocuments } from "@/lib/blob";
import { getVehicle, type Vehicle } from "@/lib/vehicles";
import { isUuid, validateVehicle } from "@/lib/validation";
import { canOverrideDuplicate } from "@/lib/roles";
import { syncDealForVehicle } from "@/lib/deals";

type Params = { params: Promise<{ id: string }> };

type DuplicateVehicle = {
  id: string;
  vin: string;
  deal_number: string | null;
  status: string;
  customer_name: string | null;
};

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    const vehicle = await getVehicle(id);
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");
    return Response.json({ vehicle });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");

    const body = await readJson(request);

    if (body.markReviewed === true) {
      await query("UPDATE vehicles SET needs_review = false, review_note = NULL WHERE id = $1", [id]);
      const vehicle = await getVehicle(id);
      if (!vehicle) throw new ApiError(404, "Vehicle not found.");
      return Response.json({ vehicle });
    }

    // Existing sold records may predate the newer deal/BMV/phone/purchase
    // fields. Those are required for a new title, not when editing an old one.
    const result = validateVehicle(body, { requireNewTitleFields: false });
    if (!result.ok) {
      return Response.json({ error: "Please correct the highlighted fields.", fields: result.errors }, { status: 400 });
    }
    const values = result.values;

    const canOverride = canOverrideDuplicate(user.role);
    const confirmed = body.confirmDuplicate === true || body.confirmDuplicate === "true";

    const outcome = await withTransaction<{ conflict: DuplicateVehicle } | { vehicle: Vehicle }>(async (client) => {
      await lockDealGraph(client);
      const existing = await client.query<Vehicle>("SELECT * FROM vehicles WHERE id = $1 FOR UPDATE", [id]);
      const current = existing.rows[0];
      if (!current) throw new ApiError(404, "Vehicle not found.");

      // Keep an older record editable if its location has since been retired;
      // a newly selected location must still be active.
      const location = await client.query<{ active: boolean }>(
        "SELECT active FROM locations WHERE id = $1 LIMIT 1",
        [values.location_id],
      );
      if (!location.rows[0] || (!location.rows[0].active && values.location_id !== current.location_id)) {
        throw new ApiError(400, "Please correct the highlighted fields.", {
          location_id: "Select an active dealership location.",
        });
      }

      await client.query("SELECT pg_advisory_xact_lock(hashtext('vehicle'), hashtext(upper($1)))", [values.vin]);

      const duplicates = await client.query<DuplicateVehicle>(
        `SELECT id, vin, deal_number, status, customer_name
           FROM vehicles
          WHERE upper(regexp_replace(vin, '[[:space:]-]', '', 'g')) = upper($1)
            AND status NOT IN ('completed', 'title_issued')
            AND id <> $2
          LIMIT 1`,
        [values.vin, id],
      );
      const duplicate = duplicates.rows[0];
      if (duplicate && (!confirmed || !canOverride)) {
        return { conflict: duplicate };
      }

      const updated = await client.query<Vehicle>(
        // A save edits the title record only. The owner, sale date and sale
        // status are written by recordVehicleSale, never by this update.
        `UPDATE vehicles SET
           vin = $2, year = $3, make = $4, model = $5, location_id = $6,
           state = $7, date_added = $8, purchase_date = $9, title_number = $10,
           title_source = $11, status = $12, date_title_received = $13,
           date_submitted = $14, date_issued = $15, notes = $16, deal_number = $17,
           bmv_state = $18, paid_via = $19, contact_date = $20, complete_by = $21,
           repossession_date = $22, repossessed_from = $23
         WHERE id = $1
         RETURNING *`,
        [
          id,
          values.vin,
          Number(values.year),
          values.make,
          values.model,
          values.location_id,
          values.state,
          values.date_added,
          values.purchase_date,
          values.title_number,
          values.title_source,
          values.status,
          values.date_title_received,
          values.date_submitted,
          values.date_issued,
          values.notes,
          values.deal_number,
          values.bmv_state,
          values.paid_via,
          values.contact_date,
          values.complete_by,
          values.repossession_date,
          values.repossessed_from,
        ],
      );

      if (current.status !== values.status) {
        await client.query(
          `INSERT INTO status_history (vehicle_id, previous_status, new_status, changed_by)
           VALUES ($1, $2, $3, $4)`,
          [id, current.status, values.status, user.id],
        );
      }

      await syncDealForVehicle(client, id, user.id);
      return { vehicle: updated.rows[0] };
    });

    if ("conflict" in outcome) {
      const duplicate = outcome.conflict;
      return Response.json(
        {
          error: "Another active title record already uses this VIN.",
          duplicate: true,
          canOverride,
          existing: duplicate,
          fields: { vin: "This VIN already has an active title record." },
        },
        { status: 409 },
      );
    }

    const vehicle = await getVehicle(id);
    return Response.json({ vehicle });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");

    const vehicle = await getVehicle(id);
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");

    const documents = await query<{ storage_path: string }>(
      `SELECT storage_path FROM documents
        WHERE vehicle_id = $1
           OR title_submission_id IN (SELECT id FROM title_submissions WHERE vehicle_id = $1)
           OR total_loss_id IN (SELECT id FROM total_loss_cases WHERE vehicle_id = $1)`,
      [id],
    );

    // Remove stored files first so a storage failure never leaves orphaned blobs.
    const failed = await deleteStoredDocuments(documents.map((document) => document.storage_path));
    if (failed.length > 0) {
      console.error("[vehicles] failed to delete blobs", failed);
      throw new ApiError(
        502,
        `${failed.length} of ${documents.length} document files could not be removed from storage. The vehicle was not deleted; retry to finish.`,
      );
    }

    await withTransaction(async (client) => {
      await lockDealGraph(client);
      await client.query("DELETE FROM record_notes WHERE record_type = 'vehicle' AND record_id = $1", [id]);
      await client.query("DELETE FROM vehicles WHERE id = $1", [id]);
    });
    return Response.json({ ok: true });
  });
}
