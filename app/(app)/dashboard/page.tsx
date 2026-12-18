import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { DeadlinePriorityBadge } from "@/components/DeadlinePriorityBadge";
import { CarIcon, PlusIcon, ReceiptIcon, SendIcon } from "@/components/Icons";
import { QuickClock } from "@/components/QuickClock";
import { TitleAgingSettingsForm } from "@/components/TitleAgingSettingsForm";
import { requirePageUser } from "@/lib/auth";
import { accessHas, loadAccessContext } from "@/lib/access";
import { resolveLocationFilter } from "@/lib/location-filter";
import { getEarningsDashboard, listSubmissionEarnings } from "@/lib/earnings";
import { TITLE_TRANSACTION_TYPES } from "@/lib/constants";
import { getDashboardData } from "@/lib/dashboard";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { formatDaysRemaining } from "@/lib/title-deadline-calc";
import { getTitleDeadlineDashboard } from "@/lib/title-deadlines";
import { stateLabel } from "@/lib/constants";
import { getTitleOperationsDashboard } from "@/lib/title-operations";
import { getMyWorkToday } from "@/lib/title-operations-workflows";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const location = await resolveLocationFilter();
  const canSeeVehicles = accessHas(access, "vehicles:view") || accessHas(access, "titles:view");
  const canSeeTransfers = accessHas(access, "transfers:view");
  const [data, deadlineDashboard, earnings, submissions, titleOps, myWork] = await Promise.all([
    getDashboardData(user, location.scope),
    getTitleDeadlineDashboard(location.scope, 8),
    getEarningsDashboard({ viewerId: user.id, viewerRole: access.role, canViewAll: false }).catch(() => null),
    listSubmissionEarnings({ userId: user.id, limit: 5 }).catch(() => []),
    canSeeVehicles ? getTitleOperationsDashboard(location.scope).catch(() => null) : Promise.resolve(null),
    getMyWorkToday(user, location.scope).catch((error) => { console.error("myWorkToday failed", error); return null; }),
  ]);

  const stats = [
    ...(accessHas(access, "vehicles:view")
      ? [{ label: "Vehicles tracked", value: String(data.counts.vehicles), href: "/vehicles" }]
      : []),
    ...(accessHas(access, "titles:view")
      ? [
          { label: "Titles held by VIP Motors", value: String(data.counts.titlesHeld), href: "/vehicles?holder=VIP+Motors" },
          { label: "Titles with another dealer", value: String(data.counts.titlesWithDealer), href: "/vehicles?holder=Another+dealer" },
          { label: "Titles waiting to be received", value: String(data.counts.titlesWaiting), href: "/vehicles?titleStatus=waiting_to_receive" },
        ]
      : []),
    ...(canSeeTransfers
      ? [{ label: "Customer transfers outstanding", value: String(data.counts.outstandingTransfers), href: "/transfers?outstanding=1" }]
      : []),
  ];

  return (
    <div className="mx-auto max-w-6xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dashboard</h1>
        <p className="mt-1 text-sm text-slate-500">
          Welcome back, {user.name}. <span className="font-medium text-slate-700">Viewing: {location.label}</span>
        </p>
      </div>

      <div className="mt-5">
        <QuickClock
          variant="widget"
          initialActive={data.activeEntry}
          serverNowIso={new Date().toISOString()}
          weeklyHours={data.hoursThisWeek}
          locations={location.locations}
          defaultLocationId={location.selection.locationId}
        />
      </div>

      <section className="card mt-4 p-4" aria-label="My dashboard">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">My earnings &amp; time</h2>
            <p className="text-xs text-slate-500">Only your own information is shown here.</p>
          </div>
          <Link href="/earnings" className="btn-secondary">Open Earnings &amp; Pay</Link>
        </div>
        <div className="mt-3 grid auto-rows-fr grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">This week hours</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{data.hoursThisWeek ?? 0} h</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">This week expected</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(earnings?.cards?.currentWeekExpected ?? 0)}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">This week received</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(earnings?.cards?.currentWeekReceived ?? 0)}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Outstanding pay</p>
            <p className="mt-1 text-lg font-extrabold text-slate-900">{formatMoney(earnings?.cards?.currentOutstandingBalance ?? 0)}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href="/timesheet" className="btn-secondary">My timesheet</Link>
          <Link href="/weekly-summary" className="btn-secondary">My weekly summary</Link>
          <Link href="/earnings" className="btn-secondary">My payments</Link>
        </div>
        <div className="mt-3">
          <h3 className="text-sm font-semibold text-slate-900">My recent title submissions</h3>
          {submissions.length === 0 ? (
            <p className="mt-1 text-xs text-slate-500">No BMV submissions recorded by you yet. Per-title pay starts when a BMV submission is saved.</p>
          ) : (
            <ul className="mt-1 divide-y divide-slate-100 text-sm">
              {submissions.slice(0, 5).map((item) => (
                <li key={item.submission_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="font-medium text-slate-900">{item.vehicle_label || item.vin || "Vehicle"}</span>
                  <span className="text-xs text-slate-500">
                    {formatDate(item.submission_date)} · {formatMoney(item.amount)}
                    {item.status === "reversed" ? " · reversed" : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {myWork ? (
        <section className="card mt-4 p-4" aria-labelledby="dashboard-my-work-today" data-my-work-today="1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 id="dashboard-my-work-today" className="text-base font-semibold text-slate-900">My work today</h2>
              <p className="mt-0.5 text-xs text-slate-500">Titles assigned to you, next actions, follow-ups and exceptions in your dealership locations.</p>
            </div>
            <Link href="/vehicles?assignedEmployeeId=${user.id}" className="btn-secondary px-2.5 py-1.5 text-xs">Open my titles</Link>
          </div>
          <div className="mt-3 grid auto-rows-fr grid-cols-2 gap-2 sm:grid-cols-5">
            <Link href="/vehicles?assignedEmployeeId=${user.id}" className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Assigned titles</p>
              <p className="mt-0.5 text-xl font-extrabold text-slate-900">{myWork.counts.assigned}</p>
            </Link>
            <Link href="/vehicles?exception=1" className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Unresolved exceptions</p>
              <p className="mt-0.5 text-xl font-extrabold text-slate-900">{myWork.counts.unresolved_exceptions}</p>
            </Link>
            <Link href="/vehicles?assignedEmployeeId=${user.id}" className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Due today</p>
              <p className="mt-0.5 text-xl font-extrabold text-slate-900">{myWork.counts.due_today}</p>
            </Link>
            <Link href="/vehicles?overdueFollowUps=1" className={`rounded-lg border p-2.5 ${myWork.counts.overdue_follow_ups > 0 ? "border-red-200 bg-red-50" : "border-slate-200 bg-slate-50"}`}>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Overdue follow-ups</p>
              <p className="mt-0.5 text-xl font-extrabold text-slate-900">{myWork.counts.overdue_follow_ups}</p>
            </Link>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Earnings today</p>
              <p className="mt-0.5 text-xl font-extrabold text-slate-900">{formatMoney(myWork.earnings_today.amount)}</p>
              <p className="text-[10px] text-slate-500">{myWork.earnings_today.count} qualifying</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Next actions</h3>
              {myWork.next_actions.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">No assigned titles need action right now.</p>
              ) : (
                <ul className="mt-1 divide-y divide-slate-100 text-xs">
                  {myWork.next_actions.slice(0, 6).map((item) => (
                    <li key={String(item.vehicle_id)} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                      <Link href={`/vehicles/${item.vehicle_id}#title-operations`} className="inline-flex min-h-[44px] items-center font-semibold text-slate-900 hover:text-brand-700">
                        {String(item.vehicle_label || item.vin)}
                      </Link>
                      <span className="text-slate-500">
                        {String(item.next_required_action || item.waiting_reason || "Review next step")}
                        {item.action_due_date ? ` · due ${formatDate(String(item.action_due_date))}` : ""}
                        {item.follow_up_date ? ` · follow up ${formatDate(String(item.follow_up_date))}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Follow-ups and exceptions</h3>
              {myWork.overdue_follow_ups.length === 0 && myWork.open_exceptions.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">No overdue follow-ups or open exceptions assigned to you.</p>
              ) : (
                <ul className="mt-1 divide-y divide-slate-100 text-xs">
                  {myWork.overdue_follow_ups.slice(0, 3).map((item) => (
                    <li key={`fu-${String(item.vehicle_id)}`} className="flex items-center justify-between gap-2 py-1.5">
                      <Link href={`/vehicles/${item.vehicle_id}#title-operations`} className="inline-flex min-h-[44px] items-center font-semibold text-red-800 hover:underline">{String(item.vehicle_label || item.vin)}</Link>
                      <span className="text-red-700">Follow-up due {formatDate(String(item.follow_up_date))}</span>
                    </li>
                  ))}
                  {myWork.open_exceptions.slice(0, 3).map((item) => (
                    <li key={`ex-${String(item.id)}`} className="flex items-center justify-between gap-2 py-1.5">
                      <Link href={`/vehicles/${item.vehicle_id}#title-operations`} className="inline-flex min-h-[44px] items-center font-semibold text-slate-900 hover:underline">{String(item.vehicle_label || item.vin)}</Link>
                      <span className="text-slate-500">{String(item.description).slice(0, 80)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {canSeeVehicles || canSeeTransfers ? (
      <>
      <div className="action-group mt-4">
        <Link href="/vehicles/new" className="btn-primary w-full min-[420px]:w-auto">
          <PlusIcon /> Add Vehicle
        </Link>
        <Link href="/transfers/new" className="btn-secondary w-full min-[420px]:w-auto">
          <SendIcon /> New Transfer
        </Link>
        <Link href="/expenses/new" className="btn-secondary w-full min-[420px]:w-auto">
          <ReceiptIcon /> Add Expense
        </Link>
      </div>

      <div className="mt-4 grid auto-rows-fr grid-cols-1 gap-3 min-[360px]:grid-cols-2 lg:grid-cols-5">
        {stats.map((stat) => (
          <Link key={stat.label} href={stat.href} className="card flex min-h-[92px] min-w-0 flex-col justify-between p-4 transition-colors hover:border-brand-300">
            <p className="break-words text-xs font-medium uppercase leading-snug tracking-wide text-slate-400">{stat.label}</p>
            <p className="mt-1 text-2xl font-bold leading-none text-slate-900">{stat.value}</p>
          </Link>
        ))}
      </div>

      {titleOps ? (
        <section className="card mt-4 p-4" aria-labelledby="dashboard-title-operations">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 id="dashboard-title-operations" className="text-base font-semibold text-slate-900">Title operations</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Click a card to open Vehicles &amp; Titles with that filter applied. Internal targets are separate from legal deadlines.
              </p>
            </div>
            {titleOps.exceptions_open > 0 ? (
              <Link href="/vehicles?exception=1" className="inline-flex min-h-[44px] items-center rounded-full border border-red-200 bg-red-50 px-3 text-[11px] font-semibold text-red-800">
                {titleOps.exceptions_open} open exception{titleOps.exceptions_open === 1 ? "" : "s"}
              </Link>
            ) : null}
          </div>
          <div className="mt-3 grid auto-rows-fr grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {titleOps.cards.map((card) => (
              <Link
                key={card.key}
                href={card.href}
                data-title-ops-card={card.key}
                className={`flex min-h-[84px] min-w-0 flex-col justify-between rounded-lg border p-3 transition-colors hover:border-brand-300 hover:bg-brand-50/30 ${
                  card.tone === "red" && card.count > 0 ? "border-red-200 bg-red-50/40" : card.tone === "yellow" && card.count > 0 ? "border-amber-200 bg-amber-50/40" : "border-slate-200 bg-slate-50"
                }`}
              >
                <p className="break-words text-[10px] font-semibold uppercase leading-tight tracking-wide text-slate-500">{card.label}</p>
                <p className="mt-1 text-2xl font-extrabold leading-none text-slate-900">{card.count}</p>
              </Link>
            ))}
          </div>
          <div className="mt-3 border-t border-slate-100 pt-3">
            <TitleAgingSettingsForm initial={titleOps.settings} canEdit={accessHas(access, "administration:edit")} />
          </div>
        </section>
      ) : null}

      <section className="mt-6" aria-labelledby="dashboard-title-deadlines">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 id="dashboard-title-deadlines" className="text-lg font-bold tracking-tight text-slate-900">
              Customer Title Deadlines
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Internal dealership target dates based on state temporary tag rules. Not legal deadlines.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/title-deadlines?priority=urgent" className="btn-secondary btn-sm">
              Quick access: Urgent
            </Link>
            <Link href="/title-deadlines?priority=overdue" className="btn-secondary btn-sm">
              Quick access: Overdue
            </Link>
            <Link href="/title-deadlines" className="btn-secondary btn-sm">
              Open board
            </Link>
          </div>
        </div>
        <div className="mt-3 grid auto-rows-fr grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: "On Track", value: deadlineDashboard.counts.onTrack, href: "/title-deadlines?priority=on_track", accent: "border-l-emerald-500" },
            { label: "Due Soon", value: deadlineDashboard.counts.dueSoon, href: "/title-deadlines?priority=due_soon", accent: "border-l-amber-400" },
            { label: "Urgent", value: deadlineDashboard.counts.urgent, href: "/title-deadlines?priority=urgent", accent: "border-l-orange-500" },
            { label: "Overdue", value: deadlineDashboard.counts.overdue, href: "/title-deadlines?priority=overdue", accent: "border-l-red-600" },
            { label: "Waiting on Customer", value: deadlineDashboard.counts.waitingOnCustomer, href: "/title-deadlines?priority=waiting_customer", accent: "border-l-slate-400" },
            { label: "Completed", value: deadlineDashboard.counts.completed, href: "/title-deadlines?priority=completed", accent: "border-l-blue-600" },
          ].map((card) => (
            <Link
              key={card.label}
              href={card.href}
              className={`card flex min-h-[84px] min-w-0 flex-col justify-between border-l-4 ${card.accent} p-3 transition-colors hover:border-brand-300`}
            >
              <p className="break-words text-[10px] font-semibold uppercase leading-tight tracking-wide text-slate-500">{card.label}</p>
              <p className="mt-1 text-2xl font-bold leading-none text-slate-900">{card.value}</p>
            </Link>
          ))}
        </div>

        <div className="card mt-3 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5">
            <h3 className="text-base font-semibold text-slate-900">Upcoming Customer Title Deadlines</h3>
            <Link href="/title-deadlines" className="btn-tertiary btn-sm">
              View all
            </Link>
          </div>
          {deadlineDashboard.upcoming.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">
              No upcoming customer title deadlines. Create a customer title transfer to calculate its deadline and priority.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {deadlineDashboard.upcoming.map((record) => (
                <li key={record.id}>
                  <Link href={`/transfers/${record.id}#deadline`} className="block px-4 py-3 hover:bg-slate-50 sm:px-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-slate-900">
                          {record.display_customer_name || record.customer_name || "Customer"} · {record.vehicle_label}
                        </p>
                        <p className="mt-0.5 break-all text-xs text-slate-500">
                          VIN {record.vin} · {record.purchase_state ? stateLabel(record.purchase_state) : "—"} ·{" "}
                          Target {record.target_completion_date ? formatDate(record.target_completion_date) : "Missing Tag Expiration"}
                          {" · "}Tag exp {record.tag_expiration_date ? formatDate(record.tag_expiration_date) : "Missing"}
                        </p>
                        <p className="mt-0.5 text-xs font-semibold text-slate-600">
                          {formatDaysRemaining(record.daysRemaining)} · {record.paymentStatusLabel}
                        </p>
                      </div>
                      <DeadlinePriorityBadge priority={record.priority} size="sm" className="shrink-0" />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <div className="card mt-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Expenses this month</p>
          <Link href="/expenses" className="btn-tertiary btn-sm">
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
            <Link href="/vehicles" className="btn-tertiary btn-sm">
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
                    <p className="mt-0.5 break-words text-xs text-slate-500">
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
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium text-slate-900">{item.title}</p>
                      <p className="break-words text-xs text-slate-500">{item.detail}</p>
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
      </>
      ) : null}
    </div>
  );
}
