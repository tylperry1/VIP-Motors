import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { DownloadIcon, PlusIcon, SearchIcon } from "@/components/Icons";
import { requirePageUser } from "@/lib/auth";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "@/lib/constants";
import { getExpenseTotals, listExpenses } from "@/lib/expenses";
import { formatDate, formatMoney } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Expenses" };

type SearchParams = Promise<{
  from?: string;
  to?: string;
  category?: string;
  search?: string;
  page?: string;
}>;

export default async function ExpensesPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser();
  const params = await searchParams;
  const filters = {
    from: params.from ?? "",
    to: params.to ?? "",
    category: params.category ?? "",
    search: params.search ?? "",
    page: Number(params.page ?? "1") || 1,
  };
  const [result, totals] = await Promise.all([listExpenses(filters), getExpenseTotals()]);

  const exportParams = new URLSearchParams();
  if (filters.from) exportParams.set("from", filters.from);
  if (filters.to) exportParams.set("to", filters.to);
  if (filters.category) exportParams.set("category", filters.category);
  if (filters.search) exportParams.set("search", filters.search);
  const exportHref = `/api/export/expenses?${exportParams.toString()}`;

  function pageHref(page: number) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...params, page: String(page) })) {
      if (value) query.set(key, value);
    }
    return `/expenses?${query.toString()}`;
  }

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Expenses</h1>
          <p className="mt-1 text-sm text-slate-500">Dealership expenses with optional vehicle and dealer links and receipts.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={exportHref} className="btn-secondary">
            <DownloadIcon className="h-4 w-4" /> Export Excel
          </a>
          <Link href="/expenses/new" className="btn-primary">
            <PlusIcon className="h-4 w-4" /> Add Expense
          </Link>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">This month</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{formatMoney(totals.monthTotal)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Year to date</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{formatMoney(totals.ytdTotal)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Filtered total</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{formatMoney(result.totalAmount)}</p>
        </div>
      </div>

      <form method="get" className="card mt-5 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <label htmlFor="search" className="label">Search / VIN / vehicle</label>
          <SearchIcon className="pointer-events-none absolute left-3 top-[38px] h-4 w-4 text-slate-400" />
          <input
            id="search"
            name="search"
            defaultValue={filters.search}
            className="input pl-9"
            placeholder="Description, VIN, vehicle, dealer…"
          />
        </div>
        <div>
          <label htmlFor="category" className="label">Category</label>
          <select id="category" name="category" defaultValue={filters.category} className="input">
            <option value="">All categories</option>
            {EXPENSE_CATEGORIES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="from" className="label">From</label>
          <input id="from" name="from" type="date" defaultValue={filters.from} className="input" />
        </div>
        <div>
          <label htmlFor="to" className="label">To</label>
          <input id="to" name="to" type="date" defaultValue={filters.to} className="input" />
        </div>
        <div className="flex items-end gap-2">
          <button type="submit" className="btn-primary">Filter</button>
          <Link href="/expenses" className="btn-secondary">Clear</Link>
        </div>
      </form>

      <div className="card mt-5 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Description</th>
                <th className="px-4 py-3 font-semibold">Category</th>
                <th className="px-4 py-3 text-right font-semibold">Amount</th>
                <th className="px-4 py-3 font-semibold">Payment</th>
                <th className="px-4 py-3 font-semibold">Vehicle / VIN</th>
                <th className="px-4 py-3 font-semibold">Dealer</th>
                <th className="px-4 py-3 text-center font-semibold">Receipts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.expenses.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    No expenses match these filters.
                  </td>
                </tr>
              ) : (
                result.expenses.map((expense) => (
                  <tr key={expense.id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(expense.expense_date)}</td>
                    <td className="px-4 py-3">
                      <Link href={`/expenses/${expense.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                        {expense.description}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone="slate">{EXPENSE_CATEGORIES.label(expense.category)}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold text-slate-900">
                      {formatMoney(expense.amount)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{PAYMENT_METHODS.label(expense.payment_method)}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {expense.vehicle_label || expense.vehicle_vin || expense.vin_text || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{expense.dealer_name || "—"}</td>
                    <td className="px-4 py-3 text-center text-slate-600">{expense.receipt_count}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {result.totalPages > 1 ? (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm">
            <span className="text-slate-500">
              Page {result.page} of {result.totalPages} · {result.total} expenses
            </span>
            <div className="flex gap-2">
              {result.page > 1 ? (
                <Link href={pageHref(result.page - 1)} className="btn-secondary px-3 py-1.5 text-xs">
                  Previous
                </Link>
              ) : null}
              {result.page < result.totalPages ? (
                <Link href={pageHref(result.page + 1)} className="btn-secondary px-3 py-1.5 text-xs">
                  Next
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
