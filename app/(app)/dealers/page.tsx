import type { Metadata } from "next";
import { DealersManager } from "@/components/DealersManager";
import { requirePageUser } from "@/lib/auth";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import { listDealers } from "@/lib/dealers";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dealers" };

export default async function DealersPage() {
  const user = await requirePageUser();
  const dealers = await listDealers();

  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dealers</h1>
      <p className="mt-1 text-sm text-slate-500">
        Saved dealer directory. Dealers entered during a title handoff are saved here automatically.
      </p>
      <DealersManager
        initialDealers={dealers}
        canArchive={canBulkArchive(user.role, "dealer")}
        canDeletePermanent={canBulkPermanentDelete(user.role)}
      />
    </div>
  );
}
