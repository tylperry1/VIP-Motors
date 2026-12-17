import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { createTitleTransaction, getTitleRecord } from "@/lib/titles";
import { query } from "@/lib/db";
import { isUuid } from "@/lib/validation";
import { assertLocationAllowed, requireVehicleInScope } from "@/lib/record-scope";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Lists BMV submissions for one vehicle. */
export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("titles:view");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    await requireVehicleInScope(id, user.id);
    const rows = await query(
      `SELECT s.id, s.submission_date::text AS submission_date, s.submitted_by, u.name AS submitted_by_name,
              s.bmv_location_id, s.bmv_location_name, s.customer_name, s.deal_number,
              s.dealership_location_name, s.rate_id, s.pay_per_title, s.status, s.reversal_reason
         FROM title_bmv_submissions s
         LEFT JOIN users u ON u.id = s.submitted_by
        WHERE s.vehicle_id = $1
        ORDER BY s.submission_date DESC, s.created_at DESC`,
      [id],
    );
    return Response.json({ submissions: rows });
  });
}

/**
 * Records a BMV Submission for a vehicle. Saving the activity creates the
 * single qualifying per-title earnings record for the submitting employee.
 * With `editingSubmissionId`, the same submission is corrected instead; no
 * second earnings record is created.
 */
export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("titles:edit", "You do not have permission to record a BMV submission.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    await requireVehicleInScope(id, user.id);
    const record = await getTitleRecord(id);
    if (!record) throw new ApiError(404, "Vehicle or title record not found.");
    const body = await readJson(request);
    const editingSubmissionId = typeof body.editingSubmissionId === "string" ? body.editingSubmissionId : typeof body.editing_submission_id === "string" ? body.editing_submission_id : null;
    if (editingSubmissionId) {
      // Only the submission of this vehicle can be edited; no cross-vehicle IDOR.
      const own = await query<{ id: string }>("SELECT id FROM title_bmv_submissions WHERE id = $1 AND vehicle_id = $2 LIMIT 1", [editingSubmissionId, id]);
      if (!own[0]) throw new ApiError(404, "BMV submission not found.");
    }
    const requestedLocation = body.dealership_location_id ?? body.location_id;
    if (requestedLocation) await assertLocationAllowed(requestedLocation, { id: user.id, role: user.role });
    // The submission activity is always typed bmv_submission.
    const transaction = await createTitleTransaction(
      id,
      { ...body, transaction_type: "bmv_submission" },
      user.id,
      { editingSubmissionId },
    );
    const submission = await query(
      `SELECT s.id, s.submission_date::text AS submission_date, s.submitted_by, u.name AS submitted_by_name,
              s.bmv_location_name, s.customer_name, s.deal_number, s.pay_per_title, s.status,
              e.id AS earnings_id, e.amount, e.status AS earnings_status, e.week_start::text AS week_start, e.week_end::text AS week_end
         FROM title_bmv_submissions s
         LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
         LEFT JOIN users u ON u.id = s.submitted_by
        WHERE s.title_transaction_id = $1
           OR s.id = (SELECT title_transaction_id FROM title_bmv_submissions WHERE id = $2::uuid LIMIT 1)
        LIMIT 1`,
      [transaction.id, editingSubmissionId],
    );
    return Response.json({ transaction, submission: submission[0] ?? null }, { status: editingSubmissionId ? 200 : 201 });
  });
}
