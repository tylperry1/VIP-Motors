import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/Badge";
import { DeadlinePriorityBadge } from "@/components/DeadlinePriorityBadge";
import { BmvWorkflowSummaryList } from "@/components/BmvWorkflowSummaryList";
import { BulkActionBar, BulkSelectCheckbox, BulkSelectionProvider } from "@/components/BulkSelection";
import { NewTitleTransactionForm } from "@/components/NewTitleTransactionForm";
import { TitleManagementPanel } from "@/components/TitleManagementPanel";
import { TitleOperationsPanel } from "@/components/TitleOperationsPanel";
import { TitleLocationResolver } from "@/components/TitleLocationResolver";
import { OriginalTitleReceiptConfirm } from "@/components/OriginalTitleReceiptConfirm";
import { TransactionWorkspaceList } from "@/components/TransactionWorkspaceList";
import { ReceiptList } from "@/components/ReceiptPreviewList";
import { VehicleAddExpenseButton } from "@/components/VehicleAddExpenseButton";
import { VehicleEditButton } from "@/components/VehicleEditButton";
import { VehicleManagementMenu } from "@/components/VehicleManagementMenu";
import { VehicleDocumentLibrary } from "@/components/VehicleDocumentLibrary";
import { SmartFormGenerator } from "@/components/SmartFormGenerator";
import { VehicleWorkspaceTabs } from "@/components/VehicleWorkspaceTabs";
import { normalizeVehicleWorkspaceTab, type VehicleWorkspaceTabKey } from "@/lib/vehicle-workspace-tabs";
import { requirePageUser } from "@/lib/auth";
import { accessHas, canViewAllEarnings, canViewTitleCompensation, loadAccessContext } from "@/lib/access";
import { query } from "@/lib/db";
import { accessLocationScope, locationScopeClause, locationScopeMatches } from "@/lib/location-filter";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import { isAdminRole } from "@/lib/roles";
import { listAttachmentsForExpenses, listVehicleDocumentLibrary } from "@/lib/attachments";
import { listBmvWorkflowsForVehicle } from "@/lib/bmv-documents";
import { listInsuranceDetailsForVehicle } from "@/lib/insurance";
import { listBmvLocations } from "@/lib/bmv-locations";
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  stateLabel,
  TITLE_PROCESSING_STATUSES,
  TITLE_STATUSES,
  TITLE_TRANSACTION_CATEGORIES,
  TITLE_TRANSACTION_TYPES,
  TRANSFER_STATUSES,
  VEHICLE_STATUSES,
} from "@/lib/constants";
import { listExpensesForVehicle } from "@/lib/expenses";
import { bmvLocationAddressLine, bmvLocationLabel, bmvSnapshotToLocation } from "@/lib/bmv-location-format";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { DEADLINE_PAYMENT_STATUSES } from "@/lib/constants";
import { expirationTypeLabel, formatDaysRemaining } from "@/lib/title-deadline-calc";
import { listDeadlinesForVehicle } from "@/lib/title-deadlines";
import { listLocations } from "@/lib/locations";
import { getTitleOperationsBundle } from "@/lib/title-operations";
import {
  formatCustodyDetails,
  formatCustodyLocation,
  TITLE_LOCATION_VERIFICATION_LABELS,
  titleLocationVerificationStatus,
  titleLocationVerificationTone,
} from "@/lib/title-custody";
import { getTitleRecord, listTitleTransactions } from "@/lib/titles";
import { listTransfersForVehicle } from "@/lib/transfers";
import { getVehicle } from "@/lib/vehicles";
import { getVehicleLifecycleSummary } from "@/lib/vehicle-management";
import {
  canArchiveVehicleRecord,
  canMergeVehicleRecords,
  canPermanentlyDeleteVehicleRecord,
  canRestoreVehicleRecord,
  canReviewVehicleMergeHistory,
} from "@/lib/vehicle-permissions";
import { buildVehicleWorkspaceTransactions } from "@/lib/vehicle-workspace";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{
  tab?: string;
  titleOps?: string;
  addTransaction?: string;
  tx?: string;
  upload?: string;
}>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const vehicle = await getVehicle(id).catch(() => null);
  return { title: vehicle ? `${vehicle.year} ${vehicle.make} ${vehicle.model}` : "Vehicle" };
}

function friendlyProcessingLabel(status: string | null | undefined): string {
  const value = String(status ?? "");
  if (["completed", "filed_stored"].includes(value)) return "Completed";
  if (["bmv_rejected", "exception_needs_attention"].includes(value)) return "Correction Needed";
  if (value === "submitted_to_bmv") return "Submitted";
  if (value === "bmv_pending") return "Awaiting BMV";
  if (["bmv_approved", "awaiting_return", "returned_to_dealership", "ready_for_filing"].includes(value)) return "Awaiting Title Return";
  if (["ready_for_bmv", "title_received", "ready_for_processing", "in_progress"].includes(value)) return "Ready for BMV";
  if (["awaiting_original_title", "awaiting_documents", "title_documents_requested", "disposition_confirmed", "final_disposition_recorded"].includes(value)) return "Documents Needed";
  return "New";
}

function HeaderField({ label, children, wide = false }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "min-w-0 sm:col-span-2" : "min-w-0"}>
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium text-slate-800">{children}</dd>
    </div>
  );
}

function InfoField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children}</dd>
    </div>
  );
}

function HistoryField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="text-slate-800">{children}</dd>
    </div>
  );
}

export default async function VehicleDetailPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const user = await requirePageUser();
  const { id } = await params;
  const pageParams = await searchParams;
  const access = await loadAccessContext(user);
  // Detail pages use the user's assigned locations, not the global view filter.
  // A record must stay openable from a duplicate warning or a direct link.
  const recordScope = accessLocationScope(access);
  const vehicle = await getVehicle(id, { includeArchived: true });
  if (!vehicle) notFound();
  if (!locationScopeMatches(recordScope, vehicle.dealership_location_id)) notFound();
  const archived = Boolean(vehicle.deleted_at);
  if (archived && !canRestoreVehicleRecord(user.role) && !canArchiveVehicleRecord(user.role)) notFound();
  const lifecycle = await getVehicleLifecycleSummary(vehicle.id);

  const titleRecord = await getTitleRecord(vehicle.id);
  const [transactions, transfers, documentLibrary, locations, bmvLocations, bmvWorkflows, titleDeadlines, insuranceDetails] =
    await Promise.all([
      listTitleTransactions(vehicle.id, recordScope),
      listTransfersForVehicle(vehicle.id),
      listVehicleDocumentLibrary(vehicle.id),
      listLocations(),
      listBmvLocations(),
      listBmvWorkflowsForVehicle(vehicle.id, vehicle.vin, recordScope),
      listDeadlinesForVehicle(vehicle.id),
      listInsuranceDetailsForVehicle(vehicle.id, recordScope),
    ]);
  const attachments = documentLibrary.documents;
  const currentOriginalTitle = documentLibrary.current_original_title;
  const originalTitleDocument = currentOriginalTitle;
  const originalTitleTransactionLabel = originalTitleDocument
    ? originalTitleDocument.entity_type === "title_transaction"
      ? (() => {
          const tx = transactions.find((item) => item.id === originalTitleDocument.entity_id);
          return tx ? `${TITLE_TRANSACTION_TYPES.label(tx.transaction_type)} · ${formatDate(tx.transaction_date)}` : `Transaction ${originalTitleDocument.entity_id.slice(0, 8)}`;
        })()
      : originalTitleDocument.linked_transactions[0]
        ? (() => {
            const tx = transactions.find((item) => item.id === originalTitleDocument.linked_transactions[0].title_transaction_id);
            return tx ? `${TITLE_TRANSACTION_TYPES.label(tx.transaction_type)} · ${formatDate(tx.transaction_date)}` : `Transaction ${originalTitleDocument.linked_transactions[0].title_transaction_id.slice(0, 8)}`;
          })()
        : null
    : null;
  const titleDocumentOptions = transactions.map((tx) => ({
    id: tx.id,
    label: `${TITLE_TRANSACTION_TYPES.label(tx.transaction_type)} · ${formatDate(tx.transaction_date)} · ${tx.id.slice(0, 8)}`,
  }));
  const canUploadDocuments = accessHas(access, "documents:create") && !archived;
  const canDeleteDocuments = accessHas(access, "documents:delete") && !archived;

  const canSeeTitleCompensation = canViewTitleCompensation(access);
  const canSeeAllCompensation = canSeeTitleCompensation && canViewAllEarnings(access, "earnings");
  const titleOpsBundle = titleRecord && !archived
    ? await getTitleOperationsBundle(vehicle.id, recordScope, {
        maskCompensation: !canSeeAllCompensation || !canSeeTitleCompensation,
        ...(canSeeTitleCompensation ? { viewerId: user.id } : {}),
      })
    : null;
  const originalTitlePhysicalLocation = titleOpsBundle?.vehicle.physical_location ?? titleRecord?.physical_location ?? null;
  const originalTitleCustodian = titleOpsBundle?.vehicle.physical_custodian || null;
  const originalTitleReceiptConfirmed = Boolean(titleOpsBundle?.vehicle.original_title_received ?? titleRecord?.original_title_received);
  const originalTitleReceiptDate = titleOpsBundle?.vehicle.original_title_receipt_date ?? titleRecord?.original_title_receipt_date ?? null;
  const originalTitleRecordedBy = titleOpsBundle?.vehicle.original_title_received_by_name ?? titleRecord?.original_title_received_by_name ?? null;
  const openTitleLocationException = titleOpsBundle?.exceptions.find((item) => item.status === "open" && item.exception_type === "title_location_unknown") ?? null;
  const titleLocationVerification = titleLocationVerificationStatus({
    location: originalTitlePhysicalLocation,
    verified: titleOpsBundle?.vehicle.physical_location_verified ?? titleRecord?.physical_location_verified ?? false,
    originalTitleReceived: originalTitleReceiptConfirmed,
    hasLocationException: Boolean(openTitleLocationException),
  });
  const originalTitleVerified = titleLocationVerification === "verified";
  const originalTitleStatusLabel = originalTitleReceiptConfirmed
    ? "Received"
    : originalTitleDocument
      ? "Not received — scan uploaded"
      : "Not received";
  const canEditTitleOps = accessHas(access, "titles:edit") && !archived;
  const canEditVehicle = accessHas(access, "vehicles:edit") && !archived;
  const canManageArchived = archived && canRestoreVehicleRecord(user.role);
  const compScope = accessLocationScope(access);
  const compParams: unknown[] = [vehicle.id];
  const compScopeClause = locationScopeClause(
    "COALESCE(s.dealership_location_id, v.dealership_location_id)",
    compScope,
    2,
  );
  compParams.push(...compScopeClause.params);
  let compOwnerClause = "TRUE";
  if (!canSeeTitleCompensation) {
    compOwnerClause = "FALSE";
  } else if (!canSeeAllCompensation) {
    compParams.push(user.id);
    compOwnerClause = `(e.user_id = $${compParams.length} OR (e.id IS NULL AND s.submitted_by = $${compParams.length}))`;
  }
  const compensationRows = await query<{
    submission_id: string;
    title_transaction_id: string;
    vehicle_id: string;
    vin: string | null;
    submission_date: string;
    submitted_at: string | null;
    submitted_by: string | null;
    submitted_by_name: string | null;
    title_transaction_type: string | null;
    transaction_description: string | null;
    bmv_status: string;
    bmv_location_name: string | null;
    dealership_location_name: string | null;
    rate_id: string | null;
    pay_per_title: number | string | null;
    earnings_id: string | null;
    earnings_user_id: string | null;
    earnings_user_name: string | null;
    amount: number | string | null;
    adjustment_total: number | string | null;
    earnings_status: string | null;
    week_start: string | null;
    week_end: string | null;
    review_flagged_at: string | null;
    review_flag_reason: string | null;
    snapshot_included: boolean;
    paid_amount: number | string | null;
    earning_paid_amount: number | string | null;
    adjustment_count: number;
    event_status: string | null;
    event_error: string | null;
  }>(
    `SELECT s.id AS submission_id, s.title_transaction_id, s.vehicle_id, COALESCE(s.vin, v.vin) AS vin,
            s.submission_date::text AS submission_date, s.submitted_at, s.submitted_by,
            COALESCE(s.submitted_by_name, u.name) AS submitted_by_name,
            COALESCE(e.title_transaction_type, s.title_transaction_type) AS title_transaction_type,
            COALESCE(e.transaction_description, s.transaction_description) AS transaction_description,
            s.bmv_status, s.bmv_location_name, COALESCE(s.dealership_location_name, l.name) AS dealership_location_name,
            COALESCE(e.rate_id, s.rate_id) AS rate_id, COALESCE(e.pay_per_title, s.pay_per_title) AS pay_per_title,
            e.id AS earnings_id, e.user_id AS earnings_user_id, eu.name AS earnings_user_name,
            e.amount, e.adjustment_total, e.status AS earnings_status,
            e.week_start::text AS week_start, e.week_end::text AS week_end,
            COALESCE(e.review_flagged_at, s.review_flagged_at) AS review_flagged_at,
            COALESCE(e.review_flag_reason, s.review_flag_reason) AS review_flag_reason,
            EXISTS (SELECT 1 FROM weekly_earnings_snapshots ws WHERE e.id IS NOT NULL AND ws.user_id = e.user_id AND ws.week_start = e.week_start) AS snapshot_included,
            COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa WHERE e.id IS NOT NULL AND pa.user_id = e.user_id AND pa.week_start = e.week_start AND pa.voided_at IS NULL), 0) AS paid_amount,
            COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa WHERE e.id IS NOT NULL AND pa.earning_id = e.id AND pa.voided_at IS NULL), 0) AS earning_paid_amount,
            (SELECT COUNT(*)::int FROM employee_title_earning_adjustments adj WHERE adj.earning_id = e.id) AS adjustment_count,
            ev.status AS event_status, ev.last_error AS event_error
       FROM title_bmv_submissions s
       JOIN vehicles v ON v.id = s.vehicle_id
       LEFT JOIN locations l ON l.id = COALESCE(s.dealership_location_id, v.dealership_location_id)
       LEFT JOIN users u ON u.id = s.submitted_by
       LEFT JOIN employee_title_earnings e ON e.submission_id = s.id
       LEFT JOIN users eu ON eu.id = e.user_id
       LEFT JOIN earning_generation_events ev ON ev.submission_id = s.id
      WHERE s.vehicle_id = $1 AND ${compScopeClause.sql} AND ${compOwnerClause}
      ORDER BY s.submission_date DESC, s.created_at DESC`,
    compParams,
  );
  const expenses = await listExpensesForVehicle(vehicle.id);
  const expenseAttachments = await listAttachmentsForExpenses(expenses.map((expense) => expense.id));
  const attachmentsByExpense = new Map<string, typeof expenseAttachments>();
  for (const attachment of expenseAttachments) {
    const list = attachmentsByExpense.get(attachment.entity_id) ?? [];
    list.push(attachment);
    attachmentsByExpense.set(attachment.entity_id, list);
  }
  const totalExpenses = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const canArchiveActivities = canBulkArchive(user.role, "title_activity");
  const canDeletePermanent = canBulkPermanentDelete(user.role);
  const latestBmvEntry = [...transactions].reverse().find((entry) => entry.bmv_location_name);
  const latestBmvOffice = latestBmvEntry ? bmvSnapshotToLocation(latestBmvEntry) : null;
  const latestBmvLocation = latestBmvOffice
    ? {
        label: bmvLocationLabel(latestBmvOffice),
        address: bmvLocationAddressLine(latestBmvOffice) || null,
        phone: latestBmvOffice.phone || null,
      }
    : null;
  const transactionItems = transactions.map((entry) => ({
    id: entry.id,
    label: `${TITLE_TRANSACTION_TYPES.label(entry.transaction_type)} · ${formatDate(entry.transaction_date)}`,
    detail: entry.notes,
  }));

  const initialTab: VehicleWorkspaceTabKey =
    pageParams.titleOps === "1" ? "title-transactions" : normalizeVehicleWorkspaceTab(pageParams.tab);
  const transactionEvents = await query<{
    id: string;
    transaction_id: string;
    event_type: string;
    description: string;
    actor_name: string | null;
    created_at: string;
  }>(
    `SELECT id, transaction_id, event_type, description, actor_name, created_at
       FROM title_transaction_events
      WHERE vehicle_id = $1
      ORDER BY created_at DESC
      LIMIT 500`,
    [vehicle.id],
  ).catch(() => []);
  const workspaceTransactions = titleOpsBundle
    ? buildVehicleWorkspaceTransactions({
        transactions,
        bundle: titleOpsBundle,
        deadlines: titleDeadlines,
        earnings: compensationRows,
        canViewEarnings: canSeeTitleCompensation,
        insuranceDetails,
        transactionEvents,
      })
    : [];
  const activeTitleStatus = titleRecord
    ? titleOpsBundle
      ? friendlyProcessingLabel(titleOpsBundle.vehicle.processing_status)
      : TITLE_STATUSES.label(titleRecord.title_status)
    : "No title record";
  const titleLocation = formatCustodyLocation(
    titleOpsBundle?.vehicle.physical_location ?? titleRecord?.physical_location ?? null,
    titleOpsBundle?.vehicle.physical_location_type ?? null,
    titleOpsBundle?.vehicle.physical_location_details ?? null,
  );
  const assignedProcessor = titleOpsBundle?.vehicle.assigned_employee_name || "Unassigned";
  const nextRequiredAction = titleOpsBundle
    ? titleOpsBundle.next_actions[0] || "Review the title transaction and confirm the next step"
    : titleRecord
      ? "Review the title record and confirm the next step"
      : "Add a title transaction";
  const activeTransactions = transactions.filter((entry) => {
    const workspace = workspaceTransactions.find((item) => item.id === entry.id);
    return workspace ? workspace.displayStatus !== "Completed" : true;
  });
  const recentActivity = [
    ...(titleOpsBundle?.history ?? []).map((item) => ({
      id: `${item.kind}-${item.id}`,
      label: item.kind === "stage" && item.detail.startsWith("Processing stage") && item.detail.includes("Assigned") ? "Employee assignment" : item.title.replace(/_/g, " "),
      detail: `${item.detail}${item.actor ? ` · ${item.actor}` : ""}`,
      occurredAt: item.occurred_at,
      tone: item.kind === "bmv" ? "blue" : item.kind === "movement" ? "purple" : item.kind === "exception" ? "red" : item.kind === "stage" ? "yellow" : "slate",
    })),
    ...transactionEvents.map((event) => ({
      id: `tx-event-${event.id}`,
      label: "Transaction update",
      detail: event.description,
      occurredAt: event.created_at,
      tone: event.event_type === "completed" ? "green" : "slate",
    })),
    ...attachments.map((file) => ({
      id: `document-${file.id}`,
      label: "Document uploaded",
      detail: `${file.original_filename} · ${TITLE_TRANSACTION_CATEGORIES.label(file.category) || file.category}`,
      occurredAt: file.created_at,
      tone: "slate",
    })),
    ...expenses.map((expense) => ({
      id: `expense-${expense.id}`,
      label: "Expense recorded",
      detail: `${expense.description} · ${formatMoney(expense.amount)}`,
      occurredAt: expense.created_at,
      tone: "slate",
    })),
  ]
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
    .slice(0, 40);

  const newTransactionFormProps = {
    vehicle: {
      id: vehicle.id,
      vin: vehicle.vin,
      year: vehicle.year,
      make: vehicle.make,
      model: vehicle.model,
      trim: vehicle.trim,
      dealershipLocation: vehicle.dealership_location,
      dealershipLocationId: vehicle.dealership_location_id,
      customerId: vehicle.customer_id,
      customerName: vehicle.customer_name,
      titleState: titleRecord?.title_state ?? null,
      titleHolder: titleRecord?.title_holder ?? null,
      physicalLocation: titleOpsBundle?.vehicle.physical_location ?? titleRecord?.physical_location ?? null,
      physicalCustodian: titleOpsBundle?.vehicle.physical_custodian ?? titleRecord?.physical_custodian ?? null,
      vehicleLocation: vehicle.vehicle_location ?? null,
    },
    employees: titleOpsBundle?.employees ?? [],
    bmvLocations: bmvLocations.filter((location) => location.active).map((location) => ({ id: location.id, name: location.name })),
    custodyLocations: (titleOpsBundle?.custody_locations ?? [])
      .filter((location) => location.active)
      .map((location) => ({ id: location.id, name: location.name })),
  };

  const overviewPanel = (
    <div className="space-y-4" data-vehicle-panel="overview">
      {!archived ? (
        <section className="card flex flex-wrap items-center justify-between gap-3 p-4" data-deal-jacket-quick-action="1">
          <div className="min-w-0">
            <h2 className="text-base font-bold tracking-tight text-slate-900">Deal Jacket</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Populate the official one-page VIP Motors deal jacket from this vehicle, its deal, customer, title records and documents.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SmartFormGenerator
              vehicleId={vehicle.id}
              triggerLabel="Generate Form"
              triggerClassName="btn-secondary btn-sm shrink-0"
              canGenerate={canUploadDocuments}
            />
            <Link href={`/vehicles/${vehicle.id}/deal-jacket`} className="btn-primary btn-sm shrink-0" data-deal-jacket-overview-link>
              Print Deal Jacket
            </Link>
          </div>
        </section>
      ) : null}
      <section id="vehicle-information" className="card scroll-mt-24 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-bold tracking-tight text-slate-900">Vehicle Information</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Customer, deal and inventory details. Vehicle location is where the car is; title location is where the paper title is — they stay independent.
            </p>
          </div>
        </div>
        <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-3">
          <InfoField label="Customer">
            {vehicle.customer_id && vehicle.customer_name ? (
              <Link href={`/customers/${vehicle.customer_id}`} className="font-semibold text-brand-700 hover:underline">
                {vehicle.customer_name}
              </Link>
            ) : (
              vehicle.customer_name || "—"
            )}
          </InfoField>
          <InfoField label="Deal number">{vehicle.deal_number || "—"}</InfoField>
          <InfoField label="Dealership">{vehicle.dealership_location || "Unassigned"}</InfoField>
          <InfoField label="Vehicle status">{VEHICLE_STATUSES.label(vehicle.status)}</InfoField>
          <InfoField label="Physical vehicle location">{vehicle.vehicle_location || "Not recorded"}</InfoField>
          <InfoField label="Current title status">{activeTitleStatus}</InfoField>
        </dl>
        <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
          <summary className="flex min-h-[40px] cursor-pointer items-center text-xs font-semibold text-slate-700">More vehicle details</summary>
          <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-4">
            <InfoField label="Customer phone">{vehicle.customer_phone || "—"}</InfoField>
            <InfoField label="Body style / exterior color">
              {[vehicle.body_style, vehicle.exterior_color].filter(Boolean).join(" · ") || "—"}
            </InfoField>
            <InfoField label="Added">{formatDate(vehicle.created_at)}</InfoField>
            <InfoField label="Last updated">{formatDateTime(vehicle.updated_at)}</InfoField>
            <div className="min-w-0 min-[380px]:col-span-2 lg:col-span-4">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Notes</dt>
              <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-slate-800">{vehicle.notes || "No vehicle notes."}</dd>
            </div>
          </dl>
        </details>
      </section>

      <section id="original-title-section" className="card scroll-mt-24 p-4" data-original-title-section="1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-bold tracking-tight text-slate-900">Original Title</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              The scanned original title document is separate from the physical title location and its verification status.
            </p>
          </div>
          <Badge tone={originalTitleReceiptConfirmed ? "green" : originalTitleDocument ? "yellow" : "slate"}>
            {originalTitleReceiptConfirmed ? "Original physically received" : originalTitleDocument ? "Scan uploaded — physical receipt pending" : "Original title not received"}
          </Badge>
        </div>
        <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-3" data-original-title-receipt-summary="1">
          <InfoField label="Original title status">{originalTitleStatusLabel}</InfoField>
          <InfoField label="Physical original title received">{originalTitleReceiptConfirmed ? "Yes" : "No"}</InfoField>
          <InfoField label="Original title document">
            {originalTitleDocument ? (
              <a href={`/api/attachments/${originalTitleDocument.id}/file`} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 hover:underline">
                {originalTitleDocument.original_filename}
              </a>
            ) : (
              "Not uploaded"
            )}
          </InfoField>
          <InfoField label="Upload date">
            {originalTitleDocument ? `${formatDateTime(originalTitleDocument.created_at)}${originalTitleDocument.uploaded_by_name ? ` · ${originalTitleDocument.uploaded_by_name}` : ""}` : "—"}
          </InfoField>
          <InfoField label="Physical receipt date">
            {originalTitleReceiptConfirmed ? (originalTitleReceiptDate ? formatDate(originalTitleReceiptDate) : "Recorded") : "Pending confirmation"}
          </InfoField>
          <InfoField label="Recorded by">{originalTitleRecordedBy || "—"}</InfoField>
          <InfoField label="Current physical title location">
            {formatCustodyLocation(originalTitlePhysicalLocation, titleOpsBundle?.vehicle.physical_location_type, titleOpsBundle?.vehicle.physical_location_details)}
          </InfoField>
          <InfoField label="Current custodian">{originalTitleCustodian || "Not recorded"}</InfoField>
          <InfoField label="Related title transaction">{originalTitleTransactionLabel || "—"}</InfoField>
          <InfoField label="Verification state">
            <span data-overview-verification-status={titleLocationVerification}>
              <Badge tone={titleLocationVerificationTone(titleLocationVerification)}>{TITLE_LOCATION_VERIFICATION_LABELS[titleLocationVerification]}</Badge>
            </span>
            <span className="block text-[11px] text-slate-500">Uploading a document does not verify the physical title location.</span>
          </InfoField>
        </dl>
        {originalTitleDocument && !originalTitleReceiptConfirmed && canEditTitleOps ? (
          <div className="mt-3" data-original-title-confirm-prompt="1">
            <p className="mb-2 text-xs text-amber-900">
              A scan is uploaded. Confirm physical receipt only when the original paper title is actually in custody.
            </p>
            <OriginalTitleReceiptConfirm vehicleId={vehicle.id} attachmentId={originalTitleDocument.id} />
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          {originalTitleDocument ? (
            <>
              <Link href={`?tab=documents#document-${originalTitleDocument.id}`} className="btn-secondary btn-sm">View Original Title</Link>
              <a href={`/api/attachments/${originalTitleDocument.id}/file?download=1`} className="btn-secondary btn-sm">Download Original Title</a>
              <Link href={`?tab=documents&upload=original_title#vehicle-document-library`} className="btn-secondary btn-sm">Replace Original Title</Link>
            </>
          ) : (
            <Link href={`?tab=documents&upload=original_title#vehicle-document-library`} className="btn-primary btn-sm">Upload Original Title</Link>
          )}
          {canEditTitleOps ? <Link href={`?tab=overview#title-location-resolver`} className="btn-secondary btn-sm">Update Physical Title Location</Link> : null}
        </div>
      </section>

      <section className="card p-4" data-vehicle-document-summary="1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-bold tracking-tight text-slate-900">Document Summary</h2>
            <p className="mt-0.5 text-xs text-slate-500">Important vehicle documents are one click away.</p>
          </div>
          <Badge tone={documentLibrary.attention.length > 0 ? "yellow" : "green"}>{documentLibrary.total_current} document(s)</Badge>
        </div>
        <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-4">
          <InfoField label="Original title status">
            {originalTitleReceiptConfirmed
              ? `Physically received · v${originalTitleDocument?.version ?? 1}`
              : originalTitleDocument
                ? `Scan uploaded · v${originalTitleDocument.version ?? 1} · receipt pending`
                : "Not uploaded"}
          </InfoField>
          <InfoField label="Latest uploaded document">
            {documentLibrary.latest_document ? (
              <Link href={`?tab=documents#document-${documentLibrary.latest_document.id}`} className="font-semibold text-brand-700 hover:underline">
                {documentLibrary.latest_document.original_filename}
              </Link>
            ) : (
              "No documents yet"
            )}
          </InfoField>
          <InfoField label="Documents needing attention">
            {documentLibrary.attention.length > 0 ? documentLibrary.attention.join(" ") : "None"}
          </InfoField>
          <InfoField label="Physical title custody">
            {formatCustodyLocation(originalTitlePhysicalLocation, titleOpsBundle?.vehicle.physical_location_type, titleOpsBundle?.vehicle.physical_location_details)}
          </InfoField>
        </dl>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href={`?tab=documents#vehicle-document-library`} className="btn-secondary btn-sm">View All Documents</Link>
          {canUploadDocuments ? <Link href={`?tab=documents#original-title-upload`} className="btn-secondary btn-sm">Upload Document</Link> : null}
          {canUploadDocuments ? <Link href={`?tab=documents&upload=original_title#vehicle-document-library`} className="btn-primary btn-sm">Upload Original Title</Link> : null}
          {canEditTitleOps ? <Link href={`?tab=overview#title-location-resolver`} className="btn-secondary btn-sm">Update Physical Title Location</Link> : null}
        </div>
      </section>

      <section className="card p-4" data-title-summary="1">
        <h2 className="text-base font-bold tracking-tight text-slate-900">Current Title Summary</h2>
        {titleRecord && titleOpsBundle ? (
          <>
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3" data-title-summary-original-title="1">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Original Title</h3>
            <dl className="mt-2 grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-4">
              <InfoField label="Original title">{originalTitleStatusLabel}</InfoField>
              <InfoField label="Original title document">
                {originalTitleDocument ? (
                  <a href={`/api/attachments/${originalTitleDocument.id}/file`} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 hover:underline">
                    {originalTitleDocument.original_filename}
                  </a>
                ) : (
                  "Not uploaded"
                )}
              </InfoField>
              <InfoField label="Upload date">{originalTitleDocument ? formatDateTime(originalTitleDocument.created_at) : "—"}</InfoField>
              <InfoField label="Physical receipt date">
                {originalTitleReceiptConfirmed ? (originalTitleReceiptDate ? formatDate(originalTitleReceiptDate) : "Recorded") : "Pending"}
              </InfoField>
              <InfoField label="Recorded by">{originalTitleRecordedBy || "—"}</InfoField>
              <InfoField label="Physical title location">
                {originalTitlePhysicalLocation ? formatCustodyLocation(originalTitlePhysicalLocation, titleOpsBundle.vehicle.physical_location_type, titleOpsBundle.vehicle.physical_location_details) : "Not recorded"}
              </InfoField>
              <InfoField label="Custodian">{originalTitleCustodian || "Not recorded"}</InfoField>
              <InfoField label="Verification state">
                <Badge tone={originalTitleVerified ? "green" : "slate"}>{originalTitleVerified ? "Verified" : "Not verified"}</Badge>
                <span className="block text-[11px] text-slate-500">Physical location verification is separate from receipt.</span>
              </InfoField>
            </dl>
            {originalTitleReceiptConfirmed && titleLocationVerification !== "verified" ? (
              <p className="mt-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs font-medium text-amber-900" data-original-title-location-warning={titleLocationVerification}>
                {titleLocationVerification === "unknown"
                  ? "Physical title location is unknown. Record where the paper title is; the dealership is not assumed."
                  : titleLocationVerification === "verification_required"
                    ? "Physical title location requires verification. Confirm the paper title location and custodian."
                    : "Physical title location is recorded but not verified. Confirm the physical location to clear this warning."}
              </p>
            ) : null}
          </div>
          <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-4">
            <InfoField label="Processing status">
              <Badge tone={TITLE_PROCESSING_STATUSES.tone(titleOpsBundle.vehicle.processing_status)}>
                {friendlyProcessingLabel(titleOpsBundle.vehicle.processing_status)}
              </Badge>
            </InfoField>
            <InfoField label="Physical title location">
              {formatCustodyLocation(titleOpsBundle.vehicle.physical_location, titleOpsBundle.vehicle.physical_location_type, titleOpsBundle.vehicle.physical_location_details)}
              {formatCustodyDetails(titleOpsBundle.vehicle.physical_location_details) ? (
                <span className="block text-[11px] text-slate-500">{formatCustodyDetails(titleOpsBundle.vehicle.physical_location_details)}</span>
              ) : null}
            </InfoField>
            <InfoField label="Current custodian">
              {titleOpsBundle.vehicle.physical_custodian || "Not recorded"}
              {formatCustodyDetails(titleOpsBundle.vehicle.physical_custodian_details) ? (
                <span className="block text-[11px] text-slate-500">{formatCustodyDetails(titleOpsBundle.vehicle.physical_custodian_details)}</span>
              ) : null}
            </InfoField>
            <InfoField label="Verification">
              <span data-summary-verification-status={titleLocationVerification}>
                <Badge tone={titleLocationVerificationTone(titleLocationVerification)}>{TITLE_LOCATION_VERIFICATION_LABELS[titleLocationVerification]}</Badge>
              </span>
              {originalTitleVerified && titleOpsBundle.vehicle.physical_location_verified_at ? (
                <span className="block text-[11px] text-slate-500">
                  {formatDate(titleOpsBundle.vehicle.physical_location_verified_at)}
                  {titleOpsBundle.vehicle.physical_location_verified_by_name ? ` by ${titleOpsBundle.vehicle.physical_location_verified_by_name}` : ""}
                </span>
              ) : null}
              {!originalTitleVerified && titleOpsBundle.vehicle.physical_location_verification_notes ? (
                <span className="block text-[11px] text-slate-500">{titleOpsBundle.vehicle.physical_location_verification_notes}</span>
              ) : null}
            </InfoField>
            <InfoField label="Open exceptions">
              {titleOpsBundle.exceptions.filter((exception) => exception.status === "open").length > 0 ? (
                <Badge tone="red">{titleOpsBundle.exceptions.filter((exception) => exception.status === "open").length} open</Badge>
              ) : (
                "None"
              )}
            </InfoField>
            <InfoField label="Next required action">{nextRequiredAction}</InfoField>
            <InfoField label="Next follow-up">
              {titleOpsBundle.vehicle.follow_up_date ? formatDate(titleOpsBundle.vehicle.follow_up_date) : "—"}
            </InfoField>
            <InfoField label="Internal target date">
              {titleOpsBundle.vehicle.action_due_date ? formatDate(titleOpsBundle.vehicle.action_due_date) : "—"}
            </InfoField>
          </dl>
          <div className="mt-3">
            <TitleLocationResolver
              vehicleId={vehicle.id}
              transactionId={workspaceTransactions.find((item) => item.isLatest)?.id ?? null}
              currentLocation={titleOpsBundle.vehicle.physical_location}
              currentCustodian={titleOpsBundle.vehicle.physical_custodian}
              currentLocationType={titleOpsBundle.vehicle.physical_location_type}
              currentLocationDetails={titleOpsBundle.vehicle.physical_location_details}
              currentVerified={originalTitleVerified}
              originalTitleReceived={originalTitleReceiptConfirmed}
              currentVerificationAttachmentId={titleOpsBundle.vehicle.physical_location_verification_attachment_id ?? null}
              unresolvedException={openTitleLocationException ? { id: openTitleLocationException.id, description: openTitleLocationException.description } : null}
              canEdit={canEditTitleOps}
            />
          </div>
          <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
            <summary className="flex min-h-[40px] cursor-pointer items-center text-xs font-semibold text-slate-700">More title details</summary>
            <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-3 min-[380px]:grid-cols-2 lg:grid-cols-4">
              <InfoField label="Legacy title status">
                <Badge tone={TITLE_STATUSES.tone(titleRecord.title_status)}>{TITLE_STATUSES.label(titleRecord.title_status)}</Badge>
              </InfoField>
              <InfoField label="Title state">{stateLabel(titleRecord.title_state)}</InfoField>
              <InfoField label="Title number">{titleRecord.title_number || "—"}</InfoField>
              <InfoField label="Dealership">{vehicle.dealership_location || "Unassigned"}</InfoField>
            </dl>
          </details>
          </>
        ) : (
          <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
            No title record is linked to this vehicle. The vehicle record is still available.
          </p>
        )}
      </section>

      <section className="card p-4" data-active-transactions="1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold tracking-tight text-slate-900">Active Title Transactions</h2>
            <p className="mt-0.5 text-xs text-slate-500">One vehicle can have multiple legitimate title transactions. Each has its own ID.</p>
          </div>
          <Link href={`/vehicles/${vehicle.id}?tab=title-transactions#title-transaction-workspaces`} className="btn-secondary btn-sm">
            Open all {transactions.length}
          </Link>
        </div>
        {activeTransactions.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No title transactions recorded yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100">
            {[...activeTransactions].reverse().slice(0, 4).map((entry) => {
              const workspace = workspaceTransactions.find((item) => item.id === entry.id);
              return (
                <li key={entry.id}>
                  <Link
                    href={`/vehicles/${vehicle.id}?tab=title-transactions&tx=${entry.id}#title-transaction-workspaces`}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-lg px-1 py-2.5 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">
                        {TITLE_TRANSACTION_TYPES.label(entry.transaction_type)} · {formatDate(entry.transaction_date)}
                      </p>
                      <p className="mt-0.5 break-all font-mono text-[11px] text-slate-500">Transaction {entry.id.slice(0, 8)} · ID {entry.id}</p>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {workspace?.party || entry.party_name || "—"} · {workspace?.physicalLocation || entry.new_location || "—"} · Assigned {workspace?.assignedEmployee || "Unassigned"}
                      </p>
                    </div>
                    <Badge tone={workspace?.statusTone || "slate"}>{workspace?.displayStatus || workspace?.status || TITLE_TRANSACTION_TYPES.label(entry.transaction_type)}</Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );

  const titleTransactionsPanel = (
    <div className="space-y-4" data-vehicle-panel="title-transactions">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-base font-bold tracking-tight text-slate-900">Title Transactions</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Manage title processing, documents, submissions, and transaction status for this vehicle.
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 min-[420px]:flex-row sm:w-auto">
          <NewTitleTransactionForm {...newTransactionFormProps} disabled={!canEditTitleOps || !titleOpsBundle} dataAttr="panel" />
          <Link href={`/insurance?vehicleId=${vehicle.id}`} className="btn-secondary w-full min-[420px]:w-auto" data-new-total-loss>
            Total-Loss Claim
          </Link>
        </div>
      </div>
      <TransactionWorkspaceList
        vehicleId={vehicle.id}
        vehicleVin={vehicle.vin}
        transactions={workspaceTransactions}
        canEdit={canEditTitleOps}
        canViewEarnings={canSeeTitleCompensation}
        canGenerateForms={canUploadDocuments}
        initialTransactionId={pageParams.tx}
        defaultInsuranceCompany={null}
        employees={titleOpsBundle?.employees ?? []}
        dealNumber={titleRecord?.deal_number || vehicle.deal_number || null}
        submissions={(titleOpsBundle?.submissions ?? []) as Array<Record<string, unknown>>}
        vehicleDocuments={documentLibrary.documents}
        originalTitleReceipt={
          originalTitleDocument
            ? { attachmentId: originalTitleDocument.id, confirmed: originalTitleReceiptConfirmed, receiptDate: originalTitleReceiptDate }
            : null
        }
      />

      <details
        id="title-workflow-controls"
        open={pageParams.titleOps === "1" || pageParams.addTransaction === "1"}
        className="card scroll-mt-24 p-4 sm:p-5"
        data-title-workflow-controls
      >
        <summary className="cursor-pointer text-sm font-bold text-slate-900">Advanced title processing controls</summary>
        <p className="mt-1 text-xs text-slate-500">
          Guided workflow stages, document requirements, custody movements, BMV proof, exceptions and next-action override. Open this only when you need these controls.
        </p>
        <span id="title-management" className="scroll-mt-24" aria-hidden="true" />
        <div id="title-operations" className="mt-3 scroll-mt-24">
          {titleOpsBundle ? (
            <TitleOperationsPanel
              vehicleId={vehicle.id}
              initialBundle={titleOpsBundle}
              earnings={compensationRows}
              canEdit={canEditTitleOps}
              canViewCompensation={canSeeTitleCompensation}
              overviewExtra={
                titleRecord ? (
                  <div>
                    <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Title record details</h3>
                    <TitleManagementPanel
                      vehicleId={vehicle.id}
                      record={titleRecord}
                      titleStatus={vehicle.title_status ?? undefined}
                      locations={locations}
                      bmvLocations={bmvLocations}
                      dealershipLocation={vehicle.dealership_location}
                      latestBmvLocation={latestBmvLocation}
                      defaultActivityOpen={false}
                      canQuickUpdate={canEditTitleOps}
                    />
                  </div>
                ) : (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                    No title record is linked to this vehicle. The vehicle record is still available. Restore the title record or contact an administrator before recording title activity.
                  </p>
                )
              }
            />
          ) : (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
              Title transactions are unavailable until a title record exists for this vehicle.
            </p>
          )}
        </div>
      </details>
    </div>
  );

  const receiptFiles = (titleOpsBundle?.attachments ?? []).filter(
    (file) => file.category === "bmv_receipt" || /receipt|confirmation/i.test(file.original_filename),
  );
  const documentsPanel = (
    <div className="space-y-4" data-vehicle-panel="documents">
      <section id="bmv-documents" className="card scroll-mt-24 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">BMV Documents</h2>
            <p className="mt-1 text-xs text-slate-500">
              BMV workflows associated with this vehicle and VIN. Open a workflow to upload documents, add notes and track submission.
            </p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <SmartFormGenerator
              vehicleId={vehicle.id}
              triggerLabel="Generate Form"
              triggerClassName="btn-secondary w-full sm:w-auto"
              canGenerate={canUploadDocuments}
            />
            <Link href={`/bmv-documents/workflows/new?vehicleId=${vehicle.id}`} className="btn-primary w-full sm:w-auto">
              + Start BMV Workflow
            </Link>
          </div>
        </div>
        <BmvWorkflowSummaryList workflows={bmvWorkflows} emptyText="No BMV workflows are associated with this vehicle yet." />
      </section>

      <section id="vehicle-document-library" className="card scroll-mt-24 p-4 sm:p-5" data-documents-upload="1">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Vehicle Document Library</h2>
            <p className="mt-1 text-xs text-slate-500">
              One central library for every document stored for this vehicle, including title-transaction uploads and linked shared files. Files are stored once in private storage.
            </p>
          </div>
          <span className="text-xs text-slate-500">{documentLibrary.total_current} current document(s)</span>
        </div>
        <div className="mt-3">
          <VehicleDocumentLibrary
            vehicleId={vehicle.id}
            initialLibrary={documentLibrary}
            transactions={titleDocumentOptions}
            canEdit={canUploadDocuments}
            canDelete={canDeleteDocuments}
            initialUploadCategory={pageParams.upload === "original_title" ? "original_title" : undefined}
            originalTitleReceiptConfirmed={originalTitleReceiptConfirmed}
            canConfirmOriginalTitleReceipt={canEditTitleOps}
          />
        </div>
        {receiptFiles.length > 0 ? (
          <div className="mt-4 border-t border-slate-100 pt-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Submission receipts</h3>
            <ul className="mt-2 flex flex-wrap gap-2">
              {receiptFiles.map((file) => (
                <li key={file.id}>
                  <a
                    href={`/api/attachments/${file.id}/file`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-slate-100"
                  >
                    {file.original_filename}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    </div>
  );

  const activityPanel = (
    <div className="space-y-4" data-vehicle-panel="activity">
      <section className="card p-4 sm:p-5" data-vehicle-activity="1">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Activity</h2>
        <p className="mt-1 text-xs text-slate-500">
          Vehicle activity, title transaction activity, physical movements and handoffs, BMV events, notes and document uploads.
        </p>
        {recentActivity.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No activity recorded yet.</p>
        ) : (
          <ol className="mt-3 space-y-2 border-l-2 border-slate-200 pl-3" data-vehicle-activity-timeline>
            {recentActivity.map((item) => (
              <li key={item.id} className="relative text-xs">
                <span className="absolute -left-[17px] top-1.5 h-2 w-2 rounded-full bg-brand-500" aria-hidden="true" />
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={item.tone as "slate" | "blue" | "purple" | "red" | "yellow"}>{item.label}</Badge>
                  <span className="text-slate-500">{formatDateTime(item.occurredAt)}</span>
                </div>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-slate-700">{item.detail}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="card p-4 sm:p-5">
        <div id="title-history" className="scroll-mt-24">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Title History</h2>
              <p className="mt-1 text-sm text-slate-500">Permanent chronological record. Old transactions are never overwritten.</p>
            </div>
            <span className="text-xs text-slate-500">
              {transactions.length} record{transactions.length === 1 ? "" : "s"}
            </span>
          </div>
          <BulkActionBar />
          {transactions.length === 0 ? (
            <div className="mt-3 rounded-lg border border-dashed border-slate-200 p-6 text-sm text-slate-500">
              No title activity yet. Use Add Another Title Transaction above to add the first entry.
            </div>
          ) : (
            <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2" data-title-history-full>
              <summary className="cursor-pointer text-xs font-semibold text-slate-700">
                Show permanent title history records ({transactions.length})
              </summary>
              <p className="mt-1 text-[11px] text-slate-500">
                Complete record fields for every transaction. Use the transaction workspace for the normal working view.
              </p>
            <div className="mt-3 space-y-3">
              {transactions.map((entry) => {
                const party = entry.dealer_name || entry.customer_name || entry.party_name;
                const showParty =
                  Boolean(party) &&
                  !(entry.party_type === "agency" && entry.bmv_location_name && entry.party_name === entry.bmv_location_name);
                const bmvOffice = bmvSnapshotToLocation(entry);
                const bmvLabel = bmvOffice ? bmvLocationLabel(bmvOffice) : null;
                const bmvAddress = bmvOffice ? bmvLocationAddressLine(bmvOffice) : "";
                return (
                  <article key={entry.id} id={`tx-${entry.id}`} className="scroll-mt-24 rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-start gap-1">
                        <BulkSelectCheckbox
                          id={entry.id}
                          label={`${TITLE_TRANSACTION_TYPES.label(entry.transaction_type)} · ${formatDate(entry.transaction_date)}`}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={TITLE_TRANSACTION_TYPES.tone(entry.transaction_type)}>
                            {TITLE_TRANSACTION_TYPES.label(entry.transaction_type)}
                          </Badge>
                          {entry.title_transaction_type ? (
                            <Badge tone={TITLE_TRANSACTION_CATEGORIES.tone(entry.title_transaction_type)}>
                              {TITLE_TRANSACTION_CATEGORIES.label(entry.title_transaction_type)}
                            </Badge>
                          ) : null}
                          <span className="text-sm font-semibold text-slate-900">{formatDate(entry.transaction_date)}</span>
                          <span className="break-all font-mono text-[11px] text-slate-400">ID {entry.id}</span>
                        </div>
                      </div>
                      <span className="text-xs text-slate-400">
                        {entry.created_by_name ? `Recorded by ${entry.created_by_name}` : ""}
                      </span>
                    </div>

                    <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
                      {entry.new_holder ? (
                        <HistoryField label="Title holder">
                          {entry.previous_holder || "—"} → <span className="font-semibold">{entry.new_holder}</span>
                        </HistoryField>
                      ) : null}
                      {entry.new_location ? (
                        <HistoryField label="Title location">
                          {entry.previous_location || "—"} → <span className="font-semibold">{entry.new_location}</span>
                        </HistoryField>
                      ) : null}
                      {showParty ? (
                        <HistoryField label="Dealer / customer / agency">
                          {entry.customer_id && entry.party_type === "customer" ? (
                            <Link href={`/customers/${entry.customer_id}`} className="inline-flex min-h-[44px] items-center font-semibold text-brand-700">
                              {party}
                            </Link>
                          ) : (
                            party
                          )}
                          {entry.party_type ? ` (${entry.party_type})` : ""}
                        </HistoryField>
                      ) : null}
                      {bmvLabel ? (
                        <HistoryField label="BMV location">
                          <span className="block">{bmvLabel}</span>
                          {bmvAddress ? <span className="block text-xs text-slate-500">{bmvAddress}</span> : null}
                          {bmvOffice?.phone ? (
                            <span className="block text-xs text-slate-500">{bmvOffice.phone}</span>
                          ) : null}
                        </HistoryField>
                      ) : null}
                      {entry.received_from ? <HistoryField label="Received from">{entry.received_from}</HistoryField> : null}
                      {entry.given_by ? <HistoryField label="Submitted / given by">{entry.given_by}</HistoryField> : null}
                      {entry.received_by ? <HistoryField label="Received by">{entry.received_by}</HistoryField> : null}
                      {entry.receipt_number ? (
                        <HistoryField label="Receipt / confirmation number">{entry.receipt_number}</HistoryField>
                      ) : null}
                      {entry.submission_reference ? (
                        <HistoryField label="Submission reference">{entry.submission_reference}</HistoryField>
                      ) : null}
                      {entry.destination_state ? (
                        <HistoryField label="Destination state">{stateLabel(entry.destination_state)}</HistoryField>
                      ) : null}
                      {entry.tracking_number ? <HistoryField label="Tracking number">{entry.tracking_number}</HistoryField> : null}
                      {entry.submission_date ? (
                        <HistoryField label="Submission date">{formatDate(entry.submission_date)}</HistoryField>
                      ) : null}
                      {entry.return_date ? (
                        <HistoryField label="Return date">{formatDate(entry.return_date)}</HistoryField>
                      ) : null}
                      {entry.receipt_date ? (
                        <HistoryField label="Receipt date">{formatDate(entry.receipt_date)}</HistoryField>
                      ) : null}
                      {entry.attachments.length > 0 ? (
                        <div className="sm:col-span-2 lg:col-span-3">
                          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Attachments</dt>
                          <dd className="mt-1 flex flex-wrap gap-2">
                            {entry.attachments.map((attachment) => (
                              <a
                                key={attachment.id}
                                href={`/api/attachments/${attachment.id}/file`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-brand-700 hover:bg-slate-100"
                              >
                                {attachment.original_filename}
                              </a>
                            ))}
                          </dd>
                        </div>
                      ) : null}
                      {entry.notes ? (
                        <div className="sm:col-span-2 lg:col-span-3">
                          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Notes</dt>
                          <dd className="whitespace-pre-wrap text-slate-800">{entry.notes}</dd>
                        </div>
                      ) : null}
                    </dl>
                    <p className="mt-2">
                      <Link href={`/vehicles/${vehicle.id}?tab=title-transactions&tx=${entry.id}#title-transaction-workspaces`} className="text-xs font-semibold text-brand-700 hover:underline">
                        Open transaction workspace {entry.id.slice(0, 8)} →
                      </Link>
                    </p>
                  </article>
                );
              })}
            </div>
            </details>
          )}
        </div>
      </section>
    </div>
  );

  const expensesPanel = (
    <div data-vehicle-panel="expenses">
      <section id="expenses" className="card scroll-mt-24 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Expenses</h2>
            <p className="mt-1 text-xs text-slate-500">
              Expenses linked to this vehicle. These are the same records shown on the central Expenses page. Receipts are stored with the existing private document system.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-left sm:text-right">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Total vehicle expenses</p>
              <p className="text-lg font-bold text-slate-900">{formatMoney(totalExpenses)}</p>
            </div>
            <VehicleAddExpenseButton
              vehicle={{
                id: vehicle.id,
                vin: vehicle.vin,
                year: vehicle.year,
                make: vehicle.make,
                model: vehicle.model,
                customer_id: vehicle.customer_id,
                customer_name: vehicle.customer_name,
              }}
            />
          </div>
        </div>

        {expenses.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No expenses recorded for this vehicle yet.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {expenses.map((expense) => (
              <article key={expense.id} className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {formatDate(expense.expense_date)}
                      </span>
                      <Badge tone="slate">{EXPENSE_CATEGORIES.label(expense.category)}</Badge>
                      <span className="text-xs text-slate-500">{PAYMENT_METHODS.label(expense.payment_method)}</span>
                    </div>
                    <p className="mt-1 break-words text-sm font-medium text-slate-900">{expense.description}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      VIN {expense.vehicle_vin || expense.vin_text || vehicle.vin}
                      {expense.dealer_name ? ` · ${expense.dealer_name}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-base font-bold text-slate-900">{formatMoney(expense.amount)}</span>
                    <Link href={`/expenses/${expense.id}`} className="text-xs font-semibold text-brand-700 hover:text-brand-600">
                      Open expense
                    </Link>
                  </div>
                </div>
                {expense.notes ? (
                  <p className="mt-2 whitespace-pre-wrap rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    {expense.notes}
                  </p>
                ) : null}
                <div className="mt-3">
                  <ReceiptList receipts={attachmentsByExpense.get(expense.id) ?? []} />
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );

  const transfersPanel = (
    <div className="space-y-4" data-vehicle-panel="customer-transfers">
      <section id="customer-title-deadline" className="card scroll-mt-24 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customer Title Deadline &amp; Priority</h2>
            <p className="mt-1 text-xs text-slate-500">
              Same customer title transfer record used on the Customer Deadlines board. Customer target dates follow state temporary-tag rules and are separate from internal dealership targets and legal deadlines.
            </p>
          </div>
          <Link href={`/transfers/new?vehicleId=${vehicle.id}`} className="btn-secondary w-full sm:w-auto">
            New Customer Transfer
          </Link>
        </div>
        {titleDeadlines.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            No customer title deadlines recorded for this vehicle yet. Create or edit a customer title transfer to enter the purchase state, purchase date and temporary tag information.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {titleDeadlines.map((deadline) => (
              <article key={deadline.id} className={`rounded-xl border border-slate-200 border-l-4 p-3 sm:p-4 ${deadline.priorityMeta.borderClassName}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/transfers/${deadline.id}#deadline`} className="break-words text-sm font-bold text-slate-900 hover:text-brand-700">
                      {deadline.display_customer_name || deadline.customer_name || "Customer"}
                    </Link>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Deal {deadline.deal_number || "—"} · {deadline.purchase_state ? stateLabel(deadline.purchase_state) : "—"} ·{" "}
                      {TRANSFER_STATUSES.label(deadline.status)}
                    </p>
                  </div>
                  <DeadlinePriorityBadge priority={deadline.priority} size="md" />
                </div>
                <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 text-sm min-[420px]:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Customer target completion</dt>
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
                  {deadline.assigned_employee_name ? (
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Assigned employee</dt>
                      <dd className="mt-0.5 text-slate-800">{deadline.assigned_employee_name}</dd>
                    </div>
                  ) : null}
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

      <section id="customer-transfers" className="card scroll-mt-24 overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Customer Title Transfers</h2>
            <p className="mt-1 text-xs text-slate-500">Related customer title transfers, transfer status and customer deadlines.</p>
          </div>
          <Link
            href={`/transfers/new?vehicleId=${vehicle.id}`}
            className="inline-flex min-h-[44px] shrink-0 items-center text-xs font-semibold text-brand-700 hover:text-brand-600"
          >
            New transfer
          </Link>
        </div>
        {transfers.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No customer title transfers for this vehicle.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {transfers.map((transfer) => (
              <li key={transfer.id}>
                <Link
                  href={`/transfers/${transfer.id}`}
                  className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50"
                >
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      {transfer.customer_name || "Customer"} · {transfer.current_title_state || "—"} →{" "}
                      {transfer.destination_title_state || "—"}
                    </p>
                    <p className="text-xs text-slate-500">Requested {formatDate(transfer.date_requested)}</p>
                  </div>
                  <Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>
                    {TRANSFER_STATUSES.label(transfer.status)}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );

  return (
    <BulkSelectionProvider
      recordType="title_activity"
      items={transactionItems}
      canArchive={canArchiveActivities}
      canDeletePermanent={canDeletePermanent}
    >
      <div className="mx-auto min-w-0 max-w-6xl">
        <Link href={archived ? "/vehicles/archived" : "/vehicles"} className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
          ← {archived ? "Back to Archived Vehicles" : "Back to Vehicles & Titles"}
        </Link>

        {archived ? (
          <div role="status" className="mt-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950" data-archived-vehicle-banner>
            <p className="font-semibold">Archived vehicle</p>
            <p className="mt-0.5 text-xs">
              Archived {vehicle.deleted_at ? formatDateTime(vehicle.deleted_at) : ""}
              {vehicle.deleted_by_name ? ` by ${vehicle.deleted_by_name}` : ""}
              {vehicle.archive_reason ? ` · ${vehicle.archive_reason}` : ""}. Historical records are preserved and this record is read-only until restored.
              {vehicle.merged_into_vehicle_id ? (<> · Archived by a merge into {vehicle.merged_into_vehicle_id}.</>) : null}
            </p>
          </div>
        ) : null}

        <section className="card mt-2 p-4" data-vehicle-header="1" aria-label="Vehicle summary">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Vehicle workspace</p>
              <h1 className="page-title break-words text-xl sm:text-2xl">
                {vehicle.year} {vehicle.make} {vehicle.model}
                {vehicle.trim ? <span className="font-semibold text-slate-600"> {vehicle.trim}</span> : null}
              </h1>
              <p className="mt-1 break-all font-mono text-xs text-slate-600 sm:text-sm">VIN {vehicle.vin}</p>
            </div>
            <div className="flex w-full flex-col gap-2 lg:w-auto lg:items-end">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={VEHICLE_STATUSES.tone(vehicle.status)}>{VEHICLE_STATUSES.label(vehicle.status)}</Badge>
                {titleRecord ? (
                  <Badge tone={titleOpsBundle ? TITLE_PROCESSING_STATUSES.tone(titleOpsBundle.vehicle.processing_status) : TITLE_STATUSES.tone(titleRecord.title_status)}>
                    Title: {activeTitleStatus}
                  </Badge>
                ) : (
                  <Badge tone="slate">No title record</Badge>
                )}
              </div>
              <div className="flex w-full flex-col gap-2 min-[420px]:flex-row min-[420px]:flex-wrap lg:justify-end">
                {!archived ? (
                  <SmartFormGenerator
                    vehicleId={vehicle.id}
                    triggerLabel="Generate Form"
                    triggerClassName="btn-secondary w-full min-[420px]:w-auto"
                    canGenerate={canUploadDocuments}
                  />
                ) : null}
                {!archived ? <NewTitleTransactionForm {...newTransactionFormProps} disabled={!canEditTitleOps || !titleOpsBundle} dataAttr="header" /> : null}
                {canEditVehicle ? <VehicleEditButton vehicle={vehicle} locations={locations} /> : null}
                <VehicleManagementMenu
                  vehicleId={vehicle.id}
                  vehicleLabel={`${vehicle.year} ${vehicle.make} ${vehicle.model}${vehicle.trim ? ` ${vehicle.trim}` : ""}`}
                  vin={vehicle.vin}
                  dealership={vehicle.dealership_location}
                  customerName={vehicle.customer_name}
                  archived={archived}
                  archivedAt={vehicle.deleted_at}
                  archivedByName={vehicle.deleted_by_name}
                  archiveReason={vehicle.archive_reason}
                  mergedIntoId={vehicle.merged_into_vehicle_id}
                  mergedIntoLabel={vehicle.merged_into_vehicle_id}
                  duplicateExceptionReason={vehicle.duplicate_exception_reason}
                  counts={{
                    titleTransactions: lifecycle.counts.titleTransactions,
                    documents: lifecycle.counts.documents,
                    expenses: lifecycle.counts.expenses,
                  }}
                  related={lifecycle.related}
                  totalRelated={lifecycle.totalRelated}
                  permissions={{
                    canArchive: canArchiveVehicleRecord(user.role) && accessHas(access, "vehicles:edit"),
                    canRestore: canRestoreVehicleRecord(user.role) && accessHas(access, "vehicles:edit"),
                    canMerge: canMergeVehicleRecords(user.role) && accessHas(access, "vehicles:edit"),
                    canPermanentDelete: canPermanentlyDeleteVehicleRecord(user.role),
                    canReviewMergeHistory: canReviewVehicleMergeHistory(user.role),
                    canPrintDealJacket: accessHas(access, "vehicles:view") && !archived,
                  }}
                />
              </div>
            </div>
          </div>

          <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2.5 border-t border-slate-100 pt-3 min-[380px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
            <HeaderField label="Dealership">{vehicle.dealership_location || "Unassigned"}</HeaderField>
            <HeaderField label="Current customer">
              {vehicle.customer_id && vehicle.customer_name ? (
                <Link href={`/customers/${vehicle.customer_id}`} className="font-semibold text-brand-700 hover:underline">
                  {vehicle.customer_name}
                </Link>
              ) : (
                vehicle.customer_name || "—"
              )}
            </HeaderField>
            <HeaderField label="Vehicle location">{vehicle.vehicle_location || "Not recorded"}</HeaderField>
            <HeaderField label="Title location">{titleLocation}</HeaderField>
            <HeaderField label="Assigned processor">{assignedProcessor}</HeaderField>
            <HeaderField label="Next required action">
              <span className="font-semibold text-amber-900">{nextRequiredAction}</span>
            </HeaderField>
          </dl>
        </section>

        <VehicleWorkspaceTabs
          initialTab={initialTab}
          panels={{
            overview: overviewPanel,
            "title-transactions": titleTransactionsPanel,
            documents: documentsPanel,
            activity: activityPanel,
            expenses: expensesPanel,
            "customer-transfers": transfersPanel,
          }}
        />
      </div>
    </BulkSelectionProvider>
  );
}
