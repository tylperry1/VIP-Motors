"use client";

import { useState } from "react";
import { XIcon } from "./Icons";
import { VehicleForm } from "./VehicleForm";
import type { LocationOption } from "./LocationSelect";
import type { Vehicle } from "@/lib/vehicles";

export function VehicleEditButton({
  vehicle,
  locations,
}: {
  vehicle: Vehicle;
  locations: LocationOption[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={() => setOpen(true)} data-edit-vehicle>
        Edit Vehicle
      </button>
      {open ? (
        <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto px-3 py-4 sm:py-8">
          <button
            type="button"
            aria-label="Close"
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit vehicle"
            className="relative my-auto w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Edit Vehicle</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Update vehicle details, locations, customer association and status. Title custody is managed separately in the Title Transactions workspace.
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" onClick={() => setOpen(false)} aria-label="Close vehicle editor">
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4">
              <VehicleForm mode="edit" vehicle={vehicle} locations={locations} />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
