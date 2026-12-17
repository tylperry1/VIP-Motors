import { ApiError, apiHandler } from "@/lib/api";
import { requireAccess, canViewAllEarnings } from "@/lib/access";
import { getEarningsDashboard } from "@/lib/earnings";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("earnings:view");
    const url = new URL(request.url);
    const requested = url.searchParams.get("userId");
    // Other employees' earnings are only available with the explicit view-all
    // permission. The user's own id is always taken from the session.
    const canSeeOthers = canViewAllEarnings(access, "earnings");
    if (requested && requested !== user.id && !canSeeOthers) {
      throw new ApiError(403, "You can only view your own earnings.");
    }
    const dashboard = await getEarningsDashboard({
      viewerId: user.id,
      viewerRole: access.role,
      userId: requested,
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      canViewAll: canSeeOthers,
    });
    return Response.json(dashboard);
  });
}
