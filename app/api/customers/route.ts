import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  createCustomer,
  findCustomerDuplicates,
  listCustomers,
  validateCustomer,
} from "@/lib/customers";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const params = new URL(request.url).searchParams;
    const result = await listCustomers({
      search: params.get("search") ?? "",
      page: Number(params.get("page") ?? 1),
      pageSize: Number(params.get("pageSize") ?? 25),
    });
    return Response.json(result);
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateCustomer(body);
    if (!result.ok) {
      return Response.json(
        { error: "Please correct the highlighted fields.", fields: result.errors },
        { status: 400 },
      );
    }

    const duplicates = await findCustomerDuplicates(result.values);
    const confirmed = body.confirmDuplicate === true || body.confirmDuplicate === "true";
    if (duplicates.length > 0 && !confirmed) {
      return Response.json(
        {
          error: "A matching customer may already exist. Review the match before creating another record.",
          duplicate: true,
          duplicates,
        },
        { status: 409 },
      );
    }

    const customer = await createCustomer(result.values, user.id);
    return Response.json({ customer }, { status: 201 });
  });
}
