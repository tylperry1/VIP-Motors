import type { Metadata } from "next";
import { SecurityPanel, type SecurityStatus } from "@/components/security/SecurityPanel";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { roleLabel } from "@/lib/roles";
import { graceDeadline, getSecuritySettings, isEnrollmentOverdue, isTwoFactorRequired } from "@/lib/security-policy";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Account Security" };

type SearchParams = Promise<{ enforced?: string }>;

export default async function AccountSecurityPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;

  const [rows, codeCount, settings] = await Promise.all([
    query<{ two_factor_enabled_at: string | null }>(
      "SELECT two_factor_enabled_at FROM users WHERE id = $1 LIMIT 1",
      [user.id],
    ),
    query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM user_recovery_codes WHERE user_id = $1 AND used_at IS NULL",
      [user.id],
    ),
    getSecuritySettings(),
  ]);

  const enabledAt = rows[0]?.two_factor_enabled_at ?? null;
  const required = isTwoFactorRequired(user.role, settings);

  const initial: SecurityStatus = {
    enabled: Boolean(enabledAt),
    enrolledAt: enabledAt ? new Date(enabledAt).toISOString() : null,
    remainingRecoveryCodes: codeCount[0]?.count ?? 0,
    required,
    overdue: required && isEnrollmentOverdue(user.role, settings),
    graceDeadline: required ? graceDeadline(settings) : null,
    policy: {
      enforcePlatform: settings.enforce_platform,
      requiresRole: required,
      gracePeriodDays: settings.grace_period_days,
    },
  };

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Account Security</h1>
      <p className="mt-1 text-sm text-slate-500">
        {user.name} · {roleLabel(user.role)} · {user.email}
      </p>
      <div className="mt-6">
        <SecurityPanel initial={initial} enforced={params.enforced === "1"} />
      </div>
    </div>
  );
}
