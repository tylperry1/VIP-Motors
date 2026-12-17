"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertIcon, CheckCircleIcon, SearchIcon, XIcon } from "@/components/Icons";
import { formatDateTime } from "@/lib/format";
import { roleLabel, USER_ROLES } from "@/lib/roles";

type PolicyFlag = "require_master_admin" | "require_admin" | "require_manager" | "require_user";

type Settings = {
  enforce_platform: boolean;
  require_master_admin: boolean;
  require_admin: boolean;
  require_manager: boolean;
  require_user: boolean;
  grace_period_days: number;
  enforcement_started_at: string;
  updated_at: string;
};

type SecurityUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  twoFactorEnabled: boolean;
  enrolledAt: string | null;
  remainingRecoveryCodes: number;
  requiredByPolicy: boolean;
  overdue: boolean;
  createdAt: string;
};

type AuditEvent = {
  id: string;
  event_type: string;
  actor_email: string | null;
  target_email: string | null;
  details: Record<string, unknown>;
  ip: string | null;
  created_at: string;
};

type FailedAttempt = {
  id: string;
  email: string | null;
  outcome: string;
  stage: string;
  reason: string | null;
  ip: string | null;
  created_at: string;
};

type Overview = {
  settings: Settings;
  graceDeadline: string;
  users: SecurityUser[];
  counts: {
    totalUsers: number;
    activeUsers: number;
    enrolled: number;
    requiredNotEnrolled: number;
    failures24h: number;
    failures7d: number;
  };
  audit: AuditEvent[];
  failedAttempts: FailedAttempt[];
};

const ROLE_FLAGS: { role: string; flag: PolicyFlag; hint: string }[] = [
  {
    role: "master_admin",
    flag: "require_master_admin",
    hint: "Strongest enforcement. Cannot be switched off until the Master Admin is enrolled.",
  },
  { role: "admin", flag: "require_admin", hint: "Administrators manage users, resources and dealership settings." },
  { role: "manager", flag: "require_manager", hint: "Dealership managers run title work and review team records." },
  { role: "user", flag: "require_user", hint: "Staff who work vehicles, documents and checklists." },
];

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: "warn" | "ok" }) {
  const color = tone === "warn" ? "text-amber-700" : tone === "ok" ? "text-emerald-700" : "text-slate-900";
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className={`mt-1 text-xl font-bold ${color}`}>{value}</p>
    </div>
  );
}

export function SecurityConsole({
  currentUserId,
  currentUserTwoFactorEnabled,
}: {
  currentUserId: string;
  currentUserTwoFactorEnabled: boolean;
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<{ mode: "reset" | "revoke"; user: SecurityUser } | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/security/overview", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Security data could not be loaded.");
      setData(body as Overview);
      setDraft((body as Overview).settings);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Security data could not be loaded.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    const term = search.trim().toLowerCase();
    if (!term) return data.users;
    return data.users.filter(
      (user) =>
        user.name.toLowerCase().includes(term) ||
        user.email.toLowerCase().includes(term) ||
        user.role.toLowerCase().includes(term),
    );
  }, [data, search]);

  async function savePolicy() {
    if (!draft) return;
    setSaving(true);
    setSaved(null);
    setError(null);
    try {
      const response = await fetch("/api/admin/security/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enforce_platform: draft.enforce_platform,
          require_master_admin: draft.require_master_admin,
          require_admin: draft.require_admin,
          require_manager: draft.require_manager,
          require_user: draft.require_user,
          grace_period_days: draft.grace_period_days,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Unable to save the policy.");
      setSaved("Policy saved. The change is recorded in the audit trail.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save the policy.");
    } finally {
      setSaving(false);
    }
  }

  if (!data && !error) {
    return <p className="mt-6 text-sm text-slate-500">Loading security settings…</p>;
  }

  const settings = draft ?? data?.settings;
  const masterAdminBlocked = Boolean(settings && !settings.require_master_admin && !currentUserTwoFactorEnabled);

  return (
    <div className="mt-6 space-y-6">
      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {data ? (
        <>
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Registered users" value={data.counts.totalUsers} />
            <Stat label="Enrolled in 2FA" value={data.counts.enrolled} tone="ok" />
            <Stat label="Required, not enrolled" value={data.counts.requiredNotEnrolled} tone="warn" />
            <Stat label="Failed sign-ins (24h)" value={data.counts.failures24h} />
          </section>

          <section className="card">
            <div className="border-b border-slate-200 px-5 py-4">
              <h2 className="text-base font-semibold text-slate-900">Two-Factor Policy</h2>
              <p className="mt-1 text-sm text-slate-500">
                Enforcement applies only while the platform-wide switch is on. Changing the grace period keeps the
                original start date.
              </p>
            </div>

            <div className="space-y-4 px-5 py-5">
              <label className="flex items-start justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                <span>
                  <span className="block text-sm font-semibold text-slate-900">Platform-wide enforcement</span>
                  <span className="mt-0.5 block text-xs text-slate-500">
                    When off, two-factor stays available but is never required.
                  </span>
                </span>
                <input
                  type="checkbox"
                  className="mt-1 h-5 w-5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  checked={settings?.enforce_platform ?? false}
                  onChange={(event) =>
                    setDraft((current) => (current ? { ...current, enforce_platform: event.target.checked } : current))
                  }
                />
              </label>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <div className="divide-y divide-slate-100 lg:hidden">
                  {ROLE_FLAGS.map(({ role, flag, hint }) => (
                    <label key={flag} className="flex min-h-[44px] items-start justify-between gap-3 px-4 py-3">
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-slate-900">{roleLabel(role)}</span>
                        <span className="mt-0.5 block text-xs text-slate-500">{hint}</span>
                      </span>
                      <input
                        type="checkbox"
                        aria-label={`Require two-factor for ${roleLabel(role)}`}
                        className="mt-1 h-5 w-5 shrink-0 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                        checked={Boolean(settings?.[flag])}
                        onChange={(event) =>
                          setDraft((current) => (current ? { ...current, [flag]: event.target.checked } : current))
                        }
                      />
                    </label>
                  ))}
                </div>
                <table className="hidden w-full min-w-[460px] table-fixed border-collapse text-left text-sm lg:table">
                  <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="w-[45%] px-4 py-2.5 font-semibold">Role</th>
                      <th className="px-4 py-2.5 font-semibold">Require 2FA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ROLE_FLAGS.map(({ role, flag, hint }) => (
                      <tr key={flag}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{roleLabel(role)}</p>
                          <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Require two-factor for ${roleLabel(role)}`}
                            className="h-5 w-5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                            checked={Boolean(settings?.[flag])}
                            onChange={(event) =>
                              setDraft((current) => (current ? { ...current, [flag]: event.target.checked } : current))
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <label htmlFor="grace" className="mb-2 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Enrollment grace period (days)
                  </label>
                  <input
                    id="grace"
                    type="number"
                    min={0}
                    max={365}
                    className="input max-w-[10rem]"
                    value={settings?.grace_period_days ?? 14}
                    onChange={(event) =>
                      setDraft((current) =>
                        current ? { ...current, grace_period_days: Number(event.target.value) } : current,
                      )
                    }
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    Enforcement deadline: {data.graceDeadline ? formatDateTime(data.graceDeadline) : "—"}
                  </p>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  {saved ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600">
                      <CheckCircleIcon className="h-4 w-4" />
                      {saved}
                    </span>
                  ) : null}
                  <button type="button" className="btn-primary w-full px-4 py-2 text-sm sm:w-auto" onClick={savePolicy} disabled={saving}>
                    {saving ? "Saving…" : "Save policy"}
                  </button>
                </div>
              </div>

              {masterAdminBlocked ? (
                <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-4 py-3 text-xs text-amber-800 ring-1 ring-inset ring-amber-200">
                  <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  You are not enrolled in two-factor, so the Master Admin requirement cannot be removed. Enrol first from
                  Account Security.
                </p>
              ) : null}
              {!currentUserTwoFactorEnabled ? (
                <p className="text-xs text-slate-500">
                  Your own account is not enrolled yet.{" "}
                  <a href="/account/security" className="font-semibold text-brand-700 hover:underline">
                    Set up two-factor
                  </a>
                  .
                </p>
              ) : null}
            </div>
          </section>

          <section className="card overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Enrollment status</h2>
                <p className="mt-1 text-sm text-slate-500">
                  {data.counts.enrolled} of {data.counts.totalUsers} users enrolled ·{" "}
                  {data.counts.requiredNotEnrolled} still required
                </p>
              </div>
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  className="input w-full pl-9 sm:w-64"
                  placeholder="Search name, email or role"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <div className="space-y-3 p-4 lg:hidden">
                {filteredUsers.map((user) => {
                  const self = user.id === currentUserId;
                  return (
                    <article
                      key={user.id}
                      className={`rounded-xl border border-slate-200 bg-white p-4 ${user.overdue ? "bg-amber-50/60" : ""}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="break-words text-base font-bold text-slate-900">
                            {user.name}
                            {self ? <span className="ml-1 text-xs font-normal text-slate-400">(you)</span> : null}
                          </p>
                          <p className="mt-0.5 break-all text-xs text-slate-500">{user.email}</p>
                        </div>
                        <span
                          className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
                            user.twoFactorEnabled
                              ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                              : "bg-slate-100 text-slate-600 ring-slate-200"
                          }`}
                        >
                          {user.twoFactorEnabled ? "Enrolled" : "Not enrolled"}
                        </span>
                      </div>
                      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                        <div>
                          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Role</dt>
                          <dd className="mt-0.5 text-slate-700">{roleLabel(user.role)}</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Policy</dt>
                          <dd className="mt-0.5 text-slate-700">{user.requiredByPolicy ? "Required" : "Optional"}</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Recovery codes</dt>
                          <dd className="mt-0.5 text-slate-700">{user.remainingRecoveryCodes}</dd>
                        </div>
                        {user.overdue ? (
                          <div>
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Status</dt>
                            <dd className="mt-0.5">
                              <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                Overdue
                              </span>
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                      <div className="mt-3">
                        {self ? (
                          <a href="/account/security" className="btn-secondary w-full">
                            Manage my 2FA
                          </a>
                        ) : (
                          <div className="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                            <button
                              type="button"
                              className="btn-secondary w-full"
                              onClick={() => setDialog({ mode: "reset", user })}
                            >
                              Reset 2FA
                            </button>
                            <button
                              type="button"
                              className="btn-secondary w-full"
                              onClick={() => setDialog({ mode: "revoke", user })}
                              disabled={user.remainingRecoveryCodes === 0}
                            >
                              Revoke codes
                            </button>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
                {filteredUsers.length === 0 ? (
                  <p className="py-4 text-center text-sm text-slate-500">No users match that search.</p>
                ) : null}
              </div>
              <table className="hidden w-full min-w-[840px] table-fixed border-collapse text-left text-sm lg:table">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="w-[28%] px-5 py-2.5 font-semibold">User</th>
                    <th className="w-[14%] px-3 py-2.5 font-semibold">Role</th>
                    <th className="w-[14%] px-3 py-2.5 font-semibold">2FA</th>
                    <th className="w-[12%] px-3 py-2.5 font-semibold">Codes</th>
                    <th className="w-[14%] px-3 py-2.5 font-semibold">Policy</th>
                    <th className="px-3 py-2.5 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((user) => {
                    const self = user.id === currentUserId;
                    return (
                      <tr key={user.id} className={user.overdue ? "bg-amber-50/60" : undefined}>
                        <td className="px-5 py-3">
                          <p className="truncate font-medium text-slate-900">
                            {user.name}
                            {self ? <span className="ml-1 text-[11px] text-slate-400">(you)</span> : null}
                          </p>
                          <p className="truncate text-xs text-slate-500">{user.email}</p>
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600">{roleLabel(user.role)}</td>
                        <td className="px-3 py-3">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
                              user.twoFactorEnabled
                                ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                                : "bg-slate-100 text-slate-600 ring-slate-200"
                            }`}
                          >
                            {user.twoFactorEnabled ? "Enrolled" : "Not enrolled"}
                          </span>
                          {user.overdue ? (
                            <span className="ml-1 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              Overdue
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600">{user.remainingRecoveryCodes}</td>
                        <td className="px-3 py-3 text-xs text-slate-600">{user.requiredByPolicy ? "Required" : "Optional"}</td>
                        <td className="px-3 py-3">
                          {self ? (
                            <a href="/account/security" className="text-xs font-semibold text-brand-700 hover:underline">
                              Manage my 2FA
                            </a>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                className="btn-secondary px-2.5 py-1 text-[11px]"
                                onClick={() => setDialog({ mode: "reset", user })}
                              >
                                Reset 2FA
                              </button>
                              <button
                                type="button"
                                className="btn-secondary px-2.5 py-1 text-[11px]"
                                onClick={() => setDialog({ mode: "revoke", user })}
                                disabled={user.remainingRecoveryCodes === 0}
                              >
                                Revoke codes
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-sm text-slate-500">
                        No users match that search.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="card overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-4">
                <h2 className="text-base font-semibold text-slate-900">Recent security events</h2>
                <p className="mt-1 text-sm text-slate-500">Append-only audit trail, newest first.</p>
              </div>
              <ul className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto">
                {data.audit.map((event) => (
                  <li key={event.id} className="px-5 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-xs font-semibold text-slate-800">{event.event_type}</p>
                      <p className="shrink-0 text-[11px] text-slate-400">{formatDateTime(event.created_at)}</p>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {event.actor_email ?? "system"}
                      {event.target_email ? ` → ${event.target_email}` : ""}
                      {event.ip ? ` · ${event.ip}` : ""}
                    </p>
                  </li>
                ))}
                {data.audit.length === 0 ? (
                  <li className="px-5 py-8 text-center text-sm text-slate-500">No security events recorded yet.</li>
                ) : null}
              </ul>
            </section>

            <section className="card overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-4">
                <h2 className="text-base font-semibold text-slate-900">Failed authentication</h2>
                <p className="mt-1 text-sm text-slate-500">
                  {data.counts.failures24h} in the last 24 hours · {data.counts.failures7d} in the last 7 days
                </p>
              </div>
              <ul className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto">
                {data.failedAttempts.map((attempt) => (
                  <li key={attempt.id} className="flex items-start justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-slate-800">{attempt.email ?? "unknown"}</p>
                      <p className="text-[11px] text-slate-500">
                        {attempt.stage} · {attempt.reason ?? attempt.outcome}
                        {attempt.ip ? ` · ${attempt.ip}` : ""}
                      </p>
                    </div>
                    <p className="shrink-0 text-[11px] text-slate-400">{formatDateTime(attempt.created_at)}</p>
                  </li>
                ))}
                {data.failedAttempts.length === 0 ? (
                  <li className="px-5 py-8 text-center text-sm text-slate-500">
                    No failed sign-in attempts recorded.
                  </li>
                ) : null}
              </ul>
            </section>
          </div>
        </>
      ) : null}

      {dialog ? (
        <ReauthDialog
          mode={dialog.mode}
          user={dialog.user}
          onClose={() => setDialog(null)}
          onDone={async (message) => {
            setDialog(null);
            setSaved(message);
            await load();
          }}
        />
      ) : null}
    </div>
  );
}

function ReauthDialog({
  mode,
  user,
  onClose,
  onDone,
}: {
  mode: "reset" | "revoke";
  user: SecurityUser;
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = { password, reason };
      if (useRecovery) payload.recoveryCode = code;
      else payload.code = code;

      const url =
        mode === "reset"
          ? `/api/admin/security/users/${user.id}/reset`
          : `/api/admin/security/users/${user.id}/recovery-codes`;
      const response = await fetch(url, {
        method: mode === "reset" ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "The action could not be completed.");

      await onDone(
        mode === "reset"
          ? `Two-factor enrolment reset for ${user.email}.`
          : `Recovery codes revoked for ${user.email}.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The action could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reauth-title"
        className="w-full max-w-lg rounded-xl bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="reauth-title" className="text-base font-semibold text-slate-900">
              {mode === "reset" ? "Reset two-factor enrolment" : "Revoke recovery codes"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {user.name} · {user.email}
            </p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4 px-5 py-5">
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-200">
            {mode === "reset"
              ? "This removes the user's authenticator and recovery codes. They must enrol again."
              : "This invalidates every unused recovery code for the user. Their authenticator keeps working."}
          </p>

          {error ? (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 ring-1 ring-inset ring-red-200">
              {error}
            </p>
          ) : null}

          <div>
            <label htmlFor="reauth-password" className="mb-2 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Your password
            </label>
            <input
              id="reauth-password"
              type="password"
              autoComplete="current-password"
              className="input"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <label htmlFor="reauth-code" className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                {useRecovery ? "Your recovery code" : "Your authenticator code"}
              </label>
              <button
                type="button"
                className="inline-flex min-h-[44px] items-center text-[11px] font-semibold text-brand-700 hover:underline"
                onClick={() => {
                  setUseRecovery((value) => !value);
                  setCode("");
                }}
              >
                {useRecovery ? "Use authenticator code" : "Use a recovery code"}
              </button>
            </div>
            <input
              id="reauth-code"
              inputMode={useRecovery ? "text" : "numeric"}
              autoComplete="one-time-code"
              className="input font-mono tracking-widest"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder={useRecovery ? "XXXXX-XXXXX" : "000000"}
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Required when your own account has two-factor enabled.
            </p>
          </div>

          <div>
            <label htmlFor="reauth-reason" className="mb-2 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Reason (recorded in the audit log)
            </label>
            <input
              id="reauth-reason"
              className="input"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Lost phone, compromised codes…"
              required
              minLength={5}
            />
          </div>

          <div className="grid grid-cols-1 gap-2 pt-1 sm:flex sm:justify-end">
            <button type="button" className="btn-secondary w-full px-4 py-2 text-sm sm:w-auto" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary w-full px-4 py-2 text-sm sm:w-auto" disabled={busy}>
              {busy ? "Working…" : mode === "reset" ? "Reset enrolment" : "Revoke codes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
