import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeftIcon } from "@/components/Icons";
import { CustomerForm } from "@/components/CustomerForm";
import { customerDisplayName, getCustomer } from "@/lib/customers";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Edit Customer" };

export default async function EditCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const customer = await getCustomer(id);
  if (!customer) notFound();

  return (
    <div className="mx-auto max-w-4xl">
      <Link href={`/customers/${id}`} className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to {customerDisplayName(customer)}
      </Link>
      <div className="mt-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Edit Customer</h1>
        <p className="mt-1 text-sm text-slate-500">{customer.customer_number} · changes apply everywhere the customer is linked.</p>
      </div>
      <CustomerForm mode="edit" customer={customer} />
    </div>
  );
}
