import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { DirectoryOrganizationContacts } from "@/components/DirectoryOrganizationContacts";
import { QuickLocationUpdate } from "@/components/QuickLocationUpdate";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { getCentralLocationProfile } from "@/lib/central-locations";
import { LOCATION_TYPE_LABELS } from "@/lib/locations";
import { formatDate } from "@/lib/format";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const profile = await getCentralLocationProfile("location", id).catch(() => null);
  return { title: profile ? profile.record.name : "Location" };
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children || "—"}</dd>
    </div>
  );
}

export default async function DirectoryLocationProfilePage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, "administration:view") && !accessHas(access, "administration:manage")) redirect("/dashboard");
  const { id } = await params;
  const profile = await getCentralLocationProfile("location", id);
  if (!profile || !profile.location) notFound();
  const { location, dealers, customers, vehicles, titleRecords, contacts, contactOptions, documents, counts } = profile;
  const canEditTitles = accessHas(access, "titles:edit");
  const canEditContacts = accessHas(access, "customers:edit");
  const canUpload = accessHas(access, "documents:create");

  return (
    <div className="mx-auto max-w-7xl" data-directory-profile="location">
      <Link href="/directory/locations" className="inline-flex min-h-[40px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">← Back to Locations</Link>
      <header className="mt-2 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words text-2xl font-bold tracking-tight text-slate-900">{location.name}</h1>
              <Badge tone="slate">{LOCATION_TYPE_LABELS[location.location_type] ?? "Location"}</Badge>
              <Badge tone={location.active ? "green" : "slate"}>{location.active ? "Active" : "Inactive"}</Badge>
              {location.is_dealership ? <Badge tone="blue">Dealership location</Badge> : null}
            </div>
            <p className="mt-1.5 text-sm text-slate-600">{[location.street_address, location.city, location.state, location.zip].filter(Boolean).join(", ") || "No address on file"}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              {[location.organization_name, location.phone, location.email].filter(Boolean).join(" · ") || "No organization or contact details"} · Created {formatDate(location.created_at)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 self-start">
            {canEditTitles ? <Link href={`/vehicles?titleLocation=${encodeURIComponent(location.name)}`} className="btn-secondary">View titles at location</Link> : null}
            {isAdminRole(user.role) ? <Link href="/directory/locations" className="btn-secondary">Manage locations</Link> : null}
          </div>
        </div>
      </header>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dealers</p><p className="mt-1 text-xl font-extrabold text-slate-900">{counts.dealers}</p></div>
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customers</p><p className="mt-1 text-xl font-extrabold text-slate-900">{counts.customers}</p></div>
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Vehicles</p><p className="mt-1 text-xl font-extrabold text-slate-900">{counts.vehicles}</p></div>
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Titles physically here</p><p className="mt-1 text-xl font-extrabold text-slate-900">{counts.titleRecords}</p></div>
      </div>

      <section className="card mt-5 p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Location information</h2>
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <Info label="Location name">{location.name}</Info>
          <Info label="Location type">{LOCATION_TYPE_LABELS[location.location_type]}</Info>
          <Info label="Organization association">{location.organization_name}{location.organization_type ? ` (${location.organization_type.replace(/_/g, " ")})` : ""}</Info>
          <Info label="Street address">{location.street_address}</Info>
          <Info label="City / State / ZIP">{[location.city, location.state, location.zip].filter(Boolean).join(", ")}</Info>
          <Info label="Phone">{location.phone ? <a href={`tel:${location.phone}`} className="text-brand-700">{location.phone}</a> : null}</Info>
          <Info label="Email">{location.email ? <a href={`mailto:${location.email}`} className="break-all text-brand-700">{location.email}</a> : null}</Info>
          <Info label="Last updated">{formatDate(location.updated_at)}</Info>
          <div className="sm:col-span-2 lg:col-span-3"><Info label="Hours"><span className="whitespace-pre-wrap">{location.office_hours}</span></Info></div>
          <div className="sm:col-span-2 lg:col-span-3"><Info label="Mailing instructions"><span className="whitespace-pre-wrap">{location.mailing_instructions}</span></Info></div>
          <div className="sm:col-span-2 lg:col-span-3"><Info label="Location notes"><span className="whitespace-pre-wrap">{location.notes}</span></Info></div>
        </dl>
        <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
          <strong>Title custody note:</strong> A dealer business address, customer mailing address, BMV office address and physical title custody location are separate concepts. Changing physical title custody below keeps title processing status, ownership, legal title status and deal information unchanged.
        </p>
      </section>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Dealers at this location</h2>
          {dealers.length === 0 ? <p className="mt-3 text-sm text-slate-500">No dealers are linked to this location.</p> : (
            <ul className="mt-3 space-y-2">
              {dealers.map((dealer) => (
                <li key={dealer.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                  <Link href={`/directory/dealers/${dealer.id}`} className="font-semibold text-brand-700 hover:text-brand-600">{dealer.name}</Link>
                  {dealer.is_primary ? <Badge tone="green">Primary</Badge> : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section id="contacts" className="card scroll-mt-24 p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Contacts</h2>
          <p className="mt-1 text-xs text-slate-500">People associated with this location. The same contact can belong to other dealers, BMV offices or locations.</p>
          <div className="mt-3">
            <DirectoryOrganizationContacts organizationType="location" organizationId={location.id} initialContacts={contacts} contactOptions={contactOptions} canEdit={canEditContacts} />
          </div>
        </section>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customers</h2>
          {customers.length === 0 ? <p className="mt-3 text-sm text-slate-500">No customers are assigned to this location.</p> : (
            <ul className="mt-3 space-y-2">
              {customers.slice(0, 25).map((customer) => (
                <li key={customer.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                  <Link href={`/directory/customers/${customer.id}`} className="font-semibold text-brand-700 hover:text-brand-600">{customer.name}</Link>
                  <p className="mt-0.5 text-xs text-slate-500">{[customer.customer_number, customer.phone, customer.email].filter(Boolean).join(" · ")}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Documents</h2>
          <p className="mt-1 text-xs text-slate-500">Location documents are stored under existing private document security rules.</p>
          {canUpload || documents.length > 0 ? (
            <AttachmentManager entityType="location" entityId={location.id} initial={documents} defaultCategory="other" autoRefresh={false} canDeletePermanent={isAdminRole(user.role)} />
          ) : <p className="mt-3 text-sm text-slate-500">No documents are attached to this location.</p>}
        </section>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Vehicles at this location</h2><span className="text-xs text-slate-500">{counts.vehicles}</span></div>
          {vehicles.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No vehicles are assigned to this location.</p> : (
            <ul className="divide-y divide-slate-100">
              {vehicles.slice(0, 25).map((vehicle) => (
                <li key={vehicle.id} className="px-5 py-3 text-sm">
                  <Link href={`/vehicles/${vehicle.id}`} className="font-semibold text-brand-700 hover:text-brand-600">{vehicle.label || "Vehicle"}</Link>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">{vehicle.vin} · {vehicle.status}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section id="titles-at-location" className="card scroll-mt-24 overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Titles physically at this location</h2>
              <p className="mt-0.5 text-xs text-slate-500">Read-only location match. Use Update Physical Location to move a title and keep permanent history.</p>
            </div>
            <span className="text-xs text-slate-500">{counts.titleRecords}</span>
          </div>
          {titleRecords.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No title records are physically held at this location.</p> : (
            <ul className="divide-y divide-slate-100">
              {titleRecords.slice(0, 50).map((titleRecord) => (
                <li key={titleRecord.id} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-sm">
                  <div className="min-w-0">
                    <Link href={`/vehicles/${titleRecord.vehicle_id}`} className="font-semibold text-brand-700 hover:text-brand-600">{titleRecord.label || "Vehicle"}</Link>
                    <p className="mt-0.5 break-all font-mono text-xs text-slate-500">{titleRecord.vin}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{titleRecord.title_status}{titleRecord.title_number ? ` · Title ${titleRecord.title_number}` : ""} · Custodian: {titleRecord.physical_custodian || "—"} · {titleRecord.physical_location_verified ? "Verified" : "Not verified"}</p>
                  </div>
                  {canEditTitles ? (
                    <QuickLocationUpdate
                      vehicleId={titleRecord.vehicle_id}
                      titleRecordId={titleRecord.id}
                      currentLocation={titleRecord.physical_location || location.name}
                      currentCustodian={titleRecord.physical_custodian}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
