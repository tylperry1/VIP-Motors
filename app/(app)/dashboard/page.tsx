import type { Metadata } from "next";
import Link from "next/link";
import { StatusBadge } from "@/components/StatusBadge";
import { expenseCategoryLabel, reimbursementStatusLabel, statusLabel } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/format";
import {
  getDashboardCounts,
  getOutstandingReimbursements,
  getRecentExpenses,
  getRecentlyUpdatedTitles,
  getTitlesNeedingAttention,
} from "@/lib/dashboard";
import { getTotalLossCounts } from "@/lib/total-loss";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Dashboard" };

function money(value: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

const TOTAL_LOSS_TILES = [
  { key: "open", label: "Open Cases", href: "/total-loss" },
  { key: "waitingInsurance", label: "Waiting on Insurance", href: "/total-loss?status=waiting_on_insurance" },
  { key: "awaitingChecks", label: "Awaiting Checks", href: "/total-loss?status=awaiting_settlement_check" },
  { key: "awaitingPayoff", label: "Awaiting Payoff", href: "/total-loss?status=awaiting_lienholder_payoff" },
  { key: "awaitingTitles", label: "Awaiting Titles", href: "/total-loss?status=awaiting_title" },
  { key: "completed", label: "Completed Cases", href: "/total-loss?status=completed" },
] as const;

const TILES = [
  { key: "activeTitles", label: "Active Titles", href: "/vehicles", tone: "bg-white" },
  { key: "readyToProcess", label: "Ready To Process", href: "/vehicles?status=ready_to_process", tone: "bg-amber-50/60" },
  { key: "waitingOnBmv", label: "Waiting on BMV", href: "/vehicles?status=waiting_on_bmv", tone: "bg-blue-50/60" },
  { key: "issues", label: "Issues", href: "/vehicles?status=issue", tone: "bg-red-50/60" },
  { key: "completedTitles", label: "Completed Titles", href: "/vehicles?status=completed", tone: "bg-emerald-50/60" },
  { key: "titlesOut", label: "Titles Out", href: "/titles-out", tone: "bg-blue-50/60" },
] as const;

export default async function DashboardPage() {
  const [counts, recentTitles, attention, recentExpenses, outstanding, totalLoss] = await Promise.all([
    getDashboardCounts(),
    getRecentlyUpdatedTitles(),
    getTitlesNeedingAttention(),
    getRecentExpenses(),
    getOutstandingReimbursements(),
    getTotalLossCounts(),
  ]);

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dashboard</h1>
          <p className="mt-1 text-sm text-slate-500">Current title work, deadlines and reimbursement totals.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/vehicles/new" className="btn-primary">
            New Title
          </Link>
          <Link href="/expenses/new" className="btn-secondary">
            New Expense
          </Link>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {TILES.map((tile) => (
          <Link
            key={tile.key}
            href={tile.href}
            className={`card p-4 transition-colors hover:border-brand-300 ${tile.tone}`}
          >
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{tile.label}</p>
            <p className="mt-2 text-2xl font-bold text-slate-900">{counts[tile.key]}</p>
          </Link>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Link href="/expenses?reimbursement=pending" className="card p-4 transition-colors hover:border-brand-300">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Outstanding Reimbursements</p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{money(counts.outstandingAmount)}</p>
          <p className="mt-0.5 text-xs text-slate-500">{counts.outstandingReimbursements} open item(s)</p>
        </Link>
        <Link href="/expenses" className="card p-4 transition-colors hover:border-brand-300">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Expenses This Month</p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{money(counts.monthExpenses)}</p>
          <p className="mt-0.5 text-xs text-slate-500">All categories and locations</p>
        </Link>
        <div className="card p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Titles Needing Attention</p>
          <p className="mt-2 text-2xl font-bold text-slate-900">{counts.attentionTitles}</p>
          <Link href="/vehicles" className="mt-0.5 inline-block text-xs font-medium text-brand-700 hover:text-brand-800">
            Open the tracker to review
          </Link>
        </div>
      </div>

      <section className="mt-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Total Loss Tracker</h2>
            <p className="mt-0.5 text-xs text-slate-500">Insurance claims, payoffs and title handoff.</p>
          </div>
          <Link href="/total-loss" className="text-xs font-semibold text-brand-700 hover:text-brand-800">
            Open tracker
          </Link>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {TOTAL_LOSS_TILES.map((tile) => (
            <Link
              key={tile.key}
              href={tile.href}
              className="card p-4 transition-colors hover:border-brand-300"
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{tile.label}</p>
              <p className="mt-2 text-2xl font-bold text-slate-900">{totalLoss[tile.key]}</p>
            </Link>
          ))}
        </div>
      </section>

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Recently Updated Titles</h2>
            <Link href="/vehicles" className="text-xs font-semibold text-brand-700 hover:text-brand-800">
              View all
            </Link>
          </div>
          <ul className="divide-y divide-slate-100">
            {recentTitles.map((title) => (
              <li key={title.id}>
                <Link href={`/vehicles/${title.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {title.year} {title.make} {title.model}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {title.customer_name ?? "No customer"} · {title.location_name}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <StatusBadge status={title.status} />
                    <p className="mt-1 text-[10px] text-slate-400">{formatDateTime(title.updated_at)}</p>
                  </div>
                </Link>
              </li>
            ))}
            {recentTitles.length === 0 ? (
              <li className="px-5 py-8 text-sm text-slate-500">No title records yet.</li>
            ) : null}
          </ul>
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Titles Needing Attention</h2>
            <Link href="/vehicles" className="text-xs font-semibold text-brand-700 hover:text-brand-800">
              Open tracker
            </Link>
          </div>
          <ul className="divide-y divide-slate-100">
            {attention.map((title) => (
              <li key={title.id}>
                <Link href={`/vehicles/${title.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {title.year} {title.make} {title.model}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {title.customer_name ?? "No customer"} · {statusLabel(title.status)}
                    </p>
                    {title.review_note ? (
                      <p className="truncate text-[11px] text-amber-700">{title.review_note}</p>
                    ) : null}
                  </div>
                  <div className="shrink-0 text-right">
                    <StatusBadge status={title.status} />
                    <p className="mt-1 text-[10px] text-slate-400">
                      {title.complete_by ? `Due ${formatDate(title.complete_by)}` : "No deadline"}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
            {attention.length === 0 ? (
              <li className="px-5 py-8 text-sm text-slate-500">Nothing needs attention right now.</li>
            ) : null}
          </ul>
        </section>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Recent Expenses</h2>
            <Link href="/expenses" className="text-xs font-semibold text-brand-700 hover:text-brand-800">
              View all
            </Link>
          </div>
          <ul className="divide-y divide-slate-100">
            {recentExpenses.map((expense) => (
              <li key={expense.id}>
                <Link href={`/expenses/${expense.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{expense.description}</p>
                    <p className="truncate text-xs text-slate-500">
                      {formatDate(expense.expense_date)} · {expenseCategoryLabel(expense.category)} ·{" "}
                      {expense.location_name ?? "No location"}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-semibold tabular-nums text-slate-900">{money(Number(expense.amount))}</p>
                    <p className="text-[10px] text-slate-400">
                      {expense.receipt_count > 0 ? "Receipt attached" : "No receipt"}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
            {recentExpenses.length === 0 ? (
              <li className="px-5 py-8 text-sm text-slate-500">No expenses recorded yet.</li>
            ) : null}
          </ul>
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Outstanding Reimbursements</h2>
            <Link href="/expenses?reimbursement=pending" className="text-xs font-semibold text-brand-700 hover:text-brand-800">
              View all
            </Link>
          </div>
          <ul className="divide-y divide-slate-100">
            {outstanding.map((expense) => (
              <li key={expense.id}>
                <Link href={`/expenses/${expense.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{expense.description}</p>
                    <p className="truncate text-xs text-slate-500">
                      {formatDate(expense.expense_date)} ·{" "}
                      {expense.vehicles.map((vehicle) => vehicle.vin).join(", ") || expense.vin_text || "No VIN"}
                    </p>
                    <p className="text-[11px] text-slate-400">{reimbursementStatusLabel(expense.reimbursement_status)}</p>
                  </div>
                  <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{money(Number(expense.amount))}</p>
                </Link>
              </li>
            ))}
            {outstanding.length === 0 ? (
              <li className="px-5 py-8 text-sm text-slate-500">No outstanding reimbursements.</li>
            ) : null}
          </ul>
        </section>
      </div>
    </div>
  );
}
