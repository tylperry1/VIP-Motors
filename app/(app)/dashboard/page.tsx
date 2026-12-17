import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { GlobalLocationSelector } from "@/components/GlobalLocation";
import { CarIcon, PlusIcon, ReceiptIcon, SendIcon } from "@/components/Icons";
import { QuickClock } from "@/components/QuickClock";
import { requirePageUser } from "@/lib/auth";
import { resolveLocationFilter } from "@/lib/location-filter";
import { TITLE_TRANSACTION_TYPES } from "@/lib/constants";
import { getDashboardData } from "@/lib/dashboard";
import { formatDateTime, formatMoney } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const user = await requirePageUser();
  const location = await resolveLocationFilter();
  const data = await getDashboardData(user, location.scope);

  const stats = [
    { label: "Vehicles tracked", value: String(data.counts.vehicles), href: "/vehicles" },
    { label: "Titles held by VIP Motors", value: String(data.counts.titlesHeld), href: "/vehicles?holder=VIP+Motors" },
    {
      label: "Titles with another dealer",
      value: String(data.counts.titlesWithDealer),
      href: "/vehicles?holder=Another+dealer",
    },
    {
      label: "Titles waiting to be received",
      value: String(data.counts.titlesWaiting),
      href: "/vehicles?titleStatus=waiting_to_receive",
    },
    {
      label: "Customer transfers outstanding",
      value: String(data.counts.outstandingTransfers),
      href: "/transfers?outstanding=1",
    },
  ];

  return (
    <div className="mx-auto max-w-6xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dashboard</h1>
        <p className="mt-1 text-sm text-slate-500">
          Welcome back, {user.name}. <span className="font-medium text-slate-700">Viewing: {location.label}</span>
        </p>
      </div>

      <GlobalLocationSelector variant="dashboard" />

      <div className="mt-4">
        <QuickClock
          variant="widget"
          initialActive={data.activeEntry}
          serverNowIso={new Date().toISOString()}
          weeklyHours={data.hoursThisWeek}
          locations={location.locations}
          defaultLocationId={location.selection.locationId}
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
        <Link href="/vehicles/new" className="btn-primary w-full">
          <PlusIcon className="h-4 w-4" /> Add Vehicle
        </Link>
        <Link href="/transfers/new" className="btn-secondary w-full">
          <SendIcon className="h-4 w-4" /> New Transfer
        </Link>
        <Link href="/expenses/new" className="btn-secondary w-full">
          <ReceiptIcon className="h-4 w-4" /> Add Expense
        </Link>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-5">
        {stats.map((stat) => (
          <Link key={stat.label} href={stat.href} className="card p-4 transition-colors hover:border-brand-300">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">{stat.label}</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{stat.value}</p>
          </Link>
        ))}
      </div>

      <div className="card mt-4 p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Expenses this month</p>
          <Link href="/expenses" className="inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600">
            Open expenses
          </Link>
        </div>
        <p className="mt-1 text-2xl font-bold text-slate-900">{formatMoney(data.expensesThisMonth)}</p>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-600">
          <ReceiptIcon className="h-4 w-4 shrink-0 text-slate-400" /> Year to date and totals are on the Expenses page.
        </p>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
            <h2 className="text-base font-semibold text-slate-900">Recent title transactions</h2>
            <Link href="/vehicles" className="inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600">
              View vehicles
            </Link>
          </div>
          {data.recentTransactions.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">No title transactions recorded yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.recentTransactions.map((entry) => (
                <li key={entry.id}>
                  <Link href={`/vehicles/${entry.vehicle_id}`} className="block px-4 py-3 hover:bg-slate-50 sm:px-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-900">{entry.vehicle_label || entry.vin}</span>
                      <Badge tone={TITLE_TRANSACTION_TYPES.tone(entry.transaction_type)}>
                        {TITLE_TRANSACTION_TYPES.label(entry.transaction_type)}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {entry.transaction_date} · {entry.previous_holder ?? "—"} → {entry.new_holder ?? "—"}
                      {entry.new_location ? ` · ${entry.new_location}` : ""}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-4 sm:px-5">
            <h2 className="text-base font-semibold text-slate-900">Recent activity</h2>
          </div>
          {data.activity.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">No activity yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.activity.map((item) => (
                <li key={`${item.kind}-${item.id}`}>
                  <Link href={item.href} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50 sm:px-5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">{item.title}</p>
                      <p className="truncate text-xs text-slate-500">{item.detail}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{item.kind}</p>
                      <p className="text-xs text-slate-500">{formatDateTime(item.created_at)}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {data.counts.vehicles === 0 ? (
        <div className="card mt-6 p-6 text-center">
          <CarIcon className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-2 text-sm font-medium text-slate-800">Start with your first vehicle.</p>
          <p className="mt-1 text-sm text-slate-500">Enter a VIN and the VIN decoder fills in the vehicle details.</p>
          <Link href="/vehicles/new" className="btn-primary mt-4">
            Add Vehicle
          </Link>
        </div>
      ) : null}
    </div>
  );
}
