import type { Metadata } from "next";
import Link from "next/link";
import { VehicleForm } from "@/components/VehicleForm";
import { requirePageUser } from "@/lib/auth";
import { getCustomer } from "@/lib/customers";
import { defaultRecordLocationName, resolveLocationFilter } from "@/lib/location-filter";
import { listLocations } from "@/lib/locations";
import { canCreateDuplicateVinException } from "@/lib/vehicle-permissions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add Vehicle" };

type SearchParams = Promise<{
  customerId?: string;
  vin?: string;
  year?: string;
  make?: string;
  model?: string;
  title_number?: string;
  title_state?: string;
  owner_name?: string;
  dealer_name?: string;
  issue_date?: string;
  from_scan?: string;
}>;

export default async function NewVehiclePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const [locations, customer, location] = await Promise.all([
    listLocations(),
    params.customerId ? getCustomer(params.customerId) : Promise.resolve(null),
    resolveLocationFilter(),
  ]);
  const defaultLocation = defaultRecordLocationName(location.selection, locations);
  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/vehicles" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Vehicles &amp; Titles
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Add Vehicle</h1>
      <p className="mt-1 text-sm text-slate-500">
        Enter a VIN to decode the vehicle. Correct or complete any field before saving. A title record is created
        automatically.
      </p>
      <div className="card mt-6 p-5 sm:p-6">
        <VehicleForm
          mode="create"
          locations={locations}
          defaultLocation={defaultLocation}
          canOverrideDuplicate={canCreateDuplicateVinException(user.role)}
          presetCustomer={
            customer
              ? {
                  id: customer.id,
                  name: customer.name,
                  dealership_location: customer.dealership_location,
                }
              : null
          }
          prefill={
            params.from_scan === "1"
              ? {
                  vin: (params.vin ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 17),
                  year: (params.year ?? "").replace(/\D/g, "").slice(0, 4),
                  make: (params.make ?? "").slice(0, 60),
                  model: (params.model ?? "").slice(0, 60),
                  title_number: (params.title_number ?? "").slice(0, 60),
                  title_state: (params.title_state ?? "").toUpperCase().slice(0, 2),
                  owner_name: (params.owner_name ?? "").slice(0, 160),
                  dealer_name: (params.dealer_name ?? "").slice(0, 160),
                  issue_date: (params.issue_date ?? "").slice(0, 20),
                }
              : null
          }
        />
      </div>
    </div>
  );
}
