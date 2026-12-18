"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, PencilIcon, PlusIcon } from "./Icons";
import { Badge } from "./Badge";
import type { BmvState, BmvTemplate } from "@/lib/bmv-documents";
import { formatDateTime } from "@/lib/format";

export function BmvTemplatesManager({
  initialTemplates,
  states,
  isAdmin,
  initialFilters,
}: {
  initialTemplates: BmvTemplate[];
  states: BmvState[];
  isAdmin: boolean;
  initialFilters: { state?: string; active?: string };
}) {
  const router = useRouter();
  const [templates, setTemplates] = useState(initialTemplates);
  const [stateFilter, setStateFilter] = useState(initialFilters.state ?? "");
  const [activeFilter, setActiveFilter] = useState(initialFilters.active ?? "all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTemplates(initialTemplates);
  }, [initialTemplates]);

  const filtered = useMemo(() => {
    return templates.filter((template) => {
      if (stateFilter && template.state_code !== stateFilter) return false;
      if (activeFilter === "active" && !template.active) return false;
      if (activeFilter === "inactive" && template.active) return false;
      return true;
    });
  }, [templates, stateFilter, activeFilter]);

  async function duplicate(template: BmvTemplate) {
    if (!window.confirm(`Duplicate "${template.name}"? The copy starts with the same requirements and can be edited.`)) return;
    setBusyId(template.id);
    setError(null);
    try {
      const response = await fetch(`/api/bmv/templates/${template.id}/duplicate`, { method: "POST" });
      const data = (await response.json().catch(() => ({}))) as { template?: BmvTemplate; error?: string };
      if (!response.ok || !data.template) {
        setError(data.error ?? "Unable to duplicate the template.");
        return;
      }
      const created = data.template;
      setTemplates((current) => [...current, created]);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function toggleActive(template: BmvTemplate) {
    const nextActive = !template.active;
    const message = nextActive
      ? `Activate "${template.name}"? It will be available when starting new workflows.`
      : `Deactivate "${template.name}"? Existing workflows keep their snapshot, but new workflows cannot use this template.`;
    if (!window.confirm(message)) return;
    setBusyId(template.id);
    setError(null);
    try {
      const response = await fetch(`/api/bmv/templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: nextActive }),
      });
      const data = (await response.json().catch(() => ({}))) as { template?: BmvTemplate; error?: string };
      if (!response.ok || !data.template) {
        setError(data.error ?? "Unable to update the template.");
        return;
      }
      const updated = data.template;
      setTemplates((current) => current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mt-5">
      <div className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
        <div>
          <label htmlFor="bmv-template-state-filter" className="label">
            State
          </label>
          <select
            id="bmv-template-state-filter"
            className="input"
            value={stateFilter}
            onChange={(event) => setStateFilter(event.target.value)}
          >
            <option value="">All states</option>
            {states.map((state) => (
              <option key={state.code} value={state.code}>
                {state.code} — {state.name}
                {state.active ? "" : " (Inactive)"}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="bmv-template-active-filter" className="label">
            Status
          </label>
          <select
            id="bmv-template-active-filter"
            className="input"
            value={activeFilter}
            onChange={(event) => setActiveFilter(event.target.value)}
          >
            <option value="all">All templates</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </select>
        </div>
        {isAdmin ? (
          <Link href="/bmv-documents/templates/new" className="btn-primary w-full lg:w-auto">
            <PlusIcon className="h-4 w-4" /> New Template
          </Link>
        ) : null}
      </div>

      {error ? (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <div className="card mt-4 p-6 text-center text-sm text-slate-500">
          No workflow templates match these filters.
          {isAdmin ? (
            <>
              {" "}
              <Link href="/bmv-documents/templates/new" className="font-semibold text-brand-700">
                Create a template
              </Link>
              .
            </>
          ) : null}
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {filtered.map((template) => (
            <article key={template.id} className="card flex flex-col p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="break-words text-base font-bold text-slate-900">{template.name}</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {template.state_name || template.state_code} · {template.transaction_type}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={template.active ? "green" : "slate"}>{template.active ? "Active" : "Inactive"}</Badge>
                </div>
              </div>

              {template.description ? (
                <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-600">{template.description}</p>
              ) : null}

              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Requirements</dt>
                  <dd className="mt-0.5 font-bold text-slate-900">{template.requirement_count ?? 0}</dd>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Active workflows</dt>
                  <dd className="mt-0.5 font-bold text-slate-900">{template.active_workflow_count ?? 0}</dd>
                </div>
              </dl>

              <p className="mt-2 text-xs text-slate-400">Last updated {formatDateTime(template.updated_at)}</p>

              {isAdmin ? (
                <div className="action-group mt-3">
                  <Link href={`/bmv-documents/templates/${template.id}`} className="btn-secondary w-full min-[380px]:w-auto">
                    <PencilIcon /> Edit
                  </Link>
                  <button
                    type="button"
                    className="btn-secondary w-full min-[380px]:w-auto"
                    onClick={() => void duplicate(template)}
                    disabled={busyId === template.id}
                  >
                    {busyId === template.id ? "Working…" : "Duplicate"}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary w-full min-[380px]:w-auto"
                    onClick={() => void toggleActive(template)}
                    disabled={busyId === template.id}
                  >
                    {template.active ? "Deactivate" : "Activate"}
                  </button>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
