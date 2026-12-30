"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "./Badge";
import { AlertIcon, CheckCircleIcon, FileIcon, UploadIcon, XIcon } from "./Icons";
import { QuickLocationUpdate } from "./QuickLocationUpdate";
import { US_STATES } from "@/lib/constants";
import type { ScanFields, ScanMatch, ScanMatchResult, ScanTitleCandidate, TitleScanPage } from "@/lib/title-scan";

type ScanFileItem = {
  id: string;
  file: File;
  preview: string;
};

type EditableKey =
  | "vin"
  | "title_number"
  | "issuing_state"
  | "year"
  | "make"
  | "model"
  | "body_type"
  | "color"
  | "plate"
  | "odometer"
  | "owner_name"
  | "previous_owner"
  | "dealer_name"
  | "lienholder"
  | "assignment_info"
  | "issue_date";

type EditableFields = Record<EditableKey, string> & { other_text: string };

type TitleDraft = {
  id: string;
  label: string;
  page_numbers: number[];
  warnings: string[];
  original: ScanFields;
  originalEditable: EditableFields;
  fields: EditableFields;
  manualFields: EditableKey[];
};

type TransactionOption = { id: string; transaction_type?: string | null; transaction_date?: string | null };

type FieldDef = {
  key: EditableKey;
  label: string;
  id: string;
  kind?: "state" | "numeric" | "mono";
  placeholder?: string;
};

const FIELD_DEFS: FieldDef[] = [
  { key: "vin", label: "VIN", id: "scan-vin", kind: "mono" },
  { key: "title_number", label: "Title number", id: "scan-title-number" },
  { key: "issuing_state", label: "Issuing state", id: "scan-state", kind: "state" },
  { key: "year", label: "Year", id: "scan-year", kind: "numeric" },
  { key: "make", label: "Make", id: "scan-make" },
  { key: "model", label: "Model", id: "scan-model" },
  { key: "body_type", label: "Body type", id: "scan-body-type" },
  { key: "color", label: "Color", id: "scan-color" },
  { key: "plate", label: "Plate", id: "scan-plate" },
  { key: "odometer", label: "Odometer reading", id: "scan-odometer" },
  { key: "owner_name", label: "Owner name", id: "scan-owner" },
  { key: "previous_owner", label: "Previous owner", id: "scan-previous-owner" },
  { key: "dealer_name", label: "Dealer name", id: "scan-dealer" },
  { key: "lienholder", label: "Lienholder", id: "scan-lienholder" },
  { key: "assignment_info", label: "Assignment information", id: "scan-assignment" },
  { key: "issue_date", label: "Title issue date", id: "scan-issue-date", placeholder: "YYYY-MM-DD" },
];

const EXPLICIT_OTHER_KEYS = new Set(["body_type", "color", "plate", "odometer"]);

function editableFromFields(fields: ScanFields): EditableFields {
  return {
    vin: fields.vin ?? "",
    title_number: fields.title_number ?? "",
    issuing_state: fields.issuing_state ?? "",
    year: fields.year ? String(fields.year) : "",
    make: fields.make ?? "",
    model: fields.model ?? "",
    body_type: fields.body_type ?? "",
    color: fields.color ?? "",
    plate: fields.plate ?? "",
    odometer: fields.odometer ?? "",
    owner_name: fields.owner_name ?? "",
    previous_owner: fields.previous_owner ?? "",
    dealer_name: fields.dealer_name ?? "",
    lienholder: fields.lienholder ?? "",
    assignment_info: fields.assignment_info ?? "",
    issue_date: fields.issue_date ?? "",
    other_text: Object.entries(fields.other_identifiers ?? {})
      .filter(([key]) => !EXPLICIT_OTHER_KEYS.has(key))
      .map(([key, value]) => `${key.replace(/_/g, " ")}: ${value}`)
      .join("\n"),
  };
}

function fieldsFromEditable(editable: EditableFields, original: ScanFields, manualFields: EditableKey[]): ScanFields {
  const other: Record<string, string> = {};
  for (const key of ["body_type", "color", "plate", "odometer"] as const) {
    if (editable[key].trim()) other[key] = editable[key].trim();
  }
  for (const line of editable.other_text.split("\n")) {
    const index = line.indexOf(":");
    if (index > 0) {
      const key = line.slice(0, index).trim().replace(/\s+/g, "_").toLowerCase();
      const value = line.slice(index + 1).trim();
      if (key && value) other[key] = value;
    }
  }
  const fieldConfidence: Record<string, number> = { ...(original.field_confidence ?? {}) };
  const fieldMethod: Record<string, "text" | "ocr" | "manual" | null> = { ...(original.field_method ?? {}) };
  const manualSet = new Set<string>(manualFields);
  if (editable.other_text !== editableFromFields(original).other_text) manualSet.add("other_identifiers");
  for (const key of manualSet) {
    fieldConfidence[key] = 100;
    fieldMethod[key] = "manual";
  }
  return {
    vin: editable.vin.trim().toUpperCase() || null,
    title_number: editable.title_number.trim() || null,
    issuing_state: editable.issuing_state.trim().toUpperCase() || null,
    year: /^\d{4}$/.test(editable.year.trim()) ? Number(editable.year.trim()) : null,
    make: editable.make.trim() || null,
    model: editable.model.trim() || null,
    body_type: editable.body_type.trim() || null,
    color: editable.color.trim() || null,
    plate: editable.plate.trim() || null,
    odometer: editable.odometer.trim() || null,
    owner_name: editable.owner_name.trim() || null,
    previous_owner: editable.previous_owner.trim() || null,
    dealer_name: editable.dealer_name.trim() || null,
    lienholder: editable.lienholder.trim() || null,
    assignment_info: editable.assignment_info.trim() || null,
    issue_date: editable.issue_date.trim() || null,
    other_identifiers: other,
    field_confidence: fieldConfidence,
    field_method: fieldMethod,
    raw_text: original.raw_text ?? "",
    confidence: original.confidence ?? 0,
    warnings: original.warnings ?? [],
  };
}

function isPdfFile(file: File): boolean {
  return file.type.toLowerCase() === "application/pdf" || /\.pdf$/i.test(file.name);
}

function statusBadge(draft: TitleDraft, key: EditableKey, confirmed: boolean): { label: string; tone: "slate" | "yellow" | "blue" | "green" | "purple"; lowConfidence: boolean } {
  const value = draft.fields[key].trim();
  if (!value) return { label: "Missing", tone: "slate", lowConfidence: false };
  const manual = draft.manualFields.includes(key) || draft.original.field_method?.[key] === "manual";
  const confidence = draft.original.field_confidence?.[key];
  const lowConfidence = !manual && typeof confidence === "number" && confidence > 0 && confidence < 70;
  if (confirmed) {
    return { label: lowConfidence ? "Confirmed · low confidence" : "Confirmed", tone: lowConfidence ? "yellow" : "green", lowConfidence };
  }
  if (manual) return { label: "Corrected", tone: "blue", lowConfidence: false };
  if (lowConfidence) return { label: "Needs review", tone: "yellow", lowConfidence: true };
  return { label: "Extracted", tone: "blue", lowConfidence: false };
}

function pageSourceLabel(page: TitleScanPage): string {
  if (page.blank) return "Blank page";
  if (page.duplicate_of !== null) return `Duplicate of page ${page.duplicate_of}`;
  if (page.source === "text") return "Selectable PDF text";
  if (page.source === "ocr") return `Scanned page · OCR ${page.confidence}%`;
  return `Image file · OCR ${page.confidence}%`;
}

function MatchCard({
  match,
  fileCount,
  attaching,
  attachedCount,
  canAttach,
  attachHint,
  isPdf,
  onAttach,
}: {
  match: ScanMatch;
  fileCount: number;
  attaching: boolean;
  attachedCount: number;
  canAttach: boolean;
  attachHint: string;
  isPdf: boolean;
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
        <button type="button" className="btn-primary btn-sm" onClick={() => onAttach(match)} disabled={attaching || !canAttach} data-scan-attach-button title={canAttach ? undefined : attachHint}>
          {attaching ? (isPdf ? "Saving PDF…" : "Attaching…") : attachedCount > 0 ? (isPdf ? `Save PDF again (${attachedCount} saved)` : `Attach scan again (${attachedCount} attached)`) : isPdf ? "Save PDF to this record" : "Attach scan to this record"}
        </button>
        {!canAttach ? <span className="text-[11px] text-amber-800">{attachHint}</span> : null}
        {attachedCount > 0 ? (
          <span role="status" className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700" data-scan-attach-status>
            <CheckCircleIcon className="h-3.5 w-3.5" /> {attachedCount} {isPdf ? "file saved" : "scan"} attached to the existing record.
          </span>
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
  const [fileItems, setFileItems] = useState<ScanFileItem[]>([]);
  const [drafts, setDrafts] = useState<TitleDraft[] | null>(null);
  const [activeTitleIndex, setActiveTitleIndex] = useState(0);
  const [pages, setPages] = useState<TitleScanPage[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [documentWarnings, setDocumentWarnings] = useState<string[]>([]);
  const [scanMeta, setScanMeta] = useState<{ file_count: number; pdf_count: number; page_count: number } | null>(null);
  const [imageMeta, setImageMeta] = useState<Array<{ name: string; confidence: number; text: string }>>([]);
  const [matchResult, setMatchResult] = useState<ScanMatchResult | null>(null);
  const [transactions, setTransactions] = useState<TransactionOption[]>([]);
  const [transactionId, setTransactionId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [matchLoading, setMatchLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [attachingKey, setAttachingKey] = useState<string | null>(null);
  const [attachedCounts, setAttachedCounts] = useState<Record<string, number>>({});
  const [confirmedPossible, setConfirmedPossible] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const retakeIndexRef = useRef<number | null>(null);

  const activeDraft = drafts && drafts[activeTitleIndex] ? drafts[activeTitleIndex] : null;
  const activeFields = activeDraft ? activeDraft.fields : null;
  const hasPdf = fileItems.some((item) => isPdfFile(item.file));
  const isMultiTitle = (drafts?.length ?? 0) > 1;
  const allWarnings = useMemo(() => {
    const combined = [...documentWarnings, ...(activeDraft?.warnings ?? [])];
    return [...new Set(combined)];
  }, [documentWarnings, activeDraft]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (!matchResult) {
      setTransactions([]);
      setTransactionId("");
      return;
    }
    const vehicleId = matchResult.matches[0]?.vehicle_id;
    if (!vehicleId) return;
    let cancelled = false;
    setTransactionId("");
    fetch(`/api/vehicles/${vehicleId}/transactions`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { transactions: [] }))
      .then((data: { transactions?: TransactionOption[] }) => {
        if (!cancelled) setTransactions(Array.isArray(data.transactions) ? data.transactions : []);
      })
      .catch(() => {
        if (!cancelled) setTransactions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [matchResult]);

  function revokeAll(list: ScanFileItem[]) {
    for (const item of list) if (item.preview) URL.revokeObjectURL(item.preview);
  }

  function resetReviewState() {
    setDrafts(null);
    setActiveTitleIndex(0);
    setPages([]);
    setPageIndex(0);
    setDocumentWarnings([]);
    setScanMeta(null);
    setMatchResult(null);
    setTransactions([]);
    setTransactionId("");
    setConfirmed(false);
    setConfirmedPossible(false);
    setSaveMessage(null);
    setError(null);
    setImageMeta([]);
  }

  function closeDialog() {
    setOpen(false);
    resetReviewState();
    setAttachingKey(null);
    setAttachedCounts({});
    revokeAll(fileItems);
    setFileItems([]);
  }

  function addFiles(fileList: FileList | null, mode: "append" | "replace") {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    const valid: File[] = [];
    let rejection: string | null = null;
    for (const file of incoming) {
      const type = (file.type || "").toLowerCase();
      const isPdf = isPdfFile(file);
      const isImage = ["image/jpeg", "image/png", "image/webp", "image/tiff", "image/bmp"].includes(type);
      if (/\.(heic|heif)$/i.test(file.name) || type === "image/heic" || type === "image/heif") {
        rejection = `${file.name} is a HEIC image. HEIC is not supported by the title scan OCR pipeline. Use JPG, PNG, WebP, TIFF, BMP or PDF.`;
        continue;
      }
      if (!isPdf && !isImage) {
        rejection = "Choose PDF, JPEG, PNG, WebP, TIFF or BMP title files. HEIC is not supported by OCR.";
        continue;
      }
      const limit = isPdf ? 25 * 1024 * 1024 : 15 * 1024 * 1024;
      if (file.size <= 0 || file.size > limit) {
        rejection = isPdf ? `${file.name} is empty or larger than 25 MB.` : `${file.name} is empty or larger than 15 MB.`;
        continue;
      }
      valid.push(file);
    }
    if (valid.length === 0) {
      setError(rejection ?? "Choose PDF, JPEG, PNG, WebP, TIFF or BMP title files.");
      return;
    }
    setError(rejection);
    if (mode === "replace" && retakeIndexRef.current !== null) {
      const index = retakeIndexRef.current;
      retakeIndexRef.current = null;
      setFileItems((current) => {
        const next = [...current];
        const old = next[index];
        if (old?.preview) URL.revokeObjectURL(old.preview);
        const file = valid[0];
        next[index] = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          file,
          preview: isPdfFile(file) ? "" : URL.createObjectURL(file),
        };
        return next;
      });
      resetReviewState();
      return;
    }
    setFileItems((current) => {
      const remaining = Math.max(0, 6 - current.length);
      const additions = valid.slice(0, remaining).map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        preview: isPdfFile(file) ? "" : URL.createObjectURL(file),
      }));
      if (valid.length > remaining) setError("A scan can include up to 6 title files. Extra files were not added.");
      return [...current, ...additions];
    });
  }

  function removeFile(index: number) {
    setFileItems((current) => {
      const next = [...current];
      const [removed] = next.splice(index, 1);
      if (removed?.preview) URL.revokeObjectURL(removed.preview);
      return next;
    });
    resetReviewState();
  }

  function retake(index: number) {
    retakeIndexRef.current = index;
    cameraInputRef.current?.click();
  }

  async function runScan() {
    if (fileItems.length === 0) {
      setError("Add or take at least one title file first.");
      return;
    }
    setOcrLoading(true);
    setError(null);
    setSaveMessage(null);
    setMatchResult(null);
    setConfirmed(false);
    setConfirmedPossible(false);
    setAttachedCounts({});
    try {
      const form = new FormData();
      for (const item of fileItems) form.append("files", item.file, item.file.name);
      const response = await fetch("/api/title-scan/ocr", { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as {
        fields?: ScanFields;
        images?: Array<{ name: string; confidence: number; text: string }>;
        titles?: ScanTitleCandidate[];
        pages?: TitleScanPage[];
        page_count?: number;
        file_count?: number;
        pdf_count?: number;
        warnings?: string[];
        error?: string;
      };
      if (!response.ok || (!data.fields && !(data.titles && data.titles.length > 0))) {
        throw new Error(data.error ?? "OCR could not read the title files.");
      }
      const candidates: ScanTitleCandidate[] =
        data.titles && data.titles.length > 0
          ? data.titles
          : [{ id: "title-1", index: 1, label: "Title 1", page_numbers: [], fields: data.fields as ScanFields, warnings: data.fields?.warnings ?? [] }];
      const nextDrafts: TitleDraft[] = candidates.map((candidate) => {
        const originalEditable = editableFromFields(candidate.fields);
        return {
          id: candidate.id,
          label: candidate.label,
          page_numbers: candidate.page_numbers,
          warnings: candidate.warnings ?? [],
          original: candidate.fields,
          originalEditable,
          fields: { ...originalEditable },
          manualFields: [],
        };
      });
      setDrafts(nextDrafts);
      setActiveTitleIndex(0);
      setPages(data.pages ?? []);
      const firstPage = candidates[0]?.page_numbers?.[0] ?? 1;
      setPageIndex(Math.max(0, firstPage - 1));
      setDocumentWarnings(data.warnings ?? []);
      setImageMeta(data.images ?? []);
      setScanMeta({ file_count: data.file_count ?? fileItems.length, pdf_count: data.pdf_count ?? 0, page_count: data.page_count ?? (data.pages?.length ?? 0) });
      await searchMatches(candidates[0].fields);
    } catch (err) {
      setError(err instanceof Error ? err.message : "OCR could not read the title files.");
      setDrafts(null);
      setPages([]);
    } finally {
      setOcrLoading(false);
    }
  }

  async function searchMatches(fieldsOverride?: ScanFields) {
    const draft = activeDraft;
    const scanned = fieldsOverride ?? (draft ? fieldsFromEditable(draft.fields, draft.original, draft.manualFields) : null);
    if (!scanned) return;
    if (!scanned.vin && !scanned.title_number && !(scanned.year && (scanned.make || scanned.model))) {
      setMatchResult(null);
      setError("Enter a VIN, title number or vehicle year/make/model before searching for matches.");
      return;
    }
    setMatchLoading(true);
    setError(null);
    setConfirmedPossible(false);
    setSaveMessage(null);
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

  function updateActiveField(key: EditableKey, value: string) {
    setDrafts((current) =>
      current
        ? current.map((draft, index) =>
            index === activeTitleIndex
              ? {
                  ...draft,
                  fields: { ...draft.fields, [key]: value },
                  manualFields: draft.manualFields.includes(key) ? draft.manualFields : [...draft.manualFields, key],
                }
              : draft,
          )
        : current,
    );
    setConfirmed(false);
    setConfirmedPossible(false);
    setSaveMessage(null);
  }

  function updateOtherText(value: string) {
    setDrafts((current) =>
      current
        ? current.map((draft, index) => (index === activeTitleIndex ? { ...draft, fields: { ...draft.fields, other_text: value } } : draft))
        : current,
    );
    setConfirmed(false);
    setConfirmedPossible(false);
    setSaveMessage(null);
  }

  function chooseTitle(index: number) {
    if (index === activeTitleIndex) return;
    setActiveTitleIndex(index);
    setConfirmed(false);
    setConfirmedPossible(false);
    setMatchResult(null);
    setError(null);
    setSaveMessage(null);
    const firstPage = drafts?.[index]?.page_numbers?.[0] ?? 1;
    setPageIndex(Math.max(0, firstPage - 1));
    setTransactionId("");
  }

  function buildFieldStatus(draft: TitleDraft): Record<string, string> {
    const status: Record<string, string> = {};
    for (const def of FIELD_DEFS) status[def.key] = statusBadge(draft, def.key, confirmed).label;
    return status;
  }

  async function attachScan(match: ScanMatch) {
    const draft = activeDraft;
    if (fileItems.length === 0 || !draft) return;
    if (!confirmed) {
      setError("Review and confirm the extracted information before saving.");
      return;
    }
    const key = `${match.kind}:${match.id}`;
    setAttachingKey(key);
    setError(null);
    setSaveMessage(null);
    try {
      const sourceKind = hasPdf ? (fileItems.some((item) => !isPdfFile(item.file)) ? "mixed" : "pdf") : "image";
      if (hasPdf) {
        const scanned = fieldsFromEditable(draft.fields, draft.original, draft.manualFields);
        const form = new FormData();
        form.set("entityType", match.title_record_id ? "title_record" : "vehicle");
        form.set("entityId", match.title_record_id || match.vehicle_id);
        form.set("vehicleId", match.vehicle_id);
        if (transactionId) form.set("transactionId", transactionId);
        form.set("confirmed", "true");
        form.set("fields", JSON.stringify(scanned));
        form.set("original_fields", JSON.stringify(draft.original));
        form.set("field_status", JSON.stringify(buildFieldStatus(draft)));
        form.set(
          "pages",
          JSON.stringify(pages.map((page) => ({ ...page, preview: null, text: page.text.slice(0, 4000) }))),
        );
        form.set("page_count", String(scanMeta?.page_count ?? pages.length));
        form.set("title_count", String(drafts?.length ?? 1));
        form.set("selected_title_index", String(activeTitleIndex + 1));
        form.set("source_kind", sourceKind);
        for (const item of fileItems) form.append("files", item.file, item.file.name);
        const response = await fetch("/api/title-scan/save", { method: "POST", body: form });
        const data = (await response.json().catch(() => ({}))) as {
          attachments?: Array<{ attachment_id: string; original_filename: string; reused: boolean }>;
          reused?: boolean;
          error?: string;
        };
        if (!response.ok || !data.attachments || data.attachments.length === 0) {
          throw new Error(data.error ?? "Unable to save the title PDF to the vehicle document library.");
        }
        setAttachedCounts((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
        setSaveMessage(
          `${data.reused ? "Existing document reused" : "Saved"} ${data.attachments.length} file${data.attachments.length === 1 ? "" : "s"} to the vehicle document library (${data.attachments.map((item) => item.original_filename).join(", ")}). Extracted metadata was stored separately. Vehicle and title fields were not changed.${transactionId ? " Linked to the selected title transaction." : ""}`,
        );
      } else {
        const entityType = match.title_record_id ? "title_record" : "vehicle";
        const entityId = match.title_record_id || match.vehicle_id;
        let count = 0;
        for (const item of fileItems) {
          const form = new FormData();
          form.set("entityType", entityType);
          form.set("entityId", entityId);
          form.set("file", item.file, item.file.name);
          form.set("category", "supporting_document");
          form.set("documentType", "title_scan");
          form.set("documentNotes", `Original scanned title image (OCR suggested, not verified legal data). Match: ${match.match_reason}.`);
          const response = await fetch("/api/attachments", { method: "POST", body: form });
          const data = (await response.json().catch(() => ({}))) as { attachment?: { id: string }; error?: string };
          if (!response.ok || !data.attachment) throw new Error(data.error ?? "Unable to attach the scan to the existing record.");
          count += 1;
        }
        setAttachedCounts((current) => ({ ...current, [key]: (current[key] ?? 0) + count }));
        setSaveMessage(`${count} scan file${count === 1 ? "" : "s"} attached to the existing record. Stored vehicle and title fields were not changed.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save the scan to the existing record.");
    } finally {
      setAttachingKey(null);
    }
  }

  function newFormHref(): string {
    const draft = activeDraft;
    if (!draft) return "/vehicles/new";
    const scanned = fieldsFromEditable(draft.fields, draft.original, draft.manualFields);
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
  const activePage = pages[pageIndex] ?? null;
  const pdfCount = fileItems.filter((item) => isPdfFile(item.file)).length;
  const attachHint = !confirmed ? "Confirm the extracted information before saving." : "";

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
            className="relative my-auto w-full max-w-4xl rounded-xl border border-slate-200 bg-white p-3 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 sm:text-xl">Scan Title</h2>
                <p className="mt-0.5 text-xs text-slate-500">Take photos or upload title images or PDFs, extract fields from selectable text or OCR, and check for existing VIP Motors records before saving anything.</p>
              </div>
              <button type="button" className="icon-button" onClick={closeDialog} aria-label="Close title scanner"><XIcon className="h-4 w-4" /></button>
            </div>

            <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
              Extracted data is suggested information, not verified legal data. Original files are stored only in VIP Motors private document storage when you confirm and save them to a record. Saving never overwrites verified vehicle or title fields.
            </div>

            {error ? <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-scan-error>{error}</p> : null}
            {saveMessage ? <p role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900" data-scan-save-status>{saveMessage}</p> : null}

            {!drafts || !activeFields || !activeDraft ? (
              <div className="mt-4 space-y-4">
                <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-4 text-center">
                  <p className="text-sm font-semibold text-slate-800">Add title files</p>
                  <p className="mt-1 text-xs text-slate-500">On mobile, use the camera. Upload PDFs (digital or scanned, up to 30 pages), or multiple images for front/back and attachments. Up to 6 files; JPG, PNG, WebP, TIFF, BMP and PDF. HEIC is not supported by OCR.</p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:justify-center">
                    <button type="button" className="btn-primary w-full sm:w-auto" onClick={() => { retakeIndexRef.current = null; cameraInputRef.current?.click(); }} disabled={fileItems.length >= 6}>
                      <UploadIcon className="h-4 w-4" /> Take Photo
                    </button>
                    <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => { retakeIndexRef.current = null; uploadInputRef.current?.click(); }} disabled={fileItems.length >= 6}>
                      <UploadIcon className="h-4 w-4" /> Upload Files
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
                    accept=".pdf,application/pdf,image/jpeg,image/png,image/webp,image/tiff,image/bmp"
                    multiple
                    className="sr-only"
                    data-scan-upload-input
                    onChange={(event) => {
                      addFiles(event.target.files, "append");
                      event.target.value = "";
                    }}
                  />
                </div>

                {fileItems.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                    {fileItems.map((item, index) => (
                      <figure key={item.id} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                        {isPdfFile(item.file) ? (
                          <div className="flex h-36 w-full flex-col items-center justify-center gap-1 bg-slate-50 text-slate-500">
                            <FileIcon className="h-8 w-8" />
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">PDF document</span>
                          </div>
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.preview} alt={`Title image ${index + 1} preview`} className="h-36 w-full bg-slate-100 object-contain" />
                        )}
                        <figcaption className="p-2">
                          <p className="truncate text-xs font-medium text-slate-700">{item.file.name}</p>
                          <p className="text-[11px] text-slate-500">{isPdfFile(item.file) ? `${(item.file.size / (1024 * 1024)).toFixed(2)} MB PDF` : `${(item.file.size / 1024).toFixed(0)} KB image`}</p>
                          <div className="mt-2 flex gap-2">
                            <button type="button" className="btn-secondary btn-sm flex-1" onClick={() => retake(index)}>Replace</button>
                            <button type="button" className="btn-secondary btn-sm flex-1" onClick={() => removeFile(index)}>Remove</button>
                          </div>
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                ) : null}

                <button type="button" className="btn-primary w-full" onClick={runScan} disabled={ocrLoading || fileItems.length === 0} data-scan-run>
                  {ocrLoading
                    ? "Reading title files… Multi-page PDFs can take a moment."
                    : `Scan Title${fileItems.length > 1 ? ` (${fileItems.length} files)` : ""}${pdfCount > 0 ? " — PDF" : ""}`}
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="flex flex-wrap gap-2">
                  {fileItems.map((item, index) => (
                    <div key={item.id} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1">
                      {isPdfFile(item.file) ? (
                        <span className="flex h-10 w-10 items-center justify-center rounded bg-white text-[9px] font-bold text-slate-500">PDF</span>
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.preview} alt={`Title scan preview ${index + 1}`} className="h-10 w-10 rounded object-cover" />
                      )}
                      <button type="button" className="text-[11px] font-semibold text-brand-700" onClick={() => retake(index)}>Replace</button>
                    </div>
                  ))}
                  <button type="button" className="btn-secondary btn-sm" onClick={() => { resetReviewState(); }}>Add / replace files</button>
                </div>

                {pdfCount > 0 && scanMeta ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700" data-scan-document-meta>
                    <span className="font-semibold">PDF document:</span> {scanMeta.page_count} page{scanMeta.page_count === 1 ? "" : "s"} processed independently ·{" "}
                    {pages.filter((page) => page.source === "text").length} with selectable text · {pages.filter((page) => page.source === "ocr").length} read with OCR ·{" "}
                    {pages.filter((page) => page.blank).length} blank · {pages.filter((page) => page.duplicate_of !== null).length} duplicate. Original PDF is preserved for saving.
                  </div>
                ) : null}

                {isMultiTitle ? (
                  <section className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2" data-scan-title-selector>
                    <p className="text-xs font-semibold text-amber-950">This document contains {drafts.length} different vehicle titles. Choose the title to review and save:</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {drafts.map((draft, index) => (
                        <button
                          key={draft.id}
                          type="button"
                          className={`btn-sm ${index === activeTitleIndex ? "btn-primary" : "btn-secondary"}`}
                          onClick={() => chooseTitle(index)}
                          data-scan-title-option={index + 1}
                          aria-pressed={index === activeTitleIndex}
                        >
                          Title {index + 1}: {draft.label}
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}

                {allWarnings.length > 0 ? (
                  <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-scan-warnings>
                    {allWarnings.map((warning) => <li key={warning} className="flex gap-1.5"><AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />{warning}</li>)}
                  </ul>
                ) : null}

                {pages.length > 0 ? (
                  <section className="rounded-xl border border-slate-200 bg-slate-50 p-3" data-scan-page-viewer>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">Page preview</h3>
                        <p className="text-[11px] text-slate-500">
                          Page {Math.min(pageIndex + 1, pages.length)} of {pages.length}
                          {activePage ? ` · ${pageSourceLabel(activePage)}` : ""}
                          {activePage?.file_name ? ` · ${activePage.file_name}` : ""}
                        </p>
                      </div>
                      {pages.length > 1 ? (
                        <div className="flex items-center gap-2">
                          <button type="button" className="btn-secondary btn-sm" onClick={() => setPageIndex((current) => Math.max(0, current - 1))} disabled={pageIndex <= 0} data-scan-page-prev>
                            Previous page
                          </button>
                          <select
                            className="input w-auto py-1 text-xs"
                            value={pageIndex}
                            onChange={(event) => setPageIndex(Number(event.target.value))}
                            aria-label="Choose page"
                            data-scan-page-select
                          >
                            {pages.map((page, index) => (
                              <option key={`${page.file_index}-${page.index}`} value={index}>
                                Page {page.index} — {pageSourceLabel(page)}
                              </option>
                            ))}
                          </select>
                          <button type="button" className="btn-secondary btn-sm" onClick={() => setPageIndex((current) => Math.min(pages.length - 1, current + 1))} disabled={pageIndex >= pages.length - 1} data-scan-page-next>
                            Next page
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <div className="mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white">
                      {activePage?.preview ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={activePage.preview} alt={`Title page ${activePage.index} preview`} className="mx-auto max-h-[360px] w-auto max-w-full object-contain" data-scan-page-preview />
                      ) : activePage && activePage.source === "image" ? (
                        <div className="flex min-h-[120px] items-center justify-center p-4 text-xs text-slate-500">
                          Image file: {activePage.file_name}. {activePage.blank ? "No text was recognized." : `OCR confidence ${activePage.confidence}%.`}
                        </div>
                      ) : (
                        <div className="flex min-h-[100px] items-center justify-center p-4 text-xs text-slate-500">No preview is available for this page.</div>
                      )}
                    </div>
                    {activePage ? (
                      <p className="mt-2 text-[11px] text-slate-600">
                        {activePage.extraction_note}
                        {activePage.blank ? " This page was skipped during extraction." : ""}
                        {activePage.duplicate_of !== null ? ` It was skipped because it matches page ${activePage.duplicate_of}.` : ""}
                        {activePage.source === "ocr" ? " Rotated pages are rendered in their intended orientation before OCR." : ""}
                      </p>
                    ) : null}
                    {pages.length > 1 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {pages.map((page, index) => (
                          <button
                            key={`thumb-${page.file_index}-${page.index}`}
                            type="button"
                            className={`rounded border px-2 py-1 text-[10px] font-semibold ${index === pageIndex ? "border-brand-500 bg-brand-50 text-brand-800" : "border-slate-200 bg-white text-slate-600"}`}
                            onClick={() => setPageIndex(index)}
                            title={pageSourceLabel(page)}
                            data-scan-page-thumb={page.index}
                          >
                            {page.index}{page.blank ? " · blank" : page.duplicate_of !== null ? " · duplicate" : page.source === "text" ? " · text" : " · OCR"}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </section>
                ) : null}

                <section>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      Review extracted title information{isMultiTitle ? ` — Title ${activeTitleIndex + 1} of ${drafts.length}` : ""}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      {activeDraft.original.field_method?.vin === "text" || pages.some((page) => page.source === "text") ? <Badge tone="blue">Selectable PDF text</Badge> : <Badge tone="purple">OCR</Badge>}
                      <span>Overall confidence {activeDraft.original.confidence}%</span>
                    </div>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Correct anything that was misread. Badges show whether each field was extracted, needs review, is missing, was corrected, or is confirmed. Fields are suggestions until you confirm them below.
                  </p>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {FIELD_DEFS.map((def) => {
                      const badge = statusBadge(activeDraft, def.key, confirmed);
                      const inputClass = `input ${def.kind === "mono" ? "font-mono uppercase" : ""} ${badge.lowConfidence ? "border-amber-400 bg-amber-50" : ""}`;
                      return (
                        <div key={def.key} data-scan-field={def.key} data-scan-field-status={badge.label} data-low-confidence={badge.lowConfidence ? "true" : "false"}>
                          <div className="flex items-center justify-between gap-1.5">
                            <label htmlFor={def.id} className="label mb-0">{def.label}</label>
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                          </div>
                          {def.kind === "state" ? (
                            <select
                              id={def.id}
                              className={inputClass}
                              value={activeFields[def.key]}
                              onChange={(event) => updateActiveField(def.key, event.target.value)}
                            >
                              <option value="">Not read</option>
                              {US_STATES.map((state) => <option key={state.code} value={state.code}>{state.code} — {state.name}</option>)}
                            </select>
                          ) : (
                            <input
                              id={def.id}
                              className={inputClass}
                              value={activeFields[def.key]}
                              placeholder={def.placeholder}
                              inputMode={def.kind === "numeric" ? "numeric" : undefined}
                              maxLength={def.key === "vin" ? 17 : undefined}
                              onChange={(event) => {
                                let value = event.target.value;
                                if (def.key === "vin") value = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
                                if (def.key === "year") value = value.replace(/\D/g, "").slice(0, 4);
                                updateActiveField(def.key, value);
                              }}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-3">
                    <label htmlFor="scan-other" className="label">Other title identifiers</label>
                    <textarea id="scan-other" className="input min-h-[60px] font-mono text-xs" value={activeFields.other_text} onChange={(event) => updateOtherText(event.target.value)} placeholder="series: LX" />
                  </div>
                  {activeDraft.original.raw_text ? (
                    <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs">
                      <summary className="cursor-pointer font-semibold text-slate-700">Extracted raw text ({activeDraft.original.field_method?.vin === "text" ? "PDF text" : "OCR"})</summary>
                      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-slate-600">{activeDraft.original.raw_text}</pre>
                    </details>
                  ) : null}
                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <label className="flex items-start gap-2 text-xs font-medium text-slate-800">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4"
                        checked={confirmed}
                        onChange={(event) => setConfirmed(event.target.checked)}
                        data-scan-confirm-fields
                      />
                      <span>I reviewed the extracted information, corrected any low-confidence or missing fields, and confirm these values are correct. I understand that saving adds the original file and metadata to the record and does not overwrite stored vehicle or title fields.</span>
                    </label>
                    {!confirmed ? <p className="mt-1 pl-6 text-[11px] text-amber-800">Confirmation is required before saving the scan to a record.</p> : null}
                  </div>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <button type="button" className="btn-primary" onClick={() => searchMatches()} disabled={matchLoading} data-scan-search>{matchLoading ? "Searching existing records…" : "Search for Matches"}</button>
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

                    {pdfCount > 0 && matchResult.matches.length > 0 ? (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                        <label htmlFor="scan-transaction" className="label">Associate saved PDF with a title transaction (optional)</label>
                        <select
                          id="scan-transaction"
                          className="input"
                          value={transactionId}
                          onChange={(event) => setTransactionId(event.target.value)}
                          data-scan-transaction-select
                        >
                          <option value="">Do not link a title transaction</option>
                          {transactions.map((transaction) => (
                            <option key={transaction.id} value={transaction.id}>
                              {(transaction.transaction_type ?? "transaction").replace(/_/g, " ")} · {transaction.transaction_date ?? ""}
                            </option>
                          ))}
                        </select>
                        <p className="mt-1 text-[11px] text-slate-500">The PDF is always saved in the vehicle document library. When you pick a title transaction, the same document is linked to that transaction without creating a second file.</p>
                      </div>
                    ) : null}

                    {hasExact ? (
                      <div>
                        <h3 className="mb-2 text-sm font-bold text-slate-900">Exact matches ({matchResult.exact.length})</h3>
                        <div className="space-y-3">
                          {matchResult.exact.map((match) => (
                            <MatchCard
                              key={`${match.kind}:${match.id}`}
                              match={match}
                              fileCount={fileItems.length}
                              attaching={attachingKey === `${match.kind}:${match.id}`}
                              attachedCount={attachedCounts[`${match.kind}:${match.id}`] ?? 0}
                              canAttach={confirmed}
                              attachHint={attachHint}
                              isPdf={pdfCount > 0}
                              onAttach={attachScan}
                            />
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {hasPossible ? (
                      <div>
                        <h3 className="mb-2 text-sm font-bold text-slate-900">Possible matches ({matchResult.possible.length})</h3>
                        <div className="space-y-3">
                          {matchResult.possible.map((match) => (
                            <MatchCard
                              key={`${match.kind}:${match.id}`}
                              match={match}
                              fileCount={fileItems.length}
                              attaching={attachingKey === `${match.kind}:${match.id}`}
                              attachedCount={attachedCounts[`${match.kind}:${match.id}`] ?? 0}
                              canAttach={confirmed}
                              attachHint={attachHint}
                              isPdf={pdfCount > 0}
                              onAttach={attachScan}
                            />
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {hasExact ? (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        Existing records were found. Open the correct record and attach or save the scan there, or update its physical location. A new vehicle/title is not offered while exact matches exist.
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
                          <p className="mt-1 text-xs text-slate-600">Review the extracted information against the title pages, then open the existing Add Vehicle form with these values prefilled. Saving still runs the normal duplicate-VIN checks.</p>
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
                            The new form opens with the corrected scan values. Save the vehicle there, then upload the original PDF or images from the new record&apos;s document library. Title status and legal ownership are not set from OCR.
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
