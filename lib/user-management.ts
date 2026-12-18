import { createHash, randomBytes } from "node:crypto";
import { ApiError } from "./api";
import { query, withTransaction } from "./db";
import { hashPassword } from "./password";
import { isMasterAdminRole, roleLabel } from "./roles";
import { ALL_PERMISSION_KEYS, IMPLICIT_SELF_PERMISSIONS, PERMISSION_MODULES } from "./permissions";
import { logUserActivity } from "./user-activity";
import { isUuid, optionalText, text } from "./validation";
import { emailDateTime, emailOrigin, employeeEmailData, sendTemplateEmail, type EmailDeliveryResult } from "./email/service";

/* ------------------------------------------------------------------ types */

const BASE_ROLE_KEYS = new Set(["master_admin", "admin", "manager", "title_processor", "sales_office", "user"]);
function isBaseRoleKey(key: string): boolean {
  return BASE_ROLE_KEYS.has(key);
}

export type ManagedUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  role_label?: string;
  is_active: boolean;
  created_at: string;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  job_title?: string | null;
  hire_date?: string | null;
  employee_notes?: string | null;
  last_login_at?: string | null;
  invitation_sent_at?: string | null;
  invitation_pending?: boolean;
  invitation_created_at?: string | null;
  invitation_expires_at?: string | null;
  invitation_accepted_at?: string | null;
  activated_at?: string | null;
  account_status?: "active" | "invitation_pending" | "invitation_expired" | "deactivated";
  all_locations?: boolean;
  locations?: Array<{ id: string; name: string }>;
};

export type RoleDefinition = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  is_system: boolean;
  permissions: string[];
  user_count?: number;
  locked?: boolean;
};

export type UsersActor = { id: string; name: string; email: string; role: string };

/* ------------------------------------------------------------------ helpers */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function toIso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

function expiryHours(envName: string, fallback: number): number {
  const raw = Number(process.env[envName]);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(Math.max(raw, 0.25), 24 * 30);
}

/** The invitation token is random, single-use and only its hash is stored. */
async function issueInvitation(client: import("pg").PoolClient, userId: string, actorId: string, expiresHours?: number): Promise<{ token: string; expiresAt: string }> {
  const hours = expiresHours ?? expiryHours("INVITATION_EXPIRES_HOURS", 72);
  // Every earlier unused link for this user is revoked before a new one is issued.
  await client.query(
    "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL",
    [userId],
  );
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
  await client.query(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_by)
     VALUES ($1, $2, $3, $4)`,
    [userId, tokenHash, expiresAt.toISOString(), actorId],
  );
  return { token, expiresAt: expiresAt.toISOString() };
}

export function inviteUrlFor(origin: string, token: string): string {
  return `${origin}/reset-password?token=${token}`;
}

async function canActorManageTarget(actor: UsersActor, target: { id: string; role: string; is_active?: boolean }): Promise<boolean> {
  if (isMasterAdminRole(actor.role)) return true;
  if (target.role === "master_admin") return false;
  // A Dealership Administrator cannot manage other administrators.
  if (actor.role === "admin" && target.id !== actor.id && target.role === "admin") return false;
  return true;
}

/* ------------------------------------------------------------------ listing */

export async function listManagedUsers(): Promise<{ users: ManagedUser[]; roles: RoleDefinition[] }> {
  const rows = await query<
    ManagedUser & {
      role_key: string;
      first_name: string | null;
      last_name: string | null;
      phone: string | null;
      job_title: string | null;
      hire_date: string | null;
      employee_notes: string | null;
      last_login_at: unknown;
      invitation_sent_at: unknown;
      invitation_accepted_at: unknown;
      activated_at: unknown;
      must_accept_invite: boolean;
      all_locations: boolean;
      invitation_created_at: unknown;
      invitation_expires_at: unknown;
    }
  >(
    `SELECT u.id, u.name, u.email, u.role, COALESCE(u.role_key, u.role) AS role_key, u.is_active, u.created_at,
            u.first_name, u.last_name, u.phone, u.job_title, u.hire_date, u.employee_notes,
            u.last_login_at, u.invitation_sent_at, u.invitation_accepted_at, u.activated_at,
            u.must_accept_invite, u.all_locations,
            latest_invite.created_at AS invitation_created_at,
            latest_invite.expires_at AS invitation_expires_at,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) ORDER BY l.name)
                FROM user_locations ul JOIN locations l ON l.id = ul.location_id
               WHERE ul.user_id = u.id
            ), '[]'::jsonb) AS locations
       FROM users u
       LEFT JOIN LATERAL (
         SELECT t.created_at, t.expires_at
           FROM password_reset_tokens t
          WHERE t.user_id = u.id AND t.used_at IS NULL
          ORDER BY t.created_at DESC
          LIMIT 1
       ) latest_invite ON true
      ORDER BY u.is_active DESC, u.created_at ASC`,
  );
  const roles = await listRoles();
  const now = Date.now();
  const users: ManagedUser[] = rows.map((row) => {
    const invitationExpiresAt = toIso(row.invitation_expires_at);
    const invitationPending = Boolean(row.is_active && row.must_accept_invite);
    const invitationExpired = invitationPending && (!invitationExpiresAt || new Date(invitationExpiresAt).getTime() <= now);
    const accountStatus: ManagedUser["account_status"] = !row.is_active
      ? "deactivated"
      : !invitationPending
        ? "active"
        : invitationExpired
          ? "invitation_expired"
          : "invitation_pending";
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role_key || row.role,
      role_key: row.role_key || row.role,
      role_label: roles.find((role) => role.key === (row.role_key || row.role))?.name ?? roleLabel(row.role),
      is_active: row.is_active,
      created_at: toIso(row.created_at) ?? "",
      first_name: row.first_name,
      last_name: row.last_name,
      phone: row.phone,
      job_title: row.job_title,
      hire_date: row.hire_date,
      employee_notes: row.employee_notes,
      last_login_at: toIso(row.last_login_at),
      invitation_sent_at: toIso(row.invitation_sent_at),
      invitation_pending: invitationPending && !invitationExpired,
      invitation_created_at: invitationPending ? toIso(row.invitation_created_at) : null,
      invitation_expires_at: invitationPending ? invitationExpiresAt : null,
      invitation_accepted_at: toIso(row.invitation_accepted_at),
      activated_at: toIso(row.activated_at),
      account_status: accountStatus,
      all_locations: row.all_locations,
      locations: Array.isArray(row.locations) ? (row.locations as Array<{ id: string; name: string }>) : [],
    };
  });
  return { users, roles };
}

/* ------------------------------------------------------------------ roles & permissions */

export async function listRoles(): Promise<RoleDefinition[]> {
  const roles = await query<{ id: string; key: string; name: string; description: string | null; is_system: boolean }>(
    "SELECT id, key, name, description, is_system FROM roles ORDER BY is_system DESC, name ASC",
  );
  const grants = await query<{ role_id: string; module: string; action: string }>(
    `SELECT rp.role_id, p.module, p.action
       FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id`,
  );
  const counts = await query<{ role: string; count: number }>(
    "SELECT COALESCE(role_key, role) AS role, COUNT(*)::int AS count FROM users GROUP BY COALESCE(role_key, role)",
  );
  const byRole = new Map<string, string[]>();
  for (const grant of grants) {
    const list = byRole.get(grant.role_id) ?? [];
    list.push(`${grant.module}:${grant.action}`);
    byRole.set(grant.role_id, list);
  }
  return roles.map((role) => ({
    id: role.id,
    key: role.key,
    name: role.name,
    description: role.description,
    is_system: role.is_system,
    locked: role.key === "master_admin",
    permissions:
      role.key === "master_admin"
        ? ["*"]
        : [...new Set([...(byRole.get(role.id) ?? []), ...IMPLICIT_SELF_PERMISSIONS])],
    user_count: counts.find((row) => row.role === role.key)?.count ?? 0,
  }));
}

export async function getRoleByKey(key: string): Promise<RoleDefinition | null> {
  const roles = await listRoles();
  return roles.find((role) => role.key === key) ?? null;
}

function normalizePermissionKeys(input: unknown): string[] {
  let raw: unknown[] = [];
  if (Array.isArray(input)) raw = input;
  else if (typeof input === "string") raw = input.split(",");
  const valid = new Set<string>(ALL_PERMISSION_KEYS);
  const result: string[] = [];
  for (const item of raw) {
    const key = text(item);
    if (!key) continue;
    if (!valid.has(key)) {
      throw new ApiError(400, `Unknown permission "${key}".`);
    }
    if (!result.includes(key)) result.push(key);
  }
  return result;
}

export async function createRole(
  actor: UsersActor,
  input: Record<string, unknown>,
  ip?: string | null,
): Promise<{ role: RoleDefinition; url?: string }> {
  const name = text(input.name);
  const description = optionalText(input.description);
  const errors: Record<string, string> = {};
  if (!name) errors.name = "Enter a role name.";
  else if (name.length > 80) errors.name = "Role name must be 80 characters or fewer.";
  let key = text(input.key).toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!key && name) key = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  if (!key) key = `custom_${randomBytes(4).toString("hex")}`;
  if (key === "master_admin") errors.key = "That role key is reserved.";
  const permissions = normalizePermissionKeys(input.permissions);
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Please correct the highlighted fields.", errors);

  const exists = await query<{ id: string }>("SELECT id FROM roles WHERE key = $1 OR lower(name) = lower($2) LIMIT 1", [key, name]);
  if (exists[0]) throw new ApiError(409, "A role with that name already exists.");

  const roleId = await withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO roles (key, name, description, is_system, created_by, created_by_name)
       VALUES ($1,$2,$3,false,$4,$5) RETURNING id`,
      [key, name, description, actor.id, actor.name],
    );
    const id = inserted.rows[0].id;
    for (const permission of permissions) {
      const [module, action] = permission.split(":");
      await client.query(
        `INSERT INTO role_permissions (role_id, permission_id, granted_by)
         SELECT $1, id, $3 FROM permissions WHERE module = $2 AND action = $4
         ON CONFLICT DO NOTHING`,
        [id, module, actor.id, action],
      );
    }
    return id;
  });
  const role = (await listRoles()).find((item) => item.id === roleId) as RoleDefinition;
  await logUserActivity({
    actorId: actor.id,
    actorName: actor.name,
    actorEmail: actor.email,
    actionType: "role.created",
    description: `Created role "${name}".`,
    newValue: { key, name, permissions },
    ip,
  });
  return { role, url: role.key };
}

export async function updateRole(
  actor: UsersActor,
  roleId: string,
  input: Record<string, unknown>,
  ip?: string | null,
): Promise<RoleDefinition> {
  if (!isUuid(roleId)) throw new ApiError(404, "Role not found.");
  if (!isMasterAdminRole(actor.role)) {
    throw new ApiError(403, "Only a Master Administrator can change role permissions.");
  }
  const rows = await query<{ id: string; key: string; name: string; is_system: boolean }>(
    "SELECT id, key, name, is_system FROM roles WHERE id = $1 LIMIT 1",
    [roleId],
  );
  const existing = rows[0];
  if (!existing) throw new ApiError(404, "Role not found.");
  if (existing.key === "master_admin") {
    throw new ApiError(403, "The Master Administrator role always has full access and cannot be reduced.");
  }
  const name = input.name !== undefined ? text(input.name) : existing.name;
  const description = input.description !== undefined ? optionalText(input.description) : undefined;
  if (!name) throw new ApiError(400, "Enter a role name.", { name: "Enter a role name." });
  const permissions = input.permissions !== undefined ? normalizePermissionKeys(input.permissions) : null;

  const before = await listRoles();
  const previous = before.find((role) => role.id === roleId);
  await withTransaction(async (client) => {
    if (input.name !== undefined || input.description !== undefined) {
      await client.query(
        "UPDATE roles SET name = $2, description = COALESCE($3, description), updated_at = now() WHERE id = $1",
        [roleId, name, description ?? null],
      );
    }
    if (permissions) {
      await client.query("DELETE FROM role_permissions WHERE role_id = $1", [roleId]);
      for (const permission of permissions) {
        const [module, action] = permission.split(":");
        await client.query(
          `INSERT INTO role_permissions (role_id, permission_id, granted_by)
           SELECT $1, id, $3 FROM permissions WHERE module = $2 AND action = $4
           ON CONFLICT DO NOTHING`,
          [roleId, module, actor.id, action],
        );
      }
    }
  });
  const updated = (await listRoles()).find((role) => role.id === roleId) as RoleDefinition;
  if (permissions) {
    const added = updated.permissions.filter((p) => !(previous?.permissions ?? []).includes(p));
    const removed = (previous?.permissions ?? []).filter((p) => !updated.permissions.includes(p));
    await logUserActivity({
      actorId: actor.id,
      actorName: actor.name,
      actorEmail: actor.email,
      actionType: "role.permissions_changed",
      description: `Updated permissions for role "${existing.name}".`,
      previousValue: { role: existing.key, permissions: previous?.permissions ?? [] },
      newValue: { role: existing.key, permissions: updated.permissions, added, removed },
      ip,
    });
  }
  return updated;
}

/* ------------------------------------------------------------------ add user */

export type CreateUserInput = {
  first_name?: unknown;
  last_name?: unknown;
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  job_title?: unknown;
  role?: unknown;
  location_ids?: unknown;
  locations?: unknown;
  hire_date?: unknown;
  is_active?: unknown;
  employee_notes?: unknown;
  password?: unknown;
  send_invitation?: unknown;
  [key: string]: unknown;
};

export async function createManagedUser(
  actor: UsersActor,
  input: CreateUserInput,
  origin: string,
  ip?: string | null,
): Promise<{ user: ManagedUser; invitationUrl?: string; invitationExpiresAt?: string; emailDelivery?: EmailDeliveryResult | null; emailStatus?: string }> {
  const firstName = text(input.first_name ?? input.firstName);
  const lastName = text(input.last_name ?? input.lastName);
  const email = text(input.email).toLowerCase();
  const phone = optionalText(input.phone);
  const jobTitle = optionalText(input.job_title ?? input.jobTitle);
  const role = text(input.role) || "user";
  const hireDate = optionalText(input.hire_date ?? input.hireDate);
  const employeeNotes = optionalText(input.employee_notes ?? input.employeeNotes);
  const name = text(input.name) || `${firstName} ${lastName}`.trim();
  const isActive = input.is_active === false || input.is_active === "false" ? false : true;
  const errors: Record<string, string> = {};

  if (!firstName && !name) errors.first_name = "Enter a first name.";
  if (!lastName && !name) errors.last_name = "Enter a last name.";
  if (!email) errors.email = "Enter an email address.";
  else if (!EMAIL_RE.test(email)) errors.email = "Enter a valid email address.";
  if (phone && phone.length > 40) errors.phone = "Phone must be 40 characters or fewer.";
  if (jobTitle && jobTitle.length > 120) errors.job_title = "Job title must be 120 characters or fewer.";
  if (employeeNotes && employeeNotes.length > 4000) errors.employee_notes = "Notes must be 4000 characters or fewer.";
  if (hireDate && !/^\d{4}-\d{2}-\d{2}$/.test(hireDate)) errors.hire_date = "Enter a valid hire date (YYYY-MM-DD).";
  if (role === "master_admin" && !isMasterAdminRole(actor.role)) {
    throw new ApiError(403, "Only a Master Administrator can create another Master Administrator.");
  }
  const roleRows = await query<{ id: string; key: string; is_system: boolean }>(
    "SELECT id, key, is_system FROM roles WHERE key = $1 LIMIT 1",
    [role],
  );
  if (!roleRows[0]) errors.role = "Select a valid role.";
  if (!isMasterAdminRole(actor.role) && ["master_admin", "admin"].includes(role)) {
    throw new ApiError(403, "You cannot assign that role.");
  }

  const rawLocationIds = Array.isArray(input.location_ids)
    ? input.location_ids
    : Array.isArray(input.locations)
      ? input.locations
      : typeof input.location_ids === "string"
        ? input.location_ids.split(",")
        : [];
  const locationIds = [...new Set(rawLocationIds.map((value) => text(value)).filter(Boolean))];
  for (const id of locationIds) {
    if (!isUuid(id)) errors.location_ids = "Select valid dealership locations.";
  }
  if (Object.keys(errors).length > 0) throw new ApiError(400, "Please correct the highlighted fields.", errors);

  const existing = await query<{ id: string }>("SELECT id FROM users WHERE lower(email) = $1 LIMIT 1", [email]);
  if (existing[0]) throw new ApiError(409, "An account with that email address already exists.");
  if (locationIds.length > 0) {
    const found = await query<{ id: string; is_dealership: boolean }>(
      "SELECT id, is_dealership FROM locations WHERE id = ANY($1::uuid[])",
      [locationIds],
    );
    if (found.length !== locationIds.length) errors.location_ids = "Select valid dealership locations.";
    if (found.some((row) => !row.is_dealership)) errors.location_ids = "Assign dealership locations only.";
    if (Object.keys(errors).length > 0) throw new ApiError(400, "Please correct the highlighted fields.", errors);
  }
  if (!isMasterAdminRole(actor.role) && locationIds.length > 0) {
    // A dealership administrator may only assign locations they can access.
    const { loadAccessContext } = await import("./access");
    const actorRows = await query<{ role_key: string | null }>("SELECT role_key FROM users WHERE id = $1", [actor.id]);
    const access = await loadAccessContext({ id: actor.id, role: actor.role, roleKey: actorRows[0]?.role_key ?? undefined });
    if (!access.allLocations && locationIds.some((id) => !access.locationIds.includes(id))) {
      throw new ApiError(403, "You can only assign dealership locations you have access to.");
    }
  }

  // Passwords are never set by administrators. The account receives a random
  // placeholder that cannot be used to sign in (bcrypt of random bytes), and
  // the employee sets their own password through the invitation link.
  // Custom roles are stored in roles.key. The users.role column only accepts
  // the six base keys, so accounts on a custom role store 'user' and receive
  // their permissions from the role_permissions rows joined by users.role_key.
  const roleKey = role;
  const columnRole = BASE_ROLE_KEYS.has(roleKey) ? roleKey : "user";
  const placeholder = await hashPassword(randomBytes(32).toString("hex"));
  const result = await withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO users
         (name, first_name, last_name, email, password_hash, role, role_key, is_active, phone, job_title,
          hire_date, employee_notes, must_accept_invite, invitation_sent_at, invited_by, all_locations)
       VALUES ($1,$2,$3,$4,$5,$6,$15,$7,$8,$9,$10,$11,$12, now(), $13, $14)
       RETURNING id`,
      [
        name,
        firstName || name.split(" ")[0] || "",
        lastName || null,
        email,
        placeholder,
        columnRole,
        isActive,
        phone,
        jobTitle,
        hireDate || null,
        employeeNotes,
        true,
        actor.id,
        isMasterAdminRole(actor.role) && input.all_locations === true,
        roleKey,
      ],
    );
    const userId = inserted.rows[0].id;
    for (const locationId of locationIds) {
      await client.query(
        "INSERT INTO user_locations (user_id, location_id, assigned_by, assigned_by_name) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
        [userId, locationId, actor.id, actor.name],
      );
    }
    const invitation = input.send_invitation === false ? null : await issueInvitation(client, userId, actor.id);
    if (!invitation) {
      await client.query("UPDATE users SET activated_at = COALESCE(activated_at, now()) WHERE id = $1", [userId]);
    }
    return { userId, invitation };
  });

  await logUserActivity({
    actorId: actor.id,
    actorName: actor.name,
    actorEmail: actor.email,
    affectedUserId: result.userId,
    affectedUserName: name,
    actionType: "user.created",
    description: `Added employee ${name} with role ${roleLabel(role)}.`,
    newValue: { name, email, role, locationIds, jobTitle, hireDate: hireDate || null, is_active: isActive },
    ip,
  });
  if (result.invitation) {
    await logUserActivity({
      actorId: actor.id,
      actorName: actor.name,
      actorEmail: actor.email,
      affectedUserId: result.userId,
      affectedUserName: name,
      actionType: "user.invitation_sent",
      description: `Invitation link created for ${email}.`,
      newValue: { email, expiresAt: result.invitation.expiresAt },
      ip,
    });
  }
  const { users } = await listManagedUsers();
  const user = users.find((item) => item.id === result.userId) as ManagedUser;
  const invitationUrl = result.invitation ? inviteUrlFor(origin, result.invitation.token) : undefined;
  let emailDelivery: EmailDeliveryResult | null = null;
  if (result.invitation && invitationUrl) {
    emailDelivery = await sendTemplateEmail({
      key: "employee_invitation",
      to: { email, name },
      origin,
      actorId: actor.id,
      userId: result.userId,
      data: employeeEmailData({
        recipientName: name,
        actionUrl: invitationUrl,
        expiresAt: result.invitation.expiresAt,
      }),
    }).catch(() => null);
  }
  return {
    user,
    invitationUrl,
    invitationExpiresAt: result.invitation?.expiresAt,
    emailDelivery,
    emailStatus: emailDelivery?.status,
  };
}

/* ------------------------------------------------------------------ edit user */

export async function updateManagedUser(
  actor: UsersActor,
  userId: string,
  input: Record<string, unknown>,
  ip?: string | null,
): Promise<ManagedUser> {
  if (!isUuid(userId)) throw new ApiError(404, "User not found.");
  const rows = await query<{
    id: string;
    name: string;
    email: string;
    role: string;
    role_key: string | null;
    is_active: boolean;
    first_name: string | null;
    last_name: string | null;
    phone: string | null;
    job_title: string | null;
    hire_date: string | null;
    employee_notes: string | null;
    all_locations: boolean;
  }>("SELECT * FROM users WHERE id = $1 LIMIT 1", [userId]);
  const target = rows[0];
  if (!target) throw new ApiError(404, "User not found.");
  const targetRoleKey = target.role_key || target.role;

  const fieldProvided = (key: string) => Object.prototype.hasOwnProperty.call(input, key);
  const roleChanging = fieldProvided("role") && text(input.role) !== targetRoleKey;
  const activeChanging = fieldProvided("is_active") && (input.is_active === false || input.is_active === "false" || input.is_active === true || input.is_active === "true");
  // Ordinary user management must never remove or reduce the Master Admin account.
  if (target.role === "master_admin" && (roleChanging || (activeChanging && !(input.is_active === true || input.is_active === "true")))) {
    throw new ApiError(403, "The Master Administrator account cannot be deactivated or have its role reduced.");
  }
  if (target.id === actor.id && roleChanging) {
    throw new ApiError(403, "You cannot change your own role.");
  }
  if (target.id === actor.id && activeChanging && !(input.is_active === true || input.is_active === "true")) {
    throw new ApiError(403, "You cannot deactivate your own account.");
  }
  if (!(await canActorManageTarget(actor, target))) {
    throw new ApiError(403, "You do not have permission to change this account.");
  }

  const first = fieldProvided("first_name") ? text(input.first_name) : text(target.first_name);
  const last = fieldProvided("last_name") ? text(input.last_name) : text(target.last_name);
  const name = fieldProvided("name") ? text(input.name) : fieldProvided("first_name") || fieldProvided("last_name") ? `${first} ${last}`.trim() : target.name;
  const phone = fieldProvided("phone") ? optionalText(input.phone) : target.phone;
  const jobTitle = fieldProvided("job_title") ? optionalText(input.job_title) : target.job_title;
  const hireDate = fieldProvided("hire_date") ? optionalText(input.hire_date) : target.hire_date;
  const notes = fieldProvided("employee_notes") ? optionalText(input.employee_notes) : target.employee_notes;
  const nextRole = fieldProvided("role") ? text(input.role) : targetRoleKey;
  const nextActive = fieldProvided("is_active") ? input.is_active === true || input.is_active === "true" : target.is_active;
  const nextAllLocations = fieldProvided("all_locations") ? input.all_locations === true : target.all_locations;
  const emailChanging = fieldProvided("email") && text(input.email).toLowerCase() !== target.email.toLowerCase();
  const nextEmail = fieldProvided("email") ? text(input.email).toLowerCase() : target.email;
  if (!name) throw new ApiError(400, "Name is required.", { name: "Name is required." });
  if (fieldProvided("email")) {
    if (!EMAIL_RE.test(nextEmail)) throw new ApiError(400, "Enter a valid email address.", { email: "Enter a valid email address." });
    if (emailChanging) {
      const duplicate = await query<{ id: string }>("SELECT id FROM users WHERE lower(email) = $1 AND id <> $2 LIMIT 1", [nextEmail, userId]);
      if (duplicate[0]) throw new ApiError(409, "An account with that email address already exists.", { email: "Email already in use." });
    }
  }
  if (hireDate && !/^\d{4}-\d{2}-\d{2}$/.test(hireDate)) throw new ApiError(400, "Enter a valid hire date (YYYY-MM-DD).", { hire_date: "Enter a valid hire date." });
  if (nextRole !== targetRoleKey) {
    const roleRows = await query<{ key: string }>("SELECT key FROM roles WHERE key = $1 LIMIT 1", [nextRole]);
    if (!roleRows[0]) throw new ApiError(400, "Select a valid role.", { role: "Select a valid role." });
    if (!isMasterAdminRole(actor.role) && ["master_admin", "admin"].includes(nextRole)) {
      throw new ApiError(403, "You cannot assign that role.");
    }
  }

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE users
          SET name = $2, first_name = $3, last_name = $4, phone = $5, job_title = $6, hire_date = $7,
              employee_notes = $8, role = $9, role_key = $12, is_active = $10, all_locations = $11, email = $13
        WHERE id = $1`,
      [userId, name, first || null, last || null, phone, jobTitle, hireDate || null, notes,
        isBaseRoleKey(nextRole) ? nextRole : "user", nextActive, isMasterAdminRole(nextRole) ? true : nextAllLocations, nextRole, nextEmail],
    );
    // Role or deactivation changes revoke existing sessions so they take effect immediately.
    if (nextRole !== targetRoleKey || nextActive !== target.is_active || emailChanging) {
      await client.query("UPDATE users SET session_version = session_version + 1 WHERE id = $1", [userId]);
    }
    if (nextActive && !target.is_active) {
      await client.query("UPDATE users SET activated_at = COALESCE(activated_at, now()) WHERE id = $1", [userId]);
    }
  });

  if (nextRole !== targetRoleKey) {
    await logUserActivity({
      actorId: actor.id, actorName: actor.name, actorEmail: actor.email,
      affectedUserId: userId, affectedUserName: name,
      actionType: "user.role_changed",
      description: `Role changed for ${name} from ${targetRoleKey} to ${nextRole}.`,
      previousValue: { role: targetRoleKey }, newValue: { role: nextRole }, ip,
    });
  }
  if (nextActive !== target.is_active) {
    await logUserActivity({
      actorId: actor.id, actorName: actor.name, actorEmail: actor.email,
      affectedUserId: userId, affectedUserName: name,
      actionType: nextActive ? "user.activated" : "user.deactivated",
      description: `${name} was ${nextActive ? "activated" : "deactivated"}.`,
      previousValue: { is_active: target.is_active }, newValue: { is_active: nextActive }, ip,
    });
  }
  const profileChanged =
    name !== target.name || phone !== target.phone || jobTitle !== target.job_title || hireDate !== target.hire_date ||
    notes !== target.employee_notes || nextAllLocations !== target.all_locations;
  if (profileChanged) {
    await logUserActivity({
      actorId: actor.id, actorName: actor.name, actorEmail: actor.email,
      affectedUserId: userId, affectedUserName: name,
      actionType: "user.updated",
      description: `Employee details updated for ${name}.`,
      previousValue: { name: target.name, phone: target.phone, job_title: target.job_title, hire_date: target.hire_date, all_locations: target.all_locations },
      newValue: { name, phone, job_title: jobTitle, hire_date: hireDate, all_locations: nextAllLocations },
      ip,
    });
  }

  if (emailChanging) {
    const changedAt = emailDateTime(new Date().toISOString());
    await logUserActivity({
      actorId: actor.id, actorName: actor.name, actorEmail: actor.email,
      affectedUserId: userId, affectedUserName: name,
      actionType: "user.email_changed",
      description: `Email address changed for ${name} from ${target.email} to ${nextEmail}.`,
      previousValue: { email: target.email }, newValue: { email: nextEmail }, ip,
    });
    for (const recipient of [target.email, nextEmail]) {
      await sendTemplateEmail({
        key: "email_address_changed",
        to: { email: recipient, name },
        origin: emailOrigin(),
        actorId: actor.id,
        userId,
        data: employeeEmailData({
          recipientName: name,
          actionUrl: `${emailOrigin()}/login`,
          details: [
            { label: "Previous email", value: target.email },
            { label: "New email", value: nextEmail },
            { label: "Changed on", value: changedAt },
          ],
          values: { previous_email: target.email, new_email: nextEmail, changed_at: changedAt },
        }),
      }).catch(() => null);
    }
  }

  if (nextActive !== target.is_active) {
    const changedAt = emailDateTime(new Date().toISOString());
    await sendTemplateEmail({
      key: nextActive ? "account_activated" : "account_deactivated",
      to: { email: nextEmail, name },
      actorId: actor.id,
      userId,
      data: employeeEmailData({
        recipientName: name,
        actionUrl: nextActive ? `${emailOrigin()}/login` : null,
        details: nextActive
          ? [{ label: "Activation date", value: changedAt }]
          : [{ label: "Deactivation date", value: changedAt }],
        values: nextActive ? { activated_at: changedAt } : { deactivated_at: changedAt },
      }),
    }).catch(() => null);
  }

  const { users } = await listManagedUsers();
  return users.find((item) => item.id === userId) as ManagedUser;
}

/* ------------------------------------------------------------------ locations */

export async function setUserLocations(
  actor: UsersActor,
  userId: string,
  locationIdsInput: unknown,
  allLocationsInput: unknown,
  ip?: string | null,
): Promise<ManagedUser> {
  if (!isUuid(userId)) throw new ApiError(404, "User not found.");
  const targetRows = await query<{ id: string; name: string; role: string; all_locations: boolean }>(
    "SELECT id, name, role, all_locations FROM users WHERE id = $1 LIMIT 1",
    [userId],
  );
  const target = targetRows[0];
  if (!target) throw new ApiError(404, "User not found.");
  if (isMasterAdminRole(target.role) && allLocationsInput === false) {
    throw new ApiError(409, "Master Administrators always have access to all locations.");
  }
  if (!isMasterAdminRole(actor.role) && allLocationsInput === true) {
    throw new ApiError(403, "Only a Master Administrator can grant all-locations access.");
  }
  if (!(await canActorManageTarget(actor, target))) throw new ApiError(403, "You cannot change this account.");
  const raw = Array.isArray(locationIdsInput) ? locationIdsInput : typeof locationIdsInput === "string" ? locationIdsInput.split(",") : [];
  const locationIds = [...new Set(raw.map((value) => text(value)).filter(Boolean))];
  for (const id of locationIds) {
    if (!isUuid(id)) throw new ApiError(400, "Select valid dealership locations.");
  }
  const allLocations = allLocationsInput === true || isMasterAdminRole(target.role);
  if (locationIds.length > 0) {
    const found = await query<{ id: string; is_dealership: boolean }>(
      "SELECT id, is_dealership FROM locations WHERE id = ANY($1::uuid[])",
      [locationIds],
    );
    if (found.length !== locationIds.length) throw new ApiError(400, "Select valid dealership locations.");
    if (found.some((row) => !row.is_dealership)) throw new ApiError(400, "Assign dealership locations only.");
  }
  const previous = await query<{ location_id: string; name: string }>(
    `SELECT ul.location_id, l.name FROM user_locations ul JOIN locations l ON l.id = ul.location_id WHERE ul.user_id = $1`,
    [userId],
  );
  if (!isMasterAdminRole(actor.role) && !allLocations) {
    // A dealership administrator can only assign locations they themselves can access.
    const { loadAccessContext } = await import("./access");
    const actorRows = await query<{ role_key: string | null }>("SELECT role_key FROM users WHERE id = $1", [actor.id]);
    const access = await loadAccessContext({ id: actor.id, role: actor.role, roleKey: actorRows[0]?.role_key ?? undefined });
    if (!access.allLocations && locationIds.some((id) => !access.locationIds.includes(id))) {
      throw new ApiError(403, "You can only assign dealership locations you have access to.");
    }
  }
  await withTransaction(async (client) => {
    await client.query("DELETE FROM user_locations WHERE user_id = $1", [userId]);
    for (const locationId of locationIds) {
      await client.query(
        "INSERT INTO user_locations (user_id, location_id, assigned_by, assigned_by_name) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
        [userId, locationId, actor.id, actor.name],
      );
    }
    await client.query("UPDATE users SET all_locations = $2 WHERE id = $1", [userId, allLocations]);
  });
  await logUserActivity({
    actorId: actor.id, actorName: actor.name, actorEmail: actor.email,
    affectedUserId: userId, affectedUserName: target.name,
    actionType: "user.locations_changed",
    description: `Dealership location access changed for ${target.name}.`,
    previousValue: { all_locations: target.all_locations, locations: previous.map((row) => row.name) },
    newValue: { all_locations: allLocations, location_ids: locationIds },
    ip,
  });
  const { users } = await listManagedUsers();
  return users.find((item) => item.id === userId) as ManagedUser;
}

/* ------------------------------------------------------------------ invitations & recovery */

export async function resendInvitation(
  actor: UsersActor,
  userId: string,
  origin: string,
  ip?: string | null,
): Promise<{ url: string; expiresAt: string; emailDelivery: EmailDeliveryResult; emailStatus: string }> {
  if (!isUuid(userId)) throw new ApiError(404, "User not found.");
  const rows = await query<{ id: string; name: string; email: string; role: string; is_active: boolean }>(
    "SELECT id, name, email, role, is_active FROM users WHERE id = $1 LIMIT 1",
    [userId],
  );
  const target = rows[0];
  if (!target) throw new ApiError(404, "User not found.");
  if (!target.is_active) throw new ApiError(400, "This user is deactivated.");
  if (!(await canActorManageTarget(actor, target))) throw new ApiError(403, "You cannot manage this account.");

  const invitation = await withTransaction(async (client) => {
    const issued = await issueInvitation(client, userId, actor.id);
    await client.query(
      "UPDATE users SET invitation_sent_at = now(), invited_by = $2, must_accept_invite = true, invitation_revoked_at = NULL WHERE id = $1",
      [userId, actor.id],
    );
    return issued;
  });
  await logUserActivity({
    actorId: actor.id, actorName: actor.name, actorEmail: actor.email,
    affectedUserId: userId, affectedUserName: target.name,
    actionType: "user.invitation_resent",
    description: `Invitation resent to ${target.email}.`,
    newValue: { email: target.email, expiresAt: invitation.expiresAt },
    ip,
  });
  const url = inviteUrlFor(origin, invitation.token);
  const emailDelivery = await sendTemplateEmail({
    key: "employee_invitation",
    to: { email: target.email, name: target.name },
    origin,
    actorId: actor.id,
    userId,
    data: employeeEmailData({
      recipientName: target.name,
      actionUrl: url,
      expiresAt: invitation.expiresAt,
    }),
  }).catch(() => ({ ok: false, status: "failed" as const, error: "Email delivery failed." }));
  return { url, expiresAt: invitation.expiresAt, emailDelivery, emailStatus: emailDelivery.status };
}

export async function createRecoveryLink(
  actor: UsersActor,
  userId: string,
  origin: string,
  ip?: string | null,
): Promise<{ url: string; expiresAt: string; emailDelivery: EmailDeliveryResult; emailStatus: string }> {
  if (!isUuid(userId)) throw new ApiError(404, "User not found.");
  const rows = await query<{ id: string; name: string; email: string; role: string; is_active: boolean }>(
    "SELECT id, name, email, role, is_active FROM users WHERE id = $1 LIMIT 1",
    [userId],
  );
  const target = rows[0];
  if (!target) throw new ApiError(404, "User not found.");
  if (!target.is_active) throw new ApiError(400, "This user is deactivated.");
  if (!(await canActorManageTarget(actor, target))) throw new ApiError(403, "You cannot generate a recovery link for this account.");
  const result = await withTransaction(async (client) =>
    issueInvitation(client, userId, actor.id, expiryHours("RECOVERY_EXPIRES_HOURS", 1)),
  );
  await logUserActivity({
    actorId: actor.id, actorName: actor.name, actorEmail: actor.email,
    affectedUserId: userId, affectedUserName: target.name,
    actionType: "user.password_recovery_initiated",
    description: `Password recovery link created for ${target.email}.`,
    newValue: { email: target.email, expiresAt: result.expiresAt },
    ip,
  });
  const url = inviteUrlFor(origin, result.token);
  const emailDelivery = await sendTemplateEmail({
    key: "password_reset",
    to: { email: target.email, name: target.name },
    origin,
    actorId: actor.id,
    userId,
    data: employeeEmailData({
      recipientName: target.name,
      actionUrl: url,
      expiresAt: result.expiresAt,
    }),
  }).catch(() => ({ ok: false, status: "failed" as const, error: "Email delivery failed." }));
  return { url, expiresAt: result.expiresAt, emailDelivery, emailStatus: emailDelivery.status };
}

/** Revokes every unused invitation or recovery link for one employee. */
export async function revokeInvitationLinks(
  actor: UsersActor,
  userId: string,
  ip?: string | null,
): Promise<{ revoked: boolean; revokedCount: number }> {
  if (!isUuid(userId)) throw new ApiError(404, "User not found.");
  const rows = await query<{ id: string; name: string; email: string; role: string }>(
    "SELECT id, name, email, role FROM users WHERE id = $1 LIMIT 1",
    [userId],
  );
  const target = rows[0];
  if (!target) throw new ApiError(404, "User not found.");
  if (!(await canActorManageTarget(actor, target))) throw new ApiError(403, "You cannot manage this account.");
  const result = await withTransaction(async (client) => {
    const updated = await client.query<{ id: string }>(
      "UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL RETURNING id",
      [userId],
    );
    await client.query("UPDATE users SET invitation_revoked_at = now() WHERE id = $1", [userId]);
    return updated.rows;
  });
  await logUserActivity({
    actorId: actor.id, actorName: actor.name, actorEmail: actor.email,
    affectedUserId: userId, affectedUserName: target.name,
    actionType: "user.invitation_revoked",
    description: `Unused invitation or recovery links revoked for ${target.email}.`,
    newValue: { revokedCount: result.length },
    ip,
  });
  return { revoked: result.length > 0, revokedCount: result.length };
}

/** Completes an invitation or recovery: the user chooses their own password. */
export async function acceptInvitation(token: string, password: string): Promise<{ userId: string }> {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new ApiError(400, "This link is invalid or has already been used.");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const passwordHash = await hashPassword(password);
  const userId = await withTransaction(async (client) => {
    const rows = await client.query<{ id: string; user_id: string; expires_at: string; used_at: string | null }>(
      "SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = $1 FOR UPDATE LIMIT 1",
      [tokenHash],
    );
    const record = rows.rows[0];
    if (!record || record.used_at) throw new ApiError(400, "This link is invalid or has already been used.");
    if (new Date(record.expires_at).getTime() < Date.now()) throw new ApiError(400, "This link has expired. Ask an administrator for a new one.");
    const consumed = await client.query<{ id: string }>(
      "UPDATE password_reset_tokens SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id",
      [record.id],
    );
    if (!consumed.rows[0]) throw new ApiError(400, "This link is invalid or has already been used.");
    await client.query(
      `UPDATE users
          SET password_hash = $2, must_accept_invite = false,
              invitation_accepted_at = COALESCE(invitation_accepted_at, now()),
              activated_at = COALESCE(activated_at, now()),
              invitation_revoked_at = NULL,
              session_version = session_version + 1
        WHERE id = $1`,
      [record.user_id, passwordHash],
    );
    await client.query("UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL AND id <> $2", [record.user_id, record.id]);
    return record.user_id;
  });
  await logUserActivity({
    affectedUserId: userId,
    actionType: "user.credentials_established",
    description: "Employee set their own password through an invitation or recovery link.",
  });
  const account = await query<{ name: string; email: string }>("SELECT name, email FROM users WHERE id = $1 LIMIT 1", [userId]);
  if (account[0]) {
    const changedAt = emailDateTime(new Date().toISOString());
    await sendTemplateEmail({
      key: "account_activated",
      to: { email: account[0].email, name: account[0].name },
      userId,
      data: employeeEmailData({
        recipientName: account[0].name,
        actionUrl: `${emailOrigin()}/login`,
        details: [{ label: "Activation date", value: changedAt }],
        values: { activated_at: changedAt },
      }),
    }).catch(() => null);
  }
  return { userId };
}
