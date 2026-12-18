import type { Metadata } from "next";
import Link from "next/link";
import { BulkVinImportPanel } from "@/components/BulkVinImportPanel";
import { loadAccessContext } from "@/lib/access";
import { requirePagePermission } from "@/lib/auth";
import { listLocations } from "@/lib/locations";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bulk VIN Import" };

export default async function BulkVinImportPage() {
  const user = await requirePagePermission("vehicles:create");
  const [access, allLocations] = await Promise.all([loadAccessContext(user), listLocations()]);
  const locations = allLocations
    .filter((location) => location.active && location.is_dealership)
    .filter((location) => access.allLocations || access.locationIds.includes(location.id))
    .map((location) => ({ id: location.id, name: location.name }));
  const defaultLocationId = locations[0]?.id ?? "";

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/vehicles" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Vehicles &amp; Titles
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Bulk VIN Import</h1>
      <p className="mt-1 text-sm text-slate-500">
        Decode a list of VINs and review the vehicles before importing. Existing vehicles are never changed, and
        duplicate VINs are skipped automatically.
      </p>
      <div className="mt-6">
        <BulkVinImportPanel locations={locations} defaultLocationId={defaultLocationId} />
      </div>
    </div>
  );
}
