import type { Metadata } from "next";
import { BmvStatesManager } from "@/components/BmvStatesManager";
import { requirePageUser } from "@/lib/auth";
import { listBmvStates } from "@/lib/bmv-documents";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV States" };

export default async function BmvStatesPage() {
  const user = await requirePageUser();
  const states = await listBmvStates({ includeInactive: true });
  const isAdmin = isAdminRole(user.role);

  return (
    <div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">States</h1>
        <p className="mt-1 text-sm text-slate-500">
          The State Directory organizes BMV workflow templates and active workflows. Indiana, Ohio and Kentucky are included
          by default; administrators can add more states.
        </p>
      </div>
      <BmvStatesManager initialStates={states} isAdmin={isAdmin} />
    </div>
  );
}
