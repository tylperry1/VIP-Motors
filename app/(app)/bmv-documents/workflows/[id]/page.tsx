import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BmvWorkflowDetail } from "@/components/BmvWorkflowDetail";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { canArchiveBmvWorkflow, getBmvWorkflowDetail } from "@/lib/bmv-documents";
import { resolveLocationFilter } from "@/lib/location-filter";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV Workflow" };

type Params = Promise<{ id: string }>;

export default async function BmvWorkflowDetailPage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const { id } = await params;
  const location = await resolveLocationFilter();
  const detail = await getBmvWorkflowDetail(id, location.scope);
  if (!detail) notFound();
  const access = await loadAccessContext(user);
  return (
    <BmvWorkflowDetail
      initialDetail={detail}
      canArchive={canArchiveBmvWorkflow(user.role)}
      canGenerate={accessHas(access, "documents:create") || accessHas(access, "vehicles:view") || accessHas(access, "documents:view")}
    />
  );
}
