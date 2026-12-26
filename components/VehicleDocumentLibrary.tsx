"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, DownloadIcon, EyeIcon, FileIcon, TrashIcon, UploadIcon } from "./Icons";
import { Badge } from "./Badge";
import { OriginalTitleReceiptConfirm } from "./OriginalTitleReceiptConfirm";
import { SmartFormGenerator } from "./SmartFormGenerator";
import { ATTACHMENT_CATEGORIES, MAX_DOCUMENT_BYTES } from "@/lib/constants";
import {
  DOCUMENT_FILTERS,
  categoryLabelOf,
  matchesDocumentFilter,
  suggestDocumentCategory,
  type DocumentFilterKey,
} from "@/lib/document-categories";
import { uploadDocumentWithProgress } from "@/lib/upload-client";
import type { VehicleDocument, VehicleDocumentLibrary as LibraryData } from "@/lib/attachments";
import { fileKind, formatBytes, formatDate, formatDateTime } from "@/lib/format";

type TransactionOption = { id: string; label: string };

function transactionLabel(doc: VehicleDocument, transactions: TransactionOption[]): string | null {
  if (doc.entity_type === "title_transaction" && doc.entity_id) {
    const match = transactions.find((tx) => tx.id === doc.entity_id);
    return match?.label ?? `Transaction ${doc.entity_id.slice(0, 8)}`;
  }
  if (doc.linked_transactions.length > 0) {
    return doc.linked_transactions
      .map((link) => transactions.find((tx) => tx.id === link.title_transaction_id)?.label ?? `Transaction ${link.title_transaction_id.slice(0, 8)}`)
      .join(", ");
  }
  return null;
}

export function VehicleDocumentLibrary({
  vehicleId,
  initialLibrary,
  transactions,
  canEdit,
  canDelete,
  initialUploadCategory,
  originalTitleReceiptConfirmed = false,
  canConfirmOriginalTitleReceipt = false,
}: {
  vehicleId: string;
  initialLibrary: LibraryData;
  transactions: TransactionOption[];
  canEdit: boolean;
  canDelete: boolean;
  initialUploadCategory?: string;
  originalTitleReceiptConfirmed?: boolean;
  canConfirmOriginalTitleReceipt?: boolean;
}) {
  const router = useRouter();
  const [documents, setDocuments] = useState<VehicleDocument[]>(initialLibrary.documents);
  const [filter, setFilter] = useState<DocumentFilterKey>("all");
  const [sort, setSort] = useState<"newest" | "oldest" | "name" | "category">("newest");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState(initialUploadCategory === "original_title" ? "original_title" : "supporting_document");
  const [suggested, setSuggested] = useState<string | null>(null);
  const [transactionId, setTransactionId] = useState("");
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [physicalReceiptConfirmed, setPhysicalReceiptConfirmed] = useState(false);
  const [physicalReceiptDate, setPhysicalReceiptDate] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState("other");
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadSectionRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/documents`, { cache: "no-store" });
      if (response.ok) {
        const data = (await response.json()) as LibraryData;
        setDocuments(data.documents ?? []);
      }
    } catch {
      // Keep the current list if refresh fails.
    }
  }, [vehicleId]);

  useEffect(() => {
    if (initialUploadCategory === "original_title") {
      setCategory("original_title");
      const timer = window.setTimeout(() => {
        uploadSectionRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [initialUploadCategory]);

  const originalTitleHistory = useMemo(
    () =>
      documents
        .filter((doc) => doc.category === "original_title" || doc.document_type === "original_title" || doc.category === "title" || doc.category === "title_document")
        .sort((a, b) => Number(b.version ?? 1) - Number(a.version ?? 1) || Date.parse(b.created_at) - Date.parse(a.created_at)),
    [documents],
  );
  const currentOriginalTitle = originalTitleHistory.find((doc) => !doc.superseded_at) ?? null;

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: documents.filter((doc) => !doc.superseded_at).length };
    for (const item of DOCUMENT_FILTERS) {
      if (item.key === "all") continue;
      map[item.key] = documents.filter((doc) => !doc.superseded_at && matchesDocumentFilter(doc, item.key)).length;
    }
    return map;
  }, [documents]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    let list = documents.filter((doc) => matchesDocumentFilter(doc, filter));
    if (query) {
      list = list.filter((doc) => {
        const tx = transactionLabel(doc, transactions) ?? "";
        return [doc.original_filename, categoryLabelOf(doc), tx, formatDate(doc.created_at), doc.uploaded_by_name ?? ""]
          .join(" ")
          .toLowerCase()
          .includes(query);
      });
    }
    return [...list].sort((a, b) => {
      if (sort === "oldest") return Date.parse(a.created_at) - Date.parse(b.created_at);
      if (sort === "name") return a.original_filename.localeCompare(b.original_filename);
      if (sort === "category") return categoryLabelOf(a).localeCompare(categoryLabelOf(b)) || Date.parse(b.created_at) - Date.parse(a.created_at);
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
  }, [documents, filter, search, sort, transactions]);

  function handleFileChosen(file: File | undefined) {
    if (!file) return;
    setSelectedFile(file);
    const suggestion = suggestDocumentCategory(file.name, "vehicle");
    setSuggested(suggestion);
    setCategory(suggestion);
    setError(null);
    setNotice(`Suggested category: ${ATTACHMENT_CATEGORIES.label(suggestion)}. Confirm or change it before upload.`);
  }

  async function upload(file: File | undefined, camera = false) {
    if (!file) {
      setError("Choose a file or take a photo first.");
      return;
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError("File exceeds the 25 MB limit.");
      return;
    }
    if (file.size === 0) {
      setError("The file is empty.");
      return;
    }
    setUploading(true);
    setProgress(0);
    setError(null);
    setNotice(null);
    try {
      const form = new FormData();
      form.set("entityType", "vehicle");
      form.set("entityId", vehicleId);
      form.set("category", category);
      form.set("documentType", category);
      if (transactionId) form.set("transactionId", transactionId);
      if (category === "original_title") {
        form.set("physicalReceiptConfirmed", physicalReceiptConfirmed ? "1" : "0");
        if (physicalReceiptConfirmed && physicalReceiptDate) form.set("physicalReceiptDate", physicalReceiptDate);
      }
      form.set("file", file);
      const result = await uploadDocumentWithProgress<{ attachment?: VehicleDocument; error?: string }>(
        "/api/attachments",
        form,
        setProgress,
      );
      if (!result.ok || !result.data.attachment) {
        setError(result.data.error || "Upload failed.");
        return;
      }
      if (fileRef.current) fileRef.current.value = "";
      setSelectedFile(null);
      await refresh();
      setNotice(
        category === "original_title"
          ? physicalReceiptConfirmed
            ? `Uploaded ${result.data.attachment.original_filename}. Physical original title receipt is confirmed.`
            : `Uploaded ${result.data.attachment.original_filename} as an original title scan. Physical receipt is still pending confirmation.`
          : `Uploaded ${result.data.attachment.original_filename}. It is available in the vehicle library.`,
      );
      setSuggested(null);
      router.refresh();
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Upload failed.");
    } finally {
      setUploading(false);
      setProgress(0);
    }
  }

  async function saveCategory(doc: VehicleDocument, nextCategory: string) {
    setBusyId(doc.id);
    setError(null);
    try {
      const form = new FormData();
      form.set("category", nextCategory);
      form.set("document_notes", doc.document_notes ?? "");
      const response = await fetch(`/api/attachments/${doc.id}`, { method: "PATCH", body: form });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error || "Unable to change the category.");
        return;
      }
      setEditId(null);
      await refresh();
      setNotice("Document category updated. The change is in document history.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function replaceOriginalTitle(doc: VehicleDocument, file: File | undefined) {
    if (!file) {
      setError("Choose a replacement original title file.");
      return;
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError("File exceeds the 25 MB limit.");
      return;
    }
    setBusyId(doc.id);
    setError(null);
    setNotice(null);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("category", "original_title");
      const response = await fetch(`/api/attachments/${doc.id}/replace`, { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as { error?: string; attachment?: VehicleDocument };
      if (!response.ok || !data.attachment) {
        setError(data.error || "Unable to replace the original title.");
        return;
      }
      await refresh();
      router.refresh();
      setNotice(`Original title replaced with version ${data.attachment.version ?? ""}. The previous version is preserved.`);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(doc: VehicleDocument) {
    setError(null);
    try {
      const detailResponse = await fetch(`/api/attachments/${doc.id}`, { cache: "no-store" });
      const detail = (await detailResponse.json().catch(() => ({}))) as {
        error?: string;
        linked_transactions?: Array<{ title_transaction_id: string }>;
        is_current_original_title?: boolean;
        has_replacement_versions?: boolean;
      };
      if (!detailResponse.ok) {
        setError(detail.error || "Unable to check document associations.");
        return;
      }
      const txCount = detail.linked_transactions?.length ?? 0;
      const lines = [
        `Delete ${doc.original_filename}?`,
        "Vehicle association: Yes (this vehicle library).",
        `Title transaction associations: ${txCount > 0 ? `${txCount} linked transaction(s)` : "None"}.`,
        `Current original title: ${detail.is_current_original_title ? "Yes" : "No"}.`,
        `Replacement versions: ${detail.has_replacement_versions || doc.superseded_at ? "Yes" : "No"}.`,
        "",
        txCount > 0
          ? "This document is shared. Deleting the underlying document affects every associated record. To remove it from one transaction only, open that transaction and use Unlink."
          : "The document will be archived and can be restored by an administrator. The stored file is kept for recovery.",
      ];
      if (!window.confirm(lines.join("\n"))) return;
      setBusyId(doc.id);
      const response = await fetch(`/api/attachments/${doc.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error || "Delete failed.");
        return;
      }
      await refresh();
      router.refresh();
      setNotice("Document archived. Document history is preserved.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4" data-vehicle-document-library="1">
      {error ? (
        <p role="alert" className="flex items-start gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          {notice}
        </p>
      ) : null}

      {originalTitleHistory.length > 0 ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50/40 p-3 sm:p-4" data-original-title-history="1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Original Title</h3>
              <p className="text-[11px] text-slate-600">The current version is identified below. Previous versions stay available.</p>
            </div>
            {currentOriginalTitle ? (
              <Badge tone="green">Current v{currentOriginalTitle.version ?? 1}</Badge>
            ) : (
              <Badge tone="slate">No current original title</Badge>
            )}
          </div>
          {currentOriginalTitle && !originalTitleReceiptConfirmed && canConfirmOriginalTitleReceipt ? (
            <div className="mt-2 rounded-lg border border-amber-200 bg-white p-2.5" data-library-original-title-confirm="1">
              <p className="mb-2 text-[11px] text-amber-900">
                A scan is uploaded. Physical receipt of the original paper title is still pending confirmation.
              </p>
              <OriginalTitleReceiptConfirm vehicleId={vehicleId} attachmentId={currentOriginalTitle.id} />
            </div>
          ) : null}
          <ul className="mt-2 divide-y divide-amber-200/70 rounded-lg border border-amber-200 bg-white text-xs">
            {originalTitleHistory.map((doc) => (
              <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <p className="break-words font-semibold text-slate-900">
                    {doc.original_filename}{" "}
                    <span className="font-normal text-slate-500">· v{doc.version ?? 1}</span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {doc.superseded_at ? "Previous version" : "Current original title"} · Uploaded {formatDateTime(doc.created_at)}
                    {doc.uploaded_by_name ? ` by ${doc.uploaded_by_name}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <a href={`/api/attachments/${doc.id}/file`} target="_blank" rel="noopener noreferrer" className="btn-secondary btn-sm" data-view-original-title>View</a>
                  <a href={`/api/attachments/${doc.id}/file?download=1`} className="btn-secondary btn-sm" data-download-original-title>Download</a>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {canEdit ? (
        <section ref={uploadSectionRef} id="original-title-upload" className="scroll-mt-24 rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-3 sm:p-4" data-document-upload="1">
          <h3 className="text-sm font-bold text-slate-900">Upload Document</h3>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Upload once. The file is stored once in private storage and appears in this vehicle library. You can also link it to one title transaction.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
            <div className="min-w-0">
              <label htmlFor="vehicle-doc-file" className="label">File</label>
              <input
                ref={fileRef}
                id="vehicle-doc-file"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv"
                className="block w-full min-w-0 text-xs text-slate-600"
                disabled={uploading}
                data-vehicle-file-input
                onChange={(event) => handleFileChosen(event.target.files?.[0])}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="vehicle-doc-category" className="label">Document category (confirm or change)</label>
              <select
                id="vehicle-doc-category"
                className="input py-2"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                disabled={uploading}
                data-upload-category
              >
                {ATTACHMENT_CATEGORIES.items.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label htmlFor="vehicle-doc-transaction" className="label">Link to title transaction (optional)</label>
              <select
                id="vehicle-doc-transaction"
                className="input py-2"
                value={transactionId}
                onChange={(event) => setTransactionId(event.target.value)}
                disabled={uploading}
                data-upload-transaction
              >
                <option value="">No transaction link</option>
                {transactions.map((tx) => (
                  <option key={tx.id} value={tx.id}>{tx.label}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="btn-primary w-full lg:w-auto"
              disabled={uploading}
              onClick={() => void upload(selectedFile ?? fileRef.current?.files?.[0])}
              data-upload-document
            >
              <UploadIcon className="h-4 w-4" />
              {uploading ? `Uploading… ${progress}%` : "Upload"}
            </button>
          </div>
          {category === "original_title" ? (
            <div className="mt-2 rounded-lg border border-emerald-200 bg-white p-2.5 text-xs" data-upload-receipt-confirmation="1">
              <label className="flex items-center gap-2 font-semibold text-slate-800">
                <input
                  type="checkbox"
                  checked={physicalReceiptConfirmed}
                  onChange={(event) => setPhysicalReceiptConfirmed(event.target.checked)}
                  disabled={uploading}
                  data-upload-physical-receipt-confirmed
                />
                Physical original paper title is received now
              </label>
              <p className="mt-1 text-[11px] text-slate-500">
                Leave unchecked if this is only a scanned copy. The receipt stays pending until someone confirms the paper title is in custody.
              </p>
              {physicalReceiptConfirmed ? (
                <div className="mt-2 max-w-[220px]">
                  <label htmlFor="vehicle-original-title-receipt-date" className="label">Physical receipt date (optional)</label>
                  <input
                    id="vehicle-original-title-receipt-date"
                    type="date"
                    className="input py-1.5"
                    value={physicalReceiptDate}
                    onChange={(event) => setPhysicalReceiptDate(event.target.value)}
                    disabled={uploading}
                    data-upload-physical-receipt-date
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          {suggested ? (
            <p className="mt-2 text-[11px] text-slate-600" data-category-suggestion>
              Suggested category: <strong>{ATTACHMENT_CATEGORIES.label(suggested)}</strong>. You can change it before upload.
            </p>
          ) : null}
          {uploading ? (
            <div className="mt-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
              <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${progress}%` }} />
              </div>
            </div>
          ) : null}
          <label className="btn-secondary mt-2 inline-flex w-full cursor-pointer justify-center sm:w-auto">
            Take photo with camera
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={uploading}
              data-vehicle-camera-input
              onChange={(event) => handleFileChosen(event.target.files?.[0])}
            />
          </label>
          <p className="mt-2 text-[11px] text-slate-500">
            Uploading an Original Title marks it as the current original title and keeps earlier versions. A scan does not confirm physical receipt or verify the physical title location.
          </p>
        </section>
      ) : null}

      <section className="card p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Vehicle Document Library</h3>
            <p className="text-[11px] text-slate-500">All documents linked to this vehicle, including title-transaction uploads and explicit transaction links.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500" data-document-count>{documents.filter((doc) => !doc.superseded_at).length} current document(s)</span>
            <SmartFormGenerator
              vehicleId={vehicleId}
              triggerLabel="Generate Form"
              triggerClassName="btn-secondary btn-sm"
              canGenerate={canEdit}
              onSaved={() => void refresh()}
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter documents by category" data-document-filters>
          {DOCUMENT_FILTERS.map((item) => {
            const active = filter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                aria-pressed={active}
                data-document-filter={item.key}
                className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                  active ? "border-brand-300 bg-brand-50 text-brand-800" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {item.label} <span className="font-normal text-slate-400">{counts[item.key] ?? 0}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_11rem]">
          <div className="min-w-0">
            <label htmlFor="vehicle-doc-search" className="label">Search documents</label>
            <input
              id="vehicle-doc-search"
              type="search"
              className="input py-2"
              placeholder="Search name, category, transaction, upload date or uploader..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              data-document-search
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="vehicle-doc-sort" className="label">Sort</label>
            <select id="vehicle-doc-sort" className="input py-2" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} data-document-sort>
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="name">Document name</option>
              <option value="category">Category</option>
            </select>
          </div>
        </div>

        {visible.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-slate-200 px-3 py-4 text-sm text-slate-500">No documents match this view.</p>
        ) : (
          <ul className="mt-3 space-y-2" data-document-list>
            {visible.map((doc) => {
              const tx = transactionLabel(doc, transactions);
              const isOriginal = doc.category === "original_title" || doc.document_type === "original_title" || doc.category === "title" || doc.category === "title_document";
              return (
                <li key={doc.id} id={`document-${doc.id}`} className="scroll-mt-24 rounded-lg border border-slate-200 bg-white p-3 text-xs" data-document-id={doc.id}>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <FileIcon className="h-4 w-4 shrink-0 text-slate-400" />
                        <a href={`/api/attachments/${doc.id}/file`} target="_blank" rel="noopener noreferrer" className="break-words font-semibold text-brand-700 hover:underline">
                          {doc.original_filename}
                        </a>
                        {doc.superseded_at ? <Badge tone="slate">Previous version</Badge> : isOriginal ? <Badge tone="green">Current original title</Badge> : <Badge tone="blue">Current</Badge>}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        {categoryLabelOf(doc)} · {fileKind(doc.mime_type)} · {formatBytes(doc.file_size)} · v{doc.version ?? 1}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Uploaded {formatDateTime(doc.created_at)}{doc.uploaded_by_name ? ` by ${doc.uploaded_by_name}` : ""}
                        {tx ? ` · Transaction: ${tx}` : " · No title transaction"}
                      </p>
                      {doc.document_notes ? <p className="mt-1 text-[11px] text-slate-600">{doc.document_notes}</p> : null}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      <a href={`/api/attachments/${doc.id}/file`} target="_blank" rel="noopener noreferrer" className="icon-button" title="Preview" aria-label={`Preview ${doc.original_filename}`}>
                        <EyeIcon className="h-4 w-4" />
                      </a>
                      <a href={`/api/attachments/${doc.id}/file?download=1`} className="icon-button" title="Download" aria-label={`Download ${doc.original_filename}`}>
                        <DownloadIcon className="h-4 w-4" />
                      </a>
                      {canEdit ? (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => {
                            setEditId(editId === doc.id ? null : doc.id);
                            setEditCategory(doc.category || "other");
                          }}
                          data-edit-category={doc.id}
                        >
                          Edit category
                        </button>
                      ) : null}
                      {canDelete ? (
                        <button
                          type="button"
                          onClick={() => void remove(doc)}
                          disabled={busyId === doc.id}
                          className="icon-button text-red-600 hover:bg-red-50"
                          title="Delete"
                          aria-label={`Delete ${doc.original_filename}`}
                          data-delete-document={doc.id}
                        >
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {editId === doc.id && canEdit ? (
                    <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
                      <div className="min-w-[12rem] flex-1">
                        <label htmlFor={`edit-cat-${doc.id}`} className="label">Document category</label>
                        <select id={`edit-cat-${doc.id}`} className="input py-1.5" value={editCategory} onChange={(event) => setEditCategory(event.target.value)}>
                          {ATTACHMENT_CATEGORIES.items.map((item) => (
                            <option key={item.value} value={item.value}>{item.label}</option>
                          ))}
                        </select>
                      </div>
                      <button type="button" className="btn-primary btn-sm" disabled={busyId === doc.id} onClick={() => void saveCategory(doc, editCategory)}>
                        Save category
                      </button>
                      <button type="button" className="btn-secondary btn-sm" onClick={() => setEditId(null)}>Cancel</button>
                    </div>
                  ) : null}

                  <DocumentHistoryPanel attachmentId={doc.id} />

                  {canEdit && !doc.superseded_at && isOriginal ? (
                    <details className="mt-2 rounded-lg border border-amber-200 bg-amber-50/50 px-2.5 py-2">
                      <summary className="cursor-pointer text-[11px] font-semibold text-amber-900">Replace Original Title</summary>
                      <p className="mt-1 text-[11px] text-amber-900/80">The current version stays available. The new file becomes the current original title.</p>
                      <div className="mt-2 flex flex-wrap items-end gap-2">
                        <input
                          type="file"
                          accept=".pdf,.jpg,.jpeg,.png,.heic,.heif"
                          className="block min-w-0 flex-1 text-xs text-slate-600"
                          data-replace-original-title-input={doc.id}
                          disabled={busyId === doc.id}
                        />
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          disabled={busyId === doc.id}
                          data-replace-original-title-submit={doc.id}
                          onClick={(event) => {
                            const input = event.currentTarget.parentElement?.querySelector<HTMLInputElement>("input[type=file]");
                            void replaceOriginalTitle(doc, input?.files?.[0]);
                          }}
                        >
                          {busyId === doc.id ? "Replacing…" : "Upload replacement"}
                        </button>
                      </div>
                    </details>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function historyActionLabel(action: string): string {
  const labels: Record<string, string> = {
    uploaded: "Uploaded",
    replacement_uploaded: "Replacement uploaded",
    updated: "Details updated",
    replaced: "Marked as replaced",
    archived: "Archived",
    transaction_linked: "Linked to title transaction",
    transaction_unlinked: "Unlinked from title transaction",
    category_changed: "Category changed",
  };
  return labels[action] ?? action.replace(/_/g, " ");
}

function DocumentHistoryPanel({ attachmentId }: { attachmentId: string }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<{
    history?: Array<{ id: string; action: string; actor_name: string | null; details: Record<string, unknown>; created_at: string }>;
    linked_transactions?: Array<{ title_transaction_id: string }>;
    error?: string;
  } | null>(null);

  async function load() {
    setLoading(true);
    try {
      const response = await fetch(`/api/attachments/${attachmentId}`, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as typeof data;
      setData(payload);
    } catch {
      setData({ error: "Unable to load document history." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <details
      className="mt-2 rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-2"
      data-document-history={attachmentId}
      onToggle={(event) => {
        const isOpen = event.currentTarget.open;
        setOpen(isOpen);
        if (isOpen && !data && !loading) void load();
      }}
    >
      <summary className="cursor-pointer text-[11px] font-semibold text-slate-700">History and associations</summary>
      {open ? (
        <div className="mt-2 space-y-1.5 text-[11px] text-slate-600">
          {loading ? <p>Loading history…</p> : null}
          {data?.error ? <p className="text-red-600">{data.error}</p> : null}
          {data?.linked_transactions && data.linked_transactions.length > 0 ? (
            <p>Linked title transactions: {data.linked_transactions.map((link) => link.title_transaction_id.slice(0, 8)).join(", ")}</p>
          ) : (
            <p>No linked title transactions.</p>
          )}
          {data?.history && data.history.length > 0 ? (
            <ul className="space-y-1">
              {data.history.map((entry) => (
                <li key={entry.id} className="rounded border border-slate-200 bg-white px-2 py-1">
                  <span className="font-semibold text-slate-800">{historyActionLabel(entry.action)}</span>
                  {" · "}{formatDateTime(entry.created_at)}
                  {entry.actor_name ? ` · ${entry.actor_name}` : ""}
                  {entry.details && typeof entry.details.category === "object" && entry.details.category !== null ? (
                    <span className="block text-slate-500">
                      Category: {String((entry.details.category as { from?: string }).from ?? "—")} → {String((entry.details.category as { to?: string }).to ?? "—")}
                    </span>
                  ) : null}
                  {entry.details && typeof entry.details.replacementAttachmentId === "string" ? (
                    <span className="block text-slate-500">Replacement document: {entry.details.replacementAttachmentId.slice(0, 8)}</span>
                  ) : null}
                  {entry.details && typeof entry.details.titleTransactionId === "string" ? (
                    <span className="block text-slate-500">Transaction: {entry.details.titleTransactionId.slice(0, 8)}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}
