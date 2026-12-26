"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "./Badge";
import {
  DEAL_JACKET_REVIEW_ITEMS,
  DEAL_JACKET_SECTIONS,
  DEAL_JACKET_STATUS_LABELS,
  type DealJacketChecklistStatus,
  type DealJacketData,
  type DealJacketDeal,
  type DealJacketPermissions,
} from "@/lib/deal-jacket-shared";

type JacketResponse = {
  data: DealJacketData;
  deals: DealJacketDeal[];
  selectedDeal: DealJacketDeal | null;
  permissions: DealJacketPermissions;
  error?: string;
};

type Draft = {
  fields: Record<string, string>;
  review: Record<string, boolean>;
  checklist: Record<string, DealJacketChecklistStatus>;
  notes: string;
};

function draftKey(vehicleId: string, dealId: string | null): string {
  return `vip-deal-jacket-draft:${vehicleId}:${dealId ?? "vehicle"}`;
}

function readDraft(vehicleId: string, dealId: string | null): Draft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(draftKey(vehicleId, dealId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Draft>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      fields: parsed.fields && typeof parsed.fields === "object" ? (parsed.fields as Record<string, string>) : {},
      review: parsed.review && typeof parsed.review === "object" ? (parsed.review as Record<string, boolean>) : {},
      checklist: parsed.checklist && typeof parsed.checklist === "object" ? (parsed.checklist as Record<string, DealJacketChecklistStatus>) : {},
      notes: typeof parsed.notes === "string" ? parsed.notes : "",
    };
  } catch {
    return null;
  }
}

function StatusBadge({ status }: { status: DealJacketChecklistStatus }) {
  const tone = status === "present" ? "green" : status === "missing" ? "red" : status === "needs_review" ? "yellow" : "slate";
  return <Badge tone={tone}>{DEAL_JACKET_STATUS_LABELS[status]}</Badge>;
}

export function DealJacketPreview({
  vehicleId,
  vehicleLabel,
  vin,
}: {
  vehicleId: string;
  vehicleLabel: string;
  vin: string;
}) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<DealJacketData | null>(null);
  const [deals, setDeals] = useState<DealJacketDeal[]>([]);
  const [selectedDeal, setSelectedDeal] = useState<DealJacketDeal | null>(null);
  const [selectedDealId, setSelectedDealId] = useState("");
  const [permissions, setPermissions] = useState<DealJacketPermissions>({ canViewCustomerInfo: false, canSave: false });

  const [fields, setFields] = useState<Record<string, string>>({});
  const [review, setReview] = useState<Record<string, boolean>>({});
  const [checklist, setChecklist] = useState<Record<string, DealJacketChecklistStatus>>({});
  const [notes, setNotes] = useState("");
  const [draftRestored, setDraftRestored] = useState(false);

  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const pdfUrlRef = useRef<string | null>(null);

  const applyDraftFromData = useCallback((incoming: JacketResponse) => {
    const baseFields: Record<string, string> = { ...incoming.data.fields };
    const baseReview: Record<string, boolean> = { ...incoming.data.review };
    const baseChecklist: Record<string, DealJacketChecklistStatus> = {};
    for (const item of incoming.data.checklist) baseChecklist[item.key] = item.status;
    const stored = readDraft(vehicleId, incoming.data.dealId);
    const nextFields = stored?.fields ? { ...baseFields, ...stored.fields } : baseFields;
    const nextReview = stored?.review ? { ...baseReview, ...stored.review } : baseReview;
    const nextChecklist = stored?.checklist ? { ...baseChecklist, ...stored.checklist } : baseChecklist;
    const nextNotes = stored && typeof stored.notes === "string" ? stored.notes : incoming.data.notes;
    setFields(nextFields);
    setReview(nextReview);
    setChecklist(nextChecklist);
    setNotes(nextNotes);
    setDraftRestored(Boolean(stored));
  }, [vehicleId]);

  const load = useCallback(async (dealId?: string) => {
    setLoading(true);
    setLoadError(null);
    setSaveNotice(null);
    setSaveError(null);
    try {
      const query = dealId ? `?dealId=${encodeURIComponent(dealId)}` : "";
      const response = await fetch(`/api/vehicles/${vehicleId}/deal-jacket${query}`, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as JacketResponse;
      if (!response.ok) throw new Error(payload.error || "Unable to load deal jacket information.");
      setData(payload.data);
      setDeals(payload.deals ?? []);
      setPermissions(payload.permissions ?? { canViewCustomerInfo: false, canSave: false });
      const nextDeal = payload.selectedDeal ?? null;
      setSelectedDeal(nextDeal);
      setSelectedDealId(nextDeal?.id ?? "");
      applyDraftFromData(payload);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Unable to load deal jacket information.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [applyDraftFromData, vehicleId]);

  useEffect(() => {
    void load();
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, [load]);

  // Keep the printout draft in this browser so returning to the vehicle and
  // opening the preview again does not lose unsaved preview corrections.
  useEffect(() => {
    if (!data) return;
    try {
      const draft: Draft = { fields, review, checklist, notes };
      window.sessionStorage.setItem(draftKey(vehicleId, data.dealId), JSON.stringify(draft));
    } catch {
      // Private browsing or full storage must not block preview.
    }
  }, [checklist, data, fields, notes, review, vehicleId]);

  const requiresDealSelection = deals.length > 1 && !selectedDealId;
  const requestBody = useMemo(
    () => ({
      dealId: selectedDealId || null,
      fields,
      review,
      checklist,
      notes,
    }),
    [checklist, fields, notes, review, selectedDealId],
  );

  const pdfRequestSeq = useRef(0);
  useEffect(() => {
    if (!data || requiresDealSelection) {
      setPdfUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        pdfUrlRef.current = null;
        return null;
      });
      setPdfLoading(false);
      setPdfError(null);
      return;
    }
    const seq = ++pdfRequestSeq.current;
    setPdfLoading(true);
    setPdfError(null);
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/vehicles/${vehicleId}/deal-jacket`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody),
        });
        if (seq !== pdfRequestSeq.current) return;
        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || "Unable to generate the PDF preview.");
        }
        const blob = await response.blob();
        if (seq !== pdfRequestSeq.current) return;
        const nextUrl = URL.createObjectURL(blob);
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
      } catch (error) {
        if (seq === pdfRequestSeq.current) {
          setPdfError(error instanceof Error ? error.message : "Unable to generate the PDF preview.");
        }
      } finally {
        if (seq === pdfRequestSeq.current) setPdfLoading(false);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [data, requestBody, requiresDealSelection, vehicleId]);

  const missingFields = useMemo(
    () =>
      DEAL_JACKET_SECTIONS.flatMap((section) =>
        section.fields
          .filter((field) => !String(fields[field.key] ?? "").trim())
          .map((field) => ({ section: section.title, key: field.key, label: field.label })),
      ),
    [fields],
  );

  const handleDealChange = (dealId: string) => {
    setSelectedDealId(dealId);
    setSaveNotice(null);
    setSaveError(null);
    void load(dealId || undefined);
  };

  const resetToRecords = async () => {
    if (data) {
      try {
        window.sessionStorage.removeItem(draftKey(vehicleId, data.dealId));
      } catch {
        // ignore storage errors
      }
    }
    setDraftRestored(false);
    await load(selectedDealId || undefined);
  };

  const downloadPdf = () => {
    if (!pdfUrl) return;
    const key = (data?.dealNumber || vin || "Vehicle").replace(/[^a-z0-9._-]+/gi, "_");
    const anchor = document.createElement("a");
    anchor.href = pdfUrl;
    anchor.download = `Deal_Jacket_${key}.pdf`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const saveToDocuments = async () => {
    if (saving || requiresDealSelection) return;
    setSaving(true);
    setSaveNotice(null);
    setSaveError(null);
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/deal-jacket/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        duplicate?: boolean;
        attachment?: { id?: string; version?: number | null; created_at?: string };
      };
      if (!response.ok) throw new Error(payload.error || "Unable to save the deal jacket.");
      if (payload.duplicate) {
        setSaveNotice("This exact deal jacket is already saved in Vehicle Documents. No duplicate was created.");
      } else {
        setSaveNotice(`Saved to Vehicle Documents as a Deal Jacket${payload.attachment?.version ? ` (version ${payload.attachment.version})` : ""}. Previous versions are preserved.`);
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Unable to save the deal jacket.");
    } finally {
      setSaving(false);
    }
  };

  const dealSelector = deals.length > 0 ? (
    <div className="card p-4" data-deal-jacket-deal-panel>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-900">Deal &amp; Customer</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {deals.length > 1
              ? "This vehicle has multiple deals. Select the correct deal before generating the jacket."
              : "Confirm the deal and customer shown on this jacket."}
          </p>
        </div>
        {requiresDealSelection ? <Badge tone="yellow">Deal selection required</Badge> : <Badge tone="green">Deal confirmed</Badge>}
      </div>
      <div className="mt-3">
        <label className="label" htmlFor="deal-jacket-deal-select">Deal for this jacket</label>
        <select
          id="deal-jacket-deal-select"
          className="input"
          value={selectedDealId}
          onChange={(event) => handleDealChange(event.target.value)}
          data-deal-jacket-deal-select
        >
          {deals.length > 1 ? <option value="">Select a deal...</option> : null}
          {deals.map((deal) => (
            <option key={deal.id} value={deal.id}>
              {deal.deal_number} — {deal.customer_name || "No customer linked"} — {deal.deal_date || "No deal date"}
            </option>
          ))}
        </select>
      </div>
      {selectedDeal ? (
        <dl className="mt-3 grid grid-cols-1 gap-2 text-xs min-[380px]:grid-cols-2">
          <div><dt className="font-semibold uppercase tracking-wide text-slate-400">Deal number</dt><dd className="font-medium text-slate-800">{selectedDeal.deal_number}</dd></div>
          <div><dt className="font-semibold uppercase tracking-wide text-slate-400">Customer</dt><dd className="font-medium text-slate-800">{selectedDeal.customer_name || "No customer linked"}</dd></div>
          <div><dt className="font-semibold uppercase tracking-wide text-slate-400">Location</dt><dd className="text-slate-800">{selectedDeal.dealership_location || "Not recorded"}</dd></div>
          <div><dt className="font-semibold uppercase tracking-wide text-slate-400">Deal date</dt><dd className="text-slate-800">{selectedDeal.deal_date || "Not recorded"}</dd></div>
        </dl>
      ) : deals.length === 0 ? (
        <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          No deal is linked to this vehicle. You can generate a vehicle-only jacket; applicable deal, buyer and payment fields stay blank.
        </p>
      ) : null}
      {data?.dealer ? (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700" data-deal-jacket-dealer>
          <p className="font-semibold text-slate-900">Dealer record auto-filled into acquisition fields</p>
          <dl className="mt-1.5 grid grid-cols-1 gap-1 min-[380px]:grid-cols-2">
            <div><dt className="inline font-semibold text-slate-500">Legal dealer name: </dt><dd className="inline">{data.dealer.legal_name}</dd></div>
            <div><dt className="inline font-semibold text-slate-500">Dealer number: </dt><dd className="inline">{data.dealer.dealer_number || "—"}</dd></div>
            <div><dt className="inline font-semibold text-slate-500">FI number: </dt><dd className="inline">{data.dealer.fi_number || "—"}</dd></div>
            <div><dt className="inline font-semibold text-slate-500">Vendor number: </dt><dd className="inline">{data.dealer.vendor_number || "—"}</dd></div>
            <div className="min-[380px]:col-span-2"><dt className="inline font-semibold text-slate-500">Address: </dt><dd className="inline">{[data.dealer.street_address, data.dealer.city, data.dealer.state, data.dealer.zip].filter(Boolean).join(", ") || "—"}</dd></div>
          </dl>
        </div>
      ) : null}
      {data?.buyerInfoRestricted ? (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-deal-jacket-buyer-restricted>
          Buyer details are hidden because your role cannot view customer information. Buyer fields stay blank.
        </p>
      ) : null}
    </div>
  ) : null;

  return (
    <div className="mx-auto min-w-0 max-w-7xl space-y-4" data-deal-jacket-page>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/vehicles/${vehicleId}`} className="inline-flex min-h-[40px] items-center text-sm font-medium text-brand-700 hover:text-brand-600" data-deal-jacket-back>
            ← Back to {vehicleLabel}
          </Link>
          <h1 className="break-words text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Print Deal Jacket</h1>
          <p className="mt-0.5 break-all text-xs text-slate-500">VIN {vin}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary btn-sm" onClick={() => void resetToRecords()} disabled={loading} data-deal-jacket-reset>
            Reset to current records
          </button>
        </div>
      </div>

      {loading ? (
        <div className="card p-6 text-sm text-slate-600" role="status">Loading deal jacket information...</div>
      ) : null}
      {loadError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert" data-deal-jacket-error>{loadError}</div>
      ) : null}

      {!loading && data ? (
        <>
          <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
            Preview corrections apply to this printout only. They do not change the vehicle, deal, customer or title records.
            {draftRestored ? " Your earlier unsaved preview draft was restored in this browser." : ""}
          </div>

          {dealSelector}

          {requiresDealSelection ? (
            <div className="card p-6 text-sm text-slate-600" data-deal-jacket-select-required>
              Select the deal above to build and preview the deal jacket. No PDF is generated until a deal is selected.
            </div>
          ) : (
            <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,410px)_minmax(0,1fr)]">
              <div className="min-w-0 space-y-4">
                <section className="card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">Missing information</h2>
                      <p className="mt-0.5 text-xs text-slate-500">Blank fields stay blank on the jacket. Nothing is invented.</p>
                    </div>
                    <Badge tone={missingFields.length > 0 ? "yellow" : "green"}>{missingFields.length} blank</Badge>
                  </div>
                  {missingFields.length === 0 ? (
                    <p className="mt-2 text-xs text-emerald-800" data-deal-jacket-missing>All mapped fields are populated.</p>
                  ) : (
                    <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto text-xs text-slate-700" data-deal-jacket-missing>
                      {missingFields.map((field) => (
                        <li key={field.key} className="flex items-start justify-between gap-2 border-b border-slate-100 pb-1 last:border-b-0">
                          <span>{field.label}</span>
                          <span className="shrink-0 text-slate-400">{field.section}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-2 text-[11px] text-slate-500">
                    To permanently update a source record, open{" "}
                    <Link href={`/vehicles/${vehicleId}`} className="font-semibold text-brand-700 hover:underline">the vehicle record</Link>
                    {selectedDeal?.customer_id ? (
                      <>
                        {" "}or <Link href={`/customers/${selectedDeal.customer_id}`} className="font-semibold text-brand-700 hover:underline">the customer record</Link>
                      </>
                    ) : null}.
                  </p>
                </section>

                {DEAL_JACKET_SECTIONS.map((section) => (
                  <section key={section.key} className="card p-4" data-deal-jacket-section={section.key}>
                    <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900">{section.title}</h2>
                    <div className="mt-3 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
                      {section.fields.map((field) => (
                        <div key={field.key} className={["buyerAddress", "purchasedFromTradeIn", "sellerAddress", "buyerEmail"].includes(field.key) ? "min-[420px]:col-span-2" : ""}>
                          <label className="label" htmlFor={`deal-jacket-field-${field.key}`}>{field.label}</label>
                          <input
                            id={`deal-jacket-field-${field.key}`}
                            className="input"
                            value={fields[field.key] ?? ""}
                            onChange={(event) => setFields((previous) => ({ ...previous, [field.key]: event.target.value }))}
                            maxLength={300}
                            data-deal-jacket-field={field.key}
                          />
                        </div>
                      ))}
                    </div>
                  </section>
                ))}

                <section className="card p-4" data-deal-jacket-section="checklist">
                  <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900">Document Checklist</h2>
                  <p className="mt-0.5 text-xs text-slate-500">Checked only when an associated uploaded document exists. Original title receipt is never inferred from a scan.</p>
                  <div className="mt-3 space-y-2">
                    {data.checklist.map((item) => {
                      const status = checklist[item.key] ?? item.status;
                      return (
                        <div key={item.key} className="rounded-lg border border-slate-200 p-2.5" data-deal-jacket-checklist-item={item.key}>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-800">{item.label}</p>
                              <p className="mt-0.5 text-[11px] text-slate-500">{item.detail}</p>
                            </div>
                            <StatusBadge status={status} />
                          </div>
                          <div className="mt-2">
                            <label className="sr-only" htmlFor={`deal-jacket-checklist-${item.key}`}>Checklist status for {item.label}</label>
                            <select
                              id={`deal-jacket-checklist-${item.key}`}
                              className="input"
                              value={status}
                              onChange={(event) => setChecklist((previous) => ({ ...previous, [item.key]: event.target.value as DealJacketChecklistStatus }))}
                              data-deal-jacket-checklist={item.key}
                            >
                              {(Object.keys(DEAL_JACKET_STATUS_LABELS) as DealJacketChecklistStatus[]).map((option) => (
                                <option key={option} value={option}>{DEAL_JACKET_STATUS_LABELS[option]}</option>
                              ))}
                            </select>
                          </div>
                          {item.documents.length > 0 ? (
                            <ul className="mt-2 space-y-1 text-[11px]">
                              {item.documents.map((doc) => (
                                <li key={doc.id}>
                                  <a href={`/api/attachments/${doc.id}/file`} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-brand-700 hover:underline">
                                    {doc.original_filename}
                                  </a>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section className="card p-4" data-deal-jacket-section="review">
                  <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900">Final File Review</h2>
                  <p className="mt-0.5 text-xs text-slate-500">Mark only confirmed statuses. These boxes stay unchecked until confirmed.</p>
                  <div className="mt-3 space-y-2">
                    {DEAL_JACKET_REVIEW_ITEMS.map((item) => (
                      <label key={item.key} className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-slate-300"
                          checked={Boolean(review[item.key])}
                          onChange={(event) => setReview((previous) => ({ ...previous, [item.key]: event.target.checked }))}
                          data-deal-jacket-review={item.key}
                        />
                        {item.label}
                      </label>
                    ))}
                  </div>
                </section>

                <section className="card p-4" data-deal-jacket-section="notes">
                  <label className="text-sm font-bold uppercase tracking-wide text-slate-900" htmlFor="deal-jacket-notes">Notes / Exceptions / Follow-Up</label>
                  <p className="mt-0.5 text-xs text-slate-500">Includes deal, vehicle, title, open exception and follow-up information. The PDF wraps this text inside the notes area.</p>
                  <textarea
                    id="deal-jacket-notes"
                    className="input mt-2 min-h-[120px] resize-y"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    maxLength={1800}
                    data-deal-jacket-notes
                  />
                </section>
              </div>

              <div className="min-w-0 space-y-3">
                <section className="card p-4 lg:sticky lg:top-4" data-deal-jacket-preview>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">Official VIP Motors Preview</h2>
                      <p className="mt-0.5 text-xs text-slate-500">One-page landscape US Letter PDF (11 × 8.5 in). Preview updates after you edit fields.</p>
                    </div>
                    <Badge tone={pdfLoading ? "blue" : pdfError ? "red" : "green"}>
                      {pdfLoading ? "Updating preview..." : pdfError ? "Preview error" : "Preview ready"}
                    </Badge>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className="btn-primary btn-sm" onClick={downloadPdf} disabled={!pdfUrl || pdfLoading} data-deal-jacket-download>
                      Download PDF
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => {
                        if (pdfUrl) window.open(pdfUrl, "_blank", "noopener,noreferrer");
                      }}
                      disabled={!pdfUrl || pdfLoading}
                      data-deal-jacket-open
                    >
                      Open full-screen PDF
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => {
                        if (pdfUrl) {
                          const frame = document.querySelector<HTMLIFrameElement>("[data-deal-jacket-pdf-frame]");
                          if (frame?.contentWindow) {
                            frame.contentWindow.focus();
                            frame.contentWindow.print();
                          } else {
                            window.open(pdfUrl, "_blank", "noopener,noreferrer");
                          }
                        }
                      }}
                      disabled={!pdfUrl || pdfLoading}
                      data-deal-jacket-print
                    >
                      Print
                    </button>
                    {permissions.canSave ? (
                      <button type="button" className="btn-secondary btn-sm" onClick={() => void saveToDocuments()} disabled={saving || pdfLoading || !pdfUrl} data-deal-jacket-save>
                        {saving ? "Saving..." : "Save to Vehicle Documents"}
                      </button>
                    ) : null}
                  </div>

                  {permissions.canSave ? (
                    <p className="mt-2 text-[11px] text-slate-500">
                      Saving uses private document storage, associates this jacket with the vehicle{selectedDeal ? " and selected deal" : ""}, category Deal Jacket, generating user and date. Duplicate content is reused; changed content is saved as a new version.
                    </p>
                  ) : (
                    <p className="mt-2 text-[11px] text-slate-500">Your role can preview and download, but cannot save documents to Vehicle Documents.</p>
                  )}

                  {saveNotice ? (
                    <div role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900" data-deal-jacket-save-notice>
                      {saveNotice}{" "}
                      <Link href={`/vehicles/${vehicleId}?tab=documents#vehicle-document-library`} className="font-semibold underline">Open Vehicle Documents</Link>
                    </div>
                  ) : null}
                  {saveError ? (
                    <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" data-deal-jacket-save-error>{saveError}</div>
                  ) : null}
                  {pdfError ? (
                    <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" data-deal-jacket-pdf-error>{pdfError}</div>
                  ) : null}

                  <div className="mt-3 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                    {pdfUrl ? (
                      <iframe
                        title="Deal jacket PDF preview"
                        src={`${pdfUrl}#toolbar=1&navpanes=0&view=FitH`}
                        className="h-[70vh] min-h-[420px] w-full bg-white lg:h-[calc(100vh-260px)] lg:min-h-[620px]"
                        data-deal-jacket-pdf-frame
                      />
                    ) : (
                      <div className="flex h-[420px] items-center justify-center p-6 text-center text-sm text-slate-500">
                        {pdfLoading ? "Generating PDF preview..." : "PDF preview is not available yet."}
                      </div>
                    )}
                  </div>
                </section>
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
