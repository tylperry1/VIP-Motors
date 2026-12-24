import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { ContactRoleActions } from "@/components/ContactRoleActions";
import { requirePageUser } from "@/lib/auth";
import { TITLE_TRANSACTION_TYPES, VEHICLE_STATUSES, stateLabel } from "@/lib/constants";
import { getDealerProfile } from "@/lib/contacts";
import { getDirectoryDealerProfile } from "@/lib/directory";
import { formatDate, formatDateTime } from "@/lib/format";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const profile = await getDealerProfile(id).catch(() => null);
  return { title: profile ? profile.dealer.name : "Dealer" };
}

function InfoItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-800">{children}</dd>
    </div>
  );
}

export default async function DealerProfilePage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const { id } = await params;
  const profile = await getDirectoryDealerProfile(id);
  if (!profile) notFound();
  const { dealer, contact, roles, handoffs, vehicles, wholesale, documents, activities } = profile;
  const dealerLocations = profile.locations;
  const dealerContacts = profile.contacts;
  const cityStateZip = [dealer.city, dealer.state, dealer.zip].filter(Boolean).join(", ");

  return (
    <div className="mx-auto max-w-7xl">
      <Link href="/dealers" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Dealers
      </Link>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">{dealer.name}</h1>
            {contact ? <Badge tone="slate">{contact.contact_number}</Badge> : null}
            {roles.map((role) => (
              <Badge key={role} tone={role === "customer" ? "blue" : "purple"}>
                {role === "customer" ? "Customer" : "Dealer"}
              </Badge>
            ))}
            {contact && !contact.is_active ? <Badge tone="slate">Inactive</Badge> : null}
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {dealer.dealership_location || "No dealership location"} · Dealer since {formatDate(dealer.created_at)}
          </p>
        </div>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          <Link href={`/directory/dealers/${dealer.id}`} className="btn-secondary">
            Open Directory Profile
          </Link>
          {profile.customer_profile_id ? (
            <Link href={`/customers/${profile.customer_profile_id}`} className="btn-secondary">
              Open Customer Profile
            </Link>
          ) : null}
          <ContactRoleActions
            contactId={dealer.contact_id}
            roles={roles}
            customerId={profile.customer_profile_id}
            dealerId={dealer.id}
          />
        </div>
      </div>

      <section className="card mt-5 p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Business Information</h2>
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem label="Legal dealer name">{dealer.name}</InfoItem>
          <InfoItem label="Dealer number">{dealer.dealer_number ?? dealer.license_number ?? "—"}</InfoItem>
          <InfoItem label="FI number">{dealer.fi_number || "—"}</InfoItem>
          <InfoItem label="Vendor number">{dealer.vendor_number || "—"}</InfoItem>
          <InfoItem label="Street address">{dealer.address || "—"}</InfoItem>
          <InfoItem label="City / State / ZIP">{cityStateZip || "—"}</InfoItem>
          <InfoItem label="Primary contact person">{dealer.contact_name || "—"}</InfoItem>
          <InfoItem label="Phone">{dealer.phone || "—"}</InfoItem>
          <InfoItem label="Email">{dealer.email || "—"}</InfoItem>
          <InfoItem label="License state">{dealer.license_state ? stateLabel(dealer.license_state) : "—"}</InfoItem>
          <InfoItem label="License expiration">
            {dealer.license_expiration ? formatDate(dealer.license_expiration) : "—"}
          </InfoItem>
          <InfoItem label="Dealership location">{dealer.dealership_location || "—"}</InfoItem>
          <InfoItem label="Created">{formatDate(dealer.created_at)}</InfoItem>
          <InfoItem label="Last updated">{formatDateTime(dealer.updated_at)}</InfoItem>
        </dl>
      </section>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Associated Locations</h2>
          {dealerLocations.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No locations are linked to this dealer yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {dealerLocations.map((location) => (
                <li key={location.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  <span className="text-slate-800">{location.name}{location.label ? ` (${location.label})` : ""}</span>
                  {location.is_primary ? <Badge tone="green">Primary</Badge> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Associated Contacts</h2>
          {dealerContacts.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No contacts are linked to this dealer yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {dealerContacts.map((item) => (
                <li key={item.contact_id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <Link href={`/directory/contacts/${item.contact_id}`} className="font-semibold text-brand-700 hover:text-brand-600">{item.name}</Link>
                    <p className="mt-0.5 break-words text-xs text-slate-500">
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
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Vehicles Purchased or Sold</h2>
            <p className="mt-1 text-xs text-slate-500">Vehicles linked to this dealer through title activity.</p>
          </div>
          <span className="text-xs text-slate-500">{vehicles.length} vehicle{vehicles.length === 1 ? "" : "s"}</span>
        </div>
        {vehicles.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No vehicles are linked to this dealer yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {vehicles.map((vehicle) => (
              <li key={vehicle.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                <div className="min-w-0">
                  <Link href={`/vehicles/${vehicle.id}`} className="inline-flex min-h-[44px] items-center break-words font-semibold text-brand-700 hover:text-brand-600">
                    {vehicle.vehicle_label || "Vehicle"}
                  </Link>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">{vehicle.vin}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {vehicle.deal_number ? `Deal ${vehicle.deal_number} · ` : ""}
                    {vehicle.transaction_count} transaction{vehicle.transaction_count === 1 ? "" : "s"} · Last{" "}
                    {formatDate(vehicle.last_transaction_date)}
                  </p>
                </div>
                <Badge tone={VEHICLE_STATUSES.tone(vehicle.status)}>{VEHICLE_STATUSES.label(vehicle.status)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card mt-5 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Title Handoffs</h2>
            <p className="mt-1 text-xs text-slate-500">Title transactions recorded with this dealer profile.</p>
          </div>
          <span className="text-xs text-slate-500">{handoffs.length} handoff{handoffs.length === 1 ? "" : "s"}</span>
        </div>
        {handoffs.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No title handoffs are linked to this dealer yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {handoffs.map((handoff) => (
              <li key={handoff.id} className="px-5 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/vehicles/${handoff.vehicle_id}`} className="inline-flex min-h-[44px] items-center break-words text-sm font-semibold text-brand-700 hover:text-brand-600">
                      {handoff.vehicle_label || "Vehicle"}
                    </Link>
                    <p className="mt-0.5 font-mono text-xs text-slate-500">{handoff.vin}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {formatDate(handoff.transaction_date)}
                      {handoff.dealership_location ? ` · ${handoff.dealership_location}` : ""}
                    </p>
                    {handoff.notes ? <p className="mt-1 break-words text-xs text-slate-600">{handoff.notes}</p> : null}
                  </div>
                  <Badge tone={TITLE_TRANSACTION_TYPES.tone(handoff.transaction_type)}>
                    {TITLE_TRANSACTION_TYPES.label(handoff.transaction_type)}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card mt-5 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Wholesale Transactions</h2>
            <p className="mt-1 text-xs text-slate-500">Dealer-linked title activity for wholesale vehicles.</p>
          </div>
          <span className="text-xs text-slate-500">{wholesale.length} wholesale</span>
        </div>
        {wholesale.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No wholesale transactions are linked to this dealer yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {wholesale.map((item) => (
              <li key={item.id} className="px-5 py-3">
                <Link href={`/vehicles/${item.vehicle_id}`} className="inline-flex min-h-[44px] items-center break-words text-sm font-semibold text-brand-700 hover:text-brand-600">
                  {item.vehicle_label || "Vehicle"}
                </Link>
                <p className="mt-0.5 font-mono text-xs text-slate-500">{item.vin}</p>
                <p className="mt-0.5 text-xs text-slate-500">{formatDate(item.transaction_date)}</p>
                {item.notes ? <p className="mt-1 break-words text-xs text-slate-600">{item.notes}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section id="documents" className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Dealer Documents</h2>
          <p className="mt-1 text-xs text-slate-500">
            Dealer licenses, agreements and other files stored on this dealer profile.
          </p>
          <AttachmentManager
            entityType="dealer"
            entityId={dealer.id}
            initial={documents}
            defaultCategory="other"
            autoRefresh={false}
            canDeletePermanent={isAdminRole(user.role)}
          />
        </section>

        <section id="notes" className="card p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Dealer Notes</h2>
          {dealer.notes ? (
            <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
              {dealer.notes}
            </p>
          ) : (
            <p className="mt-3 text-sm text-slate-500">No notes yet. Use Edit Dealer to add important information.</p>
          )}
        </section>
      </div>

      <section id="activity" className="card mt-6 p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Activity History</h2>
        <p className="mt-1 text-xs text-slate-500">Chronological contact activity for this dealer profile.</p>
        {activities.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No activity recorded yet.</p>
        ) : (
          <ol className="mt-4 space-y-3">
            {activities.map((activity) => (
              <li key={activity.id} className="flex gap-3 border-l-2 border-slate-200 pl-4">
                <div className="min-w-0">
                  <p className="text-sm text-slate-800">{activity.description}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatDateTime(activity.created_at)}
                    {activity.actor_name ? ` · ${activity.actor_name}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
