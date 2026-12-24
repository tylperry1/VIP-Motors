import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CentralLocationsManager } from "@/components/CentralLocationsManager";
import { TitleScannerButton } from "@/components/TitleScannerButton";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { listCentralLocationDealers, listCentralLocations } from "@/lib/central-locations";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Directory Locations" };

function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value ?? "").trim();
}

export default async function DirectoryLocationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, "administration:view") && !accessHas(access, "administration:manage")) redirect("/dashboard");
  const params = await searchParams;
  const filters = {
    search: param(params.search).slice(0, 120),
    category: param(params.category),
    state: param(params.state).toUpperCase().slice(0, 2),
    dealer: param(params.dealer),
    organization: param(params.organization).slice(0, 120),
    active: ["active", "inactive", "all"].includes(param(params.active)) ? param(params.active) : "all",
  };
  const [result, dealers] = await Promise.all([
    listCentralLocations(filters),
    listCentralLocationDealers(),
  ]);
  const canManageLocations = isAdminRole(user.role);
  const canManageBmv = accessHas(access, "administration:edit");
  const canEditTitles = accessHas(access, "titles:edit");

  return (
    <div>
      {canEditTitles ? (
        <div className="mx-auto mb-3 flex max-w-7xl justify-end">
          <TitleScannerButton className="btn-primary" />
        </div>
      ) : null}
      <CentralLocationsManager
        records={result.records}
        summary={result.summary}
        dealers={dealers}
        filters={filters}
        canManageLocations={canManageLocations}
        canManageBmv={canManageBmv}
      />
    </div>
  );
}
