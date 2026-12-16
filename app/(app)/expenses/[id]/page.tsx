import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { ExpenseForm } from "@/components/ExpenseForm";
import { requirePageUser } from "@/lib/auth";
import { listAttachments } from "@/lib/attachments";
import { canSupervise } from "@/lib/roles";
import { getExpense } from "@/lib/expenses";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Expense" };

type Params = Promise<{ id: string }>;

export default async function ExpenseDetailPage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const { id } = await params;
  const expense = await getExpense(id);
  if (!expense) notFound();
  const attachments = await listAttachments("expense", expense.id);

  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/expenses" className="text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Expenses
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">{expense.description}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {expense.expense_date} · {expense.vehicle_label ? `${expense.vehicle_label} · ` : ""}
        {expense.vehicle_vin || expense.vin_text || "No vehicle linked"}
        {expense.vehicle_id ? (
          <>
            {" "}
            ·{" "}
            <Link href={`/vehicles/${expense.vehicle_id}`} className="font-semibold text-brand-700">
              Open vehicle
            </Link>
          </>
        ) : null}
      </p>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[1.4fr_1fr]">
        <section className="card p-5">
          <h2 className="text-base font-semibold text-slate-900">Expense details</h2>
          <div className="mt-4">
            <ExpenseForm mode="edit" expense={expense} canDelete={canSupervise(user.role)} />
          </div>
        </section>

        <section className="card p-5">
          <h2 className="text-base font-semibold text-slate-900">Receipts &amp; attachments</h2>
          <p className="mt-1 text-xs text-slate-500">Receipts stay connected to this expense. PDF, JPG, PNG, HEIC, XLSX, XLS, CSV up to 25 MB.</p>
          <AttachmentManager entityType="expense" entityId={expense.id} initial={attachments} defaultCategory="receipt" />
        </section>
      </div>
    </div>
  );
}
