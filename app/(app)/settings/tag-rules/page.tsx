import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { TagRulesManager } from "@/components/TagRulesManager";
import { requirePageUser } from "@/lib/auth";
import { isAdminRole } from "@/lib/roles";
import { getDeadlineSettings, listTagRules } from "@/lib/title-deadlines";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "State Temporary Tag Rules" };

export default async function TagRulesPage() {
  const user = await requirePageUser();
  if (!isAdminRole(user.role)) redirect("/dashboard");
  const [rules, settings] = await Promise.all([listTagRules({ includeInactive: true }), getDeadlineSettings()]);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="VIP Motors"
        title="State Temporary Tag Rules &amp; Deadline Settings"
        description="Manage initial state temporary tag configurations, validity periods, starting events, official sources and verification dates. Administrators only."
        actions={
          <>
            <Link href="/title-deadlines" className="btn-secondary">
              Customer Title Deadlines
            </Link>
            <Link href="/settings/bmv-locations" className="btn-secondary">
              BMV Locations
            </Link>
          </>
        }
      />

      <TagRulesManager initialRules={rules} initialSettings={settings} />
    </div>
  );
}
