import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { stateLabel } from "@/lib/constants";
import { getDirectoryCustomerProfile } from "@/lib/directory";
import { formatDate, formatDateTime } from "@/lib/format";
import { accessLocationScope } from "@/lib/location-filter";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const profile = await getDirectoryCustomerProfile(id).catch(() => null);
  return { title: profile ? profile.customer.name || profile.customer.customer_number : "Customer" };
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children || "—"}</dd>
    </div>
  );
}

export default async function DirectoryCustomerProfilePage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, "customers:view")) redirect("/dashboard");
  const { id } = await params;
  const profile = await getDirectoryCustomerProfile(id, accessLocationScope(access));
  if (!profile) notFound();
  const { customer, contact, affiliations, vehicles, dealNumbers, titleRecords, transfers, documents, activities } = profile;
  const canUpload = accessHas(access, "documents:create");

  return (
    <div className="mx-auto max-w-7xl" data-directory-profile="customer">
      <Link href="/directory/customers" className="inline-flex min-h-[40px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">← Back to Customers</Link>
      <header className="mt-2 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words text-2xl font-bold tracking-tight text-slate-900">{customer.name || customer.customer_number}</h1>
              <Badge tone="blue">Customer</Badge>
              <Badge tone="slate">{customer.customer_number}</Badge>
              <Badge tone={customer.archived_at ? "red" : "green"}>{customer.archived_at ? "Archived" : "Active"}</Badge>
              {contact?.roles.map((role) => <Badge key={role} tone={role === "customer" ? "blue" : "purple"}>{role}</Badge>)}
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
              <span>{customer.dealership_location || "No dealership location"}</span>
              {customer.phone ? <><span aria-hidden="true">·</span><a href={`tel:${customer.phone}`} className="inline-flex min-h-[40px] items-center hover:text-brand-700 lg:min-h-0">{customer.phone}</a></> : null}
              {customer.email ? <><span aria-hidden="true">·</span><a href={`mailto:${customer.email}`} className="inline-flex min-h-[40px] items-center break-all hover:text-brand-700 lg:min-h-0">{customer.email}</a></> : null}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {contact ? <Link href={`/directory/contacts/${contact.id}`} className="btn-secondary">Contact record</Link> : null}
            <Link href={`/customers/${customer.id}`} className="btn-primary">Open full customer workspace</Link>
          </div>
        </div>
      </header>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customer details</h2>
          <dl className="mt-4 grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
            <Info label="Full name">{customer.name}</Info>
            <Info label="Customer number">{customer.customer_number}</Info>
            <Info label="Phone">{customer.phone}</Info>
            <Info label="Email">{customer.email}</Info>
            <Info label="Dealership location">{customer.dealership_location}</Info>
            <Info label="Customer since">{formatDate(customer.created_at)}</Info>
            <div className="sm:col-span-2"><Info label="Physical / mailing address">{[customer.address_line1, customer.city, customer.state, customer.zip].filter(Boolean).join(", ")}</Info></div>
            <div className="sm:col-span-2"><Info label="Notes"><span className="whitespace-pre-wrap">{customer.notes}</span></Info></div>
          </dl>
        </section>

        <section className="card p-4 sm:p-5 lg:col-span-2">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Related contact and organizations</h2>
          {contact ? (
            <>
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/directory/contacts/${contact.id}`} className="inline-flex min-h-[40px] items-center font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">{contact.name}</Link>
                  <span className="text-xs text-slate-500">{contact.contact_number}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600">{[contact.job_title, contact.phone, contact.email, contact.preferred_contact_method ? `Prefers ${contact.preferred_contact_method}` : null].filter(Boolean).join(" · ") || "No contact details"}</p>
                {contact.customer_profile_id ? <div className="mt-2"><Link href={`/directory/customers/${contact.customer_profile_id}`} className="inline-flex min-h-[40px] items-center text-xs font-semibold text-brand-700 lg:min-h-0">Customer profile</Link></div> : null}
              </div>
              {affiliations.length > 0 ? (
                <div className="mt-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Organization affiliations</p>
                  <ul className="mt-2 space-y-1.5">
                    {affiliations.map((affiliation) => (
                      <li key={affiliation.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                        <span>
                          {affiliation.dealer_id ? <Link href={`/directory/dealers/${affiliation.dealer_id}`} className="inline-flex min-h-[40px] items-center font-semibold text-brand-700 lg:min-h-0">{affiliation.organization_name}</Link> : affiliation.bmv_office_id ? <Link href={`/directory/bmv-offices/${affiliation.bmv_office_id}`} className="inline-flex min-h-[40px] items-center font-semibold text-brand-700 lg:min-h-0">{affiliation.organization_name}</Link> : <span className="font-semibold text-slate-900">{affiliation.organization_name}</span>}
                          <span className="ml-2 text-xs text-slate-500">{[affiliation.job_title, affiliation.role_label].filter(Boolean).join(" · ")}</span>
                        </span>
                        {affiliation.is_primary ? <Badge tone="green">Primary</Badge> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          ) : <p className="mt-3 text-sm text-slate-500">No shared contact record is linked to this customer yet.</p>}
        </section>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Vehicles</p><p className="mt-1 text-xl font-extrabold text-slate-900">{vehicles.length}</p></div>
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Deal numbers</p><p className="mt-1 text-xl font-extrabold text-slate-900">{dealNumbers.length}</p></div>
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title records</p><p className="mt-1 text-xl font-extrabold text-slate-900">{titleRecords.length}</p></div>
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Documents</p><p className="mt-1 text-xl font-extrabold text-slate-900">{documents.length}</p></div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Vehicles</h2><span className="text-xs text-slate-500">{vehicles.length}</span></div>
          {vehicles.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No vehicles are associated with this customer.</p> : (
            <ul className="divide-y divide-slate-100">
              {vehicles.slice(0, 25).map((vehicle) => (
                <li key={vehicle.id} className="px-5 py-3 text-sm">
                  <Link href={`/vehicles/${vehicle.id}`} className="inline-flex min-h-[40px] items-center font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">{vehicle.year} {vehicle.make} {vehicle.model}</Link>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">{vehicle.vin}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{vehicle.deal_number ? `Deal ${vehicle.deal_number} · ` : ""}{vehicle.dealership_location}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Deals</h2><span className="text-xs text-slate-500">{dealNumbers.length}</span></div>
          {dealNumbers.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No deal numbers are associated with this customer.</p> : (
            <ul className="divide-y divide-slate-100">
              {dealNumbers.slice(0, 25).map((deal) => (
                <li key={deal.id} className="px-5 py-3 text-sm">
                  <p className="font-semibold text-slate-900">Deal {deal.deal_number}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{[deal.deal_date ? formatDate(deal.deal_date) : null, deal.vehicle_label, deal.vin, deal.dealership_location].filter(Boolean).join(" · ")}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Title transactions and records</h2><span className="text-xs text-slate-500">{titleRecords.length} record{titleRecords.length === 1 ? "" : "s"} · {transfers.length} transfer{transfers.length === 1 ? "" : "s"}</span></div>
          {titleRecords.length === 0 && transfers.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No title records or transfers are associated with this customer.</p> : (
            <div className="divide-y divide-slate-100">
              {titleRecords.slice(0, 20).map((record) => (
                <div key={record.id} className="px-5 py-3 text-sm">
                  <Link href={`/vehicles/${record.vehicle_id}`} className="inline-flex min-h-[40px] items-center font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">{record.vehicle_label || record.vin}</Link>
                  <p className="mt-0.5 text-xs text-slate-500">{record.vin} · {record.title_status}{record.title_number ? ` · Title ${record.title_number}` : ""}{record.deal_number ? ` · Deal ${record.deal_number}` : ""}</p>
                </div>
              ))}
              {transfers.slice(0, 20).map((transfer) => (
                <div key={transfer.id} className="px-5 py-3 text-sm">
                  <Link href={`/transfers/${transfer.id}`} className="inline-flex min-h-[40px] items-center font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">{transfer.vehicle_label || transfer.vin}</Link>
                  <p className="mt-0.5 text-xs text-slate-500">Transfer · {transfer.status} · requested {formatDate(transfer.date_requested)}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customer documents</h2>
          <p className="mt-1 text-xs text-slate-500">Documents on the customer plus linked vehicles, titles, transfers, expenses and deals.</p>
          {canUpload || documents.length > 0 ? (
            <AttachmentManager entityType="customer" entityId={customer.id} initial={documents} defaultCategory="other" autoRefresh={false} canDeletePermanent={isAdminRole(user.role)} />
          ) : <p className="mt-3 text-sm text-slate-500">No documents available.</p>}
        </section>
      </div>

      <section className="card mt-5 p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customer activity</h2>
        {activities.length === 0 ? <p className="mt-3 text-sm text-slate-500">No customer activity recorded yet.</p> : (
          <ol className="mt-3 space-y-3">
            {activities.slice(0, 50).map((activity) => (
              <li key={activity.id} className="border-l-2 border-slate-200 pl-4">
                <p className="text-sm text-slate-800">{activity.description}</p>
                <p className="mt-0.5 text-xs text-slate-500">{formatDateTime(activity.created_at)}{activity.actor_name ? ` · ${activity.actor_name}` : ""}</p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
