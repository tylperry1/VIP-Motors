"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertIcon, DownloadIcon, EyeIcon, FileIcon, TrashIcon, UploadIcon } from "./Icons";
import { BulkActionBar, BulkSelectCheckbox, BulkSelectionProvider } from "./BulkSelection";
import { ATTACHMENT_CATEGORIES, MAX_DOCUMENT_BYTES } from "@/lib/constants";
import type { AttachmentEntityType } from "@/lib/document-paths";
import { fileKind, formatBytes, formatDate } from "@/lib/format";

type Attachment = {
  id: string;
  original_filename: string;
  category: string;
  mime_type: string;
  file_size: number;
  created_at: string;
  uploaded_by_name?: string | null;
};

export function AttachmentManager({
  entityType,
  entityId,
  initial,
  compact = false,
  defaultCategory = "other",
  autoRefresh = true,
  canDeletePermanent = false,
}: {
  entityType: AttachmentEntityType;
  entityId: string;
  initial?: Attachment[];
  compact?: boolean;
  defaultCategory?: string;
  /** Set to false when `initial` combines several records; a new upload is appended locally. */
  autoRefresh?: boolean;
  canDeletePermanent?: boolean;
}) {
  const [attachments, setAttachments] = useState<Attachment[]>(initial ?? []);
  const [category, setCategory] = useState(defaultCategory);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/attachments?entityType=${entityType}&entityId=${encodeURIComponent(entityId)}`,
        { cache: "no-store" },
      );
      if (response.ok) {
        const data = (await response.json()) as { attachments: Attachment[] };
        setAttachments(data.attachments ?? []);
      }
    } catch {
      // Keep the current list if refresh fails.
    }
  }, [entityType, entityId]);

  useEffect(() => {
    if (!initial) void refresh();
  }, [initial, refresh]);

  async function uploadFile(file: File | undefined) {
    if (!file) {
      setError("Choose a file first.");
      return;
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError("File exceeds the 25 MB limit.");
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("entityType", entityType);
      form.set("entityId", entityId);
      form.set("category", category);
      form.set("file", file);
      const response = await fetch("/api/attachments", { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as { error?: string; attachment?: Attachment };
      if (!response.ok) {
        setError(data.error ?? "Upload failed.");
        return;
      }
      if (fileRef.current) fileRef.current.value = "";
      if (cameraRef.current) cameraRef.current.value = "";
      if (!autoRefresh && data.attachment) {
        const uploaded = data.attachment;
        setAttachments((current) => [uploaded, ...current.filter((item) => item.id !== uploaded.id)]);
      } else {
        await refresh();
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  async function upload() {
    await uploadFile(fileRef.current?.files?.[0]);
  }

  async function remove(attachment: Attachment) {
    if (!window.confirm(`Delete ${attachment.original_filename}?`)) return;
    setError(null);
    try {
      const response = await fetch(`/api/attachments/${attachment.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Delete failed.");
        return;
      }
      setAttachments((current) => current.filter((item) => item.id !== attachment.id));
    } catch {
      setError("Network error. Please try again.");
    }
  }

  const bulkItems = attachments.map((attachment) => ({
    id: attachment.id,
    label: attachment.original_filename,
    detail: `${ATTACHMENT_CATEGORIES.label(attachment.category)} · ${formatDate(attachment.created_at)}`,
  }));

  return (
    <BulkSelectionProvider
      recordType="attachment"
      items={bulkItems}
      canArchive
      canDeletePermanent={canDeletePermanent}
      onCompleted={(ids) => setAttachments((current) => current.filter((item) => !ids.includes(item.id)))}
    >
    <div className={compact ? "mt-3" : "mt-4"}>
      {attachments.length > 0 ? <BulkActionBar /> : null}
      {attachments.length > 0 ? (
        <ul className="space-y-2">
          {attachments.map((attachment) => (
            <li
              key={attachment.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            >
              <div className="flex min-w-0 items-center gap-1">
                <BulkSelectCheckbox id={attachment.id} label={attachment.original_filename} />
                <FileIcon className="h-4 w-4 shrink-0 text-slate-400" />
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-800">{attachment.original_filename}</p>
                  <p className="text-xs text-slate-500">
                    {fileKind(attachment.mime_type)} · {formatBytes(attachment.file_size)} ·{" "}
                    {ATTACHMENT_CATEGORIES.label(attachment.category)} · {formatDate(attachment.created_at)}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <a
                  href={`/api/attachments/${attachment.id}/file`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="icon-button"
                  aria-label={`View ${attachment.original_filename}`}
                  title="View"
                >
                  <EyeIcon className="h-4 w-4" />
                </a>
                <a
                  href={`/api/attachments/${attachment.id}/file?download=1`}
                  className="icon-button"
                  aria-label={`Download ${attachment.original_filename}`}
                  title="Download"
                >
                  <DownloadIcon className="h-4 w-4" />
                </a>
                <button
                  type="button"
                  onClick={() => remove(attachment)}
                  className="icon-button hover:text-red-600"
                  aria-label={`Delete ${attachment.original_filename}`}
                  title="Delete"
                >
                  <TrashIcon className="h-4 w-4" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : !compact ? (
        <p className="text-sm text-slate-500">No files attached yet.</p>
      ) : null}

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-end">
        <div className="min-w-0">
          <label className="label" htmlFor={`attach-file-${entityType}-${entityId}`}>
            {compact ? "Attach file" : "Add attachment"}
          </label>
          <input
            ref={fileRef}
            id={`attach-file-${entityType}-${entityId}`}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv"
            className="input py-2"
          />
        </div>
        <div className="min-w-0">
          <label className="label" htmlFor={`attach-cat-${entityType}-${entityId}`}>
            Type
          </label>
          <select
            id={`attach-cat-${entityType}-${entityId}`}
            className="input py-2"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            {ATTACHMENT_CATEGORIES.items.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="btn-secondary w-full px-3 py-2 text-sm sm:w-auto" onClick={upload} disabled={uploading}>
          <UploadIcon className="h-4 w-4" />
          {uploading ? "Uploading…" : "Upload"}
        </button>
      </div>
      <label className="btn-secondary mt-2 w-full cursor-pointer px-3 py-2 text-sm sm:w-auto">
        Take photo with camera
        <input
          ref={cameraRef}
          id={`attach-camera-${entityType}-${entityId}`}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          disabled={uploading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void uploadFile(file);
          }}
        />
      </label>

      {error ? (
        <p role="alert" className="mt-2 flex items-center gap-1.5 text-xs font-medium text-red-600">
          <AlertIcon className="h-3.5 w-3.5" /> {error}
        </p>
      ) : null}
    </div>
    </BulkSelectionProvider>
  );
}
