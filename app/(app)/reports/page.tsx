import type { Metadata } from "next";
import Link from "next/link";
import { DownloadIcon, FileIcon, ReceiptIcon } from "@/components/Icons";
import { requirePageUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Reports & Exports" };

export default async function ReportsPage() {
  await requirePageUser();

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Reports & Exports</h1>
      <p className="mt-1 text-sm text-slate-500">
        Download current records as Excel workbooks. Filters on the source list are respected when provided.
      </p>

      <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2">
        <section className="card p-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
            <FileIcon className="h-5 w-5" />
          </span>
          <h2 className="mt-3 text-base font-semibold text-slate-900">Title Records</h2>
          <p className="mt-1 text-sm text-slate-500">
            VIN, customer, deal, location, BMV state, title status and dates for every title record.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href="/api/export/vehicles" className="btn-primary">
              <DownloadIcon className="h-4 w-4" />
              Export All Titles
            </a>
            <Link href="/vehicles" className="btn-secondary">
              Filter first
            </Link>
          </div>
        </section>

        <section className="card p-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
            <ReceiptIcon className="h-5 w-5" />
          </span>
          <h2 className="mt-3 text-base font-semibold text-slate-900">Expenses</h2>
          <p className="mt-1 text-sm text-slate-500">
            Expense date, category, amount, customer, vehicle, location and reimbursement status.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href="/api/export/expenses" className="btn-primary">
              <DownloadIcon className="h-4 w-4" />
              Export All Expenses
            </a>
            <Link href="/expenses" className="btn-secondary">
              Filter first
            </Link>
          </div>
        </section>
      </div>

      <div className="mt-5 card p-5 text-sm text-slate-600">
        Customer, document and total-loss reports are available from their record views. Open a customer profile to
        review or print its history, or use Documents & Receipts for the central file list.
      </div>
    </div>
  );
}
