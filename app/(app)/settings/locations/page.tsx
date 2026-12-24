import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LocationsManager } from "@/components/LocationsManager";
import { requirePageUser } from "@/lib/auth";
import { listLocations } from "@/lib/locations";
import { isAdminRole } from "@/lib/roles";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Location Directory" };
export default async function LocationsPage() {
  const user = await requirePageUser();
  if (!isAdminRole(user.role)) redirect("/dashboard");
  const locations = await listLocations({ includeInactive: true });

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Location Directory"
        description="Central list for dealership, customer, vehicle and title location dropdowns. Administrators can add, edit and deactivate locations here; changes appear in every dropdown."
        actions={
          <Link href="/settings/bmv-locations" className="btn-secondary">
            BMV Locations
          </Link>
        }
      />

      <LocationsManager initialLocations={locations} />
    </div>
  );
}
