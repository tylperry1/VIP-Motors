import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireMasterAdmin } from "@/lib/auth";
import { clientIp, recordAuditEvent } from "@/lib/audit";
import { query } from "@/lib/db";
import { getSecuritySettings } from "@/lib/security-policy";

export const runtime = "nodejs";

const FLAGS = [
  "enforce_platform",
  "require_master_admin",
  "require_admin",
  "require_manager",
  "require_user",
] as const;

type Flag = (typeof FLAGS)[number];

export async function PATCH(request: Request) {
  return apiHandler(async () => {
    const actor = await requireMasterAdmin();
    const body = await readJson(request);
    const before = await getSecuritySettings();

    const next = {
      enforce_platform: before.enforce_platform,
      require_master_admin: before.require_master_admin,
      require_admin: before.require_admin,
      require_manager: before.require_manager,
      require_user: before.require_user,
      grace_period_days: before.grace_period_days,
    } satisfies Record<Flag | "grace_period_days", boolean | number> & Record<string, unknown>;

    for (const flag of FLAGS) {
      if (!(flag in body)) continue;
      if (typeof body[flag] !== "boolean") throw new ApiError(400, `${flag} must be true or false.`);
      next[flag] = body[flag] as boolean;
    }

    if ("grace_period_days" in body) {
      const days = body.grace_period_days;
      if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > 365) {
        throw new ApiError(400, "The grace period must be a whole number of days between 0 and 365.");
      }
      next.grace_period_days = days;
    }

    // A Master Admin cannot drop the requirement they are not yet compliant with.
    if (before.require_master_admin && !next.require_master_admin && !actor.twoFactorEnabled) {
      throw new ApiError(
        403,
        "Enable two-factor authentication on your own account before removing the Master Admin requirement.",
      );
    }

    // Turning enforcement on (re)starts the grace window; changing the length keeps it.
    const startedAt =
      !before.enforce_platform && next.enforce_platform ? new Date() : new Date(before.enforcement_started_at);

    const updated = await query<{ updated_at: string }>(
      `UPDATE security_settings
       SET enforce_platform = $1, require_master_admin = $2, require_admin = $3,
           require_manager = $4, require_user = $5, grace_period_days = $6,
           enforcement_started_at = $7, updated_by = $8, updated_at = now()
       WHERE id = true
       RETURNING updated_at`,
      [
        next.enforce_platform,
        next.require_master_admin,
        next.require_admin,
        next.require_manager,
        next.require_user,
        next.grace_period_days,
        startedAt.toISOString(),
        actor.id,
      ],
    );

    await recordAuditEvent({
      event_type: "security.policy_updated",
      actorId: actor.id,
      actorEmail: actor.email,
      ip: clientIp(request),
      details: { before, after: next },
    });

    const after = await getSecuritySettings();
    return Response.json({ settings: after, updatedAt: updated[0]?.updated_at ?? null });
  });
}
