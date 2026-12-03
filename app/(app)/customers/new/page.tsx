import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeftIcon } from "@/components/Icons";
import { CustomerForm } from "@/components/CustomerForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add Customer" };

export default function NewCustomerPage() {
  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/customers" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Customers
      </Link>
      <div className="mt-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Add Customer</h1>
        <p className="mt-1 text-sm text-slate-500">
          Create one customer record. Existing names, phones and emails are checked before saving.
        </p>
      </div>
      <CustomerForm mode="create" />
    </div>
  );
}
