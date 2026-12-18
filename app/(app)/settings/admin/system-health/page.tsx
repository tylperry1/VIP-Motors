import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SystemHealthConsole } from "@/components/admin/SystemHealthConsole";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { getHealthDashboard, runAllHealthChecks } from "@/lib/system-health";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "System Health" };

export default async function SystemHealthPage() {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!access.master && !accessHas(access, "administration:manage")) {
    redirect("/dashboard");
  }

  let stale = true;
  try {
    const rows = await query<{ last: string | null }>("SELECT max(checked_at) AS last FROM system_health_checks");
    const last = rows[0]?.last;
    stale = !last || Date.now() - new Date(last).getTime() > 5 * 60 * 1000;
  } catch {
    stale = true;
  }
  if (stale) {
    await runAllHealthChecks({ id: user.id, name: user.name }).catch(() => undefined);
  }
  const dashboard = await getHealthDashboard();

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">Administration</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">System Health</h1>
          <p className="mt-1 text-sm text-slate-500">
            Verified operational status for database, authentication, password resets, email, storage, jobs, backups and application errors.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/settings/admin/email" className="btn-secondary">Email &amp; Notifications</Link>
          <Link href="/settings/admin" className="btn-secondary">Administration</Link>
        </div>
      </div>
      <div className="mt-5">
        <SystemHealthConsole initialDashboard={dashboard as unknown as Record<string, unknown>} actorEmail={user.email} />
      </div>
    </div>
  );
}
