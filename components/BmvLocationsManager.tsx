"use client";

import { useMemo, useState } from "react";
import { AlertIcon, PencilIcon, PlusIcon, SearchIcon, XIcon } from "./Icons";
import { Badge } from "./Badge";
import { US_STATES } from "@/lib/constants";
import type { BmvLocation } from "@/lib/bmv-locations";

type BmvDraft = {
  name: string;
  state: string;
  street_address: string;
  city: string;
  zip: string;
  phone: string;
  notes: string;
};

const EMPTY: BmvDraft = {
  name: "",
  state: "",
  street_address: "",
  city: "",
  zip: "",
  phone: "",
  notes: "",
};

function draftFrom(location: BmvLocation): BmvDraft {
  return {
    name: location.name,
    state: location.state ?? "",
    street_address: location.street_address ?? "",
    city: location.city ?? "",
    zip: location.zip ?? "",
    phone: location.phone ?? "",
    notes: location.notes ?? "",
  };
}

export function BmvLocationsManager({ initialLocations }: { initialLocations: BmvLocation[] }) {
  const [locations, setLocations] = useState<BmvLocation[]>(initialLocations);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<BmvDraft>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return locations;
    return locations.filter((location) =>
      [location.name, location.state, location.street_address, location.city, location.zip, location.phone, location.notes]
        .filter(Boolean)
        .some((value) => (value as string).toLowerCase().includes(term)),
    );
  }, [locations, search]);

  function openAdd() {
    setEditingId(null);
    setDraft(EMPTY);
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  function openEdit(location: BmvLocation) {
    setEditingId(location.id);
    setDraft(draftFrom(location));
    setError(null);
    setFieldErrors({});
    setOpen(true);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    const existing = editingId ? locations.find((item) => item.id === editingId) : null;
    try {
      const url = editingId ? `/api/bmv-locations/${editingId}` : "/api/bmv-locations";
      const response = await fetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, active: existing ? existing.active : true }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        location?: BmvLocation;
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.location) {
        setError(data.error ?? "Unable to save the BMV location.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      const saved = data.location;
      setLocations((current) => {
        const exists = current.some((item) => item.id === saved.id);
        return exists
          ? current.map((item) => (item.id === saved.id ? { ...item, ...saved } : item))
          : [...current, saved];
      });
      setOpen(false);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(location: BmvLocation) {
    const nextActive = !location.active;
    const message = nextActive
      ? `Reactivate ${location.name}? It will be available in BMV activity forms again.`
      : `Deactivate ${location.name}? Existing history keeps the reference, but it will not be offered for new BMV activities.`;
    if (!window.confirm(message)) return;
    setTogglingId(location.id);
    setActionError(null);
    try {
      const response = await fetch(`/api/bmv-locations/${location.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: nextActive }),
      });
      const data = (await response.json().catch(() => ({}))) as { location?: BmvLocation; error?: string };
      if (!response.ok || !data.location) {
        setActionError(data.error ?? "Unable to update the BMV location.");
        return;
      }
      const updated = data.location;
      setLocations((current) => current.map((item) => (item.id === updated.id ? updated : item)));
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
            placeholder="Search BMV locations…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search BMV locations"
          />
        </div>
        <button type="button" className="btn-primary w-full self-start sm:w-auto" onClick={openAdd}>
          <PlusIcon className="h-4 w-4" /> Add BMV Location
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
              No BMV locations found. Add a branch here or directly from a BMV activity form.
            </p>
          ) : (
            <div className="space-y-3 p-4 lg:hidden">
              {filtered.map((location) => (
                <article key={location.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words text-base font-bold text-slate-900">{location.name}</p>
                      {location.notes ? <p className="mt-0.5 break-words text-xs text-slate-500">{location.notes}</p> : null}
                    </div>
                    <Badge tone={location.active ? "green" : "slate"}>
                      {location.active ? "Active" : "Inactive"}
                    </Badge>
                  </div>
                  <dl className="mt-3 grid grid-cols-1 gap-y-2 text-sm">
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Address</dt>
                      <dd className="mt-0.5 break-words text-slate-700">
                        {location.street_address || "—"}
                        <span className="mt-0.5 block text-xs text-slate-500">
                          {[location.city, location.state, location.zip].filter(Boolean).join(", ") || "—"}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Phone</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{location.phone || "—"}</dd>
                    </div>
                  </dl>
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
          <table className="hidden w-full min-w-[820px] text-left text-sm lg:table">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3 font-semibold">Location name</th>
                <th className="px-4 py-3 font-semibold">Address</th>
                <th className="px-4 py-3 font-semibold">Phone</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No BMV locations found. Add a branch here or directly from a BMV activity form.
                  </td>
                </tr>
              ) : (
                filtered.map((location) => (
                  <tr key={location.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{location.name}</p>
                      {location.notes ? <p className="mt-0.5 text-xs text-slate-500">{location.notes}</p> : null}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      <p>{location.street_address || "—"}</p>
                      <p className="text-xs text-slate-500">
                        {[location.city, location.state, location.zip].filter(Boolean).join(", ") || "—"}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{location.phone || "—"}</td>
                    <td className="px-4 py-3">
                      <Badge tone={location.active ? "green" : "slate"}>{location.active ? "Active" : "Inactive"}</Badge>
                    </td>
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
                          className="btn-secondary px-3 py-1.5 text-xs"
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
            aria-label={editingId ? "Edit BMV location" : "Add BMV location"}
            className="relative max-h-[calc(100dvh-3rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                {editingId ? "Edit BMV Location" : "Add BMV Location"}
              </h2>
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
                <label htmlFor="bmv-form-name" className="label">
                  Location name
                </label>
                <input
                  id="bmv-form-name"
                  className={`input ${fieldErrors.name ? "input-error" : ""}`}
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  required
                />
                {fieldErrors.name ? <p className="field-error">{fieldErrors.name}</p> : null}
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="bmv-form-state" className="label">
                    State
                  </label>
                  <select
                    id="bmv-form-state"
                    className={`input ${fieldErrors.state ? "input-error" : ""}`}
                    value={draft.state}
                    onChange={(event) => setDraft({ ...draft, state: event.target.value })}
                  >
                    <option value="">—</option>
                    {US_STATES.map((state) => (
                      <option key={state.code} value={state.code}>
                        {state.code} — {state.name}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.state ? <p className="field-error">{fieldErrors.state}</p> : null}
                </div>
                <div>
                  <label htmlFor="bmv-form-phone" className="label">
                    Phone number
                  </label>
                  <input
                    id="bmv-form-phone"
                    className={`input ${fieldErrors.phone ? "input-error" : ""}`}
                    value={draft.phone}
                    onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
                  />
                  {fieldErrors.phone ? <p className="field-error">{fieldErrors.phone}</p> : null}
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="bmv-form-street" className="label">
                    Street address
                  </label>
                  <input
                    id="bmv-form-street"
                    className={`input ${fieldErrors.street_address ? "input-error" : ""}`}
                    value={draft.street_address}
                    onChange={(event) => setDraft({ ...draft, street_address: event.target.value })}
                  />
                  {fieldErrors.street_address ? <p className="field-error">{fieldErrors.street_address}</p> : null}
                </div>
                <div>
                  <label htmlFor="bmv-form-city" className="label">
                    City
                  </label>
                  <input
                    id="bmv-form-city"
                    className={`input ${fieldErrors.city ? "input-error" : ""}`}
                    value={draft.city}
                    onChange={(event) => setDraft({ ...draft, city: event.target.value })}
                  />
                  {fieldErrors.city ? <p className="field-error">{fieldErrors.city}</p> : null}
                </div>
                <div>
                  <label htmlFor="bmv-form-zip" className="label">
                    ZIP code
                  </label>
                  <input
                    id="bmv-form-zip"
                    className={`input ${fieldErrors.zip ? "input-error" : ""}`}
                    value={draft.zip}
                    onChange={(event) => setDraft({ ...draft, zip: event.target.value })}
                  />
                  {fieldErrors.zip ? <p className="field-error">{fieldErrors.zip}</p> : null}
                </div>
              </div>
              <div>
                <label htmlFor="bmv-form-notes" className="label">
                  Notes
                </label>
                <textarea
                  id="bmv-form-notes"
                  className="input min-h-[70px]"
                  value={draft.notes}
                  onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
                />
              </div>
              <div className="grid grid-cols-1 gap-2 sm:flex sm:justify-end sm:gap-3">
                <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setOpen(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
                  {saving ? "Saving…" : "Save BMV Location"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
