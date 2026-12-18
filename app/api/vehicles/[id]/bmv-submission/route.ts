import { ApiError, apiHandler, readJson } from "@/lib/api";
import { canViewAllEarnings, requireAccess } from "@/lib/access";
import { createTitleTransaction, getTitleRecord } from "@/lib/titles";
import { query } from "@/lib/db";
import { isUuid } from "@/lib/validation";
import { assertLocationAllowed, requireVehicleInScope } from "@/lib/record-scope";
import { appOrigin } from "@/lib/app-origin";
import { emailDateTime, employeeEmailData, sendTemplateEmail } from "@/lib/email/service";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Lists BMV submissions for one vehicle. */
export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("titles:view");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    await requireVehicleInScope(id, user.id);
    const canSeeAll = canViewAllEarnings(access, "earnings");
    const rows = await query<{
      id: string;
      submitted_by: string | null;
      earnings_user_id: string | null;
      [key: string]: unknown;
    }>(
      `SELECT s.id, s.title_transaction_id, s.submission_date::text AS submission_date,
              s.submitted_at, s.submitted_by, COALESCE(s.submitted_by_name, u.name) AS submitted_by_name,
              s.bmv_location_id, s.bmv_location_name, s.customer_name, s.deal_number,
              s.dealership_location_id, s.dealership_location_name,
              s.title_transaction_type, s.transaction_description,
              s.rate_id, s.pay_per_title, s.status, s.bmv_status, s.reversal_reason,
              s.review_flagged_at, s.review_flag_reason, s.idempotency_key, s.submission_key,
              e.id AS earnings_id, e.user_id AS earnings_user_id, eu.name AS earnings_user_name,
              e.amount, e.adjustment_total, e.status AS earnings_status,
              e.week_start::text AS week_start, e.week_end::text AS week_end,
              e.submitted_at AS earnings_submitted_at, e.review_flagged_at AS earnings_review_flagged_at,
              COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                         WHERE a.user_id = e.user_id AND a.week_start = e.week_start AND a.voided_at IS NULL), 0) AS paid_this_week
         FROM title_bmv_submissions s
         LEFT JOIN users u ON u.id = s.submitted_by
         LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
         LEFT JOIN users eu ON eu.id = e.user_id
        WHERE s.vehicle_id = $1
        ORDER BY s.submission_date DESC, s.created_at DESC`,
      [id],
    );
    const submissions = rows.map((row) => {
      if (canSeeAll || !row.earnings_user_id || row.earnings_user_id === user.id) return row;
      return {
        ...row,
        earnings_id: null,
        earnings_user_id: null,
        earnings_user_name: null,
        amount: null,
        adjustment_total: null,
        earnings_status: null,
        week_start: null,
        week_end: null,
        paid_this_week: null,
        compensation_restricted: true,
      };
    });
    return Response.json({ submissions });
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
    const { user, access } = await requireAccess("titles:edit", "You do not have permission to record a BMV submission.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    await requireVehicleInScope(id, user.id);
    const record = await getTitleRecord(id);
    if (!record) throw new ApiError(404, "Vehicle or title record not found.");
    const body = await readJson(request);
    const idempotencyKeyRaw = request.headers.get("Idempotency-Key") ?? body.idempotency_key ?? body.idempotencyKey ?? body.submission_key;
    const idempotencyKey = typeof idempotencyKeyRaw === "string" ? idempotencyKeyRaw.trim() : null;
    const allowNewTransaction = body.new_transaction === true || body.newTransaction === true;
    const editingSubmissionId = typeof body.editingSubmissionId === "string" ? body.editingSubmissionId : typeof body.editing_submission_id === "string" ? body.editing_submission_id : null;
    if (editingSubmissionId) {
      // Only the submission of this vehicle can be edited; no cross-vehicle IDOR.
      const own = await query<{ id: string }>("SELECT id FROM title_bmv_submissions WHERE id = $1 AND vehicle_id = $2 LIMIT 1", [editingSubmissionId, id]);
      if (!own[0]) throw new ApiError(404, "BMV submission not found.");
    }
    const requestedLocation = body.dealership_location_id ?? body.location_id;
    if (requestedLocation) await assertLocationAllowed(requestedLocation, { id: user.id, role: user.role });
    // Replay of an already-saved idempotent request returns the original row.
    let replay = false;
    if (idempotencyKey) {
      const existing = await query<{ title_transaction_id: string }>(
        "SELECT title_transaction_id FROM title_bmv_submissions WHERE idempotency_key = $1 AND vehicle_id = $2 LIMIT 1",
        [idempotencyKey, id],
      );
      if (existing[0]) replay = true;
    }
    // The submission activity is always typed bmv_submission.
    const transaction = (await createTitleTransaction(
      id,
      { ...body, transaction_type: "bmv_submission" },
      user.id,
      { editingSubmissionId, idempotencyKey, allowNewTransaction },
    )) as { id: string } & { earning_generation_failed?: boolean; earning_generation_error?: string };
    const submission = await query(
      `SELECT s.id, s.submission_date::text AS submission_date, s.submitted_by, u.name AS submitted_by_name,
              s.bmv_location_id, s.bmv_location_name, s.customer_name, s.deal_number,
              s.dealership_location_id, s.dealership_location_name,
              s.title_transaction_type, s.transaction_description, s.submitted_at,
              s.pay_per_title, s.rate_id, s.status, s.bmv_status, s.review_flagged_at, s.review_flag_reason,
              s.idempotency_key, s.submission_key,
              e.id AS earnings_id, e.amount, e.status AS earnings_status,
              e.week_start::text AS week_start, e.week_end::text AS week_end,
              e.review_flagged_at AS earnings_review_flagged_at,
              COALESCE(e.adjustment_total, 0) AS adjustment_total
         FROM title_bmv_submissions s
         LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
         LEFT JOIN users u ON u.id = s.submitted_by
        WHERE s.title_transaction_id = $1::uuid
           OR s.id = $2::uuid
           OR s.title_transaction_id = (SELECT title_transaction_id FROM title_bmv_submissions WHERE id = $2::uuid LIMIT 1)
        LIMIT 1`,
      [transaction ? (transaction as { id: string }).id : null, editingSubmissionId],
    );
    const savedSubmission = submission[0] as Record<string, unknown> | undefined;
    if (!replay && savedSubmission) {
      try {
        const contextRows = await query<{
          year: number | string; make: string; model: string; vin: string;
          recipient_name: string | null; recipient_email: string | null;
        }>(
          `SELECT v.year, v.make, v.model, v.vin,
                  u.name AS recipient_name, u.email AS recipient_email
             FROM vehicles v
             LEFT JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
             LEFT JOIN users u ON u.id = COALESCE(tr.assigned_employee_id, $2::uuid)
            WHERE v.id = $1 LIMIT 1`,
          [id, user.id],
        );
        const ctx = contextRows[0];
        if (ctx?.recipient_email) {
          const origin = appOrigin(request);
          const vehicleLabel = `${ctx.year} ${ctx.make} ${ctx.model}`;
          const submissionType = String(body.transaction_description || body.title_transaction_type || "BMV submission").slice(0, 200);
          const submittedAt = String(savedSubmission.submission_date ?? emailDateTime(new Date().toISOString()));
          const recordedBy = String(savedSubmission.submitted_by_name ?? user.name ?? "VIP Motors");
          const nextAction = "Monitor the BMV response and follow up if no update is received.";
          await sendTemplateEmail({
            key: "bmv_submission_recorded",
            to: { email: ctx.recipient_email, name: ctx.recipient_name },
            origin,
            actorId: user.id,
            data: employeeEmailData({
              recipientName: ctx.recipient_name,
              actionUrl: `${origin}/vehicles/${id}`,
              details: [
                { label: "Vehicle", value: vehicleLabel },
                { label: "VIN", value: ctx.vin },
                { label: "Submission type", value: submissionType },
                { label: "Submitted on", value: submittedAt },
                { label: "Recorded by", value: recordedBy },
                { label: "Next required action", value: nextAction },
              ],
              values: {
                year: String(ctx.year), make: ctx.make, model: ctx.model, vin: ctx.vin,
                submission_type: submissionType, submitted_at: submittedAt,
                recorded_by_name: recordedBy, next_action: nextAction,
              },
            }),
          });
        }
      } catch (error) {
        console.error("[bmv-submission-email] failed", error instanceof Error ? error.message : "error");
      }
    }
    return Response.json(
      {
        transaction,
        submission: submission[0] ?? null,
        idempotent_replay: replay,
        warning: (transaction as { earning_generation_error?: string }).earning_generation_error ?? null,
      },
      { status: editingSubmissionId || replay ? 200 : 201 },
    );
  });
}
