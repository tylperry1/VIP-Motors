import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { query } from "@/lib/db";
import { getLocation, validateLocationName } from "@/lib/locations";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Location not found.");

    const existing = await getLocation(id);
    if (!existing) throw new ApiError(404, "Location not found.");

    const body = await readJson(request);
    const updates: string[] = [];
    const values: unknown[] = [id];
    const fields: Record<string, string> = {};

    if (body.location_name !== undefined) {
      const problem = validateLocationName(body.location_name);
      if (problem) fields.location_name = problem;
      else {
        values.push((body.location_name as string).trim());
        updates.push(`location_name = $${values.length}`);
      }
    }

    if (body.active !== undefined) {
      values.push(Boolean(body.active));
      updates.push(`active = $${values.length}`);
    }

    if (Object.keys(fields).length > 0) {
      throw new ApiError(400, "Please correct the highlighted fields.", fields);
    }
    if (updates.length === 0) throw new ApiError(400, "Nothing to update.");

    try {
      const rows = await query(
        `UPDATE locations SET ${updates.join(", ")} WHERE id = $1
         RETURNING id, location_name, active, created_at, updated_at`,
        values,
      );
      return Response.json({ location: rows[0] });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new ApiError(409, "Another location already uses that name.", {
          location_name: "Another location already uses that name.",
        });
      }
      throw error;
    }
  });
}
