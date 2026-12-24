import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DealJacketPreview } from "@/components/DealJacketPreview";
import { requirePagePermission } from "@/lib/auth";
import { loadAccessContext } from "@/lib/access";
import { accessLocationScope, locationScopeMatches } from "@/lib/location-filter";
import { getVehicle } from "@/lib/vehicles";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const vehicle = await getVehicle(id, { includeArchived: true }).catch(() => null);
  return { title: vehicle ? `Deal Jacket - ${vehicle.year} ${vehicle.make} ${vehicle.model}` : "Deal Jacket" };
}

export default async function DealJacketPage({ params }: { params: Params }) {
  const user = await requirePagePermission("vehicles:view");
  const { id } = await params;
  const access = await loadAccessContext(user);
  const vehicle = await getVehicle(id, { includeArchived: true });
  if (!vehicle) notFound();
  if (!locationScopeMatches(accessLocationScope(access), vehicle.dealership_location_id)) notFound();
  const vehicleLabel = `${vehicle.year} ${vehicle.make} ${vehicle.model}${vehicle.trim ? ` ${vehicle.trim}` : ""}`;
  return <DealJacketPreview vehicleId={vehicle.id} vehicleLabel={vehicleLabel} vin={vehicle.vin} />;
}
