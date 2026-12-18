import { apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { getAgingSettings, updateAgingSettings } from "@/lib/title-operations";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireAccess("titles:view", "You do not have permission to view title settings.");
    return Response.json({ settings: await getAgingSettings() });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccess("administration:edit", "Only administrators can change title settings.");
    const body = await readJson(request);
    const settings = await updateAgingSettings(user, body);
    return Response.json({ ok: true, settings });
  });
}
