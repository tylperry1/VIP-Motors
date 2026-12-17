import { apiHandler } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { listUserActivity } from "@/lib/user-activity";

export const dynamic = "force-dynamic";

/** User activity and audit log. Administrators only. */
export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAdmin();
    const url = new URL(request.url);
    const activity = await listUserActivity({
      affectedUserId: url.searchParams.get("userId"),
      actionType: url.searchParams.get("type"),
      limit: Number(url.searchParams.get("limit")) || 200,
    });
    return Response.json({ activity });
  });
}
