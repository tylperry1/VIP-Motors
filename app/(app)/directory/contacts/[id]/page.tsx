import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { DirectoryAffiliationManager } from "@/components/DirectoryAffiliationManager";
import { DirectoryContactEditor } from "@/components/DirectoryContactEditor";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { getDirectoryContactProfile, listAffiliationOptions, type ContactAffiliation } from "@/lib/directory";
import { formatDateTime } from "@/lib/format";
import { accessLocationScope } from "@/lib/location-filter";
import { listLocations } from "@/lib/locations";
import { isAdminRole } from "@/lib/roles";
import { stateLabel } from "@/lib/constants";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const profile = await getDirectoryContactProfile(id).catch(() => null);
  return { title: profile ? profile.contact.name : "Contact" };
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children || "—"}</dd>
    </div>
  );
}

function roleLabel(role: string): string {
  switch (role) {
    case "customer": return "Customer";
    case "dealer": return "Dealer";
    case "dealer_rep": return "Dealer representative";
    case "bmv_clerk": return "BMV clerk";
    case "employee": return "Employee";
    case "other": return "Other contact";
    default: return "Business contact";
  }
}

export default async function DirectoryContactProfilePage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, "customers:view")) redirect("/dashboard");
  const { id } = await params;
  const profile = await getDirectoryContactProfile(id, { locationScope: accessLocationScope(access) });
  if (!profile) notFound();
  const { contact, activities, affiliations, documents, mergeLog } = profile;
  const [options, locations] = await Promise.all([listAffiliationOptions(), listLocations()]);
  const canEdit = accessHas(access, "customers:edit");
  const canUpload = accessHas(access, "documents:create");

  return (
    <div className="mx-auto max-w-7xl" data-directory-profile="contact">
      <Link href="/directory/contacts" className="inline-flex min-h-[40px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">← Back to Contacts</Link>
      <header className="mt-2 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words text-2xl font-bold tracking-tight text-slate-900">{contact.name}</h1>
              <Badge tone="purple">Contact</Badge>
              <Badge tone="slate">{contact.contact_number}</Badge>
              <Badge tone={contact.is_active ? "green" : "slate"}>{contact.is_active ? "Active" : "Inactive"}</Badge>
              {contact.roles.map((role) => (
                <Badge key={role} tone={role === "customer" ? "blue" : role === "dealer" ? "green" : "slate"}>{roleLabel(role)}</Badge>
              ))}
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
              <span>{contact.job_title || "Contact"}</span>
              {contact.phone ? <><span aria-hidden="true">·</span><a href={`tel:${contact.phone}`} className="hover:text-brand-700">{contact.phone}</a></> : null}
              {contact.email ? <><span aria-hidden="true">·</span><a href={`mailto:${contact.email}`} className="break-all hover:text-brand-700">{contact.email}</a></> : null}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit ? <DirectoryContactEditor contact={contact} locations={locations} /> : null}
            {contact.customer_profile_id ? <Link href={`/directory/customers/${contact.customer_profile_id}`} className="btn-secondary">Customer profile</Link> : null}
            {contact.dealer_profile_id ? <Link href={`/directory/dealers/${contact.dealer_profile_id}`} className="btn-secondary">Dealer profile</Link> : null}
            <Link href={`/contacts`} className="btn-secondary">Legacy contact list</Link>
          </div>
        </div>
      </header>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Person details</h2>
          <dl className="mt-4 grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
            <Info label="First name">{contact.first_name}</Info>
            <Info label="Last name">{contact.last_name}</Info>
            <Info label="Business / display name">{contact.business_name}</Info>
            <Info label="Job title">{contact.job_title}</Info>
            <Info label="Preferred contact">{contact.preferred_contact_method}</Info>
            <Info label="Phone">{contact.phone}</Info>
            <Info label="Email">{contact.email}</Info>
            <Info label="Dealership location">{contact.dealership_location}</Info>
            <div className="sm:col-span-2"><Info label="Physical address">{[contact.address_line1, contact.city, contact.state, contact.zip].filter(Boolean).join(", ")}</Info></div>
            <div className="sm:col-span-2"><Info label="Mailing address">{[contact.mailing_address_line1, contact.mailing_city, contact.mailing_state, contact.mailing_zip].filter(Boolean).join(", ")}</Info></div>
            <div className="sm:col-span-2"><Info label="Notes"><span className="whitespace-pre-wrap">{contact.notes}</span></Info></div>
          </dl>
        </section>

        <section className="card p-4 sm:p-5 lg:col-span-2">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Organizations and roles</h2>
          <p className="mt-1 text-xs text-slate-500">One person record can belong to multiple dealer, BMV or business organizations.</p>
          <div className="mt-3">
            <DirectoryAffiliationManager
              contactId={contact.id}
              initialAffiliations={affiliations as ContactAffiliation[]}
              dealers={options.dealers}
              bmvOffices={options.bmv_offices}
              canEdit={canEdit}
            />
          </div>
        </section>
      </div>

      <section className="card mt-5 p-4 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Contact Documents</h2>
        <p className="mt-1 text-xs text-slate-500">Files tied to this person. Existing permissions and private file access apply.</p>
        {canUpload || documents.length > 0 ? (
          <AttachmentManager entityType="contact" entityId={contact.id} initial={documents} defaultCategory="other" autoRefresh={false} canDeletePermanent={isAdminRole(user.role)} />
        ) : (
          <p className="mt-3 text-sm text-slate-500">No documents are available for this contact.</p>
        )}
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
          {mergeLog.length === 0 ? <p className="mt-3 text-sm text-slate-500">No merges recorded for this contact.</p> : (
            <ul className="mt-3 space-y-2 text-xs text-slate-600">
              {mergeLog.map((log) => (
                <li key={log.id} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <p className="font-semibold text-slate-800">{log.record_type} merge</p>
                  <p className="mt-0.5 break-all">Source {log.source_id.slice(0, 8)} → target {log.target_id.slice(0, 8)}</p>
                  <p className="mt-0.5">{formatDateTime(log.created_at)}{log.actor_name ? ` · ${log.actor_name}` : ""}</p>
                  {log.reason ? <p className="mt-0.5 italic">{log.reason}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
