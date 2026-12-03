import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getDeal } from "@/lib/deals";
import { deleteDeal } from "@/lib/deal-admin";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Deal not found.");
    const deal = await getDeal(id);
    if (!deal) throw new ApiError(404, "Deal not found.");
    return Response.json({ deal });
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Deal not found.");
    const deleted = await deleteDeal(id);
    if (!deleted) throw new ApiError(404, "Deal not found.");
    return Response.json({ ok: true });
  });
}
