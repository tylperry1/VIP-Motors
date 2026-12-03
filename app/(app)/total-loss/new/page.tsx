import type { Metadata } from "next";
import Link from "next/link";
import { TotalLossForm } from "@/components/TotalLossForm";
import { listLocations } from "@/lib/locations";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "New Total Loss" };

export default async function NewTotalLossPage() {
  const locations = await listLocations();

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/total-loss" className="text-sm font-semibold text-brand-700 hover:text-brand-800">
        ← Total Loss Tracker
      </Link>
      <div className="mt-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">New Total-Loss Case</h1>
        <p className="mt-1 text-sm text-slate-500">
          Open a claim for an existing customer vehicle or create the title record at the same time.
        </p>
      </div>
      <div className="mt-6">
        <TotalLossForm
          mode="create"
          locations={locations.map((location) => ({
            id: location.id,
            location_name: location.location_name,
            active: location.active,
          }))}
        />
      </div>
    </div>
  );
}
