import type { Metadata } from "next";
import Link from "next/link";
import { UsersManager } from "@/components/UsersManager";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageAdmin } from "@/lib/auth";
import { query } from "@/lib/db";
import { isMasterAdminRole } from "@/lib/roles";
import type { ManagedUser } from "@/lib/users";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Administration" };

export default async function AdministrationPage() {
  const currentUser = await requirePageAdmin();
  const users = await query<ManagedUser>(
    "SELECT id, name, email, role, is_active, created_at FROM users ORDER BY created_at ASC",
  );
  const master = isMasterAdminRole(currentUser.role);
  const access = await loadAccessContext(currentUser);
  const canViewEmail = accessHas(access, "administration:view");
  const canManageAdmin = access.master || accessHas(access, "administration:manage");

  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Administration</h1>
      <p className="mt-1 text-sm text-slate-500">Manage user accounts, password reset links and security policy.</p>

      <div className="card mt-5 flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Earnings &amp; Pay Settings</h2>
          <p className="text-xs text-slate-500">
            Configure effective-dated hourly and per-title compensation rates and review permanent rate history.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/earnings/settings" className="btn-secondary">
            Pay Rate Settings
          </Link>
          <Link href="/earnings/history" className="btn-secondary">
            Compensation History
          </Link>
        </div>
      </div>

      <div className="card mt-5 flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Recently Deleted</h2>
          <p className="text-xs text-slate-500">
            Restore archived vehicles, customers, titles, transfers, dealers, expenses, time entries and documents, or
            permanently delete records with no blocking dependencies.
          </p>
        </div>
        <Link href="/settings/recently-deleted" className="btn-secondary">
          Open Recently Deleted
        </Link>
      </div>

      {canViewEmail ? (
        <div className="card mt-5 flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Email &amp; Communications</h2>
            <p className="text-xs text-slate-500">Brevo provider configuration, templates, delivery logs and notification settings. API keys are never displayed.</p>
          </div>
          <Link href="/settings/admin/email" className="btn-secondary">Open Email &amp; Communications</Link>
        </div>
      ) : null}

      {canManageAdmin ? (
        <div className="card mt-5 flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">System Health</h2>
            <p className="text-xs text-slate-500">Verified status for database, authentication, password resets, email, storage, jobs, backups and application errors.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/settings/admin/system-health" className="btn-secondary">Open System Health</Link>
            <Link href="/settings/admin/insurance" className="btn-secondary">Insurance Workflow &amp; State Rules</Link>
          </div>
        </div>
      ) : null}

      {master ? (
        <div className="card mt-5 flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Security policy and audit trail</h2>
            <p className="text-xs text-slate-500">Two-factor enforcement, enrolment status and recent security events.</p>
          </div>
          <Link href="/admin/security" className="btn-secondary">
            Security &amp; 2FA
          </Link>
        </div>
      ) : null}

      <UsersManager
        users={users.map((user) => ({ ...user, created_at: new Date(user.created_at).toISOString() }))}
        currentUserId={currentUser.id}
        actorRole={currentUser.role}
      />
    </div>
  );
}
