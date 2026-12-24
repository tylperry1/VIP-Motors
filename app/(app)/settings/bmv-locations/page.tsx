import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BmvLocationsManager } from "@/components/BmvLocationsManager";
import { requirePageUser } from "@/lib/auth";
import { listBmvLocations } from "@/lib/bmv-locations";
import { isAdminRole } from "@/lib/roles";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV Locations" };
export default async function BmvLocationsPage() {
  const user = await requirePageUser();
  if (!isAdminRole(user.role)) redirect("/dashboard");
  const locations = await listBmvLocations({ includeInactive: true });

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="BMV Locations"
        description="Shared BMV office directory for title activities, BMV Document Center workflows, filters and reports. Offices are separate from dealership, vehicle and title locations. Editing an office never changes stored historical office details."
        actions={
          <Link href="/settings/locations" className="btn-secondary">
            Location Directory
          </Link>
        }
      />

      <BmvLocationsManager initialLocations={locations} />
    </div>
  );
}
