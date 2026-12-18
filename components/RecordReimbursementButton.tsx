"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { PlusCircleIcon, XIcon } from "./Icons";
import { EXPENSE_REIMBURSEMENT_METHODS } from "@/lib/constants";
import { formatDate, formatMoney } from "@/lib/format";

type EmployeeOption = { id: string; name: string };

type OpenExpense = {
  id: string;
  expense_date: string;
  description: string;
  business_purpose: string | null;
  category: string;
  amount: number;
  reimbursed_amount: number;
  outstanding_amount: number;
  dealership_location: string | null;
};

export function RecordReimbursementButton({
  employees,
  defaultUserId,
  defaultExpenseId,
  today,
  className = "",
  label = "Record Reimbursement",
}: {
  employees: EmployeeOption[];
  defaultUserId?: string;
  defaultExpenseId?: string;
  today: string;
  className?: string;
  label?: string;
}) {
  const router = useRouter();
  const initialUser =
    defaultUserId && employees.some((employee) => employee.id === defaultUserId)
      ? defaultUserId
      : employees[0]?.id ?? "";
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState(initialUser);
  const [openExpenses, setOpenExpenses] = useState<OpenExpense[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [datePaid, setDatePaid] = useState(today);
  const [paymentMethod, setPaymentMethod] = useState("check");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = useMemo(
    () =>
      Math.round(
        Object.values(selected).reduce((sum, value) => {
          const num = Number(value);
          return sum + (Number.isFinite(num) ? num : 0);
        }, 0) * 100,
      ) / 100,
    [selected],
  );

  useEffect(() => {
    if (!open || !userId) {
      setOpenExpenses([]);
      return;
    }
    let active = true;
    setLoading(true);
    const params = new URLSearchParams({ userId, includeOpen: "1" });
    if (defaultExpenseId) params.set("expenseId", defaultExpenseId);
    fetch(`/api/expenses/reimbursements?${params.toString()}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return { open_expenses: [] as OpenExpense[] };
        return (await response.json().catch(() => ({ open_expenses: [] }))) as { open_expenses?: OpenExpense[] };
      })
      .then((data) => {
        if (!active) return;
        const list = data.open_expenses ?? [];
        setOpenExpenses(list);
        if (defaultExpenseId) {
          const match = list.find((item) => item.id === defaultExpenseId);
          if (match) setSelected({ [match.id]: match.outstanding_amount.toFixed(2) });
        }
      })
      .catch(() => {
        if (active) setOpenExpenses([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, userId, defaultExpenseId]);

  function openModal() {
    setUserId(initialUser);
    setSelected({});
    setDatePaid(today);
    setPaymentMethod("check");
    setReference("");
    setNotes("");
    setError(null);
    setOpen(true);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    const allocations = Object.entries(selected)
      .filter(([, value]) => value.trim() !== "")
      .map(([expenseId, value]) => ({ expenseId, amount: Number(value) }));
    if (allocations.length === 0) {
      setError("Select at least one approved expense to reimburse.");
      return;
    }
    if (allocations.some((item) => !Number.isFinite(item.amount) || item.amount <= 0)) {
      setError("Each allocation must be greater than zero.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/expenses/reimbursements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          amount: total,
          date_paid: datePaid,
          payment_method: paymentMethod,
          reference_number: reference,
          notes,
          allocations,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Could not record the reimbursement.");
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        disabled={employees.length === 0}
        className={`btn-primary w-full sm:w-auto ${className}`}
      >
        <PlusCircleIcon />
        {label}
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close reimbursement form"
            className="absolute inset-0 cursor-default"
            onClick={() => {
              if (!submitting) setOpen(false);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-reimbursement-title"
            className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-xl sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="record-reimbursement-title" className="text-lg font-bold text-slate-900">
                  Record Expense Reimbursement
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Reimbursements are tracked separately from wages and payroll. Partial and multiple payments are allowed.
                </p>
              </div>
              <button
                type="button"
                className="icon-button shrink-0"
                aria-label="Close"
                onClick={() => setOpen(false)}
                disabled={submitting}
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            {error ? (
              <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </div>
            ) : null}

            <form onSubmit={submit} className="mt-4 space-y-4">
              {employees.length > 1 ? (
                <div>
                  <label htmlFor="reimbursement-employee" className="label">
                    Employee
                  </label>
                  <select
                    id="reimbursement-employee"
                    className="input"
                    value={userId}
                    onChange={(event) => {
                      setUserId(event.target.value);
                      setSelected({});
                    }}
                    disabled={submitting}
                    required
                  >
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <p className="text-sm text-slate-600">
                  Employee: <strong className="text-slate-900">{employees[0]?.name}</strong>
                </p>
              )}

              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Approved expenses to reimburse</p>
                {loading ? (
                  <p className="mt-2 text-xs text-slate-500">Loading approved expenses…</p>
                ) : openExpenses.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">No approved expenses with an outstanding balance.</p>
                ) : (
                  <div className="mt-2 space-y-2">
                    {openExpenses.map((expense) => {
                      const checked = Object.prototype.hasOwnProperty.call(selected, expense.id);
                      return (
                        <div key={expense.id} className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs">
                          <label className="flex min-h-[32px] items-start gap-2">
                            <input
                              type="checkbox"
                              className="mt-0.5 h-4 w-4 rounded border-slate-300"
                              checked={checked}
                              disabled={submitting}
                              onChange={(event) => {
                                setSelected((current) => {
                                  const next = { ...current };
                                  if (event.target.checked) next[expense.id] = expense.outstanding_amount.toFixed(2);
                                  else delete next[expense.id];
                                  return next;
                                });
                              }}
                            />
                            <span className="min-w-0">
                              <span className="block font-semibold text-slate-900">{expense.description}</span>
                              <span className="mt-0.5 block text-slate-600">
                                {formatDate(expense.expense_date)} · {expense.dealership_location || "Unassigned"} · Expense{" "}
                                {formatMoney(expense.amount)} · Paid {formatMoney(expense.reimbursed_amount)} ·{" "}
                                <strong className="text-slate-900">Outstanding {formatMoney(expense.outstanding_amount)}</strong>
                              </span>
                            </span>
                          </label>
                          {checked ? (
                            <div className="mt-2 flex items-center gap-2">
                              <label htmlFor={`reimb-alloc-${expense.id}`} className="text-[11px] font-semibold text-slate-600">
                                Amount applied
                              </label>
                              <input
                                id={`reimb-alloc-${expense.id}`}
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                min="0.01"
                                max={expense.outstanding_amount}
                                className="input h-9 max-w-[140px] py-1 text-sm"
                                value={selected[expense.id] ?? ""}
                                disabled={submitting}
                                onChange={(event) =>
                                  setSelected((current) => ({ ...current, [expense.id]: event.target.value }))
                                }
                              />
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                <span className="text-slate-600">Reimbursement total: </span>
                <strong className="text-slate-900">{formatMoney(total)}</strong>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="reimbursement-date" className="label">
                    Payment date
                  </label>
                  <input
                    id="reimbursement-date"
                    type="date"
                    className="input"
                    value={datePaid}
                    onChange={(event) => setDatePaid(event.target.value)}
                    required
                    disabled={submitting}
                  />
                </div>
                <div>
                  <label htmlFor="reimbursement-method" className="label">
                    Payment method
                  </label>
                  <select
                    id="reimbursement-method"
                    className="input"
                    value={paymentMethod}
                    onChange={(event) => setPaymentMethod(event.target.value)}
                    required
                    disabled={submitting}
                  >
                    {EXPENSE_REIMBURSEMENT_METHODS.items.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="reimbursement-reference" className="label">
                  Reference number (optional)
                </label>
                <input
                  id="reimbursement-reference"
                  className="input"
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  disabled={submitting}
                  placeholder="Check number or transfer reference"
                />
              </div>
              <div>
                <label htmlFor="reimbursement-notes" className="label">
                  Notes (optional)
                </label>
                <textarea
                  id="reimbursement-notes"
                  className="input min-h-[70px]"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  disabled={submitting}
                />
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                <button type="button" className="btn-secondary" onClick={() => setOpen(false)} disabled={submitting}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={submitting || total <= 0}>
                  {submitting ? "Saving…" : "Record Reimbursement"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
