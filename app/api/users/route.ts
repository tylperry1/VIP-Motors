import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { recordAuditEvent, clientIp } from "@/lib/audit";
import { query } from "@/lib/db";
import { hashPassword, validatePasswordStrength } from "@/lib/password";
import { canManageRole, isMasterAdminRole, isUserRole, type UserRole } from "@/lib/roles";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const actor = await requireAdmin();
    const body = await readJson(request);

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (body.role !== undefined && !isUserRole(body.role)) {
      throw new ApiError(400, "Select a valid role.");
    }
    const role: UserRole = isUserRole(body.role) ? body.role : "user";

    // A Master Admin may create any role, but promoting to Master Admin is an
    // explicit, separate decision rather than a drop-down default.
    if (role === "master_admin" && body.promoteToMasterAdmin !== true) {
      throw new ApiError(403, "Creating a Master Admin requires explicit confirmation.");
    }
    if (!canManageRole(actor.role, role) || (isMasterAdminRole(role) && !isMasterAdminRole(actor.role))) {
      throw new ApiError(403, "You can only create dealership manager or staff accounts.");
    }

    const fields: Record<string, string> = {};
    if (!name) fields.name = "Name is required.";
    else if (name.length > 120) fields.name = "Name must be 120 characters or fewer.";
    if (!email) fields.email = "Email is required.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = "Enter a valid email address.";
    const passwordProblem = validatePasswordStrength(password);
    if (passwordProblem) fields.password = passwordProblem;

    if (Object.keys(fields).length > 0) {
      throw new ApiError(400, "Please correct the highlighted fields.", fields);
    }

    const existing = await query<{ id: string }>("SELECT id FROM users WHERE lower(email) = $1 LIMIT 1", [email]);
    if (existing.length > 0) throw new ApiError(409, "A user with that email already exists.");

    const passwordHash = await hashPassword(password);
    const inserted = await query<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [name, email, passwordHash, role],
    );

    await recordAuditEvent({
      event_type: "user.created",
      actorId: actor.id,
      actorEmail: actor.email,
      targetUserId: inserted[0].id,
      targetEmail: email,
      ip: clientIp(request),
      details: { role },
    });

    return Response.json({ id: inserted[0].id }, { status: 201 });
  });
}
