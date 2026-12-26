"use client";

import { useMemo, useState } from "react";
import { AlertIcon, PencilIcon, PlusIcon, SearchIcon, XIcon } from "./Icons";
import { Badge } from "./Badge";
import type { Location } from "@/lib/locations";

function sortLocations(items: Location[]): Location[] {
  return [...items].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function LocationsManager({ initialLocations }: { initialLocations: Location[] }) {
  const [locations, setLocations] = useState<Location[]>(initialLocations);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [isDealership, setIsDealership] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return locations;
    return locations.filter((location) => location.name.toLowerCase().includes(term));
  }, [locations, search]);

  function openAdd() {
    setEditingId(null);
    setName("");
    setIsDealership(true);
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  function openEdit(location: Location) {
    setEditingId(location.id);
    setName(location.name);
    setIsDealership(location.is_dealership);
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const url = editingId ? `/api/locations/${editingId}` : "/api/locations";
      const response = await fetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, is_dealership: isDealership }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        location?: Location;
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.location) {
        setError(data.error ?? "Unable to save the location.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      const saved = data.location;
      setLocations((current) => {
        const exists = current.some((item) => item.id === saved.id);
        const next = exists
          ? current.map((item) => (item.id === saved.id ? { ...item, ...saved } : item))
          : [...current, saved];
        return sortLocations(next);
      });
      setOpen(false);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(location: Location) {
    const nextActive = !location.active;
    const message = nextActive
      ? `Reactivate ${location.name}? It will appear in location dropdowns again.`
      : `Deactivate ${location.name}? Existing records keep it, but it will not appear in dropdowns for new selections.`;
    if (!window.confirm(message)) return;
    setTogglingId(location.id);
    setActionError(null);
    try {
      const response = await fetch(`/api/locations/${location.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: nextActive }),
      });
      const data = (await response.json().catch(() => ({}))) as { location?: Location; error?: string };
      if (!response.ok || !data.location) {
        setActionError(data.error ?? "Unable to update the location.");
        return;
      }
      const updated = data.location;
      setLocations((current) => sortLocations(current.map((item) => (item.id === updated.id ? updated : item))));
    } catch {
      setActionError("Network error. Please try again.");
    } finally {
      setTogglingId(null);
    }
  }

  return (
    <div className="mt-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            className="input pl-9"
            placeholder="Search locations…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search locations"
          />
        </div>
        <button type="button" className="btn-primary w-full self-start sm:w-auto" onClick={openAdd}>
          <PlusIcon className="h-4 w-4" /> Add Location
        </button>
      </div>

      {actionError ? (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      ) : null}

      <div className="card mt-4 overflow-hidden">
        <div className="overflow-x-auto">
          {filtered.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-500 lg:hidden">
              No locations found. Add a location to make it available in every location dropdown.
            </p>
          ) : (
            <div className="space-y-3 p-4 lg:hidden">
              {filtered.map((location) => (
                <article key={location.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 break-words text-base font-bold text-slate-900">{location.name}</p>
                    <Badge tone={location.active ? "green" : "slate"}>
                      {location.active ? "Active" : "Inactive"}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {location.is_dealership ? "Dealership location" : "Non-dealership directory entry"} · Used on{" "}
                    {location.usage_count ?? 0} records
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      className="btn-secondary w-full"
                      onClick={() => openEdit(location)}
                      aria-label={`Edit ${location.name}`}
                    >
                      <PencilIcon className="h-4 w-4" /> Edit
                    </button>
                    <button
                      type="button"
                      className="btn-secondary w-full"
                      onClick={() => void toggleActive(location)}
                      disabled={togglingId === location.id}
                    >
                      {togglingId === location.id ? "Saving…" : location.active ? "Deactivate" : "Activate"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          <table className="hidden w-full min-w-[560px] text-left text-sm lg:table">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3 font-semibold">Location name</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Used on records</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    No locations found. Add a location to make it available in every location dropdown.
                  </td>
                </tr>
              ) : (
                filtered.map((location) => (
                  <tr key={location.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {location.name}
                      <span className="mt-0.5 block text-[11px] text-slate-400">
                        {location.is_dealership ? "Dealership" : "Non-dealership"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={location.active ? "green" : "slate"}>{location.active ? "Active" : "Inactive"}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right text-slate-600">{location.usage_count ?? 0}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          className="icon-button"
                          onClick={() => openEdit(location)}
                          aria-label={`Edit ${location.name}`}
                          title="Edit"
                        >
                          <PencilIcon className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => void toggleActive(location)}
                          disabled={togglingId === location.id}
                        >
                          {togglingId === location.id ? "Saving…" : location.active ? "Deactivate" : "Activate"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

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
            aria-label={editingId ? "Edit location" : "Add location"}
            className="relative max-h-[calc(100dvh-3rem)] w-full max-w-md overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between">
              <h2 className="text-lg font-semibold text-slate-900">{editingId ? "Edit Location" : "Add Location"}</h2>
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

            <form onSubmit={save} className="mt-4 space-y-4" noValidate>
              <div>
                <label htmlFor="location-form-name" className="label">
                  Location name
                </label>
                <input
                  id="location-form-name"
                  className={`input ${fieldErrors.name ? "input-error" : ""}`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. VIP Motors IN"
                  required
                />
                {fieldErrors.name ? <p className="field-error">{fieldErrors.name}</p> : null}
              </div>
              <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  className="mt-0.5 h-5 w-5 rounded border-slate-300"
                  checked={isDealership}
                  onChange={(event) => setIsDealership(event.target.checked)}
                />
                <span>
                  <span className="block text-sm font-semibold text-slate-800">Dealership location</span>
                  <span className="mt-0.5 block text-xs text-slate-500">
                    Include this active location in the global dealership selector and dealership-location filters.
                    Uncheck for title agencies, BMV offices or other non-dealership directory entries.
                  </span>
                </span>
              </label>
              <p className="text-xs text-slate-500">
                Saved locations are available in Dealership Location, Vehicle Location, Current Title Location and New
                Title Location dropdowns.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:flex sm:justify-end sm:gap-3">
                <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setOpen(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
                  {saving ? "Saving…" : "Save Location"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
