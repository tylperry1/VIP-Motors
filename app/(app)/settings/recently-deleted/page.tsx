import type { Metadata } from "next";
import Link from "next/link";
import { RecentlyDeletedManager } from "@/components/RecentlyDeletedManager";
import { requirePageAdmin } from "@/lib/auth";
import { listDeletedRecords } from "@/lib/bulk-actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Recently Deleted" };

export default async function RecentlyDeletedPage() {
  const user = await requirePageAdmin();
  const items = await listDeletedRecords(user);

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/settings/admin" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Administration
      </Link>
      <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">Recently Deleted</h1>
      <p className="mt-1 text-sm text-slate-500">
        Archived records from bulk actions and single-record deletes are kept here. Restore a record to its active list,
        or permanently delete it only when no linked records block it. Every action is recorded in the audit log.
      </p>
      <div className="mt-5">
        <RecentlyDeletedManager initialItems={items} />
      </div>
    </div>
  );
}
