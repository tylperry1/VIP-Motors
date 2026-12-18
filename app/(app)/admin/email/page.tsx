import type { Metadata } from "next";
import { EmailTemplatesConsole } from "@/components/admin/email/EmailTemplatesConsole";
import { requirePageMasterAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Email Templates" };

export default async function AdminEmailPage() {
  const user = await requirePageMasterAdmin();
  return (
    <div className="mx-auto max-w-7xl">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand-700">Master Admin</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Email Templates</h1>
          <p className="mt-1 text-sm text-slate-500">
            Central template library, previews, test delivery, activation and version history for VIP Motors internal email.
          </p>
        </div>
        <span className="inline-flex items-center gap-2 self-start rounded-full bg-navy-800 px-3 py-1.5 text-[11px] font-semibold text-white">
          <span className="h-1.5 w-1.5 rounded-full bg-brand-400" />
          {user.name} · Master Admin
        </span>
      </div>
      <EmailTemplatesConsole />
    </div>
  );
}
