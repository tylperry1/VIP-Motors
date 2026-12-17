import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addContactRole } from "@/lib/contacts";
import { resolveLocationFilter } from "@/lib/location-filter";
import {
  createCustomer,
  findDuplicateCustomers,
  getCustomer,
  listCustomers,
  validateCustomerInput,
} from "@/lib/customers";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("customers:view");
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
    await requireAccess("customers:create");
    const user = await requireUser();
    const body = await readJson(request);

    // Use an existing contact instead of creating a duplicate contact record.
    const existingContactId = typeof body.existing_contact_id === "string" ? body.existing_contact_id : "";
    if (existingContactId) {
      const result = await addContactRole(existingContactId, "customer", user.id);
      if (!result.customerId) throw new ApiError(500, "Unable to add the customer role.");
      const customer = await getCustomer(result.customerId);
      if (!customer) throw new ApiError(500, "Unable to load the customer.");
      return Response.json({ customer, existing: true, contact: result.contact }, { status: result.created ? 201 : 200 });
    }

    const result = validateCustomerInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);

    const duplicates = await findDuplicateCustomers({
      phone: result.values.phone,
      email: result.values.email,
      first_name: result.values.first_name,
      last_name: result.values.last_name,
    });
    const confirmed = body.confirmDuplicate === true || body.confirmDuplicate === "true";
    if (duplicates.length > 0 && !confirmed) {
      return Response.json(
        {
          error: "A contact with this name, phone number or email may already exist. Use the existing contact or confirm to save anyway.",
          duplicates,
        },
        { status: 409 },
      );
    }

    const customer = await createCustomer(result.values, user.id);
    return Response.json({ customer, duplicates }, { status: 201 });
  });
}
