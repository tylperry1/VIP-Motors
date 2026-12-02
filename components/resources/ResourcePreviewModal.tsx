"use client";

import { useEffect } from "react";
import { DownloadIcon, FileIcon, XIcon } from "@/components/Icons";
import { fileTypeLabel, isPreviewable, type ResourceRecord } from "./types";

export function ResourcePreviewModal({
  resource,
  onClose,
}: {
  resource: ResourceRecord;
  onClose: () => void;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const previewable = isPreviewable(resource);
  const isPdf = fileTypeLabel(resource) === "PDF";

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center px-3 py-6">
      <button type="button" aria-label="Close preview" className="absolute inset-0 bg-slate-900/70" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="resource-preview-title"
        className="relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h2 id="resource-preview-title" className="truncate text-sm font-semibold text-slate-900">
              {resource.title}
            </h2>
            <p className="truncate text-xs text-slate-500">{resource.original_filename}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <a
              href={`/api/resources/${resource.id}/file?download=1`}
              className="icon-button"
              aria-label="Download resource"
              title="Download"
            >
              <DownloadIcon className="h-4 w-4" />
            </a>
            <button type="button" className="icon-button" onClick={onClose} aria-label="Close preview">
              <XIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="min-h-[50vh] flex-1 overflow-auto bg-slate-100 p-2">
          {isPdf ? (
            <iframe
              title={resource.original_filename}
              src={`/api/resources/${resource.id}/file`}
              className="h-[60dvh] w-full rounded-md border border-slate-200 bg-white sm:h-[70vh]"
            />
          ) : previewable ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/resources/${resource.id}/file`}
              alt={resource.original_filename}
              className="mx-auto max-h-[70vh] rounded-md object-contain"
            />
          ) : (
            <div className="flex h-[50vh] flex-col items-center justify-center gap-3 px-6 text-center">
              <FileIcon className="h-10 w-10 text-slate-400" />
              <p className="text-sm font-medium text-slate-700">
                {fileTypeLabel(resource)} files open in Word or PowerPoint.
              </p>
              <p className="max-w-sm text-sm text-slate-500">
                Download the file to read the full document on your device.
              </p>
              <a href={`/api/resources/${resource.id}/file?download=1`} className="btn-primary">
                <DownloadIcon className="h-4 w-4" />
                Download {fileTypeLabel(resource)}
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
