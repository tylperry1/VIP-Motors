import { query } from "./db";
import { isAdminRole, isMasterAdminRole, type UserRole } from "./roles";

export type SecuritySettings = {
  enforce_platform: boolean;
  require_master_admin: boolean;
  require_admin: boolean;
  require_manager: boolean;
  require_user: boolean;
  grace_period_days: number;
  enforcement_started_at: string;
  updated_at: string;
};

export async function getSecuritySettings(): Promise<SecuritySettings> {
  const rows = await query<SecuritySettings>(
    `SELECT enforce_platform, require_master_admin, require_admin, require_manager, require_user,
            grace_period_days, enforcement_started_at, updated_at
     FROM security_settings WHERE id = true LIMIT 1`,
  );
  if (rows[0]) return rows[0];

  await query("INSERT INTO security_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING");
  return {
    enforce_platform: false,
    require_master_admin: true,
    require_admin: false,
    require_manager: false,
    require_user: false,
    grace_period_days: 14,
    enforcement_started_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export function roleRequiresTwoFactor(role: UserRole | string, settings: SecuritySettings): boolean {
  if (isMasterAdminRole(role)) return settings.require_master_admin;
  if (isAdminRole(role)) return settings.require_admin;
  if (role === "manager") return settings.require_manager;
  return settings.require_user;
}

/** 2FA applies to this user right now (enforced by policy for their role). */
export function isTwoFactorRequired(role: UserRole | string, settings: SecuritySettings): boolean {
  return settings.enforce_platform && roleRequiresTwoFactor(role, settings);
}

/** True once the grace period has passed, so enrollment blocks normal use. */
export function isEnrollmentOverdue(role: UserRole | string, settings: SecuritySettings): boolean {
  if (!isTwoFactorRequired(role, settings)) return false;
  const started = new Date(settings.enforcement_started_at).getTime();
  const deadline = started + settings.grace_period_days * 24 * 60 * 60 * 1000;
  return Date.now() > deadline;
}

export function graceDeadline(settings: SecuritySettings): string {
  const started = new Date(settings.enforcement_started_at).getTime();
  return new Date(started + settings.grace_period_days * 24 * 60 * 60 * 1000).toISOString();
}
