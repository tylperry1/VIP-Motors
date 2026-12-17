import { ApiError, apiHandler, readJson } from "@/lib/api";
import { accessHas, requireAccess } from "@/lib/access";
import { isUuid } from "@/lib/validation";
import { submitWeeklyReport } from "@/lib/weekly-summary";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("weekly_summary:create", "You do not have permission to submit a weekly summary.");
    const body = await readJson(request);
    const requestedUserId = typeof body.userId === "string" ? body.userId : "";
    if (requestedUserId && requestedUserId !== user.id && !isUuid(requestedUserId)) {
      throw new ApiError(400, "Select a valid employee.");
    }
    if (requestedUserId && requestedUserId !== user.id && !accessHas(access, "weekly_summary:approve")) {
      throw new ApiError(403, "You can only submit your own weekly summary.");
    }
    const weekStart = typeof body.weekStart === "string" ? body.weekStart.trim() : "";
    const result = await submitWeeklyReport({
      userId: requestedUserId || user.id,
      weekStart,
      actor: user,
      correctionReason: body.correction_reason ?? body.correctionReason,
    });
    return Response.json(
      {
        report: {
          id: result.revision.id,
          reportId: result.revision.report_id,
          version: result.revision.version,
          status: result.revision.status,
          statusLabel: result.revision.status_label,
          submittedAt: result.revision.submitted_at,
          updated: result.updated,
        },
        revision: result.revision,
      },
      { status: result.updated ? 200 : 201 },
    );
  });
}
