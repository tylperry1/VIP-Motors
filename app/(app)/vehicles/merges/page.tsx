import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MergeHistoryManager } from "@/components/MergeHistoryManager";
import { requirePageUser } from "@/lib/auth";
import { listVehicleMerges } from "@/lib/vehicle-management";
import { canReviewVehicleMergeHistory } from "@/lib/vehicle-permissions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Merge History" };

export default async function VehicleMergeHistoryPage() {
  const user = await requirePageUser();
  if (!canReviewVehicleMergeHistory(user.role)) redirect("/vehicles");
  const merges = await listVehicleMerges();

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link href="/vehicles" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
          ← Back to Vehicles &amp; Titles
        </Link>
        <Link href="/vehicles/archived" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
          Archived Vehicles
        </Link>
      </div>
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Merge History</h1>
      <p className="mt-1 text-sm text-slate-500">
        Master Admin review of previous vehicle merges. Each record keeps the original vehicle snapshots, primary record, employee, date and time, resolved fields, conflicts and consolidated record counts. Reversal restores original relationships only when no subsequent activity makes that unsafe.
      </p>
      <div className="mt-5">
        <MergeHistoryManager merges={merges} />
      </div>
    </div>
  );
}
