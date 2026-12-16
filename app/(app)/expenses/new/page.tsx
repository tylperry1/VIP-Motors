import type { Metadata } from "next";
import Link from "next/link";
import { ExpenseForm } from "@/components/ExpenseForm";
import { requirePageUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add Expense" };

export default async function NewExpensePage() {
  await requirePageUser();
  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/expenses" className="text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Expenses
      </Link>
      <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">Add Expense</h1>
      <p className="mt-1 text-sm text-slate-500">
        Vehicle and dealer links are optional. After saving, you can upload the receipt on the expense page.
      </p>
      <div className="card mt-6 p-5 sm:p-6">
        <ExpenseForm mode="create" />
      </div>
    </div>
  );
}
