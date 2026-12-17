import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { updateTitleRecord, validateTitleRecordInput } from "@/lib/titles";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("titles:edit", "You do not have permission to edit titles.");
    const { id } = await params;
    if (!user) throw new ApiError(401, "You must be signed in.");
    const { requireVehicleInScope } = await import("@/lib/record-scope");
    await requireVehicleInScope(id, user.id);
    const body = await readJson(request);
    const result = validateTitleRecordInput(body);
    if (!result.ok) {
      throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    }
    const record = await updateTitleRecord(id, result.values, user.id);
    return Response.json({ titleRecord: record });
  });
}
