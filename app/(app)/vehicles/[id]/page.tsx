import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { TitleRecordForm } from "@/components/TitleRecordForm";
import { TransactionForm } from "@/components/TransactionForm";
import { VehicleForm } from "@/components/VehicleForm";
import { requirePageUser } from "@/lib/auth";
import { listAttachments } from "@/lib/attachments";
import {
  TITLE_STATUSES,
  TITLE_TRANSACTION_TYPES,
  TRANSFER_STATUSES,
  VEHICLE_STATUSES,
} from "@/lib/constants";
import { formatDate } from "@/lib/format";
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

export default async function VehicleDetailPage({ params }: { params: Params }) {
  await requirePageUser();
  const { id } = await params;
  const vehicle = await getVehicle(id);
  if (!vehicle) notFound();

  const [titleRecord, transactions, transfers, vehicleAttachments] = await Promise.all([
    getTitleRecord(vehicle.id),
    listTitleTransactions(vehicle.id),
    listTransfersForVehicle(vehicle.id),
    listAttachments("vehicle", vehicle.id),
  ]);

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/vehicles" className="text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Vehicles &amp; Titles
      </Link>

      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {vehicle.year} {vehicle.make} {vehicle.model}
          </h1>
          <p className="mt-1 font-mono text-sm text-slate-600">VIN {vehicle.vin}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone={TITLE_STATUSES.tone(vehicle.title_status)}>
              Title: {TITLE_STATUSES.label(vehicle.title_status)}
            </Badge>
            <Badge tone={VEHICLE_STATUSES.tone(vehicle.status)}>{VEHICLE_STATUSES.label(vehicle.status)}</Badge>
            <Badge tone="slate">Vehicle: {vehicle.vehicle_location || "—"}</Badge>
            <Badge tone="slate">Title: {vehicle.title_location || "—"}</Badge>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/vehicles/new" className="btn-secondary">
            Add another vehicle
          </Link>
          <Link href={`/transfers/new?vehicleId=${vehicle.id}`} className="btn-primary">
            New Customer Transfer
          </Link>
        </div>
      </div>

      <section className="card mt-6 p-5">
        <h2 className="text-base font-semibold text-slate-900">Vehicle details</h2>
        <p className="mt-1 text-xs text-slate-500">
          Vehicle location is where the car is. Title location is where the paper title is.
        </p>
        <div className="mt-4">
          <VehicleForm mode="edit" vehicle={vehicle} />
        </div>
      </section>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <section className="card p-5">
          <h2 className="text-base font-semibold text-slate-900">Title record</h2>
          <p className="mt-1 text-xs text-slate-500">One title record per vehicle.</p>
          {titleRecord ? (
            <div className="mt-4">
              <TitleRecordForm
                vehicleId={vehicle.id}
                record={{ ...titleRecord, title_status: titleRecord.title_status || vehicle.title_status }}
                titleStatus={vehicle.title_status}
              />
            </div>
          ) : null}
        </section>

        <section className="card p-5">
          <h2 className="text-base font-semibold text-slate-900">Record title transaction</h2>
          <p className="mt-1 text-xs text-slate-500">
            Every movement is saved as a new history record. The title holder and location update automatically.
          </p>
          <div className="mt-4">
            <TransactionForm
              vehicleId={vehicle.id}
              currentHolder={vehicle.title_holder}
              currentLocation={vehicle.title_location}
              dealershipLocation={vehicle.dealership_location}
            />
          </div>
        </section>
      </div>

      <section className="mt-6">
        <h2 className="text-lg font-semibold text-slate-900">Title transaction history</h2>
        <p className="mt-1 text-sm text-slate-500">Permanent record. Old transactions are never overwritten.</p>
        {transactions.length === 0 ? (
          <div className="card mt-3 p-6 text-sm text-slate-500">
            No title transactions yet. Record the first one above.
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            {transactions.map((entry) => (
              <article key={entry.id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={TITLE_TRANSACTION_TYPES.tone(entry.transaction_type)}>
                      {TITLE_TRANSACTION_TYPES.label(entry.transaction_type)}
                    </Badge>
                    <span className="text-sm font-semibold text-slate-900">{formatDate(entry.transaction_date)}</span>
                  </div>
                  <span className="text-xs text-slate-400">
                    {entry.created_by_name ? `Recorded by ${entry.created_by_name}` : ""}
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Title holder</dt>
                    <dd className="text-slate-800">
                      {entry.previous_holder || "—"} → <span className="font-semibold">{entry.new_holder || "—"}</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Title location</dt>
                    <dd className="text-slate-800">
                      {entry.previous_location || "—"} → <span className="font-semibold">{entry.new_location || "—"}</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Dealer / customer / agency</dt>
                    <dd className="text-slate-800">
                      {entry.dealer_name || entry.party_name || "—"}
                      {entry.party_type ? ` (${entry.party_type})` : ""}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Given by / Received by</dt>
                    <dd className="text-slate-800">
                      {entry.given_by || "—"} / {entry.received_by || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Tracking number</dt>
                    <dd className="text-slate-800">{entry.tracking_number || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Receipt / Return date</dt>
                    <dd className="text-slate-800">
                      {entry.receipt_date ? formatDate(entry.receipt_date) : "—"} /{" "}
                      {entry.return_date ? formatDate(entry.return_date) : "—"}
                    </dd>
                  </div>
                  {entry.notes ? (
                    <div className="sm:col-span-2 lg:col-span-3">
                      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Notes</dt>
                      <dd className="whitespace-pre-wrap text-slate-800">{entry.notes}</dd>
                    </div>
                  ) : null}
                </dl>

                {entry.attachments.length > 0 ? (
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {entry.attachments.map((file) => (
                      <li key={file.id}>
                        <a
                          href={`/api/attachments/${file.id}/file`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {file.original_filename}
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : null}

                <AttachmentManager
                  entityType="title_transaction"
                  entityId={entry.id}
                  initial={entry.attachments.map((file) => ({ ...file, uploaded_by_name: null }))}
                  compact
                  defaultCategory="title"
                />
              </article>
            ))}
          </div>
        )}
      </section>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <section className="card p-5">
          <h2 className="text-base font-semibold text-slate-900">Vehicle attachments</h2>
          <p className="mt-1 text-xs text-slate-500">PDF, JPG, PNG, HEIC, XLSX, XLS or CSV up to 25 MB.</p>
          <AttachmentManager entityType="vehicle" entityId={vehicle.id} initial={vehicleAttachments} defaultCategory="title" />
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Customer title transfers</h2>
            <Link href={`/transfers/new?vehicleId=${vehicle.id}`} className="text-xs font-semibold text-brand-700 hover:text-brand-600">
              New transfer
            </Link>
          </div>
          {transfers.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">No customer title transfers for this vehicle.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {transfers.map((transfer) => (
                <li key={transfer.id}>
                  <Link href={`/transfers/${transfer.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        {transfer.customer_name || "Customer"} · {transfer.current_title_state || "—"} →{" "}
                        {transfer.destination_title_state || "—"}
                      </p>
                      <p className="text-xs text-slate-500">Requested {formatDate(transfer.date_requested)}</p>
                    </div>
                    <Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>{TRANSFER_STATUSES.label(transfer.status)}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
