import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getTotalLossCase, updateTotalLossStatus } from "@/lib/total-loss";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Total-loss case not found.");

    const body = await readJson(request);
    const status = typeof body.status === "string" ? body.status : "";
    await updateTotalLossStatus(id, status);

    const totalLossCase = await getTotalLossCase(id);
    return Response.json({ case: totalLossCase });
  });
}
