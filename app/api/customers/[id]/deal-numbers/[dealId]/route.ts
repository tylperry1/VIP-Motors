import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { deleteCustomerDealNumber, updateCustomerDealNumber, validateCustomerDealNumberInput } from "@/lib/customers";
import { assertLocationAllowed, assertRecordLocation } from "@/lib/record-scope";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; dealId: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:edit", "You do not have permission to edit customers.");
    const { id, dealId } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    if (!isUuid(dealId)) throw new ApiError(404, "Deal number not found.");
    await assertRecordLocation(id, "customer");
    const body = await readJson(request);
    const result = validateCustomerDealNumberInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    await assertLocationAllowed(result.values.dealership_location_id, user);
    const dealNumber = await updateCustomerDealNumber(id, dealId, result.values, user);
    return Response.json({ dealNumber });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:edit", "You do not have permission to edit customers.");
    const { id, dealId } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    if (!isUuid(dealId)) throw new ApiError(404, "Deal number not found.");
    await assertRecordLocation(id, "customer");
    await deleteCustomerDealNumber(id, dealId, user);
    return Response.json({ ok: true });
  });
}
