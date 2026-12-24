import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { CONTACT_ROLE_VALUES, checkContactDuplicates, createDirectoryContact, listContacts, validateContactInput, type ContactRole } from "@/lib/contacts";
import { resolveLocationFilter } from "@/lib/location-filter";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("customers:view");
    await requireUser();
    const url = new URL(request.url);
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const contacts = await listContacts({
      search: url.searchParams.get("search") ?? "",
      role: url.searchParams.get("role") ?? "",
      state: url.searchParams.get("state") ?? "",
      location: url.searchParams.get("location") ?? "",
      active: url.searchParams.get("active") ?? "active",
      locationScope: scope,
      limit: Number(url.searchParams.get("limit") ?? "300") || 300,
    });
    return Response.json({ contacts });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccess("customers:create");
    const body = await readJson(request);
    const result = validateContactInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const duplicates = await checkContactDuplicates({
      first_name: result.values.first_name,
      last_name: result.values.last_name,
      business_name: result.values.business_name,
      phone: result.values.phone,
      email: result.values.email,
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
    const rawRole = typeof body.role === "string" ? body.role : "contact";
    const role: ContactRole = (CONTACT_ROLE_VALUES as string[]).includes(rawRole) ? (rawRole as ContactRole) : "contact";
    const contact = await createDirectoryContact(result.values, user.id, role);
    return Response.json({ contact, duplicates }, { status: 201 });
  });
}
