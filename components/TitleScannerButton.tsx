"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Badge } from "./Badge";
import { AlertIcon, CheckCircleIcon, UploadIcon, XIcon } from "./Icons";
import { QuickLocationUpdate } from "./QuickLocationUpdate";
import { US_STATES } from "@/lib/constants";
import type { ScanFields, ScanMatch, ScanMatchResult } from "@/lib/title-scan";

type ScanImage = {
  id: string;
  file: File;
  preview: string;
};

type EditableFields = {
  vin: string;
  title_number: string;
  issuing_state: string;
  year: string;
  make: string;
  model: string;
  owner_name: string;
  dealer_name: string;
  issue_date: string;
  other_text: string;
};

function editableFromFields(fields: ScanFields): EditableFields {
  return {
    vin: fields.vin ?? "",
    title_number: fields.title_number ?? "",
    issuing_state: fields.issuing_state ?? "",
    year: fields.year ? String(fields.year) : "",
    make: fields.make ?? "",
    model: fields.model ?? "",
    owner_name: fields.owner_name ?? "",
    dealer_name: fields.dealer_name ?? "",
    issue_date: fields.issue_date ?? "",
    other_text: Object.entries(fields.other_identifiers ?? {})
      .map(([key, value]) => `${key.replace(/_/g, " ")}: ${value}`)
      .join("\n"),
  };
}

function fieldsFromEditable(editable: EditableFields, original: ScanFields | null): ScanFields {
  const other: Record<string, string> = {};
  for (const line of editable.other_text.split("\n")) {
    const index = line.indexOf(":");
    if (index > 0) {
      const key = line.slice(0, index).trim().replace(/\s+/g, "_").toLowerCase();
      const value = line.slice(index + 1).trim();
      if (key && value) other[key] = value;
    }
  }
  return {
    vin: editable.vin.trim().toUpperCase() || null,
    title_number: editable.title_number.trim() || null,
    issuing_state: editable.issuing_state.trim().toUpperCase() || null,
    year: /^\d{4}$/.test(editable.year.trim()) ? Number(editable.year.trim()) : null,
    make: editable.make.trim() || null,
    model: editable.model.trim() || null,
    owner_name: editable.owner_name.trim() || null,
    dealer_name: editable.dealer_name.trim() || null,
    issue_date: editable.issue_date.trim() || null,
    other_identifiers: other,
    raw_text: original?.raw_text ?? "",
    confidence: original?.confidence ?? 0,
    warnings: original?.warnings ?? [],
  };
}

function MatchCard({
  match,
  images,
  attaching,
  attachedCount,
  onAttach,
}: {
  match: ScanMatch;
  images: ScanImage[];
  attaching: boolean;
  attachedCount: number;
  onAttach: (match: ScanMatch) => void;
}) {
  const differing = match.differences.filter((difference) => difference.differs);
  return (
    <article className={`rounded-xl border p-3 sm:p-4 ${match.exact ? "border-amber-300 bg-amber-50/40" : "border-slate-200 bg-white"}`} data-scan-match={match.kind}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={match.exact ? "yellow" : "slate"}>{match.exact ? "Exact match" : "Possible match"}</Badge>
            <Badge tone={match.kind === "title_record" ? "blue" : "purple"}>{match.kind === "title_record" ? "Title record" : "Vehicle"}</Badge>
          </div>
          <h4 className="mt-2 break-words text-base font-bold text-slate-900">{match.label}</h4>
          <p className="break-all font-mono text-xs text-slate-600">VIN {match.vin}</p>
          <p className="mt-0.5 text-xs text-slate-500">{match.match_reason}</p>
        </div>
        <Link href={`/vehicles/${match.vehicle_id}`} className="btn-secondary btn-sm" target="_blank" rel="noopener noreferrer">
          Open vehicle / title record
        </Link>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title status</dt><dd className="mt-0.5 text-slate-800">{match.title_status ?? "—"}</dd></div>
        <div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Processing</dt><dd className="mt-0.5 text-slate-800">{match.processing_status ?? "—"}</dd></div>
        <div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Title number</dt><dd className="mt-0.5 break-all text-slate-800">{match.title_number || "—"}{match.title_state ? ` (${match.title_state})` : ""}</dd></div>
        <div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Physical location</dt><dd className="mt-0.5 text-slate-800">{match.physical_location || "Unknown / Needs Verification"}</dd></div>
        <div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Custodian</dt><dd className="mt-0.5 text-slate-800">{match.physical_custodian || "—"}</dd></div>
        <div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Physical verified</dt><dd className="mt-0.5 text-slate-800">{match.physical_location_verified ? "Verified" : "Not verified"}</dd></div>
        <div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Vehicle status</dt><dd className="mt-0.5 text-slate-800">{match.vehicle_status}</dd></div>
        <div><dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dealership</dt><dd className="mt-0.5 text-slate-800">{match.dealership_location || "Unassigned"}</dd></div>
      </dl>

      <div className="mt-3">
        <p className="text-xs font-semibold text-slate-700">
          Differences between scan and stored record {differing.length > 0 ? `(${differing.length} differ)` : "(no scanned differences)"}
        </p>
        {match.differences.length === 0 ? (
          <p className="mt-1 text-xs text-slate-500">No comparable fields were read from the scan.</p>
        ) : (
          <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full min-w-[420px] text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-2.5 py-2">Field</th><th className="px-2.5 py-2">Scanned (suggested)</th><th className="px-2.5 py-2">Stored</th><th className="px-2.5 py-2">Result</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {match.differences.map((difference) => (
                  <tr key={difference.field} className={difference.differs ? "bg-amber-50" : ""}>
                    <td className="px-2.5 py-2 font-medium text-slate-700">{difference.label}</td>
                    <td className="break-all px-2.5 py-2 text-slate-700">{difference.scanned}</td>
                    <td className="break-all px-2.5 py-2 text-slate-700">{difference.stored}</td>
                    <td className="whitespace-nowrap px-2.5 py-2 font-semibold">{difference.differs ? <span className="text-amber-800">Differs</span> : <span className="text-emerald-700">Matches</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {differing.length > 0 ? (
          <p className="mt-2 text-[11px] text-amber-800">Stored information was not changed. Attaching the scan does not overwrite any vehicle or title field.</p>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary btn-sm" onClick={() => onAttach(match)} disabled={attaching || images.length === 0}>
          {attaching ? "Attaching…" : attachedCount > 0 ? `Attach scan again (${attachedCount} attached)` : "Attach scan to this record"}
        </button>
        {attachedCount > 0 ? (
          <span role="status" className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700"><CheckCircleIcon className="h-3.5 w-3.5" /> {attachedCount} scan image{attachedCount === 1 ? "" : "s"} attached to the existing record.</span>
        ) : null}
        {match.title_record_id ? (
          <QuickLocationUpdate
            vehicleId={match.vehicle_id}
            titleRecordId={match.title_record_id}
            currentLocation={match.physical_location || match.title_location}
            currentCustodian={match.physical_custodian || match.title_holder}
            label="Update Physical Location"
          />
        ) : null}
      </div>
    </article>
  );
}

export function TitleScannerButton({
  className = "btn-primary",
  label = "Scan Title",
}: {
  className?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [images, setImages] = useState<ScanImage[]>([]);
  const [fields, setFields] = useState<EditableFields | null>(null);
  const [originalFields, setOriginalFields] = useState<ScanFields | null>(null);
  const [imageMeta, setImageMeta] = useState<Array<{ name: string; confidence: number; text: string }>>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [matchResult, setMatchResult] = useState<ScanMatchResult | null>(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [matchLoading, setMatchLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attachingKey, setAttachingKey] = useState<string | null>(null);
  const [attachedCounts, setAttachedCounts] = useState<Record<string, number>>({});
  const [confirmedPossible, setConfirmedPossible] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const retakeIndexRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  function revokeAll(list: ScanImage[]) {
    for (const image of list) URL.revokeObjectURL(image.preview);
  }

  function closeDialog() {
    setOpen(false);
    setFields(null);
    setOriginalFields(null);
    setMatchResult(null);
    setWarnings([]);
    setError(null);
    setConfirmedPossible(false);
    setAttachedCounts({});
    revokeAll(images);
    setImages([]);
  }

  function addFiles(fileList: FileList | null, mode: "append" | "replace") {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/tiff", "image/bmp"];
    const valid = incoming.filter((file) => allowed.includes(file.type.toLowerCase()) && file.size > 0 && file.size <= 15 * 1024 * 1024);
    if (valid.length === 0) {
      setError("Choose JPEG, PNG, WebP, TIFF or BMP title images up to 15 MB each.");
      return;
    }
    setError(null);
    if (mode === "replace" && retakeIndexRef.current !== null) {
      const index = retakeIndexRef.current;
      retakeIndexRef.current = null;
      setImages((current) => {
        const next = [...current];
        const old = next[index];
        if (old) URL.revokeObjectURL(old.preview);
        next[index] = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          file: valid[0],
          preview: URL.createObjectURL(valid[0]),
        };
        return next;
      });
      return;
    }
    setImages((current) => {
      const remaining = Math.max(0, 6 - current.length);
      const additions = valid.slice(0, remaining).map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        preview: URL.createObjectURL(file),
      }));
      if (valid.length > remaining) setError("A scan can include up to 6 title images. Extra images were not added.");
      return [...current, ...additions];
    });
  }

  function removeImage(index: number) {
    setImages((current) => {
      const next = [...current];
      const [removed] = next.splice(index, 1);
      if (removed) URL.revokeObjectURL(removed.preview);
      return next;
    });
  }

  function retake(index: number) {
    retakeIndexRef.current = index;
    cameraInputRef.current?.click();
  }

  async function runScan() {
    if (images.length === 0) {
      setError("Add or take at least one title image first.");
      return;
    }
    setOcrLoading(true);
    setError(null);
    setMatchResult(null);
    setConfirmedPossible(false);
    setAttachedCounts({});
    try {
      const form = new FormData();
      for (const image of images) form.append("files", image.file, image.file.name);
      const response = await fetch("/api/title-scan/ocr", { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as {
        fields?: ScanFields;
        images?: Array<{ name: string; confidence: number; text: string }>;
        error?: string;
      };
      if (!response.ok || !data.fields) {
        throw new Error(data.error ?? "OCR could not read the title images.");
      }
      setOriginalFields(data.fields);
      setFields(editableFromFields(data.fields));
      setWarnings(data.fields.warnings ?? []);
      setImageMeta(data.images ?? []);
      await searchMatches(data.fields);
    } catch (err) {
      setError(err instanceof Error ? err.message : "OCR could not read the title images.");
    } finally {
      setOcrLoading(false);
    }
  }

  async function searchMatches(fieldsOverride?: ScanFields) {
    if (!fields && !fieldsOverride) return;
    const scanned = fieldsOverride ?? fieldsFromEditable(fields as EditableFields, originalFields);
    if (!scanned.vin && !scanned.title_number && !(scanned.year && (scanned.make || scanned.model))) {
      setMatchResult(null);
      setError("Enter a VIN, title number or vehicle year/make/model before searching for matches.");
      return;
    }
    setMatchLoading(true);
    setError(null);
    setConfirmedPossible(false);
    try {
      const response = await fetch("/api/title-scan/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: scanned }),
      });
      const data = (await response.json().catch(() => ({}))) as Partial<ScanMatchResult> & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Unable to search existing records.");
      setMatchResult(data as ScanMatchResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to search existing records.");
    } finally {
      setMatchLoading(false);
    }
  }

  async function attachScan(match: ScanMatch) {
    if (images.length === 0) return;
    const key = `${match.kind}:${match.id}`;
    setAttachingKey(key);
    setError(null);
    try {
      const entityType = match.title_record_id ? "title_record" : "vehicle";
      const entityId = match.title_record_id || match.vehicle_id;
      let count = 0;
      for (const image of images) {
        const form = new FormData();
        form.set("entityType", entityType);
        form.set("entityId", entityId);
        form.set("file", image.file, image.file.name);
        form.set("category", "supporting_document");
        form.set("documentType", "title_scan");
        form.set("documentNotes", `Original scanned title image (OCR suggested, not verified legal data). Match: ${match.match_reason}.`);
        const response = await fetch("/api/attachments", { method: "POST", body: form });
        const data = (await response.json().catch(() => ({}))) as { attachment?: { id: string }; error?: string };
        if (!response.ok || !data.attachment) throw new Error(data.error ?? "Unable to attach the scan to the existing record.");
        count += 1;
      }
      setAttachedCounts((current) => ({ ...current, [key]: (current[key] ?? 0) + count }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to attach the scan to the existing record.");
    } finally {
      setAttachingKey(null);
    }
  }

  function newFormHref(): string {
    if (!fields) return "/vehicles/new";
    const scanned = fieldsFromEditable(fields, originalFields);
    const params = new URLSearchParams();
    if (scanned.vin) params.set("vin", scanned.vin);
    if (scanned.year) params.set("year", String(scanned.year));
    if (scanned.make) params.set("make", scanned.make);
    if (scanned.model) params.set("model", scanned.model);
    if (scanned.title_number) params.set("title_number", scanned.title_number);
    if (scanned.issuing_state) params.set("title_state", scanned.issuing_state);
    if (scanned.owner_name) params.set("owner_name", scanned.owner_name);
    if (scanned.dealer_name) params.set("dealer_name", scanned.dealer_name);
    if (scanned.issue_date) params.set("issue_date", scanned.issue_date);
    params.set("from_scan", "1");
    return `/vehicles/new?${params.toString()}`;
  }

  const hasExact = (matchResult?.exact.length ?? 0) > 0;
  const hasPossible = (matchResult?.possible.length ?? 0) > 0;
  const canPrefillNew = Boolean(matchResult) && !hasExact && (!hasPossible || confirmedPossible);

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} data-scan-title-button>
        <UploadIcon className="h-4 w-4" /> {label}
      </button>
      {open ? (
        <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto px-2 py-3 sm:px-4 sm:py-6">
          <button type="button" aria-label="Close title scanner" className="fixed inset-0 bg-slate-900/60" onClick={closeDialog} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Scan Title"
            className="relative my-auto w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-3 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 sm:text-xl">Scan Title</h2>
                <p className="mt-0.5 text-xs text-slate-500">Take photos or upload title images, extract fields with OCR, and check for existing VIP Motors records before creating anything.</p>
              </div>
              <button type="button" className="icon-button" onClick={closeDialog} aria-label="Close title scanner"><XIcon className="h-4 w-4" /></button>
            </div>

            <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
              OCR results are suggested information, not verified legal data. Original scans are stored only in VIP Motors private document storage when you attach them to a record.
            </div>

            {error ? <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}

            {!fields ? (
              <div className="mt-4 space-y-4">
                <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-4 text-center">
                  <p className="text-sm font-semibold text-slate-800">Add title images</p>
                  <p className="mt-1 text-xs text-slate-500">On mobile, use the camera. Upload multiple images when the title has a front and back or extra attachments. Up to 6 images.</p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:justify-center">
                    <button type="button" className="btn-primary w-full sm:w-auto" onClick={() => { retakeIndexRef.current = null; cameraInputRef.current?.click(); }} disabled={images.length >= 6}>
                      <UploadIcon className="h-4 w-4" /> Take Photo
                    </button>
                    <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => { retakeIndexRef.current = null; uploadInputRef.current?.click(); }} disabled={images.length >= 6}>
                      <UploadIcon className="h-4 w-4" /> Upload Images
                    </button>
                  </div>
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="sr-only"
                    data-scan-camera-input
                    onChange={(event) => {
                      const replacing = retakeIndexRef.current !== null;
                      addFiles(event.target.files, replacing ? "replace" : "append");
                      event.target.value = "";
                    }}
                  />
                  <input
                    ref={uploadInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/tiff,image/bmp"
                    multiple
                    className="sr-only"
                    data-scan-upload-input
                    onChange={(event) => {
                      addFiles(event.target.files, "append");
                      event.target.value = "";
                    }}
                  />
                </div>

                {images.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                    {images.map((image, index) => (
                      <figure key={image.id} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={image.preview} alt={`Title image ${index + 1} preview`} className="h-36 w-full bg-slate-100 object-contain" />
                        <figcaption className="p-2">
                          <p className="truncate text-xs font-medium text-slate-700">{image.file.name}</p>
                          <div className="mt-2 flex gap-2">
                            <button type="button" className="btn-secondary btn-sm flex-1" onClick={() => retake(index)}>Retake</button>
                            <button type="button" className="btn-secondary btn-sm flex-1" onClick={() => removeImage(index)}>Remove</button>
                          </div>
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                ) : null}

                <button type="button" className="btn-primary w-full" onClick={runScan} disabled={ocrLoading || images.length === 0}>
                  {ocrLoading ? "Reading title images… This can take a moment." : `Scan Title${images.length > 1 ? ` (${images.length} images)` : ""}`}
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="flex flex-wrap gap-2">
                  {images.map((image, index) => (
                    <div key={image.id} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={image.preview} alt={`Title scan preview ${index + 1}`} className="h-10 w-10 rounded object-cover" />
                      <button type="button" className="text-[11px] font-semibold text-brand-700" onClick={() => retake(index)}>Retake</button>
                    </div>
                  ))}
                  <button type="button" className="btn-secondary btn-sm" onClick={() => { setFields(null); setMatchResult(null); setError(null); }}>Add / retake images</button>
                </div>

                {warnings.length > 0 ? (
                  <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    {warnings.map((warning) => <li key={warning} className="flex gap-1.5"><AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />{warning}</li>)}
                  </ul>
                ) : null}

                <section>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">Review extracted title information</h3>
                    {originalFields ? <span className="text-[11px] text-slate-500">OCR confidence {originalFields.confidence}%</span> : null}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">Correct anything that OCR misread. These fields are suggestions until you confirm them.</p>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div><label htmlFor="scan-vin" className="label">VIN</label><input id="scan-vin" className="input font-mono uppercase" value={fields.vin} onChange={(event) => setFields({ ...fields, vin: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} maxLength={17} /></div>
                    <div><label htmlFor="scan-title-number" className="label">Title number</label><input id="scan-title-number" className="input" value={fields.title_number} onChange={(event) => setFields({ ...fields, title_number: event.target.value })} /></div>
                    <div>
                      <label htmlFor="scan-state" className="label">Issuing state</label>
                      <select id="scan-state" className="input" value={fields.issuing_state} onChange={(event) => setFields({ ...fields, issuing_state: event.target.value })}>
                        <option value="">Not read</option>
                        {US_STATES.map((state) => <option key={state.code} value={state.code}>{state.code} — {state.name}</option>)}
                      </select>
                    </div>
                    <div><label htmlFor="scan-year" className="label">Year</label><input id="scan-year" className="input" inputMode="numeric" value={fields.year} onChange={(event) => setFields({ ...fields, year: event.target.value.replace(/\D/g, "").slice(0, 4) })} /></div>
                    <div><label htmlFor="scan-make" className="label">Make</label><input id="scan-make" className="input" value={fields.make} onChange={(event) => setFields({ ...fields, make: event.target.value })} /></div>
                    <div><label htmlFor="scan-model" className="label">Model</label><input id="scan-model" className="input" value={fields.model} onChange={(event) => setFields({ ...fields, model: event.target.value })} /></div>
                    <div><label htmlFor="scan-owner" className="label">Owner name (suggested)</label><input id="scan-owner" className="input" value={fields.owner_name} onChange={(event) => setFields({ ...fields, owner_name: event.target.value })} /></div>
                    <div><label htmlFor="scan-dealer" className="label">Dealer information (suggested)</label><input id="scan-dealer" className="input" value={fields.dealer_name} onChange={(event) => setFields({ ...fields, dealer_name: event.target.value })} /></div>
                    <div><label htmlFor="scan-issue-date" className="label">Issue date (suggested)</label><input id="scan-issue-date" className="input" value={fields.issue_date} onChange={(event) => setFields({ ...fields, issue_date: event.target.value })} placeholder="YYYY-MM-DD" /></div>
                  </div>
                  <div className="mt-3">
                    <label htmlFor="scan-other" className="label">Other title identifiers</label>
                    <textarea id="scan-other" className="input min-h-[60px] font-mono text-xs" value={fields.other_text} onChange={(event) => setFields({ ...fields, other_text: event.target.value })} placeholder="body type: SEDAN" />
                  </div>
                  {originalFields?.raw_text ? (
                    <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs">
                      <summary className="cursor-pointer font-semibold text-slate-700">OCR raw text</summary>
                      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-slate-600">{originalFields.raw_text}</pre>
                    </details>
                  ) : null}
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <button type="button" className="btn-primary" onClick={() => searchMatches()} disabled={matchLoading}>{matchLoading ? "Searching existing records…" : "Search for Matches"}</button>
                    <span className="self-center text-xs text-slate-500">Searches title records by VIN and title number + issuing state, and vehicles by VIN.</span>
                  </div>
                </section>

                {matchLoading ? <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">Searching existing vehicles and title records…</div> : null}

                {matchResult ? (
                  <section className="space-y-3" data-scan-results>
                    <div className={`rounded-lg border px-3 py-2 text-sm ${hasExact ? "border-amber-300 bg-amber-50 text-amber-950" : hasPossible ? "border-sky-200 bg-sky-50 text-sky-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
                      <p className="font-semibold">{hasExact ? "Existing record found" : hasPossible ? "Possible matches found" : "No matching record found"}</p>
                      <p className="mt-0.5 text-xs">{matchResult.message}</p>
                    </div>

                    {hasExact ? (
                      <div>
                        <h3 className="mb-2 text-sm font-bold text-slate-900">Exact matches ({matchResult.exact.length})</h3>
                        <div className="space-y-3">
                          {matchResult.exact.map((match) => (
                            <MatchCard key={`${match.kind}:${match.id}`} match={match} images={images} attaching={attachingKey === `${match.kind}:${match.id}`} attachedCount={attachedCounts[`${match.kind}:${match.id}`] ?? 0} onAttach={attachScan} />
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {hasPossible ? (
                      <div>
                        <h3 className="mb-2 text-sm font-bold text-slate-900">Possible matches ({matchResult.possible.length})</h3>
                        <div className="space-y-3">
                          {matchResult.possible.map((match) => (
                            <MatchCard key={`${match.kind}:${match.id}`} match={match} images={images} attaching={attachingKey === `${match.kind}:${match.id}`} attachedCount={attachedCounts[`${match.kind}:${match.id}`] ?? 0} onAttach={attachScan} />
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {hasExact ? (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        Existing records were found. Open the correct record and attach the scan there or update its physical location. A new vehicle/title is not offered while exact matches exist.
                      </p>
                    ) : (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
                        <h3 className="text-sm font-bold text-slate-900">No exact record exists</h3>
                        {hasPossible ? (
                          <label className="mt-2 flex items-start gap-2 text-xs text-slate-700">
                            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={confirmedPossible} onChange={(event) => setConfirmedPossible(event.target.checked)} data-scan-confirm-different />
                            <span>I reviewed every possible match above and confirmed this scanned title is a different vehicle. Creating a new record must not duplicate an existing vehicle or title.</span>
                          </label>
                        ) : (
                          <p className="mt-1 text-xs text-slate-600">Review the extracted information against the title images, then open the existing Add Vehicle form with these values prefilled. Saving still runs the normal duplicate-VIN checks.</p>
                        )}
                        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                          {canPrefillNew ? (
                            <Link href={newFormHref()} className="btn-primary w-full sm:w-auto" data-scan-prefill-link onClick={closeDialog}>
                              Prefill Add Vehicle form
                            </Link>
                          ) : (
                            <button type="button" className="btn-primary w-full sm:w-auto" disabled title="Confirm possible matches before creating a new record">Prefill Add Vehicle form</button>
                          )}
                          <span className="text-[11px] text-slate-500">
                            The new form opens with the corrected scan values. Save the vehicle there, then attach the original scan from the new record. Title status and legal ownership are not set from OCR.
                          </span>
                        </div>
                      </div>
                    )}
                  </section>
                ) : null}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
