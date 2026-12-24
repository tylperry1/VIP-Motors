import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { VehicleMergeWorkspace } from "@/components/VehicleMergeWorkspace";
import { requirePageUser } from "@/lib/auth";
import { loadAccessContext } from "@/lib/access";
import { isUuid } from "@/lib/validation";
import { listVehicleCandidates, scanDuplicateCandidates } from "@/lib/vehicle-management";
import { canMergeVehicleRecords, canReviewVehicleMergeHistory } from "@/lib/vehicle-permissions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Merge Duplicate Vehicles" };

type SearchParams = Promise<{ ids?: string; primary?: string }>;

export default async function MergeVehiclesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  if (!canMergeVehicleRecords(user.role)) redirect("/vehicles");
  const access = await loadAccessContext(user);
  const params = await searchParams;
  const initialIds = (params.ids ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => isUuid(value));
  const initialPrimaryId = isUuid(params.primary ?? "") ? params.primary! : null;
  const selectedIds = Array.from(new Set([...(initialPrimaryId ? [initialPrimaryId] : []), ...initialIds]));
  const [candidates, suggested] = await Promise.all([
    listVehicleCandidates({ search: "", ids: [], access }),
    scanDuplicateCandidates(access),
  ]);
  // Make sure selected IDs are included even when not on the first candidate page.
  const missingIds = selectedIds.filter((id) => !candidates.some((candidate) => candidate.id === id));
  const extra = missingIds.length > 0
    ? await listVehicleCandidates({ search: "", ids: missingIds, access })
    : [];
  const initialCandidates = [...extra, ...candidates];

  return (
    <div className="mx-auto max-w-7xl">
      <Link href="/vehicles" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Vehicles &amp; Titles
      </Link>
      <div className="mt-1 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Merge Duplicate Vehicles</h1>
          <p className="mt-1 text-sm text-slate-500">
            Compare duplicate vehicle records and consolidate them into one primary vehicle. No merge runs automatically. Every merge is recorded in the audit trail and remains reviewable by Master Admin.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/vehicles/archived" className="btn-secondary">Archived Vehicles</Link>
          {canReviewVehicleMergeHistory(user.role) ? (
            <Link href="/vehicles/merges" className="btn-secondary">Merge History</Link>
          ) : null}
        </div>
      </div>
      <VehicleMergeWorkspace
        initialCandidates={initialCandidates}
        suggested={suggested}
        initialPrimaryId={initialPrimaryId}
        initialSelectedIds={selectedIds}
      />
    </div>
  );
}
