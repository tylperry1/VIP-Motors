"use client";

import { useState } from "react";
import { AlertIcon, PlusIcon, XIcon } from "./Icons";
import { formatDateTime } from "@/lib/format";
import { USER_ROLES, canManageRole, roleLabel, type UserRole } from "@/lib/roles";
import type { ManagedUser } from "@/lib/users";

const ROLE_BADGE: Record<string, string> = {
  master_admin: "bg-brand-50 text-brand-700 ring-brand-200",
  admin: "bg-brand-50 text-brand-700 ring-brand-200",
  manager: "bg-amber-50 text-amber-800 ring-amber-200",
  title_processor: "bg-sky-50 text-sky-800 ring-sky-200",
  sales_office: "bg-violet-50 text-violet-800 ring-violet-200",
  user: "bg-slate-100 text-slate-600 ring-slate-200",
};

export function UsersManager({
  users,
  currentUserId,
  actorRole,
}: {
  users: ManagedUser[];
  currentUserId: string;
  actorRole: UserRole;
}) {
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("user");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [resetLink, setResetLink] = useState<{ userId: string; userName: string; userEmail: string; url: string; expiresAt: string; notice?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [generatingFor, setGeneratingFor] = useState<string | null>(null);

  async function createUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password, role }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Unable to create the user.");
        return;
      }
      setAddOpen(false);
      setName("");
      setEmail("");
      setPassword("");
      setRole("user");
      window.location.reload();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function generateResetLink(user: ManagedUser) {
    setGeneratingFor(user.id);
    setError(null);
    try {
      const response = await fetch(`/api/users/${user.id}/reset-link`, { method: "POST" });
      const payload = (await response.json().catch(() => ({}))) as { url?: string; expiresAt?: string; error?: string };
      if (!response.ok || !payload.url) {
        setError(payload.error ?? "Unable to generate a reset link.");
        return;
      }
      setResetLink({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        url: payload.url,
        expiresAt: payload.expiresAt ?? new Date(Date.now() + 3600 * 1000).toISOString(),
        notice: resetLink ? "A new password reset link was generated. The previous link has been invalidated." : undefined,
      });
      setCopied(false);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setGeneratingFor(null);
    }
  }

  async function copyLink() {
    if (!resetLink) return;
    try {
      await navigator.clipboard.writeText(resetLink.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="mt-6">
      {error ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {resetLink ? (
        <div className="mb-4 rounded-xl border border-brand-200 bg-white p-4 shadow-sm" data-secure-link-panel="recovery">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-brand-700">PASSWORD RESET LINK</p>
              <dl className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-0.5 text-xs sm:grid-cols-2">
                <div className="flex gap-1.5"><dt className="text-slate-500">Employee:</dt><dd className="truncate font-semibold text-slate-900">{resetLink.userName}</dd></div>
                <div className="flex gap-1.5"><dt className="text-slate-500">Email:</dt><dd className="truncate text-slate-700">{resetLink.userEmail}</dd></div>
                <div className="flex gap-1.5"><dt className="text-slate-500">Status:</dt><dd className="font-semibold text-emerald-700">Active</dd></div>
                <div className="flex gap-1.5"><dt className="text-slate-500">Expires:</dt><dd className="font-medium text-slate-800">{formatDateTime(resetLink.expiresAt)}</dd></div>
              </dl>
              <p className="mt-1.5 text-[11px] text-slate-500">
                For security the link is hidden. It is single-use and validated on the server.
              </p>
            </div>
            <button type="button" className="icon-button shrink-0" onClick={() => setResetLink(null)} aria-label="Dismiss">
              <XIcon className="h-4 w-4" />
            </button>
          </div>
          {resetLink.notice ? (
            <p className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800" role="status">{resetLink.notice}</p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary btn-sm" onClick={copyLink}>
              Copy Reset Link
            </button>
            <button type="button" className="btn-secondary btn-sm" onClick={() => window.open(resetLink.url, "_blank", "noopener,noreferrer")}>
              Open Link
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={generatingFor === resetLink.userId}
              onClick={() => {
                const target = users.find((item) => item.id === resetLink.userId);
                if (target) void generateResetLink(target);
              }}
            >
              {generatingFor === resetLink.userId ? "Generating…" : "Generate New Link"}
            </button>
            {copied ? <span className="text-xs font-semibold text-emerald-700" role="status">Copied to clipboard.</span> : null}
          </div>
        </div>
      ) : null}

      <div className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-semibold text-slate-900">Team Members ({users.length})</h2>
          <button type="button" className="btn-primary w-full self-start sm:w-auto" onClick={() => setAddOpen(true)}>
            <PlusIcon className="h-4 w-4" />
            Add User
          </button>
        </div>

        <div className="overflow-x-auto">
          <div className="space-y-3 p-4 lg:hidden">
            {users.map((user) => (
              <article key={user.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words text-base font-bold text-slate-900">
                      {user.name}
                      {user.id === currentUserId ? <span className="ml-1 text-xs font-normal text-slate-400">(you)</span> : null}
                    </p>
                    <p className="mt-0.5 break-all text-sm text-slate-600">{user.email}</p>
                  </div>
                  <span
                    className={`inline-flex shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${
                      ROLE_BADGE[user.role] ?? ROLE_BADGE.user
                    }`}
                  >
                    {roleLabel(user.role)}
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-500">Created {formatDateTime(user.created_at)}</p>
                {user.id === currentUserId || canManageRole(actorRole, user.role) ? (
                  <button
                    type="button"
                    className="btn-secondary mt-3 w-full"
                    onClick={() => generateResetLink(user)}
                    disabled={generatingFor === user.id}
                  >
                    {generatingFor === user.id ? "Generating…" : "Reset password"}
                  </button>
                ) : (
                  <p className="mt-3 text-xs font-medium text-slate-500">Managed by a Master Admin</p>
                )}
              </article>
            ))}
          </div>
          <table className="hidden w-full min-w-[720px] text-left text-sm lg:table">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-5 py-3 font-semibold">Name</th>
                <th className="px-5 py-3 font-semibold">Email</th>
                <th className="px-5 py-3 font-semibold">Role</th>
                <th className="hidden px-5 py-3 font-semibold sm:table-cell">Created</th>
                <th className="px-5 py-3 text-right font-semibold">Password</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((user) => (
                <tr key={user.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5 font-medium text-slate-800">
                    {user.name}
                    {user.id === currentUserId ? <span className="ml-2 text-xs text-slate-400">(you)</span> : null}
                  </td>
                  <td className="px-5 py-3.5 text-slate-600">{user.email}</td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${
                        ROLE_BADGE[user.role] ?? ROLE_BADGE.user
                      }`}
                    >
                      {roleLabel(user.role)}
                    </span>
                  </td>
                  <td className="hidden px-5 py-3.5 text-slate-600 sm:table-cell">{formatDateTime(user.created_at)}</td>
                  <td className="px-5 py-3.5 text-right">
                    {user.id === currentUserId || canManageRole(actorRole, user.role) ? (
                      <button
                        type="button"
                        className="btn-tertiary btn-sm"
                        onClick={() => generateResetLink(user)}
                        disabled={generatingFor === user.id}
                      >
                        {generatingFor === user.id ? "Generating…" : "Reset password"}
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400">Master Admin only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {addOpen ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center px-4 py-6">
          <button
            type="button"
            aria-label="Close"
            className="absolute inset-0 bg-slate-900/50"
            onClick={() => (!saving ? setAddOpen(false) : undefined)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-user-title"
            className="relative max-h-[calc(100dvh-3rem)] w-full max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between">
              <div>
                <h2 id="add-user-title" className="text-lg font-semibold text-slate-900">
                  Add User
                </h2>
                <p className="mt-1 text-sm text-slate-500">Create a staff account with a temporary password.</p>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setAddOpen(false)}
                aria-label="Close"
                disabled={saving}
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={createUser} className="mt-5 space-y-4" noValidate>
              <div>
                <label htmlFor="new-name" className="label">
                  Full name
                </label>
                <input
                  id="new-name"
                  className="input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                />
              </div>
              <div>
                <label htmlFor="new-email" className="label">
                  Email
                </label>
                <input
                  id="new-email"
                  type="email"
                  className="input"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </div>
              <div>
                <label htmlFor="new-password" className="label">
                  Temporary password
                </label>
                <input
                  id="new-password"
                  type="text"
                  className="input"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="At least 10 characters, letter and number"
                  required
                />
              </div>
              <div>
                <label htmlFor="new-role" className="label">
                  Role
                </label>
                <select
                  id="new-role"
                  className="input"
                  value={role}
                  onChange={(event) => setRole(event.target.value as UserRole)}
                >
                  {USER_ROLES.filter(
                    (entry) => entry.value !== "master_admin" && canManageRole(actorRole, entry.value),
                  ).map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-slate-500">
                  {USER_ROLES.find((entry) => entry.value === role)?.description}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 pt-2 sm:flex sm:justify-end sm:gap-3">
                <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => setAddOpen(false)} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
                  {saving ? "Creating…" : "Create User"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
