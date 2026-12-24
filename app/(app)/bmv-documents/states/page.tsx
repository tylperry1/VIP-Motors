import type { Metadata } from "next";
import { BmvStatesManager } from "@/components/BmvStatesManager";
import { requirePageUser } from "@/lib/auth";
import { listBmvStates } from "@/lib/bmv-documents";
import { isAdminRole } from "@/lib/roles";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV States" };

export default async function BmvStatesPage() {
  const user = await requirePageUser();
  const states = await listBmvStates({ includeInactive: true });
  const isAdmin = isAdminRole(user.role);

  return (
    <div>
      <PageHeader
        title="States"
        description="The State Directory organizes BMV workflow templates and active workflows. Indiana, Ohio and Kentucky are included by default; administrators can add more states."
      />
      <BmvStatesManager initialStates={states} isAdmin={isAdmin} />
    </div>
  );
}
