import { ApiError, apiHandler } from "@/lib/api";
import { requireVehicleInScope } from "@/lib/record-scope";
import { canManageSmartForms, requireSmartFormViewer } from "@/lib/smart-forms-api";
import { prepareSmartForm } from "@/lib/smart-forms";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireSmartFormViewer();
    const url = new URL(request.url);
    const vehicleId = url.searchParams.get("vehicleId") ?? "";
    const templateId = url.searchParams.get("templateId") ?? "";
    if (!isUuid(vehicleId)) throw new ApiError(400, "Select a vehicle.");
    if (!isUuid(templateId)) throw new ApiError(400, "Select a form.");
    await requireVehicleInScope(vehicleId, user.id);
    const includeInactive = url.searchParams.get("includeInactive") === "1" && canManageSmartForms(user, access);
    const prepared = await prepareSmartForm({
      vehicleId,
      templateId,
      transactionId: url.searchParams.get("transactionId"),
      workflowId: url.searchParams.get("workflowId"),
      user,
      access,
      includeInactive,
    });
    return Response.json(prepared);
  }, { request, module: "documents" });
}
