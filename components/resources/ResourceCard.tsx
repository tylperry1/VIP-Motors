"use client";

import Link from "next/link";
import { DownloadIcon, EyeIcon, FileIcon, ImageIcon } from "@/components/Icons";
import { formatDate } from "@/lib/format";
import { categoryLabel, documentTypeLabel, fileTypeLabel, isPreviewable, type ResourceRecord } from "./types";

const FILE_TONE: Record<string, string> = {
  PDF: "bg-red-50 text-red-600",
  DOCX: "bg-blue-50 text-blue-600",
  DOC: "bg-blue-50 text-blue-600",
  PPTX: "bg-amber-50 text-amber-700",
  PPT: "bg-amber-50 text-amber-700",
  JPG: "bg-emerald-50 text-emerald-600",
  PNG: "bg-emerald-50 text-emerald-600",
};

export function ResourceCard({
  resource,
  onPreview,
}: {
  resource: ResourceRecord;
  onPreview: (resource: ResourceRecord) => void;
}) {
  const type = fileTypeLabel(resource);
  const previewable = isPreviewable(resource);

  return (
    <article className="group flex h-full flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-card transition-colors hover:border-slate-300">
      <div className="flex items-start gap-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
            FILE_TONE[type] ?? "bg-slate-100 text-slate-600"
          }`}
          aria-hidden="true"
        >
          {type === "JPG" || type === "PNG" ? <ImageIcon className="h-5 w-5" /> : <FileIcon className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold leading-snug text-slate-900">
            <Link href={`/resources/${resource.id}`} className="hover:text-brand-700 hover:underline">
              {resource.title}
            </Link>
          </h3>
          <p className="mt-1 truncate font-mono text-[11px] text-slate-500" title={resource.original_filename}>
            {resource.original_filename}
          </p>
        </div>
      </div>

      {resource.description ? (
        <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-slate-600">{resource.description}</p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
          {resource.state_code ?? "Unassigned"}
        </span>
        <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
          {type}
        </span>
        <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
          {documentTypeLabel(resource.document_type)}
        </span>
        {resource.is_fillable ? (
          <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
            Fillable
          </span>
        ) : null}
        {resource.review_status === "needs_review" ? (
          <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
            Needs review
          </span>
        ) : null}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <p className="text-[11px] text-slate-500">
          {categoryLabel(resource.category)}
          {resource.last_reviewed_at ? ` · Reviewed ${formatDate(resource.last_reviewed_at.slice(0, 10))}` : ""}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          {previewable ? (
            <button
              type="button"
              className="icon-button"
              onClick={() => onPreview(resource)}
              aria-label={`Preview ${resource.original_filename}`}
              title="Preview"
            >
              <EyeIcon className="h-4 w-4" />
            </button>
          ) : (
            <Link
              href={`/resources/${resource.id}`}
              className="icon-button"
              aria-label={`View ${resource.title}`}
              title="View details"
            >
              <EyeIcon className="h-4 w-4" />
            </Link>
          )}
          <a
            href={`/api/resources/${resource.id}/file?download=1`}
            className="icon-button"
            aria-label={`Download ${resource.original_filename}`}
            title="Download"
          >
            <DownloadIcon className="h-4 w-4" />
          </a>
        </div>
      </div>
    </article>
  );
}
