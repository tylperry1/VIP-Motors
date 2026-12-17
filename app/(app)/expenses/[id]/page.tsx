import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExpenseForm } from "@/components/ExpenseForm";
import { ReceiptManager } from "@/components/ReceiptManager";
import { requirePageUser } from "@/lib/auth";
import { listAttachments } from "@/lib/attachments";
import { canSupervise, isAdminRole } from "@/lib/roles";
import { getExpense } from "@/lib/expenses";
import { formatDate, formatMoney } from "@/lib/format";
import { locationScopeMatches, resolveLocationFilter } from "@/lib/location-filter";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "@/lib/constants";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Expense" };

type Params = Promise<{ id: string }>;

export default async function ExpenseDetailPage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const { id } = await params;
  const location = await resolveLocationFilter();
  const expense = await getExpense(id);
  if (!expense) notFound();
  if (!locationScopeMatches(location.scope, expense.dealership_location_id)) notFound();
  const attachments = await listAttachments("expense", expense.id);

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/expenses" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Expenses
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">{expense.description}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {formatDate(expense.expense_date)} · {EXPENSE_CATEGORIES.label(expense.category)} ·{" "}
        {formatMoney(expense.amount)} · {PAYMENT_METHODS.label(expense.payment_method)}
      </p>
      <p className="mt-1 text-sm text-slate-500">
        {expense.linked_customer_id ? (
          <>
            Customer:{" "}
            <Link href={`/customers/${expense.linked_customer_id}`} className="font-semibold text-brand-700">
              {expense.customer_name || "Customer"}
            </Link>
            {" · "}
          </>
        ) : null}
        {expense.vehicle_label ? `${expense.vehicle_label} · ` : ""}
        {expense.vehicle_vin || expense.vin_text || "No vehicle linked"}
        {expense.vehicle_id ? (
          <>
            {" "}
            ·{" "}
            <Link href={`/vehicles/${expense.vehicle_id}#expenses`} className="font-semibold text-brand-700">
              Open vehicle
            </Link>
          </>
        ) : null}
      </p>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[1.15fr_1fr]">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-semibold text-slate-900">Expense details</h2>
          <div className="mt-4">
            <ExpenseForm mode="edit" expense={expense} canDelete={canSupervise(user.role)} />
          </div>
        </section>

        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-semibold text-slate-900">Receipts</h2>
          <p className="mt-1 text-xs text-slate-500">
            Upload screenshots, camera photos, scanned receipts or PDFs. Multiple receipts stay attached to this expense.
            JPG, JPEG, PNG, HEIC or PDF up to 25 MB each.
          </p>
          <ReceiptManager
            entityId={expense.id}
            initial={attachments}
            canDeletePermanent={isAdminRole(user.role)}
          />
        </section>
      </div>
    </div>
  );
}
