import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DocumentsSection } from "@/components/DocumentsSection";
import { RecordNotes } from "@/components/RecordNotes";
import { StatusBadge } from "@/components/StatusBadge";
import { TotalLossFollowUps } from "@/components/TotalLossFollowUps";
import { TotalLossForm } from "@/components/TotalLossForm";
import { TotalLossStatusBadge } from "@/components/TotalLossStatusBadge";
import { TotalLossStatusSelect } from "@/components/TotalLossStatusSelect";
import { TOTAL_LOSS_DOCUMENT_CATEGORIES, titleSubmissionStatusLabel } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/format";
import { listLocations } from "@/lib/locations";
import { listRecordNotes } from "@/lib/record-notes";
import { getSubmissionForVehicle } from "@/lib/titles-out";
import {
  getTotalLossCase,
  getTotalLossDocuments,
  getTotalLossExpenses,
  getTotalLossFollowUps,
} from "@/lib/total-loss";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Total-Loss Case" };

function money(value: string | number | null): string {
  if (value === null || value === "") return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(value));
}

export default async function TotalLossDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const totalLossCase = await getTotalLossCase(id);
  if (!totalLossCase) notFound();

  const [followUps, documents, expenses, submission, locations, notes] = await Promise.all([
    getTotalLossFollowUps(id),
    getTotalLossDocuments(id),
    getTotalLossExpenses(totalLossCase.vehicle_id),
    getSubmissionForVehicle(totalLossCase.vehicle_id),
    listLocations(),
    listRecordNotes("total_loss", id),
  ]);

  const settlement =
    totalLossCase.settlement_amount === null ? null : Number(totalLossCase.settlement_amount);
  const payoff =
    totalLossCase.loan_payoff_amount === null ? null : Number(totalLossCase.loan_payoff_amount);
  const referenceBalance = settlement !== null && payoff !== null ? settlement - payoff : null;

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/total-loss" className="text-sm font-semibold text-brand-700 hover:text-brand-800">
        ← Total Loss Tracker
      </Link>

      <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {totalLossCase.customer_name}
            </h1>
            <TotalLossStatusBadge status={totalLossCase.status} />
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {totalLossCase.year} {totalLossCase.make} {totalLossCase.model} ·{" "}
            <span className="font-mono">{totalLossCase.vin}</span>
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {totalLossCase.location_name}
            {totalLossCase.customer_phone ? ` · ${totalLossCase.customer_phone}` : ""}
          </p>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            {totalLossCase.customer_id ? (
              <Link href={`/customers/${totalLossCase.customer_id}`} className="rounded-full bg-brand-50 px-2.5 py-1 font-medium text-brand-700 hover:bg-brand-100">
                Customer profile
              </Link>
            ) : null}
            {totalLossCase.deal_id ? (
              <Link href={`/deals/${totalLossCase.deal_id}`} className="rounded-full bg-brand-50 px-2.5 py-1 font-medium text-brand-700 hover:bg-brand-100">
                Deal {totalLossCase.deal_number ?? ""}
              </Link>
            ) : null}
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <TotalLossStatusSelect caseId={totalLossCase.id} status={totalLossCase.status} />
          <Link href={`/vehicles/${totalLossCase.vehicle_id}`} className="btn-secondary">
            Open Title Record
          </Link>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Insurance Settlement
          </p>
          <p className="mt-2 text-xl font-bold tabular-nums text-slate-900">
            {money(totalLossCase.settlement_amount)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {totalLossCase.settlement_check_received ? "Check received" : "Check not received"}
            {totalLossCase.settlement_check_date ? ` · ${formatDate(totalLossCase.settlement_check_date)}` : ""}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Lienholder Payoff
          </p>
          <p className="mt-2 text-xl font-bold tabular-nums text-slate-900">
            {money(totalLossCase.loan_payoff_amount)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {totalLossCase.payoff_confirmed
              ? "Payoff confirmed"
              : totalLossCase.payoff_sent_date
                ? `Sent ${formatDate(totalLossCase.payoff_sent_date)}`
                : "Payoff not confirmed"}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Reference Balance
          </p>
          <p className={`mt-2 text-xl font-bold tabular-nums ${referenceBalance !== null && referenceBalance < 0 ? "text-red-700" : "text-slate-900"}`}>
            {referenceBalance === null ? "—" : money(referenceBalance)}
          </p>
          <p className="mt-1 text-[11px] font-medium text-amber-700">
            Not confirmed payable to the customer.
          </p>
        </div>
        <div className="card p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Next Follow-Up
          </p>
          <p className="mt-2 text-xl font-bold text-slate-900">
            {formatDate(totalLossCase.next_follow_up_date)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Updated {formatDateTime(totalLossCase.updated_at)}
          </p>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Case Details</h2>
          <TotalLossForm
            mode="edit"
            caseId={totalLossCase.id}
            initialCase={totalLossCase}
            locations={locations.map((location) => ({
              id: location.id,
              location_name: location.location_name,
              active: location.active,
            }))}
          />
        </div>

        <div className="space-y-5">
          <section className="card overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h2 className="text-base font-semibold text-slate-900">Linked Title Record</h2>
            </div>
            <div className="space-y-3 px-5 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={totalLossCase.vehicle_status} />
                {totalLossCase.title_number ? (
                  <span className="text-xs text-slate-500">Title #{totalLossCase.title_number}</span>
                ) : null}
              </div>
              {totalLossCase.purchase_date ? (
                <p className="text-xs text-slate-500">
                  Purchased {formatDate(totalLossCase.purchase_date)}
                  {totalLossCase.bmv_state ? ` · BMV ${totalLossCase.bmv_state}` : ""}
                </p>
              ) : null}
              {totalLossCase.title_received_date ? (
                <p className="text-xs text-slate-600">
                  Title received {formatDate(totalLossCase.title_received_date)}
                </p>
              ) : null}
              {totalLossCase.bmv_submitted_date ? (
                <p className="text-xs text-slate-600">
                  BMV submitted {formatDate(totalLossCase.bmv_submitted_date)}
                  {totalLossCase.bmv_reference ? ` · ${totalLossCase.bmv_reference}` : ""}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-1.5">
                {totalLossCase.title_transferred ? (
                  <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200">
                    Title transferred
                  </span>
                ) : null}
                {totalLossCase.title_requirements_complete ? (
                  <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200">
                    Requirements complete
                  </span>
                ) : null}
              </div>
              {submission ? (
                <div className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  Titles Out: {titleSubmissionStatusLabel(submission.status)}
                  {submission.bmv_date ? ` · BMV ${formatDate(submission.bmv_date)}` : ""}
                  {submission.tracking_number ? ` · ${submission.tracking_number}` : ""}
                </div>
              ) : null}
              <Link
                href={`/vehicles/${totalLossCase.vehicle_id}`}
                className="inline-block text-xs font-semibold text-brand-700 hover:text-brand-800"
              >
                Open title record and paperwork →
              </Link>
            </div>
          </section>

          <section className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h2 className="text-base font-semibold text-slate-900">Linked Expenses</h2>
              <Link
                href={`/expenses?search=${encodeURIComponent(totalLossCase.vin)}`}
                className="text-xs font-semibold text-brand-700 hover:text-brand-800"
              >
                View all
              </Link>
            </div>
            <ul className="divide-y divide-slate-100">
              {expenses.map((expense) => (
                <li key={expense.id}>
                  <Link href={`/expenses/${expense.id}`} className="block px-5 py-3 hover:bg-slate-50">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900">{expense.description}</p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {formatDate(expense.expense_date)} · {expense.location_name ?? "No location"}
                        </p>
                      </div>
                      <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">
                        {money(expense.amount)}
                      </p>
                    </div>
                  </Link>
                </li>
              ))}
              {expenses.length === 0 ? (
                <li className="px-5 py-8 text-sm text-slate-500">
                  No expenses are linked to this vehicle yet. Add one from the Expenses section using this VIN.
                </li>
              ) : null}
            </ul>
          </section>
        </div>
      </div>

      <div className="mt-6">
        <RecordNotes recordType="total_loss" recordId={totalLossCase.id} notes={notes} />
      </div>

      <div className="mt-6">
        <TotalLossFollowUps caseId={totalLossCase.id} followUps={followUps} />
      </div>

      <div className="mt-6">
        <DocumentsSection
          documents={documents}
          owner={{ type: "total_loss", id: totalLossCase.id }}
          categories={TOTAL_LOSS_DOCUMENT_CATEGORIES}
          heading="Total-Loss Documents"
          emptyText="Upload insurance paperwork, settlement letters, valuation reports, payoff statements, title documents and customer correspondence."
          uploadLabel="Upload Paperwork"
        />
      </div>
    </div>
  );
}
