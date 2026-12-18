"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function TitleAgingSettingsForm({
  initial,
  canEdit,
}: {
  initial: { warning_days: number; alert_days: number; overdue_days: number };
  canEdit: boolean;
}) {
  const router = useRouter();
  const [warning, setWarning] = useState(String(initial.warning_days));
  const [alert, setAlert] = useState(String(initial.alert_days));
  const [overdue, setOverdue] = useState(String(initial.overdue_days));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (!canEdit) {
    return (
      <p className="text-[11px] text-slate-500">
        Internal aging thresholds: watch {initial.warning_days} days · alert {initial.alert_days} days · overdue {initial.overdue_days} days.
        These are internal targets, not legal deadlines.
      </p>
    );
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch("/api/title-operations/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ warning_days: Number(warning), alert_days: Number(alert), overdue_days: Number(overdue) }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setMessage(data.error || "Unable to save thresholds.");
        return;
      }
      setMessage("Aging thresholds saved.");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end sm:gap-2">
      <div className="min-w-0">
        <label htmlFor="aging-warning" className="label">Watch (days)</label>
        <input id="aging-warning" type="number" inputMode="numeric" min={1} max={365} className="input w-full sm:w-24" value={warning} onChange={(event) => setWarning(event.target.value)} />
      </div>
      <div className="min-w-0">
        <label htmlFor="aging-alert" className="label">Alert (days)</label>
        <input id="aging-alert" type="number" inputMode="numeric" min={1} max={365} className="input w-full sm:w-24" value={alert} onChange={(event) => setAlert(event.target.value)} />
      </div>
      <div className="min-w-0">
        <label htmlFor="aging-overdue" className="label">Overdue (days)</label>
        <input id="aging-overdue" type="number" inputMode="numeric" min={1} max={730} className="input w-full sm:w-24" value={overdue} onChange={(event) => setOverdue(event.target.value)} />
      </div>
      <button type="submit" className="btn-secondary col-span-2 w-full sm:col-auto sm:w-auto" disabled={saving}>{saving ? "Saving…" : "Save thresholds"}</button>
      {message ? <span role="status" aria-live="polite" className="col-span-2 text-[11px] text-slate-600 sm:col-auto">{message}</span> : null}
    </form>
  );
}
