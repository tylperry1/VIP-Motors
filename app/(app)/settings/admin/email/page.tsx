import type { Metadata } from "next";
import Link from "next/link";
import { EmailAdminConsole } from "@/components/admin/EmailAdminConsole";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { getEmailProviderAdminData } from "@/lib/email-provider";
import { getEmailAdminData } from "@/lib/system-health";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Email & Communications" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type EmailTab = "overview" | "templates" | "logs" | "settings";

export default async function EmailAdminPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, "administration:view")) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="card p-6 text-sm text-slate-600">You do not have permission to view email administration.</div>
      </div>
    );
  }
  const params = await searchParams;
  const requestedTab = typeof params.tab === "string" ? params.tab : "overview";
  const initialTab: EmailTab = ["overview", "templates", "logs", "settings"].includes(requestedTab)
    ? (requestedTab as EmailTab)
    : "overview";
  const [data, provider] = await Promise.all([
    getEmailAdminData(),
    access.master ? getEmailProviderAdminData() : Promise.resolve(null),
  ]);
  const canManage = access.master || accessHas(access, "administration:manage");

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">Administration</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Email &amp; Communications</h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage Brevo provider settings, email templates, delivery logs and notification settings. API keys are encrypted and never displayed.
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
          initialProvider={provider}
          isMaster={access.master}
          initialTab={initialTab}
        />
      </div>
    </div>
  );
}
