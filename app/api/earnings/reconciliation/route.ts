import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { getEarningsReconciliationReport, retryFailedEarningGeneration } from "@/lib/earnings";
import { isUuid, text } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** Administrative reconciliation report. Identifies missing, orphan, duplicate and failed earning records. */
export async function GET() {
  return apiHandler(async () => {
    const { user, access } = await requireAccess(
      "earnings:manage",
      "Only administrators can review earnings reconciliation.",
    );
    const report = await getEarningsReconciliationReport(user, {
      locationScope: accessLocationScope(access),
    });
    return Response.json(report);
  });
}

/** Safely retry a failed earning-generation event. Idempotent: never creates a second earning. */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const { user } = await requireAccess(
      "earnings:manage",
      "Only administrators can retry earning generation.",
    );
    const body = await readJson(request);
    const action = text(body.action) || "retry_generation";
    const submissionId = text(body.submissionId ?? body.submission_id);
    if (!isUuid(submissionId)) throw new ApiError(400, "Select a valid BMV submission.");
    if (action !== "retry_generation" && action !== "retry") {
      throw new ApiError(400, "Choose a valid reconciliation action.");
    }
    const result = await retryFailedEarningGeneration(user, submissionId);
    return Response.json({ ok: true, ...result });
  });
}
