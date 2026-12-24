import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SystemHealthConsole } from "@/components/admin/SystemHealthConsole";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { getHealthDashboard, runAllHealthChecks } from "@/lib/system-health";
import { PageHeader } from "@/components/PageHeader";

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
      <PageHeader
        eyebrow="Administration"
        title="System Health"
        description="Verified operational status for database, authentication, password resets, email, storage, jobs, backups and application errors."
        actions={
          <>
            <Link href="/settings/admin/email" className="btn-secondary">Email &amp; Notifications</Link>
            <Link href="/settings/admin" className="btn-secondary">Administration</Link>
          </>
        }
      />
      <div className="mt-5">
        <SystemHealthConsole initialDashboard={dashboard as unknown as Record<string, unknown>} actorEmail={user.email} />
      </div>
    </div>
  );
}
