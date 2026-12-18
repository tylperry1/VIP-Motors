import { ApiError } from "./api";
import type { SessionUser } from "./auth";
import { isAllLocationScope, resolveLocationFilter } from "./location-filter";
import { canSupervise, canViewTitleCompensationFor } from "./roles";
import { isUuid } from "./validation";
import { normalizeWeekStart } from "./weeks";
import {
  buildWeeklyReport,
  canAccessRevision,
  filterWeeklyRevisionForBmvLocation,
  filterWeeklyRevisionForLocation,
  getLatestRevision,
  getRevision,
  sanitizeWeeklyReportForViewer,
  type WeeklyReportData,
  type WeeklySubmissionMeta,
} from "./weekly-summary";

export async function resolveExportSource(
  request: Request,
  user: SessionUser,
): Promise<{
  data: WeeklyReportData;
  submission: WeeklySubmissionMeta | null;
  label: string;
  revisionId: string | null;
}> {
  const url = new URL(request.url);
  const location = await resolveLocationFilter(url.searchParams.getAll("locations"));
  const requestedBmvLocationId = url.searchParams.get("bmvLocationId") ?? "";
  if (requestedBmvLocationId && !isUuid(requestedBmvLocationId)) {
    throw new ApiError(400, "Invalid BMV location filter.");
  }
  const bmvLocationId = requestedBmvLocationId || null;
  const revisionId = url.searchParams.get("revisionId") ?? "";
  if (revisionId) {
    if (!isUuid(revisionId)) throw new ApiError(400, "Invalid report reference.");
    const storedRevision = await getRevision(revisionId);
    if (!storedRevision) throw new ApiError(404, "Submitted report not found.");
    if (!(await canAccessRevision(storedRevision, user))) {
      throw new ApiError(403, "You cannot access this weekly report.");
    }
    let revision = filterWeeklyRevisionForLocation(storedRevision, location.scope);
    if (revision && bmvLocationId) {
      revision = filterWeeklyRevisionForBmvLocation(revision, bmvLocationId);
    }
    if (!revision) throw new ApiError(404, "No report records match the selected filters.");
    const canViewTitle = canViewTitleCompensationFor(user.role, user.id, revision.user_id);
    return {
      data: sanitizeWeeklyReportForViewer(revision.snapshot.data, canViewTitle),
      submission: {
        version: revision.version,
        status: revision.status,
        status_label: revision.status_label,
        submitted_at: revision.submitted_at,
        submitted_by: revision.submitted_by,
        submitted_by_name: revision.submitted_by_name,
        correction_reason: revision.correction_reason,
      },
      label: `${revision.week_start}-v${revision.version}`,
      revisionId: revision.id,
    };
  }

  const requestedUserId = url.searchParams.get("userId") ?? "";
  const userId = requestedUserId && requestedUserId !== user.id ? requestedUserId : user.id;
  if (userId !== user.id) {
    const { loadAccessContext, accessHas } = await import("./access");
    const access = await loadAccessContext({ id: user.id, role: user.role as never });
    if (!accessHas(access, "weekly_summary:approve") && !accessHas(access, "reports:view")) {
      throw new ApiError(403, "You can only view or export your own weekly summary.");
    }
  }
  if (!isUuid(userId)) throw new ApiError(400, "Select a valid employee.");
  const weekStart = normalizeWeekStart(url.searchParams.get("week"));
  const rawData = await buildWeeklyReport({
    userId,
    weekStart,
    locationScope: location.scope,
    bmvLocationId,
  });
  const data = sanitizeWeeklyReportForViewer(
    rawData,
    canViewTitleCompensationFor(user.role, user.id, userId),
  );
  const latest = await getLatestRevision(userId, weekStart);
  let submission: WeeklySubmissionMeta | null = null;
  if (
    latest &&
    isAllLocationScope(location.scope) &&
    !bmvLocationId &&
    latest.snapshot.data.fingerprint === data.fingerprint
  ) {
    submission = {
      version: latest.version,
      status: latest.status,
      status_label: latest.status_label,
      submitted_at: latest.submitted_at,
      submitted_by: latest.submitted_by,
      submitted_by_name: latest.submitted_by_name,
      correction_reason: latest.correction_reason,
    };
  }
  return { data, submission, label: weekStart, revisionId: null };
}
