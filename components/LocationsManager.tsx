"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DealershipLocation } from "@/lib/locations";

function LocationRow({ location }: { location: DealershipLocation }) {
  const router = useRouter();
  const [name, setName] = useState(location.location_name);
  const [active, setActive] = useState(location.active);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const dirty = name.trim() !== location.location_name || active !== location.active;

  async function save() {
    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch(`/api/locations/${location.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location_name: name, active }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        setFeedback({ tone: "error", text: payload.fields?.location_name ?? payload.error ?? "Unable to save." });
        return;
      }
      setFeedback({ tone: "ok", text: "Saved" });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", text: "Network error. Please try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <label htmlFor={`location-${location.id}`} className="sr-only">
          Location name
        </label>
        <input
          id={`location-${location.id}`}
          className="input max-w-xs"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={80}
        />
        {feedback ? (
          <span
            role="status"
            className={`text-xs font-medium ${feedback.tone === "ok" ? "text-emerald-600" : "text-red-600"}`}
          >
            {feedback.text}
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-4">
        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
          <input
            type="checkbox"
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          Active
        </label>
        <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={save} disabled={!dirty || saving}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </li>
  );
}

export function LocationsManager({ locations }: { locations: DealershipLocation[] }) {
  return (
    <section className="card mt-6 overflow-hidden">
      <div className="border-b border-slate-200 px-5 py-4">
        <h2 className="text-base font-semibold text-slate-900">Dealership Locations</h2>
        <p className="mt-1 text-sm text-slate-500">
          Every vehicle is assigned to one of these locations. Rename them to match your store names.
        </p>
      </div>
      <ul className="divide-y divide-slate-100">
        {locations.map((location) => (
          <LocationRow key={location.id} location={location} />
        ))}
      </ul>
    </section>
  );
}
