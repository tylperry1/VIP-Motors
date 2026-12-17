import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getContact, listContactActivities, updateContact, validateContactInput } from "@/lib/contacts";
import { isUuid } from "@/lib/validation";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("customers:view");
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Contact not found.");
    const contact = await getContact(id);
    if (!contact) throw new ApiError(404, "Contact not found.");
    const activities = await listContactActivities(id);
    return Response.json({ contact, activities });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("customers:edit");
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request);
    const result = validateContactInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const contact = await updateContact(id, result.values, user.id);
    return Response.json({ contact });
  });
}
