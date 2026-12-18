import type { Metadata } from "next";
import Link from "next/link";
import { EmailAdminConsole } from "@/components/admin/EmailAdminConsole";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { getEmailAdminData } from "@/lib/system-health";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Email & Notifications" };

export default async function EmailAdminPage() {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, "administration:view")) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="card p-6 text-sm text-slate-600">You do not have permission to view email administration.</div>
      </div>
    );
  }
  const data = await getEmailAdminData();
  const canManage = access.master || accessHas(access, "administration:manage");

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">Administration</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Email &amp; Notifications</h1>
          <p className="mt-1 text-sm text-slate-500">
            Provider status, templates, delivery logs and notification settings. Provider credentials are never displayed.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage ? <Link href="/settings/admin/system-health" className="btn-secondary">System Health</Link> : null}
          <Link href="/settings/admin" className="btn-secondary">Administration</Link>
        </div>
      </div>
      <div className="mt-5">
        <EmailAdminConsole
          initialOverview={data.overview as unknown as Record<string, unknown>}
          initialTemplates={data.templates.map((template) => ({ ...template, override: template.override as unknown as Record<string, unknown> | null, sampleVariables: template.sampleVariables }))}
          initialDeliveries={data.deliveries as unknown as Array<Record<string, unknown>>}
          providerLabel={data.providerLabel}
          canManage={canManage}
          actorEmail={user.email}
        />
      </div>
    </div>
  );
}
