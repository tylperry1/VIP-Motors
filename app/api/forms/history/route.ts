import { ApiError, apiHandler } from "@/lib/api";
import { assertRecordLocation, requireVehicleInScope } from "@/lib/record-scope";
import { requireSmartFormViewer } from "@/lib/smart-forms-api";
import { listSmartFormHistory } from "@/lib/smart-forms";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireSmartFormViewer();
    const url = new URL(request.url);
    const vehicleId = url.searchParams.get("vehicleId");
    const workflowId = url.searchParams.get("workflowId");
    const transactionId = url.searchParams.get("transactionId");
    const templateId = url.searchParams.get("templateId");
    if (vehicleId) {
      if (!isUuid(vehicleId)) throw new ApiError(404, "Vehicle not found.");
      await requireVehicleInScope(vehicleId, user.id);
    }
    if (workflowId) {
      if (!isUuid(workflowId)) throw new ApiError(404, "BMV workflow not found.");
      await assertRecordLocation(workflowId, "bmv_workflow", { id: user.id, role: user.role });
    }
    if (transactionId) {
      if (!isUuid(transactionId)) throw new ApiError(404, "Title transaction not found.");
      await assertRecordLocation(transactionId, "title_transaction", { id: user.id, role: user.role });
    }
    if (templateId && !isUuid(templateId)) throw new ApiError(400, "Invalid form template.");
    const limit = Number(url.searchParams.get("limit") ?? "100");
    const history = await listSmartFormHistory(
      { vehicleId, workflowId, transactionId, templateId, limit: Number.isFinite(limit) ? limit : 100 },
      access,
    );
    return Response.json({ history });
  }, { request, module: "documents" });
}
