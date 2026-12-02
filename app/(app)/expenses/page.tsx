import type { Metadata } from "next";
import Link from "next/link";
import { DownloadIcon, PlusIcon } from "@/components/Icons";
import {
  EXPENSE_CATEGORIES,
  REIMBURSEMENT_STATUSES,
  expenseCategoryLabel,
  paymentMethodLabel,
  reimbursementStatusLabel,
} from "@/lib/constants";
import { formatDate } from "@/lib/format";
import { listExpenses } from "@/lib/expenses";
import { listLocations } from "@/lib/locations";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Expenses" };

type SearchParams = Promise<{
  search?: string;
  category?: string;
  location?: string;
  reimbursement?: string;
  from?: string;
  to?: string;
  page?: string;
}>;

function money(value: string | number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(value));
}

const REIMBURSEMENT_TONES: Record<string, string> = {
  not_requested: "bg-slate-100 text-slate-600 ring-slate-200",
  pending: "bg-amber-100 text-amber-800 ring-amber-200",
  reimbursed: "bg-emerald-100 text-emerald-800 ring-emerald-200",
  denied: "bg-red-100 text-red-700 ring-red-200",
};

export default async function ExpensesPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const filters = {
    search: params.search ?? "",
    category: params.category ?? "",
    locationId: params.location ?? "",
    reimbursementStatus: params.reimbursement ?? "",
    from: params.from ?? "",
    to: params.to ?? "",
    page: Number(params.page ?? "1") || 1,
    pageSize: 25,
  };
  const [result, locations] = await Promise.all([listExpenses(filters), listLocations()]);

  function queryFor(page?: number) {
    const query = new URLSearchParams();
    if (filters.search) query.set("search", filters.search);
    if (filters.category) query.set("category", filters.category);
    if (filters.locationId) query.set("location", filters.locationId);
    if (filters.reimbursementStatus) query.set("reimbursement", filters.reimbursementStatus);
    if (filters.from) query.set("from", filters.from);
    if (filters.to) query.set("to", filters.to);
    if (page && page > 1) query.set("page", String(page));
    return query.toString();
  }

  function pageHref(page: number) {
    const query = queryFor(page);
    return query ? `/expenses?${query}` : "/expenses";
  }

  const exportHref = `/api/export/expenses${queryFor() ? `?${queryFor()}` : ""}`;

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Expenses & Reimbursements</h1>
          <p className="mt-1 text-sm text-slate-500">
            Title fees, BMV costs and general dealership expenses with receipts and reimbursement tracking.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 self-start">
          <a href={exportHref} className="btn-secondary">
            <DownloadIcon className="h-4 w-4" />
            Export Excel
          </a>
          <Link href="/expenses/new" className="btn-primary">
            <PlusIcon className="h-4 w-4" />
            New Expense
          </Link>
        </div>
      </div>

      <form method="get" className="mt-6 card p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-7">
          <input
            name="search"
            defaultValue={filters.search}
            placeholder="Description, VIN, customer, notes…"
            aria-label="Search expenses"
            className="input lg:col-span-2"
          />
          <select name="category" defaultValue={filters.category} aria-label="Filter by category" className="input">
            <option value="">All categories</option>
            {EXPENSE_CATEGORIES.map((category) => (
              <option key={category.value} value={category.value}>
                {category.label}
              </option>
            ))}
          </select>
          <select name="location" defaultValue={filters.locationId} aria-label="Filter by location" className="input">
            <option value="">All locations</option>
            {locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.location_name}
              </option>
            ))}
          </select>
          <select name="reimbursement" defaultValue={filters.reimbursementStatus} aria-label="Filter by reimbursement" className="input">
            <option value="">All reimbursement</option>
            {REIMBURSEMENT_STATUSES.map((status) => (
              <option key={status.value} value={status.value}>
                {status.label}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <button type="submit" className="btn-secondary flex-1">
              Filter
            </button>
            <Link href="/expenses" className="btn-secondary px-3">
              Clear
            </Link>
          </div>
          <div>
            <label htmlFor="expense-from" className="mb-1 block text-[11px] font-semibold text-slate-500">
              Expense from
            </label>
            <input id="expense-from" name="from" type="date" defaultValue={filters.from} className="input" title="Expense date from" />
          </div>
          <div>
            <label htmlFor="expense-to" className="mb-1 block text-[11px] font-semibold text-slate-500">
              Expense to
            </label>
            <input id="expense-to" name="to" type="date" defaultValue={filters.to} className="input" title="Expense date to" />
          </div>
        </div>
      </form>

      <div className="mt-4 card overflow-hidden">
        <div className="divide-y divide-slate-100 md:hidden">
          {result.expenses.map((expense) => (
            <Link key={expense.id} href={`/expenses/${expense.id}`} className="block px-4 py-4 hover:bg-slate-50">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">{expense.description}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatDate(expense.expense_date)} · {expenseCategoryLabel(expense.category)}
                  </p>
                </div>
                <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{money(expense.amount)}</p>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${
                    REIMBURSEMENT_TONES[expense.reimbursement_status] ?? REIMBURSEMENT_TONES.not_requested
                  }`}
                >
                  {reimbursementStatusLabel(expense.reimbursement_status)}
                </span>
                <span className="text-[11px] text-slate-500">{expense.location_name ?? "No location"}</span>
                <span className="text-[11px] text-slate-500">
                  {expense.receipt_count > 0 ? "Receipt attached" : "No receipt"}
                </span>
              </div>
              <p className="mt-1 truncate font-mono text-[10px] text-slate-400">
                {expense.vehicles.map((vehicle) => vehicle.vin).join(", ") || expense.vin_text || "No VIN"}
              </p>
            </Link>
          ))}
          {result.expenses.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-slate-500">No expenses match these filters.</p>
          ) : null}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1180px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th scope="col" className="px-3 py-3 font-semibold">Date</th>
                <th scope="col" className="px-3 py-3 font-semibold">Description</th>
                <th scope="col" className="px-3 py-3 font-semibold">Category</th>
                <th scope="col" className="px-3 py-3 font-semibold">Amount</th>
                <th scope="col" className="px-3 py-3 font-semibold">Payment</th>
                <th scope="col" className="px-3 py-3 font-semibold">Customer / VIN</th>
                <th scope="col" className="px-3 py-3 font-semibold">Location</th>
                <th scope="col" className="px-3 py-3 font-semibold">Reimbursement</th>
                <th scope="col" className="px-3 py-3 font-semibold">Receipt</th>
                <th scope="col" className="px-3 py-3 text-right font-semibold">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.expenses.map((expense) => (
                <tr key={expense.id} className="bg-white hover:bg-slate-50/80">
                  <td className="whitespace-nowrap px-3 py-3 text-slate-600">{formatDate(expense.expense_date)}</td>
                  <td className="max-w-[260px] truncate px-3 py-3 font-medium text-slate-800" title={expense.description}>
                    <Link href={`/expenses/${expense.id}`} className="hover:text-brand-600">
                      {expense.description}
                    </Link>
                  </td>
                  <td className="px-3 py-3 text-slate-600">{expenseCategoryLabel(expense.category)}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-semibold tabular-nums text-slate-900">
                    {money(expense.amount)}
                  </td>
                  <td className="px-3 py-3 text-slate-600">{paymentMethodLabel(expense.payment_method)}</td>
                  <td className="max-w-[200px] truncate px-3 py-3 text-slate-600">
                    {expense.customer_name ? <span className="block truncate">{expense.customer_name}</span> : null}
                    <span className="block truncate font-mono text-[10px] text-slate-500">
                      {expense.vehicles.map((vehicle) => vehicle.vin).join(", ") || expense.vin_text || "—"}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-slate-600">{expense.location_name ?? "—"}</td>
                  <td className="px-3 py-3">
                    <span
                      className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${
                        REIMBURSEMENT_TONES[expense.reimbursement_status] ?? REIMBURSEMENT_TONES.not_requested
                      }`}
                    >
                      {reimbursementStatusLabel(expense.reimbursement_status)}
                    </span>
                    {expense.reimbursement_date ? (
                      <p className="mt-1 text-[10px] text-slate-400">{formatDate(expense.reimbursement_date)}</p>
                    ) : null}
                  </td>
                  <td className="px-3 py-3 text-slate-600">{expense.receipt_count > 0 ? "Attached" : "—"}</td>
                  <td className="px-3 py-3 text-right">
                    <Link href={`/expenses/${expense.id}`} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
              {result.expenses.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-5 py-12 text-center text-sm text-slate-500">
                    No expenses match these filters.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col gap-3 border-t border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-500">
            {result.total === 0
              ? "No records"
              : `Showing ${(result.page - 1) * result.pageSize + 1}–${Math.min(result.page * result.pageSize, result.total)} of ${result.total}`}
          </p>
          <div className="flex items-center gap-2">
            {result.page > 1 ? (
              <Link href={pageHref(result.page - 1)} className="btn-secondary px-3 py-2 text-xs">
                Previous
              </Link>
            ) : null}
            <span className="text-xs text-slate-500">
              Page {result.page} of {result.totalPages}
            </span>
            {result.page < result.totalPages ? (
              <Link href={pageHref(result.page + 1)} className="btn-secondary px-3 py-2 text-xs">
                Next
              </Link>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
