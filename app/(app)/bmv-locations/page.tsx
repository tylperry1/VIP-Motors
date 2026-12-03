import type { Metadata } from "next";
import Link from "next/link";
import { MapPinIcon } from "@/components/Icons";
import { query } from "@/lib/db";
import { requirePageUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV Locations" };

type LocationRow = {
  id: string;
  location_name: string;
  active: boolean;
  vehicle_count: number;
  open_title_count: number;
};

export default async function BmvLocationsPage() {
  await requirePageUser();
  const locations = await query<LocationRow>(
    `SELECT l.id, l.location_name, l.active,
            (SELECT COUNT(*)::int FROM vehicles v WHERE v.location_id = l.id) AS vehicle_count,
            (SELECT COUNT(*)::int FROM vehicles v
              WHERE v.location_id = l.id AND v.status <> 'completed') AS open_title_count
       FROM locations l
      ORDER BY l.active DESC, l.location_name`,
  );

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">BMV Locations</h1>
      <p className="mt-1 text-sm text-slate-500">
        Dealership locations used for titles, expenses, deals and BMV work.
      </p>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {locations.map((location) => (
          <section key={location.id} className="card p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                  <MapPinIcon className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">{location.location_name}</h2>
                  <p className="text-xs text-slate-500">{location.active ? "Active" : "Inactive"}</p>
                </div>
              </div>
              <Link href={`/vehicles?location=${location.id}`} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
                View titles
              </Link>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-sm">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Vehicles</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">{location.vehicle_count}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Open titles</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">{location.open_title_count}</dd>
              </div>
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}
