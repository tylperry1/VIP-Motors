import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listAttachments, type Attachment } from "@/lib/attachments";
import { Badge } from "@/components/Badge";
import { CustomerAccountWorkspace } from "@/components/CustomerAccountWorkspace";
import { listChargeOffAssignees, listChargeOffs } from "@/lib/charge-offs";
import { BmvWorkflowSummaryList } from "@/components/BmvWorkflowSummaryList";
import { CustomerActivityTimeline } from "@/components/CustomerActivityTimeline";
import { CustomerDealsWorkspace } from "@/components/CustomerDealsWorkspace";
import { CustomerDocumentsWorkspace, type CustomerDocumentItem } from "@/components/CustomerDocumentsWorkspace";
import { CustomerExpensesWorkspace } from "@/components/CustomerExpensesWorkspace";
import { CustomerMoreActions } from "@/components/CustomerMoreActions";
import { CustomerNotesWorkspace } from "@/components/CustomerNotesWorkspace";
import { CustomerOverview } from "@/components/CustomerOverview";
import { CustomerTransfersWorkspace } from "@/components/CustomerTransfersWorkspace";
import { CustomerVehiclesWorkspace } from "@/components/CustomerVehiclesWorkspace";
import { CustomerWorkspaceNav, CUSTOMER_WORKSPACE_TABS, type CustomerWorkspaceTab } from "@/components/CustomerWorkspaceNav";
import { CustomerEditButton } from "@/components/CustomerDialogs";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { listBmvWorkflowsForCustomer } from "@/lib/bmv-documents";
import { getContact } from "@/lib/contacts";
import { query } from "@/lib/db";
import { listCustomerNotes } from "@/lib/customer-notes";
import {
  getCustomerProfile,
  listCustomerTitleTransactionOptions,
  type CustomerProfileExpense,
  type CustomerProfileTransfer,
} from "@/lib/customers";
import { formatDate, formatMoney } from "@/lib/format";
import { accessLocationScope, locationScopeMatches } from "@/lib/location-filter";
import { listLocations } from "@/lib/locations";
import { listDeadlinesForCustomer } from "@/lib/title-deadlines";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ tab?: string; newDeal?: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const profile = await getCustomerProfile(id).catch(() => null);
  return { title: profile ? profile.customer.name || profile.customer.customer_number : "Customer" };
}

function tabFrom(value: string | undefined): CustomerWorkspaceTab {
  return CUSTOMER_WORKSPACE_TABS.some((tab) => tab.key === value) ? (value as CustomerWorkspaceTab) : "overview";
}

function documentBucket(doc: Attachment): string {
  switch (doc.category) {
    case "customer_identification":
    case "id":
      return "customer_identification";
    case "customer_agreement":
      return "customer_agreements";
    case "deal_document":
      return "deal_documents";
    case "vehicle_document":
      return "vehicle_documents";
    case "title_document":
    case "title":
    case "title_completion":
      return "title_documents";
    case "bmv_document":
    case "bmv_receipt":
    case "bmv_form":
      return "bmv_documents";
    case "receipt":
      return "receipts";
    case "bill_of_sale":
      return doc.entity_type === "customer" ? "customer_agreements" : "deal_documents";
    default:
      if (doc.entity_type === "expense") return "receipts";
      if (doc.entity_type === "title_transaction" || doc.entity_type === "title_record") return "title_documents";
      if (doc.entity_type === "vehicle") return "vehicle_documents";
      if (doc.entity_type === "customer_transfer") return "customer_agreements";
      return "other";
  }
}

function buildDocumentItems(
  documents: Attachment[],
  profile: NonNullable<Awaited<ReturnType<typeof getCustomerProfile>>>,
  titleTransactions: Awaited<ReturnType<typeof listCustomerTitleTransactionOptions>>,
): CustomerDocumentItem[] {
  const vehicles = new Map(profile.vehicles.map((vehicle) => [vehicle.id, vehicle]));
  const titleRecords = new Map(profile.titleRecords.map((record) => [record.id, record]));
  const transfers = new Map(profile.transfers.map((transfer) => [transfer.id, transfer]));
  const expenses = new Map(profile.expenses.map((expense) => [expense.id, expense]));
  const transactions = new Map(titleTransactions.map((tx) => [tx.id, tx]));
  const dealByVehicle = new Map<string, string>();
  for (const deal of profile.dealNumbers) {
    if (deal.vehicle_id && !dealByVehicle.has(deal.vehicle_id)) dealByVehicle.set(deal.vehicle_id, deal.deal_number);
  }

  return documents.map((doc) => {
    let vehicleId: string | null = null;
    let vehicleLabel: string | null = null;
    let deal: string | null = null;
    let titleTransaction: string | null = null;

    if (doc.entity_type === "vehicle") {
      const vehicle = vehicles.get(doc.entity_id);
      vehicleId = vehicle?.id ?? doc.entity_id;
      vehicleLabel = vehicle ? `${vehicle.year} ${vehicle.make} ${vehicle.model}` : null;
      deal = dealByVehicle.get(vehicleId) ?? null;
    } else if (doc.entity_type === "title_record") {
      const record = titleRecords.get(doc.entity_id);
      vehicleId = record?.vehicle_id ?? null;
      vehicleLabel = record?.vehicle_label ?? null;
      deal = record?.deal_number ?? (vehicleId ? dealByVehicle.get(vehicleId) ?? null : null);
    } else if (doc.entity_type === "title_transaction") {
      const tx = transactions.get(doc.entity_id);
      const vehicle = tx ? vehicles.get(tx.vehicle_id) : undefined;
      vehicleId = tx?.vehicle_id ?? null;
      vehicleLabel = vehicle ? `${vehicle.year} ${vehicle.make} ${vehicle.model}` : null;
      deal = vehicleId ? dealByVehicle.get(vehicleId) ?? null : null;
      titleTransaction = tx?.label ?? null;
    } else if (doc.entity_type === "customer_transfer") {
      const transfer = transfers.get(doc.entity_id);
      vehicleId = transfer?.vehicle_id ?? null;
      vehicleLabel = transfer?.vehicle_label ?? null;
      deal = transfer?.deal_number ?? null;
    } else if (doc.entity_type === "expense") {
      const expense = expenses.get(doc.entity_id);
      vehicleId = expense?.vehicle_id ?? null;
      vehicleLabel = expense?.vehicle_label ?? null;
      deal = expense?.deal_number ?? null;
    }

    return {
      ...doc,
      bucket: documentBucket(doc),
      associated_deal: deal,
      associated_vehicle: vehicleLabel,
      associated_vehicle_id: vehicleId,
      associated_title_transaction: titleTransaction,
    };
  });
}

function SummaryIndicator({ label, value, tone = "slate" }: { label: string; value: string | number; tone?: "slate" | "blue" | "yellow" | "green" | "red" }) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2" data-customer-summary-item>
      <p className="break-words text-[10px] font-semibold uppercase leading-tight tracking-wide text-slate-400">{label}</p>
      <p className={`mt-0.5 text-base font-extrabold ${tone === "red" ? "text-red-700" : tone === "green" ? "text-emerald-700" : tone === "yellow" ? "text-amber-700" : "text-slate-900"}`}>{value}</p>
    </div>
  );
}

export default async function CustomerProfilePage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const user = await requirePageUser();
  const { id } = await params;
  const queryParams = await searchParams;
  const activeTab = tabFrom(queryParams.tab);
  const access = await loadAccessContext(user);
  // Detail pages use the user's assigned locations, not the global view filter.
  const recordScope = accessLocationScope(access);
  const profile = await getCustomerProfile(id, recordScope);
  if (!profile) notFound();
  if (!locationScopeMatches(recordScope, profile.customer.dealership_location_id)) notFound();
  const { customer, vehicles, dealNumbers, titleRecords, transfers, expenses, documents, activities } = profile;

  const [contact, notes, titleTransactions, bmvWorkflows, deadlines, locations, chargeOffs] = await Promise.all([
    customer.contact_id ? getContact(customer.contact_id) : Promise.resolve(null),
    activeTab === "notes" ? listCustomerNotes(customer.id) : Promise.resolve([]),
    activeTab === "deals" || activeTab === "documents" || activeTab === "account"
      ? listCustomerTitleTransactionOptions(customer.id, recordScope)
      : Promise.resolve([]),
    activeTab === "documents" ? listBmvWorkflowsForCustomer(customer.id, recordScope) : Promise.resolve([]),
    activeTab === "transfers" || activeTab === "overview" ? listDeadlinesForCustomer(customer.id) : Promise.resolve([]),
    listLocations(),
    listChargeOffs({ customerId: customer.id, locationScope: recordScope }),
  ]);
  const chargeOffAssignees = activeTab === "account"
    ? await listChargeOffAssignees(customer.dealership_location_id)
    : [];
  const chargeOffAttachments = activeTab === "account" && chargeOffs.length > 0
    ? Object.fromEntries(
        await Promise.all(
          chargeOffs.map(async (item) => [item.id, await listAttachments("charge_off", item.id)] as const),
        ),
      )
    : {};
  const chargeOffBmvLocations = activeTab === "account"
    ? await query<{ id: string; name: string; state: string | null }>(
        "SELECT id, name, state FROM bmv_locations WHERE active = true ORDER BY name ASC LIMIT 100",
      ).catch(() => [])
    : [];

  const canEditCustomer = accessHas(access, "customers:edit");
  const canEditDeals = canEditCustomer;
  const canUploadDocuments = accessHas(access, "documents:create");
  const canAddVehicle = accessHas(access, "vehicles:create");
  const canCreateTransfer = accessHas(access, "transfers:create");
  const canCreateExpense = accessHas(access, "expenses:create");
  const dealLocations = access.allLocations ? locations : locations.filter((location) => access.locationIds.includes(location.id));
  const activeTransfers = transfers.filter((transfer) => transfer.status !== "completed" && !transfer.date_completed);
  const outstandingTitleActions = titleRecords.filter((record) => record.title_status !== "completed").length + activeTransfers.length;
  const totalExpenses = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const documentItems = buildDocumentItems(documents, profile, titleTransactions);
  const counts: Partial<Record<CustomerWorkspaceTab, number>> = {
    account: chargeOffs.filter((item) => item.status !== "title_processing_completed").length,
    deals: dealNumbers.length,
    vehicles: vehicles.length,
    transfers: activeTransfers.length,
    documents: documentItems.length,
    expenses: expenses.length,
    notes: notes.length,
    activity: activities.length,
  };

  return (
    <div className="mx-auto max-w-7xl" data-customer-profile>
      <Link href="/customers" className="inline-flex min-h-[40px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Customers
      </Link>

      <header className="mt-2 rounded-xl border border-slate-200 bg-white p-4 sm:p-5" data-customer-header>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words page-title">
                {customer.name || customer.customer_number}
              </h1>
              <Badge tone="slate">{customer.customer_number}</Badge>
              <Badge tone={customer.archived_at ? "red" : "green"}>{customer.archived_at ? "Archived" : "Active"}</Badge>
              {contact?.roles.map((role) => (
                <Badge key={role} tone={role === "customer" ? "blue" : "purple"}>
                  {role === "customer" ? "Customer" : "Dealer"}
                </Badge>
              ))}
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
              <span>{customer.dealership_location || "No dealership location"}</span>
              {customer.phone ? <><span aria-hidden="true">·</span><a href={`tel:${customer.phone}`} className="inline-flex min-h-[40px] items-center hover:text-brand-700 lg:min-h-0">{customer.phone}</a></> : null}
              {customer.email ? <><span aria-hidden="true">·</span><a href={`mailto:${customer.email}`} className="inline-flex min-h-[40px] items-center break-all hover:text-brand-700 lg:min-h-0">{customer.email}</a></> : null}
              <span aria-hidden="true">·</span>
              <span>Customer since {formatDate(customer.created_at)}</span>
            </p>
          </div>

          <div className="flex w-full flex-col gap-2 min-[420px]:flex-row min-[420px]:flex-wrap min-[420px]:items-center lg:w-auto lg:justify-end" data-customer-header-actions>
            {canEditCustomer ? <CustomerEditButton customer={customer} locations={locations} /> : null}
            {canEditDeals ? (
              <Link href={`/customers/${customer.id}?tab=deals&newDeal=1`} className="btn-primary btn-sm w-full min-[420px]:w-auto" data-add-deal-number="1">
                Add Deal Number
              </Link>
            ) : null}
            {canAddVehicle ? <Link href={`/vehicles/new?customerId=${customer.id}`} className="btn-secondary btn-sm w-full min-[420px]:w-auto">Add Vehicle</Link> : null}
            {canCreateTransfer ? <Link href={`/transfers/new?customerId=${customer.id}`} className="btn-secondary btn-sm w-full min-[420px]:w-auto">New Customer Transfer</Link> : null}
            {canCreateExpense ? <Link href={`/expenses/new?customerId=${customer.id}`} className="btn-secondary btn-sm w-full min-[420px]:w-auto">Add Expense</Link> : null}
            <CustomerMoreActions
              customerId={customer.id}
              customerName={customer.name || customer.customer_number}
              archived={Boolean(customer.archived_at)}
              dealerId={contact?.dealer_profile_id ?? null}
              canEdit={canEditCustomer}
            />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 min-[520px]:grid-cols-3 lg:grid-cols-5" data-customer-summary>
          <Link href={`/customers/${customer.id}?tab=deals`} className="block"><SummaryIndicator label="Total Deal Numbers" value={dealNumbers.length} /></Link>
          <Link href={`/customers/${customer.id}?tab=vehicles`} className="block"><SummaryIndicator label="Total Vehicles" value={vehicles.length} /></Link>
          <Link href={`/customers/${customer.id}?tab=transfers`} className="block"><SummaryIndicator label="Active Title Transfers" value={activeTransfers.length} tone={activeTransfers.length > 0 ? "blue" : "slate"} /></Link>
          <Link href={`/customers/${customer.id}?tab=transfers`} className="block"><SummaryIndicator label="Outstanding Title Actions" value={outstandingTitleActions} tone={outstandingTitleActions > 0 ? "yellow" : "green"} /></Link>
          <Link href={`/customers/${customer.id}?tab=expenses`} className="block"><SummaryIndicator label="Total Customer Expenses" value={formatMoney(totalExpenses)} /></Link>
        </div>
      </header>

      {customer.archived_at ? (
        <div className="mt-3 rounded-lg border border-slate-300 bg-slate-100 px-4 py-2.5 text-sm text-slate-700">
          This customer is archived. All linked vehicles, title records, transfers, expenses and documents are preserved. Use More Actions → Restore Customer to make the record active again.
        </div>
      ) : null}

      <CustomerWorkspaceNav customerId={customer.id} active={activeTab} counts={counts} />

      <div data-customer-tab-panel={activeTab}>
        {activeTab === "overview" ? (
          <CustomerOverview profile={profile} contact={contact} deadlines={deadlines} canEdit={canEditCustomer} />
        ) : null}

        {activeTab === "account" ? (
          <CustomerAccountWorkspace
            customer={{
              id: customer.id,
              name: customer.name,
              customer_number: customer.customer_number,
              archived_at: customer.archived_at,
              dealership_location: customer.dealership_location,
            }}
            vehicles={vehicles.map((vehicle) => ({
              id: vehicle.id,
              label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
              vin: vehicle.vin,
              deal_number: vehicle.deal_number,
            }))}
            dealNumbers={dealNumbers.map((deal) => ({
              id: deal.id,
              deal_number: deal.deal_number,
              deal_date: deal.deal_date,
              vin: deal.vin,
              vehicle_id: deal.vehicle_id,
              dealership_location: deal.dealership_location,
            }))}
            transfers={transfers.map((transfer) => ({
              id: transfer.id,
              vehicle_label: transfer.vehicle_label,
              vin: transfer.vin,
              deal_number: transfer.deal_number,
              status: transfer.status,
              date_requested: transfer.date_requested,
              amount_due: transfer.amount_due,
              amount_received: transfer.amount_received,
              payment_status: transfer.payment_status,
            }))}
            chargeOffs={chargeOffs}
            attachmentsByChargeOff={chargeOffAttachments}
            employees={chargeOffAssignees}
            locations={dealLocations.map((location) => ({ id: location.id, name: location.name }))}
            bmvLocations={chargeOffBmvLocations}
            permissions={{
              canEdit: canEditCustomer,
              canTitleEdit: accessHas(access, "titles:edit"),
              canApprove: accessHas(access, "titles:approve"),
              canUploadDocuments: canUploadDocuments,
              canViewFinancials: accessHas(access, "expenses:view"),
            }}
          />
        ) : null}

        {activeTab === "deals" ? (
          <CustomerDealsWorkspace
            customerId={customer.id}
            initialDeals={dealNumbers}
            locations={dealLocations}
            vehicles={vehicles.map((vehicle) => ({ id: vehicle.id, label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`, vin: vehicle.vin }))}
            titleTransactions={titleTransactions}
            canEdit={canEditDeals}
            defaultOpen={queryParams.newDeal === "1"}
          />
        ) : null}

        {activeTab === "vehicles" ? (
          <CustomerVehiclesWorkspace
            customerId={customer.id}
            customerName={customer.name || customer.customer_number}
            vehicles={vehicles}
            canAssociate={canEditDeals}
          />
        ) : null}

        {activeTab === "transfers" ? (
          <CustomerTransfersWorkspace
            customerId={customer.id}
            transfers={transfers as CustomerProfileTransfer[]}
            deadlines={deadlines}
          />
        ) : null}

        {activeTab === "documents" ? (
          <>
            <CustomerDocumentsWorkspace
              customerId={customer.id}
              initialDocuments={documentItems}
              vehicles={vehicles.map((vehicle) => ({ id: vehicle.id, label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`, vin: vehicle.vin }))}
              canUpload={canUploadDocuments}
            />
            <section id="bmv-documents" className="card mt-5 p-4 sm:p-5" aria-label="BMV Workflows">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">BMV Workflows</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    BMV workflows associated with this customer and their vehicles. Open a workflow to view documents, notes and submission status.
                  </p>
                </div>
                <Link href={`/bmv-documents/workflows/new?customerId=${customer.id}`} className="btn-primary w-full text-center sm:w-auto">
                  + Start BMV Workflow
                </Link>
              </div>
              <BmvWorkflowSummaryList
                workflows={bmvWorkflows}
                showVehicle
                emptyText="No BMV workflows are associated with this customer yet."
              />
            </section>
          </>
        ) : null}

        {activeTab === "expenses" ? (
          <CustomerExpensesWorkspace customerId={customer.id} expenses={expenses as CustomerProfileExpense[]} />
        ) : null}

        {activeTab === "notes" ? (
          <CustomerNotesWorkspace
            customerId={customer.id}
            legacyNotes={customer.notes}
            initialNotes={notes}
            canEdit={canEditDeals}
          />
        ) : null}

        {activeTab === "activity" ? <CustomerActivityTimeline activities={activities} /> : null}
      </div>
    </div>
  );
}
