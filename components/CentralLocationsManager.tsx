"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "./Badge";
import { PencilIcon, PlusIcon, XIcon } from "./Icons";
import { US_STATES } from "@/lib/constants";
import type { CentralLocationRecord, CentralLocationSource, CentralLocationSummary } from "@/lib/central-locations";

const CATEGORY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "dealership", label: "Dealership" },
  { value: "mailing", label: "Mailing location" },
  { value: "internal_storage", label: "Internal storage" },
  { value: "employee_custodian", label: "Employee / custodian" },
  { value: "other", label: "Other / custom" },
];

function categoryLabel(record: Pick<CentralLocationRecord, "category">): string {
  if (record.category === "bmv") return "BMV office";
  return CATEGORY_OPTIONS.find((item) => item.value === record.category)?.label ?? "Other / custom";
}

function categoryTone(category: string): "blue" | "yellow" | "purple" | "green" | "slate" {
  if (category === "dealership") return "blue";
  if (category === "bmv") return "yellow";
  if (category === "mailing") return "purple";
  if (category === "internal_storage") return "green";
  return "slate";
}

function profileHref(record: Pick<CentralLocationRecord, "id" | "source">): string {
  return record.source === "bmv" ? `/directory/bmv-offices/${record.id}` : `/directory/locations/${record.id}`;
}

type FormState = {
  source: CentralLocationSource;
  name: string;
  category: string;
  active: boolean;
  organization_type: string;
  organization_name: string;
  dealer_id: string;
  state: string;
  street_address: string;
  city: string;
  zip: string;
  phone: string;
  email: string;
  website: string;
  office_hours: string;
  mailing_instructions: string;
  mailing_address_line1: string;
  mailing_city: string;
  mailing_state: string;
  mailing_zip: string;
  branch_identifier: string;
  submission_methods: string;
  appointment_info: string;
  internal_processing_notes: string;
  notes: string;
};

function emptyForm(source: CentralLocationSource = "location"): FormState {
  return {
    source,
    name: "",
    category: "dealership",
    active: true,
    organization_type: "",
    organization_name: "",
    dealer_id: "",
    state: "",
    street_address: "",
    city: "",
    zip: "",
    phone: "",
    email: "",
    website: "",
    office_hours: "",
    mailing_instructions: "",
    mailing_address_line1: "",
    mailing_city: "",
    mailing_state: "",
    mailing_zip: "",
    branch_identifier: "",
    submission_methods: "",
    appointment_info: "",
    internal_processing_notes: "",
    notes: "",
  };
}

function formFromRecord(record: CentralLocationRecord, primaryDealerId?: string): FormState {
  return {
    source: record.source,
    name: record.name,
    category: record.category === "bmv" ? "other" : record.category,
    active: record.active,
    organization_type: record.organization_type ?? "",
    organization_name: record.organization_name ?? "",
    dealer_id: record.dealer_ids[0] ?? primaryDealerId ?? "",
    state: record.state ?? "",
    street_address: record.street_address ?? "",
    city: record.city ?? "",
    zip: record.zip ?? "",
    phone: record.phone ?? "",
    email: record.email ?? "",
    website: record.website ?? "",
    office_hours: record.office_hours ?? "",
    mailing_instructions: record.mailing_instructions ?? "",
    mailing_address_line1: "",
    mailing_city: "",
    mailing_state: "",
    mailing_zip: "",
    branch_identifier: record.branch_identifier ?? "",
    submission_methods: record.submission_methods ?? "",
    appointment_info: record.appointment_info ?? "",
    internal_processing_notes: record.internal_processing_notes ?? "",
    notes: record.notes ?? "",
  };
}

function FormField({ label, children, wide = false }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2 lg:col-span-3" : ""}>
      <span className="label block">{label}</span>
      {children}
    </div>
  );
}

export function CentralLocationsManager({
  records,
  summary,
  dealers,
  filters,
  canManageLocations,
  canManageBmv,
}: {
  records: CentralLocationRecord[];
  summary: CentralLocationSummary;
  dealers: Array<{ id: string; name: string }>;
  filters: { search: string; category: string; state: string; dealer: string; organization: string; active: string };
  canManageLocations: boolean;
  canManageBmv: boolean;
}) {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<CentralLocationRecord | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openCreate(source: CentralLocationSource = "location") {
    setEditingRecord(null);
    setForm(emptyForm(source));
    setError(null);
    setDialogOpen(true);
  }

  function openEdit(record: CentralLocationRecord) {
    setEditingRecord(record);
    setForm(formFromRecord(record, record.dealer_ids[0]));
    setError(null);
    setDialogOpen(true);
  }

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!form.name.trim()) throw new Error("Location name is required.");
      const payload: Record<string, unknown> = {
        source: form.source,
        name: form.name.trim(),
        active: form.active,
        state: form.state || null,
        street_address: form.street_address || null,
        city: form.city || null,
        zip: form.zip || null,
        phone: form.phone || null,
        email: form.email || null,
        office_hours: form.office_hours || null,
        mailing_instructions: form.mailing_instructions || null,
        notes: form.notes || null,
      };
      if (form.source === "bmv") {
        Object.assign(payload, {
          branch_identifier: form.branch_identifier || null,
          website: form.website || null,
          mailing_address_line1: form.mailing_address_line1 || null,
          mailing_city: form.mailing_city || null,
          mailing_state: form.mailing_state || null,
          mailing_zip: form.mailing_zip || null,
          submission_methods: form.submission_methods || null,
          appointment_info: form.appointment_info || null,
          internal_processing_notes: form.internal_processing_notes || null,
        });
      } else {
        Object.assign(payload, {
          location_type: form.category,
          organization_type: form.category === "dealership" && form.dealer_id ? "dealer" : form.organization_type || null,
          organization_name: form.category === "dealership" && form.dealer_id
            ? ((dealers.find((dealer) => dealer.id === form.dealer_id)?.name ?? form.organization_name) || null)
            : form.organization_name || null,
          ...(form.category === "dealership" && form.dealer_id ? { dealer_id: form.dealer_id } : {}),
        });
      }

      const url = editingRecord ? `/api/central-locations/${editingRecord.id}` : "/api/central-locations";
      const response = await fetch(url, {
        method: editingRecord ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string>; fieldErrors?: Record<string, string> };
      if (!response.ok) {
        const details = data.fieldErrors ?? data.fields;
        const fieldMessage = details ? ` ${Object.values(details).join(" ")}` : "";
        throw new Error(`${data.error ?? "Unable to save the location."}${fieldMessage}`);
      }
      setDialogOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save the location.");
    } finally {
      setSaving(false);
    }
  }

  const activeFilter = filters.active || "all";

  return (
    <div className="mx-auto max-w-7xl" data-central-locations="1">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Locations</h1>
          <p className="mt-1 text-sm text-slate-500">
            Central directory for dealership, BMV, mailing, internal storage, employee/custodian and other locations. BMV
            offices remain in their existing authoritative table and are shown here without duplication.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManageLocations ? (
            <button type="button" className="btn-primary" onClick={() => openCreate("location")} data-add-central-location>
              <PlusIcon className="h-4 w-4" /> Add Location
            </button>
          ) : null}
          {canManageBmv ? (
            <button type="button" className="btn-secondary" onClick={() => openCreate("bmv")} data-add-bmv-branch>
              <PlusIcon className="h-4 w-4" /> Add BMV Branch
            </button>
          ) : null}
        </div>
      </div>

      <section aria-label="Location counts" className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {[
          { label: "Total locations", value: summary.total, key: "total" },
          { label: "Dealerships", value: summary.dealerships, key: "dealerships" },
          { label: "BMV offices", value: summary.bmv, key: "bmv" },
          { label: "Mailing", value: summary.mailing, key: "mailing" },
          { label: "Internal storage", value: summary.internal_storage, key: "internal_storage" },
          { label: "Employee / custodian", value: summary.employee_custodian, key: "employee_custodian" },
          { label: "Other / custom", value: summary.other, key: "other" },
        ].map((item) => (
          <div key={item.key} className="card p-3" data-location-count={item.key}>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{item.label}</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">{item.value}</p>
          </div>
        ))}
      </section>
      <p className="mt-2 text-xs text-slate-500" data-titles-in-transit-count={summary.titlesInTransit}>
        <strong>{summary.titlesInTransit}</strong> title{summary.titlesInTransit === 1 ? "" : "s"} currently in transit.
      </p>

      <form method="get" action="/directory/locations" className="card mt-4 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="sm:col-span-2">
          <label htmlFor="central-search" className="label">Search locations</label>
          <input id="central-search" name="search" defaultValue={filters.search} className="input" placeholder="Name, address, city, ZIP, phone, email, dealer, notes…" />
        </div>
        <div>
          <label htmlFor="central-category" className="label">Location type</label>
          <select id="central-category" name="category" defaultValue={filters.category} className="input">
            <option value="">All types</option>
            <option value="dealership">Dealership</option>
            <option value="bmv">BMV office</option>
            {CATEGORY_OPTIONS.filter((item) => item.value !== "dealership").map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="central-state" className="label">State</label>
          <select id="central-state" name="state" defaultValue={filters.state} className="input">
            <option value="">All states</option>
            {US_STATES.map((state) => <option key={state.code} value={state.code}>{state.code} — {state.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="central-dealer" className="label">Associated dealer</label>
          <select id="central-dealer" name="dealer" defaultValue={filters.dealer} className="input">
            <option value="">All dealers</option>
            {dealers.map((dealer) => <option key={dealer.id} value={dealer.id}>{dealer.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="central-organization" className="label">Organization</label>
          <input id="central-organization" name="organization" defaultValue={filters.organization} className="input" placeholder="Organization name" />
        </div>
        <div>
          <label htmlFor="central-active" className="label">Status</label>
          <select id="central-active" name="active" defaultValue={activeFilter} className="input">
            <option value="all">All statuses</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </select>
        </div>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-6">
          <button type="submit" className="btn-primary flex-1 sm:flex-none">Filter</button>
          <Link href="/directory/locations" className="btn-secondary flex-1 sm:flex-none">Clear filters</Link>
          <span className="ml-auto self-center text-xs text-slate-500">{records.length} location{records.length === 1 ? "" : "s"}</span>
        </div>
      </form>

      <div className="mt-4 space-y-3 lg:hidden">
        {records.length === 0 ? (
          <div className="card p-6 text-center text-sm text-slate-500">No locations match these filters.</div>
        ) : records.map((record) => (
          <article key={`${record.source}:${record.id}`} className="card p-4" data-central-location-card>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <Link href={profileHref(record)} className="break-words text-base font-bold text-brand-700 hover:text-brand-600">{record.name}</Link>
                <p className="mt-0.5 text-xs text-slate-500">{[record.street_address, record.city, record.state, record.zip].filter(Boolean).join(", ") || "No address on file"}</p>
              </div>
              <Badge tone={categoryTone(record.category)}>{categoryLabel(record)}</Badge>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <Badge tone={record.active ? "green" : "slate"}>{record.active ? "Active" : "Inactive"}</Badge>
              <span>{record.title_count} title{record.title_count === 1 ? "" : "s"} physically here</span>
              {record.dealer_names ? <span>· {record.dealer_names}</span> : null}
              {record.organization_name && !record.dealer_names ? <span>· {record.organization_name}</span> : null}
            </div>
            {record.phone || record.email ? <p className="mt-1 break-all text-xs text-slate-500">{[record.phone, record.email].filter(Boolean).join(" · ")}</p> : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={profileHref(record)} className="btn-secondary btn-sm">View location</Link>
              {(record.source === "bmv" ? canManageBmv : canManageLocations) ? (
                <button type="button" className="btn-secondary btn-sm" onClick={() => openEdit(record)}><PencilIcon className="h-3.5 w-3.5" /> Edit</button>
              ) : null}
              <Link href={`${profileHref(record)}#titles-at-location`} className="btn-secondary btn-sm">Titles at location ({record.title_count})</Link>
              <Link href={`${profileHref(record)}#contacts`} className="btn-secondary btn-sm">Contacts</Link>
              <Link href={`${profileHref(record)}#titles-at-location`} className="btn-secondary btn-sm">Update title location</Link>
            </div>
          </article>
        ))}
      </div>

      <div className="card mt-4 hidden overflow-hidden lg:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-left text-sm">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3 font-semibold">Location</th>
                <th className="px-4 py-3 font-semibold">Type</th>
                <th className="px-4 py-3 font-semibold">Organization / dealer</th>
                <th className="px-4 py-3 font-semibold">State</th>
                <th className="px-4 py-3 font-semibold">Titles here</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Quick actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {records.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">No locations match these filters.</td></tr>
              ) : records.map((record) => (
                <tr key={`${record.source}:${record.id}`} className="hover:bg-slate-50/70" data-central-location-row>
                  <td className="px-4 py-3">
                    <Link href={profileHref(record)} className="font-semibold text-brand-700 hover:text-brand-600">{record.name}</Link>
                    <p className="mt-0.5 text-xs text-slate-500">{[record.street_address, record.city, record.state, record.zip].filter(Boolean).join(", ") || "No address"}</p>
                    <p className="text-xs text-slate-500">{[record.phone, record.email].filter(Boolean).join(" · ")}</p>
                  </td>
                  <td className="px-4 py-3"><Badge tone={categoryTone(record.category)}>{categoryLabel(record)}</Badge></td>
                  <td className="px-4 py-3 text-xs text-slate-600">{record.dealer_names || record.organization_name || "—"}{record.branch_identifier ? <span className="block text-slate-400">Branch {record.branch_identifier}</span> : null}</td>
                  <td className="px-4 py-3 text-slate-600">{record.state || "—"}</td>
                  <td className="px-4 py-3 text-slate-700">{record.title_count}</td>
                  <td className="px-4 py-3"><Badge tone={record.active ? "green" : "slate"}>{record.active ? "Active" : "Inactive"}</Badge></td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      <Link href={profileHref(record)} className="btn-secondary btn-sm">View</Link>
                      {(record.source === "bmv" ? canManageBmv : canManageLocations) ? (
                        <button type="button" className="btn-secondary btn-sm" onClick={() => openEdit(record)}>Edit</button>
                      ) : null}
                      <Link href={`${profileHref(record)}#titles-at-location`} className="btn-secondary btn-sm">Titles ({record.title_count})</Link>
                      <Link href={`${profileHref(record)}#contacts`} className="btn-secondary btn-sm">Contacts</Link>
                      <Link href={`${profileHref(record)}#titles-at-location`} className="btn-secondary btn-sm">Update title location</Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {dialogOpen ? (
        <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto px-3 py-4 sm:px-4 sm:py-8">
          <button type="button" aria-label="Close location form" className="fixed inset-0 bg-slate-900/50" onClick={() => setDialogOpen(false)} />
          <div role="dialog" aria-modal="true" aria-label="Location form" className="relative my-auto w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{editingRecord ? `Edit ${editingRecord.name}` : form.source === "bmv" ? "Add BMV Branch" : "Add Location"}</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {form.source === "bmv" ? "BMV branch profile. State requirements and legal procedures stay in existing BMV configuration." : "Central location profile. Do not use this for a customer mailing address."}
                </p>
              </div>
              <button type="button" className="icon-button" onClick={() => setDialogOpen(false)} aria-label="Close location form"><XIcon className="h-4 w-4" /></button>
            </div>
            <form onSubmit={submit} className="mt-4 space-y-4" data-central-location-form>
              {!editingRecord ? (
                <div className="flex gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <button type="button" className={`btn-sm flex-1 ${form.source === "location" ? "btn-primary" : "btn-secondary"}`} onClick={() => update("source", "location")}>Central / dealership location</button>
                  <button type="button" className={`btn-sm flex-1 ${form.source === "bmv" ? "btn-primary" : "btn-secondary"}`} onClick={() => update("source", "bmv")} disabled={!canManageBmv}>BMV branch</button>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <FormField label="Location name" wide>
                  <input className="input" value={form.name} onChange={(event) => update("name", event.target.value)} required maxLength={200} />
                </FormField>
                {form.source === "location" ? (
                  <FormField label="Location type">
                    <select className="input" value={form.category} onChange={(event) => update("category", event.target.value)}>
                      {CATEGORY_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                    </select>
                  </FormField>
                ) : (
                  <FormField label="Branch identifier">
                    <input className="input" value={form.branch_identifier} onChange={(event) => update("branch_identifier", event.target.value)} placeholder="Branch number or code" />
                  </FormField>
                )}
                <FormField label="State">
                  <select className="input" value={form.state} onChange={(event) => update("state", event.target.value)}>
                    <option value="">Select state</option>
                    {US_STATES.map((state) => <option key={state.code} value={state.code}>{state.code} — {state.name}</option>)}
                  </select>
                </FormField>
                {form.source === "location" ? (
                  <>
                    <FormField label="Associated dealer (for dealerships)">
                      <select className="input" value={form.dealer_id} onChange={(event) => update("dealer_id", event.target.value)} disabled={form.category !== "dealership"}>
                        <option value="">No dealer association</option>
                        {dealers.map((dealer) => <option key={dealer.id} value={dealer.id}>{dealer.name}</option>)}
                      </select>
                    </FormField>
                    <FormField label="Organization association">
                      <select className="input" value={form.organization_type} onChange={(event) => update("organization_type", event.target.value)} disabled={form.category === "dealership" && Boolean(form.dealer_id)}>
                        <option value="">None</option>
                        <option value="dealer">Dealer</option>
                        <option value="bmv_office">BMV office</option>
                        <option value="other">Other organization</option>
                      </select>
                    </FormField>
                    <FormField label="Organization name">
                      <input className="input" value={form.organization_name} onChange={(event) => update("organization_name", event.target.value)} maxLength={200} />
                    </FormField>
                  </>
                ) : null}
                <FormField label="Street address">
                  <input className="input" value={form.street_address} onChange={(event) => update("street_address", event.target.value)} maxLength={200} />
                </FormField>
                <FormField label="City">
                  <input className="input" value={form.city} onChange={(event) => update("city", event.target.value)} maxLength={100} />
                </FormField>
                <FormField label="ZIP">
                  <input className="input" value={form.zip} onChange={(event) => update("zip", event.target.value)} maxLength={20} />
                </FormField>
                <FormField label="Phone">
                  <input className="input" value={form.phone} onChange={(event) => update("phone", event.target.value)} maxLength={50} />
                </FormField>
                <FormField label="Email">
                  <input type="email" className="input" value={form.email} onChange={(event) => update("email", event.target.value)} maxLength={200} />
                </FormField>
                {form.source === "bmv" ? (
                  <FormField label="Website">
                    <input className="input" value={form.website} onChange={(event) => update("website", event.target.value)} maxLength={300} />
                  </FormField>
                ) : null}
                <FormField label="Hours (when applicable)" wide>
                  <textarea className="input min-h-[64px]" value={form.office_hours} onChange={(event) => update("office_hours", event.target.value)} maxLength={2000} />
                </FormField>
                {form.source === "bmv" ? (
                  <>
                    <FormField label="Mailing address line">
                      <input className="input" value={form.mailing_address_line1} onChange={(event) => update("mailing_address_line1", event.target.value)} maxLength={200} />
                    </FormField>
                    <FormField label="Mailing city">
                      <input className="input" value={form.mailing_city} onChange={(event) => update("mailing_city", event.target.value)} maxLength={100} />
                    </FormField>
                    <FormField label="Mailing state">
                      <select className="input" value={form.mailing_state} onChange={(event) => update("mailing_state", event.target.value)}>
                        <option value="">Select state</option>
                        {US_STATES.map((state) => <option key={state.code} value={state.code}>{state.code} — {state.name}</option>)}
                      </select>
                    </FormField>
                    <FormField label="Mailing ZIP">
                      <input className="input" value={form.mailing_zip} onChange={(event) => update("mailing_zip", event.target.value)} maxLength={20} />
                    </FormField>
                    <FormField label="Submission methods" wide>
                      <textarea className="input min-h-[64px]" value={form.submission_methods} onChange={(event) => update("submission_methods", event.target.value)} maxLength={2000} />
                    </FormField>
                    <FormField label="Appointment information" wide>
                      <textarea className="input min-h-[64px]" value={form.appointment_info} onChange={(event) => update("appointment_info", event.target.value)} maxLength={2000} />
                    </FormField>
                    <FormField label="Internal processing notes" wide>
                      <textarea className="input min-h-[64px]" value={form.internal_processing_notes} onChange={(event) => update("internal_processing_notes", event.target.value)} maxLength={5000} />
                    </FormField>
                  </>
                ) : null}
                <FormField label="Mailing instructions" wide>
                  <textarea className="input min-h-[64px]" value={form.mailing_instructions} onChange={(event) => update("mailing_instructions", event.target.value)} maxLength={5000} />
                </FormField>
                <FormField label="Location notes" wide>
                  <textarea className="input min-h-[64px]" value={form.notes} onChange={(event) => update("notes", event.target.value)} maxLength={5000} />
                </FormField>
              </div>

              <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" className="h-4 w-4" checked={form.active} onChange={(event) => update("active", event.target.checked)} />
                Active location
              </label>

              {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" className="btn-secondary" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : editingRecord ? "Save Changes" : form.source === "bmv" ? "Add BMV Branch" : "Add Location"}</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
