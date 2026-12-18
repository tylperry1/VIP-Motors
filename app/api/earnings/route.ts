import { ApiError, apiHandler } from "@/lib/api";
import { requireAccess, canViewAllEarnings, canViewTitleCompensation } from "@/lib/access";
import { getEarningsDashboard } from "@/lib/earnings";
import { accessLocationScope } from "@/lib/location-filter";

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
      locationScope: accessLocationScope(access),
      transactionType: url.searchParams.get("transactionType") ?? url.searchParams.get("transaction_type"),
      dealershipId: url.searchParams.get("dealershipId") ?? url.searchParams.get("dealership_id"),
      paymentStatus: url.searchParams.get("paymentStatus") ?? url.searchParams.get("payment_status"),
      includeTitleCompensation: canViewTitleCompensation(access),
    });
    return Response.json(dashboard);
  });
}
