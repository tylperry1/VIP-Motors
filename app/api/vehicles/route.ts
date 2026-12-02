import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { withTransaction } from "@/lib/db";
import { query } from "@/lib/db";
import { listVehicles, type Vehicle } from "@/lib/vehicles";
import { validateVehicle } from "@/lib/validation";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const result = await listVehicles({
      search: url.searchParams.get("search") ?? "",
      status: url.searchParams.get("status") ?? "",
      state: url.searchParams.get("state") ?? "",
      locationId: url.searchParams.get("location") ?? "",
      saleStatus: url.searchParams.get("saleStatus") ?? "",
      page: Number(url.searchParams.get("page") ?? "1") || 1,
    });
    return Response.json(result);
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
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
      const inserted = await client.query<Vehicle>(
        `INSERT INTO vehicles (
           vin, year, make, model, location_id, sale_status, customer_name,
           customer_phone, customer_email, state, date_added, purchase_date, sale_date,
           title_number, title_source, status, date_title_received, date_submitted,
           date_issued, notes, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
         RETURNING *`,
        [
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
          user.id,
        ],
      );
        const created = inserted.rows[0];
        await client.query(
          `INSERT INTO status_history (vehicle_id, previous_status, new_status, changed_by)
           VALUES ($1, NULL, $2, $3)`,
          [created.id, created.status, user.id],
        );
        return created;
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        return Response.json(
          {
            error: "A vehicle with this VIN already exists.",
            fields: { vin: "This VIN is already in the database." },
          },
          { status: 409 },
        );
      }
      throw error;
    }

    return Response.json({ vehicle }, { status: 201 });
  });
}
