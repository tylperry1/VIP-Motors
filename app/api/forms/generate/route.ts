import { ApiError, apiHandler, readJson } from "@/lib/api";
import { fileRouteHeaders } from "@/lib/file-response";
import { requireVehicleInScope } from "@/lib/record-scope";
import { requireSmartFormViewer } from "@/lib/smart-forms-api";
import { buildSmartFormPdf } from "@/lib/smart-forms";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireSmartFormViewer();
    const body = await readJson(request);
    const vehicleId = typeof body.vehicleId === "string" ? body.vehicleId : "";
    const templateId = typeof body.templateId === "string" ? body.templateId : "";
    if (!isUuid(vehicleId)) throw new ApiError(400, "Select a vehicle.");
    if (!isUuid(templateId)) throw new ApiError(400, "Select a form.");
    await requireVehicleInScope(vehicleId, user.id);
    const generated = await buildSmartFormPdf({
      vehicleId,
      templateId,
      transactionId: typeof body.transactionId === "string" ? body.transactionId : null,
      workflowId: typeof body.workflowId === "string" ? body.workflowId : null,
      values: body.values,
      user,
      access,
    });
    const url = new URL(request.url);
    const headers = fileRouteHeaders({
      filename: generated.file_name,
      mimeType: "application/pdf",
      size: generated.buffer.length,
      download: url.searchParams.get("download") === "1",
    });
    headers["X-Smart-Form-Pages"] = String(generated.pageCount);
    if (generated.warnings.length > 0) headers["X-Smart-Form-Warnings"] = String(generated.warnings.length);
    return new Response(new Uint8Array(generated.buffer), { headers });
  }, { request, module: "documents" });
}
