import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getNotificationPreferences, saveNotificationPreferences } from "@/lib/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Employees manage their own noncritical notification preferences. */
export async function GET() {
  return apiHandler(async () => {
    const user = await requireUser();
    return Response.json({ preferences: await getNotificationPreferences(user.id) });
  });
}

export async function PUT(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const preferences = await saveNotificationPreferences(user.id, body);
    return Response.json({ preferences });
  });
}
