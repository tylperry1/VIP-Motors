"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon, ClockIcon, PencilIcon, PlusIcon, XIcon } from "./Icons";
import { US_STATES, stateLabel } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/format";
import {
  DEADLINE_PRIORITY_META,
  TAG_COUNTING_METHOD_OPTIONS,
  TAG_START_EVENT_OPTIONS,
  ruleStartEventLabel,
  ruleValidityLabel,
  type DeadlineSettings,
} from "@/lib/title-deadline-calc";

export type TagRuleItem = {
  id: string;
  state_code: string;
  state_name: string;
  tag_type: string;
  tag_type_label: string;
  default_validity_days: number;
  counting_method: string;
  start_event: string;
  effective_date: string;
  last_verified_date: string;
  source_url: string;
  admin_notes: string | null;
  active: boolean;
  is_default: boolean;
  version: number;
};

type RuleVersion = TagRuleItem & {
  rule_id: string;
  change_reason: string | null;
  changed_by: string | null;
  changed_by_name: string | null;
  changed_at: string;
};

type RuleFormState = {
  state_code: string;
  tag_type: string;
  tag_type_label: string;
  default_validity_days: string;
  counting_method: string;
  start_event: string;
  effective_date: string;
  last_verified_date: string;
  source_url: string;
  admin_notes: string;
  active: boolean;
  is_default: boolean;
  change_reason: string;
};

const EMPTY_FORM: RuleFormState = {
  state_code: "",
  tag_type: "",
  tag_type_label: "",
  default_validity_days: "45",
  counting_method: "calendar_days",
  start_event: "issuance_date",
  effective_date: "",
  last_verified_date: "",
  source_url: "",
  admin_notes: "",
  active: true,
  is_default: false,
  change_reason: "",
};

function todayIsoClient(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function TagRulesManager({
  initialRules,
  initialSettings,
}: {
  initialRules: TagRuleItem[];
  initialSettings: DeadlineSettings;
}) {
  const router = useRouter();
  const [settings, setSettings] = useState({
    payment_window_days: String(initialSettings.payment_window_days),
    safety_buffer_days: String(initialSettings.safety_buffer_days),
    due_soon_days: String(initialSettings.due_soon_days),
    urgent_days: String(initialSettings.urgent_days),
  });
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsFieldErrors, setSettingsFieldErrors] = useState<Record<string, string>>({});
  const [settingsSaved, setSettingsSaved] = useState(false);

  const [ruleOpen, setRuleOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<TagRuleItem | null>(null);
  const [form, setForm] = useState<RuleFormState>(EMPTY_FORM);
  const [ruleSaving, setRuleSaving] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [ruleFieldErrors, setRuleFieldErrors] = useState<Record<string, string>>({});

  const [historyRule, setHistoryRule] = useState<TagRuleItem | null>(null);
  const [versions, setVersions] = useState<RuleVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const states = Array.from(new Set(initialRules.map((rule) => rule.state_code))).sort((a, b) =>
    stateLabel(a).localeCompare(stateLabel(b)),
  );

  async function saveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSettingsSaving(true);
    setSettingsError(null);
    setSettingsFieldErrors({});
    setSettingsSaved(false);
    try {
      const response = await fetch("/api/title-deadline-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payment_window_days: Number(settings.payment_window_days),
          safety_buffer_days: Number(settings.safety_buffer_days),
          due_soon_days: Number(settings.due_soon_days),
          urgent_days: Number(settings.urgent_days),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        settings?: DeadlineSettings;
      };
      if (!response.ok) {
        setSettingsError(data.error ?? "Unable to save settings.");
        setSettingsFieldErrors(data.fields ?? {});
        return;
      }
      if (data.settings) {
        setSettings({
          payment_window_days: String(data.settings.payment_window_days),
          safety_buffer_days: String(data.settings.safety_buffer_days),
          due_soon_days: String(data.settings.due_soon_days),
          urgent_days: String(data.settings.urgent_days),
        });
      }
      setSettingsSaved(true);
      router.refresh();
    } catch {
      setSettingsError("Network error. Please try again.");
    } finally {
      setSettingsSaving(false);
    }
  }

  function openCreate() {
    setEditingRule(null);
    setForm({ ...EMPTY_FORM, effective_date: todayIsoClient(), last_verified_date: todayIsoClient() });
    setRuleError(null);
    setRuleFieldErrors({});
    setRuleOpen(true);
  }

  function openEdit(rule: TagRuleItem) {
    setEditingRule(rule);
    setForm({
      state_code: rule.state_code,
      tag_type: rule.tag_type,
      tag_type_label: rule.tag_type_label,
      default_validity_days: String(rule.default_validity_days),
      counting_method: rule.counting_method,
      start_event: rule.start_event,
      effective_date: rule.effective_date,
      last_verified_date: rule.last_verified_date,
      source_url: rule.source_url,
      admin_notes: rule.admin_notes ?? "",
      active: rule.active,
      is_default: rule.is_default,
      change_reason: "",
    });
    setRuleError(null);
    setRuleFieldErrors({});
    setRuleOpen(true);
  }

  async function submitRule(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRuleSaving(true);
    setRuleError(null);
    setRuleFieldErrors({});
    try {
      const payload = {
        state_code: form.state_code,
        tag_type: form.tag_type || undefined,
        tag_type_label: form.tag_type_label,
        default_validity_days: Number(form.default_validity_days),
        counting_method: form.counting_method,
        start_event: form.start_event,
        effective_date: form.effective_date,
        last_verified_date: form.last_verified_date,
        source_url: form.source_url,
        admin_notes: form.admin_notes,
        active: form.active,
        is_default: form.is_default,
        change_reason: form.change_reason || undefined,
      };
      const response = await fetch(editingRule ? `/api/tag-rules/${editingRule.id}` : "/api/tag-rules", {
        method: editingRule ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
      if (!response.ok) {
        setRuleError(data.error ?? "Unable to save the rule.");
        setRuleFieldErrors(data.fields ?? {});
        return;
      }
      setRuleOpen(false);
      router.refresh();
    } catch {
      setRuleError("Network error. Please try again.");
    } finally {
      setRuleSaving(false);
    }
  }

  async function toggleActive(rule: TagRuleItem) {
    if (
      !window.confirm(
        rule.active
          ? `Deactivate ${rule.state_name} — ${rule.tag_type_label}? Existing title records keep the rule snapshot they already have.`
          : `Reactivate ${rule.state_name} — ${rule.tag_type_label}? Existing title records do not change.`,
      )
    ) {
      return;
    }
    setTogglingId(rule.id);
    setRuleError(null);
    try {
      const response = await fetch(`/api/tag-rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          active: !rule.active,
          change_reason: rule.active ? "Deactivated outdated configuration" : "Reactivated configuration",
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setRuleError(data.error ?? "Unable to update the rule.");
        return;
      }
      router.refresh();
    } catch {
      setRuleError("Network error. Please try again.");
    } finally {
      setTogglingId(null);
    }
  }

  async function openHistory(rule: TagRuleItem) {
    setHistoryRule(rule);
    setVersions([]);
    setHistoryError(null);
    setHistoryLoading(true);
    try {
      const response = await fetch(`/api/tag-rules/${rule.id}`);
      const data = (await response.json().catch(() => ({}))) as { versions?: RuleVersion[]; error?: string };
      if (!response.ok) {
        setHistoryError(data.error ?? "Unable to load rule history.");
        return;
      }
      setVersions(data.versions ?? []);
    } catch {
      setHistoryError("Network error. Please try again.");
    } finally {
      setHistoryLoading(false);
    }
  }

  return (
    <div className="mt-6 space-y-6">
      <section className="card p-4 sm:p-5" aria-labelledby="deadline-settings-heading">
        <h2 id="deadline-settings-heading" className="text-base font-bold uppercase tracking-wide text-slate-900">
          Deadline Settings
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Default settings apply to new customer title deadline calculations. Changing settings does not automatically
          move stored target dates on existing records. Due Soon and Urgent thresholds are used for live priority
          coloring.
        </p>
        <form onSubmit={saveSettings} className="mt-4 space-y-4" noValidate>
          {settingsError ? (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{settingsError}</span>
            </div>
          ) : null}
          {settingsSaved ? (
            <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
              <CheckCircleIcon className="h-4 w-4" /> Deadline settings saved.
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="setting-payment-window" className="label">Customer payment window (calendar days)</label>
              <input
                id="setting-payment-window"
                type="number"
                inputMode="numeric"
                min="1"
                max="365"
                className={`input ${settingsFieldErrors.payment_window_days ? "input-error" : ""}`}
                value={settings.payment_window_days}
                onChange={(event) => setSettings((current) => ({ ...current, payment_window_days: event.target.value }))}
              />
              {settingsFieldErrors.payment_window_days ? <p className="field-error">{settingsFieldErrors.payment_window_days}</p> : null}
              <p className="mt-1 text-[11px] text-slate-500">Default: 14 calendar days after purchase.</p>
            </div>
            <div>
              <label htmlFor="setting-safety-buffer" className="label">Safety buffer before tag expiration (days)</label>
              <input
                id="setting-safety-buffer"
                type="number"
                inputMode="numeric"
                min="0"
                max="180"
                className={`input ${settingsFieldErrors.safety_buffer_days ? "input-error" : ""}`}
                value={settings.safety_buffer_days}
                onChange={(event) => setSettings((current) => ({ ...current, safety_buffer_days: event.target.value }))}
              />
              {settingsFieldErrors.safety_buffer_days ? <p className="field-error">{settingsFieldErrors.safety_buffer_days}</p> : null}
              <p className="mt-1 text-[11px] text-slate-500">Default: 7 calendar days.</p>
            </div>
            <div>
              <label htmlFor="setting-due-soon" className="label">Due Soon threshold (days)</label>
              <input
                id="setting-due-soon"
                type="number"
                inputMode="numeric"
                min="0"
                max="180"
                className={`input ${settingsFieldErrors.due_soon_days ? "input-error" : ""}`}
                value={settings.due_soon_days}
                onChange={(event) => setSettings((current) => ({ ...current, due_soon_days: event.target.value }))}
              />
              {settingsFieldErrors.due_soon_days ? <p className="field-error">{settingsFieldErrors.due_soon_days}</p> : null}
              <p className="mt-1 text-[11px] text-slate-500">
                Yellow {DEADLINE_PRIORITY_META.due_soon.colorName.toLowerCase()} when the target is this many days away.
              </p>
            </div>
            <div>
              <label htmlFor="setting-urgent" className="label">Urgent threshold (days)</label>
              <input
                id="setting-urgent"
                type="number"
                inputMode="numeric"
                min="0"
                max="90"
                className={`input ${settingsFieldErrors.urgent_days ? "input-error" : ""}`}
                value={settings.urgent_days}
                onChange={(event) => setSettings((current) => ({ ...current, urgent_days: event.target.value }))}
              />
              {settingsFieldErrors.urgent_days ? <p className="field-error">{settingsFieldErrors.urgent_days}</p> : null}
              <p className="mt-1 text-[11px] text-slate-500">
                Orange when the target is this many days away. Default: 3 days.
              </p>
            </div>
          </div>
          <button type="submit" className="btn-primary w-full sm:w-auto" disabled={settingsSaving}>
            {settingsSaving ? "Saving…" : "Save Deadline Settings"}
          </button>
        </form>
      </section>

      <section aria-labelledby="tag-rules-heading">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 id="tag-rules-heading" className="text-xl font-bold tracking-tight text-slate-900">
              State Temporary Tag Rules
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Initial values are starting configurations based on identifying dealer-issued temporary tag rules. They are
              not a guarantee that every permit or transaction type in a state has the same validity period. These are
              internal dealership planning targets, not legal deadlines. Editing a rule creates a new rule version and
              never changes existing customer title deadline records.
            </p>
          </div>
          <button type="button" onClick={openCreate} className="btn-primary w-full self-start sm:w-auto">
            <PlusIcon className="h-4 w-4" /> Add State / Tag Rule
          </button>
        </div>

        {ruleError && !ruleOpen ? (
          <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{ruleError}</span>
          </div>
        ) : null}

        <div className="mt-4 space-y-5">
          {states.length === 0 ? (
            <div className="card p-6 text-sm text-slate-500">No temporary tag rules configured yet.</div>
          ) : (
            states.map((stateCode) => {
              const stateRules = initialRules.filter((rule) => rule.state_code === stateCode);
              return (
                <div key={stateCode}>
                  <h3 className="text-base font-bold text-slate-900">{stateLabel(stateCode)}</h3>
                  <div className="mt-2 grid grid-cols-1 gap-3 xl:grid-cols-2">
                    {stateRules.map((rule) => (
                      <article
                        key={rule.id}
                        className={`card p-4 ${!rule.active ? "bg-slate-50 opacity-90" : ""}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="break-words text-sm font-bold text-slate-900">{rule.tag_type_label}</p>
                            <p className="mt-0.5 break-all text-[11px] text-slate-500">
                              Code: {rule.tag_type} · Rule version {rule.version}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {rule.is_default ? (
                              <span className="rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-800">
                                Default
                              </span>
                            ) : null}
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                rule.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
                              }`}
                            >
                              {rule.active ? "Active" : "Inactive"}
                            </span>
                          </div>
                        </div>

                        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 min-[420px]:grid-cols-2">
                          <div>
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Default validity</dt>
                            <dd className="mt-0.5 break-words text-sm font-semibold text-slate-800">{ruleValidityLabel(rule)}</dd>
                          </div>
                          <div>
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Calculation starting event</dt>
                            <dd className="mt-0.5 break-words text-sm text-slate-800">{ruleStartEventLabel(rule.start_event)}</dd>
                          </div>
                          <div>
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Counting method</dt>
                            <dd className="mt-0.5 text-sm text-slate-800">
                              {TAG_COUNTING_METHOD_OPTIONS.find((option) => option.value === rule.counting_method)?.label ??
                                rule.counting_method}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Effective date</dt>
                            <dd className="mt-0.5 text-sm text-slate-800">{formatDate(rule.effective_date)}</dd>
                          </div>
                          <div>
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Last verified date</dt>
                            <dd className="mt-0.5 text-sm text-slate-800">{formatDate(rule.last_verified_date)}</dd>
                          </div>
                          <div>
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Official source URL</dt>
                            <dd className="mt-0.5 break-all text-sm">
                              <a href={rule.source_url} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 underline">
                                {rule.source_url}
                              </a>
                            </dd>
                          </div>
                          {rule.admin_notes ? (
                            <div className="min-[420px]:col-span-2">
                              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Administrator notes</dt>
                              <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-slate-700">{rule.admin_notes}</dd>
                            </div>
                          ) : null}
                        </dl>

                        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                          <button type="button" onClick={() => openEdit(rule)} className="btn-secondary min-h-[44px] w-full text-sm sm:w-auto">
                            <PencilIcon className="h-4 w-4" /> Edit rule
                          </button>
                          <button
                            type="button"
                            onClick={() => void openHistory(rule)}
                            className="btn-secondary min-h-[44px] w-full text-sm sm:w-auto"
                          >
                            <ClockIcon className="h-4 w-4" /> View versions
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleActive(rule)}
                            className={`min-h-[44px] w-full text-sm sm:w-auto ${rule.active ? "btn-danger" : "btn-secondary"}`}
                            disabled={togglingId === rule.id}
                          >
                            {togglingId === rule.id ? "Saving…" : rule.active ? "Deactivate" : "Reactivate"}
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {ruleOpen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close rule form"
            className="absolute inset-0 cursor-default"
            onClick={() => {
              if (!ruleSaving) setRuleOpen(false);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={editingRule ? "Edit temporary tag rule" : "Add temporary tag rule"}
            className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-2xl sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {editingRule ? "Edit Temporary Tag Rule" : "Add State / Tag Rule"}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Saving creates a new rule version for audit history. Existing title deadline records keep their stored
                  rule snapshot and dates.
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" aria-label="Close" onClick={() => setRuleOpen(false)} disabled={ruleSaving}>
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={submitRule} className="mt-4 space-y-4" noValidate>
              {ruleError ? (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
                  <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{ruleError}</span>
                </div>
              ) : null}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="rule-state" className="label">State</label>
                  <select
                    id="rule-state"
                    className={`input ${ruleFieldErrors.state_code ? "input-error" : ""}`}
                    value={form.state_code}
                    onChange={(event) => setForm((current) => ({ ...current, state_code: event.target.value }))}
                    required
                  >
                    <option value="">Select state…</option>
                    {US_STATES.map((state) => (
                      <option key={state.code} value={state.code}>
                        {state.code} — {state.name}
                      </option>
                    ))}
                  </select>
                  {ruleFieldErrors.state_code ? <p className="field-error">{ruleFieldErrors.state_code}</p> : null}
                </div>
                <div>
                  <label htmlFor="rule-tag-label" className="label">Permit / tag type</label>
                  <input
                    id="rule-tag-label"
                    className={`input ${ruleFieldErrors.tag_type_label ? "input-error" : ""}`}
                    value={form.tag_type_label}
                    onChange={(event) => setForm((current) => ({ ...current, tag_type_label: event.target.value }))}
                    placeholder="Example: Dealer-issued interim plate"
                    required
                  />
                  {ruleFieldErrors.tag_type_label ? <p className="field-error">{ruleFieldErrors.tag_type_label}</p> : null}
                </div>
                <div>
                  <label htmlFor="rule-tag-code" className="label">Tag type code (optional)</label>
                  <input
                    id="rule-tag-code"
                    className={`input ${ruleFieldErrors.tag_type ? "input-error" : ""}`}
                    value={form.tag_type}
                    onChange={(event) => setForm((current) => ({ ...current, tag_type: event.target.value }))}
                    placeholder="Generated from the name when left blank"
                  />
                  {ruleFieldErrors.tag_type ? <p className="field-error">{ruleFieldErrors.tag_type}</p> : null}
                </div>
                <div>
                  <label htmlFor="rule-validity" className="label">Default validity period</label>
                  <input
                    id="rule-validity"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="1000"
                    className={`input ${ruleFieldErrors.default_validity_days ? "input-error" : ""}`}
                    value={form.default_validity_days}
                    onChange={(event) => setForm((current) => ({ ...current, default_validity_days: event.target.value }))}
                    required
                  />
                  {ruleFieldErrors.default_validity_days ? <p className="field-error">{ruleFieldErrors.default_validity_days}</p> : null}
                </div>
                <div>
                  <label htmlFor="rule-counting" className="label">Counting method</label>
                  <select
                    id="rule-counting"
                    className={`input ${ruleFieldErrors.counting_method ? "input-error" : ""}`}
                    value={form.counting_method}
                    onChange={(event) => setForm((current) => ({ ...current, counting_method: event.target.value }))}
                  >
                    {TAG_COUNTING_METHOD_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  {ruleFieldErrors.counting_method ? <p className="field-error">{ruleFieldErrors.counting_method}</p> : null}
                </div>
                <div>
                  <label htmlFor="rule-start-event" className="label">Calculation starting event</label>
                  <select
                    id="rule-start-event"
                    className={`input ${ruleFieldErrors.start_event ? "input-error" : ""}`}
                    value={form.start_event}
                    onChange={(event) => setForm((current) => ({ ...current, start_event: event.target.value }))}
                  >
                    {TAG_START_EVENT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  {ruleFieldErrors.start_event ? <p className="field-error">{ruleFieldErrors.start_event}</p> : null}
                </div>
                <div>
                  <label htmlFor="rule-effective-date" className="label">Effective date</label>
                  <input
                    id="rule-effective-date"
                    type="date"
                    className={`input ${ruleFieldErrors.effective_date ? "input-error" : ""}`}
                    value={form.effective_date}
                    onChange={(event) => setForm((current) => ({ ...current, effective_date: event.target.value }))}
                    required
                  />
                  {ruleFieldErrors.effective_date ? <p className="field-error">{ruleFieldErrors.effective_date}</p> : null}
                </div>
                <div>
                  <label htmlFor="rule-verified-date" className="label">Last verified date</label>
                  <input
                    id="rule-verified-date"
                    type="date"
                    className={`input ${ruleFieldErrors.last_verified_date ? "input-error" : ""}`}
                    value={form.last_verified_date}
                    onChange={(event) => setForm((current) => ({ ...current, last_verified_date: event.target.value }))}
                    required
                  />
                  {ruleFieldErrors.last_verified_date ? <p className="field-error">{ruleFieldErrors.last_verified_date}</p> : null}
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="rule-source-url" className="label">Official source URL</label>
                  <input
                    id="rule-source-url"
                    type="url"
                    className={`input ${ruleFieldErrors.source_url ? "input-error" : ""}`}
                    value={form.source_url}
                    onChange={(event) => setForm((current) => ({ ...current, source_url: event.target.value }))}
                    placeholder="https://"
                    required
                  />
                  {ruleFieldErrors.source_url ? <p className="field-error">{ruleFieldErrors.source_url}</p> : null}
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="rule-notes" className="label">Administrator notes</label>
                  <textarea
                    id="rule-notes"
                    className={`input min-h-[84px] ${ruleFieldErrors.admin_notes ? "input-error" : ""}`}
                    value={form.admin_notes}
                    onChange={(event) => setForm((current) => ({ ...current, admin_notes: event.target.value }))}
                    maxLength={5000}
                    placeholder="Distinguish this permit type from other permits in the state. Note renewal limits and exceptions."
                  />
                  {ruleFieldErrors.admin_notes ? <p className="field-error">{ruleFieldErrors.admin_notes}</p> : null}
                </div>
                {editingRule ? (
                  <div className="sm:col-span-2">
                    <label htmlFor="rule-change-reason" className="label">Reason for this rule change (optional)</label>
                    <input
                      id="rule-change-reason"
                      className="input"
                      value={form.change_reason}
                      onChange={(event) => setForm((current) => ({ ...current, change_reason: event.target.value }))}
                      placeholder="Example: Updated after reviewing official state guidance"
                    />
                  </div>
                ) : null}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    className="h-5 w-5 rounded border-slate-300"
                    checked={form.active}
                    onChange={(event) => setForm((current) => ({ ...current, active: event.target.checked }))}
                  />
                  Active
                </label>
                <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    className="h-5 w-5 rounded border-slate-300"
                    checked={form.is_default}
                    onChange={(event) => setForm((current) => ({ ...current, is_default: event.target.checked }))}
                  />
                  Default rule for this state
                </label>
              </div>
              <div className="flex flex-col-reverse gap-2 min-[420px]:flex-row min-[420px]:justify-end">
                <button type="button" className="btn-secondary w-full min-[420px]:w-auto" onClick={() => setRuleOpen(false)} disabled={ruleSaving}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary w-full min-[420px]:w-auto" disabled={ruleSaving}>
                  {ruleSaving ? "Saving…" : editingRule ? "Save Rule Changes" : "Add Rule"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {historyRule ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close rule version history"
            className="absolute inset-0 cursor-default"
            onClick={() => setHistoryRule(null)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Rule version history"
            className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl sm:max-w-2xl sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Rule Version History</h2>
                <p className="mt-0.5 text-sm text-slate-600">
                  {historyRule.state_name} — {historyRule.tag_type_label}
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" aria-label="Close" onClick={() => setHistoryRule(null)}>
                <XIcon className="h-5 w-5" />
              </button>
            </div>
            {historyLoading ? (
              <p className="mt-4 text-sm text-slate-500">Loading versions…</p>
            ) : historyError ? (
              <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {historyError}
              </p>
            ) : versions.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">No versions recorded yet.</p>
            ) : (
              <ul className="mt-4 space-y-3">
                {versions.map((version) => (
                  <li key={version.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900">Version {version.version}</span>
                      <span className="text-xs text-slate-500">{formatDateTime(version.changed_at)}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      Changed by {version.changed_by_name ?? "system"} · {version.change_reason ?? "Rule updated"} ·{" "}
                      {version.active ? "Active" : "Inactive"}
                      {version.is_default ? " · Default" : ""}
                    </p>
                    <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 text-xs min-[420px]:grid-cols-2">
                      <div>
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Validity</dt>
                        <dd className="text-slate-700">{ruleValidityLabel(version)}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Starting event</dt>
                        <dd className="text-slate-700">{ruleStartEventLabel(version.start_event)}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Effective</dt>
                        <dd className="text-slate-700">{formatDate(version.effective_date)}</dd>
                      </div>
                      <div>
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Last verified</dt>
                        <dd className="text-slate-700">{formatDate(version.last_verified_date)}</dd>
                      </div>
                      <div className="min-[420px]:col-span-2">
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Source</dt>
                        <dd className="break-all text-brand-700">{version.source_url}</dd>
                      </div>
                      {version.admin_notes ? (
                        <div className="min-[420px]:col-span-2">
                          <dt className="font-semibold uppercase tracking-wide text-slate-400">Notes</dt>
                          <dd className="whitespace-pre-wrap break-words text-slate-700">{version.admin_notes}</dd>
                        </div>
                      ) : null}
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
