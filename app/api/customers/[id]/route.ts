import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import {
  deleteCustomer,
  findCustomerDuplicates,
  getCustomer,
  getCustomerDeals,
  getCustomerVehicles,
  updateCustomer,
  validateCustomer,
} from "@/lib/customers";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    const customer = await getCustomer(id);
    if (!customer) throw new ApiError(404, "Customer not found.");
    const [vehicles, deals] = await Promise.all([getCustomerVehicles(id), getCustomerDeals(id)]);
    return Response.json({ customer, vehicles, deals });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    const existing = await getCustomer(id);
    if (!existing) throw new ApiError(404, "Customer not found.");

    const body = await readJson(request);
    if (body.markReviewed === true) {
      const rows = await query(
        "UPDATE customers SET needs_review = false, review_note = NULL WHERE id = $1 RETURNING *",
        [id],
      );
      return Response.json({ customer: rows[0] });
    }

    const result = validateCustomer(body);
    if (!result.ok) {
      return Response.json(
        { error: "Please correct the highlighted fields.", fields: result.errors },
        { status: 400 },
      );
    }

    const duplicates = (await findCustomerDuplicates(result.values)).filter((customer) => customer.id !== id);
    const confirmed = body.confirmDuplicate === true || body.confirmDuplicate === "true";
    if (duplicates.length > 0 && !confirmed) {
      return Response.json(
        {
          error: "Another customer may match this record. Review the match before saving.",
          duplicate: true,
          duplicates,
        },
        { status: 409 },
      );
    }

    const customer = await updateCustomer(id, result.values);
    return Response.json({ customer });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    const deleted = await deleteCustomer(id);
    if (!deleted) throw new ApiError(404, "Customer not found.");
    return Response.json({ ok: true });
  });
}
