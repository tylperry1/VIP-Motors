"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ContactAffiliation } from "@/lib/directory";

const EMPTY = {
  organization_type: "dealer",
  organization_id: "",
  organization_name: "",
  job_title: "",
  role_label: "",
  is_primary: false,
  notes: "",
};

export function DirectoryAffiliationManager({
  contactId,
  initialAffiliations,
  dealers,
  bmvOffices,
  canEdit,
}: {
  contactId: string;
  initialAffiliations: ContactAffiliation[];
  dealers: Array<{ id: string; name: string }>;
  bmvOffices: Array<{ id: string; name: string; state: string | null }>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [affiliations, setAffiliations] = useState(initialAffiliations);
  const [form, setForm] = useState(EMPTY);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const options = form.organization_type === "dealer" ? dealers : form.organization_type === "bmv_office" ? bmvOffices : [];

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/directory/contacts/${contactId}/affiliations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await response.json().catch(() => ({}))) as { affiliation?: ContactAffiliation & { resolved_name?: string }; error?: string };
      if (!response.ok || !data.affiliation) {
        setError(data.error ?? "Unable to save the organization affiliation.");
        return;
      }
      const saved = data.affiliation;
      setAffiliations((current) => [
        { ...saved, organization_name: saved.organization_name ?? saved.resolved_name ?? null },
        ...current.filter((item) => item.id !== saved.id),
      ]);
      setForm(EMPTY);
      setAdding(false);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm("Remove this organization affiliation from the contact?")) return;
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/directory/affiliations/${id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to remove the affiliation.");
        return;
      }
      setAffiliations((current) => current.filter((item) => item.id !== id));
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
      {affiliations.length === 0 ? (
        <p className="text-sm text-slate-500">No organization affiliations recorded yet.</p>
      ) : (
        <ul className="space-y-2">
          {affiliations.map((affiliation) => (
            <li key={affiliation.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  {affiliation.organization_type === "dealer" && affiliation.dealer_id ? (
                    <Link href={`/directory/dealers/${affiliation.dealer_id}`} className="font-semibold text-brand-700 hover:text-brand-600">
                      {affiliation.organization_name || "Dealer"}
                    </Link>
                  ) : affiliation.organization_type === "bmv_office" && affiliation.bmv_office_id ? (
                    <Link href={`/directory/bmv-offices/${affiliation.bmv_office_id}`} className="font-semibold text-brand-700 hover:text-brand-600">
                      {affiliation.organization_name || "BMV office"}
                    </Link>
                  ) : (
                    <span className="font-semibold text-slate-900">{affiliation.organization_name || "Organization"}</span>
                  )}
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {affiliation.organization_type === "bmv_office" ? "BMV Office" : affiliation.organization_type === "dealer" ? "Dealer" : "Other"}
                  </span>
                  {affiliation.is_primary ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">Primary</span> : null}
                </div>
                <p className="mt-0.5 break-words text-xs text-slate-600">
                  {[affiliation.job_title, affiliation.role_label].filter(Boolean).join(" · ") || "No role label"}
                </p>
                {affiliation.notes ? <p className="mt-0.5 break-words text-xs text-slate-500">{affiliation.notes}</p> : null}
              </div>
              {canEdit ? (
                <button type="button" className="btn-secondary btn-sm" onClick={() => void remove(affiliation.id)} disabled={busyId === affiliation.id}>
                  {busyId === affiliation.id ? "Removing…" : "Remove"}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {canEdit && !adding ? (
        <button type="button" className="btn-secondary btn-sm mt-3" onClick={() => setAdding(true)}>+ Add organization affiliation</button>
      ) : null}

      {canEdit && adding ? (
        <form onSubmit={add} className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="aff-type">Organization type</label>
              <select id="aff-type" className="input" value={form.organization_type} onChange={(e) => setForm((c) => ({ ...c, organization_type: e.target.value, organization_id: "", organization_name: "" }))}>
                <option value="dealer">Dealership</option>
                <option value="bmv_office">BMV office</option>
                <option value="other">Other organization</option>
              </select>
            </div>
            {form.organization_type === "other" ? (
              <div>
                <label className="label" htmlFor="aff-name">Organization name</label>
                <input id="aff-name" className="input" value={form.organization_name} onChange={(e) => setForm((c) => ({ ...c, organization_name: e.target.value }))} required />
              </div>
            ) : (
              <div>
                <label className="label" htmlFor="aff-org">Organization</label>
                <select id="aff-org" className="input" value={form.organization_id} onChange={(e) => setForm((c) => ({ ...c, organization_id: e.target.value }))} required>
                  <option value="">Select organization…</option>
                  {options.map((org) => (
                    <option key={org.id} value={org.id}>{"state" in org && org.state ? `${org.state} — ` : ""}{org.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div><label className="label" htmlFor="aff-job">Job title</label><input id="aff-job" className="input" value={form.job_title} onChange={(e) => setForm((c) => ({ ...c, job_title: e.target.value }))} /></div>
            <div><label className="label" htmlFor="aff-role">Role label</label><input id="aff-role" className="input" placeholder="Primary contact, Clerk, Manager…" value={form.role_label} onChange={(e) => setForm((c) => ({ ...c, role_label: e.target.value }))} /></div>
            <div className="sm:col-span-2"><label className="label" htmlFor="aff-notes">Notes</label><input id="aff-notes" className="input" value={form.notes} onChange={(e) => setForm((c) => ({ ...c, notes: e.target.value }))} /></div>
            <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={form.is_primary} onChange={(e) => setForm((c) => ({ ...c, is_primary: e.target.checked }))} />
              Primary contact for this organization
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary btn-sm" disabled={saving}>{saving ? "Saving…" : "Save affiliation"}</button>
            <button type="button" className="btn-secondary btn-sm" onClick={() => { setAdding(false); setError(null); }} disabled={saving}>Cancel</button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
