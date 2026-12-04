import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarIcon, ChevronLeftIcon, MapPinIcon, PencilIcon, UserIcon } from "@/components/Icons";
import { DocumentsSection } from "@/components/DocumentsSection";
import { RecordNotes } from "@/components/RecordNotes";
import { RecordVehicleSale } from "@/components/RecordVehicleSale";
import { MarkReviewedButton } from "@/components/MarkReviewedButton";
import { RegistrationHistoryPanel } from "@/components/registration/RegistrationHistoryPanel";
import { VehicleResourcesPanel } from "@/components/resources/VehicleResourcesPanel";
import { StatusSelect } from "@/components/StatusSelect";
import { StatusBadge } from "@/components/StatusBadge";
import { TitlesOutPanel } from "@/components/TitlesOutPanel";
import { VehicleTabs } from "@/components/VehicleTabs";
import { saleStatusLabel, statusLabel, titleSourceLabel } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/format";
import { getStatusHistory, getVehicle, getVehicleDocuments, getVehicleOwnershipHistory } from "@/lib/vehicles";
import { getDealsForVehicle } from "@/lib/deals";
import { listRecordNotes } from "@/lib/record-notes";
import { getSubmissionDocuments, getSubmissionForVehicle } from "@/lib/titles-out";
import { getTotalLossForVehicle } from "@/lib/total-loss";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Vehicle" };
  const vehicle = await getVehicle(id);
  return { title: vehicle ? `${vehicle.year} ${vehicle.make} ${vehicle.model}` : "Vehicle" };
}

function InfoCell({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 px-4 py-4">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
        <p className="mt-0.5 text-sm font-medium leading-snug text-slate-800">{value}</p>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-1 text-sm text-slate-800">{value || "—"}</dd>
    </div>
  );
}

export default async function VehicleDetailPage({ params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const vehicle = await getVehicle(id);
  if (!vehicle) notFound();

  const [documents, history, submission, totalLoss, owners, deals, notes] = await Promise.all([
    getVehicleDocuments(id),
    getStatusHistory(id),
    getSubmissionForVehicle(id),
    getTotalLossForVehicle(id),
    getVehicleOwnershipHistory(id),
    getDealsForVehicle(id),
    listRecordNotes("vehicle", id),
  ]);
  const submissionDocuments = submission ? await getSubmissionDocuments(submission.id) : [];

  const documentsForClient = documents.map((document) => ({
    ...document,
    created_at: new Date(document.created_at).toISOString(),
  }));
  const submissionDocumentsForClient = submissionDocuments.map((document) => ({
    ...document,
    created_at: new Date(document.created_at).toISOString(),
  }));

  const details = (
    <div className="space-y-5">
      {vehicle.needs_review ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-semibold">This imported record needs review</p>
              <p className="mt-0.5">{vehicle.review_note ?? "Check the imported values against the workbook."}</p>
              {vehicle.source_sheet ? (
                <p className="mt-1 text-xs">
                  Source: {vehicle.source_sheet}
                  {vehicle.source_row ? ` · row ${vehicle.source_row}` : ""}
                </p>
              ) : null}
            </div>
            <MarkReviewedButton vehicleId={vehicle.id} />
          </div>
        </div>
      ) : null}

      <section className="card">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Vehicle Information</h2>
          <Link href={`/vehicles/${vehicle.id}/edit`} className="btn-secondary px-3 py-2 text-xs">
            <PencilIcon className="h-3.5 w-3.5" />
            Edit Record
          </Link>
        </div>
        <dl className="grid grid-cols-1 gap-5 px-5 py-5 sm:grid-cols-2 lg:grid-cols-3">
          <DetailRow label="VIN" value={<span className="font-mono text-xs sm:text-sm">{vehicle.vin}</span>} />
          <DetailRow label="Year" value={vehicle.year} />
          <DetailRow label="Make" value={vehicle.make} />
          <DetailRow label="Model" value={vehicle.model} />
          <DetailRow label="Customer State" value={vehicle.state} />
          <DetailRow label="BMV State" value={vehicle.bmv_state} />
          <DetailRow label="Title Number" value={vehicle.title_number} />
          <DetailRow label="Title Source" value={titleSourceLabel(vehicle.title_source)} />
          {vehicle.repossession_date ? (
            <DetailRow label="Repossession Date" value={formatDate(vehicle.repossession_date)} />
          ) : null}
          {vehicle.repossessed_from ? (
            <DetailRow label="Repossessed From" value={vehicle.repossessed_from} />
          ) : null}
          <DetailRow label="Dealership Location" value={vehicle.location_name} />
          <DetailRow label="Sale Status" value={saleStatusLabel(vehicle.sale_status)} />
          <DetailRow label="Current Status" value={<StatusBadge status={vehicle.status} />} />
        </dl>
      </section>

      <section className="card">
        <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">
          Deal Information
        </h2>
        <dl className="grid grid-cols-1 gap-5 px-5 py-5 sm:grid-cols-3">
          <DetailRow label="Deal Number" value={vehicle.deal_number} />
          <DetailRow label="Paid Via" value={vehicle.paid_via} />
          <DetailRow label="Purchase Date" value={formatDate(vehicle.purchase_date)} />
          <DetailRow label="Completion Deadline" value={formatDate(vehicle.complete_by)} />
          <DetailRow label="Contact Date" value={formatDate(vehicle.contact_date)} />
          {vehicle.source_sheet ? (
            <DetailRow
              label="Workbook Source"
              value={`${vehicle.source_sheet}${vehicle.source_row ? ` · row ${vehicle.source_row}` : ""}`}
            />
          ) : null}
        </dl>
      </section>

      <section className="card">
        <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">
          Customer Information
        </h2>
        <dl className="grid grid-cols-1 gap-5 px-5 py-5 sm:grid-cols-3">
          <DetailRow
            label="Customer Name"
            value={
              vehicle.customer_id ? (
                <Link href={`/customers/${vehicle.customer_id}`} className="font-semibold text-brand-700 hover:text-brand-800">
                  {vehicle.customer_name ?? "Open customer"}
                </Link>
              ) : (
                vehicle.customer_name ?? "Not sold — no customer on file"
              )
            }
          />
          <DetailRow label="Customer ID" value={vehicle.customer_number ?? "—"} />
          <DetailRow label="Phone" value={vehicle.customer_phone} />
          <DetailRow label="Email" value={vehicle.customer_email} />
        </dl>
      </section>

      <section className="card">
        <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">
          Related Records
        </h2>
        <dl className="grid grid-cols-1 gap-5 px-5 py-5 sm:grid-cols-3">
          <DetailRow
            label="Customer Profile"
            value={
              vehicle.customer_id ? (
                <Link href={`/customers/${vehicle.customer_id}`} className="font-semibold text-brand-700 hover:text-brand-800">
                  Open customer profile
                </Link>
              ) : (
                "Not linked"
              )
            }
          />
          <DetailRow
            label="Deal Record"
            value={
              vehicle.deal_id ? (
                <Link href={`/deals/${vehicle.deal_id}`} className="font-semibold text-brand-700 hover:text-brand-800">
                  Deal {vehicle.deal_number ?? ""}
                </Link>
              ) : (
                "No deal record"
              )
            }
          />
          <DetailRow
            label="Total Loss"
            value={
              totalLoss ? (
                <Link href={`/total-loss/${totalLoss.id}`} className="font-semibold text-brand-700 hover:text-brand-800">
                  {totalLoss.insurance_company} · {totalLoss.claim_number ?? "No claim #"}
                </Link>
              ) : (
                "No total-loss case"
              )
            }
          />
        </dl>
      </section>

      <section className="card">
        <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">Title Timeline</h2>
        <dl className="grid grid-cols-1 gap-5 px-5 py-5 sm:grid-cols-2 lg:grid-cols-3">
          <DetailRow label="Date Added" value={formatDate(vehicle.date_added)} />
          <DetailRow label="Purchase Date" value={formatDate(vehicle.purchase_date)} />
          <DetailRow label="Sale Date" value={formatDate(vehicle.sale_date)} />
          <DetailRow label="Date Title Received" value={formatDate(vehicle.date_title_received)} />
          <DetailRow label="Date Submitted to BMV" value={formatDate(vehicle.date_submitted)} />
          <DetailRow label="Date Title Issued" value={formatDate(vehicle.date_issued)} />
        </dl>
      </section>

      <RecordNotes recordType="vehicle" recordId={vehicle.id} notes={notes} />

      <section className="card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Sales & Ownership History</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            A repossessed vehicle can be sold again. Each prior owner stays on the record.
          </p>
        </div>
        <div className="border-b border-slate-200 px-5 py-4">
          <RecordVehicleSale vehicleId={vehicle.id} />
        </div>
        <div className="px-5 py-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Owners</h3>
          <ul className="mt-2 divide-y divide-slate-100">
            {owners.map((owner) => (
              <li key={owner.customer_id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/customers/${owner.customer_id}`} className="text-sm font-semibold text-brand-700 hover:text-brand-800">
                    {owner.customer_name}
                  </Link>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                    {owner.relationship.replaceAll("_", " ")}
                  </span>
                  {owner.is_current ? (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                      Current owner
                    </span>
                  ) : null}
                </div>
                <p className="text-xs text-slate-500">
                  {formatDate(owner.start_date)} – {owner.is_current ? "Present" : formatDate(owner.end_date)}
                </p>
              </li>
            ))}
            {owners.length === 0 ? (
              <li className="py-2 text-sm text-slate-500">No owners are recorded for this vehicle yet.</li>
            ) : null}
          </ul>
        </div>
        <div className="border-t border-slate-200 px-5 py-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Deals</h3>
          <ul className="mt-2 divide-y divide-slate-100">
            {deals.map((deal) => (
              <li key={deal.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <Link href={`/deals/${deal.id}`} className="text-sm font-semibold text-brand-700 hover:text-brand-800">
                  Deal {deal.deal_number}
                </Link>
                <p className="text-xs text-slate-500">
                  Purchase {formatDate(deal.purchase_date)} · Sale {formatDate(deal.sale_date)} ·{" "}
                  {deal.location_name ?? "No location"}
                </p>
              </li>
            ))}
            {deals.length === 0 ? (
              <li className="py-2 text-sm text-slate-500">No deals are linked to this vehicle yet.</li>
            ) : null}
          </ul>
        </div>
      </section>

      <section className="card">
        <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">Status History</h2>
        <ul className="divide-y divide-slate-100">
          {history.map((entry) => (
            <li key={entry.id} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <StatusBadge status={entry.new_status} />
                <span className="text-xs text-slate-500">
                  {entry.previous_status ? `from ${statusLabel(entry.previous_status)}` : "record created"}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                {entry.changed_by_name ?? "System"} · {formatDateTime(entry.changed_at)}
              </p>
            </li>
          ))}
          {history.length === 0 ? (
            <li className="px-5 py-6 text-sm text-slate-500">No status changes recorded yet.</li>
          ) : null}
        </ul>
      </section>
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/vehicles" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Title Tracker
      </Link>

      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {vehicle.year} {vehicle.make} {vehicle.model}
          </h1>
          <p className="mt-1 font-mono text-xs text-slate-500">VIN: {vehicle.vin}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset ${
              vehicle.sale_status === "sold"
                ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                : "bg-slate-100 text-slate-600 ring-slate-200"
            }`}
          >
            {saleStatusLabel(vehicle.sale_status)}
          </span>
          <StatusSelect vehicleId={vehicle.id} status={vehicle.status} />
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white shadow-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <InfoCell
          icon={<UserIcon className="h-4 w-4" />}
          label="Customer"
          value={
            vehicle.customer_id ? (
              <Link href={`/customers/${vehicle.customer_id}`} className="hover:text-brand-700">
                {vehicle.customer_name ?? "Open customer"}
              </Link>
            ) : (
              vehicle.customer_name ?? "—"
            )
          }
        />
        <InfoCell icon={<MapPinIcon className="h-4 w-4" />} label="Location" value={vehicle.location_name} />
        <InfoCell icon={<MapPinIcon className="h-4 w-4" />} label="BMV State" value={vehicle.bmv_state ?? "—"} />
        <InfoCell
          icon={<CalendarIcon className="h-4 w-4" />}
          label="Complete By"
          value={formatDate(vehicle.complete_by)}
        />
      </div>

      <VehicleTabs
        documentsCount={documents.length}
        documents={<DocumentsSection vehicleId={vehicle.id} documents={documentsForClient} />}
        titlesOut={
          <TitlesOutPanel
            vehicleId={vehicle.id}
            vin={vehicle.vin}
            vehicleTitleSource={vehicle.title_source}
            vehicleRepossessionDate={vehicle.repossession_date}
            vehicleRepossessedFrom={vehicle.repossessed_from}
            submission={submission}
            documents={submissionDocumentsForClient}
          />
        }
        registration={
          <RegistrationHistoryPanel vehicleId={vehicle.id} vin={vehicle.vin} vehicleState={vehicle.state} />
        }
        resources={<VehicleResourcesPanel vehicleId={vehicle.id} />}
        details={details}
      />
    </div>
  );
}
