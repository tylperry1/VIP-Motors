"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatDateTime } from "@/lib/format";

type EmailField = "subject" | "heading" | "intro" | "action_label" | "security_note";

type TemplateSummary = {
  key: string;
  name: string;
  category: string;
  description: string;
  subject: string;
  heading: string;
  intro: string;
  action_label: string;
  security_note: string;
  is_active: boolean;
  version: number;
  updated_by_name: string | null;
  updated_at: string;
  lockedFields: EmailField[];
  placeholders: string[];
};

type TemplateVersion = {
  id: string;
  version: number;
  is_active: boolean;
  subject: string;
  heading: string;
  changed_by_name: string | null;
  change_note: string | null;
  created_at: string;
};

type TemplateDetail = {
  template: TemplateSummary;
  versions: TemplateVersion[];
  preview: { subject: string; html: string; text: string };
};

type FormState = {
  subject: string;
  heading: string;
  intro: string;
  action_label: string;
  security_note: string;
};

const CATEGORY_LABEL: Record<string, string> = {
  account_security: "Account & Security",
  title_operations: "Title Operations",
  employee_communications: "Employee Communications",
  system_administration: "System Administration",
};

const CATEGORY_ORDER = ["account_security", "title_operations", "employee_communications", "system_administration"];

async function api<T>(
  url: string,
  options?: RequestInit,
): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options?.headers ?? {}) },
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  return { ok: response.ok, status: response.status, data };
}

function formFromTemplate(template: TemplateSummary): FormState {
  return {
    subject: template.subject,
    heading: template.heading,
    intro: template.intro,
    action_label: template.action_label,
    security_note: template.security_note,
  };
}

export function EmailTemplatesConsole() {
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [detail, setDetail] = useState<TemplateDetail | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [search, setSearch] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [previewMode, setPreviewMode] = useState<"html" | "text">("html");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setListLoading(true);
    const result = await api<{ templates: TemplateSummary[] }>("/api/admin/email/library");
    setListLoading(false);
    if (!result.ok) {
      setError(result.data.error ?? "Unable to load email templates.");
      return;
    }
    const list = result.data.templates ?? [];
    setTemplates(list);
    setSelectedKey((current) => current || list[0]?.key || "");
  }, []);

  const loadDetail = useCallback(async (key: string) => {
    if (!key) return;
    setDetailLoading(true);
    setError(null);
    const result = await api<TemplateDetail>(`/api/admin/email/library/${encodeURIComponent(key)}`);
    setDetailLoading(false);
    if (!result.ok) {
      setError(result.data.error ?? "Unable to load this email template.");
      return;
    }
    setDetail(result.data);
    setForm(formFromTemplate(result.data.template));
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedKey) void loadDetail(selectedKey);
  }, [selectedKey, loadDetail]);

  function flash(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 6000);
  }

  const grouped = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = templates.filter((item) => {
      if (!term) return true;
      return [item.name, item.key, item.subject, CATEGORY_LABEL[item.category] ?? item.category]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
    return CATEGORY_ORDER.map((category) => ({
      key: category,
      label: CATEGORY_LABEL[category] ?? category,
      items: filtered.filter((item) => item.category === category),
    })).filter((group) => group.items.length > 0);
  }, [templates, search]);

  const locked = (field: EmailField) => Boolean(detail?.template.lockedFields.includes(field));
  const dirty = Boolean(
    detail &&
      form &&
      (form.subject !== detail.template.subject ||
        form.heading !== detail.template.heading ||
        form.intro !== detail.template.intro ||
        form.action_label !== detail.template.action_label ||
        form.security_note !== detail.template.security_note),
  );

  async function saveTemplate(overrides?: Partial<FormState> & { is_active?: boolean }) {
    if (!detail || !form || saving) return;
    setSaving(true);
    setError(null);
    const payload = {
      subject: form.subject,
      heading: form.heading,
      intro: form.intro,
      action_label: form.action_label,
      security_note: form.security_note,
      ...overrides,
    };
    const result = await api<{ template: TemplateSummary }>(
      `/api/admin/email/library/${encodeURIComponent(detail.template.key)}`,
      { method: "PATCH", body: JSON.stringify(payload) },
    );
    setSaving(false);
    if (!result.ok) {
      setError(result.data.error ?? "Unable to save the email template.");
      return;
    }
    flash("Template saved. A new version was added to the history.");
    await loadList();
    await loadDetail(detail.template.key);
  }

  async function toggleActive() {
    if (!detail) return;
    await saveTemplate({ is_active: !detail.template.is_active });
  }

  async function sendTest() {
    if (!detail || testing) return;
    setTesting(true);
    setError(null);
    const result = await api<{ ok: boolean; recipient: string; message?: string }>(
      `/api/admin/email/library/${encodeURIComponent(detail.template.key)}/test`,
      { method: "POST", body: "{}" },
    );
    setTesting(false);
    if (!result.ok) {
      setError(result.data.error ?? "The test email could not be sent.");
      return;
    }
    flash(result.data.message ?? `Test email sent to ${result.data.recipient}.`);
  }

  const previewHtml = detail?.preview.html ?? "";
  const previewText = detail?.preview.text ?? "";

  return (
    <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
      <aside className="card h-fit overflow-hidden">
        <div className="border-b border-slate-100 p-3">
          <label htmlFor="email-template-search" className="sr-only">Search templates</label>
          <input
            id="email-template-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search templates…"
            className="input w-full"
          />
        </div>
        <div className="max-h-[65vh] overflow-y-auto p-2 lg:max-h-[calc(100vh-220px)]">
          {listLoading ? <p className="p-3 text-sm text-slate-500">Loading templates…</p> : null}
          {!listLoading && grouped.length === 0 ? (
            <p className="p-3 text-sm text-slate-500">No templates match your search.</p>
          ) : null}
          {grouped.map((group) => (
            <div key={group.key} className="mb-3">
              <p className="px-2 pb-1 pt-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{group.label}</p>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active = item.key === selectedKey;
                  return (
                    <li key={item.key}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedKey(item.key);
                          setPreviewMode("html");
                        }}
                        aria-current={active ? "true" : undefined}
                        className={`flex min-h-[44px] w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2.5 text-left transition-colors lg:min-h-0 lg:py-2 ${
                          active ? "bg-brand-50 text-brand-900" : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block break-words text-xs font-semibold">{item.name}</span>
                          <span className="mt-0.5 block text-[10px] text-slate-500">v{item.version}</span>
                        </span>
                        <span
                          className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                            item.is_active ? "bg-emerald-500" : "bg-slate-300"
                          }`}
                          title={item.is_active ? "Active" : "Inactive"}
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </aside>

      <div className="min-w-0 space-y-4">
        {notice ? (
          <div role="status" className="break-words rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
            {notice}
          </div>
        ) : null}
        {error ? (
          <div role="alert" className="break-words rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
            {error}
          </div>
        ) : null}

        {detailLoading && !detail ? (
          <div className="card p-6 text-sm text-slate-500">Loading template…</div>
        ) : null}

        {detail && form ? (
          <>
            <section className="card p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900">{detail.template.name}</h2>
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
                        detail.template.is_active
                          ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                          : "bg-slate-100 text-slate-600 ring-slate-200"
                      }`}
                    >
                      {detail.template.is_active ? "Active" : "Inactive"}
                    </span>
                    <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-800 ring-1 ring-inset ring-brand-200">
                      {CATEGORY_LABEL[detail.template.category] ?? detail.template.category}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{detail.template.description}</p>
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Version {detail.template.version} · Last modified{" "}
                    {detail.template.updated_at ? formatDateTime(detail.template.updated_at) : "—"}
                    {detail.template.updated_by_name ? ` by ${detail.template.updated_by_name}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={detail.template.is_active ? "btn-secondary btn-sm" : "btn-primary btn-sm"}
                    disabled={saving}
                    onClick={() => void toggleActive()}
                  >
                    {detail.template.is_active ? "Deactivate Template" : "Activate Template"}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={testing}
                    onClick={() => void sendTest()}
                  >
                    {testing ? "Sending…" : "Send Test Email"}
                  </button>
                </div>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                Test emails are sent only to your signed-in Master Admin address. Sender: VIP Motors &lt;tysales26@gmail.com&gt;.
              </p>
            </section>

            <section className="card overflow-hidden">
              <div className="flex flex-col gap-2 border-b border-slate-100 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    className={previewMode === "html" ? "btn-primary btn-sm" : "btn-secondary btn-sm"}
                    onClick={() => setPreviewMode("html")}
                    aria-pressed={previewMode === "html"}
                  >
                    Email Preview
                  </button>
                  <button
                    type="button"
                    className={previewMode === "text" ? "btn-primary btn-sm" : "btn-secondary btn-sm"}
                    onClick={() => setPreviewMode("text")}
                    aria-pressed={previewMode === "text"}
                  >
                    Plain Text Preview
                  </button>
                </div>
                {previewMode === "html" ? (
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      className={previewDevice === "desktop" ? "btn-secondary btn-sm border-brand-300 bg-brand-50 text-brand-800" : "btn-secondary btn-sm"}
                      onClick={() => setPreviewDevice("desktop")}
                      aria-pressed={previewDevice === "desktop"}
                    >
                      Desktop
                    </button>
                    <button
                      type="button"
                      className={previewDevice === "mobile" ? "btn-secondary btn-sm border-brand-300 bg-brand-50 text-brand-800" : "btn-secondary btn-sm"}
                      onClick={() => setPreviewDevice("mobile")}
                      aria-pressed={previewDevice === "mobile"}
                    >
                      Mobile
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="bg-slate-100/70 p-3 sm:p-4">
                {previewMode === "html" ? (
                  <div className={previewDevice === "mobile" ? "mx-auto w-[375px] max-w-full" : "w-full"}>
                    <iframe
                      title={`${detail.template.name} email preview (${previewDevice})`}
                      sandbox=""
                      srcDoc={previewHtml}
                      className={`block w-full rounded-lg border border-slate-200 bg-white shadow-sm ${
                        previewDevice === "mobile" ? "h-[720px]" : "h-[760px]"
                      }`}
                    />
                  </div>
                ) : (
                  <pre className="max-h-[760px] overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-4 font-mono text-xs leading-5 text-slate-700">
                    {previewText}
                  </pre>
                )}
                <p className="mt-2 truncate text-[11px] text-slate-500">Subject: {detail.preview.subject}</p>
              </div>
            </section>

            <section className="card p-4">
              <h3 className="text-base font-semibold text-slate-900">Edit Template Wording</h3>
              <p className="mt-1 text-xs text-slate-500">
                Update the appropriate wording below. Required security instructions and dynamic placeholders are protected.
              </p>
              <div className="mt-4 space-y-3">
                <div>
                  <label htmlFor="et-subject" className="label">Subject Line</label>
                  <input
                    id="et-subject"
                    className="input"
                    value={form.subject}
                    maxLength={200}
                    onChange={(event) => setForm({ ...form, subject: event.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="et-heading" className="label">Heading</label>
                  <input
                    id="et-heading"
                    className="input"
                    value={form.heading}
                    maxLength={120}
                    onChange={(event) => setForm({ ...form, heading: event.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="et-intro" className="label">Introductory Message</label>
                  <textarea
                    id="et-intro"
                    className="input min-h-[110px]"
                    value={form.intro}
                    maxLength={1600}
                    onChange={(event) => setForm({ ...form, intro: event.target.value })}
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="et-action" className="label">Action Button Label</label>
                    <input
                      id="et-action"
                      className="input"
                      value={form.action_label}
                      maxLength={60}
                      disabled={locked("action_label")}
                      onChange={(event) => setForm({ ...form, action_label: event.target.value })}
                    />
                    {locked("action_label") ? (
                      <p className="mt-1 text-[11px] text-amber-700">Protected action label for this security email.</p>
                    ) : null}
                  </div>
                  <div>
                    <label htmlFor="et-security" className="label">Protected Instructions / Note</label>
                    <textarea
                      id="et-security"
                      className="input min-h-[80px]"
                      value={form.security_note}
                      maxLength={1600}
                      disabled={locked("security_note")}
                      onChange={(event) => setForm({ ...form, security_note: event.target.value })}
                    />
                    {locked("security_note") ? (
                      <p className="mt-1 text-[11px] text-amber-700">Required instructions are protected and cannot be edited or removed.</p>
                    ) : null}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Allowed dynamic placeholders</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {detail.template.placeholders.map((placeholder) => (
                      <code key={placeholder} className="rounded bg-white px-1.5 py-0.5 text-[11px] text-slate-700 ring-1 ring-slate-200">
                        {`{{${placeholder}}}`}
                      </code>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] text-slate-500">
                    Existing placeholders must remain in each editable field. Unknown placeholders are rejected when saved.
                  </p>
                </div>
              </div>
              <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!dirty || saving}
                  onClick={() => setForm(formFromTemplate(detail.template))}
                >
                  Reset Changes
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!dirty || saving}
                  onClick={() => void saveTemplate()}
                >
                  {saving ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </section>

            <section className="card p-4">
              <h3 className="text-base font-semibold text-slate-900">Version History</h3>
              <p className="mt-1 text-xs text-slate-500">Each wording or activation change creates a new version. Previous versions are preserved.</p>
              <ul className="mt-3 divide-y divide-slate-100">
                {detail.versions.map((version) => (
                  <li key={version.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">
                        Version {version.version}
                        <span className="ml-2 text-xs font-normal text-slate-500">
                          {version.is_active ? "Active" : "Inactive"}
                        </span>
                      </p>
                      <p className="truncate text-xs text-slate-600">{version.subject}</p>
                      <p className="text-[11px] text-slate-500">
                        {version.changed_by_name ?? "System"}
                        {version.change_note ? ` · ${version.change_note}` : ""}
                      </p>
                    </div>
                    <p className="shrink-0 text-[11px] text-slate-500">{formatDateTime(version.created_at)}</p>
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}
