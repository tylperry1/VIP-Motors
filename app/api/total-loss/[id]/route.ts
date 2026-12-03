import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  getTotalLossCase,
  updateTotalLossCase,
  validateTotalLoss,
} from "@/lib/total-loss";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Total-loss case not found.");
    const totalLossCase = await getTotalLossCase(id);
    if (!totalLossCase) throw new ApiError(404, "Total-loss case not found.");
    return Response.json({ case: totalLossCase });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Total-loss case not found.");

    const body = await readJson(request);
    const result = validateTotalLoss(body, { requireVehicle: false });
    if (!result.ok) {
      return Response.json(
        { error: "Please correct the highlighted fields.", fields: result.errors },
        { status: 400 },
      );
    }

    await updateTotalLossCase(id, result.values);
    const totalLossCase = await getTotalLossCase(id);
    return Response.json({ case: totalLossCase });
  });
}
