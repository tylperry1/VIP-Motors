"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { isAdminRole, type UserRole } from "@/lib/roles";
import { AlertIcon, ArrowUpRightIcon } from "./icons";
import { fetchChecklistSummaries, fetchResources, type ChecklistSummary } from "./api";
import { ResourceCard } from "./ResourceCard";
import { ResourceFilters } from "./ResourceFilters";
import { ResourcePreviewModal } from "./ResourcePreviewModal";
import { RESOURCE_CATEGORIES, type ResourceFiltersState, type ResourceRecord } from "./types";

const EMPTY_FILTERS: ResourceFiltersState = {
  q: "",
  category: "",
  state: "",
  documentType: "",
  fillable: "",
  status: "",
};

function usageScore(resource: ResourceRecord): number {
  return (resource.download_count ?? 0) * 2 + (resource.view_count ?? 0);
}

export function ResourceCenter({ role }: { role: UserRole }) {
  const [filters, setFilters] = useState<ResourceFiltersState>(EMPTY_FILTERS);
  const [resources, setResources] = useState<ResourceRecord[]>([]);
  const [everything, setEverything] = useState<ResourceRecord[]>([]);
  const [checklists, setChecklists] = useState<ChecklistSummary[]>([]);
  const [railsReady, setRailsReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ResourceRecord | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [all, templates] = await Promise.all([fetchResources(new URLSearchParams()), fetchChecklistSummaries()]);
        if (cancelled) return;
        setEverything(all);
        setChecklists(templates);
        setRailsReady(true);
      } catch {
        // The filtered request below surfaces the error to the user.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredQuery = useMemo(() => {
    const params = new URLSearchParams();
    if (filters.q.trim()) params.set("q", filters.q.trim());
    if (filters.category) params.set("category", filters.category);
    if (filters.state === "none") params.set("state", "none");
    else if (filters.state) params.set("state", filters.state);
    if (filters.documentType) params.set("documentType", filters.documentType);
    if (filters.fillable) params.set("fillable", filters.fillable);
    if (filters.status) params.set("status", filters.status);
    return params;
  }, [filters]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchResources(filteredQuery)
      .then((list) => {
        if (!cancelled) setResources(list);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load resources.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filteredQuery]);

  const handleFilterChange = useCallback((patch: Partial<ResourceFiltersState>) => {
    setFilters((current) => ({ ...current, ...patch }));
  }, []);

  const hasFilters = Object.entries(filters).some(([, entry]) => Boolean(entry));
  const recent = useMemo(
    () => [...everything].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4),
    [everything],
  );
  const frequent = useMemo(() => {
    const ranked = [...everything].sort((a, b) => usageScore(b) - usageScore(a));
    const anyUsage = ranked.some((resource) => usageScore(resource) > 0);
    return anyUsage
      ? ranked.slice(0, 4)
      : [...everything].sort((a, b) => a.title.localeCompare(b.title)).slice(0, 4);
  }, [everything]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Resource Center</h1>
          <p className="mt-1 text-sm text-slate-500">
            Dealership forms, state paperwork and CVR procedures, stored privately.
          </p>
        </div>
        {isAdminRole(role) ? (
          <Link href="/resources/manage" className="btn-secondary shrink-0 self-start">
            Manage resources
          </Link>
        ) : null}
      </div>

      <ResourceFilters value={filters} onChange={handleFilterChange} showStatus={isAdminRole(role)} resultCount={resources.length} />

      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      ) : null}

      {!hasFilters && railsReady ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="card p-4 sm:p-5">
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Recently added</h2>
              <span className="text-[11px] text-slate-400">Newest first</span>
            </div>
            <ul className="mt-3 divide-y divide-slate-100">
              {recent.map((resource) => (
                <li key={resource.id} className="py-2 first:pt-0 last:pb-0">
                  <Link href={`/resources/${resource.id}`} className="group flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-slate-800 group-hover:text-brand-700">
                        {resource.title}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[11px] text-slate-500">
                        {resource.original_filename}
                      </span>
                    </span>
                    <ArrowUpRightIcon className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-brand-700" />
                  </Link>
                </li>
              ))}
              {recent.length === 0 ? <li className="py-3 text-sm text-slate-500">No resources imported yet.</li> : null}
            </ul>
          </section>

          <section className="card p-4 sm:p-5">
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Frequently used</h2>
              <span className="text-[11px] text-slate-400">Previews and downloads</span>
            </div>
            <ul className="mt-3 divide-y divide-slate-100">
              {frequent.map((resource) => (
                <li key={resource.id} className="py-2 first:pt-0 last:pb-0">
                  <Link href={`/resources/${resource.id}`} className="group flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-slate-800 group-hover:text-brand-700">
                        {resource.title}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-slate-500">
                        {usageScore(resource)} {usageScore(resource) === 1 ? "use" : "uses"} · {resource.original_filename}
                      </span>
                    </span>
                    <ArrowUpRightIcon className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-brand-700" />
                  </Link>
                </li>
              ))}
              {frequent.length === 0 ? <li className="py-3 text-sm text-slate-500">Usage appears once resources are opened.</li> : null}
            </ul>
          </section>
        </div>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-live="polite">
          {[0, 1, 2].map((key) => (
            <div key={key} className="h-40 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : null}

      {!loading
        ? RESOURCE_CATEGORIES.map((category) => {
            const items = resources.filter((resource) => resource.category === category.value);
            if (items.length === 0 && hasFilters) return null;
            return (
              <section key={category.value} className="card overflow-hidden">
                <div className="flex flex-col gap-1 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">{category.label}</h2>
                    <p className="mt-0.5 text-xs text-slate-500">{category.blurb}</p>
                  </div>
                  <span className="shrink-0 self-start rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600 sm:self-auto">
                    {items.length} {items.length === 1 ? "resource" : "resources"}
                  </span>
                </div>
                {items.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
                    {items.map((resource) => (
                      <ResourceCard key={resource.id} resource={resource} onPreview={setPreview} />
                    ))}
                  </div>
                ) : (
                  <p className="px-5 py-6 text-sm text-slate-500">No resources in this section yet.</p>
                )}
              </section>
            );
          })
        : null}

      {!loading ? (
        <section className="card overflow-hidden">
          <div className="flex flex-col gap-1 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Title Processing Checklists</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Step-by-step submission templates, saved as your team works through them.
              </p>
            </div>
            <Link href="/checklists" className="shrink-0 self-start text-xs font-semibold text-brand-700 hover:underline sm:self-auto">
              View all checklists
            </Link>
          </div>
          <ul className="divide-y divide-slate-100">
            {checklists.map((checklist) => {
              const total = checklist.item_count || 0;
              const done = checklist.completed_count || 0;
              const percent = total > 0 ? Math.round((done / total) * 100) : 0;
              return (
                <li key={checklist.id} className="px-5 py-3.5">
                  <Link href={`/checklists/${checklist.template_key}`} className="group flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 group-hover:text-brand-700">{checklist.title}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {done} of {total} complete
                        {checklist.review_status === "needs_review" ? " · Needs review" : ""}
                      </p>
                    </div>
                    <div className="flex w-full items-center gap-3 sm:w-48">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full ${checklist.review_status === "needs_review" ? "bg-amber-400" : "bg-brand-600"}`}
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                      <span className="w-9 shrink-0 text-right text-[11px] font-semibold text-slate-500">{percent}%</span>
                    </div>
                  </Link>
                </li>
              );
            })}
            {checklists.length === 0 ? (
              <li className="px-5 py-6 text-sm text-slate-500">Checklist templates have not been seeded yet.</li>
            ) : null}
          </ul>
        </section>
      ) : null}

      {preview ? <ResourcePreviewModal resource={preview} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}
