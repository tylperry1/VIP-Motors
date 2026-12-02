import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeftIcon } from "@/components/Icons";
import { ExpenseForm } from "@/components/ExpenseForm";
import { listLocations } from "@/lib/locations";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "New Expense" };

export default async function NewExpensePage() {
  const locations = await listLocations();

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/expenses" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Expenses
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">New Expense</h1>
      <p className="mt-1 text-sm text-slate-500">
        Record a title fee, BMV cost or general dealership expense. Upload the receipt after saving.
      </p>

      <ExpenseForm
        mode="create"
        locations={locations.map((location) => ({
          id: location.id,
          location_name: location.location_name,
          active: location.active,
        }))}
      />
    </div>
  );
}
