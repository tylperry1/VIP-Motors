"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DealerLocationLink } from "@/lib/directory";

export function DirectoryDealerLocationsManager({
  dealerId,
  initialLocations,
  availableLocations,
  canManage,
}: {
  dealerId: string;
  initialLocations: DealerLocationLink[];
  availableLocations: Array<{ id: string; name: string }>;
  canManage: boolean;
}) {
  const router = useRouter();
  const [locations, setLocations] = useState(initialLocations);
  const [locationId, setLocationId] = useState("");
  const [label, setLabel] = useState("");
  const [isPrimary, setIsPrimary] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const candidates = availableLocations.filter((location) => !locations.some((item) => item.id === location.id));

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!locationId) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/directory/dealers/${dealerId}/locations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location_id: locationId, label: label || null, is_primary: isPrimary }),
      });
      const data = (await response.json().catch(() => ({}))) as { location?: DealerLocationLink; error?: string };
      if (!response.ok || !data.location) {
        setError(data.error ?? "Unable to link the dealership location.");
        return;
      }
      const saved = data.location;
      setLocations((current) => {
        const next = current.map((item) => (saved.is_primary ? { ...item, is_primary: false } : item));
        const exists = next.some((item) => item.id === saved.id);
        return exists ? next.map((item) => (item.id === saved.id ? saved : item)) : [...next, saved];
      });
      setLocationId("");
      setLabel("");
      setIsPrimary(false);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm("Remove this location from the dealer organization?")) return;
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/directory/dealers/${dealerId}/locations/${id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to remove the dealership location.");
        return;
      }
      setLocations((current) => current.filter((item) => item.id !== id));
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      {error ? <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
      {locations.length === 0 ? (
        <p className="text-sm text-slate-500">No dealership locations linked yet.</p>
      ) : (
        <ul className="space-y-2">
          {locations.map((location) => (
            <li key={location.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="font-semibold text-slate-900">{location.name}</p>
                <p className="text-xs text-slate-500">
                  {location.label || (location.is_primary ? "Primary dealership location" : "Additional location")}
                  {location.is_primary ? " · Primary" : ""}
                  {!location.active ? " · Inactive" : ""}
                </p>
              </div>
              {canManage && !location.is_primary ? (
                <button type="button" className="btn-secondary btn-sm" onClick={() => void remove(location.id)} disabled={busyId === location.id}>
                  {busyId === location.id ? "Removing…" : "Remove"}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[180px] flex-1">
            <label htmlFor="dealer-location-add" className="label">Add dealership location</label>
            <select id="dealer-location-add" className="input" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              <option value="">Select location…</option>
              {candidates.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
            </select>
          </div>
          <div className="min-w-[140px] flex-1">
            <label htmlFor="dealer-location-label" className="label">Label (optional)</label>
            <input id="dealer-location-label" className="input" placeholder="e.g. Service center" value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} />
            Primary
          </label>
          <button type="submit" className="btn-secondary btn-sm" disabled={saving || !locationId}>{saving ? "Saving…" : "Link location"}</button>
        </form>
      ) : null}
    </div>
  );
}
