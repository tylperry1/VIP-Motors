"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertIcon } from "./Icons";
import { US_STATES } from "@/lib/constants";

type Duplicate = {
  contact_id: string;
  contact_number: string;
  name: string;
  phone: string | null;
  email: string | null;
  reasons: string[];
  customer_profile_id: string | null;
  dealer_profile_id: string | null;
};

const EMPTY = {
  role: "contact",
  first_name: "",
  last_name: "",
  business_name: "",
  job_title: "",
  phone: "",
  email: "",
  address_line1: "",
  city: "",
  state: "",
  zip: "",
  preferred_contact_method: "",
  notes: "",
  is_active: true,
  organization_type: "",
  organization_id: "",
  organization_name: "",
  role_label: "",
  is_primary: false,
};

export function DirectoryContactCreateForm({
  dealers,
  bmvOffices,
}: {
  dealers: Array<{ id: string; name: string }>;
  bmvOffices: Array<{ id: string; name: string; state: string | null }>;
}) {
  const router = useRouter();
  const [form, setForm] = useState(EMPTY);
  const [duplicates, setDuplicates] = useState<Duplicate[]>([]);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function update<K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setError(null);
    if (["first_name", "last_name", "business_name", "phone", "email"].includes(key)) {
      setDuplicates([]);
      setConfirmDuplicate(false);
    }
  }

  async function submit(saveAnyway = false) {
    setSaving(true);
    setError(null);
    try {
      if (!saveAnyway && !confirmDuplicate) {
        const query = new URLSearchParams();
        if (form.first_name) query.set("first_name", form.first_name);
        if (form.last_name) query.set("last_name", form.last_name);
        if (form.business_name) query.set("business_name", form.business_name);
        if (form.phone) query.set("phone", form.phone);
        if (form.email) query.set("email", form.email);
        const check = await fetch(`/api/contacts/check-duplicates?${query.toString()}`, { cache: "no-store" });
        const checkData = (await check.json().catch(() => ({}))) as { duplicates?: Duplicate[] };
        if ((checkData.duplicates ?? []).length > 0) {
          setDuplicates(checkData.duplicates ?? []);
          setError("A possible matching contact already exists. Use the existing contact or confirm to save anyway.");
          setSaving(false);
          return;
        }
      }
      const payload: Record<string, unknown> = { ...form, confirmDuplicate: saveAnyway || confirmDuplicate };
      delete payload.organization_type;
      delete payload.organization_id;
      delete payload.organization_name;
      delete payload.role_label;
      delete payload.is_primary;
      const response = await fetch("/api/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        contact?: { id: string };
        duplicates?: Duplicate[];
        error?: string;
        fields?: Record<string, string>;
      };
      if (response.status === 409) {
        setDuplicates(data.duplicates ?? []);
        setError(data.error ?? "Possible duplicate contact.");
        setSaving(false);
        return;
      }
      if (!response.ok || !data.contact) {
        setError(data.error ?? "Unable to create the contact.");
        setSaving(false);
        return;
      }
      if (form.organization_type && ((form.organization_type === "other" && form.organization_name.trim()) || form.organization_id)) {
        await fetch(`/api/directory/contacts/${data.contact.id}/affiliations`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organization_type: form.organization_type,
            organization_id: form.organization_type === "other" ? null : form.organization_id,
            organization_name: form.organization_name || null,
            role_label: form.role_label || null,
            is_primary: form.is_primary,
          }),
        }).catch(() => undefined);
      }
      router.push(`/directory/contacts/${data.contact.id}`);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const orgOptions = form.organization_type === "dealer" ? dealers : form.organization_type === "bmv_office" ? bmvOffices : [];

  return (
    <div className="mt-5">
      {error ? (
        <div role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
          <p className="flex items-start gap-2 font-medium"><AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>
          {duplicates.length > 0 ? (
            <div className="mt-2 space-y-2">
              {duplicates.map((match) => (
                <div key={match.contact_id} className="rounded border border-amber-200 bg-white/80 px-3 py-2 text-xs">
                  <p className="font-semibold text-slate-900">{match.name} ({match.contact_number})</p>
                  <p className="text-slate-600">{match.reasons.join(" and ")}{match.phone || match.email ? ` · ${[match.phone, match.email].filter(Boolean).join(" · ")}` : ""}</p>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    <Link href={`/directory/contacts/${match.contact_id}`} className="btn-secondary btn-sm">Open existing contact</Link>
                    {match.customer_profile_id ? <Link href={`/directory/customers/${match.customer_profile_id}`} className="btn-secondary btn-sm">Customer profile</Link> : null}
                    {match.dealer_profile_id ? <Link href={`/directory/dealers/${match.dealer_profile_id}`} className="btn-secondary btn-sm">Dealer profile</Link> : null}
                  </div>
                </div>
              ))}
              <button type="button" className="btn-secondary btn-sm" onClick={() => { setConfirmDuplicate(true); void submit(true); }} disabled={saving}>
                Save anyway as a new contact
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={(event) => { event.preventDefault(); void submit(false); }} className="space-y-5" noValidate>
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Person and contact details</h2>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="dc-first" className="label">First name</label>
              <input id="dc-first" className="input" value={form.first_name} onChange={(e) => update("first_name", e.target.value)} />
            </div>
            <div>
              <label htmlFor="dc-last" className="label">Last name</label>
              <input id="dc-last" className="input" value={form.last_name} onChange={(e) => update("last_name", e.target.value)} />
            </div>
            <div>
              <label htmlFor="dc-business" className="label">Business / organization display name</label>
              <input id="dc-business" className="input" value={form.business_name} onChange={(e) => update("business_name", e.target.value)} />
            </div>
            <div>
              <label htmlFor="dc-role" className="label">Contact type</label>
              <select id="dc-role" className="input" value={form.role} onChange={(e) => update("role", e.target.value)}>
                <option value="contact">Business contact</option>
                <option value="dealer_rep">Dealer representative</option>
                <option value="bmv_clerk">BMV clerk</option>
                <option value="employee">Employee</option>
                <option value="other">Other authorized contact</option>
              </select>
            </div>
            <div>
              <label htmlFor="dc-job" className="label">Job title</label>
              <input id="dc-job" className="input" value={form.job_title} onChange={(e) => update("job_title", e.target.value)} />
            </div>
            <div>
              <label htmlFor="dc-pref" className="label">Preferred contact method</label>
              <select id="dc-pref" className="input" value={form.preferred_contact_method} onChange={(e) => update("preferred_contact_method", e.target.value)}>
                <option value="">Not specified</option>
                <option value="phone">Phone</option>
                <option value="email">Email</option>
                <option value="text">Text</option>
                <option value="mail">Mail</option>
                <option value="any">Any</option>
              </select>
            </div>
            <div>
              <label htmlFor="dc-phone" className="label">Phone</label>
              <input id="dc-phone" className="input" value={form.phone} onChange={(e) => update("phone", e.target.value)} />
            </div>
            <div>
              <label htmlFor="dc-email" className="label">Email</label>
              <input id="dc-email" type="email" className="input" value={form.email} onChange={(e) => update("email", e.target.value)} />
            </div>
            <div>
              <label htmlFor="dc-active" className="label">Status</label>
              <select id="dc-active" className="input" value={form.is_active ? "active" : "inactive"} onChange={(e) => update("is_active", e.target.value === "active")}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="dc-address" className="label">Address</label>
              <input id="dc-address" className="input" value={form.address_line1} onChange={(e) => update("address_line1", e.target.value)} />
            </div>
            <div>
              <label htmlFor="dc-city" className="label">City</label>
              <input id="dc-city" className="input" value={form.city} onChange={(e) => update("city", e.target.value)} />
            </div>
            <div>
              <label htmlFor="dc-state" className="label">State</label>
              <select id="dc-state" className="input" value={form.state} onChange={(e) => update("state", e.target.value)}>
                <option value="">—</option>
                {US_STATES.map((state) => <option key={state.code} value={state.code}>{state.code}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="dc-zip" className="label">ZIP</label>
              <input id="dc-zip" className="input" value={form.zip} onChange={(e) => update("zip", e.target.value)} />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="dc-notes" className="label">Notes</label>
              <textarea id="dc-notes" className="input min-h-[80px]" value={form.notes} onChange={(e) => update("notes", e.target.value)} />
            </div>
          </div>
        </section>

        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Organization affiliation (optional)</h2>
          <p className="mt-1 text-xs text-slate-500">Connect this person to a dealer, a BMV office or another organization. One person can hold multiple affiliations.</p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="dc-org-type" className="label">Organization type</label>
              <select id="dc-org-type" className="input" value={form.organization_type} onChange={(e) => setForm((c) => ({ ...c, organization_type: e.target.value, organization_id: "", organization_name: "" }))}>
                <option value="">No affiliation now</option>
                <option value="dealer">Dealership</option>
                <option value="bmv_office">BMV office</option>
                <option value="other">Other organization</option>
              </select>
            </div>
            {form.organization_type === "other" ? (
              <div>
                <label htmlFor="dc-org-name" className="label">Organization name</label>
                <input id="dc-org-name" className="input" value={form.organization_name} onChange={(e) => update("organization_name", e.target.value)} />
              </div>
            ) : form.organization_type ? (
              <div>
                <label htmlFor="dc-org-id" className="label">Organization</label>
                <select id="dc-org-id" className="input" value={form.organization_id} onChange={(e) => update("organization_id", e.target.value)}>
                  <option value="">Select organization…</option>
                  {orgOptions.map((org) => (
                    <option key={org.id} value={org.id}>{"state" in org && org.state ? `${org.state} — ` : ""}{org.name}</option>
                  ))}
                </select>
              </div>
            ) : null}
            {form.organization_type ? (
              <>
                <div>
                  <label htmlFor="dc-org-role" className="label">Relationship / role label</label>
                  <input id="dc-org-role" className="input" placeholder="e.g. Primary contact, Clerk" value={form.role_label} onChange={(e) => update("role_label", e.target.value)} />
                </div>
                <label className="flex min-h-[44px] items-center gap-2 self-end text-sm text-slate-700">
                  <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={form.is_primary} onChange={(e) => update("is_primary", e.target.checked)} />
                  Primary contact for this organization
                </label>
              </>
            ) : null}
          </div>
        </section>

        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Link href="/directory/contacts" className="btn-secondary w-full text-center sm:w-auto">Cancel</Link>
          <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>{saving ? "Checking and saving…" : "Create contact"}</button>
        </div>
      </form>
    </div>
  );
}
