import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  addTotalLossFollowUp,
  getTotalLossFollowUps,
  validateTotalLossFollowUp,
} from "@/lib/total-loss";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Total-loss case not found.");
    const followUps = await getTotalLossFollowUps(id);
    return Response.json({ followUps });
  });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Total-loss case not found.");

    const body = await readJson(request);
    const result = validateTotalLossFollowUp(body);
    if (!result.ok) {
      return Response.json(
        { error: "Please correct the highlighted fields.", fields: result.errors },
        { status: 400 },
      );
    }

    const followUp = await addTotalLossFollowUp(id, result.values, user.id);
    return Response.json({ followUp }, { status: 201 });
  });
}
