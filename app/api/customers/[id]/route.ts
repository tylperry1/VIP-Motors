import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  archiveCustomer,
  findDuplicateCustomers,
  getCustomerProfile,
  updateCustomer,
  validateCustomerInput,
} from "@/lib/customers";
import { isUuid } from "@/lib/validation";
import { requireAccess } from "@/lib/access";
import { assertRecordLocation } from "@/lib/record-scope";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:view");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    await assertRecordLocation(id, "customer");
    const profile = await getCustomerProfile(id, { mode: "all" });
    void user;
    if (!profile) throw new ApiError(404, "Customer not found.");
    return Response.json(profile);
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:edit");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    await assertRecordLocation(id, "customer");
    const body = await readJson(request);
    const result = validateCustomerInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);

    const duplicates = await findDuplicateCustomers({
      phone: result.values.phone,
      email: result.values.email,
      first_name: result.values.first_name,
      last_name: result.values.last_name,
      excludeId: id,
    });
    const confirmed = body.confirmDuplicate === true || body.confirmDuplicate === "true";
    if (duplicates.length > 0 && !confirmed) {
      return Response.json(
        {
          error: "Another customer with this phone number or email already exists. Confirm to save anyway.",
          duplicates,
        },
        { status: 409 },
      );
    }

    const customer = await updateCustomer(id, result.values, user.id);
    return Response.json({ customer, duplicates });
  });
}

// Deleting is never permanent: it archives the customer and keeps every linked record.
export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("customers:delete");
    const user = await requireUser();
    const { id } = await params;
    await assertRecordLocation(id, "customer");
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    const customer = await archiveCustomer(id, true, user.id);
    return Response.json({ ok: true, archived: true, customer });
  });
}
