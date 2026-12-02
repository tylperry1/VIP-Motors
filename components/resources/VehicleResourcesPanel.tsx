"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DownloadIcon, EyeIcon, FileIcon, PlusIcon, SearchIcon, TrashIcon } from "@/components/Icons";
import { formatDate } from "@/lib/format";
import type { PinnedResource, ResourceSuggestion } from "@/lib/resources";

type State = {
  pinned: PinnedResource[];
  suggestions: ResourceSuggestion[];
};

/**
 * Documents that may apply to this vehicle. Suggestions are derived from the
 * vehicle's own fields and are advisory — they are never presented as a legal
 * or BMV requirement.
 */
export function VehicleResourcesPanel({ vehicleId }: { vehicleId: string }) {
  const [data, setData] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/vehicles/${vehicleId}/resources`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Resources could not be loaded.");
      setData(body as State);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Resources could not be loaded.");
    }
  }, [vehicleId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function pin(resourceId: string) {
    setBusyId(resourceId);
    try {
      const res = await fetch(`/api/vehicles/${vehicleId}/resources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resourceId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Could not pin this resource.");
      }
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not pin this resource.");
    } finally {
      setBusyId(null);
    }
  }

  async function unpin(resourceId: string) {
    setBusyId(resourceId);
    try {
      const res = await fetch(`/api/vehicles/${vehicleId}/resources?resourceId=${resourceId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Could not remove this resource.");
      }
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove this resource.");
    } finally {
      setBusyId(null);
    }
  }

  if (!data && !error) {
    return <p className="text-sm text-slate-500">Loading resources…</p>;
  }

  return (
    <div className="space-y-5">
      {error ? (
        <p className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700 ring-1 ring-inset ring-rose-200">{error}</p>
      ) : null}

      <section className="card">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Attached Resources</h2>
            <p className="mt-0.5 text-xs text-slate-500">Forms and procedures pinned to this vehicle.</p>
          </div>
          <Link href="/resources" className="btn-secondary px-3 py-2 text-xs">
            <SearchIcon className="h-3.5 w-3.5" />
            Browse all
          </Link>
        </div>
        {data && data.pinned.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {data.pinned.map((resource) => (
              <li key={resource.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                <div className="min-w-0">
                  <Link href={`/resources/${resource.id}`} className="text-sm font-medium text-slate-800 hover:text-brand-700">
                    {resource.title}
                  </Link>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {resource.original_filename}
                    {resource.state_code ? ` · ${resource.state_code}` : ""}
                    {resource.last_reviewed_at ? ` · reviewed ${formatDate(resource.last_reviewed_at)}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <a
                    href={`/api/resources/${resource.id}/file`}
                    target="_blank"
                    rel="noreferrer"
                    className="icon-button"
                    aria-label={`Preview ${resource.title}`}
                  >
                    <EyeIcon className="h-4 w-4" />
                  </a>
                  <a
                    href={`/api/resources/${resource.id}/file?download=1`}
                    className="icon-button"
                    aria-label={`Download ${resource.title}`}
                  >
                    <DownloadIcon className="h-4 w-4" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void unpin(resource.id)}
                    disabled={busyId === resource.id}
                    className="icon-button disabled:opacity-50"
                    aria-label={`Remove ${resource.title} from this vehicle`}
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-500">
            No resources are attached yet. Suggested documents are listed below.
          </p>
        )}
      </section>

      <section className="card">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Suggested Resources</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Based on this vehicle&apos;s state, location, title status and sale status. Suggestions are a convenience, not a
            statement of BMV or legal requirements — confirm against the current state instructions.
          </p>
        </div>
        {data && data.suggestions.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {data.suggestions.map(({ resource, reason }) => {
              const pinned = data.pinned.some((item) => item.id === resource.id);
              return (
                <li key={resource.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <Link href={`/resources/${resource.id}`} className="text-sm font-medium text-slate-800 hover:text-brand-700">
                      {resource.title}
                    </Link>
                    <p className="mt-0.5 text-xs text-slate-500">{reason}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="hidden items-center gap-1 rounded-full bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600 sm:inline-flex">
                      <FileIcon className="h-3 w-3" />
                      {resource.mime_type.includes("pdf") ? "PDF" : resource.mime_type.includes("word") ? "DOCX" : "PPTX"}
                    </span>
                    <button
                      type="button"
                      onClick={() => void pin(resource.id)}
                      disabled={pinned || busyId === resource.id}
                      className="btn-secondary px-3 py-1.5 text-xs disabled:opacity-50"
                    >
                      <PlusIcon className="h-3.5 w-3.5" />
                      {pinned ? "Attached" : "Attach"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-500">
            No matching resources found for this vehicle yet.
          </p>
        )}
      </section>
    </div>
  );
}
