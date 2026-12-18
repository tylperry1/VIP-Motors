import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { DeadlinePriorityBadge } from "@/components/DeadlinePriorityBadge";
import { BmvWorkflowSummaryList } from "@/components/BmvWorkflowSummaryList";
import { BulkActionBar, BulkSelectCheckbox, BulkSelectionProvider } from "@/components/BulkSelection";
import { TitleManagementPanel } from "@/components/TitleManagementPanel";
import { TitleOperationsPanel } from "@/components/TitleOperationsPanel";
import { ReceiptList } from "@/components/ReceiptPreviewList";
import { VehicleAddExpenseButton } from "@/components/VehicleAddExpenseButton";
import { VehicleForm } from "@/components/VehicleForm";
import { VehicleStatusSummary } from "@/components/VehicleStatusSummary";
import { requirePageUser } from "@/lib/auth";
import { accessHas, canViewAllEarnings, loadAccessContext } from "@/lib/access";
import { query } from "@/lib/db";
import { accessLocationScope, locationScopeClause, locationScopeMatches } from "@/lib/location-filter";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import { isAdminRole } from "@/lib/roles";
import { listAttachmentsForExpenses, listAttachmentsForVehicle } from "@/lib/attachments";
import { listBmvWorkflowsForVehicle } from "@/lib/bmv-documents";
import { listBmvLocations } from "@/lib/bmv-locations";
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  BMV_SUBMISSION_STATUSES,
  stateLabel,
  TITLE_STATUSES,
  TITLE_TRANSACTION_CATEGORIES,
  TITLE_TRANSACTION_TYPES,
  TRANSFER_STATUSES,
  VEHICLE_STATUSES,
} from "@/lib/constants";
import { listExpensesForVehicle } from "@/lib/expenses";
import { bmvLocationAddressLine, bmvLocationLabel, bmvSnapshotToLocation } from "@/lib/bmv-location-format";
import { formatDate, formatMoney } from "@/lib/format";
import { DEADLINE_PAYMENT_STATUSES } from "@/lib/constants";
import { expirationTypeLabel, formatDaysRemaining } from "@/lib/title-deadline-calc";
import { listDeadlinesForVehicle } from "@/lib/title-deadlines";
import { listLocations } from "@/lib/locations";
import { getTitleOperationsBundle } from "@/lib/title-operations";
import { getTitleRecord, listTitleTransactions } from "@/lib/titles";
import { listTransfersForVehicle } from "@/lib/transfers";
import { getVehicle } from "@/lib/vehicles";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const vehicle = await getVehicle(id).catch(() => null);
  return { title: vehicle ? `${vehicle.year} ${vehicle.make} ${vehicle.model}` : "Vehicle" };
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function HistoryField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="text-slate-800">{children}</dd>
    </div>
  );
}

export default async function VehicleDetailPage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const { id } = await params;
  const access = await loadAccessContext(user);
  // Detail pages use the user's assigned locations, not the global view filter.
  // A record must stay openable from a duplicate warning or a direct link.
  const recordScope = accessLocationScope(access);
  const vehicle = await getVehicle(id);
  if (!vehicle) notFound();
  if (!locationScopeMatches(recordScope, vehicle.dealership_location_id)) notFound();

  const titleRecord = await getTitleRecord(vehicle.id);
  const [transactions, transfers, attachments, locations, bmvLocations, bmvWorkflows, titleDeadlines] =
    await Promise.all([
      listTitleTransactions(vehicle.id, recordScope),
      listTransfersForVehicle(vehicle.id),
      listAttachmentsForVehicle(vehicle.id),
      listLocations(),
      listBmvLocations(),
      listBmvWorkflowsForVehicle(vehicle.id, vehicle.vin, recordScope),
      listDeadlinesForVehicle(vehicle.id),
    ]);
  const canSeeAllCompensation = canViewAllEarnings(access, "earnings");
  const titleOpsBundle = titleRecord
    ? await getTitleOperationsBundle(vehicle.id, recordScope, { maskCompensation: !canSeeAllCompensation })
    : null;
  const canEditTitleOps = accessHas(access, "titles:edit");
  const compScope = accessLocationScope(access);
  const compParams: unknown[] = [vehicle.id];
  const compScopeClause = locationScopeClause(
    "COALESCE(s.dealership_location_id, v.dealership_location_id)",
    compScope,
    2,
  );
  compParams.push(...compScopeClause.params);
  let compOwnerClause = "TRUE";
  if (!canSeeAllCompensation) {
    compParams.push(user.id);
    compOwnerClause = `(e.user_id = $${compParams.length} OR (e.id IS NULL AND s.submitted_by = $${compParams.length}))`;
  }
  const compensationRows = await query<{
    submission_id: string;
    title_transaction_id: string;
    vehicle_id: string;
    vin: string | null;
    submission_date: string;
    submitted_at: string | null;
    submitted_by: string | null;
    submitted_by_name: string | null;
    title_transaction_type: string | null;
    transaction_description: string | null;
    bmv_status: string;
    bmv_location_name: string | null;
    dealership_location_name: string | null;
    rate_id: string | null;
    pay_per_title: number | string | null;
    earnings_id: string | null;
    earnings_user_id: string | null;
    earnings_user_name: string | null;
    amount: number | string | null;
    adjustment_total: number | string | null;
    earnings_status: string | null;
    week_start: string | null;
    week_end: string | null;
    review_flagged_at: string | null;
    review_flag_reason: string | null;
    snapshot_included: boolean;
    paid_amount: number | string | null;
    earning_paid_amount: number | string | null;
    adjustment_count: number;
    event_status: string | null;
    event_error: string | null;
  }>(
    `SELECT s.id AS submission_id, s.title_transaction_id, s.vehicle_id, COALESCE(s.vin, v.vin) AS vin,
            s.submission_date::text AS submission_date, s.submitted_at, s.submitted_by,
            COALESCE(s.submitted_by_name, u.name) AS submitted_by_name,
            COALESCE(e.title_transaction_type, s.title_transaction_type) AS title_transaction_type,
            COALESCE(e.transaction_description, s.transaction_description) AS transaction_description,
            s.bmv_status, s.bmv_location_name, COALESCE(s.dealership_location_name, l.name) AS dealership_location_name,
            COALESCE(e.rate_id, s.rate_id) AS rate_id, COALESCE(e.pay_per_title, s.pay_per_title) AS pay_per_title,
            e.id AS earnings_id, e.user_id AS earnings_user_id, eu.name AS earnings_user_name,
            e.amount, e.adjustment_total, e.status AS earnings_status,
            e.week_start::text AS week_start, e.week_end::text AS week_end,
            COALESCE(e.review_flagged_at, s.review_flagged_at) AS review_flagged_at,
            COALESCE(e.review_flag_reason, s.review_flag_reason) AS review_flag_reason,
            EXISTS (SELECT 1 FROM weekly_earnings_snapshots ws WHERE e.id IS NOT NULL AND ws.user_id = e.user_id AND ws.week_start = e.week_start) AS snapshot_included,
            COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa WHERE e.id IS NOT NULL AND pa.user_id = e.user_id AND pa.week_start = e.week_start AND pa.voided_at IS NULL), 0) AS paid_amount,
            COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa WHERE e.id IS NOT NULL AND pa.earning_id = e.id AND pa.voided_at IS NULL), 0) AS earning_paid_amount,
            (SELECT COUNT(*)::int FROM employee_title_earning_adjustments adj WHERE adj.earning_id = e.id) AS adjustment_count,
            ev.status AS event_status, ev.last_error AS event_error
       FROM title_bmv_submissions s
       JOIN vehicles v ON v.id = s.vehicle_id
       LEFT JOIN locations l ON l.id = COALESCE(s.dealership_location_id, v.dealership_location_id)
       LEFT JOIN users u ON u.id = s.submitted_by
       LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
       LEFT JOIN users eu ON eu.id = e.user_id
       LEFT JOIN earning_generation_events ev ON ev.submission_id = s.id
      WHERE s.vehicle_id = $1 AND ${compScopeClause.sql} AND ${compOwnerClause}
      ORDER BY s.submission_date DESC, s.created_at DESC`,
    compParams,
  );
  const expenses = await listExpensesForVehicle(vehicle.id);
  const expenseAttachments = await listAttachmentsForExpenses(expenses.map((expense) => expense.id));
  const attachmentsByExpense = new Map<string, typeof expenseAttachments>();
  for (const attachment of expenseAttachments) {
    const list = attachmentsByExpense.get(attachment.entity_id) ?? [];
    list.push(attachment);
    attachmentsByExpense.set(attachment.entity_id, list);
  }
  const totalExpenses = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const canArchiveActivities = canBulkArchive(user.role, "title_activity");
  const canDeletePermanent = canBulkPermanentDelete(user.role);
  const latestBmvEntry = [...transactions].reverse().find((entry) => entry.bmv_location_name);
  const latestBmvOffice = latestBmvEntry ? bmvSnapshotToLocation(latestBmvEntry) : null;
  const latestBmvLocation = latestBmvOffice
    ? {
        label: bmvLocationLabel(latestBmvOffice),
        address: bmvLocationAddressLine(latestBmvOffice) || null,
        phone: latestBmvOffice.phone || null,
      }
    : null;
  const transactionItems = transactions.map((entry) => ({
    id: entry.id,
    label: `${TITLE_TRANSACTION_TYPES.label(entry.transaction_type)} · ${formatDate(entry.transaction_date)}`,
    detail: entry.notes,
  }));

  return (
    <BulkSelectionProvider
      recordType="title_activity"
      items={transactionItems}
      canArchive={canArchiveActivities}
      canDeletePermanent={canDeletePermanent}
    >
    <div className="mx-auto max-w-6xl">
      <Link href="/vehicles" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Vehicles &amp; Titles
      </Link>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold tracking-tight text-slate-900">
            {vehicle.year} {vehicle.make} {vehicle.model}
          </h1>
          <p className="mt-1 break-all font-mono text-sm text-slate-600">VIN {vehicle.vin}</p>
        </div>
        <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
          <div className="flex flex-wrap items-center gap-2">
            {vehicle.title_status ? (
              <Badge tone={TITLE_STATUSES.tone(vehicle.title_status)}>
                Title: {TITLE_STATUSES.label(vehicle.title_status)}
              </Badge>
            ) : (
              <Badge tone="slate">No title record</Badge>
            )}
            <Badge tone={VEHICLE_STATUSES.tone(vehicle.status)}>{VEHICLE_STATUSES.label(vehicle.status)}</Badge>
          </div>
          <div className="action-group w-full sm:w-auto sm:justify-end">
            <Link href="/vehicles/new" className="btn-secondary w-full min-[420px]:w-auto">
              Add another vehicle
            </Link>
            <Link href={`/transfers/new?vehicleId=${vehicle.id}`} className="btn-primary w-full min-[420px]:w-auto">
              New Customer Transfer
            </Link>
          </div>
        </div>
      </div>

      <VehicleStatusSummary
        vehicleLocation={vehicle.vehicle_location}
        titleLocation={titleRecord?.title_location}
        titleHolder={titleRecord?.title_holder}
        titleStatus={titleRecord?.title_status}
        latestActivity={transactions.length > 0 ? transactions[transactions.length - 1] : null}
      />

      <section id="vehicle-information" className="card mt-5 scroll-mt-24 p-4 sm:mt-6 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Vehicle Information</h2>
        <p className="mt-1 text-xs text-slate-500">
          VIN, decoded details, customer, deal number and locations. Vehicle location is where the car is. Title location
          is where the paper title is — they stay independent.
        </p>
        <div className="mt-4">
          <VehicleForm mode="edit" vehicle={vehicle} locations={locations} />
        </div>
      </section>

      <section id="title-management" className="card mt-5 scroll-mt-24 p-4 sm:mt-6 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Title Management</h2>
        <p className="mt-1 text-xs text-slate-500">
          Current title information and title activity in one place.
        </p>
        <div className="mt-4">
          {titleRecord ? (
            <TitleManagementPanel
              vehicleId={vehicle.id}
              record={titleRecord}
              titleStatus={vehicle.title_status ?? undefined}
              locations={locations}
              bmvLocations={bmvLocations}
              dealershipLocation={vehicle.dealership_location}
              latestBmvLocation={latestBmvLocation}
            />
          ) : (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
              No title record is linked to this vehicle. The vehicle record is still available. Restore the title record
              or contact an administrator before recording title activity.
            </p>
          )}
        </div>
      </section>

      <section id="title-operations" className="card mt-5 scroll-mt-24 p-4 sm:mt-6 sm:p-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Title Operations</h2>
            <p className="mt-1 text-xs text-slate-500">
              Processing status, physical custody, documents, BMV submission history and earnings in one place.
            </p>
          </div>
        </div>
        {titleOpsBundle ? (
          <TitleOperationsPanel
            vehicleId={vehicle.id}
            initialBundle={titleOpsBundle}
            earnings={compensationRows}
            canEdit={canEditTitleOps}
          />
        ) : (
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
            Title operations are unavailable until a title record exists for this vehicle.
          </p>
        )}
      </section>

      <section id="title-compensation" className="card mt-5 scroll-mt-24 p-4 sm:mt-6 sm:p-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">BMV Submissions &amp; Compensation</h2>
            <p className="mt-1 text-xs text-slate-500">
              Per-title compensation is earned when a qualifying BMV submission is successfully recorded. A vehicle does not
              need to be sold, and BMV approval is not required.
            </p>
          </div>
          <span className="text-xs text-slate-500">
            {compensationRows.length} submission{compensationRows.length === 1 ? "" : "s"}
          </span>
        </div>
        {compensationRows.length === 0 ? (
          <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-500">
            No qualifying BMV submissions recorded for this vehicle{canSeeAllCompensation ? "" : " for your account"}. Record a
            BMV submission to earn per-title compensation.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {compensationRows.map((row) => {
              const earned = roundMoney(Number(row.amount || 0) + Number(row.adjustment_total || 0));
              const adjusted = Number(row.adjustment_total || 0) !== 0 || Number(row.adjustment_count || 0) > 0;
              const weekPaidAmount = Number(row.paid_amount || 0);
              const paidAmount = Number(row.earning_paid_amount || 0);
              const remainingUnpaid = Math.max(0, roundMoney(earned - paidAmount));
              return (
                <article key={row.submission_id} className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={TITLE_TRANSACTION_CATEGORIES.tone(row.title_transaction_type)}>
                        {row.title_transaction_type
                          ? TITLE_TRANSACTION_CATEGORIES.label(row.title_transaction_type)
                          : "Legacy submission (type not recorded)"}
                      </Badge>
                      <span className="text-sm font-semibold text-slate-900">{formatDate(row.submission_date)}</span>
                      <Badge tone={BMV_SUBMISSION_STATUSES.tone(row.bmv_status)}>
                        {BMV_SUBMISSION_STATUSES.label(row.bmv_status)}
                      </Badge>
                      {!row.earnings_id ? (
                        <Badge tone={row.event_status === "failed" ? "red" : "slate"}>
                          {row.event_status === "failed" ? "Not earned — generation failed" : "Not yet earned"}
                        </Badge>
                      ) : row.earnings_status === "reversed" ? (
                        <Badge tone="slate">Reversed</Badge>
                      ) : (
                        <>
                          <Badge tone="green">Earned</Badge>
                          {row.snapshot_included ? <Badge tone="blue">In weekly payroll snapshot</Badge> : null}
                          {paidAmount > 0 && remainingUnpaid <= 0.009 ? <Badge tone="green">Paid</Badge> : paidAmount > 0 ? <Badge tone="yellow">Partially paid</Badge> : null}
                          {adjusted ? <Badge tone="purple">Adjusted</Badge> : null}
                          {row.review_flagged_at ? <Badge tone="red">Flagged for review</Badge> : null}
                        </>
                      )}
                    </div>
                    <span className="text-xs text-slate-500">
                      {row.submitted_by_name ? `Submitted by ${row.submitted_by_name}` : "Submitting employee not recorded"}
                    </span>
                  </div>
                  {row.title_transaction_type === "other_title_transaction" && row.transaction_description ? (
                    <p className="mt-2 text-xs text-slate-600">Description: {row.transaction_description}</p>
                  ) : null}
                  <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    <HistoryField label="VIN">
                      <span className="font-mono text-xs">{row.vin || "—"}</span>
                    </HistoryField>
                    <HistoryField label="Submitted">
                      {row.submitted_at ? formatDate(String(row.submitted_at).slice(0, 10)) : formatDate(row.submission_date)}
                      {row.submitted_at ? ` · ${String(row.submitted_at).slice(11, 16)} UTC` : ""}
                    </HistoryField>
                    <HistoryField label="Employee">{row.earnings_user_name || row.submitted_by_name || "—"}</HistoryField>
                    <HistoryField label="Dealership">{row.dealership_location_name || "—"}</HistoryField>
                    <HistoryField label="BMV location">{row.bmv_location_name || "—"}</HistoryField>
                    <HistoryField label="Compensation rate">
                      {row.earnings_id && row.pay_per_title !== null ? `${formatMoney(Number(row.pay_per_title))}/title` : "—"}
                    </HistoryField>
                    <HistoryField label="Earned amount">
                      {row.earnings_id ? formatMoney(earned) : "—"}
                      {adjusted ? (
                        <span className="block text-xs text-slate-500">
                          Original {formatMoney(Number(row.amount || 0))} · adjustment {formatMoney(Number(row.adjustment_total || 0))}
                        </span>
                      ) : null}
                    </HistoryField>
                    <HistoryField label="Payroll week">
                      {row.week_start ? `${row.week_start} to ${row.week_end}` : "—"}
                    </HistoryField>
                    <HistoryField label="Payment allocation">
                      {!row.earnings_id
                        ? "Not yet earned"
                        : row.earnings_status === "reversed"
                          ? "Reversed"
                          : paidAmount > 0 || weekPaidAmount > 0
                            ? `Allocated to this earning ${formatMoney(paidAmount)} · Week payments ${formatMoney(weekPaidAmount)}`
                            : "Unpaid"}
                    </HistoryField>
                    <HistoryField label="Remaining unpaid">
                      {row.earnings_id && row.earnings_status !== "reversed" ? formatMoney(remainingUnpaid) : "—"}
                    </HistoryField>
                  </dl>
                  {row.review_flagged_at ? (
                    <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                      Flagged for review: {row.review_flag_reason || "BMV status needs authorized review."}
                    </p>
                  ) : null}
                  {row.event_status === "failed" ? (
                    <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      Earning generation failed and needs an administrator retry: {row.event_error || "Unknown error"}
                    </p>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section id="customer-title-deadline" className="card mt-5 scroll-mt-24 p-4 sm:mt-6 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customer Title Deadline &amp; Priority</h2>
            <p className="mt-1 text-xs text-slate-500">
              Same customer title transfer record used on the Customer Title Deadlines board. Internal dealership targets
              are not legal deadlines.
            </p>
          </div>
          <Link href={`/transfers/new?vehicleId=${vehicle.id}`} className="btn-secondary w-full sm:w-auto">
            New Customer Transfer
          </Link>
        </div>
        {titleDeadlines.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            No customer title deadline details recorded for this vehicle yet. Create or edit a customer title transfer to
            enter the purchase state, purchase date and temporary tag information.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {titleDeadlines.map((deadline) => (
              <article key={deadline.id} className={`rounded-xl border border-slate-200 border-l-4 p-3 sm:p-4 ${deadline.priorityMeta.borderClassName}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/transfers/${deadline.id}#deadline`} className="break-words text-sm font-bold text-slate-900 hover:text-brand-700">
                      {deadline.display_customer_name || deadline.customer_name || "Customer"}
                    </Link>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Deal {deadline.deal_number || "—"} · {deadline.purchase_state ? stateLabel(deadline.purchase_state) : "—"} ·{" "}
                      {TRANSFER_STATUSES.label(deadline.status)}
                    </p>
                  </div>
                  <DeadlinePriorityBadge priority={deadline.priority} size="md" />
                </div>
                <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 text-sm min-[420px]:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Target completion</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">
                      {deadline.target_completion_date ? formatDate(deadline.target_completion_date) : "Missing Tag Expiration"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Temporary tag expiration</dt>
                    <dd className="mt-0.5 text-slate-800">
                      {deadline.tag_expiration_date ? formatDate(deadline.tag_expiration_date) : "Missing Tag Expiration"}{" "}
                      <Badge tone={deadline.tag_expiration_type === "actual" ? "green" : deadline.tag_expiration_type === "estimated" ? "yellow" : "red"}>
                        {expirationTypeLabel(deadline.tag_expiration_type)}
                      </Badge>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Days remaining</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">{formatDaysRemaining(deadline.daysRemaining)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payment</dt>
                    <dd className="mt-0.5 text-slate-800">
                      <Badge tone={DEADLINE_PAYMENT_STATUSES.tone(deadline.payment_status)}>{deadline.paymentStatusLabel}</Badge>{" "}
                      <span className="text-xs text-slate-500">Remaining {formatMoney(deadline.remainingBalance)}</span>
                    </dd>
                  </div>
                  {deadline.assigned_employee_name ? (
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Assigned employee</dt>
                      <dd className="mt-0.5 text-slate-800">{deadline.assigned_employee_name}</dd>
                    </div>
                  ) : null}
                </dl>
                {deadline.isWaitingOnCustomer && deadline.waitingReason ? (
                  <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    Waiting on Customer: {deadline.waitingReason}
                  </p>
                ) : null}
                <Link href={`/transfers/${deadline.id}#deadline`} className="btn-secondary mt-3 w-full text-center sm:w-auto">
                  Open full title record
                </Link>
              </article>
            ))}
          </div>
        )}
      </section>

      <section id="bmv-documents" className="card mt-5 scroll-mt-24 p-4 sm:mt-6 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">BMV Documents</h2>
            <p className="mt-1 text-xs text-slate-500">
              BMV workflows associated with this vehicle and VIN. Open a workflow to upload documents, add notes and track
              submission.
            </p>
          </div>
          <Link href={`/bmv-documents/workflows/new?vehicleId=${vehicle.id}`} className="btn-primary w-full sm:w-auto">
            + Start BMV Workflow
          </Link>
        </div>
        <BmvWorkflowSummaryList
          workflows={bmvWorkflows}
          emptyText="No BMV workflows are associated with this vehicle yet."
        />
      </section>

      <section id="title-history" className="mt-5 scroll-mt-24 sm:mt-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Title History</h2>
            <p className="mt-1 text-sm text-slate-500">
              Permanent chronological record. Old transactions are never overwritten.
            </p>
          </div>
          <span className="text-xs text-slate-500">
            {transactions.length} record{transactions.length === 1 ? "" : "s"}
          </span>
        </div>
        <BulkActionBar />
        {transactions.length === 0 ? (
          <div className="card mt-3 p-6 text-sm text-slate-500">
            No title activity yet. Use + RECORD TITLE ACTIVITY above to add the first entry.
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            {transactions.map((entry) => {
              const party = entry.dealer_name || entry.customer_name || entry.party_name;
              const showParty =
                Boolean(party) &&
                !(entry.party_type === "agency" && entry.bmv_location_name && entry.party_name === entry.bmv_location_name);
              const bmvOffice = bmvSnapshotToLocation(entry);
              const bmvLabel = bmvOffice ? bmvLocationLabel(bmvOffice) : null;
              const bmvAddress = bmvOffice ? bmvLocationAddressLine(bmvOffice) : "";
              return (
                <article key={entry.id} className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-1">
                      <BulkSelectCheckbox
                        id={entry.id}
                        label={`${TITLE_TRANSACTION_TYPES.label(entry.transaction_type)} · ${formatDate(entry.transaction_date)}`}
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={TITLE_TRANSACTION_TYPES.tone(entry.transaction_type)}>
                          {TITLE_TRANSACTION_TYPES.label(entry.transaction_type)}
                        </Badge>
                        {entry.title_transaction_type ? (
                          <Badge tone={TITLE_TRANSACTION_CATEGORIES.tone(entry.title_transaction_type)}>
                            {TITLE_TRANSACTION_CATEGORIES.label(entry.title_transaction_type)}
                          </Badge>
                        ) : null}
                        <span className="text-sm font-semibold text-slate-900">{formatDate(entry.transaction_date)}</span>
                      </div>
                    </div>
                    <span className="text-xs text-slate-400">
                      {entry.created_by_name ? `Recorded by ${entry.created_by_name}` : ""}
                    </span>
                  </div>

                  <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    {entry.new_holder ? (
                      <HistoryField label="Title holder">
                        {entry.previous_holder || "—"} → <span className="font-semibold">{entry.new_holder}</span>
                      </HistoryField>
                    ) : null}
                    {entry.new_location ? (
                      <HistoryField label="Title location">
                        {entry.previous_location || "—"} → <span className="font-semibold">{entry.new_location}</span>
                      </HistoryField>
                    ) : null}
                    {showParty ? (
                      <HistoryField label="Dealer / customer / agency">
                        {entry.customer_id && entry.party_type === "customer" ? (
                          <Link href={`/customers/${entry.customer_id}`} className="inline-flex min-h-[44px] items-center font-semibold text-brand-700">
                            {party}
                          </Link>
                        ) : (
                          party
                        )}
                        {entry.party_type ? ` (${entry.party_type})` : ""}
                      </HistoryField>
                    ) : null}
                    {bmvLabel ? (
                      <HistoryField label="BMV location">
                        <span className="block">{bmvLabel}</span>
                        {bmvAddress ? <span className="block text-xs text-slate-500">{bmvAddress}</span> : null}
                        {bmvOffice?.phone ? (
                          <span className="block text-xs text-slate-500">{bmvOffice.phone}</span>
                        ) : null}
                      </HistoryField>
                    ) : null}
                    {entry.received_from ? <HistoryField label="Received from">{entry.received_from}</HistoryField> : null}
                    {entry.given_by ? <HistoryField label="Submitted / given by">{entry.given_by}</HistoryField> : null}
                    {entry.received_by ? <HistoryField label="Received by">{entry.received_by}</HistoryField> : null}
                    {entry.receipt_number ? (
                      <HistoryField label="Receipt / confirmation number">{entry.receipt_number}</HistoryField>
                    ) : null}
                    {entry.submission_reference ? (
                      <HistoryField label="Submission reference">{entry.submission_reference}</HistoryField>
                    ) : null}
                    {entry.destination_state ? (
                      <HistoryField label="Destination state">{stateLabel(entry.destination_state)}</HistoryField>
                    ) : null}
                    {entry.tracking_number ? <HistoryField label="Tracking number">{entry.tracking_number}</HistoryField> : null}
                    {entry.submission_date ? (
                      <HistoryField label="Submission date">{formatDate(entry.submission_date)}</HistoryField>
                    ) : null}
                    {entry.return_date ? (
                      <HistoryField label="Return date">{formatDate(entry.return_date)}</HistoryField>
                    ) : null}
                    {entry.receipt_date ? (
                      <HistoryField label="Receipt date">{formatDate(entry.receipt_date)}</HistoryField>
                    ) : null}
                    {entry.attachments.length > 0 ? (
                      <div className="sm:col-span-2 lg:col-span-3">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Attachments</dt>
                        <dd className="mt-1 flex flex-wrap gap-2">
                          {entry.attachments.map((attachment) => (
                            <a
                              key={attachment.id}
                              href={`/api/attachments/${attachment.id}/file`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-slate-100"
                            >
                              {attachment.original_filename}
                            </a>
                          ))}
                        </dd>
                      </div>
                    ) : null}
                    {entry.notes ? (
                      <div className="sm:col-span-2 lg:col-span-3">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Notes</dt>
                        <dd className="whitespace-pre-wrap text-slate-800">{entry.notes}</dd>
                      </div>
                    ) : null}
                  </dl>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section id="expenses" className="card mt-5 scroll-mt-24 p-4 sm:mt-6 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Expenses</h2>
            <p className="mt-1 text-xs text-slate-500">
              Expenses linked to this vehicle. These are the same records shown on the central Expenses page.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-left sm:text-right">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Total vehicle expenses</p>
              <p className="text-lg font-bold text-slate-900">{formatMoney(totalExpenses)}</p>
            </div>
            <VehicleAddExpenseButton
              vehicle={{
                id: vehicle.id,
                vin: vehicle.vin,
                year: vehicle.year,
                make: vehicle.make,
                model: vehicle.model,
                customer_id: vehicle.customer_id,
                customer_name: vehicle.customer_name,
              }}
            />
          </div>
        </div>

        {expenses.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No expenses recorded for this vehicle yet.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {expenses.map((expense) => (
              <article key={expense.id} className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {formatDate(expense.expense_date)}
                      </span>
                      <Badge tone="slate">{EXPENSE_CATEGORIES.label(expense.category)}</Badge>
                      <span className="text-xs text-slate-500">{PAYMENT_METHODS.label(expense.payment_method)}</span>
                    </div>
                    <p className="mt-1 break-words text-sm font-medium text-slate-900">{expense.description}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      VIN {expense.vehicle_vin || expense.vin_text || vehicle.vin}
                      {expense.dealer_name ? ` · ${expense.dealer_name}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-base font-bold text-slate-900">{formatMoney(expense.amount)}</span>
                    <Link href={`/expenses/${expense.id}`} className="text-xs font-semibold text-brand-700 hover:text-brand-600">
                      Open expense
                    </Link>
                  </div>
                </div>
                {expense.notes ? (
                  <p className="mt-2 whitespace-pre-wrap rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    {expense.notes}
                  </p>
                ) : null}
                <div className="mt-3">
                  <ReceiptList receipts={attachmentsByExpense.get(expense.id) ?? []} />
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="card mt-5 p-4 sm:mt-6 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Attachments</h2>
        <p className="mt-1 text-xs text-slate-500">
          Supporting title documents, BMV receipts and other files for this vehicle and its title activity. PDF, JPG, PNG,
          HEIC, XLSX, XLS or CSV up to 25 MB.
        </p>
        <AttachmentManager
          entityType="vehicle"
          entityId={vehicle.id}
          initial={attachments}
          defaultCategory="title"
          autoRefresh={false}
          canDeletePermanent={isAdminRole(user.role)}
        />
      </section>

      <section className="card mt-5 overflow-hidden sm:mt-6">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customer Title Transfers</h2>
          <Link
            href={`/transfers/new?vehicleId=${vehicle.id}`}
            className="inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600"
          >
            New transfer
          </Link>
        </div>
        {transfers.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No customer title transfers for this vehicle.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {transfers.map((transfer) => (
              <li key={transfer.id}>
                <Link
                  href={`/transfers/${transfer.id}`}
                  className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50"
                >
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      {transfer.customer_name || "Customer"} · {transfer.current_title_state || "—"} →{" "}
                      {transfer.destination_title_state || "—"}
                    </p>
                    <p className="text-xs text-slate-500">Requested {formatDate(transfer.date_requested)}</p>
                  </div>
                  <Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>
                    {TRANSFER_STATUSES.label(transfer.status)}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
    </BulkSelectionProvider>
  );
}
