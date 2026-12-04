import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteTotalLossFollowUp } from "@/lib/total-loss";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string; followUpId: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id, followUpId } = await params;
    if (!isUuid(id) || !isUuid(followUpId)) throw new ApiError(404, "Follow-up not found.");
    const deleted = await deleteTotalLossFollowUp(id, followUpId);
    if (!deleted) throw new ApiError(404, "Follow-up not found.");
    return Response.json({ ok: true });
  });
}
