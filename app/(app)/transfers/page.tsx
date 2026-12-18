import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { DeadlinePriorityBadge } from "@/components/DeadlinePriorityBadge";
import { BulkActionBar, BulkSelectCell, BulkSelectCheckbox, BulkSelectHeader, BulkSelectionProvider } from "@/components/BulkSelection";
import { PlusIcon, SearchIcon } from "@/components/Icons";
import { RecordLocationFilter } from "@/components/RecordLocationFilter";
import { requirePagePermission } from "@/lib/auth";
import { accessHas, canViewTitleCompensation, loadAccessContext } from "@/lib/access";
import { TitleWorkspaceNav } from "@/components/TitleWorkspaceNav";
import { canBulkArchive, canBulkPermanentDelete } from "@/lib/bulk-action-types";
import { TRANSFER_STATUSES } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import { formatDaysRemaining } from "@/lib/title-deadline-calc";
import { resolveLocationFilter } from "@/lib/location-filter";
import { listTransfers } from "@/lib/transfers";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customer Title Transfers" };

type SearchParams = Promise<{ status?: string; outstanding?: string; search?: string; locations?: string | string[] }>;

export default async function TransfersPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePagePermission("transfers:view");
  const access = await loadAccessContext(user);
  const params = await searchParams;
  const outstanding = params.outstanding === "1";
  const location = await resolveLocationFilter(params.locations);
  const transfers = await listTransfers({
    status: params.status ?? "",
    outstanding,
    search: params.search ?? "",
    locationScope: location.scope,
  });
  const outstandingCount = transfers.filter((transfer) => transfer.status !== "completed").length;
  const canArchive = canBulkArchive(user.role, "transfer");
  const canDeletePermanent = canBulkPermanentDelete(user.role);
  const bulkItems = transfers.map((transfer) => ({
    id: transfer.id,
    label: transfer.customer_name || transfer.linked_customer_name || "Customer title transfer",
    detail: [transfer.vin, TRANSFER_STATUSES.label(transfer.status)].filter(Boolean).join(" · "),
  }));

  return (
    <BulkSelectionProvider
      recordType="transfer"
      items={bulkItems}
      canArchive={canArchive}
      canDeletePermanent={canDeletePermanent}
    >
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Customer Title Transfers</h1>
          <p className="mt-1 text-sm text-slate-500">
            Track titles that need to be switched or transferred to customers. Showing {location.label}.
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 min-[420px]:flex-row sm:w-auto">
          <Link href="/transfers/new" className="btn-primary w-full sm:w-auto">
            <PlusIcon className="h-4 w-4" /> New Transfer
          </Link>
          <Link href="/title-deadlines" className="btn-secondary w-full sm:w-auto">
            Customer Title Deadlines
          </Link>
        </div>
      </div>

      <TitleWorkspaceNav
        active="transfers"
        canViewTransfers={accessHas(access, "transfers:view")}
        canEditTitles={accessHas(access, "titles:edit")}
        canEditBmv={accessHas(access, "bmv:edit")}
        canViewTitleCompensation={canViewTitleCompensation(access)}
      />

      <form method="get" className="card mt-5 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative lg:col-span-2">
          <label htmlFor="search" className="label">Search</label>
          <SearchIcon className="pointer-events-none absolute left-3 top-[38px] h-4 w-4 text-slate-400" />
          <input
            id="search"
            name="search"
            defaultValue={params.search ?? ""}
            className="input pl-9"
            placeholder="Customer, VIN, deal, BMV receipt…"
          />
        </div>
        <div>
          <label htmlFor="status" className="label">Status</label>
          <select id="status" name="status" defaultValue={params.status ?? ""} className="input">
            <option value="">All statuses</option>
            {TRANSFER_STATUSES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end">
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              name="outstanding"
              value="1"
              defaultChecked={outstanding}
              className="h-5 w-5 rounded border-slate-300"
            />
            Outstanding only
          </label>
        </div>
        <RecordLocationFilter
          locations={location.locations}
          selected={location.pageTokens}
          clearHref="/transfers"
          idPrefix="transfers-location"
        />
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-2">
          <button type="submit" className="btn-primary flex-1 sm:flex-none">
            Filter
          </button>
          <Link href="/transfers" className="btn-secondary flex-1 sm:flex-none">
            Clear filters
          </Link>
        </div>
      </form>

      <div className="mt-4 flex flex-col gap-1 text-sm text-slate-600 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
        <span>
          {transfers.length} transfer{transfers.length === 1 ? "" : "s"} match {location.label}
          {outstanding ? " (outstanding)" : ""}
        </span>
        {!outstanding ? <span className="text-slate-500">{outstandingCount} outstanding in this list</span> : null}
      </div>

      <BulkActionBar />

      <div className="mt-3 space-y-3 lg:hidden">
        {transfers.length === 0 ? (
          <div className="card p-6 text-center text-sm text-slate-500">
            No customer title transfers match these filters.
          </div>
        ) : (
          transfers.map((transfer) => (
            <article key={transfer.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-1">
                  <BulkSelectCheckbox
                    id={transfer.id}
                    label={transfer.customer_name || transfer.linked_customer_name || "Customer title transfer"}
                  />
                  <div className="min-w-0">
                  <Link
                    href={`/transfers/${transfer.id}`}
                    className="inline-flex min-h-[44px] items-center text-base font-bold leading-snug text-slate-900 hover:text-brand-700"
                  >
                    {transfer.customer_name || transfer.linked_customer_name || "—"}
                  </Link>
                  {transfer.customer_phone ? <p className="mt-0.5 text-xs text-slate-500">{transfer.customer_phone}</p> : null}
                  </div>
                </div>
                <Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>{TRANSFER_STATUSES.label(transfer.status)}</Badge>
              </div>
              {transfer.deadline ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2">
                  <DeadlinePriorityBadge priority={transfer.deadline.priority} size="sm" />
                  <span className="text-xs font-medium text-slate-600">
                    Target {transfer.deadline.target_completion_date ? formatDate(transfer.deadline.target_completion_date) : "Missing Tag Expiration"}
                    {" · "}{formatDaysRemaining(transfer.deadline.daysRemaining)}
                  </span>
                </div>
              ) : null}
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <Link href={`/vehicles/${transfer.vehicle_id}`} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-slate-900 hover:text-brand-700">
                  {transfer.vehicle_label}
                </Link>
                <p className="mt-0.5 break-all font-mono text-xs text-slate-500">{transfer.vin}</p>
                <p className="mt-1 text-xs text-slate-500">Dealership: {transfer.dealership_location || "Unassigned"}</p>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Deal</dt>
                  <dd className="mt-0.5 break-words text-slate-700">{transfer.deal_number || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title state</dt>
                  <dd className="mt-0.5 break-words text-slate-700">
                    {transfer.current_title_state || "—"} → {transfer.destination_title_state || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Requested</dt>
                  <dd className="mt-0.5 text-slate-700">{formatDate(transfer.date_requested)}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Submitted</dt>
                  <dd className="mt-0.5 text-slate-700">{formatDate(transfer.date_submitted)}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Completed</dt>
                  <dd className="mt-0.5 text-slate-700">{formatDate(transfer.date_completed)}</dd>
                </div>
              </dl>
              <Link href={`/transfers/${transfer.id}`} className="btn-secondary mt-3 w-full">
                Open transfer
              </Link>
            </article>
          ))
        )}
      </div>

      <div className="card mt-4 hidden overflow-hidden lg:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <BulkSelectHeader />
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Vehicle / VIN</th>
                <th className="px-4 py-3 font-semibold">Deal</th>
                <th className="px-4 py-3 font-semibold">Title state</th>
                <th className="px-4 py-3 font-semibold">Requested</th>
                <th className="px-4 py-3 font-semibold">Submitted</th>
                <th className="px-4 py-3 font-semibold">Completed</th>
                <th className="px-4 py-3 font-semibold">Title deadline</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transfers.length === 0 ? (
                <tr>
                  <td colSpan={canArchive ? 10 : 9} className="px-4 py-10 text-center text-slate-500">
                    No customer title transfers match these filters.
                  </td>
                </tr>
              ) : (
                transfers.map((transfer) => (
                  <tr key={transfer.id} className="hover:bg-slate-50/70">
                    <BulkSelectCell
                      id={transfer.id}
                      label={transfer.customer_name || transfer.linked_customer_name || "Customer title transfer"}
                    />
                    <td className="px-4 py-3">
                      <Link href={`/transfers/${transfer.id}`} className="font-semibold text-slate-900 hover:text-brand-700">
                        {transfer.customer_name || transfer.linked_customer_name || "—"}
                      </Link>
                      <p className="text-xs text-slate-500">{transfer.customer_phone || ""}</p>
                    </td>
                    <td className="px-4 py-3">
                      <Link href={`/vehicles/${transfer.vehicle_id}`} className="text-slate-700 hover:text-brand-700">
                        {transfer.vehicle_label}
                      </Link>
                      <p className="font-mono text-xs text-slate-500">{transfer.vin}</p>
                      <p className="text-xs text-slate-500">Dealership: {transfer.dealership_location || "Unassigned"}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{transfer.deal_number || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {transfer.current_title_state || "—"} → {transfer.destination_title_state || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(transfer.date_requested)}</td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(transfer.date_submitted)}</td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(transfer.date_completed)}</td>
                    <td className="px-4 py-3">
                      {transfer.deadline ? (
                        <div className="space-y-1">
                          <DeadlinePriorityBadge priority={transfer.deadline.priority} size="sm" />
                          <p className="text-xs text-slate-600">
                            {transfer.deadline.target_completion_date
                              ? formatDate(transfer.deadline.target_completion_date)
                              : "Missing Tag Expiration"}
                          </p>
                          <p className="text-[11px] text-slate-500">{formatDaysRemaining(transfer.deadline.daysRemaining)}</p>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Add deadline details</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>{TRANSFER_STATUSES.label(transfer.status)}</Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
    </BulkSelectionProvider>
  );
}
