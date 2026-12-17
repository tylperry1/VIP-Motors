import type { Metadata } from "next";
import Link from "next/link";
import { BmvLocationsManager } from "@/components/BmvLocationsManager";
import { requirePageUser } from "@/lib/auth";
import { listBmvLocations } from "@/lib/bmv-locations";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV Locations" };

export default async function BmvLocationsPage() {
  await requirePageUser();
  const locations = await listBmvLocations({ includeInactive: true });

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">BMV Locations</h1>
          <p className="mt-1 text-sm text-slate-500">
            Saved BMV branches for BMV Submission, BMV Return and Customer Transfer activities. Branches are separate
            from the general title location.
          </p>
        </div>
        <Link href="/settings/locations" className="btn-secondary self-start">
          Location Directory
        </Link>
      </div>

      <BmvLocationsManager initialLocations={locations} />
    </div>
  );
}
