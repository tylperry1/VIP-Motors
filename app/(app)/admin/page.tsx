import type { Metadata } from "next";
import { PlatformDashboard } from "@/components/admin/PlatformDashboard";
import { requirePageMasterAdmin } from "@/lib/auth";
import { getPlatformStatus } from "@/lib/platform/status";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Master Admin" };

export default async function MasterAdminPage() {
  const user = await requirePageMasterAdmin();
  const status = await getPlatformStatus();

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Master Admin</h1>
        <p className="text-sm text-slate-500">
          Signed in as {user.name} · platform refresh, health and security overview.
        </p>
      </div>

      <div className="mt-5">
        <PlatformDashboard initial={status} />
      </div>
    </div>
  );
}
