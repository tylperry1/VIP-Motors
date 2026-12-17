import type { Metadata } from "next";
import { BmvLibraryManager } from "@/components/BmvLibraryManager";
import { requirePageUser } from "@/lib/auth";
import { listBmvLibraryForms, listBmvStates, listBmvTemplates } from "@/lib/bmv-documents";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV Document Library" };

type SearchParams = Promise<{
  state?: string;
  documentType?: string;
  workflowType?: string;
  search?: string;
  includeArchived?: string;
}>;

export default async function BmvLibraryPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser();
  const params = await searchParams;
  const includeArchived = params.includeArchived === "1" || params.includeArchived === "true";
  const [states, templates, allForms, forms] = await Promise.all([
    listBmvStates({ includeInactive: true }),
    listBmvTemplates({ includeArchived: false }),
    listBmvLibraryForms({ includeArchived: true }),
    listBmvLibraryForms({
      state: params.state ?? "",
      documentType: params.documentType ?? "",
      workflowType: params.workflowType ?? "",
      search: params.search ?? "",
      includeArchived,
    }),
  ]);
  const documentTypes = Array.from(new Set(allForms.map((form) => form.document_type).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b),
  );
  const workflowTypes = Array.from(
    new Set(allForms.map((form) => form.workflow_type).filter((value): value is string => Boolean(value))),
  ).sort((a, b) => a.localeCompare(b));

  return (
    <div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Document Library</h1>
        <p className="mt-1 text-sm text-slate-500">
          Reusable blank BMV forms organized by state, document type and workflow type. These reference forms are separate
          from customer-specific completed documents.
        </p>
      </div>
      <BmvLibraryManager
        initialForms={forms}
        states={states}
        templates={templates}
        filters={{
          state: params.state ?? "",
          documentType: params.documentType ?? "",
          workflowType: params.workflowType ?? "",
          search: params.search ?? "",
          includeArchived,
        }}
        documentTypes={documentTypes}
        workflowTypes={workflowTypes}
      />
    </div>
  );
}
