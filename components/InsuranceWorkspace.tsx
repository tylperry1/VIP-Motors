"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "./Badge";
import {
  INSURANCE_DOCUMENT_TYPES,
  INSURANCE_SETTLEMENT_STATUSES,
  INSURANCE_VEHICLE_DISPOSITIONS,
  TITLE_BRAND_VALUES,
  TITLE_BRAND_VERIFICATION_STATUSES,
} from "@/lib/constants";

type Row = Record<string, unknown>;
type Stage = { key: string; label: string; active: boolean; insurance_stage: boolean };
type StateRule = { state_code: string; state_name: string; brand_required: boolean; document_checklist: string[]; notes: string | null };
type Employee = { id: string; name: string };
type VehicleOption = { id: string; label: string; vin: string };

function s(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}

export function InsuranceWorkspace({
  initialTransactions,
  initialSummary,
  stages,
  stateRules,
  employees,
  vehicles,
  initialDetail,
  canEdit,
  initialVehicleId = null,
}: {
  initialTransactions: Row[];
  initialSummary: Record<string, number>;
  stages: Stage[];
  stateRules: StateRule[];
  employees: Employee[];
  vehicles: VehicleOption[];
  initialDetail: Row | null;
  canEdit: boolean;
  initialVehicleId?: string | null;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<Row | null>(initialDetail);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showIntake, setShowIntake] = useState(Boolean(initialVehicleId));
  const [settlementStatus, setSettlementStatus] = useState("pending");
  const [disposition, setDisposition] = useState("");

  useEffect(() => {
    setDetail(initialDetail);
  }, [initialDetail]);

  const activeStages = stages.filter((stage) => stage.active && stage.insurance_stage);
  const summaryCards: Array<[string, string]> = [
    ["all_transactions", "All Insurance"],
    ["open_claims", "Open Claims"],
    ["settlement_pending", "Settlement Pending"],
    ["awaiting_original_title", "Awaiting Original Title"],
    ["awaiting_documents", "Awaiting Documents"],
    ["ready_for_bmv", "Ready for BMV"],
    ["submitted", "Submitted"],
    ["bmv_rejected", "BMV Rejected"],
    ["completed", "Completed"],
    ["exceptions", "Exceptions"],
  ];

  async function refreshDetail(id: string) {
    const response = await fetch(`/api/insurance/${id}`, { cache: "no-store" });
    const payload = (await response.json().catch(() => ({}))) as { transaction?: Row; error?: string };
    if (!response.ok) throw new Error(payload.error ?? "Could not load the insurance transaction.");
    setDetail(payload.transaction ?? null);
  }

  async function createIntake(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {};
    form.forEach((value, key) => {
      if (key === "owner_retains_vehicle" || key === "insurer_acquires_vehicle") body[key] = value === "on";
      else body[key] = value;
    });
    try {
      const response = await fetch("/api/insurance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as { transaction?: Row; error?: string; fields?: Record<string, string> };
      if (!response.ok) throw new Error(payload.error ?? "Could not create the insurance transaction.");
      setDetail(payload.transaction ?? null);
      setNotice("Insurance total-loss transaction created. Its own title transaction history was opened.");
      setShowIntake(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the insurance transaction.");
    } finally {
      setBusy(false);
    }
  }

  async function updateDetail(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {};
    form.forEach((value, key) => { body[key] = value; });
    try {
      const response = await fetch(`/api/insurance/${s(detail.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as { transaction?: Row; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not update the insurance transaction.");
      setDetail(payload.transaction ?? null);
      setNotice("Insurance transaction updated and activity recorded.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the insurance transaction.");
    } finally {
      setBusy(false);
    }
  }

  async function addBrand(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {};
    form.forEach((value, key) => { body[key] = value; });
    try {
      const response = await fetch(`/api/insurance/${s(detail.id)}/brand`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as { transaction?: Row; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not record the title brand.");
      setDetail(payload.transaction ?? null);
      setNotice("Title brand recorded. Branding is not assigned automatically from total-loss status.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record the title brand.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadDocument(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const file = form.get("file");
    if (!file || typeof file === "string") {
      setError("Choose a file to upload.");
      setBusy(false);
      return;
    }
    const upload = new FormData();
    upload.set("entityType", "title_transaction");
    upload.set("entityId", s(detail.title_transaction_id));
    upload.set("category", s(form.get("category")) || "insurance");
    upload.set("documentType", s(form.get("documentType")));
    upload.set("documentNotes", s(form.get("documentNotes")));
    upload.set("file", file);
    try {
      const response = await fetch("/api/attachments", { method: "POST", body: upload });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not upload the document.");
      formElement.reset();
      await refreshDetail(s(detail.id));
      setNotice("Document uploaded to private storage and linked to this insurance transaction.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload the document.");
    } finally {
      setBusy(false);
    }
  }

  const detailDocs = (detail?.documents as Row[] | undefined) ?? [];
  const detailBrands = (detail?.brands as Row[] | undefined) ?? [];
  const detailActivity = (detail?.activity as Row[] | undefined) ?? [];
  const detailChecklist = (detail?.state_checklist as Row[] | undefined) ?? [];
  const detailTransactions = (detail?.transactions as Row[] | undefined) ?? [];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {summaryCards.map(([key, label]) => (
          <div key={key} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
            <p className="mt-0.5 text-lg font-bold text-slate-900">{Number(initialSummary[key] ?? 0)}</p>
          </div>
        ))}
      </div>

      {error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}
      {notice ? <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</div> : null}

      {canEdit ? (
        <div className="card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">New Insurance Total-Loss Intake</h2>
              <p className="text-xs text-slate-500">Creates a new independent title transaction for the selected vehicle. Existing transactions stay intact.</p>
            </div>
            <button type="button" className="btn-secondary" onClick={() => setShowIntake((value) => !value)}>
              {showIntake ? "Hide Intake" : "Start Intake"}
            </button>
          </div>
          {showIntake ? (
            <form onSubmit={createIntake} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Vehicle *">
                <select name="vehicle_id" required className="input" defaultValue={initialVehicleId ?? ""}>
                  <option value="">Select vehicle…</option>
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>{vehicle.label} · VIN {vehicle.vin}</option>
                  ))}
                </select>
              </Field>
              <Field label="Insurance company *"><input name="insurance_company" required className="input" maxLength={160} /></Field>
              <Field label="Claim number"><input name="claim_number" className="input" maxLength={120} /></Field>
              <Field label="Policyholder"><input name="policyholder_name" className="input" maxLength={160} /></Field>
              <Field label="Policyholder phone"><input name="policyholder_phone" className="input" maxLength={40} /></Field>
              <Field label="Policyholder email"><input name="policyholder_email" type="email" className="input" maxLength={320} /></Field>
              <Field label="Date of loss"><input name="date_of_loss" type="date" className="input" /></Field>
              <Field label="Date declared total loss"><input name="date_declared_total_loss" type="date" className="input" /></Field>
              <Field label="Settlement status">
                <select name="settlement_status" className="input" value={settlementStatus} onChange={(event) => setSettlementStatus(event.target.value)}>
                  {INSURANCE_SETTLEMENT_STATUSES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </Field>
              {["approved", "paid", "under_review"].includes(settlementStatus) ? (
                <Field label={settlementStatus === "approved" || settlementStatus === "paid" ? "Settlement amount *" : "Settlement amount"}>
                  <input name="settlement_amount" type="number" min="0" step="0.01" required={settlementStatus === "approved" || settlementStatus === "paid"} className="input" />
                </Field>
              ) : null}
              {["approved", "paid"].includes(settlementStatus) ? (
                <Field label="Settlement approval date"><input name="settlement_approval_date" type="date" className="input" /></Field>
              ) : null}
              <Field label="Vehicle disposition">
                <select name="vehicle_disposition" className="input" value={disposition} onChange={(event) => setDisposition(event.target.value)}>
                  <option value="">Not determined yet</option>
                  {INSURANCE_VEHICLE_DISPOSITIONS.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </Field>
              {disposition === "owner_retains" ? <input type="hidden" name="owner_retains_vehicle" value="on" /> : null}
              {disposition === "insurer_acquires" ? <input type="hidden" name="insurer_acquires_vehicle" value="on" /> : null}
              <Field label="Original title status"><input name="original_title_status" className="input" maxLength={160} placeholder="e.g. Original title with owner" /></Field>
              <Field label="Current title holder"><input name="current_title_holder" className="input" maxLength={160} /></Field>
              <Field label="Assigned employee">
                <select name="assigned_employee_id" className="input" defaultValue="">
                  <option value="">Unassigned</option>
                  {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                </select>
              </Field>
              <Field label="Physical vehicle location"><input name="physical_vehicle_location" className="input" maxLength={200} /></Field>
              <Field label="Physical title location"><input name="physical_title_location" className="input" maxLength={200} /></Field>
              <Field label="Next required action"><input name="next_required_action" className="input" maxLength={300} /></Field>
              <Field label="Follow-up date"><input name="follow_up_date" type="date" className="input" /></Field>
              <Field label="Initial stage">
                <select name="stage" className="input" defaultValue="total_loss_reported">
                  {activeStages.map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}
                </select>
              </Field>
              <div className="sm:col-span-2 lg:col-span-3">
                <Field label="Notes"><textarea name="notes" className="input min-h-[70px]" maxLength={4000} /></Field>
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Creating…" : "Create Insurance Transaction"}</button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <div className="card overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-900">Insurance Transactions</h2>
            <p className="text-xs text-slate-500">{initialTransactions.length} shown for this view.</p>
          </div>
          <div className="max-h-[720px] divide-y divide-slate-100 overflow-y-auto">
            {initialTransactions.length === 0 ? (
              <p className="p-4 text-sm text-slate-500">No insurance total-loss transactions match this view.</p>
            ) : (
              initialTransactions.map((row) => {
                const selected = detail && s(detail.id) === s(row.id);
                return (
                  <Link
                    key={s(row.id)}
                    href={`/insurance?claim=${s(row.id)}`}
                    className={`block px-4 py-3 transition-colors ${selected ? "bg-brand-50" : "hover:bg-slate-50"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">{s(row.vehicle_label) || "Vehicle"}</p>
                        <p className="truncate text-xs text-slate-500">{s(row.insurance_company)} · Claim {s(row.claim_number) || "—"}</p>
                      </div>
                      <Badge tone={s(row.stage) === "completed" ? "green" : s(row.stage) === "bmv_rejected" || s(row.stage) === "exception_needs_attention" ? "red" : "yellow"}>
                        {s(row.stage_label)}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {s(row.assigned_employee_name) || "Unassigned"} · Follow-up {s(row.follow_up_date) || "—"}
                      {row.follow_up_overdue ? " · Overdue" : ""}
                    </p>
                  </Link>
                );
              })
            )}
          </div>
        </div>

        <div className="min-w-0 space-y-4">
          {!detail ? (
            <div className="card p-6 text-sm text-slate-500">Select an insurance transaction to view its workflow, documents, branding and activity.</div>
          ) : (
            <>
              <div className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand-600">Insurance Total Loss</p>
                    <h2 className="mt-0.5 text-lg font-bold text-slate-900">{s(detail.vehicle_label)}</h2>
                    <p className="text-xs text-slate-500">VIN {s(detail.vin)} · {s(detail.insurance_company)} · Claim {s(detail.claim_number) || "—"}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={s(detail.stage) === "completed" ? "green" : s(detail.stage) === "bmv_rejected" || s(detail.stage) === "exception_needs_attention" ? "red" : "yellow"}>{s(detail.stage_label)}</Badge>
                    <Link href={`/vehicles/${s(detail.vehicle_id)}`} className="btn-secondary">Open Vehicle</Link>
                  </div>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <div><dt className="text-slate-400">Settlement</dt><dd className="font-semibold text-slate-800">{s(detail.settlement_status_label)}{detail.settlement_amount !== null && detail.settlement_amount !== undefined ? ` · $${Number(detail.settlement_amount).toFixed(2)}` : ""}</dd></div>
                  <div><dt className="text-slate-400">Disposition</dt><dd className="font-semibold text-slate-800">{s(detail.disposition_label) || "Not determined"}</dd></div>
                  <div><dt className="text-slate-400">Assigned</dt><dd className="font-semibold text-slate-800">{s(detail.assigned_employee_name) || "Unassigned"}</dd></div>
                  <div><dt className="text-slate-400">Follow-up</dt><dd className="font-semibold text-slate-800">{s(detail.follow_up_date) || "—"}</dd></div>
                  <div><dt className="text-slate-400">Dealership</dt><dd className="font-semibold text-slate-800">{s(detail.dealership_location) || "—"}</dd></div>
                  <div><dt className="text-slate-400">Title holder</dt><dd className="font-semibold text-slate-800">{s(detail.current_title_holder) || "—"}</dd></div>
                  <div><dt className="text-slate-400">Original title</dt><dd className="font-semibold text-slate-800">{s(detail.original_title_status) || "—"}</dd></div>
                  <div><dt className="text-slate-400">Vehicle location</dt><dd className="font-semibold text-slate-800">{s(detail.physical_vehicle_location) || "—"}</dd></div>
                  <div><dt className="text-slate-400">Title location</dt><dd className="font-semibold text-slate-800">{s(detail.physical_title_location) || "—"}</dd></div>
                </dl>
                {detail.state_rule ? (
                  <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-xs font-semibold text-slate-800">{s((detail.state_rule as Row).state_name)} document checklist {detail.documents_complete ? "· Complete" : "· Items outstanding"}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {detailChecklist.map((item) => (
                        <Badge key={s(item.document_type)} tone={item.uploaded ? "green" : "yellow"}>{s(item.label)}{item.uploaded ? " ✓" : ""}</Badge>
                      ))}
                    </div>
                    <p className="mt-2 text-[11px] text-slate-500">{s((detail.state_rule as Row).notes)}</p>
                  </div>
                ) : (
                  <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    No state-specific rule matched this title record. Set the title state to IN, OH or KY and review the state checklist configuration.
                  </p>
                )}
              </div>

              {canEdit ? (
                <details className="card p-4" open>
                  <summary className="cursor-pointer text-sm font-semibold text-slate-900">Update Workflow, Settlement &amp; Locations</summary>
                  <form onSubmit={updateDetail} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <Field label="Workflow stage">
                      <select name="stage" className="input" defaultValue={s(detail.stage)}>
                        {activeStages.map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}
                        {!activeStages.some((stage) => stage.key === s(detail.stage)) ? <option value={s(detail.stage)}>{s(detail.stage_label)} (historical)</option> : null}
                      </select>
                    </Field>
                    <Field label="Settlement status">
                      <select name="settlement_status" className="input" defaultValue={s(detail.settlement_status)}>
                        {INSURANCE_SETTLEMENT_STATUSES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Settlement amount"><input name="settlement_amount" type="number" min="0" step="0.01" className="input" defaultValue={detail.settlement_amount === null || detail.settlement_amount === undefined ? "" : s(detail.settlement_amount)} /></Field>
                    <Field label="Settlement approval date"><input name="settlement_approval_date" type="date" className="input" defaultValue={s(detail.settlement_approval_date)} /></Field>
                    <Field label="Vehicle disposition">
                      <select name="vehicle_disposition" className="input" defaultValue={s(detail.vehicle_disposition)}>
                        <option value="">Not determined</option>
                        {INSURANCE_VEHICLE_DISPOSITIONS.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Assigned employee">
                      <select name="assigned_employee_id" className="input" defaultValue={s(detail.assigned_employee_id)}>
                        <option value="">Unassigned</option>
                        {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                      </select>
                    </Field>
                    <Field label="Physical vehicle location"><input name="physical_vehicle_location" className="input" defaultValue={s(detail.physical_vehicle_location)} /></Field>
                    <Field label="Physical title location"><input name="physical_title_location" className="input" defaultValue={s(detail.physical_title_location)} /></Field>
                    <Field label="Follow-up date"><input name="follow_up_date" type="date" className="input" defaultValue={s(detail.follow_up_date)} /></Field>
                    <Field label="Next required action"><input name="next_required_action" className="input" defaultValue={s(detail.next_required_action)} /></Field>
                    <Field label="Current title holder"><input name="current_title_holder" className="input" defaultValue={s(detail.current_title_holder)} /></Field>
                    <Field label="Original title status"><input name="original_title_status" className="input" defaultValue={s(detail.original_title_status)} /></Field>
                    <div className="sm:col-span-2 lg:col-span-3"><Field label="Notes"><textarea name="notes" className="input min-h-[60px]" defaultValue={s(detail.notes)} /></Field></div>
                    <div className="sm:col-span-2 lg:col-span-3"><Field label="Activity note (optional)"><input name="note" className="input" maxLength={500} placeholder="Reason or note recorded with this update" /></Field></div>
                    <div className="sm:col-span-2 lg:col-span-3"><button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save Insurance Update"}</button></div>
                  </form>
                </details>
              ) : null}

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="card p-4">
                  <h3 className="text-sm font-semibold text-slate-900">Title Branding</h3>
                  <p className="mt-1 text-xs text-slate-500">Brand is recorded explicitly. Total-loss status alone never assigns Salvage.</p>
                  {detailBrands.length > 0 ? (
                    <ul className="mt-3 space-y-2">
                      {detailBrands.map((brand) => (
                        <li key={s(brand.id)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{s(brand.brand_label)} {s(brand.issuing_state) ? `· ${s(brand.issuing_state)}` : ""}</span>
                            <Badge tone={s(brand.verification_status) === "verified" ? "green" : s(brand.verification_status) === "rejected" ? "red" : "yellow"}>{s(brand.verification_label)}</Badge>
                          </div>
                          <p className="mt-1 text-slate-500">Effective {s(brand.effective_date) || "—"}{brand.notes ? ` · ${s(brand.notes)}` : ""}</p>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-3 text-xs text-slate-500">No brand recorded yet.</p>}
                  {canEdit ? (
                    <form onSubmit={addBrand} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field label="Brand / designation">
                        <select name="brand" className="input" required defaultValue="pending_determination">
                          {TITLE_BRAND_VALUES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                        </select>
                      </Field>
                      <Field label="Issuing state">
                        <select name="issuing_state" className="input" defaultValue="">
                          <option value="">Not specified</option>
                          {stateRules.map((rule) => <option key={rule.state_code} value={rule.state_code}>{rule.state_name}</option>)}
                        </select>
                      </Field>
                      <Field label="Effective date"><input name="effective_date" type="date" className="input" /></Field>
                      <Field label="Verification status">
                        <select name="verification_status" className="input" defaultValue="unverified">
                          {TITLE_BRAND_VERIFICATION_STATUSES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                        </select>
                      </Field>
                      <Field label="Supporting document">
                        <select name="supporting_attachment_id" className="input" defaultValue="">
                          <option value="">None</option>
                          {detailDocs.map((doc) => <option key={s(doc.id)} value={s(doc.id)}>{s(doc.original_filename)}</option>)}
                        </select>
                      </Field>
                      <Field label="Notes"><input name="notes" className="input" maxLength={1000} /></Field>
                      <div className="sm:col-span-2"><button type="submit" className="btn-secondary" disabled={busy}>Record Title Brand</button></div>
                    </form>
                  ) : null}
                </div>

                <div className="card p-4">
                  <h3 className="text-sm font-semibold text-slate-900">Insurance Documents</h3>
                  <p className="mt-1 text-xs text-slate-500">Stored in existing private document storage and linked to this title transaction.</p>
                  {detailDocs.length > 0 ? (
                    <ul className="mt-3 space-y-2">
                      {detailDocs.map((doc) => (
                        <li key={s(doc.id)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                          <p className="font-semibold text-slate-900">{s(doc.original_filename)}</p>
                          <p className="mt-0.5 text-slate-500">
                            {INSURANCE_DOCUMENT_TYPES.label(s(doc.document_type))} · v{s(doc.version)} · {s(doc.uploaded_by_name) || "Unknown uploader"} · {s(doc.created_at).slice(0, 10)}
                          </p>
                          {doc.document_notes ? <p className="mt-0.5 text-slate-500">{s(doc.document_notes)}</p> : null}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-3 text-xs text-slate-500">No documents uploaded for this transaction yet.</p>}
                  {canEdit && detail.title_transaction_id ? (
                    <form onSubmit={uploadDocument} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field label="Document type">
                        <select name="documentType" className="input" required defaultValue="insurance_total_loss_determination">
                          {INSURANCE_DOCUMENT_TYPES.items.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                        </select>
                      </Field>
                      <Field label="Category">
                        <select name="category" className="input" defaultValue="insurance">
                          <option value="insurance">Insurance</option>
                          <option value="title">Title</option>
                          <option value="bmv_document">BMV Document</option>
                          <option value="other">Other</option>
                        </select>
                      </Field>
                      <Field label="File"><input name="file" type="file" className="input" required accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv" /></Field>
                      <Field label="Notes"><input name="documentNotes" className="input" maxLength={1000} /></Field>
                      <div className="sm:col-span-2"><button type="submit" className="btn-secondary" disabled={busy}>{busy ? "Uploading…" : "Upload Document"}</button></div>
                    </form>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="card p-4">
                  <h3 className="text-sm font-semibold text-slate-900">Insurance Activity</h3>
                  <ol className="mt-3 space-y-2">
                    {detailActivity.map((event) => (
                      <li key={s(event.id)} className="border-l-2 border-brand-200 pl-3 text-xs">
                        <p className="text-slate-800">{s(event.description)}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">{s(event.actor_name) || "System"} · {new Date(s(event.created_at)).toLocaleString()}</p>
                      </li>
                    ))}
                  </ol>
                </div>
                <div className="card p-4">
                  <h3 className="text-sm font-semibold text-slate-900">Title Transactions for This VIN</h3>
                  <p className="mt-1 text-xs text-slate-500">Each claim keeps its own transaction history. BMV submissions drive existing compensation rules.</p>
                  <ul className="mt-3 space-y-2">
                    {detailTransactions.map((tx) => (
                      <li key={s(tx.id)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                        <p className="font-semibold text-slate-900">{s(tx.transaction_date)} · {s(tx.title_transaction_type) ? s(tx.title_transaction_type).replace(/_/g, " ") : s(tx.transaction_type)}</p>
                        <p className="mt-0.5 text-slate-500">{s(tx.notes) || "No notes"}{tx.id === detail.title_transaction_id ? " · This claim" : ""}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
