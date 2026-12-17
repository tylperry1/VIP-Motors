import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  getBmvWorkflowDetail,
  updateBmvWorkflow,
  validateBmvWorkflowUpdate,
} from "@/lib/bmv-documents";
import { resolveLocationFilter } from "@/lib/location-filter";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    const { scope } = await resolveLocationFilter();
    const detail = await getBmvWorkflowDetail(id, scope);
    if (!detail) throw new ApiError(404, "BMV workflow not found.");
    return Response.json(detail);
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const { scope } = await resolveLocationFilter();
    const body = await readJson(request);
    const result = validateBmvWorkflowUpdate(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const detail = await updateBmvWorkflow(id, result.values, user, scope);
    return Response.json(detail);
  });
}
