import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { InsuranceConfigConsole } from "@/components/admin/InsuranceConfigConsole";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { listInsuranceStateRules } from "@/lib/insurance";
import { listCustodyAndStages } from "@/lib/insurance-api";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Insurance Configuration" };

export default async function InsuranceConfigPage() {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!access.master && !accessHas(access, "administration:manage")) redirect("/dashboard");
  const [rules, config] = await Promise.all([listInsuranceStateRules(), listCustodyAndStages()]);
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="Administration"
        title="Insurance Workflow &amp; State Rules"
        description="Configure insurance stages and state-specific title branding/document checklists for Indiana, Ohio and Kentucky."
        actions={
          <>
            <Link href="/insurance" className="btn-secondary">Insurance Total Loss</Link>
            <Link href="/settings/admin" className="btn-secondary">Administration</Link>
          </>
        }
      />
      <div className="mt-5">
        <InsuranceConfigConsole initialStages={config.stages} initialRules={rules} />
      </div>
    </div>
  );
}
