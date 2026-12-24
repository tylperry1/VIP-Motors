import type { Metadata } from "next";
import Link from "next/link";
import { VehicleForm } from "@/components/VehicleForm";
import { requirePageUser } from "@/lib/auth";
import { getCustomer } from "@/lib/customers";
import { defaultRecordLocationName, resolveLocationFilter } from "@/lib/location-filter";
import { listLocations } from "@/lib/locations";
import { canCreateDuplicateVinException } from "@/lib/vehicle-permissions";
import { PageHeader } from "@/components/PageHeader";
import { FormCard } from "@/components/FormSection";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add Vehicle" };

type SearchParams = Promise<{ customerId?: string }>;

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
      <PageHeader
        className="mt-3"
        title="Add Vehicle"
        description="Enter a VIN to decode the vehicle. Correct or complete any field before saving. A title record is created automatically."
      />
      <FormCard>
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
        />
      </FormCard>
    </div>
  );
}
