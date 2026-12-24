import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import {
  createCustomerDealNumber,
  listCustomerDealNumbers,
  validateCustomerDealNumberInput,
} from "@/lib/customers";
import { accessLocationScope } from "@/lib/location-filter";
import { assertLocationAllowed, assertRecordLocation } from "@/lib/record-scope";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { access } = await requireAccess("customers:view", "You do not have permission to view customers.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    await assertRecordLocation(id, "customer");
    const dealNumbers = await listCustomerDealNumbers(id, accessLocationScope(access));
    return Response.json({ dealNumbers });
  });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:edit", "You do not have permission to edit customers.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    await assertRecordLocation(id, "customer");
    const body = await readJson(request);
    const result = validateCustomerDealNumberInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    await assertLocationAllowed(result.values.dealership_location_id, user);
    const dealNumber = await createCustomerDealNumber(id, result.values, user);
    return Response.json({ dealNumber }, { status: 201 });
  });
}
