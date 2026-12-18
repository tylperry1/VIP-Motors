import { ApiError } from "./api";
import { accessHas, loadAccessContext, type AccessContext } from "./access";
import { requireUser, type SessionUser } from "./auth";

/**
 * System Health is restricted to Master Admin or a role explicitly granted
 * administration:manage. Default administration:view is not enough.
 */
export async function requireHealthAccess(mode: "view" | "manage" = "view"): Promise<{ user: SessionUser; access: AccessContext }> {
  const user = await requireUser();
  const access = await loadAccessContext(user);
  const allowed = access.master || accessHas(access, "administration:manage");
  if (!allowed) {
    throw new ApiError(403, "System Health is restricted to Master Admin or explicitly authorized administrators.");
  }
  void mode;
  return { user, access };
}

export function canViewEmailTemplates(access: AccessContext): boolean {
  return access.master || accessHas(access, "administration:manage");
}

export function canSendProviderTest(access: AccessContext): boolean {
  return access.master || accessHas(access, "administration:manage");
}
