import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { DeadlineCompletionForm } from "@/components/DeadlineCompletionForm";
import { DeadlineOverrideForm } from "@/components/DeadlineOverrideForm";
import { DeadlinePaymentForm } from "@/components/DeadlinePaymentForm";
import { DeadlinePriorityBadge } from "@/components/DeadlinePriorityBadge";
import { TagPhotoUpload } from "@/components/TagPhotoUpload";
import { TransferForm } from "@/components/TransferForm";
import { requirePageUser } from "@/lib/auth";
import { isAdminRole, canSupervise } from "@/lib/roles";
import { listAttachments } from "@/lib/attachments";
import { query } from "@/lib/db";
import {
  DEADLINE_PAYMENT_STATUSES,
  PAYMENT_METHODS,
  TITLE_TRANSACTION_TYPES,
  TRANSFER_STATUSES,
  stateLabel,
} from "@/lib/constants";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { listDealershipLocations, locationScopeMatches, resolveLocationFilter } from "@/lib/location-filter";
import { listTitleTransactions } from "@/lib/titles";
import {
  getDeadlineDetail,
  listTagRules,
  type DeadlineRecord,
} from "@/lib/title-deadlines";
import {
  DEADLINE_PRIORITY_META,
  expirationTypeLabel,
  formatDaysRemaining,
  ruleStartEventLabel,
  ruleValidityLabel,
  type DeadlinePriority,
} from "@/lib/title-deadline-calc";
import { getTransfer } from "@/lib/transfers";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customer Title Transfer" };

type Params = Promise<{ id: string }>;

const OVERRIDE_FIELD_LABELS: Record<string, string> = {
  purchase_date: "Purchase date",
  tag_expiration_date: "Temporary tag expiration date",
  target_completion_date: "Target completion date",
  safety_buffer_days: "Safety buffer (days)",
};

const CALC_TRIGGER_LABELS: Record<string, string> = {
  create: "Record created",
  update: "Purchase / tag details updated",
  override: "Deadline override",
};

function DeadlineSummaryPanel({ record }: { record: DeadlineRecord }) {
  const meta = DEADLINE_PRIORITY_META[record.priority as DeadlinePriority] ?? DEADLINE_PRIORITY_META.on_track;
  const snapshot = record.tag_rule_snapshot;
  return (
    <section id="deadline" className={`card scroll-mt-24 overflow-hidden border-l-4 ${meta.borderClassName} p-4 sm:p-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Title Deadline &amp; Priority</h2>
          <p className="mt-1 text-xs text-slate-500">Derived from dates, payment state, missing documents and completion state.</p>
        </div>
        <DeadlinePriorityBadge priority={record.priority} size="lg" />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Badge tone={TRANSFER_STATUSES.tone(record.status)}>{TRANSFER_STATUSES.label(record.status)}</Badge>
        <Badge tone={DEADLINE_PAYMENT_STATUSES.tone(record.payment_status)}>{record.paymentStatusLabel}</Badge>
        {record.isWaitingOnCustomer && !record.isCompleted ? (
          <span className="rounded-full bg-slate-600 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
            Waiting on Customer
          </span>
        ) : null}
        {record.tag_expiration_overridden ? <Badge tone="purple">Expiration Overridden</Badge> : null}
        {record.target_completion_overridden ? <Badge tone="purple">Target Overridden</Badge> : null}
      </div>

      {record.deadlineNotes.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {record.deadlineNotes.map((note) => (
            <li
              key={note}
              className={`rounded-lg px-3 py-2 text-xs font-medium ${
                note.startsWith("PAYMENT WINDOW CONFLICT")
                  ? "border border-orange-200 bg-orange-50 text-orange-900"
                  : note.startsWith("Missing Tag Expiration")
                    ? "border border-red-200 bg-red-50 text-red-800"
                    : "border border-amber-200 bg-amber-50 text-amber-900"
              }`}
            >
              {note}
            </li>
          ))}
        </ul>
      ) : null}

      {record.isWaitingOnCustomer && record.waitingItems.length > 0 ? (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Waiting on Customer — exactly what is missing</p>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {record.waitingItems.map((item) => (
              <li key={item} className="break-words">{item}</li>
            ))}
          </ul>
          {record.datePriority !== "on_track" ? (
            <p className="mt-2 text-xs font-semibold text-slate-700">
              Higher-risk deadline priority displayed separately: {DEADLINE_PRIORITY_META[record.datePriority].label} (
              {DEADLINE_PRIORITY_META[record.datePriority].colorName})
            </p>
          ) : null}
        </div>
      ) : null}

      <dl className="mt-4 grid grid-cols-1 gap-x-5 gap-y-3 text-sm min-[420px]:grid-cols-2">
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Preferred completion date</dt>
          <dd className="mt-0.5 font-semibold text-slate-900">
            {formatDate(record.preferred_completion_date)}
            <span className="ml-1 text-xs font-normal text-slate-500">
              (purchase + {record.payment_window_days} days)
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Latest safe completion date</dt>
          <dd className="mt-0.5 font-semibold text-slate-900">
            {formatDate(record.latest_safe_completion_date)}
            <span className="ml-1 text-xs font-normal text-slate-500">
              (tag expiration − {record.usedSafetyBufferDays} days buffer)
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Target completion date</dt>
          <dd className="mt-0.5 text-base font-bold text-slate-900">
            {record.target_completion_date ? formatDate(record.target_completion_date) : "Missing Tag Expiration"}
            {record.target_completion_overridden ? (
              <span className="ml-1 text-[10px] font-semibold uppercase text-violet-700">Overridden</span>
            ) : null}
            <span className="block text-[11px] font-normal text-slate-500">
              Internal dealership target — not a legal deadline
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Days remaining</dt>
          <dd className="mt-0.5 text-base font-bold text-slate-900">{formatDaysRemaining(record.daysRemaining)}</dd>
        </div>
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Temporary tag expiration</dt>
          <dd className="mt-0.5 font-semibold text-slate-900">
            {record.tag_expiration_date ? formatDate(record.tag_expiration_date) : "Missing Tag Expiration"}{" "}
            <Badge tone={record.tag_expiration_type === "actual" ? "green" : record.tag_expiration_type === "estimated" ? "yellow" : "red"}>
              {expirationTypeLabel(record.tag_expiration_type)}
            </Badge>
            {record.tag_expiration_overridden ? <Badge tone="purple" className="ml-1">Overridden</Badge> : null}
          </dd>
          {record.ruleSummary ? <p className="mt-1 text-xs text-slate-500">{record.ruleSummary}</p> : null}
          {snapshot ? (
            <p className="mt-1 text-[11px] text-slate-500">
              Rule version {snapshot.version} · Effective {formatDate(snapshot.effective_date)} · Last verified{" "}
              {formatDate(snapshot.last_verified_date)} ·{" "}
              <a href={snapshot.source_url} target="_blank" rel="noreferrer" className="break-all font-semibold text-brand-700 underline">
                Official source
              </a>
            </p>
          ) : null}
        </div>
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Purchase state &amp; date</dt>
          <dd className="mt-0.5 text-slate-900">
            {record.purchase_state ? stateLabel(record.purchase_state) : "—"} · {formatDate(record.purchase_date)}
            {record.delivery_date ? (
              <span className="block text-xs text-slate-500">Delivery date: {formatDate(record.delivery_date)}</span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Temporary tag details</dt>
          <dd className="mt-0.5 text-slate-900">
            {record.tag_type_label || (record.tag_type === "unknown" ? "Not sure / rule not configured" : "—")}
            <span className="block text-xs text-slate-500">
              Issue date: {formatDate(record.temp_tag_issue_date)} · Tag number: {record.temp_tag_number || "—"}
            </span>
            {record.tag_confirmed ? (
              <span className="mt-0.5 block text-[11px] text-emerald-700">Tag type and starting event confirmed</span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payment</dt>
          <dd className="mt-0.5 text-slate-900">
            {record.paymentStatusLabel}
            <span className="block text-xs text-slate-500">
              Due {formatMoney(record.amount_due)} · Received {formatMoney(record.amount_received)} · Remaining{" "}
              {formatMoney(record.remainingBalance)}
            </span>
            {record.date_received ? (
              <span className="block text-xs text-slate-500">
                Received {formatDate(record.date_received)}
                {record.payment_method ? ` · ${PAYMENT_METHODS.label(record.payment_method)}` : ""}
              </span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Assigned employee</dt>
          <dd className="mt-0.5 text-slate-900">{record.assigned_employee_name || "—"}</dd>
        </div>
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer documents missing</dt>
          <dd className="mt-0.5 break-words text-slate-900">{record.customer_documents_missing || "—"}</dd>
        </div>
      </dl>

      {record.isCompleted ? (
        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
          <p className="font-bold">Completed {formatDate(record.actual_completion_date)}</p>
          <p className="mt-0.5 text-xs">
            Employee completing work: {record.completed_by_name || "—"}
            {record.completion_notes ? ` · Notes: ${record.completion_notes}` : ""}
          </p>
          <p className="mt-1 text-xs">
            Original target deadline, tag expiration, payment history and audit trail are preserved.
          </p>
        </div>
      ) : null}
    </section>
  );
}

export default async function TransferDetailPage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const { id } = await params;
  const location = await resolveLocationFilter();
  const [transfer, deadlineDetail, attachments, tagRules, locations, employees, transactions] = await Promise.all([
    getTransfer(id),
    getDeadlineDetail(id),
    listAttachments("customer_transfer", id),
    listTagRules({ includeInactive: true }),
    listDealershipLocations(),
    query<{ id: string; name: string }>("SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name)"),
    Promise.resolve(null),
  ]);
  if (!transfer) notFound();
  if (!locationScopeMatches(location.scope, transfer.dealership_location_id)) notFound();
  const titleTransactions = await listTitleTransactions(transfer.vehicle_id, location.scope);
  void transactions;

  const record = deadlineDetail?.record ?? null;
  const tagPhotos = attachments.filter((attachment) => attachment.category === "temp_tag");
  const canOverride = canSupervise(user.role);
  const initialized = Boolean(transfer.deadline_initialized);

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/transfers" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
          ← Back to Customer Title Transfers
        </Link>
        <Link href="/title-deadlines" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
          Customer Title Deadlines →
        </Link>
      </div>

      <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold tracking-tight text-slate-900">
            {transfer.customer_name || transfer.linked_customer_name || "Customer title transfer"}
          </h1>
          <p className="mt-1 break-words text-sm text-slate-600">
            {transfer.vehicle_label} · <span className="font-mono">{transfer.vin}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {record && initialized ? <DeadlinePriorityBadge priority={record.priority} size="md" /> : null}
          <Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>{TRANSFER_STATUSES.label(transfer.status)}</Badge>
        </div>
      </div>

      {!initialized || !record ? (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-950">
          <p className="font-semibold">Deadline information is not set up yet for this transfer.</p>
          <p className="mt-0.5 text-xs">
            Enter the purchase state, purchase date and temporary tag information in Transfer Details below to calculate
            the internal target completion date and priority. Missing tag expiration stays clearly labeled; no verified
            deadline is invented.
          </p>
        </div>
      ) : null}

      <div className="mt-5 grid grid-cols-1 gap-5 sm:mt-6 sm:gap-6 xl:grid-cols-[1.15fr_1fr]">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-semibold text-slate-900">Transfer Details</h2>
          <p className="mt-1 text-xs text-slate-500">
            Same customer title transfer record used on the Customer Title Deadlines board, vehicle page, customer profile,
            dashboard and weekly summary.
          </p>
          <div className="mt-4">
            <TransferForm
              mode="edit"
              transfer={transfer}
              tagRules={tagRules}
              locations={locations}
              employees={employees}
            />
          </div>
        </section>

        <div className="space-y-5 sm:space-y-6">
          {record && initialized ? <DeadlineSummaryPanel record={record} /> : null}

          {record && initialized && canOverride ? (
            <section className="card p-4 sm:p-5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Deadline Override</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Authorized managers and administrators can override purchase date, tag expiration, target completion or
                    safety buffer. An explanation is required and all values are recorded in history.
                  </p>
                </div>
                <DeadlineOverrideForm
                  transferId={record.id}
                  purchaseDate={record.purchase_date}
                  tagExpirationDate={record.tag_expiration_date}
                  targetCompletionDate={record.target_completion_date}
                  effectiveSafetyBufferDays={record.usedSafetyBufferDays}
                />
              </div>
            </section>
          ) : record && initialized ? (
            <section className="card p-4 text-xs text-slate-500 sm:p-5">
              Deadline overrides are restricted to managers and administrators.
            </section>
          ) : null}

          <section className="card p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900">Temporary Tag Photo</h2>
            <p className="mt-1 text-xs text-slate-500">
              Optional photograph of the printed temporary tag. Actual printed dates remain authoritative even without a
              photo.
            </p>
            <div className="mt-3">
              <TagPhotoUpload transferId={transfer.id} photos={tagPhotos} />
            </div>
          </section>

          <section className="card p-4 sm:p-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Payment Tracking</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Payment stays separate from title completion status. An unpaid balance does not automatically make a
                  title overdue.
                </p>
              </div>
              <DeadlinePaymentForm
                transferId={transfer.id}
                paymentStatus={transfer.payment_status}
                amountDue={Number(transfer.amount_due ?? 0)}
                amountReceived={Number(transfer.amount_received ?? 0)}
                dateReceived={transfer.date_received}
                paymentMethod={transfer.payment_method}
                paymentNotes={transfer.payment_notes}
              />
            </div>
            <dl className="mt-3 grid grid-cols-1 gap-2 text-sm min-[420px]:grid-cols-2">
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payment status</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">{DEADLINE_PAYMENT_STATUSES.label(transfer.payment_status)}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Remaining balance</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">
                  {formatMoney(Math.max(0, Number(transfer.amount_due ?? 0) - Number(transfer.amount_received ?? 0)))}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Amount due / received</dt>
                <dd className="mt-0.5 text-slate-800">
                  {formatMoney(transfer.amount_due)} / {formatMoney(transfer.amount_received)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Date received</dt>
                <dd className="mt-0.5 text-slate-800">{formatDate(transfer.date_received)}</dd>
              </div>
              {transfer.payment_method ? (
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payment method</dt>
                  <dd className="mt-0.5 text-slate-800">{PAYMENT_METHODS.label(transfer.payment_method)}</dd>
                </div>
              ) : null}
              {transfer.payment_notes ? (
                <div className="min-[420px]:col-span-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payment notes</dt>
                  <dd className="mt-0.5 whitespace-pre-wrap break-words text-slate-800">{transfer.payment_notes}</dd>
                </div>
              ) : null}
            </dl>
          </section>

          <section className="card p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900">Title Completion</h2>
            <p className="mt-1 text-xs text-slate-500">
              Capture the actual completion date, employee completing the work, completion notes and completion documents.
            </p>
            <div className="mt-3">
              <DeadlineCompletionForm
                transferId={transfer.id}
                completed={transfer.status === "completed"}
                employees={employees}
                currentUserId={user.id}
                completion={
                  deadlineDetail?.completion
                    ? {
                        actual_completion_date: deadlineDetail.completion.actual_completion_date,
                        completed_by_employee_id: deadlineDetail.completion.completed_by_employee_id,
                        completed_by_name: deadlineDetail.completion.completed_by_name,
                        completion_notes: deadlineDetail.completion.completion_notes,
                      }
                    : null
                }
              />
            </div>
          </section>

          <section className="card p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900">Linked Vehicle</h2>
            <Link
              href={`/vehicles/${transfer.vehicle_id}`}
              className="mt-3 block rounded-lg border border-slate-200 p-3 hover:border-brand-300 hover:bg-brand-50/40"
            >
              <p className="font-semibold text-slate-900">{transfer.vehicle_label}</p>
              <p className="font-mono text-xs text-slate-500">{transfer.vin}</p>
              <p className="mt-1 text-xs text-brand-700">Open vehicle and title record →</p>
            </Link>
          </section>

          <section className="card p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900">Attachments</h2>
            <p className="mt-1 text-xs text-slate-500">
              Temporary tag photos, completion documents and other files. Use categories Temporary Tag Photo or Title
              Completion Document for deadline files.
            </p>
            <AttachmentManager
              entityType="customer_transfer"
              entityId={transfer.id}
              initial={attachments}
              defaultCategory="other"
              canDeletePermanent={isAdminRole(user.role)}
            />
          </section>
        </div>
      </div>

      {deadlineDetail && record && initialized ? (
        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="card p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900">Payment History</h2>
            {deadlineDetail.payments.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No payment records yet.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {deadlineDetail.payments.map((payment) => (
                  <li key={payment.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{DEADLINE_PAYMENT_STATUSES.label(payment.payment_status)}</span>
                      <span className="text-xs text-slate-500">{formatDateTime(payment.created_at)}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      Due {formatMoney(payment.amount_due)} · Received {formatMoney(payment.amount_received)} · Remaining{" "}
                      {formatMoney(Math.max(0, Number(payment.amount_due) - Number(payment.amount_received)))}
                      {payment.date_received ? ` · Date received ${formatDate(payment.date_received)}` : ""}
                      {payment.payment_method ? ` · ${PAYMENT_METHODS.label(payment.payment_method)}` : ""}
                    </p>
                    {payment.payment_notes ? <p className="mt-1 whitespace-pre-wrap break-words text-xs text-slate-600">{payment.payment_notes}</p> : null}
                    <p className="mt-1 text-[11px] text-slate-500">Recorded by {payment.recorded_by_name ?? "system"}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900">Deadline Override History</h2>
            {deadlineDetail.overrides.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No deadline overrides have been recorded.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {deadlineDetail.overrides.map((override) => (
                  <li key={override.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{OVERRIDE_FIELD_LABELS[override.field] ?? override.field}</span>
                      <span className="text-xs text-slate-500">{formatDateTime(override.created_at)}</span>
                    </div>
                    <dl className="mt-1 grid grid-cols-1 gap-x-3 gap-y-1 text-xs min-[420px]:grid-cols-3">
                      <div>
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Original calculated</dt>
                        <dd className="text-slate-700">{override.original_calculated_value || "—"}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Previous value</dt>
                        <dd className="text-slate-700">{override.previous_value || "—"}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">New value</dt>
                        <dd className="font-semibold text-slate-900">{override.new_value}</dd>
                      </div>
                    </dl>
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs text-slate-700">Reason: {override.reason}</p>
                    <p className="mt-1 text-[11px] text-slate-500">Changed by {override.created_by_name ?? "system"}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900">Deadline Calculation History</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Previous calculations are kept. Updating a state rule does not rewrite these stored results.
            </p>
            {deadlineDetail.calculations.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No calculated deadlines recorded yet.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {deadlineDetail.calculations.map((calc) => (
                  <li key={calc.id} className={`rounded-lg border p-3 text-sm ${calc.is_current ? "border-brand-200 bg-brand-50/50" : "border-slate-200 bg-slate-50"}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {CALC_TRIGGER_LABELS[calc.trigger ?? ""] ?? calc.trigger ?? "Calculation"}
                        {calc.is_current ? <span className="ml-1 text-[10px] font-bold uppercase text-brand-700">Current</span> : null}
                      </span>
                      <span className="text-xs text-slate-500">{formatDateTime(calc.created_at)}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      Purchase {formatDate(calc.purchase_date)} · Tag expiration {formatDate(calc.tag_expiration_date)} (
                      {expirationTypeLabel(calc.tag_expiration_type)}) · State {calc.state_code || "—"} · Tag{" "}
                      {calc.tag_type || "—"}
                    </p>
                    <p className="mt-1 text-xs text-slate-600">
                      Payment window {calc.payment_window_days} days · Safety buffer {calc.safety_buffer_days} days ·
                      Preferred {formatDate(calc.preferred_completion_date)} · Latest safe{" "}
                      {formatDate(calc.latest_safe_completion_date)} · Target {formatDate(calc.target_completion_date)}
                    </p>
                    {calc.payment_window_conflict ? (
                      <p className="mt-1 text-xs font-semibold text-orange-800">PAYMENT WINDOW CONFLICT</p>
                    ) : null}
                    {calc.missing_tag_expiration ? (
                      <p className="mt-1 text-xs font-semibold text-red-700">Missing Tag Expiration</p>
                    ) : null}
                    <p className="mt-1 text-[11px] text-slate-500">Calculated by {calc.created_by_name ?? "system"}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900">Deadline Activity History</h2>
            {deadlineDetail.activity.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No deadline activity recorded yet.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {deadlineDetail.activity.map((item) => (
                  <li key={item.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                        {item.activity_type.replace(/_/g, " ")}
                      </span>
                      <span className="text-xs text-slate-500">{formatDateTime(item.created_at)}</span>
                    </div>
                    <p className="mt-1 break-words text-xs text-slate-700">{item.description}</p>
                    <p className="mt-1 text-[11px] text-slate-500">By {item.actor_name ?? "system"}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900">Temporary Tag Records</h2>
            {deadlineDetail.tagRecords.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No temporary tag records yet.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {deadlineDetail.tagRecords.map((tag) => (
                  <li key={tag.id} className={`rounded-lg border p-3 text-sm ${tag.is_current ? "border-slate-300 bg-white" : "border-slate-200 bg-slate-50"}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {tag.tag_type_label || tag.tag_type || "Temporary tag"}
                        {tag.is_current ? <span className="ml-1 text-[10px] font-bold uppercase text-brand-700">Current</span> : null}
                      </span>
                      <span className="text-xs text-slate-500">{formatDateTime(tag.created_at)}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      {tag.purchase_state ? stateLabel(tag.purchase_state) : "—"} · Issue {formatDate(tag.temp_tag_issue_date)} ·
                      Number {tag.temp_tag_number || "—"} · Expiration {formatDate(tag.effective_expiration_date)} (
                      {expirationTypeLabel(tag.expiration_type)}) · Tag rule v{tag.tag_rule_version ?? "—"}
                    </p>
                    {tag.tag_rule_snapshot ? (
                      <p className="mt-1 text-[11px] text-slate-500">
                        {ruleValidityLabel(tag.tag_rule_snapshot)} from {ruleStartEventLabel(tag.tag_rule_snapshot.start_event)} ·
                        Verified {formatDate(tag.tag_rule_snapshot.last_verified_date)}
                      </p>
                    ) : null}
                    {tag.confirmed ? <p className="mt-1 text-[11px] text-emerald-700">Confirmed by user</p> : null}
                    {tag.attachment_id ? (
                      <a href={`/api/attachments/${tag.attachment_id}/file`} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700">
                        View tag photo
                      </a>
                    ) : null}
                    <p className="text-[11px] text-slate-500">Recorded by {tag.created_by_name ?? "system"}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}

      <section className="mt-6">
        <h2 className="text-lg font-semibold text-slate-900">Title Transaction History</h2>
        <p className="mt-1 text-sm text-slate-500">All title transactions for the linked vehicle.</p>
        {titleTransactions.length === 0 ? (
          <div className="card mt-3 p-6 text-sm text-slate-500">No title transactions yet.</div>
        ) : (
          <div className="card mt-3 overflow-hidden">
            <div className="overflow-x-auto">
              <div className="space-y-3 p-4 lg:hidden">
                {titleTransactions.map((entry) => (
                  <article key={entry.id} className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone={TITLE_TRANSACTION_TYPES.tone(entry.transaction_type)}>
                        {TITLE_TRANSACTION_TYPES.label(entry.transaction_type)}
                      </Badge>
                      <span className="text-xs font-medium text-slate-500">{formatDate(entry.transaction_date)}</span>
                    </div>
                    <dl className="mt-3 grid grid-cols-1 gap-y-2 text-sm">
                      <div>
                        <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Holder</dt>
                        <dd className="mt-0.5 text-slate-700">
                          {entry.previous_holder || "—"} → {entry.new_holder || "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title location</dt>
                        <dd className="mt-0.5 text-slate-700">
                          {entry.previous_location || "—"} → {entry.new_location || "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Party</dt>
                        <dd className="mt-0.5 break-words text-slate-700">{entry.dealer_name || entry.party_name || "—"}</dd>
                      </div>
                    </dl>
                  </article>
                ))}
              </div>
              <table className="hidden w-full min-w-[720px] text-left text-sm lg:table">
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Type</th>
                    <th className="px-4 py-3 font-semibold">Holder</th>
                    <th className="px-4 py-3 font-semibold">Title location</th>
                    <th className="px-4 py-3 font-semibold">Party</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {titleTransactions.map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-4 py-3 text-slate-600">{formatDate(entry.transaction_date)}</td>
                      <td className="px-4 py-3">
                        <Badge tone={TITLE_TRANSACTION_TYPES.tone(entry.transaction_type)}>
                          {TITLE_TRANSACTION_TYPES.label(entry.transaction_type)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {entry.previous_holder || "—"} → {entry.new_holder || "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {entry.previous_location || "—"} → {entry.new_location || "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{entry.dealer_name || entry.party_name || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
