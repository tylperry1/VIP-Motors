import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/Badge";
import { ExpenseApprovalActions } from "@/components/ExpenseApprovalActions";
import { ExpenseForm } from "@/components/ExpenseForm";
import { ReceiptManager } from "@/components/ReceiptManager";
import { RecordReimbursementButton } from "@/components/RecordReimbursementButton";
import { accessHas, loadAccessContext } from "@/lib/access";
import { listAttachments } from "@/lib/attachments";
import { requirePageUser } from "@/lib/auth";
import { EXPENSE_CATEGORIES, EXPENSE_REIMBURSEMENT_METHODS, EXPENSE_STATUSES, PAYMENT_METHODS } from "@/lib/constants";
import { query } from "@/lib/db";
import { getExpense, getExpenseAccess, listExpenseAssociationOptions, type ExpenseAccessActor } from "@/lib/expenses";
import { getExpenseReimbursementsForExpense, getExpenseWorkflowAudits } from "@/lib/expense-workflow";
import { formatDate, formatDateTime, formatMoney, todayIso } from "@/lib/format";
import { accessLocationScope, locationScopeMatches, resolveLocationFilter } from "@/lib/location-filter";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Expense" };

type Params = Promise<{ id: string }>;

export default async function ExpenseDetailPage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const { id } = await params;
  const location = await resolveLocationFilter();
  const expense = await getExpense(id);
  if (!expense) notFound();
  const actor: ExpenseAccessActor = {
    id: user.id,
    role: user.role,
    permissions: access.permissions,
    master: access.master,
    allLocations: access.allLocations,
    locationIds: access.locationIds,
  };
  const info = getExpenseAccess(expense, actor);
  if (!info.canView) notFound();
  if (!info.isOwner && !locationScopeMatches(location.scope, expense.dealership_location_id)) notFound();
  const canAssociateRecords = accessHas(access, "vehicles:view") || accessHas(access, "customers:view");
  const [attachments, reimbursements, workflowAudits, locationRows, associationOptions] = await Promise.all([
    listAttachments("expense", expense.id),
    getExpenseReimbursementsForExpense(expense.id),
    expense.employee_id ? getExpenseWorkflowAudits(expense.id) : Promise.resolve([]),
    query<{ id: string; name: string }>(
      `SELECT id, name FROM locations WHERE active = true AND is_dealership = true ORDER BY name ASC`,
    ),
    canAssociateRecords
      ? listExpenseAssociationOptions(accessLocationScope(access))
      : Promise.resolve({ titleTransactions: [], deals: [] }),
  ]);
  const allowedLocations = access.allLocations
    ? locationRows
    : locationRows.filter((loc) => access.locationIds.includes(loc.id));
  const locations = allowedLocations.map((loc) => ({ id: loc.id, name: loc.name }));
  const activeReimbursements = reimbursements.filter((item) => !item.voided_at);
  const employeeOptions = expense.employee_id
    ? [{ id: expense.employee_id, name: expense.employee_name || "Employee" }]
    : [];

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/expenses" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Expenses
      </Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title">{expense.description}</h1>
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
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={EXPENSE_STATUSES.tone(expense.status)}>{EXPENSE_STATUSES.label(expense.status)}</Badge>
          {info.isEmployeeExpense ? (
            <Badge tone={expense.reimbursed_amount > 0 ? "purple" : "blue"}>
              {formatMoney(expense.reimbursed_amount)} reimbursed
            </Badge>
          ) : null}
        </div>
      </div>

      {info.isEmployeeExpense ? (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="card p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Employee</p>
            <p className="mt-1 text-sm font-semibold text-slate-900">{expense.employee_name || "Employee"}</p>
          </div>
          <div className="card p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Associated dealership</p>
            <p className="mt-1 text-sm font-semibold text-slate-900">{expense.dealership_location || "—"}</p>
          </div>
          <div className="card p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Reimbursement balance</p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              {formatMoney(expense.outstanding_amount)} outstanding
            </p>
            <p className="text-[11px] text-slate-500">
              {formatMoney(expense.reimbursed_amount)} paid of {formatMoney(Number(expense.amount))}
            </p>
          </div>
        </div>
      ) : null}

      {expense.business_purpose ? (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
          <span className="font-semibold text-slate-900">Business purpose:</span> {expense.business_purpose}
        </div>
      ) : null}

      {expense.status === "rejected" ? (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
          <p className="font-semibold">Rejected expense</p>
          <p className="mt-0.5">Reason: {expense.rejection_reason || "No reason provided."}</p>
          {expense.reviewed_by_name ? (
            <p className="mt-0.5 text-xs text-red-700">
              Reviewed by {expense.reviewed_by_name}
              {expense.reviewed_at ? ` on ${formatDateTime(expense.reviewed_at)}` : ""}
            </p>
          ) : null}
        </div>
      ) : null}

      {expense.status === "approved" || expense.status === "reimbursed" ? (
        <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">
          <p className="font-semibold">
            {expense.reviewed_by_name ? `Reviewed by ${expense.reviewed_by_name}` : "Approved"}
            {expense.reviewed_at ? ` on ${formatDateTime(expense.reviewed_at)}` : ""}
          </p>
          {expense.outstanding_amount > 0.009 ? (
            <p className="mt-0.5 text-xs text-emerald-800">
              {formatMoney(expense.outstanding_amount)} remains to be reimbursed.
            </p>
          ) : (
            <p className="mt-0.5 text-xs text-emerald-800">This expense has been fully reimbursed.</p>
          )}
        </div>
      ) : null}

      {info.canApprove ? (
        <div className="mt-4">
          <ExpenseApprovalActions expenseId={expense.id} status={expense.status} />
        </div>
      ) : null}

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[1.15fr_1fr]">
        <section className="card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Expense details</h2>
            {!info.canEdit ? (
              <span className="text-xs text-slate-500">
                {info.locked ? "This expense is locked after review." : "View only."}
              </span>
            ) : null}
          </div>
          <div className="mt-4">
            <ExpenseForm
              mode="edit"
              expense={expense}
              employeeMode={info.isEmployeeExpense}
              canAssociateRecords={canAssociateRecords}
              titleTransactions={associationOptions.titleTransactions}
              deals={associationOptions.deals}
              locations={locations}
              defaultLocationId={expense.dealership_location_id ?? ""}
              readOnly={!info.canEdit}
              canDelete={info.canDelete}
            />
          </div>
        </section>

        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-semibold text-slate-900">Receipts</h2>
          <p className="mt-1 text-xs text-slate-500">
            {info.canUploadReceipt
              ? "Upload screenshots, camera photos, scanned receipts or PDFs. Multiple receipts stay attached to this expense. JPG, JPEG, PNG, HEIC or PDF up to 25 MB each."
              : "Receipts are locked after review and remain available for viewing."}
          </p>
          <ReceiptManager
            entityId={expense.id}
            initial={attachments}
            canDeletePermanent={isAdminRole(user.role)}
            readOnly={!info.canUploadReceipt}
          />
        </section>
      </div>

      {info.isEmployeeExpense ? (
        <section className="card mt-6 p-4 sm:p-5" aria-label="Reimbursement history">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Reimbursement History</h2>
              <p className="mt-1 text-xs text-slate-500">
                Expense reimbursements are recorded separately from wages and payroll. Partial and multiple payments are supported.
              </p>
            </div>
            {info.canRecordReimbursement && expense.outstanding_amount > 0.009 && expense.employee_id ? (
              <RecordReimbursementButton
                employees={employeeOptions}
                defaultUserId={expense.employee_id}
                defaultExpenseId={expense.id}
                today={todayIso()}
              />
            ) : null}
          </div>
          {reimbursements.length === 0 ? (
            <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-500">
              No reimbursements recorded for this expense.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2.5 font-semibold">Reimbursement #</th>
                    <th className="px-3 py-2.5 font-semibold">Payment date</th>
                    <th className="px-3 py-2.5 font-semibold">Method</th>
                    <th className="px-3 py-2.5 font-semibold">Reference</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Applied to this expense</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Payment total</th>
                    <th className="px-3 py-2.5 font-semibold">Status / notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reimbursements.map((reimbursement) => {
                    const applied = reimbursement.allocations.find((allocation) => allocation.expense_id === expense.id);
                    return (
                      <tr key={reimbursement.id} className={reimbursement.voided_at ? "bg-slate-50 text-slate-400" : ""}>
                        <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-slate-900">
                          {reimbursement.reimbursement_number}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{formatDate(reimbursement.date_paid)}</td>
                        <td className="px-3 py-2.5 text-slate-600">
                          {EXPENSE_REIMBURSEMENT_METHODS.label(reimbursement.payment_method)}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{reimbursement.reference_number || "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-slate-900">
                          {formatMoney(applied?.amount ?? 0)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-slate-600">
                          {formatMoney(reimbursement.amount)}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-500">
                          {reimbursement.voided_at ? (
                            <span className="font-semibold text-red-600">Voided{reimbursement.void_reason ? `: ${reimbursement.void_reason}` : ""}</span>
                          ) : (
                            <span className="font-semibold text-emerald-700">Paid</span>
                          )}
                          {reimbursement.notes ? <span className="block">{reimbursement.notes}</span> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-slate-500">
                {activeReimbursements.length} active reimbursement{activeReimbursements.length === 1 ? "" : "s"} ·{" "}
                {formatMoney(expense.reimbursed_amount)} reimbursed · {formatMoney(expense.outstanding_amount)} outstanding
              </p>
            </div>
          )}
        </section>
      ) : null}

      {info.isEmployeeExpense && workflowAudits.length > 0 ? (
        <section className="card mt-6 p-4 sm:p-5" aria-label="Expense workflow history">
          <h2 className="text-base font-semibold text-slate-900">Workflow History</h2>
          <p className="mt-1 text-xs text-slate-500">Submission, review, approval, rejection and reimbursement events.</p>
          <ul className="mt-3 divide-y divide-slate-100 text-sm">
            {workflowAudits.map((audit) => (
              <li key={audit.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                <div>
                  <p className="font-semibold text-slate-900">
                    {({ submitted: "Submitted", pending_approval: "Marked pending approval", approved: "Approved", rejected: "Rejected", reimbursed: "Reimbursed", reopened: "Reopened", status_changed: "Status changed" } as Record<string, string>)[audit.action] || audit.action}
                  </p>
                  {audit.note ? <p className="mt-0.5 text-xs text-slate-600">{audit.note}</p> : null}
                  <p className="mt-0.5 text-xs text-slate-500">By {audit.changed_by_name || "System"}</p>
                </div>
                <span className="text-xs text-slate-500">{formatDateTime(audit.changed_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
