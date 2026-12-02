import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeftIcon } from "@/components/Icons";
import { VehicleForm } from "@/components/VehicleForm";
import { listLocations } from "@/lib/locations";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Add Vehicle" };

export default async function NewVehiclePage() {
  const locations = await listLocations();

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/vehicles" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Vehicles
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Add Vehicle</h1>
      <p className="mt-1 text-sm text-slate-500">Create a new title record.</p>
      <VehicleForm
        mode="create"
        locations={locations.map((location) => ({
          id: location.id,
          location_name: location.location_name,
          active: location.active,
        }))}
      />
    </div>
  );
}
