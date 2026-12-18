import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { InsuranceConfigConsole } from "@/components/admin/InsuranceConfigConsole";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { listInsuranceStateRules } from "@/lib/insurance";
import { listCustodyAndStages } from "@/lib/insurance-api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Insurance Configuration" };

export default async function InsuranceConfigPage() {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!access.master && !accessHas(access, "administration:manage")) redirect("/dashboard");
  const [rules, config] = await Promise.all([listInsuranceStateRules(), listCustodyAndStages()]);
  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">Administration</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Insurance Workflow &amp; State Rules</h1>
          <p className="mt-1 text-sm text-slate-500">Configure insurance stages and state-specific title branding/document checklists for Indiana, Ohio and Kentucky.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/insurance" className="btn-secondary">Insurance Total Loss</Link>
          <Link href="/settings/admin" className="btn-secondary">Administration</Link>
        </div>
      </div>
      <div className="mt-5">
        <InsuranceConfigConsole initialStages={config.stages} initialRules={rules} />
      </div>
    </div>
  );
}
