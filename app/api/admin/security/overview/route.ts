import { apiHandler } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { query } from "@/lib/db";
import {
  getSecuritySettings,
  graceDeadline,
  isEnrollmentOverdue,
  roleRequiresTwoFactor,
} from "@/lib/security-policy";

export const runtime = "nodejs";

type UserRow = {
  id: string;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  two_factor_enabled_at: string | null;
  remaining_recovery_codes: number;
  created_at: string;
};

export async function GET() {
  return apiHandler(async () => {
    await requireMasterAdmin();

    const [settings, users, failures, audit] = await Promise.all([
      getSecuritySettings(),
      query<UserRow>(
        `SELECT u.id, u.name, u.email, u.role, u.is_active, u.two_factor_enabled_at, u.created_at,
                (SELECT COUNT(*)::int FROM user_recovery_codes r
                  WHERE r.user_id = u.id AND r.used_at IS NULL) AS remaining_recovery_codes
         FROM users u
         ORDER BY (u.two_factor_enabled_at IS NULL) DESC, u.created_at ASC`,
      ),
      query<{ window: string; count: number }>(
        `SELECT '24h' AS "window", COUNT(*)::int AS count FROM auth_attempts
           WHERE outcome IN ('failure', 'locked') AND created_at > now() - interval '24 hours'
         UNION ALL
         SELECT '7d', COUNT(*)::int FROM auth_attempts
           WHERE outcome IN ('failure', 'locked') AND created_at > now() - interval '7 days'`,
      ),
      query(
        `SELECT id, event_type, actor_email, target_email, details, ip, created_at
         FROM audit_log ORDER BY created_at DESC LIMIT 50`,
      ),
    ]);

    const recentAttempts = await query(
      `SELECT id, email, outcome, stage, reason, ip, created_at
       FROM auth_attempts WHERE outcome IN ('failure', 'locked')
       ORDER BY created_at DESC LIMIT 20`,
    );

    const enrolled = users.filter((user) => user.two_factor_enabled_at).length;
    const requiredNotEnrolled = users.filter(
      (user) => !user.two_factor_enabled_at && roleRequiresTwoFactor(user.role, settings),
    ).length;

    return Response.json({
      settings,
      graceDeadline: graceDeadline(settings),
      users: users.map((user) => ({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        isActive: user.is_active,
        twoFactorEnabled: Boolean(user.two_factor_enabled_at),
        enrolledAt: user.two_factor_enabled_at,
        remainingRecoveryCodes: user.remaining_recovery_codes,
        requiredByPolicy: roleRequiresTwoFactor(user.role, settings),
        overdue: !user.two_factor_enabled_at && isEnrollmentOverdue(user.role, settings),
        createdAt: user.created_at,
      })),
      counts: {
        totalUsers: users.length,
        activeUsers: users.filter((user) => user.is_active).length,
        enrolled,
        requiredNotEnrolled,
        failures24h: failures.find((entry) => entry.window === "24h")?.count ?? 0,
        failures7d: failures.find((entry) => entry.window === "7d")?.count ?? 0,
      },
      audit,
      failedAttempts: recentAttempts,
    });
  });
}
