import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { DirectoryOrganizationContacts } from "@/components/DirectoryOrganizationContacts";
import { QuickLocationUpdate } from "@/components/QuickLocationUpdate";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { stateLabel } from "@/lib/constants";
import { getCentralLocationProfile } from "@/lib/central-locations";
import { getDirectoryBmvProfile, listContactOptions } from "@/lib/directory";
import { formatDate } from "@/lib/format";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const profile = await getDirectoryBmvProfile(id).catch(() => null);
  return { title: profile ? profile.office.name : "BMV Office" };
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children || "—"}</dd>
    </div>
  );
}

export default async function DirectoryBmvProfilePage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, "bmv:view")) redirect("/dashboard");
  const { id } = await params;
  const [profile, contactOptions, centralProfile] = await Promise.all([
    getDirectoryBmvProfile(id),
    listContactOptions(),
    getCentralLocationProfile("bmv", id).catch(() => null),
  ]);
  if (!profile) notFound();
  const officeTitleRecords = centralProfile?.titleRecords ?? [];
  const canQuickUpdate = accessHas(access, "titles:edit");
  const { office, usage, contacts, documents } = profile;
  const canEdit = isAdminRole(user.role) || accessHas(access, "administration:edit");
  const canUpload = accessHas(access, "documents:create");

  return (
    <div className="mx-auto max-w-7xl" data-directory-profile="bmv_office">
      <Link href="/directory/bmv-offices" className="inline-flex min-h-[40px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">← Back to BMV Offices</Link>
      <header className="mt-2 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words text-2xl font-bold tracking-tight text-slate-900">{office.name}</h1>
              <Badge tone="yellow">BMV Office</Badge>
              {office.state ? <Badge tone="slate">{office.state}</Badge> : null}
              <Badge tone={office.active ? "green" : "slate"}>{office.active ? "Active" : "Inactive"}</Badge>
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
              <span>{[office.street_address, office.city, office.state, office.zip].filter(Boolean).join(", ") || "No address"}</span>
              {office.phone ? <><span aria-hidden="true">·</span><a href={`tel:${office.phone}`} className="hover:text-brand-700">{office.phone}</a></> : null}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/settings/bmv-locations" className="btn-secondary">BMV settings</Link>
            <Link href={`/vehicles?bmvLocationId=${office.id}`} className="btn-secondary">Related title vehicles</Link>
          </div>
        </div>
      </header>

      <section className="card mt-5 p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Office information</h2>
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <Info label="Office name">{office.name}</Info>
          <Info label="State">{office.state ? stateLabel(office.state) : null}</Info>
          <Info label="Branch identifier">{office.branch_identifier}</Info>
          <Info label="Phone">{office.phone}</Info>
          <Info label="Email">{office.email ? <a href={`mailto:${office.email}`} className="break-all text-brand-700">{office.email}</a> : null}</Info>
          <Info label="Website">{office.website ? <a href={office.website} target="_blank" rel="noopener noreferrer" className="break-all text-brand-700">{office.website}</a> : null}</Info>
          <Info label="Physical address">{[office.street_address, office.city, office.state, office.zip].filter(Boolean).join(", ")}</Info>
          <Info label="Mailing address">{[office.mailing_address_line1, office.mailing_city, office.mailing_state, office.mailing_zip].filter(Boolean).join(", ")}</Info>
          <Info label="Last updated">{formatDate(office.updated_at)}</Info>
          <div className="sm:col-span-2 lg:col-span-3"><Info label="Published office hours"><span className="whitespace-pre-wrap">{office.office_hours}</span></Info></div>
          <div className="sm:col-span-2 lg:col-span-3"><Info label="Submission methods"><span className="whitespace-pre-wrap">{office.submission_methods}</span></Info></div>
          <div className="sm:col-span-2 lg:col-span-3"><Info label="Mailing instructions"><span className="whitespace-pre-wrap">{office.mailing_instructions}</span></Info></div>
          <div className="sm:col-span-2 lg:col-span-3"><Info label="Appointment information"><span className="whitespace-pre-wrap">{office.appointment_info}</span></Info></div>
          <div className="sm:col-span-2 lg:col-span-3"><Info label="Internal processing notes"><span className="whitespace-pre-wrap">{office.internal_processing_notes || office.notes}</span></Info></div>
        </dl>
        <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
          State-specific legal requirements and submission rules stay in the existing authoritative BMV configuration. This profile records office contact and processing details only.
        </p>
      </section>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section id="contacts" className="card scroll-mt-24 p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Clerks and contacts</h2>
          <p className="mt-1 text-xs text-slate-500">People associated with this BMV office. The same contact can also belong to other organizations.</p>
          <div className="mt-3">
            <DirectoryOrganizationContacts
              organizationType="bmv_office"
              organizationId={office.id}
              initialContacts={contacts}
              contactOptions={contactOptions}
              canEdit={accessHas(access, "customers:edit")}
            />
          </div>
        </section>

        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Documents</h2>
          <p className="mt-1 text-xs text-slate-500">Forms, correspondence and processing files for this office.</p>
          {canUpload || documents.length > 0 ? (
            <AttachmentManager entityType="bmv_office" entityId={office.id} initial={documents} defaultCategory="other" autoRefresh={false} canDeletePermanent={isAdminRole(user.role)} />
          ) : <p className="mt-3 text-sm text-slate-500">No documents are available for this office.</p>}
        </section>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div><h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Related title transactions</h2><p className="mt-1 text-xs text-slate-500">{usage.title_transaction_count} transaction{usage.title_transaction_count === 1 ? "" : "s"}</p></div>
          </div>
          {usage.title_transactions.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No title transactions reference this office yet.</p> : (
            <ul className="divide-y divide-slate-100">
              {usage.title_transactions.slice(0, 30).map((entry) => (
                <li key={entry.id} className="px-5 py-3 text-sm">
                  <Link href={`/vehicles/${entry.vehicle_id}#title-history`} className="font-semibold text-brand-700 hover:text-brand-600">{entry.vehicle_label || entry.vin}</Link>
                  <p className="mt-0.5 text-xs text-slate-500">{formatDate(entry.transaction_date)} · {entry.transaction_type} · saved office: {entry.bmv_location_name_snapshot || "—"}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div><h2 className="text-base font-bold uppercase tracking-wide text-slate-900">BMV workflows</h2><p className="mt-1 text-xs text-slate-500">{usage.workflow_count} workflow{usage.workflow_count === 1 ? "" : "s"}</p></div>
          </div>
          {usage.workflows.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No BMV workflows reference this office yet.</p> : (
            <ul className="divide-y divide-slate-100">
              {usage.workflows.slice(0, 30).map((workflow) => (
                <li key={workflow.id} className="px-5 py-3 text-sm">
                  <Link href={`/bmv-documents/workflows/${workflow.id}`} className="font-semibold text-brand-700 hover:text-brand-600">{workflow.workflow_number} · {workflow.template_name}</Link>
                  <p className="mt-0.5 text-xs text-slate-500">{workflow.state_code} · started {formatDate(workflow.start_date)} · {workflow.status}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section id="titles-at-location" className="card mt-5 scroll-mt-24 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Titles physically at this BMV office</h2>
            <p className="mt-0.5 text-xs text-slate-500">Physical title custody records matched to this office. Use Update Physical Location to move a title and keep permanent history.</p>
          </div>
          <span className="text-xs text-slate-500">{officeTitleRecords.length}</span>
        </div>
        {officeTitleRecords.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No title records are physically held at this BMV office.</p> : (
          <ul className="divide-y divide-slate-100">
            {officeTitleRecords.slice(0, 50).map((titleRecord) => (
              <li key={titleRecord.id} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-sm">
                <div className="min-w-0">
                  <Link href={`/vehicles/${titleRecord.vehicle_id}`} className="font-semibold text-brand-700 hover:text-brand-600">{titleRecord.label || "Vehicle"}</Link>
                  <p className="mt-0.5 break-all font-mono text-xs text-slate-500">{titleRecord.vin}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{titleRecord.title_status}{titleRecord.title_number ? ` · Title ${titleRecord.title_number}` : ""} · Custodian: {titleRecord.physical_custodian || "—"} · {titleRecord.physical_location_verified ? "Verified" : "Not verified"}</p>
                </div>
                {canQuickUpdate ? (
                  <QuickLocationUpdate
                    vehicleId={titleRecord.vehicle_id}
                    titleRecordId={titleRecord.id}
                    currentLocation={titleRecord.physical_location || office.name}
                    currentCustodian={titleRecord.physical_custodian}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
