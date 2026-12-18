import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { TagRulesManager } from "@/components/TagRulesManager";
import { requirePageUser } from "@/lib/auth";
import { isAdminRole } from "@/lib/roles";
import { getDeadlineSettings, listTagRules } from "@/lib/title-deadlines";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "State Temporary Tag Rules" };

export default async function TagRulesPage() {
  const user = await requirePageUser();
  if (!isAdminRole(user.role)) redirect("/dashboard");
  const [rules, settings] = await Promise.all([listTagRules({ includeInactive: true }), getDeadlineSettings()]);

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">VIP Motors</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            State Temporary Tag Rules &amp; Deadline Settings
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage initial state temporary tag configurations, validity periods, starting events, official sources and
            verification dates. Administrators only.
          </p>
        </div>
        <div className="action-group w-full sm:w-auto sm:shrink-0 sm:justify-end">
          <Link href="/title-deadlines" className="btn-secondary w-full min-[420px]:w-auto">
            Customer Title Deadlines
          </Link>
          <Link href="/settings/bmv-locations" className="btn-secondary w-full min-[420px]:w-auto">
            BMV Locations
          </Link>
        </div>
      </div>

      <TagRulesManager initialRules={rules} initialSettings={settings} />
    </div>
  );
}
