import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { getDeal } from "@/lib/deals";
import { deleteDeal, updateCustomerDeal, validateDeal } from "@/lib/deal-admin";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Deal not found.");
    const deal = await getDeal(id);
    if (!deal) throw new ApiError(404, "Deal not found.");
    return Response.json({ deal });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Deal not found.");
    const current = await getDeal(id);
    if (!current) throw new ApiError(404, "Deal not found.");

    const body = await readJson(request);
    const result = validateDeal(body);
    if (!result.ok) {
      return Response.json(
        { error: "Please correct the highlighted fields.", fields: result.errors },
        { status: 400 },
      );
    }
    const values = result.values;

    // Keep an existing deal editable if its location has since been retired;
    // a newly selected location must still be active.
    const location = await query<{ active: boolean }>(
      "SELECT active FROM locations WHERE id = $1 LIMIT 1",
      [values.location_id],
    );
    if (
      !location[0] ||
      (!location[0].active && values.location_id !== current.location_id)
    ) {
      return Response.json(
        {
          error: "Please correct the highlighted fields.",
          fields: { location_id: "Select an active dealership location." },
        },
        { status: 400 },
      );
    }

    if (!values.vehicle_id) {
      return Response.json(
        {
          error: "Please correct the highlighted fields.",
          fields: { vehicle_id: "Select the vehicle for this deal." },
        },
        { status: 400 },
      );
    }

    const vehicles = await query<{ id: string; customer_id: string | null; linked: boolean }>(
      `SELECT v.id, v.customer_id,
              EXISTS (
                SELECT 1 FROM customer_vehicles cv
                 WHERE cv.vehicle_id = v.id AND cv.customer_id = $2
              ) AS linked
         FROM vehicles v
        WHERE v.id = $1
        LIMIT 1`,
      [values.vehicle_id, current.customer_id],
    );
    const vehicle = vehicles[0];
    if (!vehicle) {
      return Response.json(
        {
          error: "Please correct the highlighted fields.",
          fields: { vehicle_id: "Selected vehicle not found." },
        },
        { status: 400 },
      );
    }
    if (
      current.customer_id &&
      vehicle.customer_id !== current.customer_id &&
      !vehicle.linked
    ) {
      return Response.json(
        {
          error: "That vehicle is not linked to this customer.",
          fields: { vehicle_id: "Link the vehicle to this customer first." },
        },
        { status: 400 },
      );
    }

    const outcome = await updateCustomerDeal(id, values);
    if (!outcome) throw new ApiError(404, "Deal not found.");
    if ("conflict" in outcome) {
      return Response.json(
        {
          error: "Another deal already uses that number for this customer and location.",
          fields: { deal_number: "Use a different deal number for this customer and location." },
        },
        { status: 409 },
      );
    }
    return Response.json({ deal: outcome.deal });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Deal not found.");
    const deleted = await deleteDeal(id);
    if (!deleted) throw new ApiError(404, "Deal not found.");
    return Response.json({ ok: true });
  });
}
