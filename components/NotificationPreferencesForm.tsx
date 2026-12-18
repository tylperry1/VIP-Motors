"use client";

import { useState } from "react";

type Preferences = {
  title_assignments: boolean;
  follow_up_reminders: boolean;
  deadline_reminders: boolean;
  weekly_earnings_summary: boolean;
  announcements: boolean;
};

const ITEMS: Array<{ key: keyof Preferences; label: string; description: string }> = [
  { key: "title_assignments", label: "Title assignments", description: "When a title or insurance total-loss transaction is assigned to you or reassigned." },
  { key: "follow_up_reminders", label: "Follow-up reminders", description: "Follow-up reminders for titles and insurance claims." },
  { key: "deadline_reminders", label: "Deadline reminders", description: "Customer title deadline reminders." },
  { key: "weekly_earnings_summary", label: "Weekly earnings summaries", description: "Your weekly earnings summary." },
  { key: "announcements", label: "Operational announcements", description: "Important administrative announcements and payment notices." },
];

export function NotificationPreferencesForm({ initial }: { initial: Preferences }) {
  const [preferences, setPreferences] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const response = await fetch("/api/account/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preferences),
      });
      const payload = (await response.json().catch(() => ({}))) as { preferences?: Preferences; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not save notification preferences.");
      if (payload.preferences) setPreferences(payload.preferences);
      setNotice("Notification preferences saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save notification preferences.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-3 space-y-3">
      {error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div> : null}
      {notice ? <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</div> : null}
      {ITEMS.map((item) => (
        <label key={item.key} className="flex items-start gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={preferences[item.key]}
            onChange={(event) => setPreferences((current) => ({ ...current, [item.key]: event.target.checked }))}
          />
          <span>
            <span className="block font-medium text-slate-800">{item.label}</span>
            <span className="block text-xs text-slate-500">{item.description}</span>
          </span>
        </label>
      ))}
      <p className="text-xs text-slate-500">Password reset, invitation, password-changed and account-security emails are always sent and cannot be disabled here.</p>
      <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save Notification Preferences"}</button>
    </form>
  );
}
