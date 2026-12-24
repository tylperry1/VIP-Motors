"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  UploadIcon,
  XIcon,
} from "./Icons";
import { Badge } from "./Badge";
import { FormActions, FormSection } from "./FormSection";
import { BMV_DOCUMENT_INPUT_ACCEPT } from "@/lib/constants";
import { fileKind, formatBytes, formatDateTime } from "@/lib/format";
import type { BmvLibraryForm, BmvState, BmvTemplate } from "@/lib/bmv-documents";

type LibraryDraft = {
  name: string;
  state_code: string;
  document_type: string;
  workflow_type: string;
  description: string;
  notes: string;
  active: boolean;
  template_ids: string[];
};

export function BmvLibraryManager({
  initialForms,
  states,
  templates,
  filters,
  documentTypes,
  workflowTypes,
}: {
  initialForms: BmvLibraryForm[];
  states: BmvState[];
  templates: BmvTemplate[];
  filters: { state?: string; documentType?: string; workflowType?: string; search?: string; includeArchived?: boolean };
  documentTypes: string[];
  workflowTypes: string[];
}) {
  const router = useRouter();
  const [forms, setForms] = useState(initialForms);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<BmvLibraryForm | null>(null);
  const [draft, setDraft] = useState<LibraryDraft>({
    name: "",
    state_code: "",
    document_type: "",
    workflow_type: "",
    description: "",
    notes: "",
    active: true,
    template_ids: [],
  });
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setForms(initialForms);
  }, [initialForms]);

  const stateTemplates = useMemo(
    () => templates.filter((template) => template.state_code === draft.state_code),
    [templates, draft.state_code],
  );

  function templateNamesFor(form: BmvLibraryForm): string[] {
    if (form.template_names && form.template_names.length > 0) return form.template_names;
    const ids = form.template_ids ?? [];
    return ids
      .map((id) => templates.find((template) => template.id === id)?.name)
      .filter((name): name is string => Boolean(name));
  }

  function openCreate() {
    setEditing(null);
    setDraft({
      name: "",
      state_code: states.find((state) => state.active)?.code ?? "",
      document_type: "",
      workflow_type: "",
      description: "",
      notes: "",
      active: true,
      template_ids: [],
    });
    setFile(null);
    setModalError(null);
    setFieldErrors({});
    setOpen(true);
  }

  function openEdit(form: BmvLibraryForm) {
    setEditing(form);
    setDraft({
      name: form.name,
      state_code: form.state_code,
      document_type: form.document_type,
      workflow_type: form.workflow_type ?? "",
      description: form.description ?? "",
      notes: form.notes ?? "",
      active: form.active,
      template_ids: form.template_ids ?? [],
    });
    setFile(null);
    setModalError(null);
    setFieldErrors({});
    setOpen(true);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setModalError(null);
    setFieldErrors({});
    try {
      let response: Response;
      if (editing) {
        response = await fetch(`/api/bmv/library/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(draft),
        });
      } else {
        if (!file) {
          setModalError("Choose a blank form file to upload.");
          setSaving(false);
          return;
        }
        const form = new FormData();
        form.set("name", draft.name);
        form.set("state_code", draft.state_code);
        form.set("document_type", draft.document_type);
        form.set("workflow_type", draft.workflow_type);
        form.set("description", draft.description);
        form.set("notes", draft.notes);
        form.set("active", draft.active ? "true" : "false");
        for (const templateId of draft.template_ids) form.append("template_ids", templateId);
        form.set("file", file);
        response = await fetch("/api/bmv/library", { method: "POST", body: form });
      }
      const data = (await response.json().catch(() => ({}))) as {
        form?: BmvLibraryForm;
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.form) {
        setModalError(data.error ?? "Unable to save the library form.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      const saved = data.form;
      setForms((current) => {
        const exists = current.some((item) => item.id === saved.id);
        return exists ? current.map((item) => (item.id === saved.id ? { ...item, ...saved } : item)) : [saved, ...current];
      });
      setOpen(false);
      setNotice(editing ? "Library form updated." : "Blank form uploaded to the Document Library.");
      router.refresh();
    } catch {
      setModalError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function replaceFile(form: BmvLibraryForm, nextFile: File | undefined) {
    if (!nextFile) return;
    setBusyId(form.id);
    setError(null);
    setNotice(null);
    try {
      const body = new FormData();
      body.set("file", nextFile);
      const response = await fetch(`/api/bmv/library/${form.id}/replace`, { method: "POST", body });
      const data = (await response.json().catch(() => ({}))) as { form?: BmvLibraryForm; error?: string };
      if (!response.ok || !data.form) {
        setError(data.error ?? "Unable to replace the form file.");
        return;
      }
      const updated = data.form;
      setForms((current) => current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
      setNotice(`${form.name} replaced with ${nextFile.name}. Previous versions are kept in history.`);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function archive(form: BmvLibraryForm) {
    if (!window.confirm(`Archive "${form.name}"? It will be hidden from the Document Library but its file history is preserved.`)) {
      return;
    }
    setBusyId(form.id);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/bmv/library/${form.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to archive the library form.");
        return;
      }
      setForms((current) => current.filter((item) => item.id !== form.id));
      setNotice(`${form.name} archived.`);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mt-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-slate-500">
          Reusable blank BMV forms organized by state, document type and workflow type. Blank reference forms stay separate
          from customer-specific completed documents.
        </p>
        <button type="button" className="btn-primary w-full sm:w-auto" onClick={openCreate}>
          <PlusIcon className="h-4 w-4" /> Upload Blank Form
        </button>
      </div>

      <form method="get" action="/bmv-documents/library" className="form-card grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
        <div className="sm:col-span-2">
          <label htmlFor="bmv-library-search" className="label">
            Search
          </label>
          <input
            id="bmv-library-search"
            name="search"
            defaultValue={filters.search ?? ""}
            className="input"
            placeholder="Search form name, description or notes…"
          />
        </div>
        <div>
          <label htmlFor="bmv-library-state" className="label">
            State
          </label>
          <select id="bmv-library-state" name="state" defaultValue={filters.state ?? ""} className="input">
            <option value="">All states</option>
            {states.map((state) => (
              <option key={state.code} value={state.code}>
                {state.code} — {state.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="bmv-library-doc-type" className="label">
            Document type
          </label>
          <select id="bmv-library-doc-type" name="documentType" defaultValue={filters.documentType ?? ""} className="input">
            <option value="">All document types</option>
            {documentTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="bmv-library-workflow-type" className="label">
            Workflow type
          </label>
          <select id="bmv-library-workflow-type" name="workflowType" defaultValue={filters.workflowType ?? ""} className="input">
            <option value="">All workflow types</option>
            {workflowTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            name="includeArchived"
            value="1"
            defaultChecked={filters.includeArchived === true}
            className="h-5 w-5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          Show archived
        </label>
        <div className="flex flex-col gap-2 min-[380px]:flex-row lg:col-span-4 lg:justify-end">
          <button type="submit" className="btn-primary w-full sm:w-auto">
            Filter
          </button>
          <a href="/bmv-documents/library" className="btn-secondary w-full sm:w-auto">
            Clear filters
          </a>
        </div>
      </form>

      {error ? (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </div>
      ) : null}

      {forms.length === 0 ? (
        <div className="card mt-4 p-6 text-center text-sm text-slate-500">
          No blank forms match these filters. Use Upload Blank Form to add a reusable BMV form.
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {forms.map((form) => {
            const names = templateNamesFor(form);
            const archived = Boolean(form.archived_at);
            return (
              <article key={form.id} className="card flex flex-col p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="break-words text-base font-bold text-slate-900">{form.name}</h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {form.state_name || form.state_code} · {form.document_type}
                      {form.workflow_type ? ` · ${form.workflow_type}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {archived ? <Badge tone="slate">Archived</Badge> : null}
                    <Badge tone={form.active && !archived ? "green" : "slate"}>
                      {form.active && !archived ? "Active" : "Inactive"}
                    </Badge>
                  </div>
                </div>

                {form.description ? (
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-600">{form.description}</p>
                ) : null}
                {form.notes ? (
                  <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <span className="font-semibold text-slate-700">Notes: </span>
                    {form.notes}
                  </p>
                ) : null}

                {names.length > 0 ? (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Templates:</span>
                    {names.map((name) => (
                      <Badge key={name} tone="blue">
                        {name}
                      </Badge>
                    ))}
                  </div>
                ) : null}

                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  {form.current_attachment_id ? (
                    <>
                      <div className="flex min-w-0 items-start gap-2">
                        <FileIcon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                        <div className="min-w-0 flex-1">
                          <p className="break-all text-sm font-semibold text-slate-900">
                            {form.current_filename || "Blank form file"}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {form.current_mime_type ? `${fileKind(form.current_mime_type)} · ` : ""}
                            {form.current_file_size ? `${formatBytes(form.current_file_size)} · ` : ""}
                            {form.version_count && form.version_count > 1
                              ? `${form.version_count} versions · `
                              : ""}
                            Updated {formatDateTime(form.updated_at)}
                          </p>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <a
                          href={`/api/attachments/${form.current_attachment_id}/file`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-secondary btn-sm"
                        >
                          <EyeIcon className="h-4 w-4" /> View
                        </a>
                        <a
                          href={`/api/attachments/${form.current_attachment_id}/file?download=1`}
                          className="btn-secondary btn-sm"
                        >
                          <DownloadIcon className="h-4 w-4" /> Download
                        </a>
                        {!archived ? (
                          <label
                            className={`btn-secondary btn-sm cursor-pointer ${
                              busyId === form.id ? "pointer-events-none opacity-60" : ""
                            }`}
                          >
                            <UploadIcon className="h-4 w-4" />
                            {busyId === form.id ? "Replacing…" : "Replace file"}
                            <input
                              type="file"
                              accept={BMV_DOCUMENT_INPUT_ACCEPT}
                              className="sr-only"
                              disabled={busyId === form.id}
                              onChange={(event) => {
                                const nextFile = event.target.files?.[0];
                                event.target.value = "";
                                if (nextFile) void replaceFile(form, nextFile);
                              }}
                            />
                          </label>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <p className="text-sm text-slate-500">No file is attached to this form.</p>
                  )}
                </div>

                {!archived ? (
                  <div className="mt-3 grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
                    <button type="button" className="btn-secondary w-full" onClick={() => openEdit(form)}>
                      <PencilIcon className="h-4 w-4" /> Edit details
                    </button>
                    <button
                      type="button"
                      className="btn-danger w-full"
                      onClick={() => void archive(form)}
                      disabled={busyId === form.id}
                    >
                      <TrashIcon className="h-4 w-4" /> Archive
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      {open ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center px-3 py-6 sm:px-4">
          <button
            type="button"
            aria-label="Close"
            className="absolute inset-0 bg-slate-900/50"
            onClick={() => (!saving ? setOpen(false) : undefined)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={editing ? "Edit library form" : "Upload blank form"}
            className="relative max-h-[calc(100dvh-3rem)] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  {editing ? "Edit Library Form" : "Upload Blank Form"}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Blank reference forms are stored separately from customer-specific completed documents.
                </p>
              </div>
              <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Close" disabled={saving}>
                <XIcon className="h-4 w-4" />
              </button>
            </div>

            {modalError ? (
              <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{modalError}</span>
              </div>
            ) : null}

            <form onSubmit={save} className="mt-4 space-y-5" noValidate>
              <FormSection title="Form Details">
              <div>
                <label htmlFor="bmv-library-form-name" className="label">
                  Form name
                </label>
                <input
                  id="bmv-library-form-name"
                  className={`input ${fieldErrors.name ? "input-error" : ""}`}
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  required
                />
                {fieldErrors.name ? <p className="field-error">{fieldErrors.name}</p> : null}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="bmv-library-form-state" className="label">
                    State
                  </label>
                  <select
                    id="bmv-library-form-state"
                    className={`input ${fieldErrors.state_code ? "input-error" : ""}`}
                    value={draft.state_code}
                    onChange={(event) => {
                      const nextState = event.target.value;
                      setDraft({
                        ...draft,
                        state_code: nextState,
                        template_ids: draft.template_ids.filter(
                          (id) => templates.find((template) => template.id === id)?.state_code === nextState,
                        ),
                      });
                    }}
                  >
                    <option value="">Select a state…</option>
                    {states.map((state) => (
                      <option key={state.code} value={state.code}>
                        {state.code} — {state.name}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.state_code ? <p className="field-error">{fieldErrors.state_code}</p> : null}
                </div>
                <div>
                  <label htmlFor="bmv-library-form-doc-type" className="label">
                    Document type
                  </label>
                  <input
                    id="bmv-library-form-doc-type"
                    className={`input ${fieldErrors.document_type ? "input-error" : ""}`}
                    value={draft.document_type}
                    onChange={(event) => setDraft({ ...draft, document_type: event.target.value })}
                    placeholder="e.g. Title Application, Affidavit"
                    required
                  />
                  {fieldErrors.document_type ? <p className="field-error">{fieldErrors.document_type}</p> : null}
                </div>
                <div>
                  <label htmlFor="bmv-library-form-workflow-type" className="label">
                    Workflow type
                  </label>
                  <input
                    id="bmv-library-form-workflow-type"
                    className={`input ${fieldErrors.workflow_type ? "input-error" : ""}`}
                    value={draft.workflow_type}
                    onChange={(event) => setDraft({ ...draft, workflow_type: event.target.value })}
                    placeholder="e.g. Repossession Title"
                  />
                  {fieldErrors.workflow_type ? <p className="field-error">{fieldErrors.workflow_type}</p> : null}
                </div>
                <div className="flex items-end">
                  <label className="flex min-h-[44px] w-full cursor-pointer items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <input
                      type="checkbox"
                      className="h-5 w-5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                      checked={draft.active}
                      onChange={(event) => setDraft({ ...draft, active: event.target.checked })}
                    />
                    <span className="text-sm font-semibold text-slate-900">Active</span>
                  </label>
                </div>
              </div>

              <div>
                <label htmlFor="bmv-library-form-description" className="label">
                  Description
                </label>
                <textarea
                  id="bmv-library-form-description"
                  className="input min-h-[70px]"
                  value={draft.description}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor="bmv-library-form-notes" className="label">
                  Notes
                </label>
                <textarea
                  id="bmv-library-form-notes"
                  className="input min-h-[70px]"
                  value={draft.notes}
                  onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
                />
              </div>

              <div>
                <p className="label">Associate with workflow templates</p>
                {!draft.state_code ? (
                  <p className="text-xs text-slate-500">Select a state to see its workflow templates.</p>
                ) : stateTemplates.length === 0 ? (
                  <p className="text-xs text-slate-500">No workflow templates exist for this state yet.</p>
                ) : (
                  <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
                    {stateTemplates.map((template) => {
                      const checked = draft.template_ids.includes(template.id);
                      return (
                        <label
                          key={template.id}
                          className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-slate-50"
                        >
                          <input
                            type="checkbox"
                            className="h-5 w-5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                            checked={checked}
                            onChange={(event) => {
                              setDraft((current) => ({
                                ...current,
                                template_ids: event.target.checked
                                  ? [...current.template_ids, template.id]
                                  : current.template_ids.filter((id) => id !== template.id),
                              }));
                            }}
                          />
                          <span className="min-w-0">
                            <span className="block break-words text-sm font-medium text-slate-800">{template.name}</span>
                            <span className="block text-xs text-slate-500">
                              {template.transaction_type}
                              {template.active ? "" : " · Inactive"}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                {fieldErrors.template_ids ? <p className="field-error">{fieldErrors.template_ids}</p> : null}
              </div>
              </FormSection>

              <FormSection title="Blank Form File">
              {!editing ? (
                <div>
                  <label htmlFor="bmv-library-form-file" className="label">
                    Blank form file
                  </label>
                  <input
                    id="bmv-library-form-file"
                    type="file"
                    accept={BMV_DOCUMENT_INPUT_ACCEPT}
                    className="input py-2"
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                    required
                  />
                  <p className="mt-1 text-xs text-slate-500">PDF, JPG, JPEG, PNG or HEIC up to 25 MB.</p>
                </div>
              ) : (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                  To replace the file, close this dialog and use Replace file on the form card. Previous versions stay in
                  history.
                </p>
              )}
              </FormSection>

              <FormActions className="justify-end">
                <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setOpen(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
                  {saving ? "Saving…" : editing ? "Save Changes" : "Upload Form"}
                </button>
              </FormActions>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
