import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { updateTitleRecord, validateTitleRecordInput } from "@/lib/titles";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request);
    const result = validateTitleRecordInput(body);
    if (!result.ok) {
      throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    }
    const record = await updateTitleRecord(id, result.values, user.id);
    return Response.json({ titleRecord: record });
  });
}
