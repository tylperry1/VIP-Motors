/** Role helpers shared by server and client code (no database imports). */

export type UserRole = "master_admin" | "admin" | "manager" | "title_processor" | "sales_office" | "user";

export const USER_ROLES: { value: UserRole; label: string; description: string }[] = [
  {
    value: "master_admin",
    label: "Master Administrator",
    description: "Full platform access, all locations, users, roles, permissions and compensation.",
  },
  {
    value: "admin",
    label: "Dealership Administrator",
    description: "Manages assigned dealership locations, employees and operational records.",
  },
  {
    value: "manager",
    label: "Manager",
    description: "Operational access to assigned locations. Approves time entries when permitted.",
  },
  {
    value: "title_processor",
    label: "Title Processor",
    description: "Vehicles, titles, BMV Document Center and customer title transfers.",
  },
  {
    value: "sales_office",
    label: "Sales / Office",
    description: "Customer records, assigned vehicles and limited title visibility.",
  },
  {
    value: "user",
    label: "Employee",
    description: "Own dashboard, time clock, timesheets, weekly summaries and earnings.",
  },
];

export const USER_ROLE_VALUES = USER_ROLES.map((role) => role.value);

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && (USER_ROLE_VALUES as string[]).includes(value);
}

export function isAdminRole(role: string): boolean {
  return role === "admin" || role === "master_admin";
}

export function isMasterAdminRole(role: string): boolean {
  return role === "master_admin";
}

export function roleLabel(role: string): string {
  return USER_ROLES.find((entry) => entry.value === role)?.label ?? role;
}

/**
 * Title-based compensation (title pay rates, per-title earnings, title pay
 * history, calculations and allocations) is restricted to Master
 * Administrator and Title Processor. This role check is independent of
 * general payroll permissions such as earnings:view_all or payments:view_all.
 */
export function canAccessTitleCompensation(role: string | null | undefined): boolean {
  return role === "master_admin" || role === "title_processor";
}

/** Only a Master Administrator may configure or correct title pay rates. */
export function canManageTitleCompensation(role: string | null | undefined): boolean {
  return role === "master_admin";
}

/** Title compensation visibility for a specific viewed employee's records. */
export function canViewTitleCompensationFor(
  viewerRole: string | null | undefined,
  viewerId: string,
  targetUserId: string | null | undefined,
): boolean {
  if (viewerRole === "master_admin") return true;
  if (viewerRole === "title_processor") return !targetUserId || targetUserId === viewerId;
  return false;
}

/** Managers and administrators may confirm a separate transaction for a VIN. */
export function canOverrideDuplicate(role: string): boolean {
  return role === "manager" || isAdminRole(role);
}

/** Managers and administrators may correct timesheets and delete expenses. */
export function canSupervise(role: string): boolean {
  return role === "manager" || isAdminRole(role);
}

/** Title-processing compensation is restricted to Master Admin and Title Processors. */
export function canAccessTitleCompensationRole(role: string | null | undefined): boolean {
  return role === "master_admin" || role === "title_processor";
}

/** True when `actor` may create or change an account holding `target`. */
export function canManageRole(actor: string, target: string): boolean {
  if (isMasterAdminRole(actor)) return true;
  if (isAdminRole(actor)) return !isMasterAdminRole(target) && !isAdminRole(target);
  return false;
}
