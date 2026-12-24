"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { FormActions, FormSection } from "./FormSection";
import { AlertIcon, PencilIcon, PlusIcon, SearchIcon, XIcon } from "./Icons";
import { Badge } from "./Badge";
import { US_STATES } from "@/lib/constants";
import type { BmvLocation, BmvLocationUsage } from "@/lib/bmv-locations";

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
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [stateFilter, setStateFilter] = useState("");
  const [open, setOpen] = useState(false);
  const [usage, setUsage] = useState<BmvLocationUsage | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<BmvDraft>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const availableStates = useMemo(
    () => Array.from(new Set(locations.map((location) => location.state).filter(Boolean) as string[])).sort(),
    [locations],
  );

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return locations.filter((location) => {
      if (statusFilter === "active" && !location.active) return false;
      if (statusFilter === "inactive" && location.active) return false;
      if (stateFilter && (location.state ?? "") !== stateFilter) return false;
      if (!term) return true;
      return [location.name, location.state, location.street_address, location.city, location.zip, location.phone, location.notes]
        .filter(Boolean)
        .some((value) => (value as string).toLowerCase().includes(term));
    });
  }, [locations, search, statusFilter, stateFilter]);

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
      setLocations((current) => current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
    } catch {
      setActionError("Network error. Please try again.");
    } finally {
      setTogglingId(null);
    }
  }

  async function openUsage(location: BmvLocation) {
    setUsageLoading(true);
    setUsageError(null);
    setUsage(null);
    try {
      const response = await fetch(`/api/bmv-locations/${location.id}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as BmvLocationUsage & { error?: string };
      if (!response.ok) {
        setUsageError(data.error ?? "Unable to load BMV location references.");
      } else {
        setUsage(data);
      }
    } catch {
      setUsageError("Network error. Please try again.");
    } finally {
      setUsageLoading(false);
    }
  }

  return (
    <div className="mt-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="grid w-full grid-cols-1 gap-2 min-[420px]:grid-cols-3 lg:max-w-3xl">
          <div className="relative min-[420px]:col-span-3">
            <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              className="input pl-9"
              placeholder="Search by office name, city, state, ZIP, phone or address…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search BMV locations"
            />
          </div>
          <div>
            <label htmlFor="bmv-directory-state-filter" className="sr-only">
              Filter by state
            </label>
            <select
              id="bmv-directory-state-filter"
              className="input"
              value={stateFilter}
              onChange={(event) => setStateFilter(event.target.value)}
            >
              <option value="">All states</option>
              {availableStates.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="bmv-directory-status-filter" className="sr-only">
              Filter by status
            </label>
            <select
              id="bmv-directory-status-filter"
              className="input"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as "all" | "active" | "inactive")}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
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
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Used in</dt>
                      <dd className="mt-0.5 break-words text-slate-700">
                        {location.title_transaction_count ?? 0} title activities · {location.workflow_count ?? 0} workflows
                      </dd>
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
                    <button
                      type="button"
                      className="btn-secondary col-span-2 w-full"
                      onClick={() => void openUsage(location)}
                    >
                      Review where used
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
                <th className="px-4 py-3 font-semibold">Used in</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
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
                    <td className="px-4 py-3 text-slate-600">
                      <span className="block whitespace-nowrap">
                        {location.title_transaction_count ?? 0} title activities
                      </span>
                      <span className="block whitespace-nowrap text-xs text-slate-500">
                        {location.workflow_count ?? 0} workflows
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={location.active ? "green" : "slate"}>{location.active ? "Active" : "Inactive"}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => void openUsage(location)}
                        >
                          Where used
                        </button>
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

            <form onSubmit={save} className="mt-4 space-y-5" noValidate>
              <FormSection title="BMV Location Details">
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
              </FormSection>
              <FormActions className="justify-end">
                <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setOpen(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
                  {saving ? "Saving…" : "Save BMV Location"}
                </button>
              </FormActions>
            </form>
          </div>
        </div>
      ) : null}

      {usage || usageLoading || usageError ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center px-4 py-6">
          <button
            type="button"
            aria-label="Close BMV location references"
            className="absolute inset-0 bg-slate-900/50"
            onClick={() => {
              setUsage(null);
              setUsageError(null);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="BMV location references"
            className="relative max-h-[calc(100dvh-3rem)] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Where this BMV office is used</h2>
                {usage ? (
                  <p className="mt-0.5 text-xs text-slate-500">
                    {usage.location.name} · {usage.title_transaction_count} title activities · {usage.workflow_count}{" "}
                    workflows
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close"
                onClick={() => {
                  setUsage(null);
                  setUsageError(null);
                }}
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            {usageLoading ? <p className="mt-4 text-sm text-slate-500">Loading references…</p> : null}
            {usageError ? (
              <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{usageError}</span>
              </div>
            ) : null}
            {usage ? (
              <div className="mt-4 space-y-4">
                {!usage.location.active ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    This office is inactive. It stays visible in historical records and filters.
                  </p>
                ) : null}
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Title activities</h3>
                  {usage.title_transactions.length === 0 ? (
                    <p className="mt-1 text-sm text-slate-500">No title activities reference this office.</p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {usage.title_transactions.map((entry) => (
                        <li key={entry.id} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                          <Link href={`/vehicles/${entry.vehicle_id}#title-history`} className="font-semibold text-brand-700 hover:text-brand-600">
                            {entry.vehicle_label || entry.vin}
                          </Link>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {entry.transaction_date} · {entry.vin} · saved office:{" "}
                            {entry.bmv_location_name_snapshot || "—"}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">BMV workflows</h3>
                  {usage.workflows.length === 0 ? (
                    <p className="mt-1 text-sm text-slate-500">No BMV workflows reference this office.</p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {usage.workflows.map((workflow) => (
                        <li key={workflow.id} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                          <Link href={`/bmv-documents/workflows/${workflow.id}`} className="font-semibold text-brand-700 hover:text-brand-600">
                            {workflow.workflow_number} · {workflow.template_name}
                          </Link>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {workflow.state_code} · started {workflow.start_date} · {workflow.status}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
