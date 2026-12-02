"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronLeftIcon, DownloadIcon, EyeIcon, FileIcon, PencilIcon } from "@/components/Icons";
import { isAdminRole, type UserRole } from "@/lib/roles";
import { formatBytes, formatDate, formatDateTime } from "@/lib/format";
import { fetchResource } from "./api";
import { AlertIcon } from "./icons";
import { ResourceEditForm } from "./ResourceEditForm";
import { ResourcePreviewModal } from "./ResourcePreviewModal";
import {
  categoryLabel,
  documentTypeLabel,
  fileTypeLabel,
  isPreviewable,
  type ResourceRecord,
  type ResourceVersion,
} from "./types";

export function ResourceDetail({ id, role }: { id: string; role: UserRole }) {
  const [resource, setResource] = useState<ResourceRecord | null>(null);
  const [versions, setVersions] = useState<ResourceVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchResource(id)
      .then((payload) => {
        if (cancelled) return;
        setResource(payload.resource);
        setVersions(payload.versions);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load the resource.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) {
    return <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" aria-busy="true" />;
  }

  if (error || !resource) {
    return (
      <div className="space-y-4">
        <Link href="/resources" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
          <ChevronLeftIcon className="h-4 w-4" />
          Back to Resource Center
        </Link>
        <div role="alert" className="card px-5 py-6 text-sm text-red-700">
          {error ?? "Resource not found."}
        </div>
      </div>
    );
  }

  const type = fileTypeLabel(resource);
  const previewable = isPreviewable(resource);

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/resources" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Resource Center
      </Link>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{resource.title}</h1>
          <p className="mt-1 truncate font-mono text-xs text-slate-500">{resource.original_filename}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
              {categoryLabel(resource.category)}
            </span>
            <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
              {resource.state_code ?? "Unassigned state"}
            </span>
            <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
              {type}
            </span>
            {resource.is_fillable ? (
              <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                Fillable
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                Non-fillable
              </span>
            )}
            {resource.review_status === "needs_review" ? (
              <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                Needs review
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                Verified source
              </span>
            )}
            {resource.status === "archived" ? (
              <span className="inline-flex items-center rounded-full bg-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                Archived
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 self-start">
          {previewable ? (
            <button type="button" className="btn-secondary" onClick={() => setPreviewOpen(true)}>
              <EyeIcon className="h-4 w-4" />
              Preview
            </button>
          ) : null}
          <a href={`/api/resources/${resource.id}/file?download=1`} className="btn-primary">
            <DownloadIcon className="h-4 w-4" />
            Download
          </a>
          {isAdminRole(role) ? (
            <button type="button" className="btn-secondary" onClick={() => setEditing((open) => !open)}>
              <PencilIcon className="h-4 w-4" />
              Edit
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section className="card overflow-hidden lg:col-span-2">
          <h2 className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">Preview</h2>
          {previewable ? (
            type === "PDF" ? (
              <iframe
                title={resource.original_filename}
                src={`/api/resources/${resource.id}/file`}
                className="h-[60dvh] w-full bg-slate-100 sm:h-[70vh]"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/resources/${resource.id}/file`}
                alt={resource.original_filename}
                className="max-h-[60dvh] w-full bg-slate-100 object-contain sm:max-h-[70vh]"
              />
            )
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
              <FileIcon className="h-10 w-10 text-slate-400" />
              <p className="text-sm font-medium text-slate-700">{type} files open in Word or PowerPoint.</p>
              <p className="max-w-sm text-sm text-slate-500">Download the file to read the full document.</p>
              <a href={`/api/resources/${resource.id}/file?download=1`} className="btn-primary">
                <DownloadIcon className="h-4 w-4" />
                Download {type}
              </a>
            </div>
          )}
        </section>

        <section className="card h-fit">
          <h2 className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">Details</h2>
          <dl className="space-y-3 px-5 py-4 text-sm">
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Original filename</dt>
              <dd className="mt-0.5 break-all font-mono text-xs text-slate-700">{resource.original_filename}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Document type</dt>
              <dd className="mt-0.5 text-slate-700">{documentTypeLabel(resource.document_type)}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">File</dt>
              <dd className="mt-0.5 text-slate-700">
                {type} · {formatBytes(resource.file_size)} · v{resource.version}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Added</dt>
              <dd className="mt-0.5 text-slate-700">{formatDateTime(resource.created_at)}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Last reviewed</dt>
              <dd className="mt-0.5 text-slate-700">
                {resource.last_reviewed_at ? formatDate(resource.last_reviewed_at.slice(0, 10)) : "Not recorded"}
              </dd>
            </div>
            {resource.provenance_note ? (
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Source note</dt>
                <dd className="mt-0.5 text-xs leading-relaxed text-slate-600">{resource.provenance_note}</dd>
              </div>
            ) : null}
            {resource.description ? (
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Description</dt>
                <dd className="mt-0.5 text-xs leading-relaxed text-slate-600">{resource.description}</dd>
              </div>
            ) : null}
          </dl>
        </section>
      </div>

      {editing && isAdminRole(role) ? (
        <section className="card mt-5 p-5">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Edit resource</h2>
          <ResourceEditForm
            resource={resource}
            onSaved={(updated) => {
              setResource(updated);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        </section>
      ) : null}

      {isAdminRole(role) && versions.length > 0 ? (
        <section className="card mt-5">
          <h2 className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">Version history</h2>
          <ul className="divide-y divide-slate-100">
            {versions.map((version) => (
              <li key={version.id} className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-slate-700">
                  v{version.version} · <span className="font-mono text-xs">{version.original_filename}</span>
                </span>
                <span className="text-xs text-slate-500">
                  {formatBytes(version.file_size)} · {formatDateTime(version.created_at)}
                  {version.replaced_by_name ? ` · ${version.replaced_by_name}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {resource.review_status === "needs_review" ? (
        <p className="mt-5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          This document's state or purpose has not been confirmed. Verify it before using it for a title submission.
        </p>
      ) : null}

      {previewOpen ? <ResourcePreviewModal resource={resource} onClose={() => setPreviewOpen(false)} /> : null}
    </div>
  );
}
