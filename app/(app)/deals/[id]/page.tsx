import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeftIcon, PencilIcon } from "@/components/Icons";
import { DeleteRecordButton } from "@/components/DeleteRecordButton";
import { DocumentsSection } from "@/components/DocumentsSection";
import { RecordNotes } from "@/components/RecordNotes";
import { getDeal } from "@/lib/deals";
import { listRecordNotes } from "@/lib/record-notes";
import { listDocuments } from "@/lib/documents";
import { formatDate } from "@/lib/format";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Deal" };

type Params = { params: Promise<{ id: string }> };

export default async function DealDetailPage({ params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const deal = await getDeal(id);
  if (!deal) notFound();
  const [documents, notes] = await Promise.all([
    listDocuments({ dealId: id, pageSize: 100 }),
    listRecordNotes("deal", id),
  ]);
  const documentsForClient = documents.documents.map((document) => ({
    ...document,
    created_at: new Date(document.created_at).toISOString(),
  }));

  return (
    <div className="mx-auto max-w-5xl">
      <Link href={deal.customer_id ? `/customers/${deal.customer_id}?tab=deals` : "/customers"} className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Deals
      </Link>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Deal {deal.deal_number}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {deal.location_name ?? "No dealership location"} · Purchase {formatDate(deal.purchase_date)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/deals/${deal.id}/edit`} className="btn-secondary">
            <PencilIcon className="h-4 w-4" /> Edit Deal
          </Link>
          <DeleteRecordButton
            endpoint={`/api/deals/${deal.id}`}
            label="Delete Deal"
            title="Delete deal?"
            description={`This permanently deletes Deal ${deal.deal_number}. Its vehicle links are removed, and the deal number is cleared from its primary vehicle. Linked vehicles, documents and expenses stay in the system but are unlinked from this deal. This cannot be undone.`}
            confirmLabel="Delete Deal"
            redirectTo={deal.customer_id ? `/customers/${deal.customer_id}?tab=deals` : "/customers"}
            className="btn-secondary text-red-600 hover:bg-red-50 hover:text-red-700"
          />
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card">
          <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">Deal</h2>
          <dl className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Deal Number</dt>
              <dd className="mt-1 text-sm text-slate-800">{deal.deal_number}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Purchase Date</dt>
              <dd className="mt-1 text-sm text-slate-800">{formatDate(deal.purchase_date)}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Sale Date</dt>
              <dd className="mt-1 text-sm text-slate-800">{formatDate(deal.sale_date)}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Location</dt>
              <dd className="mt-1 text-sm text-slate-800">{deal.location_name ?? "—"}</dd>
            </div>
          </dl>
        </section>

        <section className="card">
          <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">Linked Records</h2>
          <dl className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Customer</dt>
              <dd className="mt-1 text-sm text-slate-800">
                {deal.customer_id ? (
                  <Link href={`/customers/${deal.customer_id}`} className="font-medium text-brand-700 hover:text-brand-800">
                    Open customer profile
                  </Link>
                ) : (
                  "No customer linked"
                )}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Vehicle</dt>
              <dd className="mt-1 text-sm text-slate-800">
                {deal.vehicle_id ? (
                  <Link href={`/vehicles/${deal.vehicle_id}`} className="font-medium text-brand-700 hover:text-brand-800">
                    {deal.year} {deal.make} {deal.model}
                  </Link>
                ) : (
                  "No vehicle linked"
                )}
                {deal.vin ? <span className="block font-mono text-xs text-slate-500">{deal.vin}</span> : null}
              </dd>
            </div>
          </dl>
        </section>
      </div>

      <div className="mt-5">
        <RecordNotes recordType="deal" recordId={deal.id} notes={notes} />
      </div>

      <div className="mt-5">
        <DocumentsSection
          owner={{ type: "deal", id: deal.id }}
          documents={documentsForClient}
          heading="Deal Documents"
          emptyText="Upload bills of sale, buyer's orders and other deal paperwork."
          uploadLabel="Upload Deal Document"
        />
      </div>
    </div>
  );
}
