import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeftIcon } from "@/components/Icons";
import { DocumentsSection } from "@/components/DocumentsSection";
import { ExpenseForm } from "@/components/ExpenseForm";
import { RecordNotes } from "@/components/RecordNotes";
import { EXPENSE_DOCUMENT_CATEGORIES } from "@/lib/constants";
import { getExpense, getExpenseDocuments } from "@/lib/expenses";
import { listLocations } from "@/lib/locations";
import { listRecordNotes } from "@/lib/record-notes";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Expense" };
  const expense = await getExpense(id);
  return { title: expense ? expense.description : "Expense" };
}

export default async function ExpenseDetailPage({ params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const [expense, locations, documents, notes] = await Promise.all([
    getExpense(id),
    listLocations(),
    getExpenseDocuments(id),
    listRecordNotes("expense", id),
  ]);
  if (!expense) notFound();

  const documentsForClient = documents.map((document) => ({
    ...document,
    created_at: new Date(document.created_at).toISOString(),
  }));

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/expenses" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Expenses
      </Link>

      <div className="mt-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">{expense.description}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(expense.amount))} ·{" "}
          {expense.expense_date}
          {expense.source_sheet ? ` · imported from ${expense.source_sheet}` : ""}
        </p>
        {expense.needs_review ? (
          <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
            Imported record needs review: {expense.review_note ?? "check the values against the workbook."}
          </p>
        ) : null}
      </div>

      <section className="mt-5 card p-4">
        <h2 className="text-sm font-semibold text-slate-900">Linked Records</h2>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {expense.customer_id ? (
            <Link href={`/customers/${expense.customer_id}`} className="rounded-full bg-brand-50 px-2.5 py-1 font-medium text-brand-700 hover:bg-brand-100">
              {expense.customer_name ?? "Customer profile"}
            </Link>
          ) : null}
          {expense.deal_id ? (
            <Link href={`/deals/${expense.deal_id}`} className="rounded-full bg-brand-50 px-2.5 py-1 font-medium text-brand-700 hover:bg-brand-100">
              Deal record
            </Link>
          ) : null}
          {expense.total_loss_case_id ? (
            <Link href={`/total-loss/${expense.total_loss_case_id}`} className="rounded-full bg-brand-50 px-2.5 py-1 font-medium text-brand-700 hover:bg-brand-100">
              Total-loss case
            </Link>
          ) : null}
          {expense.vehicles.map((vehicle) => (
            <Link key={vehicle.id} href={`/vehicles/${vehicle.id}`} className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-200">
              {vehicle.year} {vehicle.make} {vehicle.model} · {vehicle.vin}
            </Link>
          ))}
          {!expense.customer_id && !expense.deal_id && !expense.total_loss_case_id && expense.vehicles.length === 0 ? (
            <span className="text-slate-500">General dealership expense — no linked customer or vehicle.</span>
          ) : null}
        </div>
      </section>

      <div className="mt-6">
        <RecordNotes recordType="expense" recordId={id} notes={notes} />
      </div>

      <ExpenseForm
        mode="edit"
        expenseId={expense.id}
        initial={expense}
        locations={locations.map((location) => ({
          id: location.id,
          location_name: location.location_name,
          active: location.active,
        }))}
      />

      <div className="mt-6">
        <DocumentsSection
          owner={{ type: "expense", id: expense.id }}
          documents={documentsForClient}
          categories={EXPENSE_DOCUMENT_CATEGORIES}
          heading="Receipts & Attachments"
          uploadLabel="Upload Receipt"
          emptyText="Upload the original receipt (PDF, JPG or PNG). A receipt upload never changes reimbursement status."
        />
      </div>
    </div>
  );
}
