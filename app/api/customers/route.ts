import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createCustomer, listCustomers, validateCustomerInput } from "@/lib/customers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const customers = await listCustomers(url.searchParams.get("search") ?? "");
    return Response.json({ customers });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateCustomerInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const customer = await createCustomer(result.values, user.id);
    return Response.json({ customer }, { status: 201 });
  });
}
