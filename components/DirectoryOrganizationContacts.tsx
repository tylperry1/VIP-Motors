"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "./Badge";

type OrgContact = {
  affiliation_id: string | null;
  contact_id: string;
  contact_number: string;
  name: string;
  phone: string | null;
  email: string | null;
  job_title: string | null;
  role_label: string | null;
  is_primary: boolean;
  is_active: boolean;
};

export function DirectoryOrganizationContacts({
  organizationType,
  organizationId,
  initialContacts,
  contactOptions,
  canEdit,
}: {
  organizationType: "dealer" | "bmv_office" | "location";
  organizationId: string;
  initialContacts: OrgContact[];
  contactOptions: Array<{ id: string; contact_number: string; name: string; phone: string | null; email: string | null }>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [contacts, setContacts] = useState(initialContacts);
  const [open, setOpen] = useState(false);
  const [contactId, setContactId] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [roleLabel, setRoleLabel] = useState("");
  const [isPrimary, setIsPrimary] = useState(false);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const existingIds = new Set(contacts.map((item) => item.contact_id));
  const options = contactOptions.filter((contact) => !existingIds.has(contact.id));

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contactId) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/directory/contacts/${contactId}/affiliations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization_type: organizationType,
          organization_id: organizationId,
          job_title: jobTitle || null,
          role_label: roleLabel || null,
          is_primary: isPrimary,
          notes: notes || null,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        affiliation?: { id: string; organization_name?: string | null };
        error?: string;
      };
      if (!response.ok || !data.affiliation) {
        setError(data.error ?? "Unable to link the contact to this organization.");
        return;
      }
      const selected = contactOptions.find((contact) => contact.id === contactId);
      if (selected) {
        const next: OrgContact = {
          affiliation_id: data.affiliation.id,
          contact_id: selected.id,
          contact_number: selected.contact_number,
          name: selected.name,
          phone: selected.phone,
          email: selected.email,
          job_title: jobTitle || null,
          role_label: roleLabel || null,
          is_primary: isPrimary,
          is_active: true,
        };
        setContacts((current) => [
          ...(isPrimary ? current.map((item) => ({ ...item, is_primary: false })) : current),
          next,
        ]);
      }
      setContactId("");
      setJobTitle("");
      setRoleLabel("");
      setIsPrimary(false);
      setNotes("");
      setOpen(false);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(affiliationId: string) {
    if (!window.confirm("Remove this contact from the organization?")) return;
    setBusyId(affiliationId);
    setError(null);
    try {
      const response = await fetch(`/api/directory/affiliations/${affiliationId}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to remove the contact.");
        return;
      }
      setContacts((current) => current.filter((item) => item.affiliation_id !== affiliationId));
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
      {contacts.length === 0 ? (
        <p className="text-sm text-slate-500">No contacts are linked to this organization yet.</p>
      ) : (
        <ul className="space-y-2">
          {contacts.map((item) => (
            <li key={item.contact_id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
              <div className="min-w-0">
                <Link href={`/directory/contacts/${item.contact_id}`} className="font-semibold text-brand-700 hover:text-brand-600">{item.name}</Link>
                <p className="mt-0.5 text-xs text-slate-500">
                  {[item.contact_number, item.job_title, item.phone, item.email].filter(Boolean).join(" · ") || "No contact details"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {item.is_primary ? <Badge tone="yellow">Primary</Badge> : null}
                {item.role_label ? <Badge tone="slate">{item.role_label}</Badge> : null}
                {canEdit && item.affiliation_id ? (
                  <button type="button" className="btn-secondary btn-sm" onClick={() => void remove(item.affiliation_id!)} disabled={busyId === item.affiliation_id}>
                    {busyId === item.affiliation_id ? "Removing…" : "Remove"}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canEdit && !open ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(true)}>+ Link existing contact</button>
          <Link href="/directory/new?type=contact" className="btn-secondary btn-sm">Create new contact</Link>
        </div>
      ) : null}

      {canEdit && open ? (
        <form onSubmit={add} className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div>
            <label htmlFor="org-contact" className="label">Contact</label>
            <select id="org-contact" className="input" value={contactId} onChange={(e) => setContactId(e.target.value)} required>
              <option value="">Select contact…</option>
              {options.map((contact) => (
                <option key={contact.id} value={contact.id}>{contact.name} · {contact.contact_number}{contact.phone ? ` · ${contact.phone}` : ""}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div><label htmlFor="org-contact-job" className="label">Job title</label><input id="org-contact-job" className="input" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} /></div>
            <div><label htmlFor="org-contact-role" className="label">Role label</label><input id="org-contact-role" className="input" placeholder="e.g. Clerk, Primary contact" value={roleLabel} onChange={(e) => setRoleLabel(e.target.value)} /></div>
            <div className="sm:col-span-2"><label htmlFor="org-contact-notes" className="label">Notes</label><input id="org-contact-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
            <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} />
              Primary contact for this organization
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary btn-sm" disabled={saving || !contactId}>{saving ? "Saving…" : "Link contact"}</button>
            <button type="button" className="btn-secondary btn-sm" onClick={() => { setOpen(false); setError(null); }} disabled={saving}>Cancel</button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
