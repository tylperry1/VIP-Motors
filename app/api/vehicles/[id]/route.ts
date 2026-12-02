import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query, withTransaction } from "@/lib/db";
import { deleteStoredDocument } from "@/lib/blob";
import { getVehicle, type Vehicle } from "@/lib/vehicles";
import { isUuid, validateVehicle } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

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
    const result = validateVehicle(body);
    if (!result.ok) {
      return Response.json({ error: "Please correct the highlighted fields.", fields: result.errors }, { status: 400 });
    }
    const values = result.values;

    const location = await query<{ id: string }>(
      "SELECT id FROM locations WHERE id = $1 AND active = true LIMIT 1",
      [values.location_id],
    );
    if (location.length === 0) {
      return Response.json(
        {
          error: "Please correct the highlighted fields.",
          fields: { location_id: "Select an active dealership location." },
        },
        { status: 400 },
      );
    }

    let vehicle: Vehicle;
    try {
      vehicle = await withTransaction(async (client) => {
      const existing = await client.query<Vehicle>("SELECT * FROM vehicles WHERE id = $1 FOR UPDATE", [id]);
      const current = existing.rows[0];
      if (!current) throw new ApiError(404, "Vehicle not found.");

      const updated = await client.query<Vehicle>(
        `UPDATE vehicles SET
           vin = $2, year = $3, make = $4, model = $5, location_id = $6,
           sale_status = $7, customer_name = $8, customer_phone = $9,
           customer_email = $10, state = $11, date_added = $12, purchase_date = $13,
           sale_date = $14, title_number = $15, title_source = $16, status = $17,
           date_title_received = $18, date_submitted = $19, date_issued = $20,
           notes = $21
         WHERE id = $1
         RETURNING *`,
        [
          id,
          values.vin,
          Number(values.year),
          values.make,
          values.model,
          values.location_id,
          values.sale_status,
          values.customer_name,
          values.customer_phone,
          values.customer_email,
          values.state,
          values.date_added,
          values.purchase_date,
          values.sale_date,
          values.title_number,
          values.title_source,
          values.status,
          values.date_title_received,
          values.date_submitted,
          values.date_issued,
          values.notes,
        ],
      );

      if (current.status !== values.status) {
        await client.query(
          `INSERT INTO status_history (vehicle_id, previous_status, new_status, changed_by)
           VALUES ($1, $2, $3, $4)`,
          [id, current.status, values.status, user.id],
        );
      }

        return updated.rows[0];
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        return Response.json(
          {
            error: "Another vehicle already uses this VIN.",
            fields: { vin: "This VIN is already in the database." },
          },
          { status: 409 },
        );
      }
      throw error;
    }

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
      "SELECT storage_path FROM documents WHERE vehicle_id = $1",
      [id],
    );

    // Remove stored files first so a storage failure never leaves orphaned blobs.
    for (const document of documents) {
      try {
        await deleteStoredDocument(document.storage_path);
      } catch (error) {
        console.error("[vehicles] failed to delete blob", document.storage_path, error);
        throw new ApiError(502, "Could not remove the vehicle's documents from storage. Nothing was deleted.");
      }
    }

    await query("DELETE FROM vehicles WHERE id = $1", [id]);
    return Response.json({ ok: true });
  });
}
