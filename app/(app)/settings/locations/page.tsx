import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LocationsManager } from "@/components/LocationsManager";
import { requirePageUser } from "@/lib/auth";
import { listLocations } from "@/lib/locations";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Location Directory" };
export default async function LocationsPage() {
  const user = await requirePageUser();
  if (!isAdminRole(user.role)) redirect("/dashboard");
  const locations = await listLocations({ includeInactive: true });

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Location Directory</h1>
          <p className="mt-1 text-sm text-slate-500">
            Central list for dealership, customer, vehicle and title location dropdowns. Administrators can add, edit
            and deactivate locations here; changes appear in every dropdown.
          </p>
        </div>
        <Link href="/settings/bmv-locations" className="btn-secondary self-start">
          BMV Locations
        </Link>
      </div>

      <LocationsManager initialLocations={locations} />
    </div>
  );
}
