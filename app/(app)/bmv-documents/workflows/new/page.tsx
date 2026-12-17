import type { Metadata } from "next";
import Link from "next/link";
import { BmvStartWorkflowForm } from "@/components/BmvStartWorkflowForm";
import { requirePageUser } from "@/lib/auth";
import { getBmvOptions } from "@/lib/bmv-documents";
import { getCustomer } from "@/lib/customers";
import { todayIso } from "@/lib/format";
import { locationScopeMatches, resolveLocationFilter } from "@/lib/location-filter";
import { getVehicle } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Start BMV Workflow" };

type SearchParams = Promise<{ vehicleId?: string; customerId?: string; state?: string; dealNumber?: string }>;

export default async function NewBmvWorkflowPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const [options, location, loadedVehicle, loadedCustomer] = await Promise.all([
    getBmvOptions(),
    resolveLocationFilter(),
    params.vehicleId ? getVehicle(params.vehicleId) : Promise.resolve(null),
    params.customerId ? getCustomer(params.customerId) : Promise.resolve(null),
  ]);
  const vehicle = loadedVehicle && locationScopeMatches(location.scope, loadedVehicle.dealership_location_id) ? loadedVehicle : null;
  const customer = loadedCustomer && locationScopeMatches(location.scope, loadedCustomer.dealership_location_id) ? loadedCustomer : null;
  const defaultDealershipLocationId =
    location.scope.mode === "filter" && location.scope.ids.length === 1 ? location.scope.ids[0] : "";

  const initialVehicle = vehicle
    ? {
        id: vehicle.id,
        label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
        vin: vehicle.vin,
        customer_id: vehicle.customer_id,
        customer_name: vehicle.customer_name,
        deal_number: vehicle.deal_number,
        dealership_location_id: vehicle.dealership_location_id,
        dealership_location: vehicle.dealership_location,
      }
    : null;
  const initialCustomer = customer
    ? { id: customer.id, label: customer.name || customer.customer_number }
    : null;

  return (
    <div>
      <Link
        href="/bmv-documents/workflows"
        className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600"
      >
        ← Back to Active Workflows
      </Link>
      <div className="mt-2">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Start New Workflow</h1>
        <p className="mt-1 text-sm text-slate-500">
          Select a state and workflow template, then link an existing vehicle or customer when available. The template
          requirements are copied into this workflow as a snapshot.
        </p>
      </div>
      <BmvStartWorkflowForm
        options={options}
        currentUserId={user.id}
        today={todayIso()}
        initialState={params.state}
        initialVehicle={initialVehicle}
        initialCustomer={initialCustomer}
        initialDealNumber={params.dealNumber}
        defaultDealershipLocationId={defaultDealershipLocationId}
      />
    </div>
  );
}
