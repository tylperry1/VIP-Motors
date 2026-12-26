import Link from "next/link";
import { Badge } from "@/components/Badge";
import { ContactRoleActions } from "@/components/ContactRoleActions";
import { DeadlinePriorityBadge } from "@/components/DeadlinePriorityBadge";
import type { Contact } from "@/lib/contacts";
import type { CustomerProfile } from "@/lib/customers";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import type { DeadlineRecord } from "@/lib/title-deadlines";
import { DEADLINE_PAYMENT_STATUSES, TRANSFER_STATUSES, TITLE_STATUSES, VEHICLE_STATUSES } from "@/lib/constants";

function InfoItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children}</dd>
    </div>
  );
}

export function CustomerOverview({
  profile,
  contact,
  deadlines,
  canEdit = true,
}: {
  profile: CustomerProfile;
  contact: Contact | null;
  deadlines: DeadlineRecord[];
  canEdit?: boolean;
}) {
  const { customer, vehicles, dealNumbers, transfers, expenses, activities } = profile;
  const cityStateZip = [customer.city, customer.state, customer.zip].filter(Boolean).join(", ");
  const activeTransfers = transfers.filter((transfer) => transfer.status !== "completed" && !transfer.date_completed);
  const deadlineById = new Map(deadlines.map((deadline) => [deadline.id, deadline]));
  const outstandingTitleActions = profile.titleRecords.filter((record) => record.title_status !== "completed").length + activeTransfers.length;
  const totalExpenses = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);

  return (
    <div className="mt-5 space-y-5" data-customer-overview>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section id="contact-record" className="card p-4 sm:p-5" aria-label="Contact roles">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900">Contact Record</h2>
              <p className="mt-1 text-xs text-slate-500">
                One contact identity can hold customer and dealer roles without a duplicate record.
              </p>
            </div>
            {contact?.dealer_profile_id ? (
              <Link href={`/dealers/${contact.dealer_profile_id}`} className="btn-secondary btn-sm">
                Open Dealer Profile
              </Link>
            ) : null}
          </div>
          {contact ? (
            <>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {contact.roles.map((role) => (
                  <Badge key={role} tone={role === "customer" ? "blue" : "purple"}>
                    {role === "customer" ? "Customer" : "Dealer"}
                  </Badge>
                ))}
                {!contact.is_active ? <Badge tone="slate">Inactive</Badge> : null}
              </div>
              <p className="mt-2 text-xs text-slate-500">
                Shared contact {contact.contact_number}
                {contact.business_name ? ` · ${contact.business_name}` : ""}
              </p>
              {canEdit ? (
                <div className="mt-3">
                  <ContactRoleActions
                    contactId={contact.id}
                    roles={contact.roles}
                    customerId={contact.customer_profile_id}
                    dealerId={contact.dealer_profile_id}
                  />
                </div>
              ) : null}
            </>
          ) : (
            <p className="mt-3 text-sm text-slate-500">No shared contact record is linked yet.</p>
          )}
        </section>

        <section className="card p-4 sm:p-5 lg:col-span-2" aria-label="Customer Information">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900">Customer Information</h2>
            <span className="text-xs text-slate-500">Status: {customer.archived_at ? "Archived" : "Active"}</span>
          </div>
          <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 min-[420px]:grid-cols-2 lg:grid-cols-3">
            <InfoItem label="Customer name">{customer.name || "—"}</InfoItem>
            <InfoItem label="Customer ID">{customer.customer_number}</InfoItem>
            <InfoItem label="Primary dealership">{customer.dealership_location || "—"}</InfoItem>
            <InfoItem label="Phone">{customer.phone || "—"}</InfoItem>
            <InfoItem label="Email">{customer.email || "—"}</InfoItem>
            <InfoItem label="Customer type / roles">
              {contact?.roles.length ? contact.roles.map((role) => (role === "customer" ? "Customer" : "Dealer")).join(" / ") : "Customer"}
            </InfoItem>
            <InfoItem label="Address">{customer.address_line1 || "—"}</InfoItem>
            <InfoItem label="City / State / ZIP">{cityStateZip || "—"}</InfoItem>
            <InfoItem label="Created">{formatDate(customer.created_at)}</InfoItem>
            <InfoItem label="Last updated">{formatDateTime(customer.updated_at)}</InfoItem>
          </dl>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900">Recent Deals</h2>
            <Link href={`/customers/${customer.id}?tab=deals`} className="inline-flex min-h-[40px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">
              Open Deal Numbers →
            </Link>
          </div>
          {dealNumbers.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No deal numbers recorded for this customer yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100">
              {dealNumbers.slice(0, 5).map((deal) => (
                <li key={deal.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{deal.deal_number}</p>
                    <p className="truncate text-xs text-slate-500">
                      {deal.dealership_location || "No dealership"} · {formatDate(deal.deal_date)}
                      {deal.vin ? ` · ${deal.vin}` : ""}
                    </p>
                  </div>
                  {deal.vehicle_id ? (
                    <Link href={`/vehicles/${deal.vehicle_id}`} className="inline-flex min-h-[40px] shrink-0 items-center text-xs font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">
                      Open vehicle
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900">Recent Vehicles</h2>
            <Link href={`/customers/${customer.id}?tab=vehicles`} className="inline-flex min-h-[40px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">
              Open Vehicles →
            </Link>
          </div>
          {vehicles.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No vehicles are associated with this customer yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100">
              {vehicles.slice(0, 5).map((vehicle) => (
                <li key={vehicle.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    <Link href={`/vehicles/${vehicle.id}`} className="block min-h-[40px] break-words font-semibold leading-snug text-slate-900 hover:text-brand-700 lg:min-h-0">
                      {vehicle.year} {vehicle.make} {vehicle.model}
                    </Link>
                    <p className="truncate font-mono text-xs text-slate-500">{vehicle.vin}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge tone={VEHICLE_STATUSES.tone(vehicle.status)}>{VEHICLE_STATUSES.label(vehicle.status)}</Badge>
                    {vehicle.title_status ? (
                      <span className="text-[10px] text-slate-500">{TITLE_STATUSES.label(vehicle.title_status)}</span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card p-4 sm:p-5" data-overview-transfers>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900">Title Transfer Summary</h2>
            <Link href={`/customers/${customer.id}?tab=transfers`} className="inline-flex min-h-[40px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">
              Open Customer Title Transfers →
            </Link>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Customer Title Transfers and Customer Title Deadlines. Internal dealership targets are not legal deadlines.
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-600">
            <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold">{activeTransfers.length} active transfer{activeTransfers.length === 1 ? "" : "s"}</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold">{outstandingTitleActions} outstanding title action{outstandingTitleActions === 1 ? "" : "s"}</span>
          </div>
          {activeTransfers.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No active customer title transfers or outstanding deadlines.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {activeTransfers.slice(0, 3).map((transfer) => {
                const deadline = deadlineById.get(transfer.id);
                return (
                  <li key={transfer.id} className="rounded-lg border border-slate-200 px-3 py-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <Link href={`/transfers/${transfer.id}#deadline`} className="inline-flex min-h-[40px] items-center text-sm font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">
                        {transfer.vehicle_label}
                      </Link>
                      {deadline ? <DeadlinePriorityBadge priority={deadline.priority} size="sm" /> : <Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>{TRANSFER_STATUSES.label(transfer.status)}</Badge>}
                    </div>
                    <p className="mt-0.5 break-all font-mono text-[11px] text-slate-500">{transfer.vin}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {deadline?.target_completion_date ? `Target ${formatDate(deadline.target_completion_date)}` : deadline?.tag_expiration_date ? `Tag expires ${formatDate(deadline.tag_expiration_date)}` : `Requested ${formatDate(transfer.date_requested)}`}
                      {deadline ? ` · ${deadline.paymentStatusLabel}` : transfer.payment_status ? ` · ${DEADLINE_PAYMENT_STATUSES.label(transfer.payment_status)}` : ""}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900">Recent Activity</h2>
            <Link href={`/customers/${customer.id}?tab=activity`} className="inline-flex min-h-[40px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">
              Open Activity →
            </Link>
          </div>
          {activities.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No activity recorded yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100">
              {activities.slice(0, 5).map((activity) => (
                <li key={activity.id} className="py-2">
                  <p className="break-words text-sm text-slate-800">{activity.description}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatDateTime(activity.created_at)}{activity.actor_name ? ` · ${activity.actor_name}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
        <span className="text-slate-600">
          Expenses total <strong className="text-slate-900">{formatMoney(totalExpenses)}</strong> across {expenses.length} record{expenses.length === 1 ? "" : "s"}.
        </span>
        <Link href={`/customers/${customer.id}?tab=expenses`} className="inline-flex min-h-[40px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600 lg:min-h-0">
          Open Expenses →
        </Link>
      </div>
    </div>
  );
}
