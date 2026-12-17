import type { Metadata } from "next";
import { BmvTemplatesManager } from "@/components/BmvTemplatesManager";
import { requirePageUser } from "@/lib/auth";
import { listBmvStates, listBmvTemplates } from "@/lib/bmv-documents";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV Workflow Templates" };

type SearchParams = Promise<{ state?: string; active?: string }>;

export default async function BmvTemplatesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const [templates, states] = await Promise.all([
    listBmvTemplates({}),
    listBmvStates({ includeInactive: true }),
  ]);
  const isAdmin = isAdminRole(user.role);

  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Workflow Templates</h1>
          <p className="mt-1 text-sm text-slate-500">
            Administrators build reusable checklists for each state and transaction type. Existing workflows keep their own
            requirement snapshot when a template changes.
          </p>
        </div>
      </div>
      {!isAdmin ? (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          You can review workflow templates here. Administrator access is required to create, edit, duplicate or deactivate
          templates.
        </div>
      ) : null}
      <BmvTemplatesManager
        initialTemplates={templates}
        states={states}
        isAdmin={isAdmin}
        initialFilters={{ state: params.state ?? "", active: params.active ?? "all" }}
      />
    </div>
  );
}
