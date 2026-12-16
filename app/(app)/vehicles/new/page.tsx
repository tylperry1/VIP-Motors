import type { Metadata } from "next";
import Link from "next/link";
import { VehicleForm } from "@/components/VehicleForm";
import { requirePageUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add Vehicle" };

export default async function NewVehiclePage() {
  await requirePageUser();
  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/vehicles" className="text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Vehicles &amp; Titles
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Add Vehicle</h1>
      <p className="mt-1 text-sm text-slate-500">
        Enter a VIN to decode the vehicle. Correct or complete any field before saving. A title record is created
        automatically.
      </p>
      <div className="card mt-6 p-5 sm:p-6">
        <VehicleForm mode="create" />
      </div>
    </div>
  );
}
