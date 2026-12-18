import { ApiError, apiHandler } from "@/lib/api";
import { accessHas, requireAccess } from "@/lib/access";
import { isAllLocationScope, resolveLocationFilter } from "@/lib/location-filter";
import { isUuid } from "@/lib/validation";
import { normalizeWeekStart } from "@/lib/weeks";
import { canViewTitleCompensationFor } from "@/lib/roles";
import {
  buildWeeklyReport,
  filterWeeklyRevisionForBmvLocation,
  filterWeeklyRevisionForLocation,
  getLatestRevision,
  sanitizeWeeklyReportForViewer,
} from "@/lib/weekly-summary";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("weekly_summary:view");
    const url = new URL(request.url);
    const requestedUserId = url.searchParams.get("userId") ?? "";
    const userId = requestedUserId && requestedUserId !== user.id ? requestedUserId : user.id;
    const canReviewOthers = accessHas(access, "weekly_summary:approve") || accessHas(access, "timesheets:approve");
    if (userId !== user.id && !canReviewOthers) {
      throw new ApiError(403, "You can only view your own weekly summary.");
    }
    if (!isUuid(userId)) throw new ApiError(400, "Select a valid employee.");
    const weekStart = normalizeWeekStart(url.searchParams.get("week"));
    const { scope } = await resolveLocationFilter(url.searchParams.getAll("locations"));
    const requestedBmvLocationId = url.searchParams.get("bmvLocationId") ?? "";
    if (requestedBmvLocationId && !isUuid(requestedBmvLocationId)) {
      throw new ApiError(400, "Invalid BMV location filter.");
    }
    const bmvLocationId = requestedBmvLocationId || null;
    const filteredView = !isAllLocationScope(scope) || Boolean(bmvLocationId);
    const canViewTitle = access.master || canViewTitleCompensationFor(access.role, user.id, userId);
    const [rawData, rawLatestRevision] = await Promise.all([
      buildWeeklyReport({ userId, weekStart, locationScope: scope, bmvLocationId }),
      getLatestRevision(userId, weekStart),
    ]);
    const data = sanitizeWeeklyReportForViewer(rawData, canViewTitle);
    let latestRevision = rawLatestRevision;
    if (latestRevision && !isAllLocationScope(scope)) {
      latestRevision = filterWeeklyRevisionForLocation(latestRevision, scope);
    }
    if (latestRevision && bmvLocationId) {
      latestRevision = filterWeeklyRevisionForBmvLocation(latestRevision, bmvLocationId);
    }
    if (latestRevision && !canViewTitle) {
      latestRevision = {
        ...latestRevision,
        snapshot: {
          ...latestRevision.snapshot,
          data: sanitizeWeeklyReportForViewer(latestRevision.snapshot.data, false),
        },
      };
    }
    const changedSinceSubmission = Boolean(
      !filteredView && rawLatestRevision && rawLatestRevision.snapshot.data.fingerprint !== rawData.fingerprint,
    );
    return Response.json({
      report: data,
      latestRevision,
      changedSinceSubmission,
    });
  });
}
