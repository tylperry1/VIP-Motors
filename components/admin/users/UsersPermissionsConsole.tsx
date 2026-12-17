"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatDateTime } from "@/lib/format";
import { PERMISSION_LABELS, PERMISSION_MODULES } from "@/lib/permissions";

type Role = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  is_system: boolean;
  permissions: string[];
  user_count?: number;
  locked?: boolean;
};

type ManagedUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  role_label?: string;
  is_active: boolean;
  created_at: string;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  job_title?: string | null;
  hire_date?: string | null;
  employee_notes?: string | null;
  last_login_at?: string | null;
  invitation_sent_at?: string | null;
  invitation_pending?: boolean;
  all_locations?: boolean;
  locations?: Array<{ id: string; name: string }>;
};

type Activity = {
  id: string;
  actor_name: string | null;
  action_type: string;
  description: string | null;
  previous_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  created_at: string;
};

type LocationOption = { id: string; name: string };

const ACTION_LABEL: Record<string, string> = {
  view: "View",
  create: "Create",
  edit: "Edit",
  delete: "Delete",
  approve: "Approve",
  export: "Export",
  manage: "Manage",
  view_all: "View all",
};

function permissionLabel(key: string): string {
  const [module, action] = key.split(":");
  const mod = PERMISSION_MODULES.find((item) => item.key === module);
  return `${mod?.label ?? module} · ${PERMISSION_LABELS[module]?.[action] ?? ACTION_LABEL[action] ?? action}`;
}

function roleBadgeClass(key: string): string {
  switch (key) {
    case "master_admin":
    case "admin":
      return "bg-brand-50 text-brand-700 ring-brand-200";
    case "manager":
      return "bg-amber-50 text-amber-800 ring-amber-200";
    case "title_processor":
      return "bg-sky-50 text-sky-800 ring-sky-200";
    case "sales_office":
      return "bg-violet-50 text-violet-800 ring-violet-200";
    default:
      return "bg-slate-100 text-slate-600 ring-slate-200";
  }
}

async function api<T>(url: string, options?: RequestInit): Promise<{ ok: boolean; status: number; data: T & { error?: string; fields?: Record<string, string> } }> {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options?.headers ?? {}) },
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string; fields?: Record<string, string> };
  return { ok: response.ok, status: response.status, data };
}

type FormState = {
  id?: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  job_title: string;
  role: string;
  location_ids: string[];
  all_locations: boolean;
  hire_date: string;
  is_active: boolean;
  employee_notes: string;
};

const EMPTY_FORM: FormState = {
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  job_title: "",
  role: "employee",
  location_ids: [],
  all_locations: false,
  hire_date: "",
  is_active: true,
  employee_notes: "",
};

export function UsersPermissionsConsole({
  initialUsers,
  initialRoles,
  locations,
  actorRole,
  actorId,
}: {
  initialUsers: ManagedUser[];
  initialRoles: Role[];
  locations: LocationOption[];
  actorRole: string;
  actorId: string;
}) {
  const isMaster = actorRole === "master_admin";
  const [tab, setTab] = useState<"users" | "roles" | "activity">("users");
  const [users, setUsers] = useState<ManagedUser[]>(initialUsers);
  const [roles, setRoles] = useState<Role[]>(initialRoles);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [activityFor, setActivityFor] = useState<ManagedUser | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [rolePermissions, setRolePermissions] = useState<Set<string>>(new Set());
  const [roleName, setRoleName] = useState("");
  const [roleDescription, setRoleDescription] = useState("");

  const refresh = useCallback(async () => {
    const result = await api<{ users: ManagedUser[]; roles: Role[] }>("/api/admin/users");
    if (result.ok) {
      setUsers(result.data.users ?? []);
      setRoles(result.data.roles ?? []);
    }
  }, []);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return users;
    return users.filter((user) =>
      [user.name, user.email, user.job_title ?? "", user.role_label ?? user.role, ...(user.locations ?? []).map((l) => l.name)]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  }, [users, search]);

  function flash(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 5000);
  }

  function openAdd() {
    setError(null);
    setForm({ ...EMPTY_FORM });
  }

  function openEdit(user: ManagedUser) {
    setError(null);
    setForm({
      id: user.id,
      first_name: user.first_name ?? user.name.split(" ")[0] ?? "",
      last_name: user.last_name ?? user.name.split(" ").slice(1).join(" "),
      email: user.email,
      phone: user.phone ?? "",
      job_title: user.job_title ?? "",
      role: user.role,
      location_ids: (user.locations ?? []).map((l) => l.id),
      all_locations: Boolean(user.all_locations),
      hire_date: user.hire_date ?? "",
      is_active: user.is_active,
      employee_notes: user.employee_notes ?? "",
    });
  }

  async function saveForm(event: React.FormEvent) {
    event.preventDefault();
    if (!form) return;
    setBusy(true);
    setError(null);
    const payload = {
      first_name: form.first_name,
      last_name: form.last_name,
      email: form.email,
      phone: form.phone,
      job_title: form.job_title,
      role: form.role,
      location_ids: form.location_ids,
      all_locations: form.all_locations,
      hire_date: form.hire_date || null,
      is_active: form.is_active,
      employee_notes: form.employee_notes,
    };
    const result = form.id
      ? await api<{ user: ManagedUser }>(`/api/admin/users/${form.id}`, { method: "PATCH", body: JSON.stringify(payload) })
      : await api<{ user: ManagedUser; invitationUrl?: string }>("/api/admin/users", { method: "POST", body: JSON.stringify(payload) });
    setBusy(false);
    if (!result.ok) {
      const fields = result.data.fields ? Object.values(result.data.fields).join(" ") : "";
      setError(`${result.data.error ?? "Unable to save the user."} ${fields}`.trim());
      return;
    }
    const invitationUrl = (result.data as { invitationUrl?: string }).invitationUrl;
    if (!form.id && invitationUrl) {
      const name = `${form.first_name} ${form.last_name}`.trim();
      setLink({ name, url: invitationUrl });
    }
    setForm(null);
    flash(form.id ? "Employee updated." : "Employee added. Share the invitation link so they can set their own password.");
    await refresh();
  }

  async function runAction(user: ManagedUser, action: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    setError(null);
    const result = await api<{ user?: ManagedUser; url?: string }>(`/api/admin/users/${user.id}/actions`, {
      method: "POST",
      body: JSON.stringify({ action, ...extra }),
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.data.error ?? "Unable to complete the action.");
      return;
    }
    if (result.data.url) setLink({ name: user.name, url: result.data.url });
    flash(
      action === "deactivate"
        ? `${user.name} deactivated.`
        : action === "activate"
          ? `${user.name} activated.`
          : action === "resend_invitation"
            ? "Invitation link regenerated."
            : action === "initiate_recovery"
              ? "Password recovery link created."
              : "Done.",
    );
    await refresh();
  }

  async function quickRole(user: ManagedUser, role: string) {
    if (role === user.role) return;
    await runAction(user, "assign_role", { role });
  }

  async function quickLocations(user: ManagedUser, locationIds: string[]) {
    await runAction(user, "assign_locations", { location_ids: locationIds, all_locations: Boolean(user.all_locations) });
  }

  async function openActivity(user: ManagedUser) {
    setActivityFor(user);
    setActivity([]);
    const result = await api<{ activity: Activity[] }>(`/api/admin/activity?userId=${user.id}`);
    if (result.ok) setActivity(result.data.activity ?? []);
  }

  function openRole(role: Role | null) {
    setError(null);
    if (role && role.locked) {
      setError("The Master Administrator role always has full access and cannot be edited.");
      return;
    }
    if (role) {
      setEditingRole(role);
      setRolePermissions(new Set(role.permissions.filter((p) => p !== "*")));
      setRoleName(role.name);
      setRoleDescription(role.description ?? "");
    } else {
      setEditingRole({
        id: "",
        key: "",
        name: "",
        description: "",
        is_system: false,
        permissions: [],
      });
      setRolePermissions(new Set());
      setRoleName("");
      setRoleDescription("");
    }
  }

  function togglePermission(key: string) {
    setRolePermissions((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function saveRole(event: React.FormEvent) {
    event.preventDefault();
    if (!editingRole) return;
    setBusy(true);
    setError(null);
    const permissions = Array.from(rolePermissions);
    const result = editingRole.id
      ? await api<{ role: Role }>(`/api/admin/roles/${editingRole.id}`, {
          method: "PATCH",
          body: JSON.stringify({ name: roleName, description: roleDescription, permissions }),
        })
      : await api<{ role: Role }>("/api/admin/roles", {
          method: "POST",
          body: JSON.stringify({ name: roleName, description: roleDescription, permissions }),
        });
    setBusy(false);
    if (!result.ok) {
      setError(result.data.error ?? "Unable to save the role.");
      return;
    }
    setEditingRole(null);
    flash(editingRole.id ? "Role permissions updated." : "Custom role created.");
    await refresh();
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      flash("Link copied.");
    } catch {
      flash("Select the link and copy it.");
    }
  }

  useEffect(() => {
    if (activityFor && activityFor.id) {
      // Refresh activity when switching back from another tab.
      if (tab !== "users") setActivityFor(null);
    }
  }, [tab, activityFor]);

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap gap-1.5">
        {(
          [
            ["users", "Employees"],
            ["roles", "Roles & Permissions"],
            ["activity", "Activity Log"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={`inline-flex min-h-[44px] items-center rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${
              tab === value
                ? "border-brand-300 bg-brand-50 text-brand-800"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
            aria-pressed={tab === value}
          >
            {label}
          </button>
        ))}
      </div>

      {notice ? (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
          {error}
        </div>
      ) : null}
      {link ? (
        <div className="rounded-xl border border-brand-200 bg-brand-50 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-brand-900">Secure link for {link.name}</p>
              <p className="mt-1 text-xs text-brand-800">Single use, expires in 72 hours for invitations / 1 hour for recovery. The employee sets their own password.</p>
            </div>
            <button type="button" className="text-sm font-semibold text-brand-700" onClick={() => setLink(null)}>
              Close
            </button>
          </div>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input readOnly value={link.url} className="input min-w-0 flex-1 text-xs" onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn-secondary" onClick={() => copyLink(link.url)}>
              Copy link
            </button>
          </div>
        </div>
      ) : null}

      {tab === "users" ? (
        <section className="card overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employees…"
                className="input w-full"
                aria-label="Search employees"
              />
            </div>
            <button type="button" className="btn-primary min-h-[48px] w-full sm:w-auto" onClick={openAdd}>
              Add User
            </button>
          </div>

          {/* Mobile cards */}
          <ul className="divide-y divide-slate-100 md:hidden">
            {filtered.map((user) => (
              <li key={user.id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold text-slate-900">{user.name}</p>
                    <p className="truncate text-xs text-slate-500">{user.email}</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${roleBadgeClass(user.role)}`}>
                    {user.role_label ?? user.role}
                  </span>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-slate-400">Job title</dt>
                  <dd className="text-slate-700">{user.job_title || "—"}</dd>
                  <dt className="text-slate-400">Locations</dt>
                  <dd className="text-slate-700">{user.all_locations ? "All locations" : (user.locations ?? []).map((l) => l.name).join(", ") || "—"}</dd>
                  <dt className="text-slate-400">Status</dt>
                  <dd className={user.is_active ? "font-semibold text-emerald-700" : "font-semibold text-rose-700"}>
                    {user.is_active ? "Active" : "Deactivated"}
                    {user.invitation_pending ? <span className="ml-1 font-normal text-amber-700">· Invite pending</span> : null}
                  </dd>
                  <dt className="text-slate-400">Last login</dt>
                  <dd className="text-slate-700">{user.last_login_at ? formatDateTime(user.last_login_at) : "Never"}</dd>
                  <dt className="text-slate-400">Added</dt>
                  <dd className="text-slate-700">{formatDateTime(user.created_at)}</dd>
                </dl>
                <UserActions
                  user={user}
                  roles={roles}
                  locations={locations}
                  actorRole={actorRole}
                  actorId={actorId}
                  busy={busy}
                  onEdit={() => openEdit(user)}
                  onRole={(role) => quickRole(user, role)}
                  onLocations={(ids) => quickLocations(user, ids)}
                  onAction={(action) => runAction(user, action)}
                  onActivity={() => openActivity(user)}
                />
              </li>
            ))}
          </ul>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Job title</th>
                  <th className="px-4 py-2.5">Locations</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Last login</th>
                  <th className="px-4 py-2.5">Added</th>
                  <th className="px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((user) => (
                  <tr key={user.id} className="align-top">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{user.name}</p>
                      <p className="text-xs text-slate-500">{user.email}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{user.job_title || "—"}</td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {user.all_locations ? "All locations" : (user.locations ?? []).map((l) => l.name).join(", ") || "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${roleBadgeClass(user.role)}`}>
                        {user.role_label ?? user.role}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={user.is_active ? "font-semibold text-emerald-700" : "font-semibold text-rose-700"}>
                        {user.is_active ? "Active" : "Deactivated"}
                      </span>
                      {user.invitation_pending ? <p className="text-[11px] text-amber-700">Invite pending</p> : null}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{user.last_login_at ? formatDateTime(user.last_login_at) : "Never"}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{formatDateTime(user.created_at)}</td>
                    <td className="px-4 py-3">
                      <UserActions
                        user={user}
                        roles={roles}
                        locations={locations}
                        actorRole={actorRole}
                        actorId={actorId}
                        busy={busy}
                        compact
                        onEdit={() => openEdit(user)}
                        onRole={(role) => quickRole(user, role)}
                        onLocations={(ids) => quickLocations(user, ids)}
                        onAction={(action) => runAction(user, action)}
                        onActivity={() => openActivity(user)}
                      />
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-sm text-slate-500">
                      No employees match your search.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {tab === "roles" ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              Permissions are enforced on the server for every request. Employees always keep access to their own time clock, timesheets, weekly summaries, earnings and payments.
            </p>
            {isMaster ? (
              <button type="button" className="btn-primary min-h-[44px]" onClick={() => openRole(null)}>
                New Custom Role
              </button>
            ) : (
              <span className="text-xs font-medium text-slate-500">Only a Master Administrator can change permissions.</span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {roles.map((role) => (
              <article key={role.id} className="card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">{role.name}</h3>
                    {role.description ? <p className="mt-0.5 text-xs text-slate-500">{role.description}</p> : null}
                  </div>
                  <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    {role.user_count ?? 0} {role.user_count === 1 ? "user" : "users"}
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  {role.locked
                    ? "Full platform access. Always has every permission; cannot be reduced."
                    : role.permissions.length === 0
                      ? "Own area only (no extra permissions)."
                      : `${role.permissions.length} permission${role.permissions.length === 1 ? "" : "s"}`}
                </p>
                {!role.locked ? (
                  <>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs font-semibold text-brand-700">View permissions</summary>
                      <ul className="mt-2 flex flex-wrap gap-1">
                        {role.permissions.map((perm) => (
                          <li key={perm} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                            {permissionLabel(perm)}
                          </li>
                        ))}
                      </ul>
                    </details>
                    {isMaster ? (
                      <button type="button" className="btn-secondary mt-3 min-h-[40px] text-sm" onClick={() => openRole(role)}>
                        Edit permissions
                      </button>
                    ) : null}
                  </>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {tab === "activity" ? <ActivityLogPanel users={users} /> : null}

      {/* Add/Edit employee sheet */}
      {form ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={form.id ? "Edit employee" : "Add employee"}>
          <form onSubmit={saveForm} className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:max-w-2xl sm:rounded-2xl sm:p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{form.id ? "Edit Employee" : "Add User"}</h2>
              <button type="button" className="min-h-[40px] px-2 text-sm font-semibold text-slate-500" onClick={() => setForm(null)}>
                Close
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {form.id
                ? "Update employee details, role, locations and account status."
                : "No password is set here. A single-use invitation link is created for the employee to choose their own password."}
            </p>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="u-first">First Name</label>
                <input id="u-first" className="input" required value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="u-last">Last Name</label>
                <input id="u-last" className="input" required value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="u-email">Email</label>
                <input id="u-email" type="email" className="input" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="u-phone">Phone</label>
                <input id="u-phone" type="tel" className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="u-title">Job Title</label>
                <input id="u-title" className="input" value={form.job_title} onChange={(e) => setForm({ ...form, job_title: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="u-role">Role</label>
                <select id="u-role" className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  {roles
                    .filter((role) => (isMaster ? true : role.key !== "master_admin" && role.key !== "admin"))
                    .map((role) => (
                      <option key={role.key} value={role.key}>
                        {role.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="u-hire">Hire Date</label>
                <input id="u-hire" type="date" className="input" value={form.hire_date} onChange={(e) => setForm({ ...form, hire_date: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="u-status">Account Status</label>
                <select id="u-status" className="input" value={form.is_active ? "active" : "inactive"} onChange={(e) => setForm({ ...form, is_active: e.target.value === "active" })}>
                  <option value="active">Active</option>
                  <option value="inactive">Deactivated</option>
                </select>
              </div>
            </div>
            <fieldset className="mt-3">
              <legend className="label">Assigned Dealership Locations</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {locations.map((location) => {
                  const checked = form.location_ids.includes(location.id);
                  return (
                    <label key={location.id} className="flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            location_ids: e.target.checked ? [...form.location_ids, location.id] : form.location_ids.filter((id) => id !== location.id),
                          })
                        }
                      />
                      {location.name}
                    </label>
                  );
                })}
              </div>
              {isMaster ? (
                <label className="mt-2 flex min-h-[44px] items-center gap-2 text-sm font-medium text-slate-700">
                  <input type="checkbox" checked={form.all_locations} onChange={(e) => setForm({ ...form, all_locations: e.target.checked })} />
                  All dealership locations
                </label>
              ) : null}
            </fieldset>
            <div className="mt-3">
              <label className="label" htmlFor="u-notes">Employee Notes</label>
              <textarea id="u-notes" className="input min-h-[80px]" value={form.employee_notes} onChange={(e) => setForm({ ...form, employee_notes: e.target.value })} />
              <p className="mt-1 text-[11px] text-slate-500">Private to authorized administrators. Never shown to other employees.</p>
            </div>
            {error ? <p className="mt-3 text-sm font-medium text-rose-700" role="alert">{error}</p> : null}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary min-h-[48px]" onClick={() => setForm(null)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary min-h-[48px]" disabled={busy}>
                {busy ? "Saving…" : form.id ? "Save Changes" : "Add User"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Role permission editor */}
      {editingRole ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Role permissions">
          <form onSubmit={saveRole} className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:max-w-3xl sm:rounded-2xl sm:p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{editingRole.id ? `Edit ${editingRole.name}` : "New Custom Role"}</h2>
              <button type="button" className="min-h-[40px] px-2 text-sm font-semibold text-slate-500" onClick={() => setEditingRole(null)}>
                Close
              </button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="r-name">Role Name</label>
                <input id="r-name" className="input" required value={roleName} onChange={(e) => setRoleName(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="r-desc">Description</label>
                <input id="r-desc" className="input" value={roleDescription} onChange={(e) => setRoleDescription(e.target.value)} />
              </div>
            </div>
            <div className="mt-4 space-y-3">
              {PERMISSION_MODULES.map((module) => (
                <div key={module.key} className="rounded-lg border border-slate-200 p-3">
                  <p className="text-sm font-semibold text-slate-900">{module.label}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {module.actions.map((action) => {
                      const key = `${module.key}:${action}`;
                      const checked = rolePermissions.has(key);
                      return (
                        <label
                          key={key}
                          className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                            checked ? "border-brand-300 bg-brand-50 text-brand-800" : "border-slate-200 bg-white text-slate-600"
                          }`}
                        >
                          <input type="checkbox" checked={checked} onChange={() => togglePermission(key)} />
                          {PERMISSION_LABELS[module.key]?.[action] ?? ACTION_LABEL[action] ?? action}
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {error ? <p className="mt-3 text-sm font-medium text-rose-700" role="alert">{error}</p> : null}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary min-h-[48px]" onClick={() => setEditingRole(null)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary min-h-[48px]" disabled={busy}>
                {busy ? "Saving…" : "Save Role"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function UserActions({
  user,
  roles,
  locations,
  actorRole,
  actorId,
  busy,
  compact,
  onEdit,
  onRole,
  onLocations,
  onAction,
  onActivity,
}: {
  user: ManagedUser;
  roles: Role[];
  locations: LocationOption[];
  actorRole: string;
  actorId: string;
  busy: boolean;
  compact?: boolean;
  onEdit: () => void;
  onRole: (role: string) => void;
  onLocations: (locationIds: string[]) => void;
  onAction: (action: string) => void;
  onActivity: () => void;
}) {
  const isMaster = actorRole === "master_admin";
  const isSelf = user.id === actorId;
  const isMasterTarget = user.role === "master_admin";
  const protectedTarget = isMasterTarget && (isSelf || !isMaster);
  const [locOpen, setLocOpen] = useState(false);
  const [selectedLocations, setSelectedLocations] = useState<string[]>((user.locations ?? []).map((l) => l.id));
  const buttonClass = compact
    ? "rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
    : "min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

  return (
    <div className={compact ? "flex flex-wrap gap-1.5" : "mt-3 flex flex-wrap gap-2"}>
      <button type="button" className={buttonClass} disabled={busy} onClick={onEdit}>
        Edit
      </button>
      {isSelf ? null : (
        <>
          <select
            aria-label={`Role for ${user.name}`}
            className={compact ? "rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs" : "min-h-[44px] rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"}
            value={user.role}
            disabled={busy || protectedTarget}
            onChange={(e) => onRole(e.target.value)}
          >
            {roles
              .filter((role) => isMaster || (role.key !== "master_admin" && role.key !== "admin"))
              .map((role) => (
                <option key={role.key} value={role.key}>
                  {role.name}
                </option>
              ))}
          </select>
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            onClick={() => {
              setSelectedLocations((user.locations ?? []).map((l) => l.id));
              setLocOpen((open) => !open);
            }}
          >
            Locations
          </button>
          {user.is_active ? (
            <button type="button" className={`${buttonClass} text-rose-700`} disabled={busy || protectedTarget} onClick={() => onAction("deactivate")}>
              Deactivate
            </button>
          ) : (
            <button type="button" className={`${buttonClass} text-emerald-700`} disabled={busy} onClick={() => onAction("activate")}>
              Activate
            </button>
          )}
          {!isMasterTarget ? (
            <>
              <button type="button" className={buttonClass} disabled={busy} onClick={() => onAction("resend_invitation")}>
                Resend Invitation
              </button>
              <button type="button" className={buttonClass} disabled={busy} onClick={() => onAction("initiate_recovery")}>
                Reset Password
              </button>
            </>
          ) : null}
          <button type="button" className={buttonClass} onClick={onActivity}>
            Activity
          </button>
        </>
      )}
      {locOpen ? (
        <div className="basis-full rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p className="text-xs font-semibold text-slate-700">Assigned dealership locations for {user.name}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {locations.map((location) => {
              const checked = selectedLocations.includes(location.id);
              return (
                <label key={location.id} className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setSelectedLocations((prev) => (e.target.checked ? [...prev, location.id] : prev.filter((id) => id !== location.id)))
                    }
                  />
                  {location.name}
                </label>
              );
            })}
          </div>
          {user.all_locations ? <p className="mt-1 text-[11px] text-slate-500">Currently has All Locations access.</p> : null}
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="btn-primary min-h-[40px] text-sm"
              disabled={busy}
              onClick={() => {
                setLocOpen(false);
                onLocations(selectedLocations);
              }}
            >
              Save locations
            </button>
            <button type="button" className="btn-secondary min-h-[40px] text-sm" onClick={() => setLocOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ActivityLogPanel({ users }: { users: ManagedUser[] }) {
  const [selected, setSelected] = useState("");
  const [activity, setActivity] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (userId: string) => {
    setLoading(true);
    const url = userId ? `/api/admin/activity?userId=${userId}` : "/api/admin/activity";
    const result = await api<{ activity: Activity[] }>(url);
    setLoading(false);
    if (result.ok) setActivity(result.data.activity ?? []);
  }, []);

  useEffect(() => {
    void load(selected);
  }, [selected, load]);

  return (
    <section className="card p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">User Activity & Audit Log</h2>
          <p className="text-xs text-slate-500">User creation, role and location changes, permission changes, account status, compensation, timesheet edits, payments and deleted records.</p>
        </div>
        <select className="input w-full sm:w-64" value={selected} onChange={(e) => setSelected(e.target.value)} aria-label="Filter activity by employee">
          <option value="">All employees</option>
          {users.map((user) => (
            <option key={user.id} value={user.id}>
              {user.name}
            </option>
          ))}
        </select>
      </div>
      {loading ? <p className="mt-4 text-sm text-slate-500">Loading…</p> : null}
      {!loading && activity.length === 0 ? <p className="mt-4 text-sm text-slate-500">No activity recorded yet.</p> : null}
      <ul className="mt-3 divide-y divide-slate-100">
        {activity.map((item) => (
          <li key={item.id} className="py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900">{item.description ?? item.action_type}</p>
              <p className="text-[11px] text-slate-500">{formatDateTime(item.created_at)}</p>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {item.action_type} · by {item.actor_name ?? "System"}
            </p>
            {item.previous_value || item.new_value ? (
              <p className="mt-1 break-words text-[11px] text-slate-500">
                {item.previous_value ? `From: ${JSON.stringify(item.previous_value)}` : ""}
                {item.previous_value && item.new_value ? " → " : ""}
                {item.new_value ? `To: ${JSON.stringify(item.new_value)}` : ""}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
