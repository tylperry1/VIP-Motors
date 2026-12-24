import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addContactRole, getContact } from "@/lib/contacts";
import { query } from "@/lib/db";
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

async function findLocationIdByName(name: string | null): Promise<string | null> {
  const value = (name ?? "").trim();
  if (!value) return null;
  const rows = await query<{ id: string }>(
    "SELECT id FROM locations WHERE lower(name) = lower($1) LIMIT 1",
    [value],
  );
  return rows[0]?.id ?? null;
}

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
      role: url.searchParams.get("role") ?? "",
      createdFrom: url.searchParams.get("createdFrom") ?? "",
      createdTo: url.searchParams.get("createdTo") ?? "",
      hasActiveTransfers: url.searchParams.get("hasActiveTransfers") === "1",
      hasOutstanding: url.searchParams.get("hasOutstanding") === "1",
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
    const { user, access } = await requireAccess("customers:create");
    const body = await readJson(request);

    // Use an existing contact instead of creating a duplicate contact record.
    const existingContactId = typeof body.existing_contact_id === "string" ? body.existing_contact_id : "";
    if (existingContactId) {
      const existingContact = await getContact(existingContactId);
      if (!existingContact) throw new ApiError(404, "Contact not found.");
      if (
        !access.allLocations &&
        (!existingContact.dealership_location_id ||
          !access.locationIds.includes(existingContact.dealership_location_id))
      ) {
        throw new ApiError(403, "This contact is outside your assigned dealership locations.");
      }
      const result = await addContactRole(existingContactId, "customer", user.id);
      if (!result.customerId) throw new ApiError(500, "Unable to add the customer role.");
      const customer = await getCustomer(result.customerId);
      if (!customer) throw new ApiError(500, "Unable to load the customer.");
      return Response.json({ customer, existing: true, contact: result.contact }, { status: result.created ? 201 : 200 });
    }

    const result = validateCustomerInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);

    // A restricted user must create the customer inside one of their locations.
    // Otherwise the new record is saved but the detail page returns 404.
    if (!access.allLocations) {
      const locationId = await findLocationIdByName(result.values.dealership_location);
      if (!locationId) {
        throw new ApiError(400, "Select a dealership location assigned to you.", {
          dealership_location: "Select a dealership location assigned to you.",
        });
      }
      if (!access.locationIds.includes(locationId)) {
        throw new ApiError(403, "You can only use dealership locations assigned to you.", {
          dealership_location: "Select a dealership location assigned to you.",
        });
      }
    }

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
