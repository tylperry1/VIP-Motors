"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExpenseForm } from "./ExpenseForm";
import { PlusIcon, XIcon } from "./Icons";

export function VehicleAddExpenseButton({
  vehicle,
}: {
  vehicle: {
    id: string;
    vin: string;
    year: number;
    make: string;
    model: string;
    customer_id?: string | null;
    customer_name?: string | null;
  };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" className="btn-primary w-full sm:w-auto" onClick={() => setOpen(true)}>
        <PlusIcon className="h-4 w-4" /> Add Expense
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-3 sm:p-8">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add expense for this vehicle"
            className="relative w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-6"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Add Expense</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Automatically linked to {vehicle.year} {vehicle.make} {vehicle.model} · VIN {vehicle.vin}.
                </p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close add expense form"
                onClick={() => setOpen(false)}
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>
            <ExpenseForm
              mode="create"
              presetCustomer={
                vehicle.customer_id && vehicle.customer_name
                  ? { id: vehicle.customer_id, name: vehicle.customer_name }
                  : null
              }
              presetVehicle={{
                id: vehicle.id,
                vin: vehicle.vin,
                year: vehicle.year,
                make: vehicle.make,
                model: vehicle.model,
                label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
                customer_id: vehicle.customer_id ?? null,
                customer_name: vehicle.customer_name ?? null,
              }}
              onCreated={() => {
                setOpen(false);
                router.refresh();
              }}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
