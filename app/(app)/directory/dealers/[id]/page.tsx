import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { DirectoryDealerLocationsManager } from "@/components/DirectoryDealerLocationsManager";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { stateLabel, TITLE_TRANSACTION_TYPES, VEHICLE_STATUSES } from "@/lib/constants";
import { getDirectoryDealerProfile } from "@/lib/directory";
import { formatDate, formatDateTime } from "@/lib/format";
import { listLocations } from "@/lib/locations";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const profile = await getDirectoryDealerProfile(id).catch(() => null);
  return { title: profile ? profile.dealer.name : "Dealer" };
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children || "—"}</dd>
    </div>
  );
}

export default async function DirectoryDealerProfilePage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, "dealers:view")) redirect("/dashboard");
  const { id } = await params;
  const [profile, locations] = await Promise.all([getDirectoryDealerProfile(id), listLocations()]);
  if (!profile) notFound();
  const { dealer, contact, roles, locations: dealerLocations, contacts, deals, handoffs, vehicles, wholesale, documents, activities, mergeLog } = profile;
  const canManageLocations = isAdminRole(user.role) && accessHas(access, "dealers:edit");
  const canUpload = accessHas(access, "documents:create");

  return (
    <div className="mx-auto max-w-7xl" data-directory-profile="dealer">
      <Link href="/directory/dealers" className="inline-flex min-h-[40px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">← Back to Dealers</Link>
      <header className="mt-2 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words text-2xl font-bold tracking-tight text-slate-900">{dealer.name}</h1>
              <Badge tone="green">Dealer</Badge>
              <Badge tone="green">Active</Badge>
              {contact ? <Badge tone="slate">{contact.contact_number}</Badge> : null}
              {roles.map((role) => <Badge key={role} tone={role === "customer" ? "blue" : "purple"}>{role}</Badge>)}
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
              {dealer.dba_name ? <span>DBA {dealer.dba_name}</span> : null}
              <span>{dealer.dealership_location || "No primary dealership location"}</span>
              {dealer.phone ? <><span aria-hidden="true">·</span><a href={`tel:${dealer.phone}`} className="hover:text-brand-700">{dealer.phone}</a></> : null}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {profile.customer_profile_id ? <Link href={`/directory/customers/${profile.customer_profile_id}`} className="btn-secondary">Customer profile</Link> : null}
            {contact ? <Link href={`/directory/contacts/${contact.id}`} className="btn-primary">Primary contact</Link> : null}
            <Link href={`/dealers/${dealer.id}`} className="btn-secondary">Legacy dealer view</Link>
            <Link href="/dealers" className="btn-secondary">Edit in dealer list</Link>
          </div>
        </div>
      </header>

      <section className="card mt-5 p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Business information</h2>
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <Info label="Legal dealer name">{dealer.name}</Info>
          <Info label="DBA / trade name">{dealer.dba_name}</Info>
          <Info label="Dealer status">Active</Info>
          <Info label="Dealer number">{dealer.dealer_number ?? dealer.license_number}</Info>
          <Info label="FI number">{dealer.fi_number}</Info>
          <Info label="Vendor number">{dealer.vendor_number}</Info>
          <Info label="License state">{dealer.license_state ? stateLabel(dealer.license_state) : null}</Info>
          <Info label="License expiration">{dealer.license_expiration ? formatDate(dealer.license_expiration) : null}</Info>
          <Info label="Street address">{dealer.address}</Info>
          <Info label="City">{dealer.city}</Info>
          <Info label="State">{dealer.state}</Info>
          <Info label="ZIP">{dealer.zip}</Info>
          <Info label="Primary contact person">{dealer.contact_name}</Info>
          <Info label="Phone">{dealer.phone}</Info>
          <Info label="Email">{dealer.email}</Info>
          <Info label="Mailing address">{[dealer.mailing_address_line1, dealer.mailing_city, dealer.mailing_state, dealer.mailing_zip].filter(Boolean).join(", ")}</Info>
          <Info label="Primary dealership location">{dealer.dealership_location}</Info>
          <Info label="Created">{formatDate(dealer.created_at)}</Info>
          <Info label="Last updated">{formatDateTime(dealer.updated_at)}</Info>
        </dl>
        {dealer.notes ? <div className="mt-4"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Internal notes</p><p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{dealer.notes}</p></div> : null}
      </section>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Dealership locations</h2>
          <p className="mt-1 text-xs text-slate-500">Multiple locations can belong to this dealer organization. Primary location stays linked to existing dealer references.</p>
          <div className="mt-3">
            <DirectoryDealerLocationsManager
              dealerId={dealer.id}
              initialLocations={dealerLocations}
              availableLocations={locations.filter((location) => location.active).map((location) => ({ id: location.id, name: location.name }))}
              canManage={canManageLocations}
            />
          </div>
        </section>

        <section className="card p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Dealer contacts</h2>
              <p className="mt-1 text-xs text-slate-500">Primary and additional people connected to this dealer.</p>
            </div>
            {accessHas(access, "customers:create") ? <Link href="/directory/new?type=contact" className="btn-secondary btn-sm">+ Add contact</Link> : null}
          </div>
          {contacts.length === 0 ? <p className="mt-3 text-sm text-slate-500">No contacts are linked to this dealer yet.</p> : (
            <ul className="mt-3 space-y-2">
              {contacts.map((item) => (
                <li key={item.contact_id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <Link href={`/directory/contacts/${item.contact_id}`} className="font-semibold text-brand-700 hover:text-brand-600">{item.name}</Link>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {[item.contact_number, item.job_title, item.phone, item.email].filter(Boolean).join(" · ") || "No contact details"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {item.is_primary ? <Badge tone="green">Primary</Badge> : null}
                    {!item.is_active ? <Badge tone="slate">Inactive</Badge> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card mt-5 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div><h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Vehicles</h2><p className="mt-1 text-xs text-slate-500">Vehicles linked through dealer title activity.</p></div>
          <span className="text-xs text-slate-500">{vehicles.length} vehicle{vehicles.length === 1 ? "" : "s"}</span>
        </div>
        {vehicles.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No vehicles are linked to this dealer yet.</p> : (
          <ul className="divide-y divide-slate-100">
            {vehicles.map((vehicle) => (
              <li key={vehicle.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                <div className="min-w-0">
                  <Link href={`/vehicles/${vehicle.id}`} className="inline-flex min-h-[44px] items-center break-words font-semibold text-brand-700 hover:text-brand-600">{vehicle.vehicle_label || "Vehicle"}</Link>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">{vehicle.vin}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{vehicle.deal_number ? `Deal ${vehicle.deal_number} · ` : ""}{vehicle.transaction_count} transaction{vehicle.transaction_count === 1 ? "" : "s"}</p>
                </div>
                <Badge tone={VEHICLE_STATUSES.tone(vehicle.status)}>{VEHICLE_STATUSES.label(vehicle.status)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Title transactions</h2>
            <span className="text-xs text-slate-500">{handoffs.length}</span>
          </div>
          {handoffs.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No title transactions linked yet.</p> : (
            <ul className="divide-y divide-slate-100">
              {handoffs.slice(0, 25).map((handoff) => (
                <li key={handoff.id} className="px-5 py-3">
                  <Link href={`/vehicles/${handoff.vehicle_id}`} className="font-semibold text-brand-700 hover:text-brand-600">{handoff.vehicle_label || "Vehicle"}</Link>
                  <p className="mt-0.5 text-xs text-slate-500">{formatDate(handoff.transaction_date)} · {handoff.vin}{handoff.dealership_location ? ` · ${handoff.dealership_location}` : ""}</p>
                  <div className="mt-1"><Badge tone={TITLE_TRANSACTION_TYPES.tone(handoff.transaction_type)}>{TITLE_TRANSACTION_TYPES.label(handoff.transaction_type)}</Badge></div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Wholesale and deals</h2>
            <span className="text-xs text-slate-500">{wholesale.length} wholesale · {deals.length} deal{deals.length === 1 ? "" : "s"}</span>
          </div>
          {wholesale.length === 0 && deals.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No wholesale transactions or deals linked yet.</p> : (
            <div className="divide-y divide-slate-100">
              {wholesale.slice(0, 15).map((item) => (
                <div key={`w-${item.id}`} className="px-5 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Wholesale</p>
                  <Link href={`/vehicles/${item.vehicle_id}`} className="font-semibold text-brand-700 hover:text-brand-600">{item.vehicle_label || "Vehicle"}</Link>
                  <p className="mt-0.5 text-xs text-slate-500">{formatDate(item.transaction_date)} · {item.vin}</p>
                </div>
              ))}
              {deals.slice(0, 15).map((deal) => (
                <div key={`d-${deal.id}`} className="px-5 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Deal {deal.deal_number}</p>
                  {deal.vehicle_id ? <Link href={`/vehicles/${deal.vehicle_id}`} className="font-semibold text-brand-700 hover:text-brand-600">{deal.vehicle_label || "Vehicle"}</Link> : <span className="text-sm text-slate-700">{deal.vehicle_label || "No vehicle"}</span>}
                  <p className="mt-0.5 text-xs text-slate-500">{deal.deal_date ? formatDate(deal.deal_date) : ""}{deal.vin ? ` · ${deal.vin}` : ""}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="card mt-5 p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Dealer documents</h2>
        <p className="mt-1 text-xs text-slate-500">Dealer licenses, agreements and other files.</p>
        {canUpload || documents.length > 0 ? (
          <AttachmentManager entityType="dealer" entityId={dealer.id} initial={documents} defaultCategory="other" autoRefresh={false} canDeletePermanent={isAdminRole(user.role)} />
        ) : <p className="mt-3 text-sm text-slate-500">No documents are available for this dealer.</p>}
      </section>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section className="card p-4 sm:p-5 lg:col-span-2">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Activity</h2>
          {activities.length === 0 ? <p className="mt-3 text-sm text-slate-500">No activity recorded yet.</p> : (
            <ol className="mt-3 space-y-3">
              {activities.map((activity) => (
                <li key={activity.id} className="border-l-2 border-slate-200 pl-4">
                  <p className="text-sm text-slate-800">{activity.description}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{formatDateTime(activity.created_at)}{activity.actor_name ? ` · ${activity.actor_name}` : ""}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Merge history</h2>
          {mergeLog.length === 0 ? <p className="mt-3 text-sm text-slate-500">No merges recorded.</p> : (
            <ul className="mt-3 space-y-2 text-xs text-slate-600">
              {mergeLog.map((log) => (
                <li key={log.id} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <p className="font-semibold text-slate-800">{log.record_type} merge</p>
                  <p className="mt-0.5">Source {log.source_id.slice(0, 8)} → target {log.target_id.slice(0, 8)}</p>
                  <p className="mt-0.5">{formatDateTime(log.created_at)}{log.actor_name ? ` · ${log.actor_name}` : ""}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
