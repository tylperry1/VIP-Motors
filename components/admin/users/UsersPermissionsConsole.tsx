"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatDate, formatDateTime } from "@/lib/format";
import { PERMISSION_LABELS, PERMISSION_MODULES } from "@/lib/permissions";
import { canManageRole } from "@/lib/roles";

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

type AccountStatus = "active" | "invitation_pending" | "invitation_expired" | "deactivated";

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
  invitation_created_at?: string | null;
  invitation_expires_at?: string | null;
  invitation_accepted_at?: string | null;
  activated_at?: string | null;
  account_status?: AccountStatus;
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

type EmailDelivery = { ok: boolean; status: string; error?: string | null } | null;

type LinkState = {
  kind: "invitation" | "recovery";
  user: ManagedUser;
  url: string;
  expiresAt: string;
  notice?: string | null;
};

type ConfirmState = {
  title: string;
  message: string;
  confirmLabel: string;
  tone?: "danger" | "primary";
  onConfirm: () => void | Promise<void>;
};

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

const STATUS_META: Record<AccountStatus, { label: string; className: string }> = {
  active: { label: "Active", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  invitation_pending: { label: "Invitation Pending", className: "bg-amber-50 text-amber-800 ring-amber-200" },
  invitation_expired: { label: "Invitation Expired", className: "bg-rose-50 text-rose-700 ring-rose-200" },
  deactivated: { label: "Deactivated", className: "bg-slate-100 text-slate-600 ring-slate-200" },
};

function accountStatus(user: ManagedUser): AccountStatus {
  if (user.account_status) return user.account_status;
  if (!user.is_active) return "deactivated";
  if (user.invitation_pending) return "invitation_pending";
  return "active";
}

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

function StatusBadge({ status }: { status: AccountStatus }) {
  const meta = STATUS_META[status];
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${meta.className}`}>
      {meta.label}
    </span>
  );
}

function RoleBadge({ role, label }: { role: string; label?: string }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${roleBadgeClass(role)}`}>
      {label ?? role}
    </span>
  );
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
  role: "user",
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
  const [statusFilter, setStatusFilter] = useState<"all" | AccountStatus>("all");
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [activityFor, setActivityFor] = useState<ManagedUser | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [link, setLink] = useState<LinkState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [roleDialog, setRoleDialog] = useState<{ user: ManagedUser; role: string } | null>(null);
  const [locationsDialog, setLocationsDialog] = useState<{ user: ManagedUser; locationIds: string[]; allLocations: boolean } | null>(null);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [rolePermissions, setRolePermissions] = useState<Set<string>>(new Set());
  const [roleName, setRoleName] = useState("");
  const [roleDescription, setRoleDescription] = useState("");
  // Links live only in this tab's memory so a token is never rendered or persisted in the UI.
  const inviteCache = useRef<Record<string, { url: string; expiresAt: string }>>({});

  const refresh = useCallback(async () => {
    const result = await api<{ users: ManagedUser[]; roles: Role[] }>("/api/admin/users");
    if (result.ok) {
      setUsers(result.data.users ?? []);
      setRoles(result.data.roles ?? []);
    }
  }, []);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return users.filter((user) => {
      if (statusFilter !== "all" && accountStatus(user) !== statusFilter) return false;
      if (!term) return true;
      return [user.name, user.email, user.job_title ?? "", user.role_label ?? user.role, ...(user.locations ?? []).map((l) => l.name)]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [users, search, statusFilter]);

  function flash(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 6000);
  }

  function openAdd() {
    setError(null);
    const defaultRole = roles.find((role) => role.key === "user")?.key ?? roles[0]?.key ?? "user";
    setForm({ ...EMPTY_FORM, role: defaultRole });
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
      : await api<{ user: ManagedUser; invitationUrl?: string; invitationExpiresAt?: string; emailDelivery?: EmailDelivery }>("/api/admin/users", { method: "POST", body: JSON.stringify(payload) });
    setBusy(false);
    if (!result.ok) {
      const fields = result.data.fields ? Object.values(result.data.fields).join(" ") : "";
      setError(`${result.data.error ?? "Unable to save the user."} ${fields}`.trim());
      return;
    }
    const createdInvitation = result.data as {
      user: ManagedUser;
      invitationUrl?: string;
      invitationExpiresAt?: string;
      emailDelivery?: EmailDelivery;
    };
    if (!form.id && createdInvitation.invitationUrl) {
      const created = createdInvitation.user;
      const expiresAt = createdInvitation.invitationExpiresAt ?? new Date(Date.now() + 72 * 3600 * 1000).toISOString();
      const delivered = Boolean(createdInvitation.emailDelivery?.ok);
      inviteCache.current[created.id] = {
        url: createdInvitation.invitationUrl,
        expiresAt,
      };
      setLink({
        kind: "invitation",
        user: created,
        url: createdInvitation.invitationUrl,
        expiresAt,
        notice: delivered
          ? `Invitation email sent to ${created.email}. The raw link is hidden for security — copy or open it directly if needed.`
          : "Invitation created, but the email could not be delivered. Copy or open the secure link and share it with the employee directly.",
      });
      flash(delivered ? "Employee added and invitation email sent." : "Employee added. Email delivery failed; share the secure link manually.");
    } else {
      flash("Employee updated.");
    }
    setForm(null);
    await refresh();
  }

  async function runAction(user: ManagedUser, action: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    setError(null);
    const result = await api<{ user?: ManagedUser; url?: string; expiresAt?: string; ok?: boolean; emailDelivery?: EmailDelivery }>(`/api/admin/users/${user.id}/actions`, {
      method: "POST",
      body: JSON.stringify({ action, ...extra }),
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.data.error ?? "Unable to complete the action.");
      return false;
    }
    if (action === "resend_invitation" && result.data.url) {
      const expiresAt = result.data.expiresAt ?? new Date(Date.now() + 72 * 3600 * 1000).toISOString();
      inviteCache.current[user.id] = { url: result.data.url, expiresAt };
      const delivered = Boolean(result.data.emailDelivery?.ok);
      setLink({
        kind: "invitation",
        user,
        url: result.data.url,
        expiresAt,
        notice: delivered
          ? "A new invitation email was sent. The previous link has been invalidated."
          : "A new invitation link was generated, but the email could not be delivered. The previous link has been invalidated. Share the secure link directly.",
      });
      flash(delivered ? "Invitation email sent. The previous link is now invalid." : "Invitation link regenerated. Email delivery failed; share the link manually.");
    } else if (action === "initiate_recovery" && result.data.url) {
      const expiresAt = result.data.expiresAt ?? new Date(Date.now() + 3600 * 1000).toISOString();
      const delivered = Boolean(result.data.emailDelivery?.ok);
      setLink({
        kind: "recovery",
        user,
        url: result.data.url,
        expiresAt,
        notice: delivered
          ? "A new password reset email was sent. The previous link has been invalidated."
          : "A new password reset link was generated, but the email could not be delivered. The previous link has been invalidated. Share the secure link directly.",
      });
      flash(delivered ? "Password reset email sent. The previous link is now invalid." : "Password reset link generated. Email delivery failed; share the link manually.");
    } else if (action === "revoke_invitation") {
      delete inviteCache.current[user.id];
      setLink(null);
      flash(`Invitation link revoked for ${user.name}.`);
    } else if (action === "deactivate") {
      flash(`${user.name} deactivated. Active sessions were ended.`);
    } else if (action === "activate") {
      flash(`${user.name} reactivated.`);
    } else if (action === "assign_role") {
      flash(`Role updated for ${user.name}.`);
    } else if (action === "assign_locations") {
      flash(`Locations updated for ${user.name}.`);
    } else {
      flash("Done.");
    }
    await refresh();
    return true;
  }

  async function copyUrl(url: string): Promise<boolean> {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      setError("Could not copy automatically. Use Open Link, or copy it manually from the link action.");
      return false;
    }
  }

  async function copyInvitationFromMenu(user: ManagedUser) {
    const cached = inviteCache.current[user.id];
    if (cached && new Date(cached.expiresAt).getTime() > Date.now()) {
      const ok = await copyUrl(cached.url);
      if (ok) {
        setLink({ kind: "invitation", user, url: cached.url, expiresAt: cached.expiresAt });
        flash("Invitation link copied to clipboard.");
      }
      return;
    }
    setBusy(true);
    setError(null);
    const result = await api<{ url?: string; expiresAt?: string; emailDelivery?: EmailDelivery }>(`/api/admin/users/${user.id}/actions`, {
      method: "POST",
      body: JSON.stringify({ action: "resend_invitation" }),
    });
    setBusy(false);
    if (!result.ok || !result.data.url) {
      setError(result.data.error ?? "Unable to generate an invitation link.");
      return;
    }
    const expiresAt = result.data.expiresAt ?? new Date(Date.now() + 72 * 3600 * 1000).toISOString();
    const url = result.data.url;
    const delivered = Boolean(result.data.emailDelivery?.ok);
    inviteCache.current[user.id] = { url, expiresAt };
    setLink({
      kind: "invitation",
      user,
      url,
      expiresAt,
      notice: delivered
        ? "A fresh invitation email was sent and the link was copied. Any previous link has been invalidated."
        : "A fresh invitation link was generated to copy, but the email could not be delivered. Any previous link has been invalidated.",
    });
    const ok = await copyUrl(url);
    if (ok) flash(delivered ? "Invitation email sent and link copied. The previous link is now invalid." : "Invitation link generated and copied. Email delivery failed; share the link manually.");
    else flash(delivered ? "Invitation email sent. Use Open Link or try copying again." : "Invitation link generated. Email delivery failed; use Open Link or try copying again.");
    await refresh();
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
      setEditingRole({ id: "", key: "", name: "", description: "", is_system: false, permissions: [] });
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

  const assignableRoles = roles.filter((role) => isMaster || (role.key !== "master_admin" && role.key !== "admin"));
  const liveLinkUser = link ? users.find((item) => item.id === link.user.id) ?? link.user : null;

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap gap-1.5" role="tablist" aria-label="User management sections">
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
            role="tab"
            onClick={() => setTab(value)}
            className={
              tab === value
                ? "inline-flex min-h-[38px] items-center rounded-lg border border-brand-300 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-800"
                : "inline-flex min-h-[38px] items-center rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            }
            aria-selected={tab === value}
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
      {error && !form && !editingRole ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
          {error}
        </div>
      ) : null}

      {link && liveLinkUser ? (
        <SecureLinkPanel
          key={link.url}
          kind={link.kind}
          user={liveLinkUser}
          expiresAt={link.expiresAt}
          notice={link.notice}
          busy={busy}
          onCopy={() => copyUrl(link.url)}
          onOpen={() => window.open(link.url, "_blank", "noopener,noreferrer")}
          onResend={() => void runAction(liveLinkUser, "resend_invitation")}
          onGenerateNew={() => {
            if (link.kind === "recovery") void runAction(liveLinkUser, "initiate_recovery");
            else void runAction(liveLinkUser, "resend_invitation");
          }}
          onRevoke={() =>
            setConfirm({
              title: "Revoke invitation link?",
              message: `The current invitation link for ${liveLinkUser.name} will stop working immediately. You can generate a new link later.`,
              confirmLabel: "Revoke Link",
              tone: "danger",
              onConfirm: async () => {
                await runAction(liveLinkUser, "revoke_invitation");
              },
            })
          }
          onClose={() => setLink(null)}
        />
      ) : null}

      {tab === "users" ? (
        <section className="card overflow-hidden">
          <div className="flex flex-col gap-2.5 border-b border-slate-100 p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
            <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employees…"
                className="input w-full sm:max-w-xs"
                aria-label="Search employees"
              />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as "all" | AccountStatus)}
                className="input w-full sm:w-48"
                aria-label="Filter by account status"
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="invitation_pending">Invitation Pending</option>
                <option value="invitation_expired">Invitation Expired</option>
                <option value="deactivated">Deactivated</option>
              </select>
            </div>
            <div className="flex items-center justify-between gap-2 sm:justify-end">
              <span className="text-xs text-slate-500">{filtered.length} of {users.length}</span>
              <button type="button" className="btn-primary" onClick={openAdd}>
                Add Employee
              </button>
            </div>
          </div>

          {/* Mobile cards */}
          <ul className="divide-y divide-slate-100 md:hidden">
            {filtered.map((user) => {
              const status = accountStatus(user);
              return (
                <li key={user.id} className="p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{user.name}</p>
                      <p className="truncate text-xs text-slate-500">{user.email}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={status} />
                        <RoleBadge role={user.role} label={user.role_label} />
                      </div>
                    </div>
                    <EmployeeActionsMenu
                      user={user}
                      roles={roles}
                      actorRole={actorRole}
                      actorId={actorId}
                      busy={busy}
                      onEdit={() => openEdit(user)}
                      onRole={() => setRoleDialog({ user, role: user.role })}
                      onLocations={() =>
                        setLocationsDialog({
                          user,
                          locationIds: (user.locations ?? []).map((l) => l.id),
                          allLocations: Boolean(user.all_locations),
                        })
                      }
                      onResend={() => void runAction(user, "resend_invitation")}
                      onCopyInvitation={() => void copyInvitationFromMenu(user)}
                      onResetPassword={() => void runAction(user, "initiate_recovery")}
                      onViewActivity={() => void openActivity(user)}
                      onDeactivate={() =>
                        setConfirm({
                          title: `Deactivate ${user.name}?`,
                          message: "They will lose access immediately and any active sessions will be ended. You can reactivate the account later.",
                          confirmLabel: "Deactivate Account",
                          tone: "danger",
                          onConfirm: async () => {
                            await runAction(user, "deactivate");
                          },
                        })
                      }
                      onReactivate={() => void runAction(user, "activate")}
                    />
                  </div>
                  <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-slate-100 pt-2.5 text-xs">
                    <dt className="text-slate-400">Job title</dt>
                    <dd className="truncate text-slate-700">{user.job_title || "—"}</dd>
                    <dt className="text-slate-400">Locations</dt>
                    <dd className="truncate text-slate-700" title={locationText(user)}>{locationText(user)}</dd>
                    <dt className="text-slate-400">Last login</dt>
                    <dd className="text-slate-700">{user.last_login_at ? formatDateTime(user.last_login_at) : "Never"}</dd>
                    <dt className="text-slate-400">Date added</dt>
                    <dd className="text-slate-700">{formatDate(user.created_at)}</dd>
                  </dl>
                </li>
              );
            })}
            {filtered.length === 0 ? <li className="p-8 text-center text-sm text-slate-500">No employees match your search.</li> : null}
          </ul>

          {/* Desktop / tablet table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1120px] table-fixed text-left text-sm" data-employee-table="1">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-[15%] px-3 py-2.5 font-semibold">Employee</th>
                  <th className="w-[17%] px-3 py-2.5 font-semibold">Email</th>
                  <th className="w-[12%] px-3 py-2.5 font-semibold">Job Title</th>
                  <th className="w-[14%] px-3 py-2.5 font-semibold">Dealership Locations</th>
                  <th className="w-[11%] px-3 py-2.5 font-semibold">Role</th>
                  <th className="w-[11%] px-3 py-2.5 font-semibold">Account Status</th>
                  <th className="w-[10%] px-3 py-2.5 font-semibold">Last Login</th>
                  <th className="w-[7%] px-3 py-2.5 font-semibold">Date Added</th>
                  <th className="w-[3%] px-2 py-2.5 text-right font-semibold"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((user) => {
                  const status = accountStatus(user);
                  return (
                    <tr key={user.id} className="h-[56px] align-middle hover:bg-slate-50/60" data-employee-row={user.id}>
                      <td className="px-3 py-2.5">
                        <p className="truncate font-semibold text-slate-900" title={user.name}>{user.name}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="truncate text-xs text-slate-600" title={user.email}>{user.email}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="truncate text-xs text-slate-700" title={user.job_title ?? ""}>{user.job_title || "—"}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="truncate text-xs text-slate-700" title={locationText(user)}>{locationText(user)}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <RoleBadge role={user.role} label={user.role_label} />
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={status} />
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">
                        {user.last_login_at ? formatDateTime(user.last_login_at) : "Never"}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{formatDate(user.created_at)}</td>
                      <td className="px-2 py-2.5 text-right">
                        <EmployeeActionsMenu
                          user={user}
                          roles={roles}
                          actorRole={actorRole}
                          actorId={actorId}
                          busy={busy}
                          onEdit={() => openEdit(user)}
                          onRole={() => setRoleDialog({ user, role: user.role })}
                          onLocations={() =>
                            setLocationsDialog({
                              user,
                              locationIds: (user.locations ?? []).map((l) => l.id),
                              allLocations: Boolean(user.all_locations),
                            })
                          }
                          onResend={() => void runAction(user, "resend_invitation")}
                          onCopyInvitation={() => void copyInvitationFromMenu(user)}
                          onResetPassword={() => void runAction(user, "initiate_recovery")}
                          onViewActivity={() => void openActivity(user)}
                          onDeactivate={() =>
                            setConfirm({
                              title: `Deactivate ${user.name}?`,
                              message: "They will lose access immediately and any active sessions will be ended. You can reactivate the account later.",
                              confirmLabel: "Deactivate Account",
                              tone: "danger",
                              onConfirm: async () => {
                                await runAction(user, "deactivate");
                              },
                            })
                          }
                          onReactivate={() => void runAction(user, "activate")}
                        />
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-sm text-slate-500">No employees match your search.</td>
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
              <button type="button" className="btn-primary" onClick={() => openRole(null)}>New Custom Role</button>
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
                          <li key={perm} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">{permissionLabel(perm)}</li>
                        ))}
                      </ul>
                    </details>
                    {isMaster ? (
                      <button type="button" className="btn-secondary mt-3" onClick={() => openRole(role)}>Edit permissions</button>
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
              <h2 className="text-lg font-bold text-slate-900">{form.id ? "Edit Employee" : "Add Employee"}</h2>
              <button type="button" className="btn-tertiary btn-sm" onClick={() => setForm(null)}>Close</button>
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
                    .filter((role) => isMaster || (role.key !== "master_admin" && role.key !== "admin"))
                    .map((role) => (
                      <option key={role.key} value={role.key}>{role.name}</option>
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
              <button type="button" className="btn-secondary" onClick={() => setForm(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : form.id ? "Save Changes" : "Add Employee"}</button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Role change dialog */}
      {roleDialog ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Change role for ${roleDialog.user.name}`}>
          <div className="max-h-[90dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-white p-4 shadow-xl sm:max-w-md sm:rounded-2xl sm:p-5">
            <h2 className="text-base font-bold text-slate-900">Change Role</h2>
            <p className="mt-1 text-xs text-slate-500">{roleDialog.user.name} · {roleDialog.user.email}</p>
            <label className="label mt-3" htmlFor="change-role">Role</label>
            <select id="change-role" className="input" value={roleDialog.role} onChange={(e) => setRoleDialog({ ...roleDialog, role: e.target.value })}>
              {assignableRoles.map((role) => (
                <option key={role.key} value={role.key}>{role.name}</option>
              ))}
            </select>
            <p className="mt-2 text-[11px] text-slate-500">Changing a role updates permissions and ends the employee&apos;s active sessions.</p>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary" onClick={() => setRoleDialog(null)}>Cancel</button>
              <button
                type="button"
                className="btn-primary"
                disabled={busy || roleDialog.role === roleDialog.user.role}
                onClick={async () => {
                  const { user, role } = roleDialog;
                  setRoleDialog(null);
                  await runAction(user, "assign_role", { role });
                }}
              >
                Save Role
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Locations dialog */}
      {locationsDialog ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Manage locations for ${locationsDialog.user.name}`}>
          <div className="max-h-[90dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-white p-4 shadow-xl sm:max-w-lg sm:rounded-2xl sm:p-5">
            <h2 className="text-base font-bold text-slate-900">Manage Locations</h2>
            <p className="mt-1 text-xs text-slate-500">{locationsDialog.user.name} · {locationsDialog.user.email}</p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {locations.map((location) => {
                const checked = locationsDialog.locationIds.includes(location.id);
                return (
                  <label key={location.id} className="flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setLocationsDialog({
                          ...locationsDialog,
                          locationIds: e.target.checked
                            ? [...locationsDialog.locationIds, location.id]
                            : locationsDialog.locationIds.filter((id) => id !== location.id),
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
                <input
                  type="checkbox"
                  checked={locationsDialog.allLocations}
                  onChange={(e) => setLocationsDialog({ ...locationsDialog, allLocations: e.target.checked })}
                />
                All dealership locations
              </label>
            ) : null}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary" onClick={() => setLocationsDialog(null)}>Cancel</button>
              <button
                type="button"
                className="btn-primary"
                disabled={busy}
                onClick={async () => {
                  const { user, locationIds, allLocations } = locationsDialog;
                  setLocationsDialog(null);
                  await runAction(user, "assign_locations", { location_ids: locationIds, all_locations: allLocations });
                }}
              >
                Save Locations
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Employee activity dialog */}
      {activityFor ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Activity for ${activityFor.name}`}>
          <div className="max-h-[88vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:max-w-2xl sm:rounded-2xl sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">Employee Activity</h2>
                <p className="text-xs text-slate-500">{activityFor.name} · {activityFor.email}</p>
              </div>
              <button type="button" className="btn-tertiary btn-sm" onClick={() => setActivityFor(null)}>Close</button>
            </div>
            {activity.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">No activity recorded for this employee yet.</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {activity.map((item) => (
                  <li key={item.id} className="py-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-medium text-slate-900">{item.description ?? item.action_type}</p>
                      <p className="text-[11px] text-slate-500">{formatDateTime(item.created_at)}</p>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">{item.action_type} · by {item.actor_name ?? "System"}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {/* Confirmation dialog */}
      {confirm ? (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={confirm.title}>
          <div className="max-h-[90dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-white p-4 shadow-xl sm:max-w-md sm:rounded-2xl sm:p-5">
            <h2 className="text-base font-bold text-slate-900">{confirm.title}</h2>
            <p className="mt-2 text-sm text-slate-600">{confirm.message}</p>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn-secondary" onClick={() => setConfirm(null)}>Cancel</button>
              <button
                type="button"
                className={confirm.tone === "danger" ? "btn-danger" : "btn-primary"}
                disabled={busy}
                onClick={async () => {
                  const action = confirm.onConfirm;
                  setConfirm(null);
                  await action();
                }}
              >
                {confirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Role permission editor */}
      {editingRole ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Role permissions">
          <form onSubmit={saveRole} className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:max-w-3xl sm:rounded-2xl sm:p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{editingRole.id ? `Edit ${editingRole.name}` : "New Custom Role"}</h2>
              <button type="button" className="btn-tertiary btn-sm" onClick={() => setEditingRole(null)}>Close</button>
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
              <button type="button" className="btn-secondary" onClick={() => setEditingRole(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save Role"}</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function locationText(user: ManagedUser): string {
  if (user.all_locations) return "All locations";
  const names = (user.locations ?? []).map((l) => l.name);
  return names.length > 0 ? names.join(", ") : "—";
}

function SecureLinkPanel({
  kind,
  user,
  expiresAt,
  notice,
  busy,
  onCopy,
  onOpen,
  onResend,
  onGenerateNew,
  onRevoke,
  onClose,
}: {
  kind: "invitation" | "recovery";
  user: ManagedUser;
  expiresAt: string;
  notice?: string | null;
  busy: boolean;
  onCopy: () => Promise<boolean>;
  onOpen: () => void;
  onResend: () => void;
  onGenerateNew: () => void;
  onRevoke: () => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const status = accountStatus(user);
  const isInvitation = kind === "invitation";
  const title = isInvitation ? "EMPLOYEE INVITATION" : "PASSWORD RESET LINK";

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 4000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <section className="rounded-xl border border-brand-200 bg-white p-3.5 shadow-sm sm:p-4" aria-label={title} data-secure-link-panel={kind}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-brand-700">{title}</p>
          <dl className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-0.5 text-xs sm:grid-cols-2">
            <div className="flex gap-1.5"><dt className="text-slate-500">Employee:</dt><dd className="truncate font-semibold text-slate-900">{user.name}</dd></div>
            <div className="flex gap-1.5"><dt className="text-slate-500">Email:</dt><dd className="truncate text-slate-700">{user.email}</dd></div>
            <div className="flex items-center gap-1.5"><dt className="text-slate-500">Status:</dt><dd><StatusBadge status={status} /></dd></div>
            <div className="flex gap-1.5"><dt className="text-slate-500">Expires:</dt><dd className="font-medium text-slate-800">{formatDateTime(expiresAt)}</dd></div>
          </dl>
          <p className="mt-1.5 text-[11px] text-slate-500">
            For security the link is hidden. It is single-use and validated on the server. Copy or open it directly.
          </p>
        </div>
        <button type="button" className="btn-tertiary btn-sm shrink-0" onClick={onClose}>Close</button>
      </div>

      {notice ? (
        <p className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800" role="status">{notice}</p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn-primary btn-sm"
          disabled={busy}
          onClick={async () => {
            const ok = await onCopy();
            if (ok) setCopied(true);
          }}
        >
          {isInvitation ? "Copy Invitation Link" : "Copy Reset Link"}
        </button>
        <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={onOpen}>Open Link</button>
        {isInvitation ? (
          <>
            <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={onResend}>Resend Invitation</button>
            <button type="button" className="btn-danger btn-sm" disabled={busy} onClick={onRevoke}>Revoke</button>
          </>
        ) : (
          <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={onGenerateNew}>Generate New Link</button>
        )}
        {copied ? <span className="text-xs font-semibold text-emerald-700" role="status">Copied to clipboard.</span> : null}
      </div>
    </section>
  );
}

function EmployeeActionsMenu({
  user,
  actorRole,
  actorId,
  busy,
  onEdit,
  onRole,
  onLocations,
  onResend,
  onCopyInvitation,
  onResetPassword,
  onViewActivity,
  onDeactivate,
  onReactivate,
}: {
  user: ManagedUser;
  roles: Role[];
  actorRole: string;
  actorId: string;
  busy: boolean;
  onEdit: () => void;
  onRole: () => void;
  onLocations: () => void;
  onResend: () => void;
  onCopyInvitation: () => void;
  onResetPassword: () => void;
  onViewActivity: () => void;
  onDeactivate: () => void;
  onReactivate: () => void;
}) {
  const isSelf = user.id === actorId;
  const isMasterTarget = user.role === "master_admin";
  const canManageTarget = canManageRole(actorRole, user.role);
  const status = accountStatus(user);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const canEdit = isSelf || canManageTarget;
  const canChangeRole = !isSelf && !isMasterTarget && canManageTarget;
  const canLocations = isSelf || canManageTarget;
  const canInvite = !isSelf && !isMasterTarget && user.is_active && (status === "invitation_pending" || status === "invitation_expired");
  const canResetPassword = !isSelf && !isMasterTarget && user.is_active && canManageTarget;
  const canDeactivate = !isSelf && !isMasterTarget && user.is_active && canManageTarget;
  const canReactivate = !isSelf && !isMasterTarget && !user.is_active && canManageTarget;

  function toggle(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (pos) {
      setPos(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 232;
    setPos({
      top: Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - 360)),
      left: Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)),
    });
  }

  useEffect(() => {
    if (!pos) return;
    const close = (event: Event) => {
      if (event.type === "mousedown" && menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) return;
      if (event.type === "mousedown" && buttonRef.current && event.target instanceof Node && buttonRef.current.contains(event.target)) return;
      setPos(null);
    };
    document.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pos]);

  type Item = { label: string; onClick?: () => void; danger?: boolean; disabled?: boolean };
  const items: Item[] = [];
  if (canEdit) items.push({ label: "Edit Employee", onClick: onEdit });
  if (canChangeRole) items.push({ label: "Change Role", onClick: onRole });
  if (canLocations) items.push({ label: "Manage Locations", onClick: onLocations });
  if (canInvite) {
    items.push({ label: "Resend Invitation", onClick: onResend });
    items.push({ label: "Copy Invitation Link", onClick: onCopyInvitation });
  }
  if (canResetPassword) items.push({ label: "Reset Password", onClick: onResetPassword });
  items.push({ label: "View Activity", onClick: onViewActivity });
  if (canDeactivate) items.push({ label: "Deactivate Account", onClick: onDeactivate, danger: true });
  if (canReactivate) items.push({ label: "Reactivate Account", onClick: onReactivate });

  if (items.length === 0) return null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Actions for ${user.name}`}
        aria-haspopup="menu"
        aria-expanded={Boolean(pos)}
        disabled={busy}
        onClick={toggle}
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent text-slate-500 transition-colors hover:border-slate-200 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:opacity-50"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {pos ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for ${user.name}`}
          className="fixed z-[60] max-h-[min(70vh,360px)] w-[232px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 text-left shadow-xl"
          style={{ top: pos.top, left: pos.left }}
        >
          {items.map((item, index) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={busy || item.disabled}
              onClick={() => {
                setPos(null);
                item.onClick?.();
              }}
              className={`flex min-h-[38px] w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors disabled:opacity-50 ${
                item.danger
                  ? "text-rose-700 hover:bg-rose-50"
                  : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
              } ${item.danger && index > 0 ? "mt-1 border-t border-slate-100 pt-2" : ""}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </>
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
            <option key={user.id} value={user.id}>{user.name}</option>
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
            <p className="mt-0.5 text-xs text-slate-500">{item.action_type} · by {item.actor_name ?? "System"}</p>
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
