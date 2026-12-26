"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, PlusIcon, XIcon } from "./Icons";
import { US_STATES } from "@/lib/constants";

export function BmvAddStateButton({
  activeCodes,
  className = "btn-secondary",
  label = "Add State",
}: {
  activeCodes: string[];
  className?: string;
  label?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const available = useMemo(
    () => US_STATES.filter((state) => !activeCodes.includes(state.code)),
    [activeCodes],
  );

  async function addState(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!code) {
      setError("Select a state.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/bmv/states", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to add the state.");
        return;
      }
      setOpen(false);
      setCode("");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        disabled={available.length === 0}
        title={available.length === 0 ? "All US states are already in the directory." : undefined}
      >
        <PlusIcon className="h-4 w-4" /> {label}
      </button>

      {open ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center px-4 py-6">
          <button
            type="button"
            aria-label="Close"
            className="absolute inset-0 bg-slate-900/50"
            onClick={() => (!saving ? setOpen(false) : undefined)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add state"
            className="relative max-h-[calc(100dvh-3rem)] w-full max-w-md overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Add State</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Add a state to the BMV State Directory. Templates can then be created for it.
                </p>
              </div>
              <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Close" disabled={saving}>
                <XIcon className="h-4 w-4" />
              </button>
            </div>

            {error ? (
              <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : null}

            <form onSubmit={addState} className="mt-4 space-y-4">
              <div>
                <label htmlFor="bmv-add-state-code" className="label">
                  State
                </label>
                <select
                  id="bmv-add-state-code"
                  className="input"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                >
                  <option value="">Select a state…</option>
                  {available.map((state) => (
                    <option key={state.code} value={state.code}>
                      {state.code} — {state.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:flex sm:justify-end sm:gap-3">
                <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setOpen(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving || !code}>
                  {saving ? "Adding…" : "Add State"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
