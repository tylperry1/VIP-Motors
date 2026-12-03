import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeftIcon } from "@/components/Icons";
import { DealForm } from "@/components/DealForm";
import { customerDisplayName, getCustomer } from "@/lib/customers";
import { getDeal } from "@/lib/deals";
import { listLocations } from "@/lib/locations";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit Deal" };

export default async function EditDealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const deal = await getDeal(id);
  if (!deal) notFound();

  const [customer, locations] = await Promise.all([
    deal.customer_id ? getCustomer(deal.customer_id) : Promise.resolve(null),
    listLocations(),
  ]);
  const customerName = customer ? customerDisplayName(customer) : "this customer";

  return (
    <div className="mx-auto max-w-3xl">
      <Link
        href={`/deals/${deal.id}`}
        className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700"
      >
        <ChevronLeftIcon className="h-4 w-4" /> Back to Deal
      </Link>
      <div className="mt-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Edit Deal</h1>
        <p className="mt-1 text-sm text-slate-500">
          Changes update the deal and keep its primary vehicle link in step.
        </p>
      </div>
      <DealForm
        mode="edit"
        deal={deal}
        customerId={customer?.id ?? null}
        customerName={customerName}
        locations={locations.map((location) => ({
          id: location.id,
          location_name: location.location_name,
          active: location.active,
        }))}
      />
    </div>
  );
}
