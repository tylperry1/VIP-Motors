import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { resolveLocationFilter } from "@/lib/location-filter";
import {
  createCustomer,
  findDuplicateCustomers,
  listCustomers,
  validateCustomerInput,
} from "@/lib/customers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const customers = await listCustomers({
      search: url.searchParams.get("search") ?? "",
      status: url.searchParams.get("status") ?? "active",
      location: url.searchParams.get("location") ?? "",
      sort: url.searchParams.get("sort") ?? "",
      order: url.searchParams.get("order") ?? "",
      locationScope: scope,
      limit: Number(url.searchParams.get("limit") ?? "200") || 200,
    });
    return Response.json({ customers });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateCustomerInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);

    const duplicates = await findDuplicateCustomers({
      phone: result.values.phone,
      email: result.values.email,
    });
    const confirmed = body.confirmDuplicate === true || body.confirmDuplicate === "true";
    if (duplicates.length > 0 && !confirmed) {
      return Response.json(
        {
          error: "A customer with this phone number or email already exists. Confirm to save anyway.",
          duplicates,
        },
        { status: 409 },
      );
    }

    const customer = await createCustomer(result.values, user.id);
    return Response.json({ customer, duplicates }, { status: 201 });
  });
}
