import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccessAny } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import {
  createCustomerDealNumber,
  validateCustomerDealNumberInput,
} from "@/lib/customers";
import { searchDeals } from "@/lib/deals";
import { assertLocationAllowed, assertRecordLocation } from "@/lib/record-scope";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccessAny(["customers:view", "vehicles:view", "titles:view"]);
    await requireUser();
    const url = new URL(request.url);
    const deals = await searchDeals({
      search: url.searchParams.get("search") ?? "",
      customerId: url.searchParams.get("customerId") ?? "",
      limit: Number(url.searchParams.get("limit") ?? "50") || 50,
    });
    return Response.json({ deals });
  });
}

/**
 * Creates one record in the authoritative deals table for a customer.
 * Vehicle editors can use this from Add/Edit Vehicle, while customer profile
 * deal editing continues through the existing customer deal-number route.
 */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccessAny(["customers:edit", "vehicles:create", "vehicles:edit"]);
    const body = await readJson(request);
    const customerId = typeof body.customer_id === "string" ? body.customer_id.trim() : "";
    if (!isUuid(customerId)) {
      throw new ApiError(400, "Select a customer before creating a deal number.", {
        customer_id: "Select a valid customer.",
      });
    }
    await assertRecordLocation(customerId, "customer");
    const result = validateCustomerDealNumberInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    await assertLocationAllowed(result.values.dealership_location_id, user);
    const dealNumber = await createCustomerDealNumber(customerId, result.values, user);
    return Response.json({ dealNumber, deal: dealNumber }, { status: 201 });
  });
}
