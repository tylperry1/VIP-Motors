import { ApiError, apiHandler, readJson } from "@/lib/api";
import { accessHasAny, requireAccess } from "@/lib/access";
import { requireVehicleInScope } from "@/lib/record-scope";
import { saveSmartFormGeneration } from "@/lib/smart-forms";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("documents:create", "You do not have permission to save forms to vehicle documents.");
    if (!accessHasAny(access, ["documents:view", "vehicles:view"])) {
      throw new ApiError(403, "You do not have permission to generate forms.");
    }
    const body = await readJson(request);
    const vehicleId = typeof body.vehicleId === "string" ? body.vehicleId : "";
    const templateId = typeof body.templateId === "string" ? body.templateId : "";
    if (!isUuid(vehicleId)) throw new ApiError(400, "Select a vehicle.");
    if (!isUuid(templateId)) throw new ApiError(400, "Select a form.");
    await requireVehicleInScope(vehicleId, user.id);
    const saved = await saveSmartFormGeneration({
      vehicleId,
      templateId,
      transactionId: typeof body.transactionId === "string" ? body.transactionId : null,
      workflowId: typeof body.workflowId === "string" ? body.workflowId : null,
      values: body.values,
      user,
      access,
    });
    return Response.json({
      generation: saved.generation,
      attachment: {
        id: saved.attachment.id,
        original_filename: saved.attachment.original_filename,
        category: saved.attachment.category,
        version: saved.attachment.version,
        created_at: saved.attachment.created_at,
      },
      duplicate: saved.duplicate,
    }, { status: saved.duplicate ? 200 : 201 });
  }, { request, module: "documents" });
}
