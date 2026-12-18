import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { isUuid } from "@/lib/validation";
import { getSubmissionBatch, submitSubmissionBatch } from "@/lib/title-operations-workflows";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { access } = await requireAccess("titles:view", "You do not have permission to view BMV submission batches.");
    const { id } = await params;
    const batch = await getSubmissionBatch(id, accessLocationScope(access));
    if (!batch) throw new ApiError(404, "Batch not found or outside your locations.");
    return Response.json({ batch });
  });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("titles:edit", "You do not have permission to record a batch submission.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Batch not found.");
    const body = await readJson(request);
    const batch = await submitSubmissionBatch(id, user, body, accessLocationScope(access));
    return Response.json({ ok: true, batch });
  });
}
