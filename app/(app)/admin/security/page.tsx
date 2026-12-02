import type { Metadata } from "next";
import { SecurityConsole } from "@/components/admin/security/SecurityConsole";
import { requirePageMasterAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Security" };

export default async function AdminSecurityPage() {
  const user = await requirePageMasterAdmin();

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand-700">Master Admin</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Security &amp; Two-Factor</h1>
          <p className="mt-1 text-sm text-slate-500">
            Enforcement policy, enrolment status and the security audit trail.
          </p>
        </div>
        <span className="inline-flex items-center gap-2 self-start rounded-full bg-navy-800 px-3 py-1.5 text-[11px] font-semibold text-white">
          <span className="h-1.5 w-1.5 rounded-full bg-brand-400" />
          {user.name} · Master Admin
        </span>
      </div>

      <SecurityConsole currentUserId={user.id} currentUserTwoFactorEnabled={user.twoFactorEnabled} />
    </div>
  );
}
