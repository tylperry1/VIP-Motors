import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { TransferForm } from "@/components/TransferForm";
import { requirePageUser } from "@/lib/auth";
import { isAdminRole } from "@/lib/roles";
import { listAttachments } from "@/lib/attachments";
import { TITLE_TRANSACTION_TYPES, TRANSFER_STATUSES } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import { locationScopeMatches, resolveLocationFilter } from "@/lib/location-filter";
import { listTitleTransactions } from "@/lib/titles";
import { getTransfer } from "@/lib/transfers";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customer Title Transfer" };

type Params = Promise<{ id: string }>;

export default async function TransferDetailPage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const { id } = await params;
  const location = await resolveLocationFilter();
  const transfer = await getTransfer(id);
  if (!transfer) notFound();
  if (!locationScopeMatches(location.scope, transfer.dealership_location_id)) notFound();

  const [transactions, attachments] = await Promise.all([
    listTitleTransactions(transfer.vehicle_id, location.scope),
    listAttachments("customer_transfer", transfer.id),
  ]);

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/transfers" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Customer Title Transfers
      </Link>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold tracking-tight text-slate-900">
            {transfer.customer_name || transfer.linked_customer_name || "Customer title transfer"}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {transfer.vehicle_label} · <span className="font-mono">{transfer.vin}</span>
          </p>
        </div>
        <Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>{TRANSFER_STATUSES.label(transfer.status)}</Badge>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 sm:mt-6 sm:gap-6 xl:grid-cols-[1.4fr_1fr]">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-semibold text-slate-900">Transfer details</h2>
          <div className="mt-4">
            <TransferForm mode="edit" transfer={transfer} />
          </div>
        </section>

        <div className="space-y-5 sm:space-y-6">
          <section className="card p-4 sm:p-5">
            <h2 className="text-base font-semibold text-slate-900">Linked vehicle</h2>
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

      <section className="mt-6">
        <h2 className="text-lg font-semibold text-slate-900">Title transaction history</h2>
        <p className="mt-1 text-sm text-slate-500">All title transactions for the linked vehicle.</p>
        {transactions.length === 0 ? (
          <div className="card mt-3 p-6 text-sm text-slate-500">No title transactions yet.</div>
        ) : (
          <div className="card mt-3 overflow-hidden">
            <div className="overflow-x-auto">
              <div className="space-y-3 p-4 lg:hidden">
                {transactions.map((entry) => (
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
                  {transactions.map((entry) => (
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
