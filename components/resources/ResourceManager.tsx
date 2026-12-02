"use client";

import { upload } from "@vercel/blob/client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DownloadIcon, FileIcon, PencilIcon, TrashIcon, UploadIcon } from "@/components/Icons";
import { sanitizeFilename } from "@/lib/document-paths";
import { formatBytes, formatDate } from "@/lib/format";
import { fetchResources } from "./api";
import { AlertIcon, ArchiveIcon, RefreshIcon } from "./icons";
import {
  DOCUMENT_TYPES,
  RESOURCE_CATEGORIES,
  categoryLabel,
  documentTypeLabel,
  fileTypeLabel,
  type ResourceRecord,
} from "./types";

const ACCEPT = ".pdf,.docx,.pptx,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/jpeg,image/png";
const RESOURCE_PREFIX = "vip-motors/resources";

const EXTENSION_MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

function mimeFor(file: File): string {
  if (file.type) return file.type;
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_MIME[extension] ?? "";
}

type UploadDraft = {
  title: string;
  description: string;
  category: string;
  state_code: string;
  document_type: string;
  review_status: string;
  last_reviewed_at: string;
  is_fillable: boolean;
};

const EMPTY_DRAFT: UploadDraft = {
  title: "",
  description: "",
  category: "indiana",
  state_code: "IN",
  document_type: "bmv_form",
  review_status: "verified",
  last_reviewed_at: new Date().toISOString().slice(0, 10),
  is_fillable: false,
};

async function uploadFile(file: File, resourceId: string): Promise<{ pathname: string; size: number }> {
  const mime = mimeFor(file);
  const pathname = `${RESOURCE_PREFIX}/${resourceId}/${sanitizeFilename(file.name)}`;
  const blob = await upload(pathname, file, {
    access: "private",
    handleUploadUrl: "/api/resources/upload",
    clientPayload: JSON.stringify({ fileType: mime }),
    contentType: mime,
    multipart: file.size > 4 * 1024 * 1024,
  });
  return { pathname: blob.pathname, size: file.size };
}

export function ResourceManager() {
  const [resources, setResources] = useState<ResourceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [draft, setDraft] = useState<UploadDraft>(EMPTY_DRAFT);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<ResourceRecord | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const replaceInputs = useRef<Record<string, HTMLInputElement | null>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ status: "all" });
      setResources(await fetchResources(params));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load resources.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function update<K extends keyof UploadDraft>(key: K, value: UploadDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function createResource() {
    if (!file) {
      setUploadError("Choose a file to upload.");
      return;
    }
    if (draft.title.trim().length === 0) {
      setUploadError("Give the resource a title.");
      return;
    }
    setBusy(true);
    setUploadError(null);
    setNotice(null);
    try {
      const uploaded = await uploadFile(file, crypto.randomUUID());
      const response = await fetch("/api/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...draft,
          state_code: draft.state_code || null,
          last_reviewed_at: draft.last_reviewed_at || null,
          pathname: uploaded.pathname,
          original_filename: file.name,
          mime_type: mimeFor(file),
          file_size: uploaded.size,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string; resource?: ResourceRecord };
      if (!response.ok) throw new Error(payload.error ?? "Could not save the resource.");
      setNotice(`Added “${payload.resource?.title ?? draft.title}”.`);
      setDraft(EMPTY_DRAFT);
      setFile(null);
      await load();
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : "Upload failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function replaceFile(resource: ResourceRecord, next: File) {
    setRowBusy(resource.id);
    setError(null);
    setNotice(null);
    try {
      const uploaded = await uploadFile(next, resource.id);
      const response = await fetch(`/api/resources/${resource.id}/replace`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pathname: uploaded.pathname,
          original_filename: next.name,
          mime_type: mimeFor(next),
          file_size: uploaded.size,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string; resource?: ResourceRecord };
      if (!response.ok) throw new Error(payload.error ?? "Could not replace the file.");
      setNotice(`Replaced the file for “${resource.title}” (now v${payload.resource?.version ?? resource.version + 1}).`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Replace failed. Please try again.");
    } finally {
      setRowBusy(null);
    }
  }

  async function patchResource(resource: ResourceRecord, body: Record<string, unknown>, message: string) {
    setRowBusy(resource.id);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/resources/${resource.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not update the resource.");
      setNotice(message);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Update failed. Please try again.");
    } finally {
      setRowBusy(null);
    }
  }

  async function deleteResource() {
    if (!pendingDelete) return;
    setRowBusy(pendingDelete.id);
    try {
      const response = await fetch(`/api/resources/${pendingDelete.id}`, { method: "DELETE" });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? "Could not delete the resource.");
      }
      setNotice(`Deleted “${pendingDelete.title}”.`);
      setPendingDelete(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Delete failed. Please try again.");
    } finally {
      setRowBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Manage resources</h1>
          <p className="mt-1 text-sm text-slate-500">
            Upload new dealership forms, replace outdated files and archive what no longer applies.
          </p>
        </div>
        <Link href="/resources" className="btn-secondary shrink-0 self-start">
          Back to Resource Center
        </Link>
      </div>

      {notice ? (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      ) : null}

      <section className="card p-5">
        <h2 className="text-base font-semibold text-slate-900">Add a resource</h2>
        <p className="mt-1 text-xs text-slate-500">PDF, DOCX, PPTX, JPG or PNG · stored privately, never public.</p>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="new-resource-file">
              File
            </label>
            <input
              id="new-resource-file"
              type="file"
              accept={ACCEPT}
              className="block w-full cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700"
              disabled={busy}
              onChange={(event) => {
                const selected = event.target.files?.[0] ?? null;
                setFile(selected);
                if (selected && !draft.title) {
                  update("title", selected.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim());
                }
              }}
            />
          </div>

          <div className="sm:col-span-2">
            <label className="label" htmlFor="new-resource-title">
              Title
            </label>
            <input
              id="new-resource-title"
              className="input"
              value={draft.title}
              onChange={(event) => update("title", event.target.value)}
              maxLength={200}
              disabled={busy}
            />
          </div>

          <div className="sm:col-span-2">
            <label className="label" htmlFor="new-resource-description">
              Description (optional)
            </label>
            <textarea
              id="new-resource-description"
              className="input min-h-[70px]"
              value={draft.description}
              onChange={(event) => update("description", event.target.value)}
              maxLength={1000}
              disabled={busy}
            />
          </div>

          <div>
            <label className="label" htmlFor="new-resource-category">
              Category
            </label>
            <select
              id="new-resource-category"
              className="input"
              value={draft.category}
              onChange={(event) => update("category", event.target.value)}
              disabled={busy}
            >
              {RESOURCE_CATEGORIES.map((category) => (
                <option key={category.value} value={category.value}>
                  {category.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="label" htmlFor="new-resource-state">
              State
            </label>
            <select
              id="new-resource-state"
              className="input"
              value={draft.state_code}
              onChange={(event) => update("state_code", event.target.value)}
              disabled={busy}
            >
              <option value="">Unassigned</option>
              <option value="IN">Indiana</option>
              <option value="OH">Ohio</option>
              <option value="KY">Kentucky</option>
            </select>
          </div>

          <div>
            <label className="label" htmlFor="new-resource-type">
              Document type
            </label>
            <select
              id="new-resource-type"
              className="input"
              value={draft.document_type}
              onChange={(event) => update("document_type", event.target.value)}
              disabled={busy}
            >
              {DOCUMENT_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="label" htmlFor="new-resource-reviewed">
              Last reviewed
            </label>
            <input
              id="new-resource-reviewed"
              type="date"
              className="input"
              value={draft.last_reviewed_at}
              onChange={(event) => update("last_reviewed_at", event.target.value)}
              disabled={busy}
            />
          </div>

          <div className="flex items-end">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700" htmlFor="new-resource-fillable">
              <input
                id="new-resource-fillable"
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200"
                checked={draft.is_fillable}
                onChange={(event) => update("is_fillable", event.target.checked)}
                disabled={busy}
              />
              This form is fillable
            </label>
          </div>
        </div>

        {uploadError ? (
          <p role="alert" className="mt-3 flex items-start gap-2 text-sm font-medium text-red-600">
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            {uploadError}
          </p>
        ) : null}

        <div className="mt-4 flex justify-end">
          <button type="button" className="btn-primary" onClick={createResource} disabled={busy || !file}>
            <UploadIcon className="h-4 w-4" />
            {busy ? "Uploading…" : "Upload resource"}
          </button>
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">All resources</h2>
          <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => void load()} disabled={loading}>
            <RefreshIcon className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {loading ? (
          <p className="px-5 py-8 text-sm text-slate-500" aria-busy="true">
            Loading resources…
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {resources.map((resource) => (
              <li key={resource.id} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                    <FileIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      <Link href={`/resources/${resource.id}`} className="hover:text-brand-700 hover:underline">
                        {resource.title}
                      </Link>
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">{resource.original_filename}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                      <span>{categoryLabel(resource.category)}</span>
                      <span>·</span>
                      <span>{documentTypeLabel(resource.document_type)}</span>
                      <span>·</span>
                      <span>{fileTypeLabel(resource)} {formatBytes(resource.file_size)}</span>
                      <span>·</span>
                      <span>v{resource.version}</span>
                      {resource.last_reviewed_at ? (
                        <>
                          <span>·</span>
                          <span>Reviewed {formatDate(resource.last_reviewed_at.slice(0, 10))}</span>
                        </>
                      ) : null}
                      {resource.status === "archived" ? (
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 font-semibold text-slate-700">Archived</span>
                      ) : null}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1 self-start lg:self-auto">
                  <Link href={`/resources/${resource.id}`} className="icon-button" aria-label={`Edit ${resource.title}`} title="Edit">
                    <PencilIcon className="h-4 w-4" />
                  </Link>
                  <a
                    href={`/api/resources/${resource.id}/file?download=1`}
                    className="icon-button"
                    aria-label={`Download ${resource.title}`}
                    title="Download"
                  >
                    <DownloadIcon className="h-4 w-4" />
                  </a>
                  <input
                    ref={(element) => {
                      replaceInputs.current[resource.id] = element;
                    }}
                    type="file"
                    accept={ACCEPT}
                    className="hidden"
                    onChange={(event) => {
                      const next = event.target.files?.[0];
                      event.target.value = "";
                      if (next) void replaceFile(resource, next);
                    }}
                  />
                  <button
                    type="button"
                    className="btn-secondary px-2.5 py-1.5 text-[11px]"
                    onClick={() => replaceInputs.current[resource.id]?.click()}
                    disabled={rowBusy === resource.id}
                    title="Replace the file and keep a version"
                  >
                    Replace file
                  </button>
                  <button
                    type="button"
                    className="btn-secondary px-2.5 py-1.5 text-[11px]"
                    onClick={() =>
                      void patchResource(
                        resource,
                        { last_reviewed_at: new Date().toISOString().slice(0, 10) },
                        `Marked “${resource.title}” reviewed today.`,
                      )
                    }
                    disabled={rowBusy === resource.id}
                  >
                    Mark reviewed
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={resource.status === "archived" ? `Restore ${resource.title}` : `Archive ${resource.title}`}
                    title={resource.status === "archived" ? "Restore" : "Archive"}
                    onClick={() =>
                      void patchResource(
                        resource,
                        { status: resource.status === "archived" ? "active" : "archived" },
                        resource.status === "archived"
                          ? `Restored “${resource.title}”.`
                          : `Archived “${resource.title}”.`,
                      )
                    }
                    disabled={rowBusy === resource.id}
                  >
                    <ArchiveIcon className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="icon-button hover:bg-red-50 hover:text-red-600"
                    aria-label={`Delete ${resource.title}`}
                    title="Delete"
                    onClick={() => setPendingDelete(resource)}
                    disabled={rowBusy === resource.id}
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
            {resources.length === 0 ? (
              <li className="px-5 py-10 text-center text-sm text-slate-500">
                No resources yet. Upload a form above, or run the import for the dealership archive.
              </li>
            ) : null}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete resource?"
        description={
          pendingDelete
            ? `“${pendingDelete.title}” and its stored file will be permanently removed. Archive it instead if staff still need to find it.`
            : ""
        }
        confirmLabel="Delete resource"
        busy={rowBusy === pendingDelete?.id}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void deleteResource()}
      />
    </div>
  );
}
