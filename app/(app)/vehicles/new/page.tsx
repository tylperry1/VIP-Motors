import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeftIcon } from "@/components/Icons";
import { VehicleForm } from "@/components/VehicleForm";
import { getCustomer } from "@/lib/customers";
import { listLocations } from "@/lib/locations";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "New Title" };

export default async function NewVehiclePage({
  searchParams,
}: {
  searchParams: Promise<{ customer_id?: string }>;
}) {
  const params = await searchParams;
  const [locations, customer] = await Promise.all([
    listLocations(),
    params.customer_id && isUuid(params.customer_id) ? getCustomer(params.customer_id) : Promise.resolve(null),
  ]);

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/vehicles" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Title Tracker
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">New Title</h1>
      <p className="mt-1 text-sm text-slate-500">
        Enter the vehicle this title record is for. A new title is created when you save;
        a customer chosen here becomes its owner.
      </p>
      <VehicleForm
        mode="create"
        customerId={customer?.id}
        locations={locations.map((location) => ({
          id: location.id,
          location_name: location.location_name,
          active: location.active,
        }))}
        initialValues={customer?.state ? { state: customer.state } : undefined}
      />
    </div>
  );
}
