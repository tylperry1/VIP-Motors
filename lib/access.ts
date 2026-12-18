import type { SessionUser } from "./auth";
import { query } from "./db";
import { ApiError } from "./api";
import { canAccessTitleCompensationRole, isMasterAdminRole } from "./roles";
import { IMPLICIT_SELF_PERMISSIONS } from "./permissions";

/**
 * Effective permissions and dealership location access for a signed-in user.
 * The server loads this from the database for every request; nothing supplied
 * by the browser is trusted.
 */
export type AccessContext = {
  userId: string;
  role: string;
  roleKey: string;
  master: boolean;
  permissions: Set<string>;
  /** True when the user may work across all dealership locations. */
  allLocations: boolean;
  /** Dealership location ids this user may access. Ignored when allLocations is true. */
  locationIds: string[];
};

export function systemRoleKey(role: string): string {
  return role;
}

export async function loadAccessContext(user: { id: string; role: string; roleKey?: string }): Promise<AccessContext> {
  const master = isMasterAdminRole(user.role);
  // Custom roles are stored in users.role_key; the base key in users.role is a fallback.
  const effectiveRole = user.roleKey || user.role;
  const rows = await query<{ module: string; action: string }>(
    `SELECT p.module, p.action
       FROM role_permissions rp
       JOIN roles r ON r.id = rp.role_id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE r.key = $1`,
    [effectiveRole],
  );
  const permissions = new Set<string>();
  if (master) {
    permissions.add("*");
  }
  for (const row of rows) {
    permissions.add(`${row.module}:${row.action}`);
  }
  // Every signed-in employee can always use their own time clock, timesheets,
  // weekly summaries, earnings and payments. These are self-scoped only:
  // other employees' records still require explicit view-all or manage grants.
  for (const key of IMPLICIT_SELF_PERMISSIONS) permissions.add(key);
  const userRows = await query<{ all_locations: boolean }>(
    "SELECT all_locations FROM users WHERE id = $1 LIMIT 1",
    [user.id],
  );
  const allLocations = master || Boolean(userRows[0]?.all_locations);
  let locationIds: string[] = [];
  if (!allLocations) {
    const locationRows = await query<{ location_id: string }>(
      "SELECT location_id FROM user_locations WHERE user_id = $1",
      [user.id],
    );
    locationIds = locationRows.map((row) => row.location_id);
  }
  return { userId: user.id, role: user.role, roleKey: effectiveRole, master, permissions, allLocations, locationIds };
}

/** True when the context holds the exact permission. */
export function accessHas(access: AccessContext, permission: string): boolean {
  return access.permissions.has("*") || access.permissions.has(permission);
}

/** True when the context holds any of the listed permissions. */
export function accessHasAny(access: AccessContext, permissions: string[]): boolean {
  return permissions.some((permission) => accessHas(access, permission));
}

export function assertAccess(access: AccessContext, permission: string, message = "You do not have permission to do this."): void {
  if (!accessHas(access, permission)) {
    throw new ApiError(403, message);
  }
}

/**
 * Permission check for an API route. Master Administrator always passes.
 * Throws 401 when signed out and 403 when the permission is missing.
 */
export async function requireAccess(
  permission: string,
  message = "You do not have permission to do this.",
): Promise<{ user: SessionUser; access: AccessContext }> {
  const { requireUser } = await import("./auth");
  const user = await requireUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, permission)) {
    throw new ApiError(403, message);
  }
  return { user, access };
}

export async function requireAccessAny(permissions: string[]): Promise<{ user: SessionUser; access: AccessContext }> {
  const { requireUser } = await import("./auth");
  const user = await requireUser();
  const access = await loadAccessContext(user);
  if (!accessHasAny(access, permissions)) {
    throw new ApiError(403, "You do not have permission to do this.");
  }
  return { user, access };
}

export function canViewAllEarnings(access: AccessContext, module: "earnings" | "payments"): boolean {
  return accessHas(access, `${module}:${VIEW_ALL}`) || accessHas(access, `${module}:manage`);
}

/**
 * Title-processing compensation (per-title earnings, rates and review tools)
 * is available only to Master Admin and Title Processors. Other roles keep
 * hourly earnings through the normal permission system.
 */
export function canViewTitleCompensation(access: AccessContext): boolean {
  return access.master || canAccessTitleCompensationRole(access.role) || canAccessTitleCompensationRole(access.roleKey);
}

const VIEW_ALL = "view_all";

export { VIEW_ALL };
