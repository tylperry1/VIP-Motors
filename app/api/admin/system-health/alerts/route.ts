import { apiHandler, readJson } from "@/lib/api";
import { requireHealthAccess } from "@/lib/system-health-access";
import { getAlertSettings, saveAlertSettings } from "@/lib/system-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireHealthAccess("view");
    return Response.json({ alert_settings: await getAlertSettings() });
  });
}

export async function PUT(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireHealthAccess("manage");
    const body = await readJson(request);
    const saved = await saveAlertSettings(body, user);
    return Response.json({ alert_setting: saved });
  }, { request, module: "application" });
}
