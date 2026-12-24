"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AlertIcon, PencilIcon, PlusIcon, SearchIcon, XIcon } from "./Icons";
import { FormActions, FormSection } from "./FormSection";
import { BulkActionBar, BulkSelectCell, BulkSelectCheckbox, BulkSelectHeader, BulkSelectionProvider } from "./BulkSelection";
import { US_STATES } from "@/lib/constants";
import type { Dealer } from "@/lib/dealers";

type DealerDraft = {
  name: string;
  contact_name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  notes: string;
  license_number: string;
  fi_number: string;
  vendor_number: string;
  license_state: string;
  license_expiration: string;
};

type DealerDuplicate = {
  contact_id: string;
  contact_number: string;
  name: string;
  phone: string | null;
  email: string | null;
  roles: string[];
  dealer_profile_id: string | null;
  reasons: string[];
};

const EMPTY: DealerDraft = {
  name: "",
  contact_name: "",
  phone: "",
  email: "",
  address: "",
  city: "",
  state: "",
  zip: "",
  notes: "",
  license_number: "",
  fi_number: "",
  vendor_number: "",
  license_state: "",
  license_expiration: "",
};

function draftFrom(dealer: Dealer): DealerDraft {
  return {
    name: dealer.name,
    contact_name: dealer.contact_name ?? "",
    phone: dealer.phone ?? "",
    email: dealer.email ?? "",
    address: dealer.address ?? "",
    city: dealer.city ?? "",
    state: dealer.state ?? "",
    zip: dealer.zip ?? "",
    notes: dealer.notes ?? "",
    license_number: dealer.dealer_number ?? dealer.license_number ?? "",
    fi_number: dealer.fi_number ?? "",
    vendor_number: dealer.vendor_number ?? "",
    license_state: dealer.license_state ?? "",
    license_expiration: dealer.license_expiration ?? "",
  };
}

export function DealersManager({
  initialDealers,
  canArchive,
  canDeletePermanent,
}: {
  initialDealers: Dealer[];
  canArchive: boolean;
  canDeletePermanent: boolean;
}) {
  const [dealers, setDealers] = useState<Dealer[]>(initialDealers);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DealerDraft>(EMPTY);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [duplicates, setDuplicates] = useState<DealerDuplicate[]>([]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return dealers;
    return dealers.filter((dealer) =>
      [dealer.name, dealer.contact_name, dealer.phone, dealer.email, dealer.license_number, dealer.fi_number, dealer.vendor_number, dealer.city, dealer.state]
        .filter(Boolean)
        .some((value) => (value as string).toLowerCase().includes(term)),
    );
  }, [dealers, search]);

  function openAdd() {
    setEditingId(null);
    setDraft(EMPTY);
    setError(null);
    setFieldErrors({});
    setDuplicates([]);
    setOpen(true);
  }

  function openEdit(dealer: Dealer) {
    setEditingId(dealer.id);
    setDraft(draftFrom(dealer));
    setError(null);
    setFieldErrors({});
    setDuplicates([]);
    setOpen(true);
  }

  async function save(confirmDuplicate = false, existingContactId?: string) {
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const url = editingId ? `/api/dealers/${editingId}` : "/api/dealers";
      const payload = existingContactId
        ? { existing_contact_id: existingContactId }
        : { ...draft, confirmDuplicate };
      const response = await fetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        dealer?: Dealer;
        duplicates?: DealerDuplicate[];
        error?: string;
        fields?: Record<string, string>;
      };
      if (response.status === 409) {
        setDuplicates(data.duplicates ?? []);
        setError(data.error ?? "A possible matching contact already exists.");
        return;
      }
      if (!response.ok || !data.dealer) {
        setError(data.error ?? "Unable to save the dealer.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      const saved = data.dealer;
      setDealers((current) => {
        const exists = current.some((item) => item.id === saved.id);
        return exists ? current.map((item) => (item.id === saved.id ? { ...item, ...saved } : item)) : [...current, saved];
      });
      setDuplicates([]);
      setOpen(false);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const bulkItems = filtered.map((dealer) => ({
    id: dealer.id,
    label: dealer.name,
    detail: [dealer.phone, [dealer.city, dealer.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ") || null,
  }));

  return (
    <BulkSelectionProvider
      recordType="dealer"
      items={bulkItems}
      canArchive={canArchive}
      canDeletePermanent={canDeletePermanent}
      onCompleted={(ids) => setDealers((current) => current.filter((dealer) => !ids.includes(dealer.id)))}
    >
    <div className="mt-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            className="input pl-9"
            placeholder="Search dealers…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search dealers"
          />
        </div>
        <button type="button" className="btn-primary w-full self-start sm:w-auto" onClick={openAdd}>
          <PlusIcon className="h-4 w-4" /> Add Dealer
        </button>
      </div>

      <BulkActionBar />

      <div className="card mt-4 overflow-hidden">
        <div className="overflow-x-auto">
          {filtered.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-500 lg:hidden">
              No dealers found. Add a dealer here, or add one during a dealer handoff.
            </p>
          ) : (
            <div className="space-y-3 p-4 lg:hidden">
              {filtered.map((dealer) => (
                <article key={dealer.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-1">
                      <BulkSelectCheckbox id={dealer.id} label={dealer.name} />
                      <Link href={`/dealers/${dealer.id}`} className="inline-flex min-h-[44px] min-w-0 items-center break-words text-base font-bold text-slate-900 hover:text-brand-700">
                        {dealer.name}
                      </Link>
                    </div>
                    <button
                      type="button"
                      className="icon-button shrink-0"
                      onClick={() => openEdit(dealer)}
                      aria-label={`Edit ${dealer.name}`}
                      title="Edit"
                    >
                      <PencilIcon className="h-4 w-4" />
                    </button>
                  </div>
                  <dl className="mt-2 grid grid-cols-1 gap-y-2 text-sm">
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dealer number</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{dealer.dealer_number ?? dealer.license_number ?? "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">FI / Vendor</dt>
                      <dd className="mt-0.5 break-words text-slate-700">
                        FI: {dealer.fi_number || "—"} · Vendor: {dealer.vendor_number || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Contact</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{dealer.contact_name || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Phone</dt>
                      <dd className="mt-0.5 break-words text-slate-700">{dealer.phone || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Email</dt>
                      <dd className="mt-0.5 break-all text-slate-700">{dealer.email || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Location</dt>
                      <dd className="mt-0.5 break-words text-slate-700">
                        {[dealer.city, dealer.state, dealer.zip].filter(Boolean).join(", ") || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Handoffs</dt>
                      <dd className="mt-0.5 font-medium text-slate-700">{dealer.handoff_count ?? 0}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
          )}
          <table className="hidden w-full min-w-[720px] text-left text-sm lg:table">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <BulkSelectHeader />
                <th className="px-4 py-3 font-semibold">Dealer</th>
                <th className="px-4 py-3 font-semibold">Dealer No.</th>
                <th className="px-4 py-3 font-semibold">Contact</th>
                <th className="px-4 py-3 font-semibold">Phone</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <th className="px-4 py-3 font-semibold">Location</th>
                <th className="px-4 py-3 text-right font-semibold">Handoffs</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={canArchive ? 9 : 8} className="px-4 py-8 text-center text-slate-500">
                    No dealers found. Add a dealer here, or add one during a dealer handoff.
                  </td>
                </tr>
              ) : (
                filtered.map((dealer) => (
                  <tr key={dealer.id} className="hover:bg-slate-50/70">
                    <BulkSelectCell id={dealer.id} label={dealer.name} />
                    <td className="px-4 py-3 font-medium text-slate-900">
                      <Link href={`/dealers/${dealer.id}`} className="hover:text-brand-700">
                        {dealer.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{dealer.dealer_number ?? dealer.license_number ?? "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{dealer.contact_name || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{dealer.phone || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{dealer.email || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {[dealer.city, dealer.state, dealer.zip].filter(Boolean).join(", ") || "—"}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-600">{dealer.handoff_count ?? 0}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        className="icon-button"
                        onClick={() => openEdit(dealer)}
                        aria-label={`Edit ${dealer.name}`}
                        title="Edit"
                      >
                        <PencilIcon className="h-4 w-4" />
                      </button>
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
            aria-label={editingId ? "Edit dealer" : "Add dealer"}
            className="relative max-h-[calc(100dvh-3rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between">
              <h2 className="text-lg font-semibold text-slate-900">{editingId ? "Edit Dealer" : "Add Dealer"}</h2>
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

            {duplicates.length > 0 ? (
              <div role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                <p className="font-semibold">Possible existing contact — use it instead of creating a duplicate:</p>
                <ul className="mt-2 space-y-2">
                  {duplicates.map((match) => (
                    <li key={match.contact_id} className="rounded border border-amber-200 bg-white/70 px-2.5 py-1.5 text-xs">
                      <p className="font-semibold">{match.name} ({match.contact_number})</p>
                      <p className="text-slate-600">
                        {match.reasons.join(" and ")}
                        {match.roles.length > 0 ? ` · ${match.roles.join(" / ")}` : ""}
                      </p>
                      <p className="text-slate-500">{[match.phone, match.email].filter(Boolean).join(" · ")}</p>
                      <button
                        type="button"
                        className="btn-secondary btn-sm mt-1.5"
                        disabled={saving}
                        onClick={() => void save(false, match.contact_id)}
                      >
                        {match.dealer_profile_id ? "Use this existing dealer" : "Use this contact and add Dealer role"}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <form onSubmit={(event) => { event.preventDefault(); void save(false); }} className="mt-4 space-y-5" noValidate>
              <FormSection title="Business Information">
              <div>
                <label htmlFor="dealer-form-name" className="label">Dealer business name</label>
                <input
                  id="dealer-form-name"
                  className={`input ${fieldErrors.name ? "input-error" : ""}`}
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  required
                />
                {fieldErrors.name ? <p className="field-error">{fieldErrors.name}</p> : null}
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="dealer-form-contact" className="label">Contact name</label>
                  <input
                    id="dealer-form-contact"
                    className="input"
                    value={draft.contact_name}
                    onChange={(event) => setDraft({ ...draft, contact_name: event.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="dealer-form-phone" className="label">Phone</label>
                  <input
                    id="dealer-form-phone"
                    className="input"
                    value={draft.phone}
                    onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="dealer-form-email" className="label">Email</label>
                  <input
                    id="dealer-form-email"
                    type="email"
                    className="input"
                    value={draft.email}
                    onChange={(event) => setDraft({ ...draft, email: event.target.value })}
                  />
                  {fieldErrors.email ? <p className="field-error">{fieldErrors.email}</p> : null}
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="dealer-form-address" className="label">Address</label>
                  <input
                    id="dealer-form-address"
                    className="input"
                    value={draft.address}
                    onChange={(event) => setDraft({ ...draft, address: event.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="dealer-form-city" className="label">City</label>
                  <input
                    id="dealer-form-city"
                    className="input"
                    value={draft.city}
                    onChange={(event) => setDraft({ ...draft, city: event.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="dealer-form-state" className="label">State</label>
                    <select
                      id="dealer-form-state"
                      className="input"
                      value={draft.state}
                      onChange={(event) => setDraft({ ...draft, state: event.target.value })}
                    >
                      <option value="">—</option>
                      {US_STATES.map((state) => (
                        <option key={state.code} value={state.code}>
                          {state.code}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="dealer-form-zip" className="label">ZIP</label>
                    <input
                      id="dealer-form-zip"
                      className="input"
                      value={draft.zip}
                      onChange={(event) => setDraft({ ...draft, zip: event.target.value })}
                    />
                  </div>
                </div>
              </div>
              </FormSection>
              <FormSection title="Dealer License & Notes">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="dealer-form-license-number" className="label">Dealer number</label>
                  <input
                    id="dealer-form-license-number"
                    className="input"
                    value={draft.license_number}
                    onChange={(event) => setDraft({ ...draft, license_number: event.target.value })}
                    placeholder="License / registration number"
                  />
                </div>
                <div>
                  <label htmlFor="dealer-form-license-state" className="label">License state</label>
                  <select
                    id="dealer-form-license-state"
                    className="input"
                    value={draft.license_state}
                    onChange={(event) => setDraft({ ...draft, license_state: event.target.value })}
                  >
                    <option value="">—</option>
                    {US_STATES.map((state) => (
                      <option key={state.code} value={state.code}>{state.code}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="dealer-form-license-expiration" className="label">License expiration</label>
                  <input
                    id="dealer-form-license-expiration"
                    type="date"
                    className="input"
                    value={draft.license_expiration}
                    onChange={(event) => setDraft({ ...draft, license_expiration: event.target.value })}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="dealer-form-fi-number" className="label">FI number</label>
                  <input
                    id="dealer-form-fi-number"
                    className="input"
                    value={draft.fi_number}
                    onChange={(event) => setDraft({ ...draft, fi_number: event.target.value })}
                    placeholder="Dedicated FI number"
                  />
                </div>
                <div>
                  <label htmlFor="dealer-form-vendor-number" className="label">Vendor number</label>
                  <input
                    id="dealer-form-vendor-number"
                    className="input"
                    value={draft.vendor_number}
                    onChange={(event) => setDraft({ ...draft, vendor_number: event.target.value })}
                    placeholder="Dedicated vendor number"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="dealer-form-notes" className="label">Notes</label>
                <textarea
                  id="dealer-form-notes"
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
                {duplicates.length > 0 && !editingId ? (
                  <button
                    type="button"
                    className="btn-secondary w-full sm:w-auto"
                    disabled={saving}
                    onClick={() => void save(true)}
                  >
                    Save anyway
                  </button>
                ) : null}
                <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
                  {saving ? "Saving…" : "Save Dealer"}
                </button>
              </FormActions>
            </form>
          </div>
        </div>
      ) : null}
    </div>
    </BulkSelectionProvider>
  );
}
