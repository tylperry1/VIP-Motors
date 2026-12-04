import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { getCustomer } from "@/lib/customers";
import { createCustomerDeal, validateDeal } from "@/lib/deal-admin";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    const customer = await getCustomer(id);
    if (!customer) throw new ApiError(404, "Customer not found.");

    const body = await readJson(request);
    const result = validateDeal(body);
    if (!result.ok) {
      return Response.json(
        { error: "Please correct the highlighted fields.", fields: result.errors },
        { status: 400 },
      );
    }
    const values = result.values;

    const location = await query<{ id: string }>(
      "SELECT id FROM locations WHERE id = $1 AND active = true LIMIT 1",
      [values.location_id],
    );
    if (!location[0]) {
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

    // Any vehicle in inventory can be linked to this customer. The deal only
    // records the paperwork; the current owner changes only when the sale is
    // recorded on the vehicle, so an old deal cannot demote the real owner.
    const vehicles = await query<{ id: string }>(
      "SELECT id FROM vehicles WHERE id = $1 LIMIT 1",
      [values.vehicle_id],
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
    const outcome = await createCustomerDeal(id, values, user.id);
    if (!outcome) throw new ApiError(500, "Could not save the deal. Please try again.");
    return Response.json(
      { deal: outcome.deal, existing: outcome.existing },
      { status: outcome.existing ? 200 : 201 },
    );
  });
}
