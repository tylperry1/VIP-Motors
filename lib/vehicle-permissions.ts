import { isAdminRole, isMasterAdminRole, type UserRole } from "./roles";

/** Client-safe vehicle lifecycle permissions. Server routes still enforce these. */
export function canArchiveVehicleRecord(role: string | null | undefined): boolean {
  return role === "manager" || isAdminRole(role ?? "");
}

export function canMergeVehicleRecords(role: string | null | undefined): boolean {
  return role === "manager" || isAdminRole(role ?? "");
}

export function canRestoreVehicleRecord(role: string | null | undefined): boolean {
  // Managers, Dealership Administrators and Master Administrators may restore.
  return role === "manager" || isAdminRole(role ?? "");
}

export function canPermanentlyDeleteVehicleRecord(role: string | null | undefined): boolean {
  return isMasterAdminRole(role ?? "");
}

export function canReviewVehicleMergeHistory(role: string | null | undefined): boolean {
  return isMasterAdminRole(role ?? "");
}

export function canCreateDuplicateVinException(role: UserRole | string | null | undefined): boolean {
  return role === "manager" || isAdminRole(role ?? "");
}

export function canRequestDuplicateReview(role: string | null | undefined): boolean {
  return Boolean(role);
}
