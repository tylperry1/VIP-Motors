"use client";

import { upload } from "@vercel/blob/client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  AlertIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  ImageIcon,
  PlusIcon,
  TrashIcon,
  UploadIcon,
  XIcon,
} from "./Icons";
import {
  ALLOWED_DOCUMENT_TYPES,
  DOCUMENT_CATEGORIES,
  MAX_DOCUMENT_BYTES,
  documentCategoryLabel,
} from "@/lib/constants";
import { documentPrefix, sanitizeFilename } from "@/lib/document-paths";
import { fileKind, formatBytes, formatDateTime } from "@/lib/format";
import type { DocumentRecord } from "@/lib/vehicles";

export type DocumentOwnerType = "vehicle" | "expense" | "submission" | "total_loss" | "customer" | "deal";

type CategoryOption = { value: string; label: string };

type Props = {
  documents: DocumentRecord[];
  vehicleId?: string;
  owner?: { type: DocumentOwnerType; id: string };
  categories?: readonly CategoryOption[];
  heading?: string;
  emptyText?: string;
  uploadLabel?: string;
};

const EXTENSION_MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  heif: "image/heif",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  csv: "text/csv",
};

function mimeFor(file: File): string {
  if (file.type) return file.type;
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_MIME[extension] ?? "";
}

export function DocumentsSection({
  documents,
  vehicleId,
  owner,
  categories = DOCUMENT_CATEGORIES,
  heading = "Title Documents",
  emptyText = "Upload titles, BMV receipts, applications and customer paperwork.",
  uploadLabel = "Upload Document",
}: Props) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [category, setCategory] = useState<string>(categories[0]?.value ?? "other");
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<DocumentRecord | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DocumentRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);

  const resolvedOwner =
    owner ?? (vehicleId ? { type: "vehicle" as const, id: vehicleId } : null);

  function resetUpload() {
    setFiles([]);
    setCategory(categories[0]?.value ?? "other");
    setProgress(0);
    setUploadError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function addFiles(selected: FileList | null) {
    if (!selected) return;
    setUploadError(null);
    const incoming = Array.from(selected);
    const rejected: string[] = [];

    const accepted = incoming.filter((file) => {
      const mime = mimeFor(file);
      if (!ALLOWED_DOCUMENT_TYPES.includes(mime as (typeof ALLOWED_DOCUMENT_TYPES)[number])) {
        rejected.push(`${file.name} is not a PDF, image, XLSX or CSV file.`);
        return false;
      }
      if (file.size > MAX_DOCUMENT_BYTES) {
        rejected.push(`${file.name} is larger than 25 MB.`);
        return false;
      }
      return true;
    });

    setFiles((current) => [...current, ...accepted]);
    if (rejected.length > 0) setUploadError(rejected.join(" "));
  }

  async function startUpload() {
    if (!resolvedOwner || files.length === 0) {
      setUploadError("Choose at least one file to upload.");
      return;
    }
    setUploading(true);
    setUploadError(null);

    try {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        setProgress(Math.round((index / files.length) * 100));
        const pathname = `${documentPrefix(resolvedOwner.type, resolvedOwner.id)}${crypto.randomUUID()}-${sanitizeFilename(file.name)}`;

        const blob = await upload(pathname, file, {
          access: "private",
          handleUploadUrl: "/api/documents/upload",
          clientPayload: JSON.stringify({
            ownerType: resolvedOwner.type,
            ownerId: resolvedOwner.id,
            category,
          }),
          contentType: mimeFor(file),
          multipart: file.size > 4 * 1024 * 1024,
          onUploadProgress: (event) => {
            const overall = ((index + event.percentage / 100) / files.length) * 100;
            setProgress(Math.round(overall));
          },
        });

        const response = await fetch("/api/documents/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ownerType: resolvedOwner.type,
            ownerId: resolvedOwner.id,
            pathname: blob.pathname,
            originalFilename: file.name,
            category,
          }),
        });

        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error ?? `Could not save ${file.name}.`);
        }
      }

      setProgress(100);
      setUploadOpen(false);
      resetUpload();
      router.refresh();
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Upload failed. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    setRowError(null);
    try {
      const response = await fetch(`/api/documents/${pendingDelete.id}`, { method: "DELETE" });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setRowError(payload.error ?? "Unable to delete the document.");
        return;
      }
      setPendingDelete(null);
      router.refresh();
    } catch {
      setRowError("Network error. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  const previewIsPdf = preview?.mime_type === "application/pdf";
  const previewIsImage = preview?.mime_type.startsWith("image/") ?? false;

  return (
    <div className="card">
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{heading}</h2>
          <p className="mt-0.5 text-xs text-slate-500">PDF, image, XLSX or CSV · up to 25 MB per file</p>
        </div>
        <button type="button" className="btn-primary self-start" onClick={() => setUploadOpen(true)}>
          <PlusIcon className="h-4 w-4" />
          {uploadLabel}
        </button>
      </div>

      {rowError ? (
        <div role="alert" className="border-b border-red-200 bg-red-50 px-5 py-3 text-sm text-red-700">
          {rowError}
        </div>
      ) : null}

      <ul className="divide-y divide-slate-100">
        {documents.map((document) => {
          const kind = fileKind(document.mime_type);
          return (
            <li key={document.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                    kind === "PDF" ? "bg-red-50 text-red-600" : kind === "FILE" ? "bg-slate-100 text-slate-600" : "bg-blue-50 text-blue-600"
                  }`}
                >
                  {kind === "PDF" || kind === "FILE" ? <FileIcon className="h-5 w-5" /> : <ImageIcon className="h-5 w-5" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">{document.original_filename}</p>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {documentCategoryLabel(document.document_category)} · {kind} · {formatBytes(document.file_size)} ·{" "}
                    {formatDateTime(document.created_at)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 self-end sm:self-auto">
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setPreview(document)}
                  aria-label={`Preview ${document.original_filename}`}
                  title="Preview"
                >
                  <EyeIcon className="h-4 w-4" />
                </button>
                <a
                  href={`/api/documents/${document.id}/file?download=1`}
                  className="icon-button"
                  aria-label={`Download ${document.original_filename}`}
                  title="Download"
                >
                  <DownloadIcon className="h-4 w-4" />
                </a>
                <button
                  type="button"
                  className="icon-button hover:bg-red-50 hover:text-red-600"
                  onClick={() => setPendingDelete(document)}
                  aria-label={`Delete ${document.original_filename}`}
                  title="Delete"
                >
                  <TrashIcon className="h-4 w-4" />
                </button>
              </div>
            </li>
          );
        })}
        {documents.length === 0 ? (
          <li className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-slate-700">No documents yet</p>
            <p className="mt-1 text-sm text-slate-500">{emptyText}</p>
          </li>
        ) : null}
      </ul>

      {uploadOpen ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center px-4 py-6">
          <button
            type="button"
            aria-label="Close upload dialog"
            className="absolute inset-0 bg-slate-900/50"
            onClick={() => (!uploading ? setUploadOpen(false) : undefined)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-title"
            className="relative flex max-h-[calc(100dvh-3rem)] w-full max-w-lg flex-col overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h2 id="upload-title" className="text-lg font-semibold text-slate-900">
                  Upload Documents
                </h2>
                <p className="mt-1 text-sm text-slate-500">PDF, image, XLSX or CSV · up to 25 MB per file</p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close"
                onClick={() => setUploadOpen(false)}
                disabled={uploading}
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5">
              <label htmlFor="document-category" className="label">
                Document category
              </label>
              <select
                id="document-category"
                className="input"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                disabled={uploading}
              >
                {categories.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-4">
              <label
                htmlFor="document-files"
                className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-4 py-8 text-center transition-colors hover:border-brand-400 hover:bg-brand-50/40"
              >
                <UploadIcon className="h-6 w-6 text-slate-400" />
                <span className="mt-2 text-sm font-semibold text-slate-700">Choose files</span>
                <span className="mt-1 text-xs text-slate-500">Select one or more documents</span>
                <input
                  ref={fileInputRef}
                  id="document-files"
                  type="file"
                  multiple
                  accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv,application/pdf,image/jpeg,image/png,image/heic,image/heif,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                  className="sr-only"
                  disabled={uploading}
                  onChange={(event) => addFiles(event.target.files)}
                />
              </label>
            </div>

            {files.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {files.map((file, index) => (
                  <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2">
                    <span className="min-w-0 truncate text-xs font-medium text-slate-700">{file.name}</span>
                    <span className="flex items-center gap-2 whitespace-nowrap text-[11px] text-slate-500">
                      {formatBytes(file.size)}
                      <button
                        type="button"
                        className="text-slate-400 hover:text-red-600"
                        aria-label={`Remove ${file.name}`}
                        disabled={uploading}
                        onClick={() => setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                      >
                        <XIcon className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}

            {uploadError ? (
              <p role="alert" className="mt-3 flex items-start gap-2 text-sm font-medium text-red-600">
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                {uploadError}
              </p>
            ) : null}

            {uploading ? (
              <div className="mt-4">
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${progress}%` }} />
                </div>
                <p className="mt-2 text-xs text-slate-500">Uploading… {progress}%</p>
              </div>
            ) : null}

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setUploadOpen(false);
                  resetUpload();
                }}
                disabled={uploading}
              >
                Cancel
              </button>
              <button type="button" className="btn-primary" onClick={startUpload} disabled={uploading || files.length === 0}>
                {uploading ? "Uploading…" : `Upload ${files.length > 0 ? files.length : ""} Document${files.length === 1 ? "" : "s"}`}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {preview ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center px-3 py-6">
          <button
            type="button"
            aria-label="Close preview"
            className="absolute inset-0 bg-slate-900/70"
            onClick={() => setPreview(null)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="preview-title"
            className="relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <h2 id="preview-title" className="truncate text-sm font-semibold text-slate-900">
                  {preview.original_filename}
                </h2>
                <p className="text-xs text-slate-500">{documentCategoryLabel(preview.document_category)}</p>
              </div>
              <div className="flex items-center gap-1">
                <a
                  href={`/api/documents/${preview.id}/file?download=1`}
                  className="icon-button"
                  aria-label="Download document"
                >
                  <DownloadIcon className="h-4 w-4" />
                </a>
                <button type="button" className="icon-button" onClick={() => setPreview(null)} aria-label="Close preview">
                  <XIcon className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="min-h-[50vh] flex-1 overflow-auto bg-slate-100 p-2">
              {previewIsPdf ? (
                <iframe
                  title={preview.original_filename}
                  src={`/api/documents/${preview.id}/file`}
                  className="h-[60dvh] w-full rounded-md border border-slate-200 bg-white sm:h-[70vh]"
                />
              ) : previewIsImage && preview.mime_type !== "image/heic" && preview.mime_type !== "image/heif" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`/api/documents/${preview.id}/file`}
                  alt={preview.original_filename}
                  className="mx-auto max-h-[70vh] rounded-md object-contain"
                />
              ) : (
                <div className="flex h-[50vh] flex-col items-center justify-center gap-3 text-center">
                  <FileIcon className="h-10 w-10 text-slate-400" />
                  <p className="text-sm font-medium text-slate-700">Preview is not available for this file type.</p>
                  <p className="text-sm text-slate-500">Download the file to view it on your device.</p>
                  <a href={`/api/documents/${preview.id}/file?download=1`} className="btn-primary">
                    <DownloadIcon className="h-4 w-4" />
                    Download
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete document?"
        description={
          pendingDelete
            ? `“${pendingDelete.original_filename}” will be permanently removed from private storage and this record.`
            : ""
        }
        confirmLabel="Delete Document"
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
