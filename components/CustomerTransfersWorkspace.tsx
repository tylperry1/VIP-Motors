"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Badge } from "./Badge";
import { DeadlinePriorityBadge } from "./DeadlinePriorityBadge";
import type { CustomerProfileTransfer } from "@/lib/customers";
import type { DeadlineRecord } from "@/lib/title-deadlines";
import { DEADLINE_PAYMENT_STATUSES, TRANSFER_STATUSES, stateLabel } from "@/lib/constants";
import { formatDate, formatMoney } from "@/lib/format";
import { expirationTypeLabel, formatDaysRemaining } from "@/lib/title-deadline-calc";

type FilterKey = "all" | "active" | "needs_attention" | "awaiting_documents" | "submitted" | "completed";

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "needs_attention", label: "Needs Attention" },
  { key: "awaiting_documents", label: "Awaiting Documents" },
  { key: "submitted", label: "Submitted" },
  { key: "completed", label: "Completed" },
];

export function CustomerTransfersWorkspace({
  customerId,
  transfers,
  deadlines,
}: {
  customerId: string;
  transfers: CustomerProfileTransfer[];
  deadlines: DeadlineRecord[];
}) {
  const [filter, setFilter] = useState<FilterKey>("all");
  const [search, setSearch] = useState("");

  const deadlineById = useMemo(() => new Map(deadlines.map((deadline) => [deadline.id, deadline])), [deadlines]);

  const rows = useMemo(() => {
    return transfers.map((transfer) => {
      const deadline = deadlineById.get(transfer.id) ?? null;
      const completed = transfer.status === "completed" || Boolean(transfer.date_completed);
      const priority = deadline?.priority ?? (completed ? "completed" : null);
      const needsAttention =
        !completed &&
        (Boolean(transfer.customer_documents_missing) ||
          Boolean(transfer.payment_window_conflict) ||
          Boolean(transfer.missing_tag_expiration) ||
          transfer.status === "issue" ||
          (priority ? ["overdue", "urgent", "missing_tag", "waiting_on_customer"].includes(priority) : false));
      const awaitingDocuments = !completed && Boolean(transfer.customer_documents_missing || deadline?.isWaitingOnCustomer);
      const submitted = transfer.status === "submitted" || transfer.status === "waiting_on_bmv";
      const active = !completed;
      const nextAction = deadline?.waitingReason
        ? `Waiting on customer: ${deadline.waitingReason}`
        : transfer.customer_documents_missing
          ? `Collect documents: ${transfer.customer_documents_missing}`
          : transfer.status === "ready_to_process"
            ? "Submit title transfer"
            : transfer.status === "submitted" || transfer.status === "waiting_on_bmv"
              ? "Follow up with BMV"
              : transfer.status === "issue"
                ? "Resolve transfer issue"
                : completed
                  ? "Transfer completed"
                  : "Review and process transfer";
      return { transfer, deadline, completed, priority, needsAttention, awaitingDocuments, submitted, active, nextAction };
    });
  }, [transfers, deadlineById]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (term) {
        const haystack = [
          row.transfer.vehicle_label, row.transfer.vin, row.transfer.deal_number, row.transfer.purchase_state,
          row.transfer.current_title_state, row.transfer.destination_title_state, row.transfer.dealership_location,
          row.transfer.assigned_employee_name, row.transfer.customer_documents_missing, row.transfer.status,
          row.transfer.tag_type_label, row.nextAction,
        ].filter(Boolean).join(" ").toLowerCase();
        if (!haystack.includes(term)) return false;
      }
      if (filter === "all") return true;
      if (filter === "active") return row.active;
      if (filter === "needs_attention") return row.needsAttention;
      if (filter === "awaiting_documents") return row.awaitingDocuments;
      if (filter === "submitted") return row.submitted;
      return row.completed;
    });
  }, [rows, filter, search]);

  return (
    <section className="mt-5" aria-label="Customer Title Transfers" data-customer-transfers-workspace>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Customer Title Transfers</h2>
          <p className="mt-1 text-sm text-slate-500">
            Customer Title Deadlines, temporary tag dates and transfer progress together. Internal dealership targets are not legal deadlines.
          </p>
        </div>
        <Link href={`/transfers/new?customerId=${customerId}`} className="btn-primary w-full text-center sm:w-auto">
          New Customer Transfer
        </Link>
      </div>

      <div className="card mt-4 p-3 sm:p-4">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Transfer filters">
          {FILTERS.map((item) => {
            const count = rows.filter((row) => {
              if (item.key === "all") return true;
              if (item.key === "active") return row.active;
              if (item.key === "needs_attention") return row.needsAttention;
              if (item.key === "awaiting_documents") return row.awaitingDocuments;
              if (item.key === "submitted") return row.submitted;
              return row.completed;
            }).length;
            const selected = filter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setFilter(item.key)}
                data-transfer-filter={item.key}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold ${
                  selected ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {item.label}
                <span className={selected ? "text-white/80" : "text-slate-400"}>{count}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-3">
          <label htmlFor="transfer-search" className="label">Search title transfers</label>
          <input id="transfer-search" className="input" placeholder="Vehicle, VIN, deal number, state, employee, document, status…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
      </div>

      {transfers.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No customer title transfers for this customer.</div>
      ) : filtered.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No title transfers match these filters.</div>
      ) : (
        <div className="mt-4 space-y-3" data-customer-transfer-list>
          {filtered.map(({ transfer, deadline, priority, nextAction }) => (
            <article key={transfer.id} data-transfer-row={transfer.id} className="card overflow-hidden p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/transfers/${transfer.id}#deadline`} className="text-base font-bold text-slate-900 hover:text-brand-700">
                      {transfer.vehicle_label}
                    </Link>
                    <Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>{TRANSFER_STATUSES.label(transfer.status)}</Badge>
                    {priority ? <DeadlinePriorityBadge priority={priority} size="sm" /> : null}
                  </div>
                  <p className="mt-1 break-all font-mono text-xs text-slate-500">{transfer.vin}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Deal {transfer.deal_number || "—"} · {transfer.dealership_location || "No dealership"} · Requested {formatDate(transfer.date_requested)}
                  </p>
                </div>
                <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                  <Link href={`/transfers/${transfer.id}#deadline`} className="btn-secondary btn-sm flex-1 text-center sm:flex-none">Open Transfer</Link>
                  <Link href={`/vehicles/${transfer.vehicle_id}?tab=title-transactions`} className="btn-secondary btn-sm flex-1 text-center sm:flex-none">Title Transactions</Link>
                </div>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm min-[420px]:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Applicable state</dt>
                  <dd className="mt-0.5 text-slate-700">{transfer.purchase_state ? stateLabel(transfer.purchase_state) : transfer.destination_title_state ? stateLabel(transfer.destination_title_state) : "—"}{transfer.current_title_state || transfer.destination_title_state ? <span className="block text-xs text-slate-500">{transfer.current_title_state ? stateLabel(transfer.current_title_state) : "—"} → {transfer.destination_title_state ? stateLabel(transfer.destination_title_state) : "—"}</span> : null}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Transfer type</dt>
                  <dd className="mt-0.5 text-slate-700">{transfer.tag_type_label || "Standard title transfer"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Assigned employee</dt>
                  <dd className="mt-0.5 text-slate-700">{transfer.assigned_employee_name || "Unassigned"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Required documents</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{transfer.customer_documents_missing || "No missing documents recorded"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Applicable deadline</dt>
                  <dd className="mt-0.5 text-slate-700">
                    {deadline?.target_completion_date ? `Target ${formatDate(deadline.target_completion_date)}` : "No target recorded"}
                    {deadline?.tag_expiration_date ? (
                      <span className="block text-xs text-slate-500">
                        Tag expires {formatDate(deadline.tag_expiration_date)} · {expirationTypeLabel(deadline.tag_expiration_type)}
                      </span>
                    ) : null}
                    {deadline && deadline.daysRemaining !== null ? (
                      <span className="block text-xs text-slate-500">{formatDaysRemaining(deadline.daysRemaining)}</span>
                    ) : null}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Next required action</dt>
                  <dd className="mt-0.5 break-words font-medium text-slate-800">{nextAction}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Submission date</dt>
                  <dd className="mt-0.5 text-slate-700">{transfer.date_submitted ? formatDate(transfer.date_submitted) : "Not submitted"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Completion date</dt>
                  <dd className="mt-0.5 text-slate-700">{transfer.date_completed ? formatDate(transfer.date_completed) : "Not completed"}</dd>
                </div>
                <div className="col-span-2 lg:col-span-4">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payment / balance</dt>
                  <dd className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <Badge tone={DEADLINE_PAYMENT_STATUSES.tone(transfer.payment_status || "not_due")}>
                      {DEADLINE_PAYMENT_STATUSES.label(transfer.payment_status || "not_due")}
                    </Badge>
                    <span>Remaining {formatMoney(deadline?.remainingBalance ?? Math.max(0, Number(transfer.amount_due || 0) - Number(transfer.amount_received || 0)))}</span>
                    {transfer.notes ? <span className="basis-full whitespace-pre-wrap text-slate-600">{transfer.notes}</span> : null}
                  </dd>
                </div>
              </dl>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
