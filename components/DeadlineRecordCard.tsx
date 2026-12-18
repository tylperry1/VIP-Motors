"use client";

import Link from "next/link";
import { Badge } from "./Badge";
import { DeadlinePaymentForm } from "./DeadlinePaymentForm";
import { DeadlinePriorityBadge } from "./DeadlinePriorityBadge";
import { DEADLINE_PAYMENT_STATUSES, TRANSFER_STATUSES, stateLabel } from "@/lib/constants";
import { formatDate, formatMoney } from "@/lib/format";
import {
  DEADLINE_PRIORITY_META,
  expirationTypeLabel,
  formatDaysRemaining,
  ruleStartEventLabel,
  ruleValidityLabel,
  type DeadlinePriority,
} from "@/lib/title-deadline-calc";
import type { DeadlineRecord } from "@/lib/title-deadlines";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children}</dd>
    </div>
  );
}

export function DeadlineRecordCard({ record }: { record: DeadlineRecord }) {
  const meta = DEADLINE_PRIORITY_META[record.priority as DeadlinePriority] ?? DEADLINE_PRIORITY_META.on_track;
  const snapshot = record.tag_rule_snapshot;
  const paymentTone = DEADLINE_PAYMENT_STATUSES.tone(record.payment_status);
  const showWaitingSecondary = record.isWaitingOnCustomer && record.priority !== "waiting_customer" && !record.isCompleted;
  const expirationLabel = expirationTypeLabel(record.tag_expiration_type);
  const expirationBadgeTone = record.tag_expiration_type === "actual" ? "green" : record.tag_expiration_type === "estimated" ? "yellow" : "red";

  return (
    <article className={`card overflow-hidden border-l-4 ${meta.borderClassName} p-4 sm:p-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <Link href={`/transfers/${record.id}#deadline`} className="inline-flex min-h-[44px] items-center break-words text-lg font-bold leading-snug text-slate-900 hover:text-brand-700">
            {record.display_customer_name || record.customer_name || "Customer title transfer"}
          </Link>
          <p className="mt-0.5 break-all font-mono text-xs text-slate-500">VIN {record.vin}</p>
        </div>
        <DeadlinePriorityBadge priority={record.priority} size="lg" />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Badge tone={TRANSFER_STATUSES.tone(record.status)}>{TRANSFER_STATUSES.label(record.status)}</Badge>
        <Badge tone={paymentTone}>{record.paymentStatusLabel}</Badge>
        {record.isWaitingOnCustomer && !record.isCompleted ? (
          <span className="inline-flex items-center rounded-full bg-slate-600 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
            Waiting on Customer
          </span>
        ) : null}
        {record.tag_expiration_overridden ? <Badge tone="purple">Expiration Overridden</Badge> : null}
        {record.target_completion_overridden ? <Badge tone="purple">Target Overridden</Badge> : null}
        {record.completionMissing ? <Badge tone="red">Completion Info Missing</Badge> : null}
      </div>

      {record.deadlineNotes.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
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

      {record.isWaitingOnCustomer && record.waitingReason ? (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <p className="font-bold uppercase tracking-wide text-slate-500">Waiting on Customer — what is missing</p>
          <p className="mt-0.5 break-words">{record.waitingReason}</p>
        </div>
      ) : null}

      {showWaitingSecondary ? (
        <p className="mt-2 text-xs font-semibold text-slate-600">
          Separate indicator: Waiting on Customer
          {record.waitingReason ? ` — ${record.waitingReason}` : ""}
        </p>
      ) : null}

      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
        <Link href={`/vehicles/${record.vehicle_id}`} className="inline-flex min-h-[44px] items-center break-words text-sm font-semibold text-slate-900 hover:text-brand-700">
          {record.vehicle_label}
        </Link>
        <p className="mt-0.5 break-all font-mono text-xs text-slate-500">{record.vin}</p>
        <p className="mt-1 break-words text-xs text-slate-500">
          Dealership: {record.dealership_location || "Unassigned"}
        </p>
      </div>

      <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 min-[420px]:grid-cols-2 lg:grid-cols-3">
        <Field label="Deal number">{record.deal_number || "—"}</Field>
        <Field label="Purchase state">
          {record.purchase_state ? stateLabel(record.purchase_state) : "—"}
        </Field>
        <Field label="Purchase date">{formatDate(record.purchase_date)}</Field>
        <Field label="Temporary tag expiration">
          <span className="font-semibold text-slate-900">{formatDate(record.tag_expiration_date)}</span>{" "}
          <Badge tone={expirationBadgeTone}>{expirationLabel}</Badge>
          {snapshot ? (
            <span className="mt-1 block text-xs text-slate-500">
              {snapshot.state_name} · {snapshot.tag_type_label} · {ruleValidityLabel(snapshot)} from{" "}
              {ruleStartEventLabel(snapshot.start_event)}
            </span>
          ) : record.tag_type === "unknown" ? (
            <span className="mt-1 block text-xs text-slate-500">Tag type not confirmed / rule not configured</span>
          ) : null}
        </Field>
        <Field label="Target completion">
          {record.target_completion_date ? (
            <span className="font-semibold text-slate-900">{formatDate(record.target_completion_date)}</span>
          ) : (
            <span className="font-semibold text-red-700">Missing Tag Expiration</span>
          )}
          <span className="mt-1 block text-[11px] text-slate-400">Internal dealership target — not a legal deadline</span>
        </Field>
        <Field label="Days remaining">
          <span
            className={`font-bold ${
              record.daysRemaining !== null && record.daysRemaining < 0
                ? "text-red-700"
                : record.daysRemaining !== null && record.daysRemaining <= 3
                  ? "text-orange-700"
                  : "text-slate-900"
            }`}
          >
            {formatDaysRemaining(record.daysRemaining)}
          </span>
        </Field>
        <Field label="Payment">
          <span>{record.paymentStatusLabel}</span>
          <span className="mt-0.5 block text-xs text-slate-500">
            Due {formatMoney(record.amount_due)} · Received {formatMoney(record.amount_received)} · Remaining{" "}
            {formatMoney(record.remainingBalance)}
          </span>
        </Field>
        <Field label="Title processing status">{TRANSFER_STATUSES.label(record.status)}</Field>
        <Field label="Assigned employee">{record.assigned_employee_name || "—"}</Field>
        {record.isCompleted && (record.actual_completion_date || record.completed_by_name) ? (
          <Field label="Completed">
            {formatDate(record.actual_completion_date)}
            {record.completed_by_name ? ` · ${record.completed_by_name}` : ""}
          </Field>
        ) : null}
        {record.ruleSummary ? <Field label="Rule used">{record.ruleSummary}</Field> : null}
      </dl>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Link href={`/transfers/${record.id}#deadline`} className="btn-primary w-full text-center sm:w-auto">
          Open full title record
        </Link>
        <DeadlinePaymentForm
          transferId={record.id}
          paymentStatus={record.payment_status}
          amountDue={record.amount_due}
          amountReceived={record.amount_received}
          dateReceived={record.date_received}
          paymentMethod={record.payment_method}
          paymentNotes={record.payment_notes}
        />
      </div>
    </article>
  );
}
