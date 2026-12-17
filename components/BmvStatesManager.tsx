"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon } from "./Icons";
import { Badge } from "./Badge";
import { BmvAddStateButton } from "./BmvAddStateButton";
import type { BmvState } from "@/lib/bmv-documents";

export function BmvStatesManager({
  initialStates,
  isAdmin,
}: {
  initialStates: BmvState[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [states, setStates] = useState(initialStates);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setStates(initialStates);
  }, [initialStates]);

  async function toggleActive(state: BmvState) {
    const nextActive = !state.active;
    const message = nextActive
      ? `Activate ${state.name}? It will be available for new templates and workflows.`
      : `Deactivate ${state.name}? Existing templates and workflows keep their records, but new workflows cannot use this state.`;
    if (!window.confirm(message)) return;
    setBusyCode(state.code);
    setError(null);
    try {
      const response = await fetch(`/api/bmv/states/${state.code}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: nextActive }),
      });
      const data = (await response.json().catch(() => ({}))) as { state?: BmvState; error?: string };
      if (!response.ok || !data.state) {
        setError(data.error ?? "Unable to update the state.");
        return;
      }
      const updated = data.state;
      setStates((current) => current.map((item) => (item.code === updated.code ? { ...item, ...updated } : item)));
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusyCode(null);
    }
  }

  const activeCodes = states.filter((state) => state.active).map((state) => state.code);

  return (
    <div className="mt-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-slate-500">
          {states.filter((state) => state.active).length} active state{states.filter((state) => state.active).length === 1 ? "" : "s"} in
          the directory. States organize workflow templates and active workflows.
        </p>
        {isAdmin ? <BmvAddStateButton activeCodes={activeCodes} className="btn-primary w-full sm:w-auto" /> : null}
      </div>

      {error ? (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {states.map((state) => (
          <article key={state.code} className="card flex flex-col p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-words text-lg font-bold text-slate-900">{state.name}</h2>
                <p className="mt-0.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{state.code}</p>
              </div>
              <Badge tone={state.active ? "green" : "slate"}>{state.active ? "Active" : "Inactive"}</Badge>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Templates</dt>
                <dd className="mt-0.5 text-lg font-bold text-slate-900">{state.template_count ?? 0}</dd>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Active workflows</dt>
                <dd className="mt-0.5 text-lg font-bold text-slate-900">{state.active_workflow_count ?? 0}</dd>
              </div>
            </dl>

            <div className="mt-4 grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
              <Link href={`/bmv-documents/templates?state=${state.code}`} className="btn-secondary w-full">
                Templates
              </Link>
              <Link href={`/bmv-documents/workflows?state=${state.code}`} className="btn-secondary w-full">
                Workflows
              </Link>
            </div>

            {isAdmin ? (
              <button
                type="button"
                className="btn-secondary mt-2 w-full"
                onClick={() => void toggleActive(state)}
                disabled={busyCode === state.code}
              >
                {busyCode === state.code ? "Saving…" : state.active ? "Deactivate State" : "Activate State"}
              </button>
            ) : null}
          </article>
        ))}
      </div>
    </div>
  );
}
