import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { ContactMergeButton } from "@/components/ContactMergeButton";
import { SearchIcon } from "@/components/Icons";
import { RecordLocationFilter } from "@/components/RecordLocationFilter";
import { requirePageUser } from "@/lib/auth";
import { US_STATES } from "@/lib/constants";
import { listContacts, listDuplicatePairs } from "@/lib/contacts";
import { formatDate } from "@/lib/format";
import { resolveLocationFilter } from "@/lib/location-filter";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Contacts" };

type SearchParams = Promise<{
  search?: string;
  role?: string;
  state?: string;
  location?: string;
  active?: string;
  locations?: string | string[];
}>;

function roleLabel(role: string): string {
  return role === "customer" ? "Customer" : role === "dealer" ? "Dealer" : role;
}

export default async function ContactsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const location = await resolveLocationFilter(params.locations);
  const filters = {
    search: params.search ?? "",
    role: params.role === "customer" || params.role === "dealer" ? params.role : "",
    state: params.state ?? "",
    location: params.location ?? "",
    active: params.active === "inactive" || params.active === "all" ? params.active : "active",
  };
  const [contacts, duplicates] = await Promise.all([
    listContacts({ ...filters, locationScope: location.scope, limit: 500 }),
    isAdminRole(user.role) ? listDuplicatePairs() : Promise.resolve([]),
  ]);

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Contacts</h1>
          <p className="mt-1 text-sm text-slate-500">
            Central contact database for customers and dealers. One contact can hold both roles without a duplicate
            record. Customer and Dealer screens stay separate. Showing {location.label}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/customers" className="btn-secondary">
            Customer list
          </Link>
          <Link href="/dealers" className="btn-secondary">
            Dealer list
          </Link>
        </div>
      </div>

      <form method="get" className="card mt-5 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <label htmlFor="contact-search" className="label">
            Search all contacts
          </label>
          <SearchIcon className="pointer-events-none absolute left-3 top-[38px] h-4 w-4 text-slate-400" />
          <input
            id="contact-search"
            name="search"
            defaultValue={filters.search}
            className="input pl-9"
            placeholder="Name, business name, phone, email or contact ID…"
          />
        </div>
        <div>
          <label htmlFor="contact-role" className="label">
            Role
          </label>
          <select id="contact-role" name="role" defaultValue={filters.role} className="input">
            <option value="">All roles</option>
            <option value="customer">Customer</option>
            <option value="dealer">Dealer</option>
          </select>
        </div>
        <div>
          <label htmlFor="contact-state" className="label">
            State
          </label>
          <select id="contact-state" name="state" defaultValue={filters.state} className="input">
            <option value="">All states</option>
            {US_STATES.map((state) => (
              <option key={state.code} value={state.code}>
                {state.code} — {state.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="contact-active" className="label">
            Status
          </label>
          <select id="contact-active" name="active" defaultValue={filters.active} className="input">
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="all">All</option>
          </select>
        </div>
        <RecordLocationFilter
          locations={location.locations}
          selected={location.pageTokens}
          clearHref="/contacts"
          idPrefix="contacts-location"
        />
        {filters.location ? <input type="hidden" name="location" value={filters.location} /> : null}
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-6">
          <button type="submit" className="btn-primary">
            Apply filters
          </button>
          <Link href="/contacts" className="btn-secondary">
            Clear filters
          </Link>
          <span className="ml-auto self-center text-xs text-slate-500">
            {contacts.length} contact{contacts.length === 1 ? "" : "s"} match
          </span>
        </div>
      </form>

      {isAdminRole(user.role) ? (
        <section className="card mt-5 p-4 sm:p-5" aria-label="Possible duplicate contacts">
          <h2 className="text-base font-semibold text-slate-900">Possible Duplicate Review</h2>
          <p className="mt-1 text-xs text-slate-500">
            Contacts below share a name, business name, phone or email. Nothing is merged automatically. Review each
            pair, then choose the contact to keep. Merging preserves vehicles, title history, dealer transactions,
            customer title transfers, documents, notes, expenses and audit history.
          </p>
          {duplicates.length === 0 ? (
            <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-500">
              No possible duplicate contacts found.
            </p>
          ) : (
            <div className="mt-3 space-y-3">
              {duplicates.map((pair) => (
                <article key={`${pair.left.id}-${pair.right.id}`} className="rounded-xl border border-amber-200 bg-amber-50/40 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">{pair.reason}</p>
                  <div className="mt-2 grid grid-cols-1 gap-3 lg:grid-cols-2">
                    {[pair.left, pair.right].map((contact) => (
                      <div key={contact.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
                        <p className="font-semibold text-slate-900">{contact.name}</p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {contact.contact_number} · {contact.roles.map(roleLabel).join(", ") || "No role"}
                          {contact.is_active ? "" : " · Inactive"}
                        </p>
                        <p className="mt-1 break-words text-xs text-slate-600">
                          {[contact.phone, contact.email, [contact.city, contact.state].filter(Boolean).join(", ")]
                            .filter(Boolean)
                            .join(" · ") || "No phone, email or city"}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {contact.customer_profile_id ? (
                            <Link href={`/customers/${contact.customer_profile_id}`} className="btn-secondary px-2.5 py-1 text-xs">
                              Customer profile
                            </Link>
                          ) : null}
                          {contact.dealer_profile_id ? (
                            <Link href={`/dealers/${contact.dealer_profile_id}`} className="btn-secondary px-2.5 py-1 text-xs">
                              Dealer profile
                            </Link>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <ContactMergeButton
                      targetId={pair.left.id}
                      sourceId={pair.right.id}
                      targetName={pair.left.name}
                      sourceName={pair.right.name}
                    />
                    <ContactMergeButton
                      targetId={pair.right.id}
                      sourceId={pair.left.id}
                      targetName={pair.right.name}
                      sourceName={pair.left.name}
                    />
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : null}

      <div className="mt-5 space-y-3 lg:hidden">
        {contacts.length === 0 ? (
          <div className="card p-6 text-center text-sm text-slate-500">No contacts match these filters.</div>
        ) : (
          contacts.map((contact) => (
            <article key={contact.id} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-base font-bold text-slate-900">{contact.name}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {contact.contact_number}
                    {contact.dealership_location ? ` · ${contact.dealership_location}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {contact.roles.map((role) => (
                    <Badge key={role} tone={role === "customer" ? "blue" : "purple"}>
                      {roleLabel(role)}
                    </Badge>
                  ))}
                  {!contact.is_active ? <Badge tone="slate">Inactive</Badge> : null}
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Phone</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{contact.phone || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Email</dt>
                  <dd className="mt-0.5 break-all text-slate-700">{contact.email || "—"}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Address</dt>
                  <dd className="mt-0.5 break-words text-slate-700">
                    {[contact.address_line1, contact.city, contact.state, contact.zip].filter(Boolean).join(", ") || "—"}
                  </dd>
                </div>
              </dl>
              <div className="mt-3 flex flex-wrap gap-2">
                {contact.customer_profile_id ? (
                  <Link href={`/customers/${contact.customer_profile_id}`} className="btn-secondary min-h-[44px] flex-1 text-sm">
                    Customer profile
                  </Link>
                ) : null}
                {contact.dealer_profile_id ? (
                  <Link href={`/dealers/${contact.dealer_profile_id}`} className="btn-secondary min-h-[44px] flex-1 text-sm">
                    Dealer profile
                  </Link>
                ) : null}
              </div>
            </article>
          ))
        )}
      </div>

      <div className="card mt-5 hidden overflow-hidden lg:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3 font-semibold">Contact</th>
                <th className="px-4 py-3 font-semibold">Roles</th>
                <th className="px-4 py-3 font-semibold">Phone</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <th className="px-4 py-3 font-semibold">State</th>
                <th className="px-4 py-3 font-semibold">Dealership location</th>
                <th className="px-4 py-3 font-semibold">Updated</th>
                <th className="px-4 py-3 font-semibold">Profiles</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {contacts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    No contacts match these filters.
                  </td>
                </tr>
              ) : (
                contacts.map((contact) => (
                  <tr key={contact.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{contact.name}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {contact.contact_number}
                        {contact.is_active ? "" : " · Inactive"}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {contact.roles.map((role) => (
                          <Badge key={role} tone={role === "customer" ? "blue" : "purple"}>
                            {roleLabel(role)}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{contact.phone || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{contact.email || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{contact.state || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{contact.dealership_location || "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(contact.updated_at)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {contact.customer_profile_id ? (
                          <Link href={`/customers/${contact.customer_profile_id}`} className="text-xs font-semibold text-brand-700 hover:text-brand-600">
                            Customer
                          </Link>
                        ) : null}
                        {contact.dealer_profile_id ? (
                          <Link href={`/dealers/${contact.dealer_profile_id}`} className="text-xs font-semibold text-brand-700 hover:text-brand-600">
                            Dealer
                          </Link>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
