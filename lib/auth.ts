import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { query } from "./db";
import { ApiError } from "./api";

const COOKIE_NAME = "vip_session";
const SESSION_TTL_SECONDS = 60 * 60 * 8;

import { isAdminRole, isMasterAdminRole, type UserRole } from "./roles";
import { accessHas, loadAccessContext, type AccessContext } from "./access";

export type { UserRole };
export { isAdminRole, isMasterAdminRole };

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  /** Assigned role key from the roles table (may be a custom role). */
  roleKey: string;
  twoFactorEnabled: boolean;
};

type UserRow = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  role_key: string | null;
  is_active: boolean;
  two_factor_enabled_at: string | null;
  session_version: number;
};

function signingKey(): Uint8Array {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("AUTH_SECRET must be set to at least 32 characters.");
  }
  return new TextEncoder().encode(secret);
}

export async function createSession(userId: string): Promise<void> {
  const versionRows = await query<{ session_version: number }>(
    "SELECT session_version FROM users WHERE id = $1 LIMIT 1",
    [userId],
  );
  const sessionVersion = Number(versionRows[0]?.session_version ?? 0);
  const token = await new SignJWT({ sub: userId, ver: sessionVersion })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(signingKey());

  const store = await cookies();
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  store.set(COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

/** Verifies the signed cookie and re-reads the user so role/deactivation changes apply immediately. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;

  let userId: string | undefined;
  let tokenVersion = -1;
  try {
    const { payload } = await jwtVerify(token, signingKey(), { algorithms: ["HS256"] });
    userId = typeof payload.sub === "string" ? payload.sub : undefined;
    tokenVersion = typeof payload.ver === "number" ? payload.ver : -1;
  } catch {
    return null;
  }
  if (!userId) return null;

  const rows = await query<UserRow>(
    "SELECT id, name, email, role, role_key, is_active, two_factor_enabled_at, session_version FROM users WHERE id = $1 LIMIT 1",
    [userId],
  );
  const user = rows[0];
  if (!user || !user.is_active) return null;
  if (Number(user.session_version ?? 0) !== tokenVersion) return null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    roleKey: user.role_key || user.role,
    twoFactorEnabled: Boolean(user.two_factor_enabled_at),
  };
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new ApiError(401, "You must be signed in.");
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (isMasterAdminRole(user.role)) return user;
  const access = await loadAccessContext(user);
  if (!accessHas(access, "administration:manage") && !accessHas(access, "users:manage")) {
    throw new ApiError(403, "Administrator access is required.");
  }
  return user;
}

/** Requires a specific permission from the user's role. */
export async function requirePermission(permission: string, message?: string): Promise<SessionUser> {
  const user = await requireUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, permission)) {
    throw new ApiError(403, message ?? "You do not have permission to do this.");
  }
  return user;
}

export async function getAccess(): Promise<{ user: SessionUser; access: AccessContext }> {
  const user = await requireUser();
  return { user, access: await loadAccessContext(user) };
}

export async function requireMasterAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!isMasterAdminRole(user.role)) throw new ApiError(403, "Master Admin access is required.");
  return user;
}

/** Page-level guard: unauthenticated visitors are redirected to the login screen. */
export async function requirePageUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export async function requirePageAdmin(): Promise<SessionUser> {
  const user = await requirePageUser();
  if (isMasterAdminRole(user.role)) return user;
  const access = await loadAccessContext(user);
  if (!accessHas(access, "administration:manage") && !accessHas(access, "users:manage")) redirect("/dashboard");
  return user;
}

/** Page-level guard for a permission. Redirects when the permission is missing. */
export async function requirePagePermission(permission: string): Promise<SessionUser> {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, permission)) redirect("/dashboard");
  return user;
}

export async function requirePageMasterAdmin(): Promise<SessionUser> {
  const user = await requirePageUser();
  if (!isMasterAdminRole(user.role)) redirect("/vehicles");
  return user;
}
