import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { archiveCustomer } from "@/lib/customers";
import { isUuid } from "@/lib/validation";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAccess("customers:delete");
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    const body = await readJson(request).catch(() => ({} as Record<string, unknown>));
    const archived = body.archived === undefined ? true : body.archived === true;
    const customer = await archiveCustomer(id, archived, user.id);
    return Response.json({ customer });
  });
}
