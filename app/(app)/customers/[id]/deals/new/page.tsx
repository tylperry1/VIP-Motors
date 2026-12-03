import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeftIcon } from "@/components/Icons";
import { DealForm } from "@/components/DealForm";
import { customerDisplayName, getCustomer } from "@/lib/customers";
import { listLocations } from "@/lib/locations";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add Deal" };

export default async function NewCustomerDealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const customer = await getCustomer(id);
  if (!customer) notFound();
  const locations = await listLocations();

  return (
    <div className="mx-auto max-w-3xl">
      <Link
        href={`/customers/${id}?tab=deals`}
        className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700"
      >
        <ChevronLeftIcon className="h-4 w-4" /> Back to Deals
      </Link>
      <div className="mt-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Add Deal</h1>
        <p className="mt-1 text-sm text-slate-500">
          Create a deal for {customerDisplayName(customer)} and link it to one of their vehicles.
        </p>
      </div>
      <DealForm
        customerId={customer.id}
        customerName={customerDisplayName(customer)}
        locations={locations.map((location) => ({
          id: location.id,
          location_name: location.location_name,
          active: location.active,
        }))}
      />
    </div>
  );
}
