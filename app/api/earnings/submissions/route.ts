import { ApiError, apiHandler, readJson } from "@/lib/api";
import { canViewTitleCompensation, requireAccess, type AccessContext } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import {
  adjustSubmissionEarning,
  correctSubmissionAttribution,
  listSubmissionEarnings,
  restoreSubmissionEarnings,
  reverseSubmissionEarnings,
  reconcileHistoricalSubmissions,
  retryFailedEarningGeneration,
  updateSubmissionBmvStatus,
} from "@/lib/earnings";
import { isUuid, text } from "@/lib/validation";

export const dynamic = "force-dynamic";

function assertTitleCompensationAccess(access: AccessContext): void {
  if (!canViewTitleCompensation(access)) {
    throw new ApiError(403, "Title-processing compensation is restricted to Master Admin and Title Processors.");
  }
}

/** Lists BMV submissions with their per-title earnings records and audit history. */
export async function GET(request: Request) {
  return apiHandler(async () => {
    const { access } = await requireAccess("earnings:view_all", "You do not have permission to review employee earnings.");
    assertTitleCompensationAccess(access);
    const url = new URL(request.url);
    const submissions = await listSubmissionEarnings({
      userId: url.searchParams.get("userId"),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      status: url.searchParams.get("status"),
      transactionType: url.searchParams.get("transactionType") ?? url.searchParams.get("transaction_type"),
      dealershipId: url.searchParams.get("dealershipId") ?? url.searchParams.get("dealership_id"),
      locationScope: accessLocationScope(access),
      limit: Number(url.searchParams.get("limit")) || 300,
    });
    return Response.json({ submissions });
  });
}

/**
 * POST body:
 *  - { action: "reverse", submissionId, reason }  -> reverse a submission's earnings (authorized review)
 *  - { action: "restore", submissionId, reason }  -> restore a reversed submission's earnings (authorized review)
 *  - { action: "reattribute", submissionId, user_id, reason } -> correct attribution with audit
 *  - { action: "reconcile", apply?: boolean, reason?, from?, to? } -> historical reconciliation
 */
export async function POST(request: Request) {
  return apiHandler(async () => {
    const body = await readJson(request);
    const action = text(body.action) || "reconcile";
    if (action === "reverse") {
      const { user, access } = await requireAccess("earnings:manage", "Only administrators can reverse a BMV submission.");
      assertTitleCompensationAccess(access);
      const submissionId = text(body.submissionId ?? body.submission_id);
      const result = await reverseSubmissionEarnings(user, submissionId, body);
      return Response.json({ ok: true, ...result });
    }
    if (action === "restore") {
      const { user, access } = await requireAccess("earnings:manage", "Only administrators can restore a BMV submission.");
      assertTitleCompensationAccess(access);
      const submissionId = text(body.submissionId ?? body.submission_id);
      const result = await restoreSubmissionEarnings(user, submissionId, body);
      return Response.json({ ok: true, ...result });
    }
    if (action === "reattribute") {
      const { user, access } = await requireAccess("earnings:edit", "Only authorized administrators can correct earnings attribution.");
      assertTitleCompensationAccess(access);
      const submissionId = text(body.submissionId ?? body.submission_id);
      const result = await correctSubmissionAttribution(user, submissionId, body);
      return Response.json({ ok: true, ...result });
    }
    if (action === "reconcile") {
      const { user, access } = await requireAccess("earnings:manage", "Only administrators can run the earnings reconciliation.");
      assertTitleCompensationAccess(access);
      const result = await reconcileHistoricalSubmissions(user, body);
      return Response.json({ ok: true, ...result });
    }
    if (action === "update_bmv_status" || action === "bmv_status") {
      const { user, access } = await requireAccess("earnings:manage", "Only administrators can update a BMV submission status.");
      assertTitleCompensationAccess(access);
      const submissionId = text(body.submissionId ?? body.submission_id);
      const result = await updateSubmissionBmvStatus(user, submissionId, body);
      return Response.json({ ok: true, ...result });
    }
    if (action === "adjust") {
      const { user, access } = await requireAccess("earnings:manage", "Only administrators can adjust per-title earnings.");
      assertTitleCompensationAccess(access);
      const submissionId = text(body.submissionId ?? body.submission_id);
      const result = await adjustSubmissionEarning(user, submissionId, body);
      return Response.json({ ok: true, ...result });
    }
    if (action === "retry_generation") {
      const { user, access } = await requireAccess("earnings:manage", "Only administrators can retry earning generation.");
      assertTitleCompensationAccess(access);
      const submissionId = text(body.submissionId ?? body.submission_id);
      const result = await retryFailedEarningGeneration(user, submissionId);
      return Response.json({ ok: true, ...result });
    }
    throw new ApiError(400, "Choose a valid earnings action.");
  });
}
