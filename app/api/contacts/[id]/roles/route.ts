import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addContactRole } from "@/lib/contacts";
import { isUuid } from "@/lib/validation";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("customers:edit");
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Contact not found.");
    const body = await readJson(request);
    const role = body.role === "customer" || body.role === "dealer" ? body.role : "";
    if (!role) throw new ApiError(400, "Choose the customer or dealer role.");
    const result = await addContactRole(id, role, user.id);
    return Response.json(result, { status: result.created ? 201 : 200 });
  });
}
