import type { Metadata } from "next";
import Link from "next/link";
import { BmvTemplateBuilder } from "@/components/BmvTemplateBuilder";
import { requirePageUser } from "@/lib/auth";
import { listBmvStates } from "@/lib/bmv-documents";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New BMV Workflow Template" };

export default async function NewBmvTemplatePage() {
  const user = await requirePageUser();
  if (!isAdminRole(user.role)) {
    return (
      <div className="card p-6">
        <h1 className="text-xl font-bold text-slate-900">Administrator access required</h1>
        <p className="mt-2 text-sm text-slate-600">
          Only administrators can create or edit BMV workflow templates.
        </p>
        <Link href="/bmv-documents/templates" className="btn-secondary mt-4">
          Back to Workflow Templates
        </Link>
      </div>
    );
  }
  const states = await listBmvStates({ includeInactive: true });

  return (
    <div>
      <Link
        href="/bmv-documents/templates"
        className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600"
      >
        ← Back to Workflow Templates
      </Link>
      <div className="mt-2">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">New Workflow Template</h1>
        <p className="mt-1 text-sm text-slate-500">
          Define the workflow details and document checklist. You can load an editable Indiana Repossession Title example
          below — it is not a verified statement of official BMV requirements.
        </p>
      </div>
      <BmvTemplateBuilder states={states} />
    </div>
  );
}
