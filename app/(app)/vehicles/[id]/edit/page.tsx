import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeftIcon } from "@/components/Icons";
import { VehicleForm } from "@/components/VehicleForm";
import { listLocations } from "@/lib/locations";
import { getVehicle } from "@/lib/vehicles";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: "Edit Vehicle" };

export default async function EditVehiclePage({ params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const [vehicle, locations] = await Promise.all([getVehicle(id), listLocations()]);
  if (!vehicle) notFound();

  return (
    <div className="mx-auto max-w-6xl">
      <Link
        href={`/vehicles/${vehicle.id}`}
        className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700"
      >
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Title Record
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Edit Title Record</h1>
      <p className="mt-1 text-sm text-slate-500">
        {vehicle.year} {vehicle.make} {vehicle.model} · VIN {vehicle.vin}
      </p>

      <VehicleForm
        mode="edit"
        vehicleId={vehicle.id}
        locations={locations.map((location) => ({
          id: location.id,
          location_name: location.location_name,
          active: location.active,
        }))}
        initialValues={{
          vin: vehicle.vin,
          year: String(vehicle.year),
          make: vehicle.make,
          model: vehicle.model,
          location_id: vehicle.location_id,
          sale_status: vehicle.sale_status,
          customer_id: vehicle.customer_id ?? "",
          customer_name: vehicle.customer_name ?? "",
          customer_phone: vehicle.customer_phone ?? "",
          customer_email: vehicle.customer_email ?? "",
          state: vehicle.state,
          date_added: vehicle.date_added?.slice(0, 10) ?? "",
          purchase_date: vehicle.purchase_date?.slice(0, 10) ?? "",
          sale_date: vehicle.sale_date?.slice(0, 10) ?? "",
          title_number: vehicle.title_number ?? "",
          title_source: vehicle.title_source ?? "",
          repossession_date: vehicle.repossession_date?.slice(0, 10) ?? "",
          repossessed_from: vehicle.repossessed_from ?? "",
          status: vehicle.status,
          date_title_received: vehicle.date_title_received?.slice(0, 10) ?? "",
          date_submitted: vehicle.date_submitted?.slice(0, 10) ?? "",
          date_issued: vehicle.date_issued?.slice(0, 10) ?? "",
          notes: vehicle.notes ?? "",
          deal_number: vehicle.deal_number ?? "",
          bmv_state: vehicle.bmv_state ?? "",
          paid_via: vehicle.paid_via ?? "",
          contact_date: vehicle.contact_date?.slice(0, 10) ?? "",
          complete_by: vehicle.complete_by?.slice(0, 10) ?? "",
        }}
      />
    </div>
  );
}
