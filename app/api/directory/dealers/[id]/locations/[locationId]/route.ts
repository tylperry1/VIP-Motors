import { ApiError, apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { removeDealerLocation } from "@/lib/directory";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; locationId: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("dealers:edit");
    if (!isAdminRole(user.role)) {
      throw new ApiError(403, "Only administrators can manage dealership locations.");
    }
    const { id, locationId } = await params;
    await removeDealerLocation(id, locationId, user.id);
    return Response.json({ ok: true });
  });
}
