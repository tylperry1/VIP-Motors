import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttachmentManager } from "@/components/AttachmentManager";
import { Badge } from "@/components/Badge";
import { DeadlinePriorityBadge } from "@/components/DeadlinePriorityBadge";
import { BmvWorkflowSummaryList } from "@/components/BmvWorkflowSummaryList";
import { ContactRoleActions } from "@/components/ContactRoleActions";
import { CustomerArchiveButton, CustomerEditButton } from "@/components/CustomerDialogs";
import { loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { isAdminRole } from "@/lib/roles";
import { DEADLINE_PAYMENT_STATUSES, EXPENSE_CATEGORIES, PAYMENT_METHODS, stateLabel, TITLE_STATUSES, TRANSFER_STATUSES, VEHICLE_STATUSES } from "@/lib/constants";
import { listBmvWorkflowsForCustomer } from "@/lib/bmv-documents";
import { getContact } from "@/lib/contacts";
import { getCustomerProfile } from "@/lib/customers";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { accessLocationScope, locationScopeMatches } from "@/lib/location-filter";
import { listLocations } from "@/lib/locations";
import { expirationTypeLabel, formatDaysRemaining } from "@/lib/title-deadline-calc";
import { listDeadlinesForCustomer } from "@/lib/title-deadlines";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const profile = await getCustomerProfile(id).catch(() => null);
  return { title: profile ? profile.customer.name || profile.customer.customer_number : "Customer" };
}

function InfoItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-800">{children}</dd>
    </div>
  );
}

export default async function CustomerProfilePage({ params }: { params: Params }) {
  const user = await requirePageUser();
  const { id } = await params;
  const access = await loadAccessContext(user);
  // Detail pages use the user's assigned locations, not the global view filter.
  // An archived or filtered customer must stay openable from a duplicate warning.
  const recordScope = accessLocationScope(access);
  const [profile, locations, bmvWorkflows, titleDeadlines] = await Promise.all([
    getCustomerProfile(id, recordScope),
    listLocations(),
    listBmvWorkflowsForCustomer(id, recordScope),
    listDeadlinesForCustomer(id),
  ]);
  const contact = profile ? await getContact(profile.customer.contact_id ?? "") : null;
  if (!profile) notFound();
  if (!locationScopeMatches(recordScope, profile.customer.dealership_location_id)) notFound();
  const { customer, vehicles, deals, titleRecords, transfers, expenses, documents, activities } = profile;
  const cityStateZip = [customer.city, customer.state, customer.zip].filter(Boolean).join(", ");
  const totalExpenses = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);

  return (
    <div className="mx-auto max-w-7xl">
      <Link href="/customers" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Customers
      </Link>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {customer.name || customer.customer_number}
            </h1>
            <Badge tone="slate">{customer.customer_number}</Badge>
            {customer.archived_at ? <Badge tone="red">Archived</Badge> : null}
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {customer.dealership_location || "No dealership location"} · Customer since {formatDate(customer.created_at)}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-start gap-2 sm:w-auto [&>button]:flex-1 sm:[&>button]:flex-none">
          <CustomerEditButton customer={customer} locations={locations} />
          <CustomerArchiveButton customer={customer} />
        </div>
      </div>

      {customer.archived_at ? (
        <div className="mt-4 rounded-lg border border-slate-300 bg-slate-100 px-4 py-3 text-sm text-slate-700">
          This customer is archived. All linked vehicles, title records, transfers, expenses and documents are preserved.
          Use Restore Customer to make them active again.
        </div>
      ) : null}

      <div className="action-group mt-4">
        <Link href={`/vehicles/new?customerId=${customer.id}`} className="btn-secondary w-full min-[420px]:w-auto">
          Add Vehicle
        </Link>
        <Link href={`/transfers/new?customerId=${customer.id}`} className="btn-secondary w-full min-[420px]:w-auto">
          New Customer Transfer
        </Link>
        <Link href={`/expenses/new?customerId=${customer.id}`} className="btn-secondary w-full min-[420px]:w-auto">
          Add Expense
        </Link>
      </div>

      {contact ? (
        <section className="card mt-5 p-4 sm:mt-6 sm:p-5" aria-label="Contact roles">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Contact Record</h2>
              <p className="mt-1 text-xs text-slate-500">
                Shared contact {contact.contact_number}. One contact record can be both a customer and a dealer without
                creating a duplicate.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {contact.roles.map((role) => (
                  <Badge key={role} tone={role === "customer" ? "blue" : "purple"}>
                    {role === "customer" ? "Customer" : "Dealer"}
                  </Badge>
                ))}
                {!contact.is_active ? <Badge tone="slate">Inactive</Badge> : null}
              </div>
            </div>
            <div className="flex flex-col items-start gap-2 sm:items-end">
              {contact.dealer_profile_id ? (
                <Link href={`/dealers/${contact.dealer_profile_id}`} className="btn-secondary">
                  Open Dealer Profile
                </Link>
              ) : null}
              <ContactRoleActions
                contactId={contact.id}
                roles={contact.roles}
                customerId={contact.customer_profile_id}
                dealerId={contact.dealer_profile_id}
              />
            </div>
          </div>
        </section>
      ) : null}

      <section className="card mt-5 p-4 sm:mt-6 sm:p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customer Information</h2>
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem label="Customer ID">{customer.customer_number}</InfoItem>
          <InfoItem label="Phone">{customer.phone || "—"}</InfoItem>
          <InfoItem label="Email">{customer.email || "—"}</InfoItem>
          <InfoItem label="Dealership location">{customer.dealership_location || "—"}</InfoItem>
          <InfoItem label="Street address">{customer.address_line1 || "—"}</InfoItem>
          <InfoItem label="City / State / ZIP">{cityStateZip || "—"}</InfoItem>
          <InfoItem label="Created">{formatDate(customer.created_at)}</InfoItem>
          <InfoItem label="Last updated">{formatDateTime(customer.updated_at)}</InfoItem>
        </dl>
      </section>

      <section id="bmv-documents" className="card mt-5 p-4 sm:mt-6 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">BMV Documents</h2>
            <p className="mt-1 text-xs text-slate-500">
              BMV workflows associated with this customer and their vehicles. Open a workflow to view documents, notes and
              submission status.
            </p>
          </div>
          <Link href={`/bmv-documents/workflows/new?customerId=${customer.id}`} className="btn-primary w-full sm:w-auto">
            + Start BMV Workflow
          </Link>
        </div>
        <BmvWorkflowSummaryList
          workflows={bmvWorkflows}
          showVehicle
          emptyText="No BMV workflows are associated with this customer yet."
        />
      </section>

      <section id="deals" className="card mt-5 p-4 sm:mt-6 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Associated Deal Numbers</h2>
            <p className="mt-1 text-xs text-slate-500">
              A customer can have multiple deals and vehicles. Deal numbers stay linked to their vehicle and dealership
              location.
            </p>
          </div>
          <span className="text-xs text-slate-500">
            {deals.length} deal{deals.length === 1 ? "" : "s"}
          </span>
        </div>
        {deals.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No deal numbers recorded for this customer yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <div className="space-y-3 lg:hidden">
              {deals.map((deal) => (
                <article key={deal.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-base font-bold text-slate-900">{deal.deal_number}</p>
                    <span className="shrink-0 text-xs text-slate-500">{formatDate(deal.created_at)}</span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Vehicle</dt>
                      <dd className="mt-0.5 break-words text-slate-700">
                        {deal.vehicle_id ? (
                          <Link href={`/vehicles/${deal.vehicle_id}`} className="inline-flex min-h-[44px] items-center font-medium text-brand-700 hover:text-brand-600">
                            {deal.vehicle_label || "Open vehicle"}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">VIN</dt>
                      <dd className="mt-0.5 break-all font-mono text-xs text-slate-600">{deal.vin || "—"}</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dealership location</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{deal.dealership_location || "—"}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
            <table className="hidden w-full min-w-[620px] text-left text-sm lg:table">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2.5 font-semibold">Deal number</th>
                  <th className="px-3 py-2.5 font-semibold">Vehicle</th>
                  <th className="px-3 py-2.5 font-semibold">VIN</th>
                  <th className="px-3 py-2.5 font-semibold">Dealership location</th>
                  <th className="px-3 py-2.5 font-semibold">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deals.map((deal) => (
                  <tr key={deal.id}>
                    <td className="px-3 py-2.5 font-semibold text-slate-900">{deal.deal_number}</td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {deal.vehicle_id ? (
                        <Link href={`/vehicles/${deal.vehicle_id}`} className="inline-flex min-h-[44px] items-center font-medium text-brand-700 hover:text-brand-600">
                          {deal.vehicle_label || "Open vehicle"}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs text-slate-600">{deal.vin || "—"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{deal.dealership_location || "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{formatDate(deal.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="vehicles" className="card mt-5 overflow-hidden sm:mt-6">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Vehicles</h2>
            <p className="mt-1 text-xs text-slate-500">All vehicles associated with this customer.</p>
          </div>
          <span className="text-xs text-slate-500">
            {vehicles.length} vehicle{vehicles.length === 1 ? "" : "s"}
          </span>
        </div>
        {vehicles.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No vehicles are associated with this customer yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <div className="space-y-3 p-4 lg:hidden">
              {vehicles.map((vehicle) => (
                <article key={vehicle.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link href={`/vehicles/${vehicle.id}`} className="inline-flex min-h-[44px] items-center text-base font-bold text-brand-700 hover:text-brand-600">
                        {vehicle.year} {vehicle.make} {vehicle.model}
                      </Link>
                      <p className="mt-0.5 break-all font-mono text-xs text-slate-600">{vehicle.vin}</p>
                    </div>
                    {!vehicle.is_current_customer ? <Badge tone="slate">Historical</Badge> : null}
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Deal number</dt>
                      <dd className="mt-0.5 break-words font-medium text-slate-700">{vehicle.deal_number || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dealership location</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{vehicle.dealership_location || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Vehicle status</dt>
                      <dd className="mt-0.5">
                        <Badge tone={VEHICLE_STATUSES.tone(vehicle.status)}>{VEHICLE_STATUSES.label(vehicle.status)}</Badge>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title status</dt>
                      <dd className="mt-0.5">
                        {vehicle.title_status ? (
                          <Badge tone={TITLE_STATUSES.tone(vehicle.title_status)}>
                            {TITLE_STATUSES.label(vehicle.title_status)}
                          </Badge>
                        ) : (
                          <Badge tone="slate">No title record</Badge>
                        )}
                      </dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
            <table className="hidden w-full min-w-[880px] text-left text-sm lg:table">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3 font-semibold">Vehicle</th>
                  <th className="px-4 py-3 font-semibold">VIN</th>
                  <th className="px-4 py-3 font-semibold">Deal number</th>
                  <th className="px-4 py-3 font-semibold">Dealership location</th>
                  <th className="px-4 py-3 font-semibold">Vehicle status</th>
                  <th className="px-4 py-3 font-semibold">Title status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vehicles.map((vehicle) => (
                  <tr key={vehicle.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <Link href={`/vehicles/${vehicle.id}`} className="font-semibold text-brand-700 hover:text-brand-600">
                        {vehicle.year} {vehicle.make} {vehicle.model}
                      </Link>
                      {!vehicle.is_current_customer ? (
                        <span className="ml-2">
                          <Badge tone="slate">Historical</Badge>
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{vehicle.vin}</td>
                    <td className="px-4 py-3 font-medium text-slate-700">{vehicle.deal_number || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{vehicle.dealership_location || "—"}</td>
                    <td className="px-4 py-3">
                      <Badge tone={VEHICLE_STATUSES.tone(vehicle.status)}>{VEHICLE_STATUSES.label(vehicle.status)}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      {vehicle.title_status ? (
                        <Badge tone={TITLE_STATUSES.tone(vehicle.title_status)}>
                          {TITLE_STATUSES.label(vehicle.title_status)}
                        </Badge>
                      ) : (
                        <Badge tone="slate">No title record</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="title-records" className="card mt-5 overflow-hidden sm:mt-6">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Title Records</h2>
            <p className="mt-1 text-xs text-slate-500">Current title records for the customer&apos;s vehicles.</p>
          </div>
          <span className="text-xs text-slate-500">
            {titleRecords.length} record{titleRecords.length === 1 ? "" : "s"}
          </span>
        </div>
        {titleRecords.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No title records are associated with this customer.</p>
        ) : (
          <div className="overflow-x-auto">
            <div className="space-y-3 p-4 lg:hidden">
              {titleRecords.map((record) => (
                <article key={record.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/vehicles/${record.vehicle_id}#title-management`}
                        className="inline-flex min-h-[44px] items-center text-base font-bold text-brand-700 hover:text-brand-600"
                      >
                        {record.vehicle_label}
                      </Link>
                      <p className="mt-0.5 break-all font-mono text-xs text-slate-500">{record.vin}</p>
                    </div>
                    <Badge tone={TITLE_STATUSES.tone(record.title_status)}>
                      {TITLE_STATUSES.label(record.title_status)}
                    </Badge>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">State</dt>
                      <dd className="mt-0.5 text-slate-700">{stateLabel(record.title_state)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title number</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{record.title_number || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Holder</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{record.title_holder || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title location</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{record.title_location || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Deal number</dt>
                      <dd className="mt-0.5 break-words font-medium text-slate-700">{record.deal_number || "—"}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
            <table className="hidden w-full min-w-[980px] text-left text-sm lg:table">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3 font-semibold">Vehicle</th>
                  <th className="px-4 py-3 font-semibold">Title status</th>
                  <th className="px-4 py-3 font-semibold">State</th>
                  <th className="px-4 py-3 font-semibold">Title number</th>
                  <th className="px-4 py-3 font-semibold">Holder</th>
                  <th className="px-4 py-3 font-semibold">Title location</th>
                  <th className="px-4 py-3 font-semibold">Deal number</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {titleRecords.map((record) => (
                  <tr key={record.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <Link
                        href={`/vehicles/${record.vehicle_id}#title-management`}
                        className="font-semibold text-brand-700 hover:text-brand-600"
                      >
                        {record.vehicle_label}
                      </Link>
                      <span className="block font-mono text-xs text-slate-500">{record.vin}</span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={TITLE_STATUSES.tone(record.title_status)}>
                        {TITLE_STATUSES.label(record.title_status)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{stateLabel(record.title_state)}</td>
                    <td className="px-4 py-3 text-slate-600">{record.title_number || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{record.title_holder || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{record.title_location || "—"}</td>
                    <td className="px-4 py-3 font-medium text-slate-700">{record.deal_number || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="title-deadlines" className="card mt-5 p-4 sm:mt-6 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customer Title Deadlines</h2>
            <p className="mt-1 text-xs text-slate-500">
              Title deadline, temporary tag expiration and priority for this customer. Internal dealership targets are not
              legal deadlines.
            </p>
          </div>
          <Link href={`/transfers/new?customerId=${customer.id}`} className="btn-secondary w-full sm:w-auto">
            New Customer Transfer
          </Link>
        </div>
        {titleDeadlines.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No customer title deadline details recorded yet.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {titleDeadlines.map((deadline) => (
              <article key={deadline.id} className={`rounded-xl border border-slate-200 border-l-4 p-3 sm:p-4 ${deadline.priorityMeta.borderClassName}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/transfers/${deadline.id}#deadline`} className="inline-flex min-h-[44px] items-center break-words text-sm font-bold text-slate-900 hover:text-brand-700">
                      {deadline.vehicle_label}
                    </Link>
                    <p className="mt-0.5 break-all font-mono text-xs text-slate-500">{deadline.vin}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Deal {deadline.deal_number || "—"} · {deadline.purchase_state ? stateLabel(deadline.purchase_state) : "—"} ·{" "}
                      {TRANSFER_STATUSES.label(deadline.status)}
                    </p>
                  </div>
                  <DeadlinePriorityBadge priority={deadline.priority} size="md" />
                </div>
                <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 text-sm min-[420px]:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Target completion</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">
                      {deadline.target_completion_date ? formatDate(deadline.target_completion_date) : "Missing Tag Expiration"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Temporary tag expiration</dt>
                    <dd className="mt-0.5 text-slate-800">
                      {deadline.tag_expiration_date ? formatDate(deadline.tag_expiration_date) : "Missing Tag Expiration"}{" "}
                      <Badge tone={deadline.tag_expiration_type === "actual" ? "green" : deadline.tag_expiration_type === "estimated" ? "yellow" : "red"}>
                        {expirationTypeLabel(deadline.tag_expiration_type)}
                      </Badge>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Days remaining</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">{formatDaysRemaining(deadline.daysRemaining)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Payment</dt>
                    <dd className="mt-0.5 text-slate-800">
                      <Badge tone={DEADLINE_PAYMENT_STATUSES.tone(deadline.payment_status)}>{deadline.paymentStatusLabel}</Badge>{" "}
                      <span className="text-xs text-slate-500">Remaining {formatMoney(deadline.remainingBalance)}</span>
                    </dd>
                  </div>
                </dl>
                {deadline.isWaitingOnCustomer && deadline.waitingReason ? (
                  <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    Waiting on Customer: {deadline.waitingReason}
                  </p>
                ) : null}
                <Link href={`/transfers/${deadline.id}#deadline`} className="btn-secondary mt-3 w-full text-center sm:w-auto">
                  Open full title record
                </Link>
              </article>
            ))}
          </div>
        )}
      </section>

      <section id="transfers" className="card mt-5 overflow-hidden sm:mt-6">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customer Title Transfers</h2>
            <p className="mt-1 text-xs text-slate-500">Outstanding and completed title transfers.</p>
          </div>
          <span className="text-xs text-slate-500">
            {transfers.length} transfer{transfers.length === 1 ? "" : "s"}
          </span>
        </div>
        {transfers.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No customer title transfers for this customer.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {transfers.map((transfer) => (
              <li key={transfer.id}>
                <Link href={`/transfers/${transfer.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-slate-900">
                      {transfer.vehicle_label} · {transfer.vin}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {transfer.customer_name || transfer.linked_customer_name || customer.name} ·{" "}
                      {transfer.current_title_state || "—"} → {transfer.destination_title_state || "—"} · Requested{" "}
                      {formatDate(transfer.date_requested)}
                      {transfer.date_completed ? ` · Completed ${formatDate(transfer.date_completed)}` : ""}
                      {transfer.deal_number ? ` · Deal ${transfer.deal_number}` : ""}
                    </p>
                  </div>
                  <Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>{TRANSFER_STATUSES.label(transfer.status)}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="expenses" className="card mt-5 overflow-hidden sm:mt-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Expenses</h2>
            <p className="mt-1 text-xs text-slate-500">
              Customer expenses, including vehicle-related expenses for their vehicles.
            </p>
          </div>
          <div className="text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Total</p>
            <p className="text-base font-bold text-slate-900">{formatMoney(totalExpenses)}</p>
          </div>
        </div>
        {expenses.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No expenses are associated with this customer yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <div className="space-y-3 p-4 lg:hidden">
              {expenses.map((expense) => (
                <article key={expense.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/expenses/${expense.id}`} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-slate-900 hover:text-brand-700">
                        {expense.description}
                      </Link>
                      <p className="mt-1 text-xs text-slate-500">
                        {formatDate(expense.expense_date)} · {PAYMENT_METHODS.label(expense.payment_method)}
                      </p>
                    </div>
                    <p className="shrink-0 text-base font-extrabold text-slate-900">{formatMoney(expense.amount)}</p>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge tone="slate">{EXPENSE_CATEGORIES.label(expense.category)}</Badge>
                    <span className="text-xs text-slate-500">
                      {expense.receipt_count > 0
                        ? `${expense.receipt_count} receipt${expense.receipt_count === 1 ? "" : "s"}`
                        : "No receipts"}
                    </span>
                  </div>
                  <div className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    {expense.vehicle_id ? (
                      <Link href={`/vehicles/${expense.vehicle_id}#expenses`} className="inline-flex min-h-[44px] items-center font-semibold text-brand-700">
                        {expense.vehicle_label || "Vehicle"}
                      </Link>
                    ) : (
                      expense.vehicle_label || "No vehicle"
                    )}
                    <span className="mt-0.5 block break-all font-mono text-slate-500">
                      {expense.vehicle_vin || expense.vin_text || (expense.vehicle_id ? "" : "")}
                    </span>
                  </div>
                </article>
              ))}
            </div>
            <table className="hidden w-full min-w-[900px] text-left text-sm lg:table">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Description</th>
                  <th className="px-4 py-3 font-semibold">Category</th>
                  <th className="px-4 py-3 text-right font-semibold">Amount</th>
                  <th className="px-4 py-3 font-semibold">Payment</th>
                  <th className="px-4 py-3 font-semibold">Vehicle / VIN</th>
                  <th className="px-4 py-3 text-center font-semibold">Receipts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expenses.map((expense) => (
                  <tr key={expense.id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(expense.expense_date)}</td>
                    <td className="px-4 py-3">
                      <Link href={`/expenses/${expense.id}`} className="font-medium text-slate-900 hover:text-brand-700">
                        {expense.description}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone="slate">{EXPENSE_CATEGORIES.label(expense.category)}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold text-slate-900">
                      {formatMoney(expense.amount)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{PAYMENT_METHODS.label(expense.payment_method)}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {expense.vehicle_id ? (
                        <Link href={`/vehicles/${expense.vehicle_id}#expenses`} className="text-brand-700 hover:text-brand-600">
                          {expense.vehicle_label || "Vehicle"}
                        </Link>
                      ) : (
                        expense.vehicle_label || "—"
                      )}
                      <span className="block font-mono text-xs text-slate-500">
                        {expense.vehicle_vin || expense.vin_text || (expense.vehicle_id ? "" : "No vehicle")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center text-slate-600">
                      {expense.receipt_count > 0
                        ? `${expense.receipt_count} receipt${expense.receipt_count === 1 ? "" : "s"}`
                        : "None"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="mt-5 grid grid-cols-1 gap-5 sm:mt-6 sm:gap-6 lg:grid-cols-2">
        <section id="documents" className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Documents</h2>
          <p className="mt-1 text-xs text-slate-500">
            Documents directly on the customer plus files from linked vehicles, titles, transfers and expenses. Upload PDF,
            JPG, JPEG, PNG or HEIC up to 25 MB. Files are stored once and remain accessible from every linked record.
          </p>
          <AttachmentManager
            entityType="customer"
            entityId={customer.id}
            initial={documents}
            defaultCategory="other"
            autoRefresh={false}
            canDeletePermanent={isAdminRole(user.role)}
          />
        </section>

        <section id="notes" className="card p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Notes</h2>
          {customer.notes ? (
            <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
              {customer.notes}
            </p>
          ) : (
            <p className="mt-3 text-sm text-slate-500">No notes yet. Use Edit Customer to add important information.</p>
          )}
        </section>
      </div>

      <section id="activity" className="card mt-6 p-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Activity History</h2>
        <p className="mt-1 text-xs text-slate-500">Chronological record of important customer-related activities.</p>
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
