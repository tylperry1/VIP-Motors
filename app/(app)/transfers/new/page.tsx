import type { Metadata } from "next";
import Link from "next/link";
import { TransferForm } from "@/components/TransferForm";
import { requirePageUser } from "@/lib/auth";
import { getVehicle } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New Customer Title Transfer" };

type SearchParams = Promise<{ vehicleId?: string }>;

export default async function NewTransferPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser();
  const params = await searchParams;
  const vehicle = params.vehicleId ? await getVehicle(params.vehicleId) : null;

  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/transfers" className="text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Customer Title Transfers
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">New Customer Title Transfer</h1>
      <p className="mt-1 text-sm text-slate-500">
        Link the transfer to a vehicle. Existing customers can be selected, or a new customer record is created.
      </p>
      <div className="card mt-6 p-5 sm:p-6">
        <TransferForm
          mode="create"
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
      </div>
    </div>
  );
}
