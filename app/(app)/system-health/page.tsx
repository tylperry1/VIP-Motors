import type { Metadata } from "next";
import { CheckCircleIcon, AlertIcon } from "@/components/Icons";
import { requirePageMasterAdmin } from "@/lib/auth";
import { query } from "@/lib/db";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "System Health" };

export default async function SystemHealthPage() {
  await requirePageMasterAdmin();

  const [counts, migrations, dbTime] = await Promise.all([
    query<{
      customers: number;
      vehicles: number;
      deals: number;
      documents: number;
      expenses: number;
      total_loss_cases: number;
    }>(`SELECT
        (SELECT COUNT(*)::int FROM customers) AS customers,
        (SELECT COUNT(*)::int FROM vehicles) AS vehicles,
        (SELECT COUNT(*)::int FROM deals) AS deals,
        (SELECT COUNT(*)::int FROM documents) AS documents,
        (SELECT COUNT(*)::int FROM expenses) AS expenses,
        (SELECT COUNT(*)::int FROM total_loss_cases) AS total_loss_cases`),
    query<{ name: string; applied_at: string }>(
      "SELECT name, applied_at FROM schema_migrations ORDER BY name DESC LIMIT 20",
    ),
    query<{ now: string }>("SELECT now()::text AS now"),
  ]);

  const stats = counts[0];
  const checks = [
    { label: "Database connection", ok: true, detail: `Server time ${formatDateTime(dbTime[0]?.now)}` },
    {
      label: "Private document storage",
      ok: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
      detail: process.env.BLOB_READ_WRITE_TOKEN
        ? "Blob storage token is configured."
        : "BLOB_READ_WRITE_TOKEN is not set; uploads require it.",
    },
    {
      label: "Migrations applied",
      ok: migrations.length > 0,
      detail: migrations.length > 0 ? `${migrations.length} recent migration records found.` : "No migrations recorded.",
    },
  ];

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">System Health</h1>
      <p className="mt-1 text-sm text-slate-500">Database, storage and relationship checks for VIP Motors.</p>

      <div className="mt-6 space-y-3">
        {checks.map((check) => (
          <div key={check.label} className="card flex items-start gap-3 px-5 py-4">
            <span className={`mt-0.5 ${check.ok ? "text-emerald-600" : "text-amber-600"}`}>
              {check.ok ? <CheckCircleIcon className="h-5 w-5" /> : <AlertIcon className="h-5 w-5" />}
            </span>
            <div>
              <p className="text-sm font-semibold text-slate-900">{check.label}</p>
              <p className="text-xs text-slate-500">{check.detail}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Customers", stats?.customers ?? 0],
          ["Vehicles", stats?.vehicles ?? 0],
          ["Deals", stats?.deals ?? 0],
          ["Documents", stats?.documents ?? 0],
          ["Expenses", stats?.expenses ?? 0],
          ["Total loss", stats?.total_loss_cases ?? 0],
        ].map(([label, value]) => (
          <div key={String(label)} className="card px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
            <p className="mt-1 text-xl font-bold text-slate-900">{value}</p>
          </div>
        ))}
      </div>

      <section className="mt-6 card overflow-hidden">
        <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">
          Applied Migrations
        </h2>
        <ul className="divide-y divide-slate-100">
          {migrations.map((migration) => (
            <li key={migration.name} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
              <span className="font-mono text-xs text-slate-700">{migration.name}</span>
              <span className="text-xs text-slate-500">{formatDateTime(migration.applied_at)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
