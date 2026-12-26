import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { addDealerLocation } from "@/lib/directory";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("dealers:edit");
    if (!isAdminRole(user.role)) {
      throw new ApiError(403, "Only administrators can manage dealership locations.");
    }
    const { id } = await params;
    const body = await readJson(request);
    const location = await addDealerLocation(id, body, user.id);
    return Response.json({ location }, { status: 201 });
  });
}
