import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DirectoryContactCreateForm } from "@/components/DirectoryContactCreateForm";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { listAffiliationOptions } from "@/lib/directory";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New Directory Contact" };

export default async function DirectoryNewPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string }>;
}) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const params = await searchParams;
  if (!accessHas(access, "customers:view")) redirect("/dashboard");
  const canCreate = accessHas(access, "customers:create");
  if (!canCreate) redirect("/directory");
  const options = await listAffiliationOptions();

  return (
    <div className="mx-auto max-w-5xl" data-directory-new={params.type ?? "contact"}>
      <Link href="/directory/contacts" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Directory Contacts
      </Link>
      <div className="mt-2">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">Directory</p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">Add Contact</h1>
        <p className="mt-1 text-sm text-slate-500">
          Create one shared person record. Duplicate checks run before saving; you can link the person to multiple organizations later.
        </p>
      </div>
      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        <Link href="/customers?new=1" className="btn-secondary btn-sm">Add Customer</Link>
        <Link href="/dealers" className="btn-secondary btn-sm">Add Dealer</Link>
        <Link href="/settings/bmv-locations" className="btn-secondary btn-sm">Add BMV Office</Link>
      </div>
      <DirectoryContactCreateForm dealers={options.dealers} bmvOffices={options.bmv_offices} />
    </div>
  );
}
