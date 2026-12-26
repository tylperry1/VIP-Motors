import { ApiError, apiHandler } from "@/lib/api";
import { fileRouteHeaders } from "@/lib/file-response";
import { requireSmartFormsAdmin } from "@/lib/smart-forms-api";
import { readSmartFormTemplateVersionFile } from "@/lib/smart-forms";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; versionId: string }> };

export async function GET(request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireSmartFormsAdmin();
    const { id, versionId } = await params;
    const result = await readSmartFormTemplateVersionFile(versionId);
    if (!result || result.version.template_id !== id) throw new ApiError(404, "Template version not found.");
    const url = new URL(request.url);
    const headers = fileRouteHeaders({
      filename: result.filename,
      mimeType: "application/pdf",
      size: result.buffer.length,
      download: url.searchParams.get("download") === "1",
    });
    return new Response(new Uint8Array(result.buffer), { headers });
  }, { request, module: "documents" });
}
