import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { clientIp } from "@/lib/audit";
import { query } from "@/lib/db";
import { setUserLocations, updateManagedUser } from "@/lib/user-management";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** One employee's details, location assignments and recent activity. */
export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "User not found.");
    const rows = await query(
      `SELECT u.id, u.name, u.email, u.role, u.is_active, u.first_name, u.last_name, u.phone, u.job_title,
              u.hire_date, u.employee_notes, u.last_login_at, u.invitation_sent_at, u.must_accept_invite,
              u.invitation_accepted_at, u.activated_at, u.all_locations, u.created_at
         FROM users u WHERE u.id = $1 LIMIT 1`,
      [id],
    );
    if (!rows[0]) throw new ApiError(404, "User not found.");
    const locations = await query(
      `SELECT l.id, l.name FROM user_locations ul JOIN locations l ON l.id = ul.location_id
        WHERE ul.user_id = $1 ORDER BY l.name`,
      [id],
    );
    const activity = await query(
      `SELECT id, actor_name, action_type, description, previous_value, new_value, created_at
         FROM user_activity_log WHERE affected_user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [id],
    );
    return Response.json({ user: rows[0], locations, activity });
  });
}

/** Edit details, role, account status or dealership locations. */
export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const actor = await requireAdmin();
    const { id } = await params;
    const body = await readJson(request);
    let user;
    if (body.location_ids !== undefined || body.all_locations !== undefined) {
      user = await setUserLocations(actor, id, body.location_ids, body.all_locations, clientIp(request));
    }
    if (
      body.first_name !== undefined || body.last_name !== undefined || body.name !== undefined || body.email !== undefined ||
      body.phone !== undefined || body.job_title !== undefined || body.hire_date !== undefined ||
      body.employee_notes !== undefined || body.role !== undefined || body.is_active !== undefined ||
      body.all_locations !== undefined
    ) {
      user = await updateManagedUser(actor, id, body, clientIp(request));
    }
    if (!user) throw new ApiError(400, "Nothing to update.");
    const { users } = await (await import("@/lib/user-management")).listManagedUsers();
    return Response.json({ user: users.find((item) => item.id === id) ?? user });
  });
}

/** Deactivates an account without deleting its history. */
export async function DELETE(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const actor = await requireAdmin();
    const { id } = await params;
    const user = await updateManagedUser(actor, id, { is_active: false }, clientIp(request));
    return Response.json({ user });
  });
}
