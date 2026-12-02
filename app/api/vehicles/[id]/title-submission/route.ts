import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getVehicle } from "@/lib/vehicles";
import { getSubmissionForVehicle, saveSubmission, validateTitleSubmission } from "@/lib/titles-out";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    const vehicle = await getVehicle(id);
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");
    return Response.json({ submission: await getSubmissionForVehicle(id) });
  });
}

export async function PUT(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");

    const vehicle = await getVehicle(id);
    if (!vehicle) throw new ApiError(404, "Vehicle not found.");

    const body = await readJson(request);
    const result = validateTitleSubmission(body);
    if (!result.ok) {
      return Response.json({ error: "Please correct the highlighted fields.", fields: result.errors }, { status: 400 });
    }

    const submission = await saveSubmission(id, result.values, user.id);
    return Response.json({ submission });
  });
}
