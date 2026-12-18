import { ApiError, apiHandler } from "@/lib/api";
import { canViewAllEarnings, requireAccess } from "@/lib/access";
import { query } from "@/lib/db";
import { canAccessTitleCompensation } from "@/lib/roles";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * Unpaid qualifying title earnings for one employee, used by the
 * Record Payment Received form so a payment can be allocated to individual
 * earnings. Employees may only read their own unpaid earnings.
 */
export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("payments:create", "You do not have permission to view unpaid earnings.");
    if (!canAccessTitleCompensation(access.role) && !access.master) {
      throw new ApiError(403, "Title compensation is restricted to the Master Administrator and Title Processor.");
    }
    const url = new URL(request.url);
    const requestedUserId = url.searchParams.get("userId") ?? "";
    if (!isUuid(requestedUserId)) {
      throw new ApiError(400, "Select a valid employee.");
    }
    if (requestedUserId !== user.id && !canViewAllEarnings(access, "payments")) {
      throw new ApiError(403, "You can only view your own unpaid earnings.");
    }
    const rows = await query<{
      id: string;
      vehicle_id: string;
      vin: string | null;
      vehicle_label: string | null;
      submission_date: string;
      week_start: string;
      week_end: string;
      title_transaction_type: string | null;
      amount: number | string;
      adjustment_total: number | string;
      paid_amount: number | string;
    }>(
      `SELECT e.id, e.vehicle_id, v.vin,
              concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
              e.submission_date::text AS submission_date,
              e.week_start::text AS week_start, e.week_end::text AS week_end,
              e.title_transaction_type, e.amount, COALESCE(e.adjustment_total, 0) AS adjustment_total,
              COALESCE((
                SELECT SUM(pa.amount) FROM payment_allocations pa
                 WHERE pa.earning_id = e.id AND pa.voided_at IS NULL
              ), 0) AS paid_amount
         FROM employee_title_earnings e
         JOIN vehicles v ON v.id = e.vehicle_id
        WHERE e.user_id = $1 AND e.status = 'active'
        ORDER BY e.submission_date ASC, e.created_at ASC`,
      [requestedUserId],
    );
    const earnings = rows
      .map((row) => {
        const net = Math.round((Number(row.amount || 0) + Number(row.adjustment_total || 0)) * 100) / 100;
        const paid = Math.round(Number(row.paid_amount || 0) * 100) / 100;
        return {
          id: row.id,
          vehicle_id: row.vehicle_id,
          vin: row.vin,
          vehicle_label: row.vehicle_label,
          submission_date: row.submission_date,
          week_start: row.week_start,
          week_end: row.week_end,
          title_transaction_type: row.title_transaction_type,
          amount_earned: net,
          amount_paid: paid,
          amount_remaining: Math.round((net - paid) * 100) / 100,
        };
      })
      .filter((row) => row.amount_remaining > 0.009);
    return Response.json({ earnings });
  });
}
