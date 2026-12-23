import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { TITLE_PROCESSING_STATUSES, TITLE_PROCESSING_STATUS_VALUES } from "@/lib/constants";
import { query, withTransaction } from "@/lib/db";
import { accessLocationScope } from "@/lib/location-filter";
import { requireVehicleInScope } from "@/lib/record-scope";
import { getTitleOperationsBundle } from "@/lib/title-operations";
import { isUuid, optionalText } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; transactionId: string }> };

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Updates workflow fields for ONE title transaction only. Legacy transactions
 * keep their NULL per-transaction fields and continue using the title-record
 * fallback until a user explicitly changes them here.
 */
export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess(
      "titles:edit",
      "You do not have permission to update title transactions.",
    );
    const { id, transactionId } = await params;
    if (!isUuid(transactionId)) throw new ApiError(404, "Title transaction not found.");
    await requireVehicleInScope(id, user.id);
    const body = await readJson(request);

    const statusProvided = body.processing_status !== undefined || body.status !== undefined;
    const rawStatus = optionalText(body.processing_status ?? body.status);
    if (rawStatus && !TITLE_PROCESSING_STATUS_VALUES.includes(rawStatus)) {
      throw new ApiError(400, "Select a valid processing status.", {
        processing_status: "Select a valid status.",
      });
    }
    const nextActionProvided = body.next_required_action !== undefined;
    const nextAction = optionalText(body.next_required_action);
    if (nextAction && nextAction.length > 500) {
      throw new ApiError(400, "Next action must be 500 characters or fewer.", {
        next_required_action: "Keep the next action under 500 characters.",
      });
    }
    const followUpProvided = body.follow_up_date !== undefined;
    const rawFollowUp = optionalText(body.follow_up_date);
    if (rawFollowUp && !validDate(rawFollowUp)) {
      throw new ApiError(400, "Select a valid follow-up date.", {
        follow_up_date: "Select a valid date.",
      });
    }
    const notesProvided = body.notes !== undefined;
    const notes = optionalText(body.notes);
    if (notes && notes.length > 5000) {
      throw new ApiError(400, "Notes must be 5000 characters or fewer.", {
        notes: "Keep notes under 5000 characters.",
      });
    }
    const assignedProvided = body.assigned_employee_id !== undefined;
    const rawAssigned = optionalText(body.assigned_employee_id);
    if (rawAssigned && !isUuid(rawAssigned)) {
      throw new ApiError(400, "Select a valid employee.", { assigned_employee_id: "Employee not found." });
    }
    const overrideReason = optionalText(body.override_reason)?.slice(0, 500) ?? null;

    const result = await withTransaction(async (client) => {
      const existingRows = await client.query<{
        id: string;
        vehicle_id: string;
        processing_status: string | null;
        assigned_employee_id: string | null;
        next_required_action: string | null;
        follow_up_date: string | null;
        notes: string | null;
        completed_at: string | null;
      }>(
        `SELECT id, vehicle_id, processing_status, assigned_employee_id, next_required_action,
                follow_up_date::text AS follow_up_date, notes, completed_at
           FROM title_transactions
          WHERE id = $1 AND vehicle_id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
        [transactionId, id],
      );
      const existing = existingRows.rows[0];
      if (!existing) throw new ApiError(404, "Title transaction not found.");

      let assignedName: string | null = null;
      if (assignedProvided && rawAssigned) {
        const employee = await client.query<{ id: string; name: string }>(
          "SELECT id, name FROM users WHERE id = $1 AND is_active = true LIMIT 1",
          [rawAssigned],
        );
        if (!employee.rows[0]) {
          throw new ApiError(400, "Select a valid employee.", { assigned_employee_id: "Employee not found." });
        }
        assignedName = employee.rows[0].name;
      }

      const statusChanged = statusProvided && (rawStatus ?? null) !== (existing.processing_status ?? null);
      const newStatus = statusProvided ? rawStatus ?? null : existing.processing_status;
      const completedNow = statusChanged && newStatus === "completed";

      if (completedNow && !overrideReason) {
        const bundle = await getTitleOperationsBundle(id, accessLocationScope(access), {
          maskCompensation: true,
        });
        if (bundle.checklist.missing.length > 0) {
          throw new ApiError(
            409,
            `Required documents are still outstanding: ${bundle.checklist.missing.join(", ")}. Fix the items or record an override reason.`,
            { override_reason: "Record why the transaction is completing with missing documents." },
          );
        }
      }

      const updates: string[] = [];
      const values: unknown[] = [transactionId, id];
      const set = (column: string, value: unknown) => {
        values.push(value);
        updates.push(`${column} = $${values.length}`);
      };

      if (statusChanged) {
        set("processing_status", newStatus);
        updates.push("status_entered_at = now()");
        if (newStatus === "completed" || newStatus === "filed_stored") {
          updates.push("completed_at = now()");
          set("completed_by", user.id);
        } else {
          updates.push("completed_at = NULL", "completed_by = NULL");
        }
      }
      if (assignedProvided) set("assigned_employee_id", rawAssigned ?? null);
      if (nextActionProvided) set("next_required_action", nextAction ?? null);
      if (followUpProvided) set("follow_up_date", rawFollowUp ?? null);
      if (notesProvided) set("notes", notes ?? null);

      if (updates.length > 0) {
        await client.query(
          `UPDATE title_transactions SET ${updates.join(", ")} WHERE id = $1 AND vehicle_id = $2`,
          values,
        );
      }

      const eventRows: Array<{ id: string; description: string; event_type: string }> = [];
      const addEvent = async (eventType: string, description: string) => {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO title_transaction_events
             (transaction_id, vehicle_id, event_type, description, actor_id, actor_name)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [transactionId, id, eventType, description, user.id, user.name],
        );
        eventRows.push({ id: inserted.rows[0].id, description, event_type: eventType });
      };

      if (statusChanged) {
        if (completedNow) {
          await addEvent(
            "completed",
            `Transaction marked completed by ${user.name}.${overrideReason ? ` Override reason: ${overrideReason}` : ""}`,
          );
        } else {
          await addEvent(
            "status_changed",
            `Status changed from ${existing.processing_status ? TITLE_PROCESSING_STATUSES.label(existing.processing_status) : "Not set"} to ${newStatus ? TITLE_PROCESSING_STATUSES.label(newStatus) : "Not set"}.`,
          );
        }
      }
      if (assignedProvided && (rawAssigned ?? null) !== (existing.assigned_employee_id ?? null)) {
        await addEvent(
          "assignment_changed",
          assignedName ? `Assigned to ${assignedName}.` : "Employee assignment cleared.",
        );
      }
      if (nextActionProvided && (nextAction ?? null) !== (existing.next_required_action ?? null)) {
        await addEvent(
          "next_action_changed",
          nextAction ? `Next action updated: ${nextAction}` : "Next action cleared.",
        );
      }
      if (followUpProvided && (rawFollowUp ?? null) !== (existing.follow_up_date ?? null)) {
        await addEvent(
          "follow_up_changed",
          rawFollowUp ? `Follow-up date set to ${rawFollowUp}.` : "Follow-up date cleared.",
        );
      }
      if (notesProvided && (notes ?? null) !== (existing.notes ?? null)) {
        await addEvent("notes_updated", "Transaction notes updated.");
      }

      const updated = await query<Record<string, unknown>>(
        `SELECT t.*, NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
                d.name AS dealer_name, au.name AS assigned_employee_name
           FROM title_transactions t
           LEFT JOIN customers c ON c.id = t.customer_id
           LEFT JOIN dealers d ON d.id = t.dealer_id
           LEFT JOIN users au ON au.id = t.assigned_employee_id
          WHERE t.id = $1`,
        [transactionId],
      );
      return { transaction: updated[0], events: eventRows };
    });

    return Response.json(result);
  }, { request, module: "vehicles" });
}
