import { apiHandler } from "@/lib/api";
import { requireSmartFormViewer } from "@/lib/smart-forms-api";
import { listSmartFormVehicleOptions } from "@/lib/smart-forms";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireSmartFormViewer();
    const url = new URL(request.url);
    const search = (url.searchParams.get("search") ?? "").slice(0, 100);
    const vehicles = await listSmartFormVehicleOptions(search, access);
    return Response.json({ vehicles });
  }, { request, module: "documents" });
}
