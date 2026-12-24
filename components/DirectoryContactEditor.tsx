"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { US_STATES } from "@/lib/constants";
import type { Contact } from "@/lib/contacts";

export function DirectoryContactEditor({
  contact,
  locations,
}: {
  contact: Contact;
  locations: Array<{ id: string; name: string; active?: boolean }>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    first_name: contact.first_name,
    last_name: contact.last_name,
    business_name: contact.business_name ?? "",
    job_title: contact.job_title ?? "",
    phone: contact.phone ?? "",
    email: contact.email ?? "",
    address_line1: contact.address_line1 ?? "",
    city: contact.city ?? "",
    state: contact.state ?? "",
    zip: contact.zip ?? "",
    mailing_address_line1: contact.mailing_address_line1 ?? "",
    mailing_city: contact.mailing_city ?? "",
    mailing_state: contact.mailing_state ?? "",
    mailing_zip: contact.mailing_zip ?? "",
    preferred_contact_method: contact.preferred_contact_method ?? "",
    notes: contact.notes ?? "",
    is_active: contact.is_active,
    dealership_location: contact.dealership_location ?? "",
  });

  function update(key: keyof typeof form, value: string | boolean) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/contacts/${contact.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
      if (!response.ok) {
        setError(data.fields ? Object.values(data.fields).join(" ") : data.error ?? "Unable to save the contact.");
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>
        Edit contact
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center px-4 py-6">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-slate-900/50" onClick={() => (!saving ? setOpen(false) : undefined)} />
      <div role="dialog" aria-modal="true" aria-label="Edit contact" className="relative max-h-[calc(100dvh-3rem)] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold text-slate-900">Edit Contact</h2>
          <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Close" disabled={saving}>✕</button>
        </div>
        {error ? <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
        <form onSubmit={save} className="mt-4 space-y-4" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div><label className="label" htmlFor="dce-first">First name</label><input id="dce-first" className="input" value={form.first_name} onChange={(e) => update("first_name", e.target.value)} /></div>
            <div><label className="label" htmlFor="dce-last">Last name</label><input id="dce-last" className="input" value={form.last_name} onChange={(e) => update("last_name", e.target.value)} /></div>
            <div><label className="label" htmlFor="dce-business">Business / display name</label><input id="dce-business" className="input" value={form.business_name} onChange={(e) => update("business_name", e.target.value)} /></div>
            <div><label className="label" htmlFor="dce-job">Job title</label><input id="dce-job" className="input" value={form.job_title} onChange={(e) => update("job_title", e.target.value)} /></div>
            <div><label className="label" htmlFor="dce-phone">Phone</label><input id="dce-phone" className="input" value={form.phone} onChange={(e) => update("phone", e.target.value)} /></div>
            <div><label className="label" htmlFor="dce-email">Email</label><input id="dce-email" type="email" className="input" value={form.email} onChange={(e) => update("email", e.target.value)} /></div>
            <div>
              <label className="label" htmlFor="dce-pref">Preferred contact method</label>
              <select id="dce-pref" className="input" value={form.preferred_contact_method} onChange={(e) => update("preferred_contact_method", e.target.value)}>
                <option value="">Not specified</option>
                <option value="phone">Phone</option><option value="email">Email</option><option value="text">Text</option><option value="mail">Mail</option><option value="any">Any</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="dce-location">Dealership location</label>
              <select id="dce-location" className="input" value={form.dealership_location} onChange={(e) => update("dealership_location", e.target.value)}>
                <option value="">Unassigned</option>
                {locations.map((location) => <option key={location.id} value={location.name}>{location.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="dce-active">Status</label>
              <select id="dce-active" className="input" value={form.is_active ? "active" : "inactive"} onChange={(e) => update("is_active", e.target.value === "active")}>
                <option value="active">Active</option><option value="inactive">Inactive</option>
              </select>
            </div>
            <div className="sm:col-span-2"><label className="label" htmlFor="dce-address">Physical address</label><input id="dce-address" className="input" value={form.address_line1} onChange={(e) => update("address_line1", e.target.value)} /></div>
            <div><label className="label" htmlFor="dce-city">City</label><input id="dce-city" className="input" value={form.city} onChange={(e) => update("city", e.target.value)} /></div>
            <div>
              <label className="label" htmlFor="dce-state">State</label>
              <select id="dce-state" className="input" value={form.state} onChange={(e) => update("state", e.target.value)}>
                <option value="">—</option>
                {US_STATES.map((state) => <option key={state.code} value={state.code}>{state.code}</option>)}
              </select>
            </div>
            <div><label className="label" htmlFor="dce-zip">ZIP</label><input id="dce-zip" className="input" value={form.zip} onChange={(e) => update("zip", e.target.value)} /></div>
            <div className="sm:col-span-2 lg:col-span-3"><label className="label" htmlFor="dce-mail-address">Mailing address</label><input id="dce-mail-address" className="input" value={form.mailing_address_line1} onChange={(e) => update("mailing_address_line1", e.target.value)} /></div>
            <div><label className="label" htmlFor="dce-mail-city">Mailing city</label><input id="dce-mail-city" className="input" value={form.mailing_city} onChange={(e) => update("mailing_city", e.target.value)} /></div>
            <div>
              <label className="label" htmlFor="dce-mail-state">Mailing state</label>
              <select id="dce-mail-state" className="input" value={form.mailing_state} onChange={(e) => update("mailing_state", e.target.value)}>
                <option value="">—</option>
                {US_STATES.map((state) => <option key={state.code} value={state.code}>{state.code}</option>)}
              </select>
            </div>
            <div><label className="label" htmlFor="dce-mail-zip">Mailing ZIP</label><input id="dce-mail-zip" className="input" value={form.mailing_zip} onChange={(e) => update("mailing_zip", e.target.value)} /></div>
            <div className="sm:col-span-2 lg:col-span-3"><label className="label" htmlFor="dce-notes">Notes</label><textarea id="dce-notes" className="input min-h-[70px]" value={form.notes} onChange={(e) => update("notes", e.target.value)} /></div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setOpen(false)} disabled={saving}>Cancel</button>
            <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>{saving ? "Saving…" : "Save contact"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
