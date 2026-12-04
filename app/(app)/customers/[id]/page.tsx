import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  CalendarIcon,
  ChevronLeftIcon,
  FileIcon,
  MapPinIcon,
  PencilIcon,
  PlusIcon,
  ReceiptIcon,
  SendIcon,
  TotalLossIcon,
  UserIcon,
} from "@/components/Icons";
import { RecordNotes } from "@/components/RecordNotes";
import { DeleteRecordButton } from "@/components/DeleteRecordButton";
import { DocumentsSection } from "@/components/DocumentsSection";
import { MarkCustomerReviewed } from "@/components/MarkCustomerReviewed";
import { StatusBadge } from "@/components/StatusBadge";
import { TotalLossStatusBadge } from "@/components/TotalLossStatusBadge";
import {
  buildCustomerActivity,
  buildCustomerCounts,
  customerDisplayName,
  getCustomer,
  getCustomerProfile,
} from "@/lib/customers";
import { formatDate, formatDateTime } from "@/lib/format";
import { isUuid } from "@/lib/validation";
import { saleStatusLabel } from "@/lib/constants";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return { title: "Customer" };
  const customer = await getCustomer(id);
  return { title: customer ? customerDisplayName(customer) : "Customer" };
}

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "vehicles", label: "Vehicles" },
  { key: "deals", label: "Deals" },
  { key: "titles", label: "Titles" },
  { key: "total-loss", label: "Total Loss" },
  { key: "documents", label: "Documents" },
  { key: "expenses", label: "Expenses" },
  { key: "notes", label: "Notes & Communication" },
  { key: "activity", label: "Activity History" },
] as const;

function Stat({ label, value, href }: { label: string; value: number; href: string }) {
  return (
    <Link href={href} className="card px-4 py-3 transition-colors hover:border-brand-300 hover:bg-brand-50/30">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-xl font-bold text-slate-900">{value}</p>
    </Link>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="card px-5 py-12 text-center">
      <p className="text-sm font-medium text-slate-700">{title}</p>
      <p className="mt-1 text-sm text-slate-500">{text}</p>
    </div>
  );
}

export default async function CustomerDetailPage({ params, searchParams }: Params) {
  const { id } = await params;
  const { tab: requestedTab } = await searchParams;
  if (!isUuid(id)) notFound();
  const profile = await getCustomerProfile(id);
  if (!profile) notFound();

  const { customer, vehicles, deals, totalLossCases, documents, expenses, notes } = profile;
  const counts = buildCustomerCounts(profile);
  const activity = buildCustomerActivity(profile);
  const tab = TABS.some((entry) => entry.key === requestedTab) ? (requestedTab as string) : "overview";

  const titleVehicles = vehicles.filter(
    (vehicle) => vehicle.title_number || vehicle.status !== "ready_to_process",
  );
  const openTitles = vehicles.filter((vehicle) => vehicle.status !== "completed");
  const openTotalLoss = totalLossCases.filter((entry) => entry.status !== "completed");
  const outstandingExpenses = expenses.filter(
    (expense) => expense.reimbursement_status === "pending" || expense.reimbursement_status === "not_requested",
  );
  const customerAddress = [
    customer.address_line1,
    [customer.city, customer.state].filter(Boolean).join(", "),
    customer.zip,
  ]
    .filter(Boolean)
    .join(" · ");

  const documentsForClient = documents.map((document) => ({
    ...document,
    created_at: new Date(document.created_at).toISOString(),
  }));

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/customers" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Customers
      </Link>

      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-navy-800 text-white">
            <UserIcon className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                {customerDisplayName(customer) || "Unnamed customer"}
              </h1>
              {customer.needs_review ? (
                <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                  Needs review
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-sm text-slate-500">
              {customer.customer_number} · Customer since {formatDate(customer.created_at)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/vehicles/new?customer_id=${customer.id}`} className="btn-secondary">
            <PlusIcon className="h-4 w-4" />
            Add Vehicle
          </Link>
          <Link href={`/customers/${customer.id}/deals/new`} className="btn-secondary">
            <PlusIcon className="h-4 w-4" />
            Add Deal
          </Link>
          <Link href={`/customers/${customer.id}/edit`} className="btn-primary">
            <PencilIcon className="h-4 w-4" />
            Edit Customer
          </Link>
          <DeleteRecordButton
            endpoint={`/api/customers/${customer.id}`}
            label="Delete Customer"
            title="Delete customer?"
            description={`This permanently deletes ${customerDisplayName(customer) || "this customer"}. Their notes and ownership history are deleted. Vehicles, deals, expenses and documents stay in the system but are unlinked from this customer, and their name, phone and email are cleared from linked vehicles and expenses. This cannot be undone.`}
            confirmLabel="Delete Customer"
            redirectTo="/customers"
            className="btn-secondary text-red-600 hover:bg-red-50 hover:text-red-700"
          />
        </div>
      </div>

      {customer.needs_review ? (
        <div className="mt-4 flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <p>{customer.review_note ?? "This customer was created from an imported record and may need review."}</p>
          <MarkCustomerReviewed customerId={customer.id} />
        </div>
      ) : null}

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-6">
        <Stat label="Vehicles" value={counts.vehicles} href={`/customers/${id}?tab=vehicles`} />
        <Stat label="Deals" value={counts.deals} href={`/customers/${id}?tab=deals`} />
        <Stat label="Title records" value={counts.titles} href={`/customers/${id}?tab=titles`} />
        <Stat label="Total loss" value={counts.totalLoss} href={`/customers/${id}?tab=total-loss`} />
        <Stat label="Documents" value={counts.documents} href={`/customers/${id}?tab=documents`} />
        <Stat label="Expenses" value={counts.expenses} href={`/customers/${id}?tab=expenses`} />
      </div>

      <div className="mt-6 overflow-x-auto border-b border-slate-200">
        <nav className="flex min-w-max gap-1" aria-label="Customer sections">
          {TABS.map((entry) => (
            <Link
              key={entry.key}
              href={`/customers/${id}?tab=${entry.key}`}
              aria-current={tab === entry.key ? "page" : undefined}
              className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors ${
                tab === entry.key
                  ? "border-brand-600 text-brand-700"
                  : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700"
              }`}
            >
              {entry.label}
            </Link>
          ))}
        </nav>
      </div>

      <div className="mt-5">
        {tab === "overview" ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="space-y-5 lg:col-span-2">
              <section className="card">
                <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">
                  Customer Information
                </h2>
                <dl className="grid grid-cols-1 gap-5 px-5 py-5 sm:grid-cols-2">
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Customer ID</dt>
                    <dd className="mt-1 text-sm text-slate-800">{customer.customer_number}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Phone</dt>
                    <dd className="mt-1 text-sm text-slate-800">{customer.phone ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Email</dt>
                    <dd className="mt-1 text-sm text-slate-800">{customer.email ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Address</dt>
                    <dd className="mt-1 text-sm text-slate-800">{customerAddress || "—"}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Notes</dt>
                    <dd className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{customer.notes ?? "No customer notes."}</dd>
                  </div>
                </dl>
              </section>

              <section className="card">
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                  <h2 className="text-base font-semibold text-slate-900">Outstanding Work</h2>
                  <span className="text-xs text-slate-500">{openTitles.length + openTotalLoss.length} open</span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {openTitles.slice(0, 5).map((vehicle) => (
                    <li key={vehicle.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                      <div className="min-w-0">
                        <Link href={`/vehicles/${vehicle.id}`} className="truncate text-sm font-semibold text-slate-900 hover:text-brand-600">
                          {vehicle.year} {vehicle.make} {vehicle.model}
                        </Link>
                        <p className="truncate text-xs text-slate-500">
                          {vehicle.vin} · {vehicle.deal_number ? `Deal ${vehicle.deal_number}` : "No deal #"}
                        </p>
                      </div>
                      <StatusBadge status={vehicle.status} />
                    </li>
                  ))}
                  {openTotalLoss.map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                      <div className="min-w-0">
                        <Link href={`/total-loss/${entry.id}`} className="text-sm font-semibold text-slate-900 hover:text-brand-600">
                          Total loss · {entry.insurance_company}
                        </Link>
                        <p className="truncate text-xs text-slate-500">
                          {entry.claim_number ? `Claim ${entry.claim_number}` : "No claim number"} · {entry.vin}
                        </p>
                      </div>
                      <TotalLossStatusBadge status={entry.status} />
                    </li>
                  ))}
                  {openTitles.length === 0 && openTotalLoss.length === 0 ? (
                    <li className="px-5 py-8 text-sm text-slate-500">No outstanding title or total-loss work.</li>
                  ) : null}
                </ul>
              </section>

              <section className="card">
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                  <h2 className="text-base font-semibold text-slate-900">Recent Activity</h2>
                  <Link href={`/customers/${id}?tab=activity`} className="text-xs font-semibold text-brand-700">
                    View all
                  </Link>
                </div>
                <ul className="divide-y divide-slate-100">
                  {activity.slice(0, 8).map((entry) => (
                    <li key={entry.id} className="flex items-start justify-between gap-3 px-5 py-3">
                      <div className="min-w-0">
                        <Link href={entry.href} className="text-sm font-medium text-slate-800 hover:text-brand-600">
                          {entry.title}
                        </Link>
                        <p className="truncate text-xs text-slate-500">{entry.detail}</p>
                      </div>
                      <span className="shrink-0 text-xs text-slate-500">{formatDateTime(entry.date)}</span>
                    </li>
                  ))}
                  {activity.length === 0 ? (
                    <li className="px-5 py-8 text-sm text-slate-500">No activity recorded yet.</li>
                  ) : null}
                </ul>
              </section>
            </div>

            <div className="space-y-5">
              <section className="card p-5">
                <h2 className="text-base font-semibold text-slate-900">Quick Links</h2>
                <div className="mt-3 space-y-2">
                  <Link href={`/customers/${id}?tab=documents`} className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                    <FileIcon className="h-4 w-4 text-slate-400" /> Documents ({counts.documents})
                  </Link>
                  <Link href={`/customers/${id}?tab=expenses`} className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                    <ReceiptIcon className="h-4 w-4 text-slate-400" /> Expenses ({counts.expenses})
                  </Link>
                  <Link href={`/customers/${id}?tab=notes`} className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                    <SendIcon className="h-4 w-4 text-slate-400" /> Notes ({counts.notes})
                  </Link>
                  <Link href={`/customers/${id}?tab=total-loss`} className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                    <TotalLossIcon className="h-4 w-4 text-slate-400" /> Total Loss ({counts.totalLoss})
                  </Link>
                </div>
              </section>

              <section className="card p-5">
                <h2 className="text-base font-semibold text-slate-900">Finance Snapshot</h2>
                <dl className="mt-3 space-y-3 text-sm">
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Outstanding expenses</dt>
                    <dd className="font-semibold text-slate-900">{outstandingExpenses.length}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Total expenses</dt>
                    <dd className="font-semibold text-slate-900">
                      ${expenses.reduce((sum, expense) => sum + Number(expense.amount), 0).toFixed(2)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Open total-loss cases</dt>
                    <dd className="font-semibold text-slate-900">{openTotalLoss.length}</dd>
                  </div>
                </dl>
              </section>

              <section className="card p-5">
                <h2 className="text-base font-semibold text-slate-900">Contact</h2>
                <div className="mt-3 space-y-2 text-sm text-slate-700">
                  <p className="flex items-center gap-2"><MapPinIcon className="h-4 w-4 text-slate-400" /> {customerAddress || "No address"}</p>
                  <p className="flex items-center gap-2"><CalendarIcon className="h-4 w-4 text-slate-400" /> Created {formatDate(customer.created_at)}</p>
                </div>
              </section>
            </div>
          </div>
        ) : null}

        {tab === "vehicles" ? (
          vehicles.length === 0 ? (
            <Empty title="No vehicles linked" text="Add a vehicle or edit a title record to select this customer." />
          ) : (
            <div className="card overflow-hidden">
              <ul className="divide-y divide-slate-100">
                {vehicles.map((vehicle) => (
                  <li key={vehicle.id} className="flex flex-col gap-1 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <Link href={`/vehicles/${vehicle.id}`} className="text-sm font-semibold text-slate-900 hover:text-brand-600">
                        {vehicle.year} {vehicle.make} {vehicle.model}
                      </Link>
                      <p className="font-mono text-xs text-slate-500">{vehicle.vin}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {vehicle.location_name} · {saleStatusLabel(vehicle.sale_status)} · {vehicle.ownership_relationship.replaceAll("_", " ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 self-start sm:self-auto">
                      <StatusBadge status={vehicle.status} />
                      {vehicle.title_number ? <span className="text-xs text-slate-500">Title {vehicle.title_number}</span> : null}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )
        ) : null}

        {tab === "deals" ? (
          <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-slate-500">
                {deals.length === 0
                  ? "No deals linked yet."
                  : `${deals.length} deal${deals.length === 1 ? "" : "s"} linked to this customer.`}
              </p>
              <Link href={`/customers/${customer.id}/deals/new`} className="btn-primary">
                <PlusIcon className="h-4 w-4" /> Add Deal
              </Link>
            </div>
            {deals.length === 0 ? (
              <Empty
                title="No deals linked"
                text="Add a deal here, or set a deal number on one of this customer’s vehicles."
              />
            ) : (
              <div className="card overflow-hidden">
                <ul className="divide-y divide-slate-100">
                  {deals.map((deal) => (
                    <li key={deal.id} className="flex flex-col gap-1 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <Link href={`/deals/${deal.id}`} className="text-sm font-semibold text-slate-900 hover:text-brand-600">
                          Deal {deal.deal_number}
                        </Link>
                        <p className="text-xs text-slate-500">
                          {deal.vin ? `${deal.year} ${deal.make} ${deal.model} · ${deal.vin}` : "No vehicle linked"}
                        </p>
                        <p className="text-xs text-slate-500">{deal.location_name ?? "No location"}</p>
                      </div>
                      <p className="text-xs text-slate-500">Purchase {formatDate(deal.purchase_date)}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : null}

        {tab === "titles" ? (
          titleVehicles.length === 0 ? (
            <Empty title="No title records" text="Title records appear here once a vehicle has title activity." />
          ) : (
            <div className="card overflow-hidden">
              <ul className="divide-y divide-slate-100">
                {titleVehicles.map((vehicle) => (
                  <li key={vehicle.id} className="flex flex-col gap-1 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <Link href={`/vehicles/${vehicle.id}`} className="text-sm font-semibold text-slate-900 hover:text-brand-600">
                        {vehicle.year} {vehicle.make} {vehicle.model}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {vehicle.vin} · BMV {vehicle.bmv_state ?? "—"} · Deal {vehicle.deal_number ?? "—"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 self-start sm:self-auto">
                      <StatusBadge status={vehicle.status} />
                      <span className="text-xs text-slate-500">{vehicle.title_number ?? "No title #"}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )
        ) : null}

        {tab === "total-loss" ? (
          totalLossCases.length === 0 ? (
            <Empty title="No total-loss cases" text="Open a total-loss case from the Total Loss Tracker to link one to this customer." />
          ) : (
            <div className="card overflow-hidden">
              <ul className="divide-y divide-slate-100">
                {totalLossCases.map((entry) => (
                  <li key={entry.id} className="flex flex-col gap-1 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <Link href={`/total-loss/${entry.id}`} className="text-sm font-semibold text-slate-900 hover:text-brand-600">
                        {entry.insurance_company} · {entry.claim_number ?? "No claim #"}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {entry.year} {entry.make} {entry.model} · {entry.vin}
                      </p>
                      <p className="text-xs text-slate-500">Settlement {entry.settlement_amount ? `$${Number(entry.settlement_amount).toFixed(2)}` : "—"}</p>
                    </div>
                    <TotalLossStatusBadge status={entry.status} />
                  </li>
                ))}
              </ul>
            </div>
          )
        ) : null}

        {tab === "documents" ? (
          <DocumentsSection
            owner={{ type: "customer", id: customer.id }}
            documents={documentsForClient}
            heading="Customer Documents"
            emptyText="Upload IDs, paperwork, correspondence and other customer files. They stay linked to this customer."
            uploadLabel="Upload Customer Document"
          />
        ) : null}

        {tab === "expenses" ? (
          expenses.length === 0 ? (
            <Empty title="No expenses" text="Expenses linked to this customer or their vehicles appear here." />
          ) : (
            <div className="card overflow-hidden">
              <ul className="divide-y divide-slate-100">
                {expenses.map((expense) => (
                  <li key={expense.id} className="flex flex-col gap-1 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <Link href={`/expenses/${expense.id}`} className="text-sm font-semibold text-slate-900 hover:text-brand-600">
                        {expense.description}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {formatDate(expense.expense_date)} · {expense.category.replaceAll("_", " ")} · {expense.location_name ?? "No location"}
                      </p>
                      {expense.vehicles.length > 0 ? (
                        <p className="text-xs text-slate-500">Vehicles: {expense.vehicles.map((vehicle) => vehicle.vin).join(", ")}</p>
                      ) : null}
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-slate-900">${Number(expense.amount).toFixed(2)}</p>
                      <p className="text-xs text-slate-500">{expense.receipt_count} receipt(s)</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )
        ) : null}

        {tab === "notes" ? <RecordNotes recordType="customer" recordId={customer.id} notes={notes} /> : null}

        {tab === "activity" ? (
          activity.length === 0 ? (
            <Empty title="No activity yet" text="Customer, vehicle, deal, document and expense events appear here." />
          ) : (
            <div className="card">
              <ul className="divide-y divide-slate-100">
                {activity.map((entry) => (
                  <li key={entry.id} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <Link href={entry.href} className="text-sm font-medium text-slate-800 hover:text-brand-600">
                        {entry.title}
                      </Link>
                      <p className="truncate text-xs text-slate-500">{entry.detail}</p>
                    </div>
                    <span className="shrink-0 text-xs text-slate-500">{formatDateTime(entry.date)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )
        ) : null}
      </div>
    </div>
  );
}
