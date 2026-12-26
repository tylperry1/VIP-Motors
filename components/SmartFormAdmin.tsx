"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Badge } from "./Badge";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import {
  SMART_FORM_CATEGORIES,
  smartFormCategoryLabel,
  type SmartFormPrepareResponse,
  type SmartFormTemplateSummary,
} from "@/lib/smart-forms-shared";

type StateOption = { code: string; name: string };
type TemplateMeta = { categories: Array<{ value: string; label: string }>; states: StateOption[]; source_keys: string[] };
type SampleVehicle = { id: string; label: string; vin: string };

type PanelMode = "details" | "mapping" | "version" | "test";

const FIELD_TYPES = ["text", "checkbox", "date", "signature", "textarea", "confirm"];

export function SmartFormAdmin({
  initialTemplates,
  vehicles,
  initialMeta,
}: {
  initialTemplates: SmartFormTemplateSummary[];
  vehicles: SampleVehicle[];
  initialMeta: TemplateMeta;
}) {
  const [templates, setTemplates] = useState(initialTemplates);
  const [meta, setMeta] = useState(initialMeta);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [newState, setNewState] = useState("IN");
  const [newName, setNewName] = useState("");
  const [newNumber, setNewNumber] = useState("");
  const [newCategory, setNewCategory] = useState("physical_inspections");
  const [newRevision, setNewRevision] = useState("");
  const [newEffective, setNewEffective] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [newMapping, setNewMapping] = useState("[]");
  const [newActive, setNewActive] = useState(true);
  const newFileRef = useRef<HTMLInputElement>(null);

  const [panel, setPanel] = useState<{ id: string; mode: PanelMode } | null>(null);
  const [detailForm, setDetailForm] = useState({ state_code: "", name: "", form_number: "", category: "", description: "" });
  const [mappingText, setMappingText] = useState("[]");
  const [versionForm, setVersionForm] = useState({ revision: "", effective_date: "", notes: "", field_mapping: "" });
  const versionFileRef = useRef<HTMLInputElement>(null);
  const [sampleVehicle, setSampleVehicle] = useState<Record<string, string>>({});
  const [sampleResult, setSampleResult] = useState<Record<string, SmartFormPrepareResponse>>({});

  const refreshTemplates = useCallback(async () => {
    try {
      const response = await fetch("/api/forms/templates?includeInactive=1", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as {
        templates?: SmartFormTemplateSummary[];
        categories?: Array<{ value: string; label: string }>;
        states?: StateOption[];
        source_keys?: string[];
        error?: string;
      };
      if (!response.ok) {
        setError(data.error ?? "Unable to refresh templates.");
        return;
      }
      setTemplates(data.templates ?? []);
      setMeta({
        categories: data.categories ?? meta.categories,
        states: data.states ?? meta.states,
        source_keys: data.source_keys ?? meta.source_keys,
      });
    } catch {
      setError("Network error while refreshing templates.");
    }
  }, [meta.categories, meta.source_keys, meta.states]);

  const states = useMemo(() => {
    const base = meta.states.length > 0 ? meta.states : [{ code: "IN", name: "Indiana" }, { code: "OH", name: "Ohio" }, { code: "KY", name: "Kentucky" }];
    const map = new Map(base.map((state) => [state.code, state.name]));
    for (const template of templates) if (!map.has(template.state_code)) map.set(template.state_code, template.state_name ?? template.state_code);
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [meta.states, templates]);

  const categories = meta.categories.length > 0 ? meta.categories : SMART_FORM_CATEGORIES;

  function openPanel(template: SmartFormTemplateSummary, mode: PanelMode) {
    setError(null);
    setNotice(null);
    if (panel?.id === template.id && panel.mode === mode) {
      setPanel(null);
      return;
    }
    setPanel({ id: template.id, mode });
    if (mode === "details") {
      setDetailForm({
        state_code: template.state_code,
        name: template.name,
        form_number: template.form_number,
        category: template.category,
        description: template.description ?? "",
      });
    }
    if (mode === "mapping") {
      setMappingText(JSON.stringify(template.current_version?.field_mapping ?? [], null, 2));
    }
    if (mode === "version") {
      setVersionForm({ revision: "", effective_date: "", notes: "", field_mapping: "" });
      if (versionFileRef.current) versionFileRef.current.value = "";
    }
    if (mode === "test") {
      setSampleVehicle((previous) => ({ ...previous, [template.id]: previous[template.id] || vehicles[0]?.id || "" }));
    }
  }

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const file = newFileRef.current?.files?.[0];
    if (!file) {
      setError("Choose an official PDF template file.");
      return;
    }
    setBusy("create");
    try {
      const form = new FormData();
      form.set("state_code", newState);
      form.set("name", newName);
      form.set("form_number", newNumber);
      form.set("category", newCategory);
      form.set("revision", newRevision);
      form.set("effective_date", newEffective);
      form.set("description", newDescription);
      form.set("notes", newNotes);
      form.set("field_mapping", newMapping);
      form.set("active", newActive ? "true" : "false");
      form.set("file", file);
      const response = await fetch("/api/forms/templates", { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as { template?: SmartFormTemplateSummary; error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to upload the form template.");
        return;
      }
      setNotice(`Uploaded ${data.template?.state_code} Form ${data.template?.form_number} — ${data.template?.name}. PDF fields: ${data.template?.current_version?.pdf_field_names.length ?? 0}.`);
      setNewName("");
      setNewNumber("");
      setNewRevision("");
      setNewEffective("");
      setNewDescription("");
      setNewNotes("");
      setNewMapping("[]");
      setNewActive(true);
      if (newFileRef.current) newFileRef.current.value = "";
      await refreshTemplates();
    } catch {
      setError("Network error while uploading the form template.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDetails(template: SmartFormTemplateSummary) {
    setBusy(`details-${template.id}`);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/forms/templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(detailForm),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to update the template.");
        return;
      }
      setNotice("Form details updated.");
      setPanel(null);
      await refreshTemplates();
    } catch {
      setError("Network error while updating the template.");
    } finally {
      setBusy(null);
    }
  }

  async function handleToggleActive(template: SmartFormTemplateSummary) {
    setBusy(`active-${template.id}`);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/forms/templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !template.active }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to change the form status.");
        return;
      }
      setNotice(`${template.state_code} Form ${template.form_number} is now ${template.active ? "inactive" : "active"}.`);
      await refreshTemplates();
    } catch {
      setError("Network error while changing the form status.");
    } finally {
      setBusy(null);
    }
  }

  async function handleMapping(template: SmartFormTemplateSummary) {
    const versionId = template.current_version?.id;
    if (!versionId) return;
    setBusy(`mapping-${template.id}`);
    setError(null);
    setNotice(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(mappingText);
    } catch {
      setError("Mapping configuration must be valid JSON.");
      setBusy(null);
      return;
    }
    try {
      const response = await fetch(`/api/forms/templates/${template.id}/versions/${versionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field_mapping: parsed }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; template?: SmartFormTemplateSummary };
      if (!response.ok) {
        setError(data.error ?? "Unable to save the field mapping.");
        return;
      }
      setNotice(`Field mapping saved for ${template.state_code} Form ${template.form_number}.`);
      await refreshTemplates();
      setMappingText(JSON.stringify(data.template?.current_version?.field_mapping ?? parsed, null, 2));
    } catch {
      setError("Network error while saving the field mapping.");
    } finally {
      setBusy(null);
    }
  }

  async function handleVersion(template: SmartFormTemplateSummary) {
    setBusy(`version-${template.id}`);
    setError(null);
    setNotice(null);
    const file = versionFileRef.current?.files?.[0];
    if (!file) {
      setError("Choose the revised official PDF file.");
      setBusy(null);
      return;
    }
    try {
      const form = new FormData();
      form.set("revision", versionForm.revision);
      form.set("effective_date", versionForm.effective_date);
      form.set("notes", versionForm.notes);
      if (versionForm.field_mapping.trim()) form.set("field_mapping", versionForm.field_mapping);
      form.set("file", file);
      const response = await fetch(`/api/forms/templates/${template.id}/versions`, { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as { error?: string; template?: SmartFormTemplateSummary };
      if (!response.ok) {
        setError(data.error ?? "Unable to upload the revised template version.");
        return;
      }
      setNotice(`New version uploaded for ${template.state_code} Form ${template.form_number}. The previous version is preserved and no longer current.`);
      setVersionForm({ revision: "", effective_date: "", notes: "", field_mapping: "" });
      if (versionFileRef.current) versionFileRef.current.value = "";
      setPanel(null);
      await refreshTemplates();
    } catch {
      setError("Network error while uploading the revised template version.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSampleTest(template: SmartFormTemplateSummary) {
    const vehicleId = sampleVehicle[template.id];
    if (!vehicleId) {
      setError("Select a sample vehicle to test this mapping.");
      return;
    }
    setBusy(`test-${template.id}`);
    setError(null);
    setNotice(null);
    try {
      const query = new URLSearchParams({ vehicleId, templateId: template.id, includeInactive: "1" });
      const response = await fetch(`/api/forms/prepare?${query.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as SmartFormPrepareResponse & { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to test the mapping with sample data.");
        return;
      }
      setSampleResult((previous) => ({ ...previous, [template.id]: data }));
      setNotice(`Mapping tested with ${data.vehicle.label}. ${data.missing.length} required item(s) missing.`);
    } catch {
      setError("Network error while testing the mapping.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-smart-admin-error>
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800" data-smart-admin-notice>
          <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{notice}</span>
        </div>
      ) : null}

      <section className="card p-4 sm:p-5" data-smart-admin-templates>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">Form Templates &amp; Versions</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Uploaded official PDFs are never silently replaced. A revised upload creates a new current version and keeps every previous version identifiable.
            </p>
          </div>
          <Badge tone="slate">{templates.length} form{templates.length === 1 ? "" : "s"}</Badge>
        </div>

        {templates.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No form templates yet. Upload the first official PDF below.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {templates.map((template) => {
              const current = template.current_version;
              const openMode = panel?.id === template.id ? panel.mode : null;
              const sample = sampleResult[template.id];
              return (
                <article key={template.id} className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4" data-smart-admin-template={template.id}>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="blue">{template.state_code}</Badge>
                        <Badge tone="slate">Form {template.form_number}</Badge>
                        <Badge tone={template.active ? "green" : "slate"}>{template.active ? "Active" : "Inactive"}</Badge>
                        <span className="text-xs text-slate-500">{template.category_label ?? smartFormCategoryLabel(template.category)}</span>
                      </div>
                      <h3 className="mt-1 break-words text-sm font-bold text-slate-900">{template.name}</h3>
                      {template.description ? <p className="mt-0.5 break-words text-xs text-slate-500">{template.description}</p> : null}
                      <p className="mt-1 text-[11px] text-slate-500">
                        Current version: {current?.revision || "Revision not recorded"}
                        {current?.effective_date ? ` · Effective ${current.effective_date}` : " · Effective date not recorded"}
                        {" "}· {current?.original_filename ?? "No current PDF"}{current ? ` (${Math.round(current.file_size / 1024)} KB)` : ""}
                        {template.version_count && template.version_count > 1 ? ` · ${template.version_count} versions preserved` : ""}
                      </p>
                      {current?.pdf_field_names?.length ? (
                        <details className="mt-1.5 text-[11px] text-slate-500">
                          <summary className="flex min-h-[40px] cursor-pointer items-center font-semibold text-slate-600">PDF form fields ({current.pdf_field_names.length})</summary>
                          <p className="mt-1 break-words rounded bg-slate-50 p-2 font-mono text-[10px] text-slate-600">{current.pdf_field_names.join(" | ")}</p>
                        </details>
                      ) : null}
                      {template.versions && template.versions.length > 1 ? (
                        <details className="mt-1.5 text-[11px] text-slate-500" data-smart-admin-versions>
                          <summary className="cursor-pointer font-semibold text-slate-600">Version history ({template.versions.length})</summary>
                          <ul className="mt-1 space-y-1 rounded bg-slate-50 p-2">
                            {template.versions.map((version) => (
                              <li key={version.id} className="flex flex-wrap items-center gap-x-2 gap-y-1" data-smart-admin-version={version.id}>
                                <Badge tone={version.is_current ? "green" : "slate"}>{version.is_current ? "Current" : "Previous"}</Badge>
                                <span className="font-semibold text-slate-700">{version.revision || "Revision not recorded"}</span>
                                <span>Effective {version.effective_date || "not recorded"}</span>
                                <span className="break-all text-slate-500">{version.original_filename}</span>
                                <a href={`/api/forms/templates/${template.id}/versions/${version.id}/file`} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 hover:underline">
                                  View PDF
                                </a>
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-1.5">
                      <button type="button" className="btn-secondary btn-sm" onClick={() => openPanel(template, "details")} data-smart-admin-edit-details>
                        Edit details
                      </button>
                      <button type="button" className="btn-secondary btn-sm" onClick={() => openPanel(template, "mapping")} data-smart-admin-edit-mapping>
                        Edit mapping
                      </button>
                      <button type="button" className="btn-secondary btn-sm" onClick={() => openPanel(template, "test")} data-smart-admin-test-mapping>
                        Test sample
                      </button>
                      <button type="button" className="btn-secondary btn-sm" onClick={() => openPanel(template, "version")} data-smart-admin-upload-version>
                        Upload revision
                      </button>
                      {current ? (
                        <a href={`/api/forms/templates/${template.id}/versions/${current.id}/file`} target="_blank" rel="noopener noreferrer" className="btn-secondary btn-sm">
                          View PDF
                        </a>
                      ) : null}
                      <button type="button" className="btn-secondary btn-sm" onClick={() => void handleToggleActive(template)} disabled={busy === `active-${template.id}`} data-smart-admin-toggle-active>
                        {template.active ? "Deactivate" : "Activate"}
                      </button>
                    </div>
                  </div>

                  {openMode === "details" ? (
                    <div className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2" data-smart-admin-details-panel>
                      <div>
                        <label htmlFor={`detail-state-${template.id}`} className="label">State</label>
                        <select id={`detail-state-${template.id}`} className="input" value={detailForm.state_code} onChange={(event) => setDetailForm({ ...detailForm, state_code: event.target.value })}>
                          {states.map((state) => <option key={state.code} value={state.code}>{state.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`detail-category-${template.id}`} className="label">Form category</label>
                        <select id={`detail-category-${template.id}`} className="input" value={detailForm.category} onChange={(event) => setDetailForm({ ...detailForm, category: event.target.value })}>
                          {categories.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`detail-name-${template.id}`} className="label">Form name</label>
                        <input id={`detail-name-${template.id}`} className="input" value={detailForm.name} onChange={(event) => setDetailForm({ ...detailForm, name: event.target.value })} />
                      </div>
                      <div>
                        <label htmlFor={`detail-number-${template.id}`} className="label">Form number</label>
                        <input id={`detail-number-${template.id}`} className="input" value={detailForm.form_number} onChange={(event) => setDetailForm({ ...detailForm, form_number: event.target.value })} />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor={`detail-description-${template.id}`} className="label">Description</label>
                        <textarea id={`detail-description-${template.id}`} className="input min-h-[60px]" value={detailForm.description} onChange={(event) => setDetailForm({ ...detailForm, description: event.target.value })} />
                      </div>
                      <div className="sm:col-span-2">
                        <button type="button" className="btn-primary btn-sm" onClick={() => void handleDetails(template)} disabled={busy === `details-${template.id}`} data-smart-admin-save-details>
                          {busy === `details-${template.id}` ? "Saving…" : "Save details"}
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {openMode === "mapping" ? (
                    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3" data-smart-admin-mapping-panel>
                      <p className="text-xs font-semibold text-slate-700">Field mapping JSON (current version)</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Each row maps a PDF field (AcroForm name in pdfField/pdfFields, or overlay coordinates) to a VIP Motors source. Types: {FIELD_TYPES.join(", ")}. Previous versions keep their own mapping.
                      </p>
                      <textarea
                        className="input mt-2 min-h-[240px] font-mono text-[11px]"
                        value={mappingText}
                        onChange={(event) => setMappingText(event.target.value)}
                        spellCheck={false}
                        data-smart-admin-mapping-json
                      />
                      <details className="mt-1 text-[11px] text-slate-500">
                        <summary className="cursor-pointer font-semibold text-slate-600">Allowed data sources</summary>
                        <p className="mt-1 break-words font-mono text-[10px]">{meta.source_keys.join(", ")}</p>
                      </details>
                      <button type="button" className="btn-primary btn-sm mt-2" onClick={() => void handleMapping(template)} disabled={busy === `mapping-${template.id}`} data-smart-admin-save-mapping>
                        {busy === `mapping-${template.id}` ? "Saving…" : "Save mapping"}
                      </button>
                    </div>
                  ) : null}

                  {openMode === "version" ? (
                    <div className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2" data-smart-admin-version-panel>
                      <div>
                        <label htmlFor={`version-revision-${template.id}`} className="label">Revision label</label>
                        <input id={`version-revision-${template.id}`} className="input" placeholder="e.g. R10 / 1-27" value={versionForm.revision} onChange={(event) => setVersionForm({ ...versionForm, revision: event.target.value })} />
                      </div>
                      <div>
                        <label htmlFor={`version-effective-${template.id}`} className="label">Effective date (if known)</label>
                        <input id={`version-effective-${template.id}`} type="date" className="input" value={versionForm.effective_date} onChange={(event) => setVersionForm({ ...versionForm, effective_date: event.target.value })} />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor={`version-file-${template.id}`} className="label">Revised official PDF</label>
                        <input ref={versionFileRef} id={`version-file-${template.id}`} type="file" accept="application/pdf,.pdf" className="block min-h-[44px] w-full py-2 text-xs text-slate-600 lg:min-h-0 lg:py-0" data-smart-admin-version-file />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor={`version-notes-${template.id}`} className="label">Version notes</label>
                        <input id={`version-notes-${template.id}`} className="input" placeholder="What changed in this official revision?" value={versionForm.notes} onChange={(event) => setVersionForm({ ...versionForm, notes: event.target.value })} />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor={`version-mapping-${template.id}`} className="label">Optional mapping JSON for this version (blank copies the current mapping)</label>
                        <textarea id={`version-mapping-${template.id}`} className="input min-h-[90px] font-mono text-[11px]" value={versionForm.field_mapping} onChange={(event) => setVersionForm({ ...versionForm, field_mapping: event.target.value })} spellCheck={false} />
                      </div>
                      <div className="sm:col-span-2">
                        <button type="button" className="btn-primary btn-sm" onClick={() => void handleVersion(template)} disabled={busy === `version-${template.id}`} data-smart-admin-save-version>
                          {busy === `version-${template.id}` ? "Uploading…" : "Upload new version"}
                        </button>
                        <p className="mt-1 text-[11px] text-slate-500">The current PDF stays stored and viewable. It is marked not current only after the new version saves.</p>
                      </div>
                    </div>
                  ) : null}

                  {openMode === "test" ? (
                    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3" data-smart-admin-test-panel>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                        <div className="min-w-0 flex-1">
                          <label htmlFor={`test-vehicle-${template.id}`} className="label">Sample vehicle</label>
                          <select
                            id={`test-vehicle-${template.id}`}
                            className="input"
                            value={sampleVehicle[template.id] ?? ""}
                            onChange={(event) => setSampleVehicle((previous) => ({ ...previous, [template.id]: event.target.value }))}
                          >
                            <option value="">Select a vehicle…</option>
                            {vehicles.map((vehicle) => (
                              <option key={vehicle.id} value={vehicle.id}>{vehicle.label} · {vehicle.vin}</option>
                            ))}
                          </select>
                        </div>
                        <button type="button" className="btn-primary btn-sm w-full sm:w-auto" onClick={() => void handleSampleTest(template)} disabled={busy === `test-${template.id}`} data-smart-admin-run-test>
                          {busy === `test-${template.id}` ? "Testing…" : "Preview mapping with sample data"}
                        </button>
                      </div>
                      {vehicles.length === 0 ? <p className="mt-1 text-[11px] text-slate-500">No vehicles are available in your assigned locations for sample testing.</p> : null}
                      {sample ? (
                        <div className="mt-3 space-y-2" data-smart-admin-sample-result>
                          <div className="flex flex-wrap gap-1.5 text-[11px]">
                            <Badge tone={sample.complete ? "green" : "yellow"}>{sample.complete ? "Complete with sample data" : `${sample.missing.length} required item(s) missing`}</Badge>
                            {sample.issues.map((issue) => <Badge key={issue} tone="red">{issue}</Badge>)}
                          </div>
                          <div className="overflow-x-auto rounded border border-slate-200 bg-white">
                            <table className="w-full min-w-[720px] text-left text-[11px]">
                              <thead className="bg-slate-50 text-slate-500">
                                <tr>
                                  <th className="px-2 py-1.5 font-semibold">Field</th>
                                  <th className="px-2 py-1.5 font-semibold">Source</th>
                                  <th className="px-2 py-1.5 font-semibold">PDF target</th>
                                  <th className="px-2 py-1.5 font-semibold">Sample value</th>
                                  <th className="px-2 py-1.5 font-semibold">Status</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {sample.fields.map((field) => {
                                  const definition = sample.version.field_mapping.find((item) => item.key === field.key);
                                  const target = definition?.pdfField || definition?.pdfFields?.join(", ") || (definition?.overlay ? `overlay (${definition.overlay.x},${definition.overlay.y})` : "UI only");
                                  const isMissing = sample.missing.some((item) => item.key === field.key);
                                  return (
                                    <tr key={field.key}>
                                      <td className="px-2 py-1.5 align-top font-semibold text-slate-700">{field.label}<span className="block font-mono text-[10px] font-normal text-slate-400">{field.key}</span></td>
                                      <td className="px-2 py-1.5 align-top font-mono text-[10px] text-slate-500">{field.source || "manual"}</td>
                                      <td className="px-2 py-1.5 align-top break-words text-slate-600">{target}</td>
                                      <td className="px-2 py-1.5 align-top break-words text-slate-700">
                                        {typeof field.value === "boolean" ? (field.value ? "Yes" : "No") : (field.value || <span className="text-slate-400">—</span>)}
                                      </td>
                                      <td className="px-2 py-1.5 align-top">
                                        {isMissing ? <Badge tone={field.required ? "red" : "slate"}>{field.required ? "Missing" : "Optional blank"}</Badge> : field.auto ? <Badge tone="green">Auto</Badge> : field.type === "confirm" || field.type === "checkbox" ? <Badge tone="purple">Needs confirmation</Badge> : <Badge tone="yellow">Manual</Badge>}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="card p-4 sm:p-5" data-smart-admin-upload>
        <h2 className="text-base font-bold text-slate-900">Upload New Official PDF Template</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Add a new state form without rebuilding the generator. Assign the state, form name, number, category and initial field mapping. Existing forms are never overwritten here.
        </p>
        <form onSubmit={(event) => void handleCreate(event)} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2" data-smart-admin-create-form>
          <div>
            <label htmlFor="new-form-state" className="label">State</label>
            <select id="new-form-state" className="input" value={newState} onChange={(event) => setNewState(event.target.value)} required>
              {states.map((state) => <option key={state.code} value={state.code}>{state.name} ({state.code})</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="new-form-category" className="label">Form category</label>
            <select id="new-form-category" className="input" value={newCategory} onChange={(event) => setNewCategory(event.target.value)} required>
              {categories.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="new-form-name" className="label">Form name</label>
            <input id="new-form-name" className="input" value={newName} onChange={(event) => setNewName(event.target.value)} required maxLength={160} placeholder="e.g. Out of State Motor Vehicle Physical Inspection" />
          </div>
          <div>
            <label htmlFor="new-form-number" className="label">Form number</label>
            <input id="new-form-number" className="input" value={newNumber} onChange={(event) => setNewNumber(event.target.value)} required maxLength={60} placeholder="e.g. 4334" />
          </div>
          <div>
            <label htmlFor="new-form-revision" className="label">Revision / version label</label>
            <input id="new-form-revision" className="input" value={newRevision} onChange={(event) => setNewRevision(event.target.value)} maxLength={80} placeholder="e.g. R9 / 9-24" />
          </div>
          <div>
            <label htmlFor="new-form-effective" className="label">Effective date (if known)</label>
            <input id="new-form-effective" type="date" className="input" value={newEffective} onChange={(event) => setNewEffective(event.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="new-form-description" className="label">Description</label>
            <input id="new-form-description" className="input" value={newDescription} onChange={(event) => setNewDescription(event.target.value)} maxLength={1000} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="new-form-file" className="label">Official PDF template</label>
            <input ref={newFileRef} id="new-form-file" type="file" accept="application/pdf,.pdf" className="block min-h-[44px] w-full py-2 text-xs text-slate-600 lg:min-h-0 lg:py-0" required data-smart-admin-create-file />
            <p className="mt-0.5 text-[11px] text-slate-500">PDF only, up to 25 MB. Stored privately. The uploaded PDF is used as the form background without redesign.</p>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="new-form-mapping" className="label">Initial field mapping JSON</label>
            <textarea id="new-form-mapping" className="input min-h-[140px] font-mono text-[11px]" value={newMapping} onChange={(event) => setNewMapping(event.target.value)} spellCheck={false} data-smart-admin-create-mapping />
            <p className="mt-0.5 text-[11px] text-slate-500">
              Array of field objects: {"{"} key, label, type, source, pdfField/pdfFields, overlay, required, sensitive, dateFormat, defaultValue, confirmationText {"}"}. You can save an empty array and map fields after upload.
            </p>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="new-form-notes" className="label">Notes</label>
            <input id="new-form-notes" className="input" value={newNotes} onChange={(event) => setNewNotes(event.target.value)} maxLength={1000} placeholder="Source of the official template, verification notes, etc." />
          </div>
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-700 sm:col-span-2">
            <input type="checkbox" className="h-4 w-4" checked={newActive} onChange={(event) => setNewActive(event.target.checked)} />
            Active immediately (uncheck to upload as inactive and test before employees can use it)
          </label>
          <div className="sm:col-span-2">
            <button type="submit" className="btn-primary w-full sm:w-auto" disabled={busy === "create"} data-smart-admin-create-submit>
              {busy === "create" ? "Uploading…" : "Upload Template"}
            </button>
          </div>
        </form>
      </section>

      <div className="text-xs text-slate-500">
        <Link href="/forms" className="font-semibold text-brand-700 hover:underline">← Back to Form Center</Link>
      </div>
    </div>
  );
}
