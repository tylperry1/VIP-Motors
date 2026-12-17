import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { query } from "@/lib/db";
import { deleteEntry, listEntryAudits, setEntryApproval, updateEntry } from "@/lib/timesheet";
import { isUuid, optionalText } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("timesheets:view");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Time entry not found.");
    const owner = await query<{ user_id: string; location_id: string | null }>(
      "SELECT user_id, location_id FROM time_entries WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
      [id],
    );
    if (!owner[0]) throw new ApiError(404, "Time entry not found.");
    if (owner[0].user_id !== user.id) {
      const { loadAccessContext, accessHas } = await import("@/lib/access");
      const access = await loadAccessContext(user);
      const allowed =
        access.master ||
        (accessHas(access, "timesheets:approve") || accessHas(access, "timesheets:manage")) &&
          (access.allLocations || Boolean(owner[0].location_id && access.locationIds.includes(owner[0].location_id)));
      if (!allowed) throw new ApiError(403, "You can only view your own time entries.");
    }
    const audits = await listEntryAudits(id);
    return Response.json({ audits });
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("timesheets:edit", "You do not have permission to edit time entries.");
    const { id } = await params;
    const body = await readJson(request);
    // Approval is a separate audited action that requires the approve permission.
    if (body.action === "approve" || body.action === "unapprove") {
      await requireAccess("timesheets:approve", "You do not have permission to approve time entries.");
      const entry = await setEntryApproval(id, body.action === "approve", optionalText(body.note ?? body.reason), user);
      return Response.json({ entry });
    }
    // Only entries belonging to the caller are accepted unless the caller may manage other employees.
    if (isUuid(id)) {
      const rows = await query<{ user_id: string }>("SELECT user_id FROM time_entries WHERE id = $1 AND deleted_at IS NULL LIMIT 1", [id]);
      if (rows[0] && rows[0].user_id !== user.id) {
        await requireAccess("timesheets:manage", "You can only correct your own time entries.");
      }
    }
    const entry = await updateEntry(id, body, user);
    return Response.json({ entry });
  });
}

export async function DELETE(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user } = await requireAccess("timesheets:manage", "Only authorized managers and administrators can delete time entries.");
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const reason = body && typeof body === "object" ? (body as Record<string, unknown>).reason : undefined;
    await deleteEntry(id, { reason }, user);
    return Response.json({ ok: true });
  });
}
