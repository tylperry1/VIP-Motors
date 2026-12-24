import type { Metadata } from "next";
import Link from "next/link";
import { TransferForm } from "@/components/TransferForm";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { getCustomer } from "@/lib/customers";
import { listDealershipLocations } from "@/lib/location-filter";
import { listTagRules } from "@/lib/title-deadlines";
import { getVehicle } from "@/lib/vehicles";
import { PageHeader } from "@/components/PageHeader";
import { FormCard } from "@/components/FormSection";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New Customer Title Transfer" };

type SearchParams = Promise<{ vehicleId?: string; customerId?: string }>;
export default async function NewTransferPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser();
  const params = await searchParams;
  const [vehicle, requestedCustomer, tagRules, locations, employees] = await Promise.all([
    params.vehicleId ? getVehicle(params.vehicleId) : Promise.resolve(null),
    params.customerId ? getCustomer(params.customerId) : Promise.resolve(null),
    listTagRules({ includeInactive: true }),
    listDealershipLocations(),
    query<{ id: string; name: string }>("SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name)"),
  ]);
  const customer =
    requestedCustomer ?? (vehicle?.customer_id ? await getCustomer(vehicle.customer_id) : null);

  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/transfers" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Customer Title Transfers
      </Link>
      <PageHeader
        className="mt-3"
        title="New Customer Title Transfer"
        description="Link the transfer to a vehicle. Existing customers can be selected, or a new customer record is created. Enter the purchase state, purchase date and temporary tag information to calculate the customer title deadline."
      />
      <FormCard>
        <TransferForm
          mode="create"
          tagRules={tagRules}
          locations={locations}
          employees={employees}
          initialCustomer={customer ? { id: customer.id, name: customer.name, phone: customer.phone } : null}
          initialVehicle={
            vehicle
              ? {
                  id: vehicle.id,
                  label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
                  sublabel: vehicle.vin,
                }
              : null
          }
        />
      </FormCard>
    </div>
  );
}
