import { apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import { getDeadlineSettings, updateDeadlineSettings } from "@/lib/title-deadlines";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiHandler(async () => {
    await requireUser();
    const settings = await getDeadlineSettings();
    return Response.json({ settings });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(async () => {
    const user = await requireAdmin();
    const body = await readJson(request);
    const settings = await updateDeadlineSettings(body, user.id);
    return Response.json({ settings });
  });
}
