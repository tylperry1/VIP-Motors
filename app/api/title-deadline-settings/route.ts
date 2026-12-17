import { apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import { getDeadlineSettings, updateDeadlineSettings } from "@/lib/title-deadlines";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireAccess("titles:view");
    await requireUser();
    const settings = await getDeadlineSettings();
    return Response.json({ settings });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(async () => {
    await requireAccess("administration:edit");
    const user = await requireAdmin();
    const body = await readJson(request);
    const settings = await updateDeadlineSettings(body, user.id);
    return Response.json({ settings });
  });
}
