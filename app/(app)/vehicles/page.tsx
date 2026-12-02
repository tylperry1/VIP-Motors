import type { Metadata } from "next";
import Link from "next/link";
import { PlusIcon } from "@/components/Icons";
import { VehicleTable } from "@/components/VehicleTable";
import { listLocations } from "@/lib/locations";
import { listVehicles } from "@/lib/vehicles";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Title Tracker" };

type SearchParams = Promise<{
  search?: string;
  status?: string;
  state?: string;
  location?: string;
  saleStatus?: string;
  bmvState?: string;
  purchaseFrom?: string;
  purchaseTo?: string;
  sort?: string;
  dir?: string;
  page?: string;
}>;

export default async function VehiclesPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const filters = {
    search: params.search ?? "",
    status: params.status ?? "",
    state: params.state ?? "",
    locationId: params.location ?? "",
    saleStatus: params.saleStatus ?? "",
    bmvState: params.bmvState ?? "",
    purchaseFrom: params.purchaseFrom ?? "",
    purchaseTo: params.purchaseTo ?? "",
    sort: params.sort ?? "",
    dir: params.dir ?? "",
    page: Number(params.page ?? "1") || 1,
  };
  const [initialData, locations] = await Promise.all([listVehicles(filters), listLocations()]);

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Title Tracker</h1>
          <p className="mt-1 text-sm text-slate-500">
            Every customer title in one searchable list, with status, BMV state and deadlines.
          </p>
        </div>
        <Link href="/vehicles/new" className="btn-primary shrink-0 self-start">
          <PlusIcon className="h-4 w-4" />
          New Title
        </Link>
      </div>

      <VehicleTable
        initialData={initialData}
        initialFilters={{
          search: filters.search,
          status: filters.status,
          state: filters.state,
          location: filters.locationId,
          bmvState: filters.bmvState,
          purchaseFrom: filters.purchaseFrom,
          purchaseTo: filters.purchaseTo,
          sort: filters.sort,
          dir: filters.dir,
        }}
        locations={locations.map((location) => ({
          id: location.id,
          location_name: location.location_name,
          active: location.active,
        }))}
      />
    </div>
  );
}
