"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertIcon, CheckCircleIcon, FileIcon, TrashIcon, UploadIcon } from "./Icons";
import { BulkActionBar, BulkSelectCheckbox, BulkSelectionProvider } from "./BulkSelection";
import { ReceiptFileActions, type ReceiptMeta } from "./ReceiptPreviewList";
import { MAX_DOCUMENT_BYTES, RECEIPT_EXTENSIONS, RECEIPT_INPUT_ACCEPT, RECEIPT_MIME_TYPES } from "@/lib/constants";
import { fileKind, formatBytes, formatDate } from "@/lib/format";

export type ReceiptAttachment = ReceiptMeta & { uploaded_by?: string | null };

const EXTENSIONS = RECEIPT_EXTENSIONS as readonly string[];

function fileProblem(file: Pick<File, "name" | "type" | "size">): string | null {
  const name = file.name.toLowerCase();
  if (!EXTENSIONS.some((ext) => name.endsWith(ext))) {
    return "Unsupported type. Use JPG, JPEG, PNG, HEIC or PDF.";
  }
  if (file.type && file.type !== "application/octet-stream" && file.type !== "binary/octet-stream") {
    const normalized = file.type === "image/jpg" ? "image/jpeg" : file.type;
    if (!(RECEIPT_MIME_TYPES as readonly string[]).includes(normalized)) {
      return "Unsupported file type.";
    }
  }
  if (file.size <= 0) return "The file is empty.";
  if (file.size > MAX_DOCUMENT_BYTES) return "The file is larger than 25 MB.";
  return null;
}

function isPreviewImage(mimeType: string): boolean {
  return mimeType === "image/jpeg" || mimeType === "image/png";
}

export function ReceiptManager({
  entityId,
  initial,
  canDeletePermanent = false,
  readOnly = false,
}: {
  entityId: string;
  initial?: ReceiptAttachment[];
  canDeletePermanent?: boolean;
  readOnly?: boolean;
}) {
  const [receipts, setReceipts] = useState<ReceiptAttachment[]>(initial ?? []);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const filesRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/attachments?entityType=expense&entityId=${encodeURIComponent(entityId)}`, {
        cache: "no-store",
      });
      if (response.ok) {
        const data = (await response.json()) as { attachments: ReceiptAttachment[] };
        setReceipts(data.attachments ?? []);
      }
    } catch {
      // Keep the current list if refresh fails.
    }
  }, [entityId]);

  useEffect(() => {
    if (!initial) void refresh();
  }, [initial, refresh]);

  async function uploadFiles(fileList: File[]) {
    if (fileList.length === 0) return;
    setError(null);
    setNotice(null);

    const accepted: File[] = [];
    const rejected: string[] = [];
    for (const file of fileList) {
      const problem = fileProblem(file);
      if (problem) rejected.push(`${file.name}: ${problem}`);
      else accepted.push(file);
    }
    if (rejected.length > 0) {
      setError(`Not uploaded — ${rejected.join(" | ")}`);
    }
    if (accepted.length === 0) {
      if (filesRef.current) filesRef.current.value = "";
      if (cameraRef.current) cameraRef.current.value = "";
      return;
    }

    setUploading(true);
    const failed: string[] = [];
    let uploaded = 0;
    try {
      for (const file of accepted) {
        const form = new FormData();
        form.set("entityType", "expense");
        form.set("entityId", entityId);
        form.set("category", "receipt");
        form.set("file", file);
        try {
          const response = await fetch("/api/attachments", { method: "POST", body: form });
          const data = (await response.json().catch(() => ({}))) as {
            error?: string;
            attachment?: ReceiptAttachment;
          };
          if (!response.ok || !data.attachment) {
            failed.push(`${file.name}: ${data.error ?? "Upload failed."}`);
            continue;
          }
          uploaded += 1;
          const saved = data.attachment;
          setReceipts((current) => [...current.filter((item) => item.id !== saved.id), saved]);
        } catch {
          failed.push(`${file.name}: Network error.`);
        }
      }
      if (uploaded > 0) {
        setNotice(`${uploaded} receipt${uploaded === 1 ? "" : "s"} uploaded.`);
        await refresh();
      }
      if (failed.length > 0) {
        setError(`Some receipts were not uploaded — ${failed.join(" | ")}`);
      }
    } finally {
      setUploading(false);
      if (filesRef.current) filesRef.current.value = "";
      if (cameraRef.current) cameraRef.current.value = "";
    }
  }

  async function remove(receipt: ReceiptAttachment) {
    if (!window.confirm(`Delete ${receipt.original_filename}?`)) return;
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/attachments/${receipt.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Delete failed.");
        return;
      }
      setReceipts((current) => current.filter((item) => item.id !== receipt.id));
      setNotice("Receipt deleted.");
    } catch {
      setError("Network error. Please try again.");
    }
  }

  const bulkItems = receipts.map((receipt) => ({
    id: receipt.id,
    label: receipt.original_filename,
    detail: `${fileKind(receipt.mime_type)} · ${formatBytes(receipt.file_size)}`,
  }));

  return (
    <BulkSelectionProvider
      recordType="attachment"
      items={bulkItems}
      canArchive
      canDeletePermanent={canDeletePermanent}
      onCompleted={(ids) => setReceipts((current) => current.filter((item) => !ids.includes(item.id)))}
    >
    <div className="mt-4">
      {!readOnly && receipts.length > 0 ? <BulkActionBar /> : null}
      {notice ? (
        <div
          role="status"
          className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
        >
          <CheckCircleIcon className="h-4 w-4 shrink-0" /> {notice}
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="mb-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {receipts.length === 0 ? (
        <p className="text-sm text-slate-500">No receipts attached yet.</p>
      ) : (
        <ul className="space-y-3">
          {receipts.map((receipt) => (
            <li key={receipt.id} className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                <div className="flex items-start gap-1 sm:shrink-0">
                  {!readOnly ? <BulkSelectCheckbox id={receipt.id} label={receipt.original_filename} /> : null}
                  <div className="flex min-h-[88px] w-full flex-1 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-50 p-2 sm:w-32 sm:flex-none">
                  {isPreviewImage(receipt.mime_type) ? (
                    <a
                      href={`/api/attachments/${receipt.id}/file`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/attachments/${receipt.id}/file`}
                        alt={`Receipt preview: ${receipt.original_filename}`}
                        className="max-h-28 w-auto rounded object-contain"
                      />
                    </a>
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-slate-500">
                      <FileIcon className="h-7 w-7" />
                      <span className="text-[10px] font-semibold uppercase tracking-wide">
                        {fileKind(receipt.mime_type)}
                      </span>
                    </div>
                  )}
                  </div>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-semibold text-slate-900">{receipt.original_filename}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {fileKind(receipt.mime_type)} · {formatBytes(receipt.file_size)} · Uploaded{" "}
                    {formatDate(receipt.created_at)}
                    {receipt.uploaded_by_name ? ` by ${receipt.uploaded_by_name}` : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <ReceiptFileActions receipt={receipt} />
                    {!readOnly ? (
                      <button
                        type="button"
                        onClick={() => remove(receipt)}
                        className="btn-danger btn-sm"
                        aria-label={`Delete ${receipt.original_filename}`}
                      >
                        <TrashIcon className="h-3.5 w-3.5" /> Delete
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!readOnly ? (
      <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50/60 p-3">
        <p className="text-sm font-semibold text-slate-800">Upload receipts</p>
        <p className="mt-1 text-xs text-slate-500">
          JPG, JPEG, PNG, HEIC or PDF. Up to 25 MB per file. Add as many receipts as needed.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="btn-secondary w-full cursor-pointer sm:w-auto">
            <UploadIcon className="h-4 w-4" />
            Choose files / photos
            <input
              ref={filesRef}
              id={`receipt-files-${entityId}`}
              type="file"
              multiple
              accept={RECEIPT_INPUT_ACCEPT}
              className="sr-only"
              disabled={uploading}
              onChange={(event) => {
                const list = event.target.files ? Array.from(event.target.files) : [];
                void uploadFiles(list);
              }}
            />
          </label>
          <label className="btn-secondary w-full cursor-pointer sm:hidden">
            Take photo
            <input
              ref={cameraRef}
              id={`receipt-camera-${entityId}`}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={uploading}
              onChange={(event) => {
                const list = event.target.files ? Array.from(event.target.files) : [];
                void uploadFiles(list);
              }}
            />
          </label>
          {uploading ? <span className="text-xs text-slate-500">Uploading…</span> : null}
        </div>
      </div>
      ) : null}
    </div>
    </BulkSelectionProvider>
  );
}
