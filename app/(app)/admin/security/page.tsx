import type { Metadata } from "next";
import { SecurityConsole } from "@/components/admin/security/SecurityConsole";
import { requirePageMasterAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Security" };

export default async function AdminSecurityPage() {
  const user = await requirePageMasterAdmin();

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        eyebrow="Master Admin"
        title="Security &amp; Two-Factor"
        description="Enforcement policy, enrolment status and the security audit trail."
        actions={
          <span className="inline-flex items-center gap-2 self-start rounded-full bg-navy-800 px-3 py-1.5 text-[11px] font-semibold text-white">
            <span className="h-1.5 w-1.5 rounded-full bg-brand-400" />
            {user.name} · Master Admin
          </span>
        }
      />

      <SecurityConsole currentUserId={user.id} currentUserTwoFactorEnabled={user.twoFactorEnabled} />
    </div>
  );
}
