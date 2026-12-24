import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SmartFormAdmin } from "@/components/SmartFormAdmin";
import { loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { canManageSmartForms } from "@/lib/smart-forms-api";
import { listSmartFormTemplates, listSmartFormVehicleOptions, smartFormCatalogMeta } from "@/lib/smart-forms";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Manage Smart State Forms" };

export default async function FormAdminPage() {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!canManageSmartForms(user, access)) {
    redirect("/forms");
  }
  const [templates, vehicleOptions] = await Promise.all([
    listSmartFormTemplates({ includeInactive: true }),
    listSmartFormVehicleOptions("", access),
  ]);
  const meta = smartFormCatalogMeta();
  return (
    <div className="mx-auto min-w-0 max-w-6xl">
      <Link href="/forms" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Form Center
      </Link>
      <div className="mt-1">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-brand-700">VIP Motors · Smart State Forms</p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">Manage Form Templates</h1>
        <p className="mt-1 text-sm text-slate-500">
          Upload official PDF templates, assign state/name/number/category, edit field mappings, test sample vehicle data, and manage revisions. Official PDFs and previous versions are kept in private storage and never silently replaced.
        </p>
      </div>
      <div className="mt-4">
        <SmartFormAdmin
          initialTemplates={templates}
          vehicles={vehicleOptions.map((vehicle) => ({ id: vehicle.id, label: vehicle.label, vin: vehicle.vin }))}
          initialMeta={meta}
        />
      </div>
    </div>
  );
}
