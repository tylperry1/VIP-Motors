import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { DashboardLayoutProvider, DashboardSection, RestoreDashboardLayoutButton } from "@/components/DashboardLayout";
import { DeadlinePriorityBadge } from "@/components/DeadlinePriorityBadge";
import { QuickClock } from "@/components/QuickClock";
import { QuickActions } from "@/components/QuickActions";
import { PriorityWorkQueue, type PriorityQueueItem } from "@/components/PriorityWorkQueue";
import { RecentActivityFeed } from "@/components/RecentActivityFeed";
import { TitleAgingSettingsForm } from "@/components/TitleAgingSettingsForm";
import { CarIcon } from "@/components/Icons";
import { requirePageUser } from "@/lib/auth";
import { accessHas, canViewAllEarnings, canViewTitleCompensation, loadAccessContext } from "@/lib/access";
import { getDashboardActivity } from "@/lib/dashboard-activity";
import { getDashboardData } from "@/lib/dashboard";
import {
  buildDashboardPriority,
  formatWorkDue,
  getDashboardTitleRows,
  listRecentTitleEarnings,
  maskVin,
} from "@/lib/dashboard-priority";
import { getEarningsDashboard } from "@/lib/earnings";
import { getExpenseOutstandingForEmployee } from "@/lib/expense-workflow";
import { listExpenses } from "@/lib/expenses";
import { getInsuranceSummary } from "@/lib/insurance";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { resolveLocationFilter } from "@/lib/location-filter";
import { isAdminRole, roleLabel } from "@/lib/roles";
import { EXPENSE_STATUSES, TITLE_TRANSACTION_CATEGORIES } from "@/lib/constants";
import { formatDaysRemaining } from "@/lib/title-deadline-calc";
import { getTitleDeadlineDashboard } from "@/lib/title-deadlines";
import { getTitleEmployeeWorkload, getTitleOperationsDashboard } from "@/lib/title-operations";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dashboard" };

function paymentTone(status: string): "green" | "yellow" | "red" | "slate" {
  if (status === "paid") return "green";
  if (status === "partially_paid") return "yellow";
  if (status === "unpaid") return "red";
  return "slate";
}

function paymentLabel(status: string): string {
  if (status === "paid") return "Paid";
  if (status === "partially_paid") return "Partially paid";
  if (status === "unpaid") return "Unpaid";
  return "Reversed";
}

export default async function DashboardPage() {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const location = await resolveLocationFilter();
  const roleKey = access.roleKey || access.role;
  const isSupervisor = isAdminRole(roleKey) || roleKey === "manager";
  const canSeeVehicles = accessHas(access, "vehicles:view") || accessHas(access, "titles:view");
  const canSeeTransfers = accessHas(access, "transfers:view");
  const canSeeExpenses = accessHas(access, "expenses:view");
  const canViewTeamFinancials = canViewAllEarnings(access, "earnings") && canViewTitleCompensation(access);
  const showTitleCompensation = canViewTitleCompensation(access);
  const canEditAging = accessHas(access, "administration:edit");

  const [data, deadlineDashboard, earnings, recentEarnings, titleOps, titleRows, activity, insuranceSummary, ownExpenseList, ownExpenseSummary, titleWorkload] = await Promise.all([
    getDashboardData(user, location.scope),
    canSeeTransfers ? getTitleDeadlineDashboard(location.scope, 8).catch(() => null) : Promise.resolve(null),
    getEarningsDashboard({
      viewerId: user.id,
      viewerRole: access.role,
      canViewAll: false,
      locationScope: location.scope,
      includeTitleCompensation: showTitleCompensation,
    }).catch(() => null),
    showTitleCompensation ? listRecentTitleEarnings(user.id, location.scope, 5).catch(() => []) : Promise.resolve([]),
    canSeeVehicles ? getTitleOperationsDashboard(location.scope).catch(() => null) : Promise.resolve(null),
    canSeeVehicles ? getDashboardTitleRows(location.scope).catch(() => []) : Promise.resolve([]),
    getDashboardActivity({
      scope: location.scope,
      viewerId: user.id,
      canViewOperational: canSeeVehicles,
      canViewTeamFinancials,
      limit: 40,
    }).catch(() => []),
    canSeeVehicles ? getInsuranceSummary(location.scope).catch(() => ({})) : Promise.resolve({}),
    canSeeExpenses
      ? listExpenses({
          employeeId: user.id,
          employeeOnly: true,
          locationScope: location.scope,
          pageSize: 5,
          page: 1,
        }).catch(() => ({ expenses: [], total: 0, totalAmount: 0, totalPages: 1, page: 1, pageSize: 5 }))
      : Promise.resolve({ expenses: [], total: 0, totalAmount: 0, totalPages: 1, page: 1, pageSize: 5 }),
    canSeeExpenses
      ? getExpenseOutstandingForEmployee(user.id, location.scope).catch(() => ({
          approvedOutstanding: 0,
          approvedCount: 0,
          pendingCount: 0,
        }))
      : Promise.resolve({ approvedOutstanding: 0, approvedCount: 0, pendingCount: 0 }),
    isSupervisor && canSeeVehicles
      ? getTitleEmployeeWorkload(location.scope).catch(() => [])
      : Promise.resolve([]),
  ]);

  const priority = buildDashboardPriority({
    rows: titleRows,
    deadlines: deadlineDashboard?.records ?? [],
    overdueDays: titleOps?.settings.overdue_days ?? 14,
    onlyAssignedTo: isSupervisor ? null : user.id,
  });
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const workHref = isSupervisor ? "/vehicles" : `/vehicles?assignedEmployeeId=${user.id}`;
  const priorityItems: PriorityQueueItem[] = priority.workItems.map((item) => ({
    id: item.id,
    bucket: item.bucket,
    priorityRank: item.priorityRank,
    priorityLabel: item.priorityLabel,
    issue: item.issue,
    vehicleLabel: item.vehicleLabel,
    vinMasked: item.vinMasked,
    transactionType: item.transactionType,
    status: item.status,
    assignedEmployee: item.assignedEmployee,
    assignedEmployeeId: item.assignedEmployeeId ?? null,
    dealership: item.dealership || "Unassigned",
    issueType: item.issueType || item.issue,
    nextAction: item.nextAction,
    dueDate: item.dueDate,
    dueKind: item.dueKind,
    dueText: formatWorkDue(item, today),
    href: item.href,
  }));
  const workMetrics = [
    { key: "urgent" as const, label: "Urgent", value: priority.workCounts.urgent, href: "/vehicles?urgency=urgent", tone: "border-red-200 bg-red-50/60 text-red-800" },
    { key: "awaiting" as const, label: "Needs Action", value: priority.workCounts.awaiting, href: "/vehicles?urgency=awaiting", tone: "border-amber-200 bg-amber-50/50 text-amber-900" },
    { key: "follow_up" as const, label: "Follow-ups", value: priority.workCounts.follow_up, href: "/vehicles?urgency=follow_up", tone: "border-slate-200 bg-slate-50 text-slate-800" },
    { key: "exception" as const, label: "Exceptions", value: priority.workCounts.exception, href: "/vehicles?urgency=exception", tone: "border-orange-200 bg-orange-50/50 text-orange-900" },
  ];

  const titleOpsCards = priority.overview;
  const insuranceTotals = insuranceSummary as Record<string, number>;
  const totalLossCards = [
    { key: "open_claims", label: "Open Claims", href: "/insurance?view=open" },
    { key: "settlement_pending", label: "Settlement Pending", href: "/insurance?view=settlement_pending" },
    { key: "awaiting_original_title", label: "Awaiting Original Title", href: "/insurance?view=awaiting_original_title" },
    { key: "awaiting_documents", label: "Awaiting Documents", href: "/insurance?view=awaiting_documents" },
    { key: "ready_for_bmv", label: "Ready for BMV", href: "/insurance?view=ready_for_bmv" },
    { key: "bmv_rejected", label: "BMV Rejected", href: "/insurance?view=bmv_rejected" },
    { key: "completed", label: "Completed", href: "/insurance?view=completed" },
  ];
  const totalLossSummary = totalLossCards.map((card) => `${card.label} ${Number(insuranceTotals[card.key] ?? 0)}`).join(" · ");
  const upcomingDeadlines = (deadlineDashboard?.upcoming ?? []).slice(0, 3);
  const activityWithWhen = activity.map((event) => ({ ...event, when: formatDateTime(event.occurredAt) }));

  const inventoryStats = [
    ...(accessHas(access, "vehicles:view")
      ? [{ label: "Vehicles tracked", value: data.counts.vehicles, href: "/vehicles" }]
      : []),
    ...(accessHas(access, "titles:view")
      ? [
          { label: "Titles held by VIP Motors", value: data.counts.titlesHeld, href: "/vehicles?holder=VIP+Motors" },
          { label: "Titles held by another dealer", value: data.counts.titlesWithDealer, href: "/vehicles?holder=Another+dealer" },
          { label: "Titles waiting to be received", value: data.counts.titlesWaiting, href: "/vehicles?titleStatus=waiting_to_receive" },
          { label: "Open insurance claims", value: Number((insuranceSummary as Record<string, number>).open_claims ?? 0), href: "/insurance?view=open" },
        ]
      : []),
    ...(canSeeTransfers
      ? [{ label: "Customer transfers outstanding", value: data.counts.outstandingTransfers, href: "/transfers?outstanding=1" }]
      : []),
  ];

  const workSummary = `${priority.workCounts.urgent} urgent · ${priority.workCounts.awaiting} needing action · ${priority.workCounts.follow_up} follow-ups · ${priority.workCounts.exception} exceptions`;
  const clockSummary = data.activeEntry
    ? `Clocked in since ${formatDateTime(data.activeEntry.clock_in)} · ${Number(data.hoursThisWeek ?? 0).toFixed(2)} h this week`
    : `Clocked out · ${Number(data.hoursThisWeek ?? 0).toFixed(2)} h this week`;
  const earningsSummary = `Earned ${formatMoney(earnings?.cards?.currentWeekExpected ?? 0)} · Paid ${formatMoney(earnings?.cards?.currentWeekReceived ?? 0)} · Outstanding ${formatMoney(earnings?.cards?.currentOutstandingBalance ?? 0)}`;
  const titleOpsSummary = titleOpsCards.primary.map((card) => `${card.label} ${card.count}`).join(" · ");
  const deadlineSummary = deadlineDashboard
    ? `On Track ${deadlineDashboard.counts.onTrack} · Due Soon ${deadlineDashboard.counts.dueSoon} · Urgent ${deadlineDashboard.counts.urgent} · Overdue ${deadlineDashboard.counts.overdue}`
    : "";
  const inventorySummary = inventoryStats.map((stat) => `${stat.label}: ${stat.value}`).join(" · ");
  const earningsMetrics = [
    { label: "Earned this week", value: formatMoney(earnings?.cards?.currentWeekExpected ?? 0) },
    { label: "Paid this week", value: formatMoney(earnings?.cards?.currentWeekReceived ?? 0) },
    { label: "Outstanding compensation", value: formatMoney(earnings?.cards?.currentOutstandingBalance ?? 0) },
    ...(showTitleCompensation
      ? [{ label: "Qualifying title submissions", value: String(earnings?.cards?.totalTitlesProcessed ?? 0) }]
      : [{ label: "Hours this week", value: `${Number(data.hoursThisWeek ?? 0).toFixed(2)} h` }]),
  ];

  return (
    <DashboardLayoutProvider userId={user.id}>
      <div className="mx-auto min-w-0 max-w-6xl space-y-3" data-dashboard-command-center="1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Operations Command Center</h1>
            <p className="mt-0.5 text-sm text-slate-500">
              Welcome back, {user.name}.{" "}
              <span className="font-medium text-slate-700">
                {roleLabel(roleKey)} · Viewing: {location.label}
              </span>
            </p>
          </div>
          <RestoreDashboardLayoutButton />
        </div>

        <QuickActions permissions={Array.from(access.permissions)} />

        <div data-my-work-today="1">
          <DashboardSection
            id="work"
            title="Priority Work"
            subtitle={
              isSupervisor
                ? "My work today · Active title work in your dealership locations, sorted by priority and due date."
                : "My work today · Titles assigned to you, next actions, follow-ups and exceptions in your locations."
            }
            summary={workSummary}
            action={
              <Link href={workHref} className="btn-tertiary btn-sm">
                Open titles
              </Link>
            }
          >
            <PriorityWorkQueue items={priorityItems} metrics={workMetrics} supervisor={isSupervisor} />
          </DashboardSection>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-4">
            <DashboardSection id="clock" title="Time Clock" summary={clockSummary} className="h-full">
              <QuickClock
                variant="widget"
                framed={false}
                initialActive={data.activeEntry}
                serverNowIso={new Date().toISOString()}
                weeklyHours={data.hoursThisWeek}
                locations={location.locations}
                defaultLocationId={location.selection.locationId}
              />
            </DashboardSection>
          </div>

          <div className="min-w-0 lg:col-span-8">
            <DashboardSection
              id="earnings"
              title="My Earnings"
              subtitle="Your own earnings and payments. Only your information is shown here."
              summary={earningsSummary}
              action={
                <Link href={`/earnings?userId=${user.id}`} className="btn-secondary btn-sm">
                  Earnings &amp; Pay
                </Link>
              }
              className="h-full"
            >
              <div className="p-3 sm:p-4">
                <div className={`grid grid-cols-2 gap-2 ${earningsMetrics.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
                  {earningsMetrics.map((metric) => (
                    <div key={metric.label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{metric.label}</p>
                      <p className="mt-0.5 text-lg font-extrabold tracking-tight text-slate-900 sm:text-xl">{metric.value}</p>
                    </div>
                  ))}
                </div>

                {showTitleCompensation ? (
                  <div className="mt-3 border-t border-slate-100 pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Recent qualifying earnings</h3>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span>{formatMoney(earnings?.cards?.currentWeekReceived ?? 0)} paid this week</span>
                        <Link href={`/earnings?userId=${user.id}#payments`} className="font-semibold text-brand-700 hover:underline">
                          View Payment History
                        </Link>
                      </div>
                    </div>
                    {recentEarnings.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">
                        No title earnings yet. Per-title pay starts when a qualifying BMV submission is recorded.
                      </p>
                    ) : (
                      <ul className="mt-1 divide-y divide-slate-100 text-sm" data-recent-earnings="1">
                        {recentEarnings.map((item) => (
                          <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-slate-900">{item.vehicle_label}</p>
                              <p className="truncate text-xs text-slate-500">
                                VIN {maskVin(item.vin)} ·{" "}
                                {TITLE_TRANSACTION_CATEGORIES.label(item.transaction_type)} · {formatDate(item.submission_date)}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="text-sm font-bold text-slate-900">{formatMoney(item.amount)}</span>
                              <Badge tone={paymentTone(item.payment_status)}>{paymentLabel(item.payment_status)}</Badge>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                    Title-processing compensation is visible only to Title Processors and Master Administrators.
                  </p>
                )}
              </div>
            </DashboardSection>
          </div>
        </div>

        {titleOps ? (
          <DashboardSection
            id="title-operations"
            title="Title Pipeline"
            subtitle="Click a stage to open Vehicles & Titles with that filter. Operational indicators are separate from customer deadlines."
            summary={titleOpsSummary}
            action={
              <Link href="/title-reconciliation" className="btn-tertiary btn-sm">
                Custody reconciliation
              </Link>
            }
          >
            <div className="p-3 sm:p-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-title-pipeline="1">
                {titleOpsCards.primary.map((card) => (
                  <Link
                    key={card.key}
                    href={card.href}
                    data-title-ops-card={card.key}
                    className={`rounded-lg border px-3 py-2.5 transition-colors hover:border-brand-400 hover:bg-brand-50/30 ${
                      card.count > 0 && card.tone === "red"
                        ? "border-red-200 bg-red-50/40"
                        : card.count > 0 && card.tone === "yellow"
                          ? "border-amber-200 bg-amber-50/40"
                          : "border-slate-200 bg-slate-50"
                    }`}
                  >
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{card.label}</p>
                    <p className="mt-0.5 text-2xl font-extrabold tabular-nums text-slate-900">{card.count}</p>
                  </Link>
                ))}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {titleOpsCards.secondary.map((card) => (
                  <Link
                    key={card.key}
                    href={card.href}
                    data-title-ops-card={card.key}
                    className="flex min-h-[44px] items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs transition-colors hover:border-brand-300 hover:bg-brand-50/20"
                  >
                    <span className="font-medium text-slate-600">{card.label}</span>
                    <span className={`font-extrabold tabular-nums ${card.count > 0 && card.tone === "red" ? "text-red-700" : "text-slate-900"}`}>
                      {card.count}
                    </span>
                  </Link>
                ))}
              </div>
              <div className="mt-3 border-t border-slate-100 pt-3" data-total-loss-summary="1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Total Loss Summary</h3>
                    <p className="mt-0.5 text-[11px] text-slate-500">Insurance total-loss claim counts. These are claim records, separate from the title pipeline counts above.</p>
                  </div>
                  <Link href="/insurance?view=all" className="btn-tertiary btn-sm">Open Total Loss</Link>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                  {totalLossCards.map((card) => (
                    <Link
                      key={card.key}
                      href={card.href}
                      data-total-loss-card={card.key}
                      className="flex min-h-[44px] items-center justify-between gap-2 rounded-lg border border-red-100 bg-red-50/30 px-2.5 py-2 text-xs transition-colors hover:border-brand-300 hover:bg-white"
                    >
                      <span className="font-medium text-slate-600">{card.label}</span>
                      <span className="font-extrabold tabular-nums text-slate-900">{Number(insuranceTotals[card.key] ?? 0)}</span>
                    </Link>
                  ))}
                </div>
              </div>
              {isSupervisor ? (
                <div className="mt-3 border-t border-slate-100 pt-3" data-team-workload="1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Team workload</h3>
                    <span className="text-[11px] text-slate-500">Open title work in your locations · {location.label}</span>
                  </div>
                  {titleWorkload.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">No open title work in this location scope.</p>
                  ) : (
                    <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {titleWorkload.map((member) => (
                        <li key={member.employeeId ?? "unassigned"}>
                          <Link
                            href={member.employeeId ? `/vehicles?assignedEmployeeId=${member.employeeId}` : "/vehicles"}
                            className="flex min-h-[44px] items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs hover:border-brand-300 hover:bg-white"
                          >
                            <span className="min-w-0 truncate font-semibold text-slate-800">{member.employeeName}</span>
                            <span className="shrink-0 text-right text-[11px] text-slate-500">
                              <strong className="text-slate-900">{member.openTitles}</strong> open
                              {member.overdueFollowUps > 0 ? ` · ${member.overdueFollowUps} overdue` : ""}
                              {member.unverifiedCustody > 0 ? ` · ${member.unverifiedCustody} unverified` : ""}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
              <div className="mt-3 border-t border-slate-100 pt-3">
                <TitleAgingSettingsForm initial={titleOps.settings} canEdit={canEditAging} />
              </div>
            </div>
          </DashboardSection>
        ) : null}

        {deadlineDashboard ? (
          <DashboardSection
            id="deadlines"
            title="Customer Deadlines"
            subtitle="Customer title targets use state temporary-tag rules. They are separate from internal dealership targets and are not legal deadlines."
            summary={deadlineSummary}
            action={
              <Link href="/title-deadlines" className="btn-tertiary btn-sm">
                View All
              </Link>
            }
          >
            <div className="p-3 sm:p-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { label: "On Track", value: deadlineDashboard.counts.onTrack, href: "/title-deadlines?priority=on_track", accent: "border-l-emerald-500" },
                  { label: "Due Soon", value: deadlineDashboard.counts.dueSoon, href: "/title-deadlines?priority=due_soon", accent: "border-l-amber-400" },
                  { label: "Urgent", value: deadlineDashboard.counts.urgent, href: "/title-deadlines?priority=urgent", accent: "border-l-orange-500" },
                  { label: "Overdue", value: deadlineDashboard.counts.overdue, href: "/title-deadlines?priority=overdue", accent: "border-l-red-600" },
                ].map((card) => (
                  <Link
                    key={card.label}
                    href={card.href}
                    aria-label={`Quick access: ${card.label}`}
                    className={`rounded-lg border border-slate-200 border-l-4 ${card.accent} bg-slate-50 px-3 py-2 transition-colors hover:border-brand-300`}
                  >
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{card.label}</p>
                    <p className="mt-0.5 text-xl font-extrabold tabular-nums text-slate-900">{card.value}</p>
                  </Link>
                ))}
              </div>

              <p className="mt-2 text-[11px] text-slate-500">
                Customer deadlines · Waiting on Customer: {deadlineDashboard.counts.waitingOnCustomer} · Completed: {deadlineDashboard.counts.completed}
              </p>
              <h3 className="mt-3 text-xs font-bold uppercase tracking-wide text-slate-500">Top 3 Upcoming or Overdue Customer Deadlines</h3>
              {upcomingDeadlines.length === 0 ? (
                <p className="mt-2 rounded-lg border border-dashed border-slate-200 px-4 py-4 text-sm text-slate-500">
                  No upcoming customer title deadlines. Create a customer title transfer to calculate its target and priority.
                </p>
              ) : (
                <ul className="mt-1 divide-y divide-slate-100" data-upcoming-deadlines="1">
                  {upcomingDeadlines.map((record) => (
                    <li key={record.id}>
                      <Link href={`/transfers/${record.id}#deadline`} className="flex items-start justify-between gap-3 rounded-lg px-1 py-2.5 hover:bg-slate-50">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-semibold text-slate-900">
                            {record.display_customer_name || record.customer_name || "Customer"} · {record.vehicle_label}
                          </p>
                          <p className="mt-0.5 break-all text-xs text-slate-500">
                            VIN {record.vin} · Customer target {record.target_completion_date ? formatDate(record.target_completion_date) : "Missing Tag Expiration"}
                          </p>
                          <p className="mt-0.5 text-xs font-semibold text-slate-600">
                            {formatDaysRemaining(record.daysRemaining)} · {record.priorityLabel}
                          </p>
                        </div>
                        <DeadlinePriorityBadge priority={record.priority} size="sm" className="shrink-0" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </DashboardSection>
        ) : null}

        <DashboardSection
          id="activity"
          title="Recent Activity"
          subtitle="Vehicle additions, title status changes, movements, BMV responses, documents, assignments, earnings and payments."
          summary={`${activityWithWhen.length} recent event${activityWithWhen.length === 1 ? "" : "s"} · latest 5 shown`}
        >
          <RecentActivityFeed events={activityWithWhen} defaultLimit={5} />
        </DashboardSection>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          {inventoryStats.length > 0 ? (
            <div className="min-w-0 lg:col-span-8">
              <DashboardSection id="inventory" title="Inventory Summary" summary={inventorySummary} className="h-full">
                <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 sm:p-4 lg:grid-cols-3">
                  {inventoryStats.map((stat) => (
                    <Link
                      key={stat.label}
                      href={stat.href}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 transition-colors hover:border-brand-300 hover:bg-brand-50/20"
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{stat.label}</p>
                      <p className="mt-0.5 text-xl font-extrabold tabular-nums text-slate-900">{stat.value}</p>
                    </Link>
                  ))}
                </div>
              </DashboardSection>
            </div>
          ) : null}

          {canSeeExpenses ? (
            <div className={`min-w-0 ${inventoryStats.length > 0 ? "lg:col-span-4" : "lg:col-span-12"}`}>
              <DashboardSection
                id="expenses"
                title={isSupervisor ? "Expenses Summary" : "My Expenses"}
                summary={
                  isSupervisor
                    ? `Expenses this month ${formatMoney(data.expensesThisMonth)}`
                    : `Outstanding approved ${formatMoney(ownExpenseSummary.approvedOutstanding)}`
                }
                className="h-full"
                action={
                  <div className="flex flex-wrap gap-1.5">
                    <Link href="/expenses/new" className="btn-primary btn-sm">
                      Add Expense
                    </Link>
                    <Link href="/expenses" className="btn-tertiary btn-sm">
                      {isSupervisor ? "Open Expenses" : "My Expenses"}
                    </Link>
                  </div>
                }
              >
                {isSupervisor ? (
                  <div className="flex flex-wrap items-end justify-between gap-2 p-3 sm:p-4">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Expenses this month</p>
                      <p className="mt-0.5 text-2xl font-extrabold tracking-tight text-slate-900" data-expenses-this-month="1">
                        {formatMoney(data.expensesThisMonth)}
                      </p>
                    </div>
                    <p className="text-xs text-slate-500">
                      Pending approvals: <strong className="text-slate-900">{ownExpenseSummary.pendingCount}</strong>
                    </p>
                  </div>
                ) : (
                  <div className="p-3 sm:p-4">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Outstanding approved</p>
                        <p className="mt-0.5 text-lg font-extrabold text-slate-900">{formatMoney(ownExpenseSummary.approvedOutstanding)}</p>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Pending review</p>
                        <p className="mt-0.5 text-lg font-extrabold text-slate-900">{ownExpenseSummary.pendingCount}</p>
                      </div>
                    </div>
                    {ownExpenseList.expenses.length > 0 ? (
                      <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
                        {ownExpenseList.expenses.map((expense) => (
                          <li key={expense.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                            <div className="min-w-0">
                              <Link href={`/expenses/${expense.id}`} className="font-semibold text-slate-900 hover:text-brand-700">
                                {expense.description}
                              </Link>
                              <p className="text-xs text-slate-500">
                                {formatDate(expense.expense_date)} · {formatMoney(expense.amount)}
                              </p>
                            </div>
                            <Badge tone={EXPENSE_STATUSES.tone(expense.status)}>{EXPENSE_STATUSES.label(expense.status)}</Badge>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-3 text-xs text-slate-500">
                        No expense submissions yet. Use Add Expense to submit a work-related expense and attach a receipt.
                      </p>
                    )}
                  </div>
                )}
              </DashboardSection>
            </div>
          ) : null}
        </div>

        {data.counts.vehicles === 0 && accessHas(access, "vehicles:create") ? (
          <div className="card p-5 text-center">
            <CarIcon className="mx-auto h-7 w-7 text-slate-300" />
            <p className="mt-2 text-sm font-medium text-slate-800">Start with your first vehicle.</p>
            <p className="mt-0.5 text-sm text-slate-500">Enter a VIN and the VIN decoder fills in the vehicle details.</p>
            <Link href="/vehicles/new" className="btn-primary mt-3">
              Add Vehicle
            </Link>
          </div>
        ) : null}
      </div>
    </DashboardLayoutProvider>
  );
}
