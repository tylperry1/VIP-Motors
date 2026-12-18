import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { BulkActionBar, BulkSelectCell, BulkSelectCheckbox, BulkSelectHeader, BulkSelectionProvider } from "@/components/BulkSelection";
import { DownloadIcon, PlusIcon, SearchIcon } from "@/components/Icons";
import { RecordLocationFilter } from "@/components/RecordLocationFilter";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import { EXPENSE_CATEGORIES, EXPENSE_STATUSES, PAYMENT_METHODS } from "@/lib/constants";
import {
  canSuperviseExpenses,
  getExpenseTotals,
  listExpenseFilterOptions,
  listExpenses,
  type ExpenseAccessActor,
} from "@/lib/expenses";
import { formatDate, formatMoney } from "@/lib/format";
import { resolveLocationFilter } from "@/lib/location-filter";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Expenses" };

type SearchParams = Promise<{
  view?: string;
  from?: string;
  to?: string;
  category?: string;
  search?: string;
  vehicleId?: string;
  vin?: string;
  location?: string;
  locations?: string | string[];
  payment_method?: string;
  paymentMethod?: string;
  customerId?: string;
  status?: string;
  employeeId?: string;
  mine?: string;
  page?: string;
}>;

const VIEWS = [
  { value: "all", label: "All Expenses" },
  { value: "vehicle", label: "Vehicle-Related Expenses" },
  { value: "general", label: "General Dealership Expenses" },
] as const;

export default async function ExpensesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const actor: ExpenseAccessActor = {
    id: user.id,
    role: user.role,
    permissions: access.permissions,
    master: access.master,
    allLocations: access.allLocations,
    locationIds: access.locationIds,
  };
  const supervisor = canSuperviseExpenses(actor);
  const canExport = accessHas(access, "expenses:export");
  const params = await searchParams;
  const location = await resolveLocationFilter(params.locations);
  const view = VIEWS.some((entry) => entry.value === params.view) ? (params.view as string) : "all";
  const status = params.status && EXPENSE_STATUSES.values.includes(params.status) ? params.status : "";
  const mine = params.mine === "1";
  const showMine = mine || !supervisor;
  const employeeId = supervisor ? (mine ? "" : params.employeeId ?? "") : user.id;
  const filters = {
    view,
    from: params.from ?? "",
    to: params.to ?? "",
    category: params.category ?? "",
    search: params.search ?? "",
    vehicleId: params.vehicleId ?? "",
    vin: params.vin ?? "",
    location: params.location ?? "",
    locationScope: location.scope,
    paymentMethod: params.payment_method ?? params.paymentMethod ?? "",
    customerId: params.customerId ?? "",
    employeeId: employeeId || undefined,
    status,
    employeeOnly: mine ? false : supervisor ? Boolean(employeeId) : true,
    mineUserId: mine && supervisor ? user.id : undefined,
    page: Number(params.page ?? "1") || 1,
  };
  const [result, totals, filterOptions] = await Promise.all([
    listExpenses(filters),
    getExpenseTotals(location.scope, supervisor ? employeeId || null : user.id),
    listExpenseFilterOptions(location.scope),
  ]);
  const canArchive = canBulkArchive(user.role, "expense");
  const canDeletePermanent = canBulkPermanentDelete(user.role);
  const bulkItems = result.expenses.map((expense) => ({
    id: expense.id,
    label: expense.description,
    detail: `${formatDate(expense.expense_date)} · ${formatMoney(expense.amount)}`,
  }));

  const exportParams = new URLSearchParams();
  for (const key of ["view", "from", "to", "category", "search", "vehicleId", "vin", "location", "customerId"] as const) {
    if (filters[key]) exportParams.set(key, filters[key]);
  }
  if (filters.paymentMethod) exportParams.set("payment_method", filters.paymentMethod);
  if (status) exportParams.set("status", status);
  if (employeeId) exportParams.set("employeeId", employeeId);
  if (supervisor && filters.employeeOnly) exportParams.set("employees", "1");
  for (const token of location.pageTokens) exportParams.append("locations", token);
  const exportHref = `/api/export/expenses?${exportParams.toString()}`;
  const exportPdfHref = `/api/export/expenses?format=pdf&${exportParams.toString()}`;

  function queryHref(overrides: Record<string, string>) {
    const query = new URLSearchParams();
    const merged: Record<string, string | undefined> = {
      view,
      from: filters.from,
      to: filters.to,
      category: filters.category,
      search: filters.search,
      vehicleId: filters.vehicleId,
      vin: filters.vin,
      location: filters.location,
      payment_method: filters.paymentMethod,
      customerId: filters.customerId,
      status,
      employeeId: supervisor ? employeeId : "",
      mine: mine ? "1" : "",
      page: undefined,
      ...overrides,
    };
    for (const [key, value] of Object.entries(merged)) {
      if (value) query.set(key, value);
    }
    for (const token of location.pageTokens) query.append("locations", token);
    return `/expenses${query.toString() ? `?${query.toString()}` : ""}`;
  }

  function pageHref(page: number) {
    return queryHref({ page: String(page) });
  }

  function viewHref(nextView: string) {
    return queryHref({ view: nextView, page: "" });
  }

  return (
    <BulkSelectionProvider
      recordType="expense"
      items={bulkItems}
      canArchive={canArchive}
      canDeletePermanent={canDeletePermanent}
    >
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {showMine ? "My Expenses" : "Expenses"}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {showMine
              ? `Expenses you recorded. Showing ${location.label}.`
              : `One central expense database shared with vehicle records, receipts and the weekly summary. Showing ${location.label}.`}
          </p>
        </div>
        <div className="action-group w-full lg:w-auto lg:shrink-0 lg:justify-end">
          <Link href="/expenses/new" className="btn-primary w-full min-[420px]:w-auto">
            <PlusIcon /> Add Expense
          </Link>
          {canExport ? (
            <>
              <a href={exportHref} className="btn-secondary w-full min-[420px]:w-auto">
                <DownloadIcon /> Export Excel
              </a>
              <a href={exportPdfHref} className="btn-secondary w-full min-[420px]:w-auto">
                <DownloadIcon /> Export PDF
              </a>
            </>
          ) : null}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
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

      <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Expense views">
        {VIEWS.map((item) => (
          <Link
            key={item.value}
            href={viewHref(item.value)}
            role="tab"
            aria-selected={view === item.value}
            className={view === item.value ? "btn-primary" : "btn-secondary"}
          >
            {item.label}
          </Link>
        ))}
      </div>

      <form method="get" className="card mt-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
        {view !== "all" ? <input type="hidden" name="view" value={view} /> : null}
        {mine ? <input type="hidden" name="mine" value="1" /> : null}
        <div className="relative sm:col-span-2">
          <label htmlFor="search" className="label">Search / description / vehicle</label>
          <SearchIcon className="pointer-events-none absolute left-3 top-[38px] h-4 w-4 text-slate-400" />
          <input
            id="search"
            name="search"
            defaultValue={filters.search}
            className="input pl-9"
            placeholder="Description, VIN, vehicle ID, dealer, notes…"
          />
        </div>
        <div>
          <label htmlFor="vin" className="label">VIN</label>
          <input
            id="vin"
            name="vin"
            defaultValue={filters.vin}
            className="input font-mono uppercase"
            placeholder="VIN"
          />
        </div>
        <div>
          <label htmlFor="vehicleId" className="label">Vehicle</label>
          <select id="vehicleId" name="vehicleId" defaultValue={filters.vehicleId} className="input">
            <option value="">All vehicles</option>
            {filterOptions.vehicles.map((vehicle) => (
              <option key={vehicle.id} value={vehicle.id}>
                {vehicle.label} · {vehicle.vin}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="customerId" className="label">Customer</label>
          <select id="customerId" name="customerId" defaultValue={filters.customerId} className="input">
            <option value="">All customers</option>
            {filterOptions.customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name || customer.customer_number}
              </option>
            ))}
          </select>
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
          <label htmlFor="payment_method" className="label">Payment method</label>
          <select id="payment_method" name="payment_method" defaultValue={filters.paymentMethod} className="input">
            <option value="">All payment methods</option>
            {PAYMENT_METHODS.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="status" className="label">Status</label>
          <select id="status" name="status" defaultValue={status} className="input">
            <option value="">All statuses</option>
            {EXPENSE_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        {supervisor && params.employeeId ? <input type="hidden" name="employeeId" value={params.employeeId} /> : null}
        <RecordLocationFilter
          locations={location.locations}
          selected={location.pageTokens}
          clearHref="/expenses"
          idPrefix="expenses-location"
        />
        {filters.location ? <input type="hidden" name="location" value={filters.location} /> : null}
        <div>
          <label htmlFor="from" className="label">From</label>
          <input id="from" name="from" type="date" defaultValue={filters.from} className="input" />
        </div>
        <div>
          <label htmlFor="to" className="label">To</label>
          <input id="to" name="to" type="date" defaultValue={filters.to} className="input" />
        </div>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
          <button type="submit" className="btn-primary">Filter</button>
          <Link href="/expenses" className="btn-secondary">Clear filters</Link>
          <span className="ml-auto self-center text-xs text-slate-500">
            {result.total} expense{result.total === 1 ? "" : "s"} match · {location.label}
          </span>
        </div>
      </form>

      <BulkActionBar />

      <div className="mt-4 space-y-3 lg:hidden">
        {result.expenses.length === 0 ? (
          <div className="card p-6 text-center text-sm text-slate-500">No expenses match these filters.</div>
        ) : (
          result.expenses.map((expense) => (
            <article key={expense.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-1">
                  <BulkSelectCheckbox id={expense.id} label={expense.description} />
                  <div className="min-w-0">
                  <Link
                    href={`/expenses/${expense.id}`}
                    className="inline-flex min-h-[44px] items-center text-base font-bold leading-snug text-slate-900 hover:text-brand-700"
                  >
                    {expense.description}
                  </Link>
                  <p className="mt-1 text-xs text-slate-500">
                    {formatDate(expense.expense_date)} · {PAYMENT_METHODS.label(expense.payment_method)}
                  </p>
                  </div>
                </div>
                <p className="shrink-0 text-lg font-extrabold text-slate-900">{formatMoney(expense.amount)}</p>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge tone={EXPENSE_STATUSES.tone(expense.status)}>{EXPENSE_STATUSES.label(expense.status)}</Badge>
                <Badge tone="slate">{EXPENSE_CATEGORIES.label(expense.category)}</Badge>
                {expense.employee_name ? <Badge tone="blue">{expense.employee_name}</Badge> : null}
                {expense.vehicle_id ? (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Vehicle
                  </span>
                ) : (
                  <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand-700">
                    General
                  </span>
                )}
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer</dt>
                  <dd className="mt-0.5 break-words text-slate-700">
                    {expense.linked_customer_id ? (
                      <Link
                        href={`/customers/${expense.linked_customer_id}`}
                        className="inline-flex min-h-[44px] items-center font-medium text-brand-700 hover:text-brand-600"
                      >
                        {expense.customer_name || "Customer"}
                      </Link>
                    ) : (
                      expense.customer_name || "—"
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Vehicle / VIN</dt>
                  <dd className="mt-0.5 break-words text-slate-700">
                    {expense.vehicle_label || expense.vehicle_vin || expense.vin_text || "—"}
                    {expense.vehicle_id && (expense.vehicle_label || expense.vehicle_vin) ? (
                      <span className="block break-all font-mono text-xs text-slate-500">
                        {expense.vehicle_vin ?? expense.vin_text}
                      </span>
                    ) : null}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dealership location</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{expense.dealership_location || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dealer</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{expense.dealer_name || "—"}</dd>
                </div>
              </dl>

              <div className="mt-3 flex items-center justify-between gap-2">
                <Link href={`/expenses/${expense.id}`} className="btn-tertiary btn-sm">
                  {expense.receipt_count > 0
                    ? `${expense.receipt_count} receipt${expense.receipt_count === 1 ? "" : "s"}`
                    : "No receipts"}
                </Link>
                <Link href={`/expenses/${expense.id}`} className="btn-secondary btn-sm">
                  Open expense
                </Link>
              </div>
            </article>
          ))
        )}
        {result.totalPages > 1 ? (
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="text-slate-500">
              Page {result.page} of {result.totalPages} · {result.total} expenses
            </span>
            <div className="flex gap-2">
              {result.page > 1 ? (
                <Link href={pageHref(result.page - 1)} className="btn-secondary btn-sm">
                  Previous
                </Link>
              ) : null}
              {result.page < result.totalPages ? (
                <Link href={pageHref(result.page + 1)} className="btn-secondary btn-sm">
                  Next
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      <div className="card mt-4 hidden overflow-hidden lg:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1220px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <BulkSelectHeader />
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Description</th>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Category</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Amount</th>
                <th className="px-4 py-3 font-semibold">Payment</th>
                <th className="px-4 py-3 font-semibold">Vehicle / VIN</th>
                <th className="px-4 py-3 font-semibold">Dealership location</th>
                <th className="px-4 py-3 font-semibold">Dealer</th>
                <th className="px-4 py-3 text-center font-semibold">Receipts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.expenses.length === 0 ? (
                <tr>
                  <td colSpan={canArchive ? 12 : 11} className="px-4 py-10 text-center text-slate-500">
                    No expenses match these filters.
                  </td>
                </tr>
              ) : (
                result.expenses.map((expense) => (
                  <tr key={expense.id} className="hover:bg-slate-50/70">
                    <BulkSelectCell id={expense.id} label={expense.description} />
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(expense.expense_date)}</td>
                    <td className="px-4 py-3">
                      <Link href={`/expenses/${expense.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                        {expense.description}
                      </Link>
                      {expense.vehicle_id ? (
                        <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          Vehicle
                        </span>
                      ) : (
                        <span className="ml-2 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand-700">
                          General
                        </span>
                      )}
                      {expense.employee_name ? (
                        <span className="mt-0.5 block text-xs text-slate-500">Submitted by {expense.employee_name}</span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {expense.linked_customer_id ? (
                        <Link
                          href={`/customers/${expense.linked_customer_id}`}
                          className="font-medium text-brand-700 hover:text-brand-600"
                        >
                          {expense.customer_name || "Customer"}
                        </Link>
                      ) : (
                        expense.customer_name || "—"
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone="slate">{EXPENSE_CATEGORIES.label(expense.category)}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={EXPENSE_STATUSES.tone(expense.status)}>{EXPENSE_STATUSES.label(expense.status)}</Badge>
                      {expense.reimbursed_amount > 0 ? (
                        <span className="mt-0.5 block text-[11px] text-slate-500">
                          {formatMoney(expense.reimbursed_amount)} reimbursed
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold text-slate-900">
                      {formatMoney(expense.amount)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{PAYMENT_METHODS.label(expense.payment_method)}</td>
                    <td className="px-4 py-3 text-slate-600">
                      <div>{expense.vehicle_label || expense.vehicle_vin || expense.vin_text || "—"}</div>
                      {expense.vehicle_id && (expense.vehicle_label || expense.vehicle_vin) ? (
                        <div className="font-mono text-xs text-slate-500">
                          {expense.vehicle_vin ?? expense.vin_text}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{expense.dealership_location || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{expense.dealer_name || "—"}</td>
                    <td className="px-4 py-3 text-center text-slate-600">
                      <Link href={`/expenses/${expense.id}`} className="font-semibold text-brand-700">
                        {expense.receipt_count > 0 ? `${expense.receipt_count} receipt${expense.receipt_count === 1 ? "" : "s"}` : "None"}
                      </Link>
                    </td>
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
                <Link href={pageHref(result.page - 1)} className="btn-secondary btn-sm">
                  Previous
                </Link>
              ) : null}
              {result.page < result.totalPages ? (
                <Link href={pageHref(result.page + 1)} className="btn-secondary btn-sm">
                  Next
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
    </BulkSelectionProvider>
  );
}
