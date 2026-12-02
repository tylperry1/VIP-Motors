import type { Metadata } from "next";
import { RegistrationAdminPanel } from "@/components/registration/RegistrationAdminPanel";
import { requirePageAdmin } from "@/lib/auth";
import { lookupStats, providerStatuses, recentLookups } from "@/lib/registration/data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Registration Providers" };

export default async function RegistrationAdminPage() {
  await requirePageAdmin();
  const [providers, stats, lookups] = await Promise.all([
    providerStatuses(),
    lookupStats(),
    recentLookups(50),
  ]);

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Registration Providers</h1>
      <p className="mt-1 text-sm text-slate-500">
        Provider connections, usage and the registration search audit trail.
      </p>
      <div className="mt-5">
        <RegistrationAdminPanel initialProviders={providers} stats={stats} lookups={lookups} />
      </div>
    </div>
  );
}
