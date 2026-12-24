"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Badge } from "./Badge";
import type { CustomerProfileExpense } from "@/lib/customers";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "@/lib/constants";
import { formatDate, formatMoney } from "@/lib/format";

export function CustomerExpensesWorkspace({
  customerId,
  expenses,
}: {
  customerId: string;
  expenses: CustomerProfileExpense[];
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [dealership, setDealership] = useState("");
  const [vehicle, setVehicle] = useState("");

  const dealerships = useMemo(
    () => Array.from(new Set(expenses.map((expense) => expense.dealership_location).filter(Boolean) as string[])).sort(),
    [expenses],
  );
  const vehicles = useMemo(
    () => Array.from(new Map(expenses.filter((e) => e.vehicle_id).map((e) => [e.vehicle_id!, e.vehicle_label || "Vehicle"])).entries()),
    [expenses],
  );
  const totalAll = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return expenses.filter((expense) => {
      if (category && expense.category !== category) return false;
      if (dealership && expense.dealership_location !== dealership) return false;
      if (vehicle && expense.vehicle_id !== vehicle) return false;
      if (!term) return true;
      return [expense.description, expense.category, expense.amount, expense.expense_date, expense.vehicle_label, expense.vehicle_vin, expense.vin_text, expense.deal_number, expense.dealership_location, expense.employee_name, expense.dealer_name, expense.notes]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [expenses, search, category, dealership, vehicle]);
  const filteredTotal = filtered.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const hasFilters = Boolean(search.trim() || category || dealership || vehicle);

  return (
    <section className="mt-5" aria-label="Expenses" data-customer-expenses-workspace>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Expenses</h2>
          <p className="mt-1 text-sm text-slate-500">Customer expenses, including vehicle-related costs for this customer&apos;s vehicles. Employee expenses are kept separate.</p>
        </div>
        <Link href={`/expenses/new?customerId=${customerId}`} className="btn-primary w-full text-center sm:w-auto">Add Expense</Link>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:max-w-md">
        <div className="card px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Total customer expenses</p>
          <p className="mt-0.5 text-lg font-extrabold text-slate-900">{formatMoney(totalAll)}</p>
        </div>
        <div className="card px-3 py-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{hasFilters ? "Filtered total" : "Expense records"}</p>
          <p className="mt-0.5 text-lg font-extrabold text-slate-900">{hasFilters ? formatMoney(filteredTotal) : expenses.length}</p>
        </div>
      </div>

      {expenses.length > 0 ? (
        <div className="card mt-4 p-3 sm:p-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <label htmlFor="expense-search" className="label">Search expenses</label>
              <input id="expense-search" className="input" placeholder="Description, vehicle, deal, employee, receipt…" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            <div>
              <label htmlFor="expense-filter-category" className="label">Category</label>
              <select id="expense-filter-category" className="input" value={category} onChange={(event) => setCategory(event.target.value)}>
                <option value="">All categories</option>
                {EXPENSE_CATEGORIES.items.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="expense-filter-dealership" className="label">Dealership</label>
              <select id="expense-filter-dealership" className="input" value={dealership} onChange={(event) => setDealership(event.target.value)}>
                <option value="">All dealerships</option>
                {dealerships.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="expense-filter-vehicle" className="label">Vehicle</label>
              <select id="expense-filter-vehicle" className="input" value={vehicle} onChange={(event) => setVehicle(event.target.value)}>
                <option value="">All vehicles</option>
                {vehicles.map(([id, label]) => (
                  <option key={id} value={id}>{label}</option>
                ))}
              </select>
            </div>
          </div>
          {hasFilters ? (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>{filtered.length} of {expenses.length} expenses match.</span>
              <button type="button" className="font-semibold text-brand-700 hover:text-brand-600" onClick={() => { setSearch(""); setCategory(""); setDealership(""); setVehicle(""); }}>Clear filters</button>
            </div>
          ) : null}
        </div>
      ) : null}

      {expenses.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No expenses are associated with this customer yet.</div>
      ) : filtered.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No expenses match these filters.</div>
      ) : (
        <>
          <div className="mt-4 space-y-3 lg:hidden">
            {filtered.map((expense) => (
              <article key={expense.id} className="card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link href={`/expenses/${expense.id}`} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-slate-900 hover:text-brand-700">
                      {expense.description}
                    </Link>
                    <p className="text-xs text-slate-500">{formatDate(expense.expense_date)} · {PAYMENT_METHODS.label(expense.payment_method)}</p>
                  </div>
                  <p className="shrink-0 text-base font-extrabold text-slate-900">{formatMoney(expense.amount)}</p>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Category</dt>
                    <dd className="mt-0.5"><Badge tone="slate">{EXPENSE_CATEGORIES.label(expense.category)}</Badge></dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Deal number</dt>
                    <dd className="mt-0.5 text-slate-700">{expense.deal_number || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dealership</dt>
                    <dd className="mt-0.5 text-slate-700">{expense.dealership_location || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Employee</dt>
                    <dd className="mt-0.5 text-slate-700">{expense.employee_name || "—"}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Vehicle / VIN</dt>
                    <dd className="mt-0.5 text-slate-700">
                      {expense.vehicle_id ? (
                        <Link href={`/vehicles/${expense.vehicle_id}#expenses`} className="font-semibold text-brand-700">{expense.vehicle_label || "Vehicle"}</Link>
                      ) : expense.vehicle_label || "No vehicle"}
                      <span className="block break-all font-mono text-xs text-slate-500">{expense.vehicle_vin || expense.vin_text || ""}</span>
                    </dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href={`/expenses/${expense.id}`} className="btn-secondary btn-sm">Edit / View Expense</Link>
                  {expense.receipt_id ? (
                    <a href={`/api/attachments/${expense.receipt_id}/file`} target="_blank" rel="noopener noreferrer" className="btn-secondary btn-sm">View Receipt{expense.receipt_count > 1 ? ` (${expense.receipt_count})` : ""}</a>
                  ) : <span className="text-xs text-slate-500">No receipt</span>}
                </div>
              </article>
            ))}
          </div>

          <div className="card mt-4 hidden overflow-hidden lg:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1120px] text-left text-sm" data-customer-expense-table>
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2.5 font-semibold">Expense</th>
                    <th className="px-3 py-2.5 font-semibold">Date</th>
                    <th className="px-3 py-2.5 font-semibold">Category</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
                    <th className="px-3 py-2.5 font-semibold">Vehicle</th>
                    <th className="px-3 py-2.5 font-semibold">Deal Number</th>
                    <th className="px-3 py-2.5 font-semibold">Dealership</th>
                    <th className="px-3 py-2.5 font-semibold">Employee</th>
                    <th className="px-3 py-2.5 font-semibold">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((expense) => (
                    <tr key={expense.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <Link href={`/expenses/${expense.id}`} className="font-medium text-slate-900 hover:text-brand-700">{expense.description}</Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{formatDate(expense.expense_date)}</td>
                      <td className="px-3 py-2.5"><Badge tone="slate">{EXPENSE_CATEGORIES.label(expense.category)}</Badge></td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-slate-900">{formatMoney(expense.amount)}</td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {expense.vehicle_id ? (
                          <Link href={`/vehicles/${expense.vehicle_id}#expenses`} className="text-brand-700 hover:text-brand-600">{expense.vehicle_label || "Vehicle"}</Link>
                        ) : expense.vehicle_label || "—"}
                        <span className="block font-mono text-[11px] text-slate-500">{expense.vehicle_vin || expense.vin_text || ""}</span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{expense.deal_number || "—"}</td>
                      <td className="px-3 py-2.5 text-slate-600">{expense.dealership_location || "—"}</td>
                      <td className="px-3 py-2.5 text-slate-600">{expense.employee_name || "—"}</td>
                      <td className="px-3 py-2.5">
                        {expense.receipt_id ? (
                          <a href={`/api/attachments/${expense.receipt_id}/file`} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-brand-700 hover:text-brand-600">View{expense.receipt_count > 1 ? ` (${expense.receipt_count})` : ""}</a>
                        ) : <span className="text-xs text-slate-400">None</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
