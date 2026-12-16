/** Role helpers shared by server and client code (no database imports). */

export type UserRole = "master_admin" | "admin" | "manager" | "user";

export const USER_ROLES: { value: UserRole; label: string; description: string }[] = [
  {
    value: "master_admin",
    label: "Master Admin",
    description: "Owns the platform: billing-level settings, security policy and audit trail.",
  },
  { value: "admin", label: "Administrator", description: "Manages users, resources and dealership settings." },
  { value: "manager", label: "Dealership Manager", description: "Runs title work and can review the team's records." },
  { value: "user", label: "Staff", description: "Works vehicles, documents and checklists." },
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

/** Managers and administrators may confirm a separate transaction for a VIN. */
export function canOverrideDuplicate(role: string): boolean {
  return role === "manager" || isAdminRole(role);
}

/** Managers and administrators may correct timesheets and delete expenses. */
export function canSupervise(role: string): boolean {
  return role === "manager" || isAdminRole(role);
}

/** True when `actor` may create or change an account holding `target`. */
export function canManageRole(actor: string, target: string): boolean {
  if (isMasterAdminRole(actor)) return true;
  if (isAdminRole(actor)) return !isMasterAdminRole(target) && !isAdminRole(target);
  return false;
}
