import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "@/components/Icons";
import { VehicleTable } from "@/components/VehicleTable";
import { listVehicles } from "@/lib/vehicles";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Vehicles" };

type SearchParams = Promise<{ search?: string; status?: string; state?: string; page?: string }>;

export default async function VehiclesPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const filters = {
    search: params.search ?? "",
    status: params.status ?? "",
    state: params.state ?? "",
    page: Number(params.page ?? "1") || 1,
  };
  const initialData = await listVehicles(filters);

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Vehicle Titles</h1>
          <p className="mt-1 text-sm text-slate-500">Track titles, status, and documents.</p>
        </div>
        <Link href="/vehicles/new" className="btn-primary shrink-0 self-start">
          <PlusIcon className="h-4 w-4" />
          Add Vehicle
        </Link>
      </div>

      <VehicleTable
        initialData={initialData}
        initialFilters={{ search: filters.search, status: filters.status, state: filters.state }}
      />
    </div>
  );
}
