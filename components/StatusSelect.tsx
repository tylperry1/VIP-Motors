"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { TITLE_STATUSES, statusTone } from "@/lib/constants";

const TONE_CLASSES: Record<string, string> = {
  yellow: "border-amber-200 bg-amber-100 text-amber-900",
  blue: "border-blue-200 bg-blue-100 text-blue-900",
  red: "border-red-200 bg-red-100 text-red-800",
  green: "border-emerald-200 bg-emerald-100 text-emerald-900",
};

export function StatusSelect({ vehicleId, status }: { vehicleId: string; status: string }) {
  const router = useRouter();
  const [current, setCurrent] = useState(status);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: string) {
    const previous = current;
    setCurrent(next);
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setCurrent(previous);
        setError(payload.error ?? "Unable to update the status.");
        return;
      }
      router.refresh();
    } catch {
      setCurrent(previous);
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <div className="relative">
        <select
          aria-label="Title status"
          value={current}
          disabled={saving}
          onChange={(event) => change(event.target.value)}
          className={`h-10 cursor-pointer appearance-none rounded-full border py-2 pl-4 pr-9 text-sm font-semibold shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 disabled:opacity-70 ${TONE_CLASSES[statusTone(current)]}`}
        >
          <optgroup label="Title statuses">
            {TITLE_STATUSES.filter((option) => !option.legacy).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </optgroup>
          <optgroup label="Legacy statuses">
            {TITLE_STATUSES.filter((option) => option.legacy).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </optgroup>
        </select>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          className="pointer-events-none absolute right-3 top-3 h-4 w-4 opacity-70"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      {saving ? <span className="text-xs text-slate-500">Saving…</span> : null}
      {error ? <span className="text-xs font-medium text-red-600">{error}</span> : null}
    </div>
  );
}
