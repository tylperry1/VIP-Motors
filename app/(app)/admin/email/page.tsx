import type { Metadata } from "next";
import { EmailTemplatesConsole } from "@/components/admin/email/EmailTemplatesConsole";
import { requirePageMasterAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Email Templates" };

export default async function AdminEmailPage() {
  const user = await requirePageMasterAdmin();
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="Master Admin"
        title="Email Templates"
        description="Central template library, previews, test delivery, activation and version history for VIP Motors internal email."
        actions={
          <span className="inline-flex items-center gap-2 self-start rounded-full bg-navy-800 px-3 py-1.5 text-[11px] font-semibold text-white">
            <span className="h-1.5 w-1.5 rounded-full bg-brand-400" />
            {user.name} · Master Admin
          </span>
        }
      />
      <EmailTemplatesConsole />
    </div>
  );
}
