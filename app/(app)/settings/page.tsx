import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertIcon,
  CheckCircleIcon,
  FileIcon,
  ReceiptIcon,
  UploadIcon,
  UserIcon,
  UsersIcon,
} from "@/components/Icons";
import { requirePageUser } from "@/lib/auth";
import { isAdminRole, isMasterAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requirePageUser();
  const admin = isAdminRole(user.role);
  const master = isMasterAdminRole(user.role);

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Settings</h1>
      <p className="mt-1 text-sm text-slate-500">Account, dealership tools and administrative settings in one place.</p>

      <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2">
        <section className="card p-5">
          <h2 className="text-base font-semibold text-slate-900">Account</h2>
          <div className="mt-3 space-y-2">
            <Link href="/account/security" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
              <AlertIcon className="h-4 w-4 text-slate-400" /> Security & 2FA
            </Link>
            <p className="flex items-center gap-2 text-sm text-slate-600">
              <UserIcon className="h-4 w-4 text-slate-400" /> {user.name} · {user.email}
            </p>
          </div>
        </section>

        <section className="card p-5">
          <h2 className="text-base font-semibold text-slate-900">Dealer Tools</h2>
          <div className="mt-3 space-y-2">
            <Link href="/resources" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
              <FileIcon className="h-4 w-4 text-slate-400" /> BMV forms and resources
            </Link>
            <Link href="/bmv-locations" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
              <CheckCircleIcon className="h-4 w-4 text-slate-400" /> Dealership locations
            </Link>
            <Link href="/checklists" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
              <CheckCircleIcon className="h-4 w-4 text-slate-400" /> Title processing checklists
            </Link>
          </div>
        </section>

        <section className="card p-5">
          <h2 className="text-base font-semibold text-slate-900">Data</h2>
          <div className="mt-3 space-y-2">
            <Link href="/reports" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
              <ReceiptIcon className="h-4 w-4 text-slate-400" /> Reports and exports
            </Link>
            {master ? (
              <Link href="/system-health" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                <CheckCircleIcon className="h-4 w-4 text-slate-400" /> System health
              </Link>
            ) : null}
          </div>
        </section>

        {admin ? (
          <section className="card p-5">
            <h2 className="text-base font-semibold text-slate-900">Administration</h2>
            <div className="mt-3 space-y-2">
              <Link href="/users" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                <UsersIcon className="h-4 w-4 text-slate-400" /> Users and roles
              </Link>
              <Link href="/admin/registration" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                <AlertIcon className="h-4 w-4 text-slate-400" /> Registration access
              </Link>
              <Link href="/import" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                <UploadIcon className="h-4 w-4 text-slate-400" /> Excel import
              </Link>
              <Link href="/resources/manage" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                <FileIcon className="h-4 w-4 text-slate-400" /> Manage BMV resources
              </Link>
              {master ? (
                <>
                  <Link href="/admin" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                    <CheckCircleIcon className="h-4 w-4 text-slate-400" /> Master admin
                  </Link>
                  <Link href="/admin/security" className="flex items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600">
                    <AlertIcon className="h-4 w-4 text-slate-400" /> Security administration
                  </Link>
                </>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
