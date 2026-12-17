import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BmvTemplateBuilder } from "@/components/BmvTemplateBuilder";
import { requirePageUser } from "@/lib/auth";
import { getBmvTemplate, listBmvStates } from "@/lib/bmv-documents";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit BMV Workflow Template" };

type Params = Promise<{ id: string }>;

export default async function EditBmvTemplatePage({ params }: { params: Params }) {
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
  const { id } = await params;
  const [template, states] = await Promise.all([getBmvTemplate(id), listBmvStates({ includeInactive: true })]);
  if (!template) notFound();

  return (
    <div>
      <Link
        href="/bmv-documents/templates"
        className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600"
      >
        ← Back to Workflow Templates
      </Link>
      <div className="mt-2">
        <h1 className="break-words text-2xl font-bold tracking-tight text-slate-900">{template.name}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {template.state_name || template.state_code} · {template.transaction_type} · Changes apply to future workflows
          only.
        </p>
      </div>
      <BmvTemplateBuilder states={states} initialTemplate={template} />
    </div>
  );
}
