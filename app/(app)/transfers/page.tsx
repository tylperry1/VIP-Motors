import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { PlusIcon, SearchIcon } from "@/components/Icons";
import { requirePageUser } from "@/lib/auth";
import { TRANSFER_STATUSES } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import { listTransfers } from "@/lib/transfers";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customer Title Transfers" };

type SearchParams = Promise<{ status?: string; outstanding?: string; search?: string }>;

export default async function TransfersPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageUser();
  const params = await searchParams;
  const outstanding = params.outstanding === "1";
  const transfers = await listTransfers({
    status: params.status ?? "",
    outstanding,
    search: params.search ?? "",
  });
  const outstandingCount = transfers.filter((transfer) => transfer.status !== "completed").length;

  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Customer Title Transfers</h1>
          <p className="mt-1 text-sm text-slate-500">
            Track titles that need to be switched or transferred to customers.
          </p>
        </div>
        <Link href="/transfers/new" className="btn-primary self-start">
          <PlusIcon className="h-4 w-4" /> New Transfer
        </Link>
      </div>

      <form method="get" className="card mt-5 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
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
          <label className="flex items-center gap-2 pb-2.5 text-sm text-slate-700">
            <input
              type="checkbox"
              name="outstanding"
              value="1"
              defaultChecked={outstanding}
              className="h-4 w-4 rounded border-slate-300"
            />
            Outstanding only
          </label>
        </div>
        <div className="flex items-end gap-2">
          <button type="submit" className="btn-primary">Filter</button>
          <Link href="/transfers" className="btn-secondary">Clear</Link>
        </div>
      </form>

      <div className="card mt-5 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 text-sm">
          <span className="text-slate-600">
            {transfers.length} transfer{transfers.length === 1 ? "" : "s"}
            {outstanding ? " (outstanding)" : ""}
          </span>
          {!outstanding ? <span className="text-slate-500">{outstandingCount} outstanding in this list</span> : null}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Vehicle / VIN</th>
                <th className="px-4 py-3 font-semibold">Deal</th>
                <th className="px-4 py-3 font-semibold">Title state</th>
                <th className="px-4 py-3 font-semibold">Requested</th>
                <th className="px-4 py-3 font-semibold">Submitted</th>
                <th className="px-4 py-3 font-semibold">Completed</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transfers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    No customer title transfers match these filters.
                  </td>
                </tr>
              ) : (
                transfers.map((transfer) => (
                  <tr key={transfer.id} className="hover:bg-slate-50/70">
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
                    </td>
                    <td className="px-4 py-3 text-slate-600">{transfer.deal_number || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {transfer.current_title_state || "—"} → {transfer.destination_title_state || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(transfer.date_requested)}</td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(transfer.date_submitted)}</td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(transfer.date_completed)}</td>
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
  );
}
