"use client";

import { useState } from "react";
import { INSURANCE_DOCUMENT_TYPES } from "@/lib/constants";

type Stage = { key: string; label: string; active: boolean; sort_order: number; insurance_stage: boolean };
type StateRule = { state_code: string; state_name: string; brand_required: boolean; document_checklist: string[]; notes: string | null; active: boolean };

export function InsuranceConfigConsole({ initialStages, initialRules }: { initialStages: Stage[]; initialRules: StateRule[] }) {
  const [stages, setStages] = useState(initialStages);
  const [rules, setRules] = useState(initialRules);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function saveStage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const body: Record<string, unknown> = {
      action: "stage",
      key: String(form.get("key") ?? ""),
      label: String(form.get("label") ?? ""),
      sort_order: Number(form.get("sort_order") ?? 200),
      active: form.get("active") === "on",
      insurance_stage: form.get("insurance_stage") === "on",
    };
    try {
      const response = await fetch("/api/insurance/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = (await response.json().catch(() => ({}))) as { stage?: Stage; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not save the stage.");
      if (payload.stage) {
        setStages((current) => {
          const exists = current.some((stage) => stage.key === payload.stage?.key);
          const next = exists ? current.map((stage) => (stage.key === payload.stage?.key ? payload.stage as Stage : stage)) : [...current, payload.stage as Stage];
          return next.sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));
        });
      }
      setNotice("Workflow stage saved. Historical records keep their recorded stage values.");
      formElement.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the stage.");
    } finally {
      setBusy(false);
    }
  }

  async function saveRule(event: React.FormEvent<HTMLFormElement>, stateCode: string) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const checklist = form.getAll("document_checklist").map(String);
    const body = {
      action: "state_rule",
      state_code: stateCode,
      brand_required: form.get("brand_required") === "on",
      active: form.get("active") === "on",
      notes: String(form.get("notes") ?? ""),
      document_checklist: checklist,
    };
    try {
      const response = await fetch("/api/insurance/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = (await response.json().catch(() => ({}))) as { state_rule?: StateRule; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not save the state rule.");
      if (payload.state_rule) {
        setRules((current) => current.map((rule) => (rule.state_code === stateCode ? { ...rule, ...payload.state_rule } : rule)));
      }
      setNotice(`${stateCode} configuration saved. Verify these requirements against current state guidance before relying on them.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the state rule.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}
      {notice ? <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</div> : null}

      <div className="card p-4">
        <h2 className="text-sm font-semibold text-slate-900">Insurance Workflow Stages</h2>
        <p className="mt-1 text-xs text-slate-500">Stages are configurable and additive. Deactivating a stage hides it from new selections without rewriting historical records.</p>
        <div className="mt-3 space-y-2 sm:hidden">
          {stages.map((stage) => (
            <article key={stage.key} className="rounded-lg border border-slate-200 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">{stage.label}</span>
                <span className="text-slate-500">{stage.active ? "Active" : "Inactive"}</span>
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-slate-600">{stage.key}</p>
              <p className="mt-1 text-slate-500">Order {stage.sort_order} · Insurance stage: {stage.insurance_stage ? "Yes" : "No"}</p>
            </article>
          ))}
        </div>
        <div className="mt-3 hidden overflow-x-auto sm:block">
          <table className="min-w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-2 py-2">Key</th><th className="px-2 py-2">Label</th><th className="px-2 py-2">Order</th><th className="px-2 py-2">Insurance stage</th><th className="px-2 py-2">Active</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stages.map((stage) => (
                <tr key={stage.key}>
                  <td className="px-2 py-2 font-mono text-[11px] text-slate-600">{stage.key}</td>
                  <td className="px-2 py-2 font-medium text-slate-800">{stage.label}</td>
                  <td className="px-2 py-2 text-slate-500">{stage.sort_order}</td>
                  <td className="px-2 py-2 text-slate-500">{stage.insurance_stage ? "Yes" : "No"}</td>
                  <td className="px-2 py-2 text-slate-500">{stage.active ? "Active" : "Inactive"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form onSubmit={saveStage} className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-5">
          <div><label className="label">Stage key</label><input name="key" className="input" required pattern="[a-z0-9_]+" placeholder="e.g. lien_release_pending" /></div>
          <div><label className="label">Label</label><input name="label" className="input" required maxLength={140} /></div>
          <div><label className="label">Sort order</label><input name="sort_order" type="number" className="input" defaultValue={200} /></div>
          <label className="flex min-h-[44px] items-center gap-2 self-end pb-2 text-xs font-medium text-slate-700 lg:min-h-0"><input type="checkbox" name="active" defaultChecked /> Active</label>
          <label className="flex min-h-[44px] items-center gap-2 self-end pb-2 text-xs font-medium text-slate-700 lg:min-h-0"><input type="checkbox" name="insurance_stage" defaultChecked /> Insurance stage</label>
          <div className="sm:col-span-2 lg:col-span-5"><button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Add or Update Stage"}</button></div>
        </form>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {rules.map((rule) => (
          <form key={rule.state_code} onSubmit={(event) => saveRule(event, rule.state_code)} className="card p-4">
            <h2 className="text-sm font-semibold text-slate-900">{rule.state_name} ({rule.state_code})</h2>
            <p className="mt-1 text-[11px] text-slate-500">Starting configuration only. Verify branding and document requirements with the applicable state before relying on it.</p>
            <div className="mt-3 flex flex-wrap gap-3 text-xs">
              <label className="flex min-h-[44px] items-center gap-2 lg:min-h-0"><input type="checkbox" name="brand_required" defaultChecked={rule.brand_required} /> Brand required</label>
              <label className="flex min-h-[44px] items-center gap-2 lg:min-h-0"><input type="checkbox" name="active" defaultChecked={rule.active} /> Active</label>
            </div>
            <fieldset className="mt-3">
              <legend className="label">Required document checklist</legend>
              <div className="grid grid-cols-1 gap-1.5">
                {INSURANCE_DOCUMENT_TYPES.items.map((docType) => (
                  <label key={docType.value} className="flex min-h-[44px] items-center gap-2 text-xs text-slate-700 lg:min-h-0">
                    <input type="checkbox" name="document_checklist" value={docType.value} defaultChecked={rule.document_checklist.includes(docType.value)} />
                    {docType.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="mt-3">
              <label className="label">State notes</label>
              <textarea name="notes" className="input min-h-[80px]" defaultValue={rule.notes ?? ""} maxLength={2000} />
            </div>
            <button type="submit" className="btn-primary mt-3" disabled={busy}>{busy ? "Saving…" : `Save ${rule.state_code} Rule`}</button>
          </form>
        ))}
      </div>
    </div>
  );
}
