import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeftIcon } from "@/components/Icons";
import { DocumentsSection } from "@/components/DocumentsSection";
import { ExpenseForm } from "@/components/ExpenseForm";
import { EXPENSE_DOCUMENT_CATEGORIES } from "@/lib/constants";
import { getExpense, getExpenseDocuments } from "@/lib/expenses";
import { listLocations } from "@/lib/locations";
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

  const [expense, locations, documents] = await Promise.all([
    getExpense(id),
    listLocations(),
    getExpenseDocuments(id),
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
