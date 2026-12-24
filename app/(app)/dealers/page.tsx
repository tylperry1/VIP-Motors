import type { Metadata } from "next";
import { DealersManager } from "@/components/DealersManager";
import { requirePageUser } from "@/lib/auth";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import { listDealers } from "@/lib/dealers";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dealers" };

export default async function DealersPage() {
  const user = await requirePageUser();
  const dealers = await listDealers();

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Dealers"
        description="Saved dealer directory. Dealers entered during a title handoff are saved here automatically."
      />
      <DealersManager
        initialDealers={dealers}
        canArchive={canBulkArchive(user.role, "dealer")}
        canDeletePermanent={canBulkPermanentDelete(user.role)}
      />
    </div>
  );
}
