"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon, FileIcon, PlusIcon, UploadIcon } from "./Icons";
import { Badge } from "./Badge";
import { AttachmentManager } from "./AttachmentManager";
import type { ChargeOff } from "@/lib/charge-offs";
import { CHARGE_OFF_STATUSES, EXPENSE_CATEGORIES, PAYMENT_METHODS, TRANSFER_STATUSES, VEHICLE_STATUSES } from "@/lib/constants";
import { fileKind, formatBytes, formatDate, formatMoney } from "@/lib/format";

type AttachmentItem = {
  id: string;
  original_filename: string;
  category: string;
  mime_type: string;
  file_size: number;
  created_at: string;
  uploaded_by_name?: string | null;
};

export type CustomerAccountProps = {
  customer: {
    id: string;
    name: string;
    customer_number: string;
    archived_at: string | null;
    dealership_location: string | null;
  };
  vehicles: Array<{ id: string; label: string; vin: string; deal_number: string | null }>;
  dealNumbers: Array<{ id: string; deal_number: string; deal_date: string | null; vin: string | null; vehicle_id: string | null; dealership_location: string | null }>;
  transfers: Array<{
    id: string;
    vehicle_label: string;
    vin: string;
    deal_number: string | null;
    status: string;
    date_requested: string;
    amount_due: string | number | null;
    amount_received: string | number | null;
    payment_status: string | null;
  }>;
  chargeOffs: ChargeOff[];
  attachmentsByChargeOff: Record<string, AttachmentItem[]>;
  employees: Array<{ id: string; name: string }>;
  locations: Array<{ id: string; name: string }>;
  bmvLocations: Array<{ id: string; name: string; state: string | null }>;
  permissions: {
    canEdit: boolean;
    canTitleEdit: boolean;
    canApprove: boolean;
    canUploadDocuments: boolean;
    canViewFinancials: boolean;
  };
};

type ActionKind = "request_review" | "assign" | "referral" | "recovery" | "complete" | "note";

function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function moneyValue(value: string | number | null | undefined): number {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num : 0;
}

export function CustomerAccountWorkspace({
  customer,
  vehicles,
  dealNumbers,
  transfers,
  chargeOffs,
  attachmentsByChargeOff,
  employees,
  locations,
  bmvLocations,
  permissions,
}: CustomerAccountProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [vehicleId, setVehicleId] = useState(vehicles[0]?.id ?? "");
  const [dealId, setDealId] = useState("");
  const [accountReference, setAccountReference] = useState("");
  const [chargeOffDate, setChargeOffDate] = useState(todayIso());
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [requestReview, setRequestReview] = useState(true);
  const [assignedEmployeeId, setAssignedEmployeeId] = useState(employees[0]?.id ?? "");
  const [documents, setDocuments] = useState<File[]>([]);

  const [activeAction, setActiveAction] = useState<{ id: string; kind: ActionKind } | null>(null);
  const [actionAssignee, setActionAssignee] = useState(employees[0]?.id ?? "");
  const [referralReference, setReferralReference] = useState("");
  const [referralNotes, setReferralNotes] = useState("");
  const [recoveryDate, setRecoveryDate] = useState(todayIso());
  const [recoveryTitleWork, setRecoveryTitleWork] = useState(true);
  const [recoveryStatus, setRecoveryStatus] = useState("");
  const [recoveryLocation, setRecoveryLocation] = useState("");
  const [recoveryBmvLocationId, setRecoveryBmvLocationId] = useState(bmvLocations[0]?.id ?? "");
  const [recoveryNotes, setRecoveryNotes] = useState("");
  const [actionNote, setActionNote] = useState("");

  const openChargeOffs = useMemo(() => chargeOffs.filter((item) => item.status !== "title_processing_completed"), [chargeOffs]);
  const titleFeeBalance = useMemo(
    () => transfers.reduce((sum, item) => sum + Math.max(0, moneyValue(item.amount_due) - moneyValue(item.amount_received)), 0),
    [transfers],
  );
  const chargeOffTotal = useMemo(() => chargeOffs.reduce((sum, item) => sum + item.amount, 0), [chargeOffs]);
  const accountStatus = customer.archived_at
    ? "Archived"
    : openChargeOffs.some((item) => ["repossession_review_required", "repossession_approved", "repossession_referral_submitted"].includes(item.status))
      ? "Repossession workflow active"
      : openChargeOffs.length > 0
        ? "Charge-off recorded"
        : "Current";
  const filteredDeals = useMemo(
    () => dealNumbers.filter((deal) => !vehicleId || !deal.vehicle_id || deal.vehicle_id === vehicleId),
    [dealNumbers, vehicleId],
  );

  function openAction(id: string, kind: ActionKind, chargeOff?: ChargeOff) {
    setError(null);
    setNotice(null);
    setActiveAction({ id, kind });
    setActionAssignee(chargeOff?.assigned_employee_id ?? employees[0]?.id ?? "");
    setReferralReference("");
    setReferralNotes("");
    setRecoveryDate(todayIso());
    setRecoveryTitleWork(true);
    setRecoveryStatus("");
    setRecoveryLocation("");
    setRecoveryNotes("");
    setActionNote("");
  }

  async function patchChargeOff(id: string, payload: Record<string, unknown>, successMessage: string) {
    setBusy(`${id}:${String(payload.action)}`);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/charge-offs/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to update the charge-off.");
        return;
      }
      setNotice(successMessage);
      setActiveAction(null);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function createChargeOff(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("create");
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/charge-offs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_id: customer.id,
          vehicle_id: vehicleId,
          deal_id: dealId || null,
          account_reference: accountReference || null,
          charge_off_date: chargeOffDate,
          amount,
          reason,
          notes: notes || null,
          request_repossession_review: requestReview,
          assigned_employee_id: requestReview ? assignedEmployeeId || null : null,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { charge_off?: { id: string; charge_off_number: string }; error?: string; fields?: Record<string, string> };
      if (!response.ok || !data.charge_off) {
        const fieldText = data.fields ? ` ${Object.values(data.fields).join(" ")}` : "";
        setError((data.error ?? "Unable to record the charge-off.") + fieldText);
        return;
      }
      const failed: string[] = [];
      for (const file of documents) {
        const form = new FormData();
        form.set("entityType", "charge_off");
        form.set("entityId", data.charge_off.id);
        form.set("category", "other");
        form.set("documentType", "charge_off_document");
        form.set("file", file);
        try {
          const upload = await fetch("/api/attachments", { method: "POST", body: form });
          const uploadData = (await upload.json().catch(() => ({}))) as { error?: string };
          if (!upload.ok) failed.push(`${file.name}: ${uploadData.error ?? "Upload failed."}`);
        } catch {
          failed.push(`${file.name}: Network error.`);
        }
      }
      setNotice(`Charge-off ${data.charge_off.charge_off_number} recorded.`);
      if (failed.length > 0) {
        setError(`Charge-off saved, but these documents were not uploaded: ${failed.join(" | ")}. Add them on the charge-off card.`);
      }
      setShowForm(false);
      setAmount("");
      setReason("");
      setNotes("");
      setAccountReference("");
      setDealId("");
      setDocuments([]);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  function submitAction(chargeOff: ChargeOff) {
    if (!activeAction) return;
    if (activeAction.kind === "request_review") {
      void patchChargeOff(chargeOff.id, { action: "request_repossession_review", assigned_employee_id: actionAssignee || null }, `Repossession review task created for ${chargeOff.charge_off_number}.`);
    } else if (activeAction.kind === "assign") {
      void patchChargeOff(chargeOff.id, { action: "assign", assigned_employee_id: actionAssignee || null }, `Task reassigned for ${chargeOff.charge_off_number}.`);
    } else if (activeAction.kind === "referral") {
      void patchChargeOff(chargeOff.id, { action: "submit_referral", referral_reference: referralReference || null, referral_notes: referralNotes || null }, `Repossession referral recorded for ${chargeOff.charge_off_number}.`);
    } else if (activeAction.kind === "recovery") {
      void patchChargeOff(
        chargeOff.id,
        {
          action: "record_recovery",
          recovery_date: recoveryDate,
          title_work_required: recoveryTitleWork,
          vehicle_status: recoveryStatus || null,
          vehicle_location: recoveryLocation || null,
          bmv_location_id: recoveryTitleWork ? recoveryBmvLocationId || null : null,
          recovery_notes: recoveryNotes || null,
        },
        `Vehicle recovery recorded for ${chargeOff.charge_off_number}.`,
      );
    } else if (activeAction.kind === "complete") {
      void patchChargeOff(chargeOff.id, { action: "complete_title_processing", note: actionNote || null }, `Title processing completed for ${chargeOff.charge_off_number}.`);
    } else if (activeAction.kind === "note") {
      void patchChargeOff(chargeOff.id, { action: "update_task_note", note: actionNote || null }, "Task note added.");
    }
  }

  return (
    <section className="mt-5 space-y-5" aria-label="Customer account" data-customer-account-workspace>
      {notice ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <CheckCircleIcon className="h-4 w-4 shrink-0" /> {notice}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-3.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Account / customer</p>
          <p className="mt-1 break-words text-sm font-bold text-slate-900">{customer.name || customer.customer_number}</p>
          <p className="text-xs text-slate-500">{customer.customer_number}</p>
        </div>
        <div className="card p-3.5" data-account-status>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Account status</p>
          <p className="mt-1 text-sm font-bold text-slate-900">{accountStatus}</p>
          <p className="text-xs text-slate-500">{customer.dealership_location || "No primary dealership"}</p>
        </div>
        <div className="card p-3.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title fee balance</p>
          <p className="mt-1 text-sm font-bold text-slate-900">{permissions.canViewFinancials ? formatMoney(titleFeeBalance) : "Restricted"}</p>
          <p className="text-xs text-slate-500">{transfers.length} title transfer{transfers.length === 1 ? "" : "s"}</p>
        </div>
        <div className="card p-3.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Charge-offs</p>
          <p className="mt-1 text-sm font-bold text-slate-900">{chargeOffs.length}</p>
          <p className="text-xs text-slate-500">{permissions.canViewFinancials ? `${formatMoney(chargeOffTotal)} total` : "Financial amount restricted"}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="card p-4 sm:p-5" aria-label="Account references">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Account References</h2>
            <div className="flex flex-wrap gap-2 text-xs">
              <Link href={`/customers/${customer.id}?tab=deals`} className="font-semibold text-brand-700">Deal Numbers</Link>
              <Link href={`/customers/${customer.id}?tab=documents`} className="font-semibold text-brand-700">Documents</Link>
              <Link href={`/customers/${customer.id}?tab=notes`} className="font-semibold text-brand-700">Notes</Link>
              <Link href={`/customers/${customer.id}?tab=expenses`} className="font-semibold text-brand-700">Expenses</Link>
            </div>
          </div>
          <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Vehicles</h3>
          {vehicles.length === 0 ? (
            <p className="mt-1 text-sm text-slate-500">No vehicles are associated with this customer.</p>
          ) : (
            <ul className="mt-1 divide-y divide-slate-100">
              {vehicles.map((vehicle) => (
                <li key={vehicle.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div className="min-w-0">
                    <Link href={`/vehicles/${vehicle.id}`} className="font-semibold text-brand-700 hover:text-brand-600">{vehicle.label}</Link>
                    <p className="break-all font-mono text-xs text-slate-500">{vehicle.vin}{vehicle.deal_number ? ` · Deal ${vehicle.deal_number}` : ""}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Deal numbers</h3>
          {dealNumbers.length === 0 ? (
            <p className="mt-1 text-sm text-slate-500">No deal numbers recorded.</p>
          ) : (
            <ul className="mt-1 divide-y divide-slate-100">
              {dealNumbers.slice(0, 8).map((deal) => (
                <li key={deal.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="font-semibold text-slate-900">{deal.deal_number}</span>
                  <span className="text-xs text-slate-500">{deal.vin || deal.vehicle_id ? `${deal.vin || "Linked vehicle"} · ${deal.dealership_location || "—"}` : deal.dealership_location || "—"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-4 sm:p-5" aria-label="Payment history">
          <h2 className="text-base font-bold text-slate-900">Payment History</h2>
          <p className="mt-1 text-xs text-slate-500">Title fee amounts recorded on existing customer title transfers. Customer expenses stay in the Expenses tab.</p>
          {transfers.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No customer title payment records yet.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[460px] text-left text-sm" data-account-payment-table>
                <thead>
                  <tr className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                    <th className="px-2 py-2">Vehicle / Deal</th>
                    <th className="px-2 py-2">Status</th>
                    {permissions.canViewFinancials ? <th className="px-2 py-2 text-right">Due</th> : null}
                    {permissions.canViewFinancials ? <th className="px-2 py-2 text-right">Received</th> : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {transfers.slice(0, 10).map((transfer) => (
                    <tr key={transfer.id}>
                      <td className="px-2 py-2">
                        <Link href={`/transfers/${transfer.id}`} className="font-semibold text-brand-700">{transfer.vehicle_label || "Vehicle"}</Link>
                        <p className="text-[11px] text-slate-500">{transfer.deal_number || "No deal"} · {formatDate(transfer.date_requested)}</p>
                      </td>
                      <td className="px-2 py-2"><Badge tone={TRANSFER_STATUSES.tone(transfer.status)}>{TRANSFER_STATUSES.label(transfer.status)}</Badge></td>
                      {permissions.canViewFinancials ? <td className="px-2 py-2 text-right">{formatMoney(moneyValue(transfer.amount_due))}</td> : null}
                      {permissions.canViewFinancials ? <td className="px-2 py-2 text-right">{formatMoney(moneyValue(transfer.amount_received))}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <section className="card p-4 sm:p-5" aria-label="Charge-offs" id="charge-offs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Charge-offs &amp; Repossession Workflow</h2>
            <p className="mt-1 text-xs text-slate-500">
              A charge-off is a financial record. It never changes vehicle ownership, title status, physical location or repossession status by itself. Repossession requires separate review, administrator approval and recovery.
            </p>
          </div>
          {permissions.canEdit && vehicles.length > 0 ? (
            <button type="button" className="btn-primary w-full sm:w-auto" onClick={() => { setShowForm((value) => !value); setError(null); }} data-charge-off-new>
              <PlusIcon className="h-4 w-4" /> {showForm ? "Close Form" : "Record Charge-off"}
            </button>
          ) : null}
        </div>

        {!permissions.canEdit ? (
          <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            {permissions.canTitleEdit ? "You can review and update assigned repossession tasks. Only office staff with customer edit permission can record a charge-off." : "You can view the account. Customer edit permission is required to record a charge-off."}
          </p>
        ) : null}
        {vehicles.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">Associate a vehicle with this customer before recording a charge-off.</p>
        ) : null}

        {showForm && permissions.canEdit && vehicles.length > 0 ? (
          <form onSubmit={createChargeOff} className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4" data-charge-off-form>
            <h3 className="text-sm font-bold text-slate-900">New charge-off</h3>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="co-vehicle" className="label">Vehicle</label>
                <select id="co-vehicle" className="input" value={vehicleId} onChange={(event) => { setVehicleId(event.target.value); setDealId(""); }} required>
                  {vehicles.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicle.label} · {vehicle.vin}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="co-deal" className="label">Deal number (optional)</label>
                <select id="co-deal" className="input" value={dealId} onChange={(event) => setDealId(event.target.value)}>
                  <option value="">—</option>
                  {filteredDeals.map((deal) => <option key={deal.id} value={deal.id}>{deal.deal_number}{deal.vin ? ` · ${deal.vin}` : ""}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="co-account" className="label">Account reference (optional)</label>
                <input id="co-account" className="input" value={accountReference} onChange={(event) => setAccountReference(event.target.value)} placeholder="Account number or reference" />
              </div>
              <div>
                <label htmlFor="co-date" className="label">Charge-off date</label>
                <input id="co-date" type="date" className="input" value={chargeOffDate} onChange={(event) => setChargeOffDate(event.target.value)} required />
              </div>
              <div>
                <label htmlFor="co-amount" className="label">Amount</label>
                <input id="co-amount" className="input" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" required />
              </div>
              <div>
                <label htmlFor="co-location" className="label">Dealership</label>
                <select id="co-location" className="input" value={locations[0]?.id ?? ""} disabled>
                  {(locations.length > 0 ? locations : [{ id: "", name: customer.dealership_location || "Customer dealership" }]).map((location) => (
                    <option key={location.id || "default"} value={location.id}>{location.name}</option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">Uses the vehicle or customer dealership location.</p>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="co-reason" className="label">Reason</label>
                <textarea id="co-reason" className="input min-h-[70px]" value={reason} onChange={(event) => setReason(event.target.value)} required placeholder="Why is this account being charged off?" />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="co-notes" className="label">Notes (optional)</label>
                <textarea id="co-notes" className="input min-h-[60px]" value={notes} onChange={(event) => setNotes(event.target.value)} />
              </div>
            </div>
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
              <label className="flex items-start gap-2 text-sm font-semibold text-amber-950">
                <input type="checkbox" className="mt-1" checked={requestReview} onChange={(event) => setRequestReview(event.target.checked)} data-charge-off-request-review />
                Request repossession review
              </label>
              <p className="mt-1 text-xs text-amber-900">
                This creates a review task for the selected employee. It does not authorize repossession. An administrator must approve before any recovery is recorded.
              </p>
              {requestReview ? (
                <div className="mt-2">
                  <label htmlFor="co-assignee" className="label">Assign review task to</label>
                  <select id="co-assignee" className="input" value={assignedEmployeeId} onChange={(event) => setAssignedEmployeeId(event.target.value)} required={requestReview}>
                    <option value="">Select employee…</option>
                    {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                  </select>
                  {employees.length === 0 ? <p className="field-error">No active employee with title edit permission was found.</p> : null}
                </div>
              ) : null}
            </div>
            <div className="mt-3">
              <label htmlFor="co-documents" className="label">Supporting documents (optional)</label>
              <label className="btn-secondary cursor-pointer">
                <UploadIcon className="h-4 w-4" /> Choose PDF or images
                <input
                  id="co-documents"
                  type="file"
                  multiple
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  className="sr-only"
                  onChange={(event) => setDocuments(event.target.files ? Array.from(event.target.files) : [])}
                />
              </label>
              {documents.length > 0 ? (
                <ul className="mt-2 space-y-1 text-xs text-slate-600">
                  {documents.map((file) => <li key={file.name}>{file.name} · {formatBytes(file.size)}</li>)}
                </ul>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">Charge-off notices, account statements, repossession notices or other supporting files. Files upload after the charge-off is recorded.</p>
              )}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="submit" className="btn-primary" disabled={busy === "create"} data-charge-off-submit>
                {busy === "create" ? "Saving…" : "Confirm and Record Charge-off"}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setShowForm(false)} disabled={busy === "create"}>Cancel</button>
            </div>
          </form>
        ) : null}

        {chargeOffs.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No charge-offs recorded for this customer.</p>
        ) : (
          <ul className="mt-4 space-y-4" data-charge-off-list>
            {chargeOffs.map((co) => {
              const isAction = activeAction?.id === co.id;
              const docs = attachmentsByChargeOff[co.id] ?? [];
              return (
                <li key={co.id} id={`charge-off-${co.id}`} className="rounded-xl border border-slate-200 bg-white p-4" data-charge-off-card data-charge-off-status={co.status}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900">{co.charge_off_number} · {co.vehicle_label}</p>
                      <p className="break-all font-mono text-xs text-slate-500">{co.vin} · {co.customer_name || co.customer_number || "Customer"}{co.deal_number ? ` · Deal ${co.deal_number}` : ""}</p>
                    </div>
                    <Badge tone={CHARGE_OFF_STATUSES.tone(co.status)}>{CHARGE_OFF_STATUSES.label(co.status)}</Badge>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
                    <div><dt className="text-slate-500">Charge-off date</dt><dd className="font-semibold text-slate-800">{formatDate(co.charge_off_date)}</dd></div>
                    {permissions.canViewFinancials ? <div><dt className="text-slate-500">Amount</dt><dd className="font-semibold text-slate-800">{formatMoney(co.amount)}</dd></div> : null}
                    <div><dt className="text-slate-500">Account reference</dt><dd className="break-words font-semibold text-slate-800">{co.account_reference || "—"}</dd></div>
                    <div><dt className="text-slate-500">Dealership</dt><dd className="break-words font-semibold text-slate-800">{co.dealership_location || "—"}</dd></div>
                    <div><dt className="text-slate-500">Assigned employee</dt><dd className="font-semibold text-slate-800">{co.assigned_employee_name || "Unassigned"}</dd></div>
                    <div><dt className="text-slate-500">Recorded by</dt><dd className="font-semibold text-slate-800">{co.created_by_name || "—"}</dd></div>
                    <div className="col-span-2"><dt className="text-slate-500">Reason</dt><dd className="break-words text-slate-800">{co.reason}</dd></div>
                    {co.notes ? <div className="col-span-2 sm:col-span-4"><dt className="text-slate-500">Notes</dt><dd className="whitespace-pre-line break-words text-slate-800">{co.notes}</dd></div> : null}
                    {co.review_exception_id ? (
                      <div className="col-span-2 sm:col-span-4">
                        <dt className="text-slate-500">Repossession review task</dt>
                        <dd className="text-slate-800">
                          {co.review_exception_status === "resolved" ? "Resolved" : "Open"} · Assigned to {co.review_exception_assigned_employee_name || co.assigned_employee_name || "Unassigned"} ·{" "}
                          <Link href={`/vehicles/${co.vehicle_id}?tab=title-transactions`} className="font-semibold text-brand-700">Open vehicle title operations</Link>
                        </dd>
                      </div>
                    ) : null}
                    {co.approved_at ? <div className="col-span-2"><dt className="text-slate-500">Repossession approval</dt><dd className="text-slate-800">Approved by {co.approved_by_name || "Administrator"} · {formatDate(co.approved_at)}</dd></div> : null}
                    {co.referral_submitted_at ? <div className="col-span-2"><dt className="text-slate-500">Referral</dt><dd className="text-slate-800">{co.referral_reference || "Submitted"} · {formatDate(co.referral_submitted_at)}</dd></div> : null}
                    {co.recovery_date ? <div className="col-span-2"><dt className="text-slate-500">Recovery</dt><dd className="text-slate-800">{formatDate(co.recovery_date)}{co.title_transaction_id ? " · Title work started" : ""}</dd></div> : null}
                    {co.title_processing_completed_at ? <div className="col-span-2"><dt className="text-slate-500">Title processing completed</dt><dd className="text-slate-800">{formatDate(co.title_processing_completed_at)} by {co.title_processing_completed_by_name || "—"}</dd></div> : null}
                  </dl>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    <Link href={`/vehicles/${co.vehicle_id}`} className="btn-secondary btn-sm">Open vehicle</Link>
                    {co.title_transaction_id ? (
                      <Link href={`/vehicles/${co.vehicle_id}?tab=title-transactions&tx=${co.title_transaction_id}`} className="btn-secondary btn-sm">Open title transaction</Link>
                    ) : null}
                    {co.status === "recorded" && permissions.canEdit ? (
                      <button type="button" className="btn-primary btn-sm" onClick={() => openAction(co.id, "request_review", co)} data-charge-off-action="request_review">Request repossession review</button>
                    ) : null}
                    {co.status === "repossession_review_required" && permissions.canApprove ? (
                      <button type="button" className="btn-primary btn-sm" disabled={busy === `${co.id}:approve_repossession`} onClick={() => void patchChargeOff(co.id, { action: "approve_repossession" }, `Repossession approved for ${co.charge_off_number}.`)} data-charge-off-action="approve">
                        {busy === `${co.id}:approve_repossession` ? "Approving…" : "Approve repossession"}
                      </button>
                    ) : null}
                    {co.status !== "title_processing_completed" && (permissions.canEdit || permissions.canTitleEdit) && co.status !== "recorded" ? (
                      <button type="button" className="btn-secondary btn-sm" onClick={() => openAction(co.id, "assign", co)} data-charge-off-action="assign">Reassign task</button>
                    ) : null}
                    {["repossession_review_required", "repossession_approved", "repossession_referral_submitted", "vehicle_recovered"].includes(co.status) && permissions.canTitleEdit ? (
                      <button type="button" className="btn-secondary btn-sm" onClick={() => openAction(co.id, "note", co)} data-charge-off-action="note">Add task note</button>
                    ) : null}
                    {co.status === "repossession_approved" && permissions.canTitleEdit ? (
                      <button type="button" className="btn-secondary btn-sm" onClick={() => openAction(co.id, "referral", co)} data-charge-off-action="referral">Submit referral</button>
                    ) : null}
                    {["repossession_approved", "repossession_referral_submitted"].includes(co.status) && permissions.canTitleEdit ? (
                      <button type="button" className="btn-primary btn-sm" onClick={() => openAction(co.id, "recovery", co)} data-charge-off-action="recovery">Record recovery</button>
                    ) : null}
                    {co.status === "vehicle_recovered" && permissions.canTitleEdit ? (
                      <button type="button" className="btn-primary btn-sm" onClick={() => openAction(co.id, "complete", co)} data-charge-off-action="complete">Complete title processing</button>
                    ) : null}
                  </div>

                  {co.status === "repossession_review_required" && permissions.canTitleEdit && !permissions.canApprove ? (
                    <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Waiting for administrator approval. Review the supporting documents and add a task note if more information is needed.</p>
                  ) : null}
                  {co.status === "repossession_review_required" && !permissions.canTitleEdit ? (
                    <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">A repossession review task is open{co.assigned_employee_name ? ` for ${co.assigned_employee_name}` : ""}. Repossession is not approved yet.</p>
                  ) : null}
                  {!co.repossession_review_requested && co.status === "recorded" ? (
                    <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">Financial charge-off only. No repossession review was requested, so no recovery is authorized.</p>
                  ) : null}

                  {isAction && activeAction ? (
                    <div className="mt-3 rounded-lg border border-brand-200 bg-brand-50/40 p-3" data-charge-off-action-form={activeAction.kind}>
                      {activeAction.kind === "request_review" || activeAction.kind === "assign" ? (
                        <div>
                          <label htmlFor={`action-assignee-${co.id}`} className="label">Assigned employee</label>
                          <select id={`action-assignee-${co.id}`} className="input" value={actionAssignee} onChange={(event) => setActionAssignee(event.target.value)}>
                            <option value="">Select employee…</option>
                            {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                          </select>
                          <p className="mt-1 text-[11px] text-slate-500">Creates or updates one repossession review task. The employee gets a notification with a direct link.</p>
                        </div>
                      ) : null}
                      {activeAction.kind === "referral" ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label htmlFor={`action-ref-${co.id}`} className="label">Referral / agency reference</label>
                            <input id={`action-ref-${co.id}`} className="input" value={referralReference} onChange={(event) => setReferralReference(event.target.value)} placeholder="Agency, agent or case number" />
                          </div>
                          <div className="sm:col-span-2">
                            <label htmlFor={`action-refnotes-${co.id}`} className="label">Referral notes</label>
                            <textarea id={`action-refnotes-${co.id}`} className="input min-h-[60px]" value={referralNotes} onChange={(event) => setReferralNotes(event.target.value)} />
                          </div>
                        </div>
                      ) : null}
                      {activeAction.kind === "recovery" ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label htmlFor={`action-recovery-date-${co.id}`} className="label">Recovery date</label>
                            <input id={`action-recovery-date-${co.id}`} type="date" className="input" value={recoveryDate} onChange={(event) => setRecoveryDate(event.target.value)} required />
                          </div>
                          <div>
                            <label htmlFor={`action-recovery-status-${co.id}`} className="label">Vehicle status after recovery (optional)</label>
                            <select id={`action-recovery-status-${co.id}`} className="input" value={recoveryStatus} onChange={(event) => setRecoveryStatus(event.target.value)}>
                              <option value="">No change</option>
                              {VEHICLE_STATUSES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`action-recovery-location-${co.id}`} className="label">Vehicle location after recovery (optional)</label>
                            <input id={`action-recovery-location-${co.id}`} className="input" value={recoveryLocation} onChange={(event) => setRecoveryLocation(event.target.value)} placeholder="e.g. Dealership lot" />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="flex items-start gap-2 text-sm font-semibold text-slate-800">
                              <input type="checkbox" className="mt-1" checked={recoveryTitleWork} onChange={(event) => setRecoveryTitleWork(event.target.checked)} data-recovery-title-work />
                              Start repossession title processing
                            </label>
                            <p className="mt-1 text-[11px] text-slate-500">Creates the existing repossession title transaction on the vehicle. Leave unchecked when no new title work is needed.</p>
                          </div>
                          {recoveryTitleWork ? (
                            <div className="sm:col-span-2">
                              <label htmlFor={`action-recovery-bmv-${co.id}`} className="label">BMV location for repossession title work</label>
                              <select id={`action-recovery-bmv-${co.id}`} className="input" value={recoveryBmvLocationId} onChange={(event) => setRecoveryBmvLocationId(event.target.value)} required data-recovery-bmv-location>
                                <option value="">Select BMV location…</option>
                                {bmvLocations.map((location) => <option key={location.id} value={location.id}>{location.name}{location.state ? ` (${location.state})` : ""}</option>)}
                              </select>
                              {bmvLocations.length === 0 ? <p className="field-error">No active BMV location is configured. Ask an administrator to add one in BMV locations.</p> : null}
                            </div>
                          ) : null}
                          <div className="sm:col-span-2">
                            <label htmlFor={`action-recovery-notes-${co.id}`} className="label">Recovery notes</label>
                            <textarea id={`action-recovery-notes-${co.id}`} className="input min-h-[60px]" value={recoveryNotes} onChange={(event) => setRecoveryNotes(event.target.value)} />
                          </div>
                        </div>
                      ) : null}
                      {activeAction.kind === "complete" || activeAction.kind === "note" ? (
                        <div>
                          <label htmlFor={`action-note-${co.id}`} className="label">{activeAction.kind === "note" ? "Task note" : "Completion note (optional)"}</label>
                          <textarea id={`action-note-${co.id}`} className="input min-h-[70px]" value={actionNote} onChange={(event) => setActionNote(event.target.value)} placeholder={activeAction.kind === "note" ? "What did you review or update?" : "Title processing result"} />
                        </div>
                      ) : null}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" className="btn-primary btn-sm" onClick={() => submitAction(co)} disabled={Boolean(busy)} data-charge-off-action-submit>
                          {busy ? "Saving…" : activeAction.kind === "request_review" ? "Create review task" : activeAction.kind === "assign" ? "Save assignment" : activeAction.kind === "referral" ? "Submit referral" : activeAction.kind === "recovery" ? "Record vehicle recovery" : activeAction.kind === "complete" ? "Complete title processing" : "Save note"}
                        </button>
                        <button type="button" className="btn-secondary btn-sm" onClick={() => setActiveAction(null)} disabled={Boolean(busy)}>Cancel</button>
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-4 border-t border-slate-100 pt-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Supporting documents</p>
                    {permissions.canUploadDocuments ? (
                      <AttachmentManager entityType="charge_off" entityId={co.id} initial={docs} compact defaultCategory="other" />
                    ) : docs.length === 0 ? (
                      <p className="mt-1 text-xs text-slate-500">No supporting documents.</p>
                    ) : (
                      <ul className="mt-2 space-y-1 text-xs">
                        {docs.map((doc) => (
                          <li key={doc.id}>
                            <a href={`/api/attachments/${doc.id}/file`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand-700">
                              <FileIcon className="h-3.5 w-3.5" /> {doc.original_filename}
                            </a>{" "}
                            <span className="text-slate-500">· {fileKind(doc.mime_type)} · {formatBytes(doc.file_size)} · {formatDate(doc.created_at)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </section>
  );
}
