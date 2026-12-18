import type { Metadata } from "next";
import Link from "next/link";
import { InsuranceWorkspace } from "@/components/InsuranceWorkspace";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { INSURANCE_VIEWS } from "@/lib/constants";
import { query } from "@/lib/db";
import { getInsuranceDetail, getInsuranceSummary, listInsuranceTransactions } from "@/lib/insurance";
import { listCustodyAndStages } from "@/lib/insurance-api";
import { accessLocationScope, locationScopeClause } from "@/lib/location-filter";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Insurance Total Loss" };

type SearchParams = Promise<{ view?: string; search?: string; claim?: string; vehicleId?: string }>;

export default async function InsurancePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, "titles:view") && !accessHas(access, "vehicles:view")) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="card p-6 text-sm text-slate-600">You do not have permission to view title transactions.</div>
      </div>
    );
  }
  const params = await searchParams;
  const view = INSURANCE_VIEWS.values.includes(params.view ?? "") ? (params.view as string) : "all";
  const search = (params.search ?? "").slice(0, 120);
  const scope = accessLocationScope(access);
  const scoped = locationScopeClause("v.dealership_location_id", scope, 1);

  const [transactions, summary, config, vehicles, initialDetail] = await Promise.all([
    listInsuranceTransactions({ view, search, scope }),
    getInsuranceSummary(scope),
    listCustodyAndStages(),
    query<{ id: string; label: string; vin: string }>(
      `SELECT v.id, concat_ws(' ', v.year, v.make, v.model) AS label, v.vin
         FROM vehicles v
         JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
        WHERE v.deleted_at IS NULL AND ${scoped.sql}
        ORDER BY v.created_at DESC LIMIT 500`,
      scoped.params,
    ),
    params.claim && isUuid(params.claim) ? getInsuranceDetail(params.claim, scope) : Promise.resolve(null),
  ]);

  const canEdit = accessHas(access, "titles:create") || accessHas(access, "titles:edit");
  const initialVehicleId = params.vehicleId && isUuid(params.vehicleId) ? params.vehicleId : null;

  function viewHref(nextView: string) {
    const q = new URLSearchParams();
    if (nextView !== "all") q.set("view", nextView);
    if (search) q.set("search", search);
    return `/insurance${q.toString() ? `?${q.toString()}` : ""}`;
  }

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">Vehicles &amp; Titles</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Insurance Total Loss</h1>
          <p className="mt-1 text-sm text-slate-500">
            Insurance total-loss title transactions linked to existing vehicles, title records, documents, activity and BMV submissions.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/vehicles?transactionType=insurance_total_loss" className="btn-secondary">Open in Vehicles &amp; Titles</Link>
          {accessHas(access, "administration:manage") ? <Link href="/settings/admin/insurance" className="btn-secondary">Workflow &amp; State Rules</Link> : null}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {INSURANCE_VIEWS.items.map((item) => (
          <Link
            key={item.value}
            href={viewHref(item.value)}
            className={`inline-flex min-h-[36px] items-center rounded-full border px-3 text-xs font-semibold transition-colors ${
              view === item.value ? "border-brand-300 bg-brand-50 text-brand-800" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {item.label}
          </Link>
        ))}
      </div>

      <form method="get" className="card mt-3 flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
        {view !== "all" ? <input type="hidden" name="view" value={view} /> : null}
        <input name="search" defaultValue={search} className="input flex-1" placeholder="Search VIN, vehicle, insurance company, claim number, policyholder or employee…" />
        <button type="submit" className="btn-primary">Search</button>
        {search ? <Link href={viewHref(view)} className="btn-secondary">Clear</Link> : null}
      </form>

      <div className="mt-4">
        <InsuranceWorkspace
          initialTransactions={transactions}
          initialSummary={summary}
          stages={config.stages}
          stateRules={config.stateRules}
          employees={config.employees}
          vehicles={vehicles}
          initialDetail={initialDetail}
          canEdit={canEdit}
          initialVehicleId={initialVehicleId}
        />
      </div>
    </div>
  );
}
