import type { Metadata } from "next";
import Link from "next/link";
import { ExpenseForm } from "@/components/ExpenseForm";
import { requirePageUser } from "@/lib/auth";
import { getCustomer } from "@/lib/customers";
import { getVehicle } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add Expense" };

type SearchParams = Promise<{ vehicleId?: string; returnTo?: string; customerId?: string }>;

export default async function NewExpensePage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser();
  const params = await searchParams;
  const [vehicle, customer] = await Promise.all([
    params.vehicleId ? getVehicle(params.vehicleId) : Promise.resolve(null),
    params.customerId ? getCustomer(params.customerId) : Promise.resolve(null),
  ]);
  const presetVehicle = vehicle
    ? {
        id: vehicle.id,
        vin: vehicle.vin,
        year: vehicle.year,
        make: vehicle.make,
        model: vehicle.model,
        label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
        deal_number: vehicle.deal_number,
        title_state: vehicle.title_state,
        customer_id: vehicle.customer_id,
        customer_name: vehicle.customer_name,
      }
    : null;
  const redirectTo =
    vehicle && params.returnTo === "vehicle"
      ? `/vehicles/${vehicle.id}#expenses`
      : customer
        ? `/customers/${customer.id}#expenses`
        : undefined;

  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/expenses" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Expenses
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Add Expense</h1>
      <p className="mt-1 text-sm text-slate-500">
        {vehicle
          ? `Linked to ${vehicle.year} ${vehicle.make} ${vehicle.model} · VIN ${vehicle.vin}.`
          : customer
            ? `Linked to customer ${customer.name}.`
            : "Customer, vehicle and dealer links are optional. Attach receipts now or add more after saving."}
      </p>
      <div className="card mt-6 p-5 sm:p-6">
        <ExpenseForm
          mode="create"
          presetCustomer={customer ? { id: customer.id, name: customer.name } : null}
          presetVehicle={presetVehicle}
          redirectTo={redirectTo}
        />
      </div>
    </div>
  );
}
