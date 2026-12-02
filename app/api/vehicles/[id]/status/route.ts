import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { withTransaction } from "@/lib/db";
import { TITLE_STATUS_VALUES } from "@/lib/constants";
import { isUuid } from "@/lib/validation";
import type { Vehicle } from "@/lib/vehicles";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");

    const body = await readJson(request);
    const status = typeof body.status === "string" ? body.status : "";
    if (!TITLE_STATUS_VALUES.includes(status as (typeof TITLE_STATUS_VALUES)[number])) {
      throw new ApiError(400, "Select a valid title status.");
    }

    const vehicle = await withTransaction(async (client) => {
      const existing = await client.query<Vehicle>("SELECT * FROM vehicles WHERE id = $1 FOR UPDATE", [id]);
      const current = existing.rows[0];
      if (!current) throw new ApiError(404, "Vehicle not found.");

      if (current.status === status) return current;

      const updated = await client.query<Vehicle>(
        "UPDATE vehicles SET status = $2 WHERE id = $1 RETURNING *",
        [id, status],
      );
      await client.query(
        `INSERT INTO status_history (vehicle_id, previous_status, new_status, changed_by)
         VALUES ($1, $2, $3, $4)`,
        [id, current.status, status, user.id],
      );
      return updated.rows[0];
    });

    return Response.json({ vehicle });
  });
}
