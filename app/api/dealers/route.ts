import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addContactRole, checkContactDuplicates } from "@/lib/contacts";
import { createDealer, dealerFormFields, getDealer, listDealers, validateDealerInput } from "@/lib/dealers";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("dealers:view");
    await requireUser();
    const url = new URL(request.url);
    const dealers = await listDealers(url.searchParams.get("search") ?? "");
    return Response.json({
      dealers: dealers.map((dealer) => ({ ...dealer, form_fields: dealerFormFields(dealer) })),
    });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("dealers:create");
    const user = await requireUser();
    const body = await readJson(request);

    const existingContactId = typeof body.existing_contact_id === "string" ? body.existing_contact_id : "";
    if (existingContactId) {
      const result = await addContactRole(existingContactId, "dealer", user.id);
      if (!result.dealerId) throw new ApiError(500, "Unable to add the dealer role.");
      const dealer = await getDealer(result.dealerId);
      if (!dealer) throw new ApiError(500, "Unable to load the dealer.");
      return Response.json({ dealer, existing: true, contact: result.contact }, { status: result.created ? 201 : 200 });
    }

    const result = validateDealerInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);

    const duplicates = await checkContactDuplicates({
      business_name: result.values.name,
      name: result.values.name,
      phone: result.values.phone,
      email: result.values.email,
    });
    const confirmed = body.confirmDuplicate === true || body.confirmDuplicate === "true";
    if (duplicates.length > 0 && !confirmed) {
      return Response.json(
        {
          error: "A contact with this business name, phone number or email may already exist. Use the existing contact or confirm to save anyway.",
          duplicates,
        },
        { status: 409 },
      );
    }

    const dealer = await createDealer(result.values, user.id);
    return Response.json({ dealer, duplicates }, { status: 201 });
  });
}
